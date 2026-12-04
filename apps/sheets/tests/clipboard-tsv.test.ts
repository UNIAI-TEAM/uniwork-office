import { CellModeEnum, CellValueType, Styles, Worksheet } from '@univerjs/core'
import { describe, expect, it } from 'vitest'

import { clipboardField, plainTextFromCells, worksheetTsv } from '../src/renderer/clipboard-tsv'

describe('clipboard TSV serialization', () => {
  it('matches the native merged/display matrix on disjoint visible rows and partial merges', () => {
    const sheet = new Worksheet(
      'ledger',
      {
        id: 'data',
        name: 'Data',
        rowCount: 5000,
        columnCount: 5,
        mergeData: [{ startRow: 1, endRow: 2, startColumn: 1, endColumn: 2 }],
        cellData: {
          1: { 0: { v: 1, t: CellValueType.BOOLEAN }, 1: { v: 'Title' }, 2: { v: 'covered' } },
          2: { 0: { v: 'a\tb' }, 2: { v: 'also covered' } },
          4999: { 1: { v: 3, f: '=1+2', s: { n: { pattern: '0.00' } } }, 2: { v: 'say "yes"' } },
        },
      },
      new Styles(),
    )
    const matrix = sheet.getMatrixWithMergedCells(1, 0, 4999, 2, CellModeEnum.Both)
    const rows = [1, 2, 4999],
      cols = [0, 1, 2]
    const expected = plainTextFromCells(rows, cols, (r, c) => matrix.getValue(r, c) ?? null)
    expect(worksheetTsv(sheet, rows, cols)).toBe(expected)
    expect(expected).toContain('TRUE\tTitle\t')
    expect(worksheetTsv(sheet, [2], [2])).toBe('')
    expect(worksheetTsv(sheet, [], cols)).toBe('')
    expect(sheet.getCellRaw(4999, 1)).toMatchObject({ f: '=1+2', s: { n: { pattern: '0.00' } } })
  })

  it('preserves boolean TSV on tall resident selections beyond a JS argument list', () => {
    const rowCount = 200_000
    const sheet = new Worksheet(
      'ledger',
      {
        id: 'tall',
        rowCount,
        columnCount: 1,
        cellData: { [rowCount - 1]: { 0: { v: 0, t: CellValueType.BOOLEAN } } },
      },
      new Styles(),
    )
    const rows = Array.from({ length: rowCount }, (_, index) => index)
    expect(worksheetTsv(sheet, rows, [0])).toBe('\n'.repeat(rowCount - 1) + 'FALSE')
  })

  it('booleans copy as TRUE/FALSE, not 1/0', () => {
    expect(clipboardField({ v: 1, t: CellValueType.BOOLEAN })).toBe('TRUE')
    expect(clipboardField({ v: 0, t: CellValueType.BOOLEAN })).toBe('FALSE')
  })

  it('serializes empty booleans as empty, not FALSE or TRUE', () => {
    expect(clipboardField({ v: null, t: CellValueType.BOOLEAN })).toBe('')
    expect(clipboardField({ v: undefined, t: CellValueType.BOOLEAN })).toBe('')
    expect(clipboardField({ v: '', t: CellValueType.BOOLEAN })).toBe('')
  })

  it('prefers the formatted display text', () => {
    expect(clipboardField({ v: 44614, displayV: '2/22/2022' })).toBe('2/22/2022')
  })

  it('quotes fields with embedded newlines and normalizes \\r to \\n', () => {
    expect(clipboardField({ v: 'greater \r\rthan' })).toBe('"greater \n\nthan"')
    expect(clipboardField({ v: 'a\r\rb' })).toBe('"a\n\nb"')
    expect(clipboardField({ v: 'a\r\nb' })).toBe('"a\nb"')
    expect(clipboardField({ v: 'a\tb' })).toBe('"a\tb"')
    expect(clipboardField({ v: 'say "hi"' })).toBe('"say ""hi"""')
    expect(clipboardField({ v: 'plain' })).toBe('plain')
  })

  it('keeps significant trailing newlines (quoted) instead of stripping them', () => {
    expect(clipboardField({ v: 'a\n' })).toBe('"a\n"')
    expect(clipboardField({ v: 'a\r\n' })).toBe('"a\n"')
    expect(clipboardField({ v: 'plain' })).toBe('plain')
  })

  it('assembles rows with empty fields for missing cells (no column drift)', () => {
    const cells: Record<string, { v: string }> = { '0:0': { v: 'a' }, '0:2': { v: 'c' } }
    const plain = plainTextFromCells([0, 1], [0, 1, 2], (row, column) => cells[`${row}:${column}`])
    expect(plain).toBe('a\t\tc\n\t\t')
  })
})
