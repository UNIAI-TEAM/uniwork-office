import { createHash, randomBytes } from 'node:crypto'
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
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
const ORIGINAL = '.held-original'
const LEFT = '.held-left'
const LOCK_WAIT_MS = 50
const LOCK_GIVE_UP_MS = 30_000
const LOCK_ABANDONED_MS = 10 * 60_000

const userId = () => process.getuid?.() ?? 0
const errorCode = (err: unknown) => (err as NodeJS.ErrnoException).code ?? ''
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

/** cleaning up never turns a write that landed into a failure, nor hides why one did not */
function discard(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch {
    // left for the system to clear
  }
}

function placesFor(abs: string) {
  let real = abs
  try {
    real = realpathSync(abs)
  } catch {
    // the name as given stands
  }
  const prefix = join(tmpdir(), `uniwork-save-${userId()}-${sha256(real).slice(0, 16)}`)
  return { stagePrefix: `${prefix}-`, held: `${prefix}.held`, lock: `${prefix}.lock` }
}

/** False when there is none; a folder someone else made is neither read nor written. */
function isOwnFolder(path: string): boolean {
  let found
  try {
    found = lstatSync(path)
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return false
    throw err
  }
  if (found.isDirectory() && found.uid === userId() && (found.mode & 0o077) === 0) return true
  throw Object.assign(new Error(`EACCES: not a private folder of this user, ${path}`), {
    code: 'EACCES',
  })
}

function isAbandoned(lock: string): boolean {
  let pid: number
  try {
    if (Date.now() - statSync(lock).mtimeMs > LOCK_ABANDONED_MS) return true
    pid = Number(readFileSync(join(lock, 'pid'), 'utf8'))
  } catch {
    return false
  }
  if (!(pid > 0)) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (err) {
    return errorCode(err) === 'ESRCH'
  }
}

/** one process at a time writes a file in place; returns the release */
function lockFile(lock: string): () => void {
  const until = Date.now() + LOCK_GIVE_UP_MS
  for (;;) {
    try {
      mkdirSync(lock, { mode: 0o700 })
      break
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') throw err
      if (Date.now() > until)
        throw Object.assign(new Error(`EBUSY: another save of this file is running, ${lock}`), {
          code: 'EBUSY',
        })
      if (isAbandoned(lock)) {
        // only one waiter gets it away; one made in the meantime is handed back
        const aside = `${lock}.${randomBytes(4).toString('hex')}`
        try {
          renameSync(lock, aside)
          if (isAbandoned(aside)) discard(aside)
          else renameSync(aside, lock)
        } catch {
          // another waiter was first
        }
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_WAIT_MS)
    }
  }
  const release = () => discard(lock)
  try {
    writeFileSync(join(lock, 'pid'), String(process.pid))
  } catch (err) {
    release()
    throw err
  }
  return release
}

/** A held original stands until someone else has written the file. */
function heldStillStands(held: string, abs: string): boolean {
  if (!existsSync(join(held, ORIGINAL))) return false
  try {
    return sha256(readFileSync(abs)) === readFileSync(join(held, LEFT), 'utf8')
  } catch {
    // no note of what was left: a write stopped in the middle
    return true
  }
}

/** writes `bytes` over `abs`; a failure says whether the file had been opened, so truncated */
function overwrite(abs: string, bytes: Uint8Array | string): void {
  const fd = openSync(abs, 'w')
  try {
    try {
      writeFileSync(fd, bytes)
    } finally {
      closeSync(fd)
    }
  } catch (err) {
    throw Object.assign(err as Error, { targetOpened: true })
  }
}

/**
 * The new bytes are complete in the system temp folder, and what the file holds
 * is backed up there, before the file is opened. A write that fails may have
 * left the file half-written, so what it held is put back. Where that fails too,
 * the original and the new bytes are held until a later save lands, and the
 * error says where the finished file is.
 */
function writeInPlaceFromAway(abs: string, bytes: Uint8Array | string): void {
  const places = placesFor(abs)
  const stage = mkdtempSync(places.stagePrefix)
  let spent = true
  try {
    const staged = join(stage, basename(abs))
    writeFileSync(staged, bytes)
    const unlock = lockFile(places.lock)
    try {
      const { held } = places
      const original = join(held, ORIGINAL)
      const holding = isOwnFolder(held) && heldStillStands(held, abs)
      if (!holding) {
        // a file that cannot be backed up is not opened
        const copy = join(stage, ORIGINAL)
        writeFileSync(copy, readFileSync(abs))
        if (!isOwnFolder(held)) mkdirSync(held, { mode: 0o700 })
        renameSync(copy, original)
      }
      rmSync(join(held, LEFT), { force: true })
      try {
        overwrite(abs, bytes)
      } catch (err) {
        const opened = (err as { targetOpened?: boolean }).targetOpened === true
        let putBack = false
        if (opened) {
          try {
            overwrite(abs, readFileSync(original))
            putBack = true
          } catch {
            // the original stays held
          }
        }
        if (putBack) {
          discard(held)
          throw err
        }
        let kept = join(held, basename(abs))
        try {
          renameSync(staged, kept)
        } catch {
          kept = staged
          spent = false
        }
        if (!opened && !holding) discard(original)
        else {
          try {
            writeFileSync(join(held, LEFT), sha256(readFileSync(abs)))
          } catch {
            // the original then stands whatever the file holds
          }
        }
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
