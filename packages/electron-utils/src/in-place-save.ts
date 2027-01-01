/**
 * The save for a folder that takes no new file around a document that still
 * takes a write (a shared folder where files may be changed but not added): no
 * temp can be created beside the document, so the new bytes are completed in
 * the system temp folder and copied into it.
 *
 * The document is opened for writing only once what it holds is safe elsewhere.
 * A write that fails puts it back; where that fails too, a folder in the temp
 * folder holds the original and the newest finished bytes until a later save
 * lands or the original is back.
 *
 * packages/cli/src/fs.ts does the same under the same names, so the two never
 * write one document at once.
 */
import { createHash, randomBytes } from 'node:crypto'
import {
  accessSync,
  constants,
  createReadStream,
  lstatSync,
  mkdirSync,
  realpathSync,
} from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { copyFileExclusive, copyFileInPlace } from './copy-file'

/** in the held folder: what the document held, and the hash of what a failed write left in it */
const ORIGINAL = '.held-original'
const LEFT = '.held-left'

const LOCK_WAIT_MS = 50
const LOCK_GIVE_UP_MS = 30_000
/** older than any copy takes, whatever became of the process that made it */
const LOCK_ABANDONED_MS = 10 * 60_000

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code ?? ''
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const userId = () => process.getuid?.() ?? 0
const remove = (path: string) => rm(path, { recursive: true, force: true }).catch(() => {})

/** Windows reports every folder as writable here, so nothing changes there. */
export function onlyTheFileTakesWrites(filePath: string): boolean {
  if (process.platform === 'win32') return false
  try {
    accessSync(dirname(filePath), constants.W_OK)
    return false
  } catch {
    // the folder refuses; the document decides
  }
  try {
    accessSync(filePath, constants.W_OK)
    return true
  } catch {
    return false
  }
}

const inPlaceQueue = new Map<string, Promise<void>>()

/**
 * `fill` writes the new bytes to the path it is given and flushes them; `sync`
 * flushes the backup. Asked without a turn of the event loop, so saves of one
 * document queue in the order they were called.
 */
export async function writeInPlaceFromAway(
  filePath: string,
  fill: (tempPath: string) => Promise<void>,
  sync: (path: string) => Promise<void>,
): Promise<void> {
  const run = (inPlaceQueue.get(filePath) ?? Promise.resolve()).then(() =>
    stageAndSave(filePath, fill, sync),
  )
  const tail = run.catch(() => {})
  inPlaceQueue.set(filePath, tail)
  try {
    await run
  } finally {
    if (inPlaceQueue.get(filePath) === tail) inPlaceQueue.delete(filePath)
  }
}

/** What every process of this user saving one document agrees on. */
function placesFor(filePath: string) {
  let real = filePath
  try {
    real = realpathSync(filePath)
  } catch {
    // the name as given stands
  }
  const hash = createHash('sha256').update(real).digest('hex').slice(0, 16)
  const prefix = join(tmpdir(), `uniwork-save-${userId()}-${hash}`)
  return { stagePrefix: `${prefix}-`, held: `${prefix}.held`, lock: `${prefix}.lock` }
}

async function stageAndSave(
  filePath: string,
  fill: (tempPath: string) => Promise<void>,
  sync: (path: string) => Promise<void>,
): Promise<void> {
  const places = placesFor(filePath)
  const stage = await mkdtemp(places.stagePrefix)
  let spent = true
  try {
    const staged = join(stage, basename(filePath))
    await fill(staged)
    const unlock = await lockDocument(places.lock)
    try {
      await writeOverDocument(filePath, stage, places.held, sync, () => {
        spent = false
      })
    } finally {
      await unlock()
    }
  } finally {
    if (spent) await remove(stage)
  }
}

async function writeOverDocument(
  filePath: string,
  stage: string,
  held: string,
  sync: (path: string) => Promise<void>,
  keepStage: () => void,
): Promise<void> {
  const staged = join(stage, basename(filePath))
  const original = join(held, ORIGINAL)
  const holding = isOwnFolder(held) && (await heldStillStands(held, filePath))
  if (!holding) {
    // a document that cannot be backed up is not opened
    const copy = join(stage, ORIGINAL)
    await copyFileExclusive(filePath, copy)
    await sync(copy)
    makeOwnFolder(held)
    await rename(copy, original)
  }
  // without it the held original stands, which is right if the process stops mid-write
  await rm(join(held, LEFT), { force: true })
  try {
    await copyFileInPlace(staged, filePath)
  } catch (error) {
    const opened = (error as { targetOpened?: boolean }).targetOpened === true
    const putBack =
      opened &&
      (await copyFileInPlace(original, filePath).then(
        () => true,
        () => false,
      ))
    if (putBack) {
      await remove(held)
      throw error
    }
    await rename(staged, join(held, basename(filePath))).catch(keepStage)
    // a copy taken of a document nothing touched would only go stale
    if (!opened && !holding) await remove(original)
    else await noteWhatIsLeft(held, filePath)
    throw error
  }
  await remove(held)
}

/** A held original stands until someone else has written the document. */
async function heldStillStands(held: string, filePath: string): Promise<boolean> {
  const there = await stat(join(held, ORIGINAL)).then(
    (stats) => stats.isFile(),
    () => false,
  )
  if (!there) return false
  const left = await readFile(join(held, LEFT), 'utf8').catch(() => null)
  if (left === null) return true
  const now = await sha256Of(filePath).catch(() => null)
  return now === null || now === left
}

async function noteWhatIsLeft(held: string, filePath: string): Promise<void> {
  try {
    await writeFile(join(held, LEFT), await sha256Of(filePath))
  } catch {
    // the original then stands whatever the document holds
  }
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/**
 * False when there is none. The temp folder is shared on some systems and these
 * names can be guessed: a folder someone else made is neither read nor written.
 */
function isOwnFolder(path: string): boolean {
  let found
  try {
    found = lstatSync(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
  if (found.isDirectory() && found.uid === userId() && (found.mode & 0o077) === 0) return true
  throw Object.assign(new Error(`EACCES: not a private folder of this user, ${path}`), {
    code: 'EACCES',
  })
}

function makeOwnFolder(path: string): void {
  try {
    mkdirSync(path, { mode: 0o700 })
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error
    isOwnFolder(path)
  }
}

/** One process at a time writes a document in place. Resolves to the release. */
async function lockDocument(lock: string): Promise<() => Promise<void>> {
  const until = Date.now() + LOCK_GIVE_UP_MS
  for (;;) {
    try {
      await mkdir(lock, { mode: 0o700 })
      break
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error
      if (Date.now() > until)
        throw Object.assign(new Error(`EBUSY: another save of this file is running, ${lock}`), {
          code: 'EBUSY',
        })
      if (await isAbandoned(lock)) await takeAway(lock)
      await sleep(LOCK_WAIT_MS)
    }
  }
  const release = () => remove(lock)
  try {
    await writeFile(join(lock, 'pid'), String(process.pid))
  } catch (error) {
    await release()
    throw error
  }
  return release
}

async function isAbandoned(lock: string): Promise<boolean> {
  const made = await stat(lock).catch(() => null)
  if (!made) return false
  if (Date.now() - made.mtimeMs > LOCK_ABANDONED_MS) return true
  const pid = Number(await readFile(join(lock, 'pid'), 'utf8').catch(() => ''))
  if (!(pid > 0)) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return errorCode(error) === 'ESRCH'
  }
}

/** Only one waiter gets an abandoned lock away; one made in the meantime is handed back. */
async function takeAway(lock: string): Promise<void> {
  const aside = `${lock}.${randomBytes(4).toString('hex')}`
  try {
    await rename(lock, aside)
  } catch {
    return
  }
  if (await isAbandoned(aside)) await remove(aside)
  else await rename(aside, lock).catch(() => {})
}
