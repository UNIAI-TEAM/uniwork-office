import { createHash } from 'node:crypto'
import { createReadStream, type BigIntStats } from 'node:fs'
import { mkdtemp, open, rm, stat } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { savePptxToFile, type OpenedPptx } from '@genoffice/pptx-engine'
import { atomicCopyFileExclusive, atomicWriteVia } from '@genoffice/electron-utils/atomic-write'
import type { Session } from '../session/state'
import { tm } from './i18n-main'

/** `file` is absent when only the content is known. */
type Stamp = { file?: BigIntStats; hash: string }
const versions = new WeakMap<Session, Stamp>()
const publishing = new WeakMap<Session, Promise<void>>()

/** Streamed: a deck can be hundreds of megabytes. */
async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

const fileState = (path: string) => stat(path, { bigint: true })

/**
 * The change time counts because a program can put the size and modification time back. Where a
 * volume keeps no stable file id, the states never match and the content decides.
 */
const sameFile = (a: BigIntStats, b: BigIntStats) => sameWrite(a, b) && a.ctimeNs === b.ctimeNs
const sameWrite = (a: BigIntStats, b: BigIntStats) =>
  a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs

/** What other programs did to the file since `baseline`. */
async function outsideChange(
  path: string,
  baseline: Stamp,
): Promise<'none' | 'changed' | 'missing'> {
  try {
    const before = await fileState(path)
    if (baseline.file && sameFile(before, baseline.file)) return 'none'
    // A first save to UniWork or a move to another volume leaves the same bytes in a new file.
    if ((await hashFile(path)) !== baseline.hash) return 'changed'
    // it can be replaced while it is read
    return sameFile(before, await fileState(path)) ? 'none' : 'changed'
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing'
    throw error
  }
}

/** Stamp the opened handle (not a later lookup of its potentially replaced path). */
export async function readDeckFile(path: string) {
  const file = await open(path, 'r')
  try {
    const state = await file.stat({ bigint: true })
    const raw = await file.readFile()
    const stamp: Stamp = { file: state, hash: createHash('sha256').update(raw).digest('hex') }
    return { bytes: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength), stamp }
  } finally {
    await file.close()
  }
}

export function noteDeckVersion(session: Session, stamp: Stamp): void {
  versions.set(session, stamp)
}

/** The app itself put `bytes` in the session's file: anything else there is an outside change. */
export function noteDeckContent(session: Session, bytes: Uint8Array): void {
  versions.set(session, { hash: createHash('sha256').update(bytes).digest('hex') })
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
export function publishSessionFile(
  session: Session,
  path: string,
  overwrite: boolean,
  write: (tmp: string) => Promise<void>,
  /** the user just agreed to replace whatever is at `path` */
  replaceConfirmed = false,
): Promise<void> {
  // decided now, not at its turn: a Save As ahead of it moves the session to another file
  const inPlace =
    !replaceConfirmed && !!session.path && relative(session.path, path) === '' ? session.path : null
  const turn = (publishing.get(session) ?? Promise.resolve()).then(() =>
    publish(session, path, overwrite, write, inPlace),
  )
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
  /** the session's own file, when that is what is being saved */
  inPlace: string | null,
) {
  let written: Required<Stamp> | undefined
  const stage = async (tmp: string) => {
    await write(tmp)
    written = { file: await fileState(tmp), hash: await hashFile(tmp) }
  }
  if (!overwrite) {
    const dir = await mkdtemp(join(dirname(path), '.slides-save-'))
    const tmp = join(dir, 'deck.pptx')
    try {
      await stage(tmp)
      await atomicCopyFileExclusive(tmp, path)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  } else {
    let recreated = false
    await atomicWriteVia(path, async (tmp) => {
      await stage(tmp)
      if (inPlace !== null && session.path !== inPlace)
        throw new Error('Presentation moved to another file')
      const baseline = inPlace !== null && versions.get(session)
      const change = baseline ? await outsideChange(path, baseline) : 'none'
      if (change === 'changed') throw new Error(tm('errDeckChanged'))
      if (change === 'none') return
      // A missing file is no conflict: Save creates it again. It must only create, because another
      // program can put its own file back meanwhile, so the replacing rename is called off.
      await atomicCopyFileExclusive(tmp, path).catch((error: NodeJS.ErrnoException) => {
        throw error.code === 'EEXIST' ? new Error(tm('errDeckChanged')) : error
      })
      recreated = true
      throw new Error('already published')
    }).catch((error: unknown) => {
      if (!recreated) throw error
    })
  }
  const landed = await fileState(path)
  // Only the change time moves with the rename. Anything else is already another program's file (or
  // a copied one): keep the staged state, so the next save compares the content.
  if (sameWrite(landed, written!.file)) written!.file = landed
  noteDeckVersion(session, written!)
}
