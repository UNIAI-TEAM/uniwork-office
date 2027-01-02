import { createHash, randomBytes } from 'node:crypto'
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { userInfo } from 'node:os'
import {
  basename,
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path'
import { assertNotOpenInGui, genofficeUserDataDirs } from './gui'
import { assertPackageWithinLimits } from './limits'
import { CliError, EXIT, type ErrorHints } from './result'

const MISSING: ErrorHints = { reason: 'missing_argument' }

/** What path resolution needs from the command context. */
export interface PathContext {
  cwd: string
  env: NodeJS.ProcessEnv
}

/**
 * GENOFFICE_ALLOWED_ROOTS: PATH-style list of directories genoffice may read from and
 * write to. Unset means unrestricted. Roots are compared after resolving
 * symlinks so a link inside a root cannot point out of it.
 */
export function allowedRoots(env: NodeJS.ProcessEnv): string[] | null {
  const raw = env.GENOFFICE_ALLOWED_ROOTS
  if (raw === undefined || raw.trim() === '') return null
  return raw
    .split(delimiter)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => realizedPath(resolve(p)))
}

/** Real location of a path that may not exist yet: the nearest existing ancestor's realpath plus the rest. */
export function realizedPath(abs: string): string {
  const tail: string[] = []
  let dir = abs
  while (!existsSync(dir)) {
    tail.unshift(basename(dir))
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  const real = existsSync(dir) ? realpathSync(dir) : dir
  return tail.length ? join(real, ...tail) : real
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path)
  // a name that merely starts with ".." (e.g. "..hidden") is still inside
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/** Headless link maintenance must not read or replace a shell-owned working copy or draft. */
export function assertLocalLinkPath(path: string, env: NodeJS.ProcessEnv): void {
  const actual = realizedPath(path)
  if (genofficeUserDataDirs(env).some((dir) => isInside(realizedPath(dir), actual))) {
    throw new CliError(
      EXIT.file,
      'Use the Sheets tab to work with files managed by UniWork Office.',
    )
  }
}

export function assertAllowed(
  abs: string,
  env: NodeJS.ProcessEnv,
  purpose: 'read' | 'write',
): string {
  const roots = allowedRoots(env)
  if (!roots) return abs
  const real = realizedPath(abs)
  if (!roots.some((root) => isInside(root, real))) {
    throw new CliError(
      EXIT.file,
      `refusing to ${purpose} outside GENOFFICE_ALLOWED_ROOTS: ${abs}`,
      { allowed_roots: roots },
      {
        reason: 'outside_allowed_roots',
        suggestion: 'use a path under one of detail.allowed_roots',
      },
    )
  }
  return abs
}

export function resolveInput(path: string | undefined, ctx: PathContext): string {
  if (!path) throw new CliError(EXIT.usage, 'missing <file> argument', undefined, MISSING)
  const abs = isAbsolute(path) ? path : resolve(ctx.cwd, path)
  assertAllowed(abs, ctx.env, 'read')
  if (!existsSync(abs)) throw new CliError(EXIT.file, `file not found: ${abs}`)
  if (!statSync(abs).isFile()) throw new CliError(EXIT.file, `not a file: ${abs}`)
  assertPackageWithinLimits(abs, extension(abs))
  return abs
}

/** Windows: antivirus or the indexer briefly locks the rename target. */
const RETRYABLE_RENAME = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RENAME_RETRIES = 4

/**
 * Same-directory temp file + rename: an interrupted `apply` leaves the old
 * file or the new one, never a truncated one. Mirrors the app's atomic-write:
 * the target's mode is kept, a locked target is retried with backoff and,
 * failing that, overwritten in place so a finished edit is never dropped.
 */
export function writeOutput(abs: string, bytes: Uint8Array | string): void {
  if (onlyTheFileTakesWrites(abs)) return writeInPlaceFromAway(abs, bytes)
  const tmp = join(dirname(abs), `.${basename(abs)}.${randomBytes(6).toString('hex')}.tmp`)
  const mode = existsSync(abs) ? statSync(abs).mode & 0o7777 : undefined
  try {
    writeFileSync(tmp, bytes, mode === undefined ? {} : { mode })
    if (mode !== undefined) {
      try {
        chmodSync(tmp, mode)
      } catch {
        // a mount without permissions (gvfs) refuses chmod; the temp was created with this mode, less the umask
      }
    }
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tmp, abs)
        return
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? ''
        if (!RETRYABLE_RENAME.has(code)) throw err
        if (attempt >= RENAME_RETRIES) {
          writeFileSync(abs, bytes)
          rmSync(tmp, { force: true })
          return
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * 2 ** attempt)
      }
    }
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

/**
 * A folder that takes no new file around a file that still takes a write: no
 * temp can be created beside it, yet the edit can go into it. Windows reports
 * every folder as writable here, so nothing changes there.
 */
function onlyTheFileTakesWrites(abs: string): boolean {
  if (process.platform === 'win32') return false
  try {
    accessSync(dirname(abs), constants.W_OK)
    return false
  } catch {
    // the folder refuses; the file decides
  }
  try {
    accessSync(abs, constants.W_OK)
    return true
  } catch {
    return false
  }
}

// The app does the same under the same names (electron-utils/src/in-place-save.ts),
// so the two never write one file at once.
const FIRST = '.held-original'
const LATEST = '.held-latest'
const BEFORE = '.held-before'
const OWNER = 'owner-'
const LOCK_WAIT_MS = 50
const LOCK_GIVE_UP_MS = 30_000

const errorCode = (err: unknown) => (err as NodeJS.ErrnoException).code ?? ''

/** cleaning up never turns a write that landed into a failure, nor hides why one did not */
function attempt(step: () => void): boolean {
  try {
    step()
    return true
  } catch {
    return false
  }
}
const discard = (path: string) => attempt(() => rmSync(path, { recursive: true, force: true }))

/**
 * The same folder for every process of this user, whatever its TMPDIR or HOME
 * says. An account that cannot be looked up stops the write: a folder guessed
 * from HOME would hold another lock.
 */
function stateRoot(): string {
  return join(userInfo().homedir, '.uniwork-office', 'save-recovery')
}

function placesFor(abs: string) {
  let real = abs
  try {
    real = realpathSync(abs)
  } catch {
    // the name as given stands
  }
  const root = stateRoot()
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const prefix = join(root, createHash('sha256').update(real).digest('hex').slice(0, 16))
  const held = `${prefix}.held`
  return {
    stagePrefix: `${prefix}-`,
    held,
    // named after the real file, so a save through a link finds it too
    finished: join(held, basename(real)),
    lock: `${prefix}.lock`,
  }
}

/** only a missing file is absent: on any doubt the held copy is left alone */
function isThere(path: string): boolean {
  try {
    statSync(path)
    return true
  } catch (err) {
    return errorCode(err) !== 'ENOENT'
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return errorCode(err) !== 'ESRCH'
  }
}

function dropDeadOwner(lock: string): void {
  attempt(() => {
    for (const name of readdirSync(lock)) {
      const pid = name.startsWith(OWNER) ? Number(name.slice(OWNER.length).split('-')[0]) : 0
      if (pid > 0 && !isRunning(pid)) attempt(() => unlinkSync(join(lock, name)))
    }
  })
}

/**
 * One process at a time writes a file in place. The lock is a folder that
 * arrives by rename with its owner's file already in it, so it is never held
 * without one, and an empty folder is free. A lock is broken only when its
 * process is gone, by removing that owner's own file. Returns the release.
 */
function lockFile(lock: string): () => void {
  const owner = `${OWNER}${process.pid}-${randomBytes(4).toString('hex')}`
  const claim = mkdtempSync(`${lock}-`)
  const until = Date.now() + LOCK_GIVE_UP_MS
  try {
    writeFileSync(join(claim, owner), '')
    for (;;) {
      try {
        renameSync(claim, lock)
        break
      } catch (err) {
        if (!['ENOTEMPTY', 'EEXIST'].includes(errorCode(err))) throw err
        if (Date.now() > until)
          throw Object.assign(new Error(`EBUSY: another save of this file is running, ${lock}`), {
            code: 'EBUSY',
          })
        dropDeadOwner(lock)
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_WAIT_MS)
      }
    }
  } catch (err) {
    discard(claim)
    throw err
  }
  return () => {
    attempt(() => unlinkSync(join(lock, owner)))
    // fails, harmlessly, when the next owner is already in
    attempt(() => rmdirSync(lock))
  }
}

/** a refused flush (cloud folder, AV lock, no fsync there) weakens durability only */
const TOLERATED_SYNC_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'EINVAL', 'ENOSYS'])

function flush(fd: number): void {
  try {
    fsyncSync(fd)
  } catch (err) {
    if (!TOLERATED_SYNC_CODES.has(errorCode(err))) throw err
  }
}

/** a file of ours that is about to be the only copy of something */
function writeFlushed(path: string, bytes: Uint8Array | string): void {
  writeFileSync(path, bytes)
  const fd = openSync(path, 'r+')
  try {
    flush(fd)
  } finally {
    closeSync(fd)
  }
}

/** writes `bytes` over `abs`; a failure says whether the file had been opened, so truncated */
function overwrite(abs: string, bytes: Uint8Array | string): void {
  const fd = openSync(abs, 'w')
  try {
    try {
      writeFileSync(fd, bytes)
      flush(fd)
    } finally {
      closeSync(fd)
    }
  } catch (err) {
    throw Object.assign(err as Error, { targetOpened: true })
  }
}

/**
 * The new bytes are complete in a folder of the user's own, and what the file
 * holds is backed up there, before the file is opened. A write that fails puts
 * that back. Where this fails too, the copy and the new bytes are held until a
 * later save lands, and the error says where the finished file is. The first
 * copy held is never written over, and never restored by a later attempt. A
 * retry that fails leaves its own bytes there even when it put back what it
 * found, since that may be the file an earlier attempt damaged.
 */
function writeInPlaceFromAway(abs: string, bytes: Uint8Array | string): void {
  const { stagePrefix, held, finished, lock } = placesFor(abs)
  const stage = mkdtempSync(stagePrefix)
  let spent = true
  try {
    const staged = join(stage, basename(abs))
    writeFlushed(staged, bytes)
    const unlock = lockFile(lock)
    try {
      // a file that cannot be backed up is not opened
      const before = readFileSync(abs)
      const copy = join(stage, BEFORE)
      writeFlushed(copy, before)
      mkdirSync(held, { recursive: true, mode: 0o700 })
      const first = !isThere(join(held, FIRST))
      const backup = join(held, first ? FIRST : LATEST)
      const retry = !first || isThere(finished)
      renameSync(copy, backup)
      try {
        overwrite(abs, bytes)
      } catch (err) {
        const opened = (err as { targetOpened?: boolean }).targetOpened === true
        const putBack = opened && attempt(() => overwrite(abs, before))
        if (putBack && !retry) {
          discard(held)
          throw err
        }
        let kept = finished
        if (!attempt(() => renameSync(staged, kept))) {
          kept = staged
          spent = false
        }
        // a copy of what the file still holds would only go stale
        if (putBack || !opened) discard(backup)
        if (err instanceof Error) err.message += ` (the finished file was kept at ${kept})`
        throw err
      }
      discard(held)
    } finally {
      unlock()
    }
  } finally {
    if (spent) discard(stage)
  }
}

export interface OutputOptions {
  /** used when `spec` is absent (edit in place, derived name) */
  fallback?: string
  /** the user passed --force: overwrite an existing output, write a GUI-open file */
  force?: boolean
  /** refuse an existing output (create/convert) unless forced */
  fresh?: boolean
}

/**
 * The single place an output path is resolved, policy-checked and its
 * directory created. A file the running GenOffice shell has open is refused
 * without --force, so a CLI edit cannot race the editor's own save.
 */
export function resolveOutput(
  spec: string | undefined,
  ctx: PathContext,
  opts: OutputOptions = {},
): string {
  // `--out=` parses to an empty string, not to undefined: falling through to
  // the fallback would redirect the write onto the input file, so refuse the
  // empty value the way the fallback's absence is refused
  if (spec === '') throw new CliError(EXIT.usage, 'missing --out <path>', undefined, MISSING)
  const abs = spec ? (isAbsolute(spec) ? spec : resolve(ctx.cwd, spec)) : opts.fallback
  if (!abs) throw new CliError(EXIT.usage, 'missing --out <path>', undefined, MISSING)
  assertAllowed(abs, ctx.env, 'write')
  if (opts.fresh && !opts.force && existsSync(abs)) {
    throw new CliError(EXIT.file, `output exists: ${abs} (use --force to overwrite)`, undefined, {
      reason: 'output_exists',
      suggestion: 'pass --force to overwrite, or choose another --out',
    })
  }
  if (!opts.force) assertNotOpenInGui(abs, ctx.env)
  mkdirSync(dirname(abs), { recursive: true })
  return abs
}

export function readInput(abs: string): Uint8Array {
  const buf = readFileSync(abs)
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

export function extension(path: string): string {
  return extname(path).slice(1).toLowerCase()
}
