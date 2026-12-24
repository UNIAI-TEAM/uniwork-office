import { describe, expect, it } from 'vitest'
import type { TableBlock, TableCellBlock } from '../src/ir'
import { measureTableGrid } from '../src/table-grid'

const cell = (top: number, gridSpan = 1, vMerge?: TableCellBlock['vMerge']): TableCellBlock => ({
  box: { x0: 0, x1: 10, y0: 0, y1: top },
  gridSpan,
  vMerge,
  blocks: [],
})

const measure = (rows: TableCellBlock[][]) =>
  measureTableGrid({
    kind: 'table',
    box: { x0: 0, x1: 50, y0: 0, y1: 100 },
    colWidthsPt: [10, 10, 10, 10, 10],
    rows,
  } satisfies TableBlock)

describe('measured table grid', () => {
  it('continues at exact column starts only, independently of overlapping spans and width changes', () => {
    const rows = measure([
      [cell(100, 2, 'restart'), cell(100, 1, 'restart'), cell(100, 1, 'restart')],
      [cell(100, 3, 'continue'), cell(80, 1, 'continue'), cell(82)],
      [cell(100, 1, 'continue'), cell(60, 3, 'restart')],
      [],
      [cell(100, 1, 'continue'), cell(60, 1, 'continue')],
    ])
    expect(rows.map((r) => r.colStarts)).toEqual([[0, 2, 3], [0, 3, 4], [0, 1], [], [0, 1]])
    expect(rows[0]!.rowSpans?.[0]).toBe(3)
    expect(rows[0]!.rowSpans?.[1]).toBeUndefined()
    expect(rows[0]!.rowSpans?.[2]).toBe(2)
    expect(rows.slice(1).every((r) => !r.rowSpans)).toBe(true)
  })

  it('uses the first non-continuation top, then the first cell, then the empty-row fallback', () => {
    const rows = measure([
      [cell(100, 1, 'restart'), cell(99)],
      [cell(100, 1, 'continue'), cell(78), cell(73)],
      [cell(52, 1, 'continue'), cell(48, 1, 'continue')],
      [],
      [cell(20)],
    ])
    // The empty row's top is 100 - 3; the preceding nonpositive pitch is clamped.
    expect(rows.map((r) => r.heightPt)).toEqual([22, 26, 1, 77, 20])
    expect(measure([])).toEqual([])
  })

  it('does not link across a gap or a new restart at the same column', () => {
    const rows = measure([
      [cell(100, 0), cell(100, 1, 'restart')],
      [cell(80, -2), cell(80, 1, 'continue')],
      [cell(60), cell(60, 1, 'restart')],
      [cell(40), cell(40, 1, 'continue')],
      [cell(20)],
      [cell(10), cell(10, 1, 'continue')],
    ])
    expect(rows.map((r) => r.colStarts)).toEqual([[0, 1], [0, 1], [0, 1], [0, 1], [0], [0, 1]])
    expect(rows.map((r) => r.rowSpans?.[1] ?? 1)).toEqual([2, 1, 2, 1, 1, 1])
  })
})
