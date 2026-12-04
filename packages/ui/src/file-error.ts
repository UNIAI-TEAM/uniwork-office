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
