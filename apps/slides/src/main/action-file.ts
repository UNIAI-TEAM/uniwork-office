/** Action Settings links to a file outside the deck: where the link leads and whether it may be opened. */
import { isAbsolute, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isNetworkPath, mayTouchPath } from '@genoffice/electron-utils/network-path'

/**
 * The local path a link's target names: a file: URL as it stands, a relative
 * path beside the deck. null for any other scheme, a remote host, or a
 * relative path when the deck has not been saved anywhere yet.
 */
export function actionFilePath(target: string, deckPath: string | null): string | null {
  const text = target.trim()
  if (!text) return null
  // a network path leaves this computer as soon as it is asked about, even before the yes
  const reachable = (path: string) =>
    mayTouchPath(path, deckPath ? [dirname(deckPath)] : []) ? path : null
  if (/^file:/i.test(text)) {
    try {
      const url = new URL(text)
      // a host other than this machine would send the system off to a network share
      if (url.hostname && url.hostname !== 'localhost') return null
      url.hostname = ''
      return reachable(fileURLToPath(url))
    } catch {
      return null
    }
  }
  if (/^[a-z][a-z0-9+.-]+:/i.test(text) || text.startsWith('\\\\')) return null
  let path = text
  try {
    path = decodeURIComponent(text)
  } catch {
    // a literal percent sign in a file name
  }
  // a \\host spelling is not "absolute" on every system, and is refused on all of them alike
  if (isAbsolute(path) || isNetworkPath(path)) return reachable(path)
  return deckPath ? resolve(dirname(deckPath), path) : null
}

export { opensAsProgram } from '@genoffice/electron-utils/program-files'
