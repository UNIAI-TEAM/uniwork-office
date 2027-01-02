/** A short file error for a status line. Electron can deliver the same Node
 * error either as an object or as a serialized IPC message. */
export function shortFileError(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null
  if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,31}$/.test(code)) return code
  const message = (error instanceof Error ? error.message : String(error ?? ''))
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '')
    .split(/\r?\n/, 1)[0]!
    .trim()
  const errno = /^(E[A-Z0-9_]+):/.exec(message)
  if (errno) return errno[1]!
  return message.length > 60 ? message.slice(0, 59) + '…' : message
}

const REFUSED_CODE = /\b(?:EACCES|EPERM|EROFS)\b/
/** The Sheets engine words the same refusals as the OS does: 1 EPERM, 13 EACCES, 30 EROFS. */
const REFUSED_OS_ERROR = /\(os error (?:1|13|30)\)/
/** Windows numbers its own: 5 access denied, 32 and 33 a file another program holds.
 * Elsewhere those numbers are other failures (a disk error, a broken pipe). */
const REFUSED_WINDOWS_ERROR = /\(os error (?:5|32|33)\)/
const onWindows = (): boolean =>
  typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent)

/**
 * The file or its folder refused the write (locked, no permission, read-only
 * volume). Saving again changes nothing: the document has to go elsewhere.
 */
export function isWriteRefused(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  if (typeof code === 'string' && code) return REFUSED_CODE.test(code)
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (onWindows() && REFUSED_WINDOWS_ERROR.test(message)) return true
  return /\b(?:EACCES|EPERM|EROFS): /.test(message) || REFUSED_OS_ERROR.test(message)
}
