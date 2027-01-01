import { describe, expect, it } from 'vitest'
import { preloadBatches, preloadInstallRange } from '../src/renderer/univer-sync'

const block = { startRow: 100, endRow: 199, startColumn: 0, endColumn: 99 }

describe('preloadBatches', () => {
  it('keeps the sparse plan intact and bounds each synchronous value install', () => {
    const dense = { startRow: 130, endRow: 1930, startColumn: 3, endColumn: 56 }
    const tail = { startRow: 5344, endRow: 5344, startColumn: 22, endColumn: 24 }
    const batches = [...preloadBatches([dense, tail])]
    expect(batches.pop()).toEqual(tail)
    let row = dense.startRow
    for (const batch of batches) {
      expect(batch).toMatchObject({ startRow: row, startColumn: 3, endColumn: 56 })
      expect((batch.endRow - row + 1) * 54).toBeLessThanOrEqual(16_384)
      row = batch.endRow + 1
    }
    expect(row).toBe(dense.endRow + 1)
  })

  it('keeps a full-width row together', () => {
    const wide = { startRow: 1, endRow: 2, startColumn: 0, endColumn: 16_383 }
    expect([...preloadBatches([wide])]).toEqual([
      { ...wide, endRow: 1 },
      { ...wide, startRow: 2 },
    ])
  })
})

describe('preload install range', () => {
  it('skips empty blocks and shrinks a column of styled blanks', () => {
    expect(preloadInstallRange(block, [], [], [], [], [])).toBeNull()
    expect(
      preloadInstallRange(
        block,
        [
          { row: 100, column: 5 },
          { row: 199, column: 5 },
        ],
        [],
        [],
        [],
        [],
      ),
    ).toEqual({ startRow: 100, endRow: 199, startColumn: 5, endColumn: 5 })
  })
  it('includes hyperlinks, merged blanks and table/pivot banding within the requested block', () => {
    expect(
      preloadInstallRange(
        block,
        [],
        [{ row: 110, column: 3 }],
        [{ startRow: 90, endRow: 120, startColumn: 6, endColumn: 8 }],
        [{ range: { startRow: 150, endRow: 210, startColumn: 4, endColumn: 10 } }] as never,
        [{ outputRef: 'N160:P180' }, { outputRef: 'invalid!' }] as never,
      ),
    ).toEqual({ startRow: 100, endRow: 199, startColumn: 3, endColumn: 15 })
  })
})
