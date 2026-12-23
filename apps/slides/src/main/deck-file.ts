import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, open, rm, stat } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { savePptxToFile, type OpenedPptx } from '@genoffice/pptx-engine'
import { atomicCopyFileExclusive, atomicWriteVia } from '@genoffice/electron-utils/atomic-write'
import type { Session } from '../session/state'
import { tm } from './i18n-main'

type Stamp = { size: number; mtimeMs: number; hash: string }
const versions = new WeakMap<Session, Stamp>()
const publishing = new WeakMap<Session, Promise<void>>()

/** Streamed: a deck can be hundreds of megabytes. */
async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

/** Another program wrote the file since `baseline`. A missing file is no conflict: Save recreates it. */
async function changedOutside(path: string, baseline: Stamp): Promise<boolean> {
  try {
    const { size, mtimeMs } = await stat(path)
    if (size === baseline.size && mtimeMs === baseline.mtimeMs) return false
    // A first save to UniWork or a move to another volume leaves the same bytes in a new file.
    return (await hashFile(path)) !== baseline.hash
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/** Stamp the opened handle (not a later lookup of its potentially replaced path). */
export async function readDeckFile(path: string) {
  const file = await open(path, 'r')
  try {
    const { size, mtimeMs } = await file.stat()
    const raw = await file.readFile()
    const stamp: Stamp = { size, mtimeMs, hash: createHash('sha256').update(raw).digest('hex') }
    return { bytes: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength), stamp }
  } finally {
    await file.close()
  }
}

export function noteDeckVersion(session: Session, stamp: Stamp): void {
  versions.set(session, stamp)
}

/** The next write is not checked; it records the file again. */
export function forgetDeckVersion(session: Session): void {
  versions.delete(session)
}

export const writeDeckFile = (opened: OpenedPptx, path: string) =>
  atomicWriteVia(path, (tmp) => savePptxToFile(opened, tmp))

/** Publish a complete package. Save As to another path does not inherit the source's stamp. */
export async function writeSessionDeck(
  session: Session,
  path: string,
  overwrite = true,
  replaceConfirmed = false,
) {
  return publishSessionFile(
    session,
    path,
    overwrite,
    (tmp) => savePptxToFile(session.opened, tmp),
    replaceConfirmed,
  )
}

/**
 * Also used when the generated deck was already serialized to bytes. One write per session at a
 * time: two windows or an agent can save the same deck, and neither is an outside change.
 */
export function publishSessionFile(...args: Parameters<typeof publish>): Promise<void> {
  const [session] = args
  const turn = (publishing.get(session) ?? Promise.resolve()).then(() => publish(...args))
  publishing.set(
    session,
    turn.catch(() => {}),
  )
  return turn
}

async function publish(
  session: Session,
  path: string,
  overwrite: boolean,
  write: (tmp: string) => Promise<void>,
  /** the user just agreed to replace whatever is at `path` */
  replaceConfirmed = false,
) {
  const baseline =
    !replaceConfirmed &&
    session.path &&
    relative(session.path, path) === '' &&
    versions.get(session)
  let hash = ''
  if (!overwrite) {
    const dir = await mkdtemp(join(dirname(path), '.slides-save-'))
    const tmp = join(dir, 'deck.pptx')
    try {
      await write(tmp)
      hash = await hashFile(tmp)
      await atomicCopyFileExclusive(tmp, path)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  } else {
    await atomicWriteVia(path, async (tmp) => {
      await write(tmp)
      hash = await hashFile(tmp)
      if (baseline && (await changedOutside(path, baseline))) throw new Error(tm('errDeckChanged'))
    })
  }
  const { size, mtimeMs } = await stat(path)
  noteDeckVersion(session, { size, mtimeMs, hash })
}
