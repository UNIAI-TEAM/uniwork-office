import type { TableBlock } from './ir'

interface GridRow {
  heightPt: number
  colStarts: number[]
  /** Only restart cells with a continuation have an entry. */
  rowSpans?: number[]
}

/** Measured grid used by the slide and worksheet exporters, in PDF points. */
export function measureTableGrid(block: TableBlock): GridRow[] {
  const rows = new Array<GridRow>(block.rows.length)
  let bottom = block.box.y0
  // Work upwards: the row below already knows the exclusive end of each
  // continuation chain. An overlapping column is not an exact cell start.
  let below: Map<number, number> | undefined
  for (let r = block.rows.length - 1; r >= 0; r--) {
    const cells = block.rows[r]!
    const colStarts = new Array<number>(cells.length)
    let continues: Map<number, number> | undefined
    let rowSpans: number[] | undefined
    let top: number | undefined
    let col = 0
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]!
      colStarts[i] = col
      if (cell.vMerge === 'continue') {
        continues ??= new Map()
        continues.set(col, below?.get(col) ?? r + 1)
      } else {
        top ??= cell.box.y1
        if (cell.vMerge === 'restart') {
          const end = below?.get(col)
          if (end !== undefined) (rowSpans ??= [])[i] = end - r
        }
      }
      col += Math.max(1, cell.gridSpan)
    }
    top ??= cells[0]?.box.y1 ?? block.box.y1 - r
    rows[r] = { colStarts, heightPt: Math.max(1, top - bottom), rowSpans }
    bottom = top
    below = continues
  }
  return rows
}
