/** The same small wire shape is checked before IPC and again before starting GDI. */
export interface CopyEmfRequest {
  colWidths: number[]
  rowHeights: number[]
  cells: Array<Array<{ v: string; a: 'l' | 'r' | 'c' }>>
  merges: Array<{ r: number; c: number; rs: number; cs: number }>
}

const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
function invalid(): never {
  throw new Error('Invalid copied range for Windows clipboard.')
}
function edge(value: unknown, max: number): number[] {
  if (!Array.isArray(value) || !value.length || value.length > max) return invalid()
  let px = 0
  return value.map((n: unknown) => {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || (px += n) > 100_000)
      return invalid()
    return n
  })
}
function integer(n: unknown, min: number, max: number): number {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) return invalid()
  return n
}
export function parseCopyEmfRequest(input: unknown): CopyEmfRequest {
  if (!record(input)) return invalid()
  const colWidths = edge(input.colWidths, 16_384)
  const rowHeights = edge(input.rowHeights, 1_048_576)
  const rows = rowHeights.length
  const cols = colWidths.length
  if (rows * cols > 1_000_000 || !Array.isArray(input.cells) || input.cells.length !== rows)
    return invalid()
  let chars = 0
  const cells: CopyEmfRequest['cells'] = input.cells.map((row: unknown) => {
    if (!Array.isArray(row) || row.length !== cols) return invalid()
    return row.map((cell: unknown) => {
      if (
        !record(cell) ||
        typeof cell.v !== 'string' ||
        cell.v.length > 32_000 ||
        (chars += cell.v.length) > 4_000_000 ||
        (cell.a !== 'l' && cell.a !== 'r' && cell.a !== 'c')
      )
        return invalid()
      return { v: cell.v, a: cell.a }
    })
  })
  if (!Array.isArray(input.merges) || input.merges.length > 2_000) return invalid()
  const merges = input.merges.map((merge: unknown) => {
    if (!record(merge)) return invalid()
    const r = integer(merge.r, 0, rows - 1)
    const c = integer(merge.c, 0, cols - 1)
    return { r, c, rs: integer(merge.rs, 1, rows - r), cs: integer(merge.cs, 1, cols - c) }
  })
  return { colWidths, rowHeights, cells, merges }
}
