import { statSync } from 'node:fs'

/** Read only: an older copy can contain the only unsaved edits from a lost session. */
export function recoveryCopyInfo(
  copyPath: string,
  originalPath?: string,
): { savedAtMs: number; diskNewer: boolean } | null {
  try {
    const copy = statSync(copyPath)
    if (!copy.isFile()) return null
    let diskNewer = false
    if (originalPath) {
      try {
        diskNewer = statSync(originalPath).mtimeMs >= copy.mtimeMs
      } catch {
        // Missing originals and unsaved workbooks still have recoverable edits.
      }
    }
    return { savedAtMs: copy.mtimeMs, diskNewer }
  } catch {
    return null
  }
}
