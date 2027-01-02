const FATAL_UTF8_DECODER = new TextDecoder('utf-8', { fatal: true })
// windows-1252 maps every byte, so this fallback can never fail
const WINDOWS_1252_DECODER = new TextDecoder('windows-1252')

export const UTF32_UNSUPPORTED =
  'Unsupported text encoding: BOM-declared UTF-32 cannot be decoded (UTF-8 and UTF-16 are supported)'

/**
 * BOM-aware text decode; invalid UTF-8 falls back to windows-1252 so callers
 * index what survives. null only for a BOM-declared UTF-32 file.
 */
export function decodeTextBytes(bytes: Uint8Array): string | null {
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff) return null
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    if (bytes[2] === 0 && bytes[3] === 0) return null // UTF-32LE BOM
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  const payload = bom ? bytes.subarray(3) : bytes
  try {
    return FATAL_UTF8_DECODER.decode(payload)
  } catch {
    return WINDOWS_1252_DECODER.decode(payload)
  }
}
