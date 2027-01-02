/**
 * `A1` -> zero-based row/column, matching the save path's coordinates.
 *
 * Exported because a reader that has to ask the redaction index about a cell
 * only has its address, and a second parser would be a second set of edges.
 */
export function parseAddressParts(address: string): { row: number; column: number } | null {
  const match = /^([A-Z]+)(\d+)$/.exec(address.toUpperCase())
  if (!match) return null
  const letters = match[1]!
  const digits = match[2]!
  let column = 0
  for (const ch of letters) column = column * 26 + (ch.charCodeAt(0) - 64)
  return { row: Number(digits) - 1, column: column - 1 }
}
