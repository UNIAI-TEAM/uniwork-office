import { describe, expect, it } from 'vitest'

import { a1RangeToTarget, planTableRefresh } from '../src/gateway/xlsx-connection-refresh'

describe('a1RangeToTarget', () => {
  it('reads a two-column range', () => {
    expect(a1RangeToTarget('A1:D21', 'Rates')).toEqual({
      sheetName: 'Rates',
      startRow: 0,
      startColumn: 0,
      width: 4,
      height: 21,
    })
  })

  it('reads a single cell as a one-by-one range', () => {
    expect(a1RangeToTarget('B7', 'Rates')).toEqual({
      sheetName: 'Rates',
      startRow: 6,
      startColumn: 1,
      width: 1,
      height: 1,
    })
  })

  it('reads a range that does not start at A1', () => {
    const target = a1RangeToTarget('C4:E9', 'Sheet2')
    expect(target?.startRow).toBe(3)
    expect(target?.startColumn).toBe(2)
    expect(target?.width).toBe(3)
    expect(target?.height).toBe(6)
  })

  it('rejects a range that is not a range', () => {
    expect(a1RangeToTarget('not a range', 'Rates')).toBeNull()
    expect(a1RangeToTarget('', 'Rates')).toBeNull()
  })

  it('rejects a backwards range', () => {
    expect(a1RangeToTarget('D5:A1', 'Rates')).toBeNull()
  })

  it('rejects a range past the sheet grid or too large to plan', () => {
    expect(a1RangeToTarget('XFE1', 'Rates')).toBeNull() // one column past XFD
    expect(a1RangeToTarget('A1048577', 'Rates')).toBeNull() // one row past the grid
    expect(a1RangeToTarget('A1:XFD1048576', 'Rates')).toBeNull() // the whole grid
    expect(a1RangeToTarget('A1048576', 'Rates')).not.toBeNull() // the last cell is fine
  })
})

describe('planTableRefresh', () => {
  const target = { sheetName: 'Rates', startRow: 4, startColumn: 2, width: 3, height: 4 }
  /// A legacy range query that stores a header row: the fetched header is
  /// ordinary content and is written like the data rows.
  const PLAIN = { headerRows: 1, totalsRows: 0, hasTable: false }

  it('writes the header and rows and leaves the rest of the range blank', () => {
    const plan = planTableRefresh(
      target,
      {
        headers: ['Currency', 'Rate', 'Change'],
        rows: [
          ['EUR', '1.09', '-0.02'],
          ['USD', '1.00', 'n/a'],
        ],
      },
      PLAIN,
    )
    expect(plan.values).toEqual([
      ['Currency', 'Rate', 'Change'],
      ['EUR', 1.09, -0.02],
      ['USD', 1, 'n/a'],
      [null, null, null],
    ])
    expect(plan.droppedRows).toBe(0)
    expect(plan.droppedColumns).toBe(0)
  })

  it('covers the whole destination range, so a shrinking answer clears stale rows', () => {
    const plan = planTableRefresh(
      { sheetName: 'Rates', startRow: 0, startColumn: 0, width: 2, height: 5 },
      { headers: ['h1', 'h2'], rows: [] },
      PLAIN,
    )
    expect(plan.values).toHaveLength(5)
    expect(plan.values.every((row) => row.length === 2)).toBe(true)
    for (const row of plan.values.slice(1)) expect(row).toEqual([null, null])
  })

  it('counts the rows and columns that no longer fit the fixed range', () => {
    const plan = planTableRefresh(
      { sheetName: 'Rates', startRow: 0, startColumn: 0, width: 2, height: 3 },
      {
        headers: ['a', 'b', 'c'],
        rows: [
          ['1', '2', '3'],
          ['4', '5', '6'],
          ['7', '8', '9'],
        ],
      },
      PLAIN,
    )
    expect(plan.values).toHaveLength(3)
    expect(plan.droppedRows).toBe(1)
    expect(plan.droppedColumns).toBe(1)
  })

  it('converts plain numbers and leaves locale-formatted text alone', () => {
    const plan = planTableRefresh(
      { sheetName: 'Rates', startRow: 0, startColumn: 0, width: 8, height: 2 },
      {
        headers: ['int', 'decimal', 'negative', 'exponent', 'grouped', 'percent', 'date', 'blank'],
        rows: [[' 42 ', '.5', '-3', '1e3', '1,09', '5%', '2024-01-01', '']],
      },
      PLAIN,
    )
    expect(plan.values[1]).toEqual([42, 0.5, -3, 1000, '1,09', '5%', '2024-01-01', null])
  })

  it('pads a short row with blanks instead of shifting the row', () => {
    const plan = planTableRefresh(
      { sheetName: 'Rates', startRow: 0, startColumn: 0, width: 3, height: 2 },
      { headers: ['a', 'b', 'c'], rows: [['1'], ['2', '3']] },
      PLAIN,
    )
    expect(plan.values).toEqual([
      ['a', 'b', 'c'],
      [1, null, null],
    ])
  })

  it("preserves a ListObject's header row and writes data rows only", () => {
    const plan = planTableRefresh(
      { sheetName: 'Rates', startRow: 2, startColumn: 1, width: 3, height: 4 },
      { headers: ['currency', 'rate', 'change'], rows: [['EUR', '1.09', '-0.02']] },
      { headerRows: 1, totalsRows: 0, hasTable: true },
    )
    // the header row (grid row 2) stays outside the writable region
    expect(plan.startRow).toBe(3)
    expect(plan.values).toEqual([
      ['EUR', 1.09, -0.02],
      [null, null, null],
      [null, null, null],
    ])
  })

  it("leaves a ListObject's totals row alone as well", () => {
    const plan = planTableRefresh(
      { sheetName: 'Rates', startRow: 0, startColumn: 0, width: 2, height: 4 },
      {
        headers: ['h1', 'h2'],
        rows: [
          ['a', 'b'],
          ['c', 'd'],
          ['e', 'f'],
        ],
      },
      { headerRows: 1, totalsRows: 1, hasTable: true },
    )
    // only rows 1 and 2 are writable: row 0 is the header, row 3 the totals
    expect(plan.startRow).toBe(1)
    expect(plan.values).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
    expect(plan.droppedRows).toBe(1)
  })

  it.each([
    ['a legacy range', { headerRows: 0, totalsRows: 0, hasTable: false }],
    ['a ListObject without a header row', { headerRows: 0, totalsRows: 0, hasTable: true }],
  ])('writes the fetched first row as data into %s', (_name, shape) => {
    const plan = planTableRefresh(
      { sheetName: 'Rates', startRow: 4, startColumn: 3, width: 2, height: 2 },
      { headers: ['EUR', '1.09'], rows: [['USD', '1']] },
      shape,
    )
    expect(plan.startRow).toBe(4)
    expect(plan.values).toEqual([
      ['EUR', 1.09],
      ['USD', 1],
    ])
  })
})
