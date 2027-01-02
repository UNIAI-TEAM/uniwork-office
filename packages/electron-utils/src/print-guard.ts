/**
 * A print page is loaded as a local file, so unlike an editor page it can open a picture on another
 * computer by itself (file://host/…), and Windows then goes there. This refuses such requests of a
 * print window, before anything is opened. Everything else it loads stays as it is.
 */
import { tmpdir } from 'node:os'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Session } from 'electron'
import { mayTouchPath } from './network-path'

/** whether a print page may open this file: address, given the folders it was printed from */
export function mayPrintFile(url: string, folders: Iterable<string>): boolean {
  let path: string
  try {
    path = fileURLToPath(url)
  } catch {
    return false
  }
  return mayTouchPath(path, folders)
}

interface Guard {
  /** print windows by webContents id, with the folders each may read on a share */
  windows: Map<number, string[]>
  sessions: WeakSet<object>
}

// a session takes one listener: shell and editor bundles may load separate copies of this module
const key = Symbol.for('uniwork.office.print-guard')
const holder = globalThis as Record<symbol, Guard | undefined>
const guard = (holder[key] ??= { windows: new Map(), sessions: new WeakSet() })

/**
 * Call before the print window loads; call the returned function once the window is done.
 * `documentPath` is the file being printed: one opened from a share still prints its pictures.
 */
export function guardPrintWindow(
  contents: { id: number; session: Session },
  documentPath?: string | null,
): () => void {
  const { id, session } = contents
  // the page itself is written to the temp folder, wherever that is
  guard.windows.set(id, documentPath ? [tmpdir(), dirname(documentPath)] : [tmpdir()])
  if (!guard.sessions.has(session)) {
    guard.sessions.add(session)
    session.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (details, respond) => {
      const folders = guard.windows.get(details.webContentsId ?? -1)
      respond({ cancel: folders !== undefined && !mayPrintFile(details.url, folders) })
    })
  }
  return () => {
    guard.windows.delete(id)
  }
}
