import { describe, expect, it } from 'vitest'
import { preloadBatches, preloadInstallRange } from '../src/renderer/univer-sync'

const block = { startRow: 100, endRow: 199, startColumn: 0, endColumn: 99 }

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
