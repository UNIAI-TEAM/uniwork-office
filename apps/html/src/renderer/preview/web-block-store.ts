/**
 * Which files are blocked from the web on this device, and the sites allowed for each (UNI-3062).
 * An entry exists only for a blocked file.
 */
import { readGuard, type PreviewGuard } from '../../shared/web-block'

const PREFIX = 'htmlapp.webBlock:'

/** a web path is `uniwork://files/<id>/<name>`: the id stays when the file is renamed */
const keyOf = (path: string): string =>
  PREFIX + path.replace(/^(uniwork:\/\/files\/[^/]+)\/.*$/, '$1')

export function readBlocked(path: string): PreviewGuard | null {
  let stored: string | null
  try {
    stored = localStorage.getItem(keyOf(path))
  } catch {
    return null
  }
  if (stored === null) return null
  // an unreadable entry still says the file was blocked
  try {
    return readGuard(JSON.parse(stored)) ?? { sites: [] }
  } catch {
    return { sites: [] }
  }
}

export function writeBlocked(path: string, guard: PreviewGuard): void {
  try {
    localStorage.setItem(keyOf(path), JSON.stringify({ sites: guard.sites }))
  } catch (err) {
    // the window still holds it
    console.warn('[html] the web block of this file could not be kept:', err)
  }
}
