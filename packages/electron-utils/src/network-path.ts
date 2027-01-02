/**
 * A path that names another computer (\\host, //host, \\?\UNC). Any file call on one, even asking
 * whether it exists, sends Windows to that computer, so such a path is judged by its words alone
 * first. Decode a percent-encoded path before it comes here.
 */
import { win32 } from 'node:path'

export function isNetworkPath(path: string): boolean {
  return /^[\\/]{2}/.test(path)
}

/**
 * Whether a file call may be made for `target`: it names no other computer, or it lies inside one
 * of `folders` on that same share (the folder of a document the person opened from there).
 */
export function mayTouchPath(target: string, folders: Iterable<string>): boolean {
  if (!isNetworkPath(target)) return true
  // Windows reads share and folder names without minding capitals
  const file = win32.resolve(target).toLowerCase()
  for (const folder of folders) {
    if (!isNetworkPath(folder)) continue
    const base = win32.resolve(folder).toLowerCase()
    if (file.startsWith(base.endsWith(win32.sep) ? base : base + win32.sep)) return true
  }
  return false
}
