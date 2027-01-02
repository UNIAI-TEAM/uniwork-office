/**
 * The save for a folder that takes no new file around a document that still
 * takes a write (a shared folder where files may be changed but not added): no
 * temp can be created beside the document, so the new bytes are completed in a
 * folder of the user's own and copied into it.
 *
 * The document is opened for writing only once what it holds is safe elsewhere.
 * A write that fails puts that back, and both are flushed before they count: a
 * mount may take the bytes and refuse them only then. Where this fails too, the document's held
 * folder keeps the copy and the newest finished bytes until a later save lands.
 * A retry that fails leaves its own bytes there even when it put back what it
 * found, since that may be the file an earlier attempt damaged.
 * The first copy held is never written over, and never restored by a later
 * attempt, which puts back only what it found itself: nothing has to be guessed
 * about who wrote the document in between.
 *
 * packages/cli/src/fs.ts does the same under the same names, so the two never
 * write one document at once.
 */
import { createHash, randomBytes } from 'node:crypto'
import { accessSync, constants, mkdirSync, realpathSync, statSync } from 'node:fs'
import { mkdtemp, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { copyFileExclusive, copyFileInPlace } from './copy-file'

/** in the held folder: what the document held at the first failure, and at the last attempt */
const FIRST = '.held-original'
const LATEST = '.held-latest'
const BEFORE = '.held-before'
const OWNER = 'owner-'

const LOCK_WAIT_MS = 50
const LOCK_GIVE_UP_MS = 30_000

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code ?? ''
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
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

/**
 * The same folder for every process of this user, whatever its TMPDIR or HOME
 * says. An account that cannot be looked up stops the save: a folder guessed
 * from HOME would hold another lock.
 */
function stateRoot(): string {
  return join(userInfo().homedir, '.uniwork-office', 'save-recovery')
}

/** What every process saving one document agrees on. */
function placesFor(filePath: string) {
  let real = filePath
  try {
    real = realpathSync(filePath)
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

async function stageAndSave(
  filePath: string,
  fill: (tempPath: string) => Promise<void>,
  sync: (path: string) => Promise<void>,
): Promise<void> {
  const places = placesFor(filePath)
  const stage = await mkdtemp(places.stagePrefix)
  let spent = true
  try {
    await fill(join(stage, basename(filePath)))
    const unlock = await lockDocument(places.lock)
    try {
      await writeOverDocument(filePath, stage, places, sync, () => {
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
  { held, finished }: { held: string; finished: string },
  sync: (path: string) => Promise<void>,
  keepStage: () => void,
): Promise<void> {
  const staged = join(stage, basename(filePath))
  // a document that cannot be backed up is not opened
  const copy = join(stage, BEFORE)
  await copyFileExclusive(filePath, copy)
  await sync(copy)
  mkdirSync(held, { recursive: true, mode: 0o700 })
  const first = !isThere(join(held, FIRST))
  const backup = join(held, first ? FIRST : LATEST)
  const retry = !first || isThere(finished)
  await rename(copy, backup)
  try {
    await copyFileInPlace(staged, filePath, { flush: true })
  } catch (error) {
    const opened = (error as { targetOpened?: boolean }).targetOpened === true
    const putBack =
      opened &&
      (await copyFileInPlace(backup, filePath, { flush: true }).then(
        () => true,
        () => false,
      ))
    if (putBack && !retry) {
      await remove(held)
      throw error
    }
    await rename(staged, finished).catch(keepStage)
    // a copy of what the document still holds would only go stale
    if (putBack || !opened) await remove(backup)
    throw error
  }
  await remove(held)
}

/** Only a missing file is absent: on any doubt the held copy is left alone. */
function isThere(path: string): boolean {
  try {
    statSync(path)
    return true
  } catch (error) {
    return errorCode(error) !== 'ENOENT'
  }
}

/**
 * One process at a time writes a document in place. The lock is a folder that
 * arrives by rename with its owner's file already in it, so it is never held
 * without one, and an empty folder is free. A lock is broken only when its
 * process is gone, by removing that owner's own file. Resolves to the release.
 */
async function lockDocument(lock: string): Promise<() => Promise<void>> {
  const owner = `${OWNER}${process.pid}-${randomBytes(4).toString('hex')}`
  const claim = await mkdtemp(`${lock}-`)
  const until = Date.now() + LOCK_GIVE_UP_MS
  try {
    await writeFile(join(claim, owner), '')
    for (;;) {
      try {
        await rename(claim, lock)
        break
      } catch (error) {
        if (!['ENOTEMPTY', 'EEXIST'].includes(errorCode(error))) throw error
        if (Date.now() > until)
          throw Object.assign(new Error(`EBUSY: another save of this file is running, ${lock}`), {
            code: 'EBUSY',
          })
        await dropDeadOwner(lock)
        await sleep(LOCK_WAIT_MS)
      }
    }
  } catch (error) {
    await remove(claim)
    throw error
  }
  return async () => {
    await unlink(join(lock, owner)).catch(() => {})
    // fails, harmlessly, when the next owner is already in
    await rmdir(lock).catch(() => {})
  }
}

async function dropDeadOwner(lock: string): Promise<void> {
  for (const name of await readdir(lock).catch(() => [] as string[])) {
    const pid = name.startsWith(OWNER) ? Number(name.slice(OWNER.length).split('-')[0]) : 0
    if (pid > 0 && !isRunning(pid)) await unlink(join(lock, name)).catch(() => {})
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) !== 'ESRCH'
  }
}
