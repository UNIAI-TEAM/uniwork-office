// Drawings are mounted once per sheet, so rows that arrive with their own
// heights while scrolling must ask for a reinstall only when they reach one.
import { describe, expect, it } from 'vitest'

import { rowChangeReachesDrawings } from '../src/renderer/drawing-metrics'

const frames = [{ toRow: 12 }, { toRow: 40 }]
const rows = (startRow: number) => ({ ranges: [{ startRow, endRow: startRow + 3 }] })

describe('rowChangeReachesDrawings', () => {
  it('asks for a reinstall when a row above or inside a drawing changes', () => {
    for (const id of [
      'sheet.mutation.set-worksheet-row-height',
      'sheet.mutation.set-row-hidden',
      'sheet.mutation.set-row-visible',
    ]) {
      expect(rowChangeReachesDrawings(id, rows(0), frames)).toBe(true)
      expect(rowChangeReachesDrawings(id, rows(40), frames)).toBe(true)
    }
    expect(
      rowChangeReachesDrawings(
        'sheet.mutation.set-worksheet-row-auto-height',
        { rowsAutoHeightInfo: [{ row: 5, autoHeight: 40 }] },
        frames,
      ),
    ).toBe(true)
  })

  it('leaves the drawings alone for rows below them, other changes and bare sheets', () => {
    const id = 'sheet.mutation.set-worksheet-row-height'
    expect(rowChangeReachesDrawings(id, rows(41), frames)).toBe(false)
    expect(rowChangeReachesDrawings(id, rows(0), [])).toBe(false)
    expect(rowChangeReachesDrawings('sheet.mutation.set-range-values', rows(0), frames)).toBe(false)
    expect(rowChangeReachesDrawings(id, undefined, frames)).toBe(false)
  })
})
