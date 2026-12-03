import { statSync } from 'node:fs'

import { isValidFileName } from '@genoffice/electron-utils/default-save-dir'

/** True when the raw requested name is usable: surrounding whitespace is
    rejected instead of silently trimmed (the Home rename gate must reject
    "report " with a localized error rather than renaming to "report"). */
export function isValidRawRenameName(newName: string): boolean {
  if (newName !== newName.trim()) return false
  return isValidFileName(newName)
}

/** True when both paths resolve to the same on-disk file (same device +
    inode). Case-insensitive filesystems report the source itself for a
    case-only rename target, so callers use this instead of a bare exists
    check; on case-sensitive volumes two case variants are distinct files
    and must still trip the already-exists gate. */
export function isSameFile(a: string, b: string): boolean {
  try {
    const sa = statSync(a)
    const sb = statSync(b)
    return sa.dev === sb.dev && sa.ino === sb.ino
  } catch {
    return false
  }
}

/** Save As target for an open PDF, or null when the dialog was cancelled or
    the pick resolves to the open file itself (case/symlink variants included),
    which would otherwise copy a file onto itself. */
export function pdfSaveAsTarget(
  picked: { canceled: boolean; filePath?: string },
  currentPath: string,
): string | null {
  if (picked.canceled || !picked.filePath) return null
  if (picked.filePath === currentPath || isSameFile(picked.filePath, currentPath)) return null
  return picked.filePath
}
