import { spawnSync } from 'node:child_process'

export type PosixSpawnSyncFn = (
  command: string,
  args: string[],
) => { status: number | null; error?: Error; stdout: string }

const defaultPosixSpawnSync: PosixSpawnSyncFn = (command, args) => {
  const res = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 2_000,
  })
  return {
    status: res.status,
    ...(res.error ? { error: res.error } : {}),
    stdout: typeof res.stdout === 'string' ? res.stdout : '',
  }
}

/**
 * Parse `ps -A -o pid=,ppid=` output and return all descendant PIDs of `rootPid`
 * in bottom-up (leaf-first) order so children are killed before their parents.
 */
export function collectPosixDescendantsFromPsOutput(stdout: string, rootPid: number): number[] {
  const childrenByParent = new Map<number, number[]>()
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split(/\s+/)
    if (parts.length < 2) continue
    const pid = Number(parts[0])
    const ppid = Number(parts[1])
    if (
      Number.isInteger(pid) &&
      pid > 0 &&
      Number.isInteger(ppid) &&
      ppid >= 0 &&
      pid !== ppid &&
      pid !== process.pid
    ) {
      let list = childrenByParent.get(ppid)
      if (!list) {
        list = []
        childrenByParent.set(ppid, list)
      }
      list.push(pid)
    }
  }
  const visited = new Set<number>([rootPid])
  const ordered: number[] = []
  const walk = (parentPid: number) => {
    const kids = childrenByParent.get(parentPid)
    if (!kids) return
    for (const childPid of kids) {
      if (visited.has(childPid)) continue
      visited.add(childPid)
      walk(childPid)
      ordered.push(childPid)
    }
  }
  walk(rootPid)
  return ordered
}

/**
 * Enumerate all descendant PIDs of `rootPid` on POSIX (leaf-first).
 * Uses `pgrep -P` recursively and falls back to `ps -A -o pid=,ppid=` if any
 * `pgrep` invocation errors, times out, or returns an unexpected exit status
 * (exit 0 = found children, exit 1 = no children; anything else triggers fallback).
 */
export function listPosixDescendants(
  rootPid: number,
  runCmd: PosixSpawnSyncFn = defaultPosixSpawnSync,
): number[] {
  const visited = new Set<number>([rootPid])
  const ordered: number[] = []
  let pgrepFailed = false

  const walkPgrep = (parentPid: number) => {
    let res: { status: number | null; error?: Error; stdout: string }
    try {
      res = runCmd('pgrep', ['-P', String(parentPid)])
    } catch {
      pgrepFailed = true
      return
    }
    if (res.error || (res.status !== 0 && res.status !== 1)) {
      pgrepFailed = true
      return
    }
    if (!res.stdout) return
    const directChildren: number[] = []
    for (const token of res.stdout.split(/\s+/)) {
      const childPid = Number(token.trim())
      if (
        Number.isInteger(childPid) &&
        childPid > 0 &&
        childPid !== process.pid &&
        !visited.has(childPid)
      ) {
        visited.add(childPid)
        directChildren.push(childPid)
      }
    }
    for (const childPid of directChildren) {
      try {
        process.kill(childPid, 'SIGSTOP')
      } catch {
        // already exited
      }
      walkPgrep(childPid)
      ordered.push(childPid)
    }
  }

  walkPgrep(rootPid)

  if (pgrepFailed) {
    try {
      const psRes = runCmd('ps', ['-A', '-o', 'pid=,ppid='])
      if (!psRes.error && psRes.status === 0 && psRes.stdout) {
        const fromPs = collectPosixDescendantsFromPsOutput(psRes.stdout, rootPid)
        for (const pid of fromPs) {
          if (!visited.has(pid)) {
            visited.add(pid)
            ordered.push(pid)
          }
        }
      }
    } catch {
      // ps also unavailable
    }
  }

  return ordered
}

/**
 * POSIX termination sequence (R1-5, R1-6):
 * 1. `SIGSTOP` the root converter first so it cannot wake from `spawnSync` and
 *    start a fallback OCR helper while descendants are being killed.
 * 2. Enumerate descendants (`pgrep -P` with `ps -A -o pid=,ppid=` fallback).
 * 3. `SIGKILL` all descendants, then `SIGKILL` the root converter.
 */
export function killPosixProcessTree(
  rootPid: number,
  runCmd: PosixSpawnSyncFn = defaultPosixSpawnSync,
  killFn: (pid: number, signal: NodeJS.Signals) => void = (p, sig) => {
    process.kill(p, sig)
  },
): void {
  try {
    killFn(rootPid, 'SIGSTOP')
  } catch {
    // root already exited
  }
  const descendants = listPosixDescendants(rootPid, runCmd)
  for (const childPid of descendants) {
    try {
      killFn(childPid, 'SIGKILL')
    } catch {
      // already exited
    }
  }
  try {
    killFn(rootPid, 'SIGKILL')
  } catch {
    // already exited
  }
}

export interface KillProcessTreeDeps {
  platform?: NodeJS.Platform
  probePid?: (pid: number) => void
  runTaskkill?: (pid: number) => void
  killPid?: (pid: number, signal: NodeJS.Signals) => void
  killPosixTree?: (pid: number) => void
}

/**
 * True only when `process.kill(pid, 0)` (or injected `probePid`) throws `ESRCH`,
 * indicating the numeric PID is not currently assigned to any live process (R1-12).
 */
export function isPidAbsent(
  pid: number,
  probePid: (targetPid: number) => void = (targetPid) => {
    process.kill(targetPid, 0)
  },
): boolean {
  try {
    probePid(pid)
    return false
  } catch (err) {
    return (err as NodeJS.ErrnoException | undefined)?.code === 'ESRCH'
  }
}

/**
 * Terminate a process and all descendants it spawned (such as `tess-ocr.cjs`
 * or `win-ocr.exe` started via `spawnSync`). Targets only the owned PID, never
 * image names.
 *
 * When `rootAlreadyExited` is true (R1-2 / R1-12), the converter process itself
 * has already exited: never signal the saved root PID directly (OS PID reuse
 * hazard). On Windows, run `taskkill /PID <pid> /T /F` only when `process.kill(pid, 0)`
 * throws `ESRCH` at probe time (skipping PIDs already reused at probe time);
 * otherwise skip `taskkill` and rely on the OCR helper's expected-parent check (R2-1).
 * On POSIX, reparented OCR helpers self-terminate via their expected-parent watch.
 */
export function killProcessTree(
  pid: number | undefined,
  rootAlreadyExited = false,
  deps: KillProcessTreeDeps = {},
): void {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return
  const platform = deps.platform ?? process.platform
  if (platform === 'win32') {
    // Known limit (review r3 R3-2/R3-3): PID reuse between converter exit and
    // cleanup (or between the ESRCH probe and taskkill) is not covered; a
    // Windows Job Object would close it (follow-up ticket).
    if (rootAlreadyExited && !isPidAbsent(pid, deps.probePid)) {
      return
    }
    const runTaskkill =
      deps.runTaskkill ??
      ((targetPid: number) => {
        spawnSync('taskkill', ['/PID', String(targetPid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 5_000,
        })
      })
    try {
      runTaskkill(pid)
    } catch {
      // fall through
    }
    if (!rootAlreadyExited) {
      const killPid =
        deps.killPid ??
        ((targetPid: number, signal: NodeJS.Signals) => {
          process.kill(targetPid, signal)
        })
      try {
        killPid(pid, 'SIGKILL')
      } catch {
        // already exited
      }
    }
    return
  }

  if (rootAlreadyExited) {
    return
  }
  const killPosixTree =
    deps.killPosixTree ?? ((targetPid: number) => killPosixProcessTree(targetPid))
  killPosixTree(pid)
}
