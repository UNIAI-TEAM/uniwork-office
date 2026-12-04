import { mkdtemp, open, rm, stat } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { savePptxToFile, type OpenedPptx } from '@genoffice/pptx-engine'
import { atomicCopyFileExclusive, atomicWriteVia } from '@genoffice/electron-utils/atomic-write'
import type { Session } from '../session/state'
import { tm } from './i18n-main'

type Stamp = { size: number; mtimeMs: number }
const versions = new WeakMap<Session, Stamp>()

/** Stamp the opened handle (not a later lookup of its potentially replaced path). */
export async function readDeckFile(path: string) {
  const file = await open(path, 'r')
  try {
    const stamp = await file.stat()
    const raw = await file.readFile()
    return { bytes: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength), stamp }
  } finally {
    await file.close()
  }
}

export function noteDeckVersion(session: Session, stamp: Stamp): void {
  versions.set(session, stamp)
}

export const writeDeckFile = (opened: OpenedPptx, path: string) =>
  atomicWriteVia(path, (tmp) => savePptxToFile(opened, tmp))

/** Publish a complete package. Save As to another path does not inherit the source's stamp. */
export async function writeSessionDeck(session: Session, path: string, overwrite = true) {
  return publishSessionFile(session, path, overwrite, (tmp) => savePptxToFile(session.opened, tmp))
}

/** Also used when the generated deck was already serialized to bytes. */
export async function publishSessionFile(
  session: Session,
  path: string,
  overwrite: boolean,
  write: (tmp: string) => Promise<void>,
) {
  const baseline = session.path && relative(session.path, path) === '' && versions.get(session)
  if (!overwrite) {
    const dir = await mkdtemp(join(dirname(path), '.slides-save-'))
    const tmp = join(dir, 'deck.pptx')
    try {
      await write(tmp)
      await atomicCopyFileExclusive(tmp, path)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  } else {
    await atomicWriteVia(path, async (tmp) => {
      await write(tmp)
      if (!baseline) return
      const current = await stat(path)
      if (current.size !== baseline.size || current.mtimeMs !== baseline.mtimeMs)
        throw new Error(tm('errDeckChanged'))
    })
  }
  noteDeckVersion(session, await stat(path))
}
