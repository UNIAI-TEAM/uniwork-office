import { describe, expect, it } from 'vitest'
import {
  areasOverlap,
  buildPivotLayout,
  PivotLayoutError,
  pivotOutputArea,
} from '@genoffice/xlsx-gateway/domain/pivot-layout'
import { readPivotSourceGrid } from '../src/renderer/workbook-ops'

const GRID = [
  ['region', 'product', 'amount'],
  ['North', 'A', 10],
  ['South', 'B', 20],
  ['North', 'B', 5],
  ['West', 'A', 7],
]

describe('buildPivotLayout', () => {
  it('keeps equal displayed captions as independent row, column and report members', () => {
    const values = ['001', '1', 1, true, 'true', false, 'false', null, '']
    const grid = [['Key', 'Again', 'Amount'], ...values.map((v, i) => [v, v, 2 ** i])]
    const spec = { rowFields: 'Key', values: [{ field: 'Amount', agg: 'sum' as const }] }
    const flat = buildPivotLayout(grid, spec)
    expect(flat.definition.rowItems).toEqual(values.map((v) => String(v ?? '')))
    expect(flat.definition.axisMembers).toEqual([{ field: 0, values }])
    expect(flat.matrix.slice(1, -1).map((row) => row[1])).toEqual(values.map((_, i) => 2 ** i))
    const cross = buildPivotLayout(grid, { ...spec, columnField: 'Again' })
    expect(cross.definition.columnItems).toEqual(flat.definition.rowItems)
    cross.matrix.slice(1, -1).forEach((row, i) => {
      expect(row[i + 1]).toBe(2 ** i)
      expect(row.filter((v, j) => j > 0 && j < row.length - 1 && v !== null)).toEqual([2 ** i])
    })
    expect(() =>
      buildPivotLayout(grid, { ...spec, pageFields: [{ field: 'Again', item: '1' }] }),
    ).toThrow(PivotLayoutError)
    const scoped = buildPivotLayout(grid, {
      ...spec,
      pageFields: [{ field: 'Again', item: '001' }],
    })
    expect(scoped.matrix.at(-1)?.[1]).toBe(1)
  })

  it('removes only the rich document terminator, retaining source spaces and line breaks', () => {
    const stream = ' A\rB \r\r\n'
    const cell = { p: { id: 'rich', documentStyle: {}, body: { dataStream: stream } } }
    const grid = readPivotSourceGrid(
      {
        getCellDatas: () => [[{ v: 'Label' }], [cell], [{ v: 'literal\r\n' }]],
        getNumberFormats: () => [[], [], []],
        getFormulas: () => [[], [], []],
      },
      false,
    )
    expect(grid).toEqual([['Label'], [' A\nB \n'], ['literal\r\n']])
  })

  it('uses the raw numeric member when a number format matches a text caption', () => {
    const names = new Map<number, Map<number, string>>()
    const grid = readPivotSourceGrid(
      {
        getCellDatas: () => [
          [{ v: 'Key' }, { v: 'Amount' }],
          [{ v: '001' }, { v: 4 }],
          [{ v: 1 }, { v: 8 }],
        ],
        getNumberFormats: () => [[], [], ['000', 'General']],
        getFormulas: () => [[], [], []],
      },
      false,
      ['Amount'],
      { use: () => true, names },
    )
    const p = buildPivotLayout(
      grid,
      { rowFields: 'Key', values: [{ field: 'Amount', agg: 'sum' }] },
      undefined,
      names,
    )
    expect(p.definition.rowItems).toEqual(['001', '001'])
    expect(p.definition.axisMembers).toEqual([{ field: 0, values: ['001', 1] }])
    expect(p.matrix.slice(1)).toEqual([
      ['001', 4],
      ['001', 8],
      ['Grand Total', 12],
    ])
  })
  it('sums currency-formatted source values while retaining formatted date labels', () => {
    const grid = readPivotSourceGrid(
      {
        getCellDatas: () =>
          [
            ['Date', 'Employee', 'Amount'],
            [45292, 'Anna', 40],
            [45293, 'Anna', 35],
          ].map((row) => row.map((v) => ({ v }))),
        getNumberFormats: () => [
          ['General', 'General', 'General'],
          ['m/d/yyyy', 'General', '$#,##0'],
          ['m/d/yyyy', 'General', '$#,##0'],
        ],
        getFormulas: () => [[], [], []],
      },
      false,
      ['Amount'],
    )
    expect(grid[1]?.[0]).toBe('1/1/2024')
    const layout = buildPivotLayout(grid, {
      rowFields: 'Employee',
      values: [{ field: 'Amount', agg: 'sum' }],
    })
    expect(layout.matrix[1]?.[1]).toBe(75)
  })

  it('bakes a single-level pivot with captions, a grand total and value formats', () => {
    const layout = buildPivotLayout(GRID, {
      rowFields: 'region',
      values: [
        { field: 'amount', agg: 'sum', numFmt: '#,##0' },
        { field: 'amount', agg: 'count' },
      ],
    })
    expect(layout.matrix).toEqual([
      ['region', 'Sum of amount', 'Count of amount'],
      ['North', 15, 2],
      ['South', 20, 1],
      ['West', 7, 1],
      ['Grand Total', 42, 4],
    ])
    expect(layout.width).toBe(3)
    expect(layout.height).toBe(5)
    expect(layout.numberFormats).toEqual([{ columnOffset: 1, format: '#,##0' }])
    expect(layout.definition).toMatchObject({
      fieldNames: ['region', 'product', 'amount'],
      rowFieldIndices: [0],
      rowItems: ['North', 'South', 'West'],
      rowLines: [
        { t: 'data', members: [0] },
        { t: 'data', members: [1] },
        { t: 'data', members: [2] },
      ],
      values: [
        { fieldIndex: 2, agg: 'sum', numFmt: '#,##0' },
        { fieldIndex: 2, agg: 'count' },
      ],
    })
    expect(pivotOutputArea({ row: 0, column: 4 }, layout)).toEqual({
      startRow: 0,
      startColumn: 4,
      endRow: 4,
      endColumn: 6,
    })
  })

  it('spreads a column field across columns and nests row levels with subtotals', () => {
    const columns = buildPivotLayout(GRID, {
      rowFields: 'region',
      columnField: 'product',
      values: [{ field: 'amount', agg: 'sum' }],
    })
    expect(columns.matrix).toEqual([
      ['region', 'A', 'B', 'Grand Total'],
      ['North', 10, 5, 15],
      ['South', null, 20, 20],
      ['West', 7, null, 7],
      ['Grand Total', 17, 25, 42],
    ])
    expect(columns.definition.columnFieldIndex).toBe(1)
    expect(columns.definition.columnItems).toEqual(['A', 'B'])
    expect(columns.numberFormats).toEqual([])

    const nested = buildPivotLayout(
      GRID,
      { rowFields: ['region', 'product'], values: [{ field: 'amount', agg: 'sum' }] },
      { subtotal: 'Sub', grandTotal: 'All' },
    )
    expect(nested.matrix).toEqual([
      ['region', 'product', 'Sum of amount'],
      ['North', 'A', 10],
      [null, 'B', 5],
      ['North', 'Sub', 15],
      ['South', 'B', 20],
      ['South', 'Sub', 20],
      ['West', 'A', 7],
      ['West', 'Sub', 7],
      ['All', '', 42],
    ])
    expect(nested.definition.rowLevelItems).toEqual([
      ['North', 'South', 'West'],
      ['A', 'B'],
    ])
    expect(nested.definition.rowLines.map((line) => line.t)).toEqual([
      'data',
      'data',
      'default',
      'data',
      'default',
      'data',
      'default',
    ])
  })

  it('keeps nested paths distinct when member labels concatenate alike', () => {
    const layout = buildPivotLayout(
      [
        ['a', 'b', 'n'],
        ['ab', 'c', 1],
        ['a', 'bc', 2],
      ],
      { rowFields: ['a', 'b'], values: [{ field: 'n', agg: 'sum' }] },
    )
    expect(layout.matrix).toEqual([
      ['a', 'b', 'Sum of n'],
      ['ab', 'c', 1],
      ['ab', 'Subtotal', 1],
      ['a', 'bc', 2],
      ['a', 'Subtotal', 2],
      ['Grand Total', '', 3],
    ])
  })

  it('rejects bad sources and fields with coded errors', () => {
    expect(() => buildPivotLayout([GRID[0]!], { rowFields: 'region', values: [] })).toThrow(
      PivotLayoutError,
    )
    expect(() =>
      buildPivotLayout(GRID, { rowFields: 'nope', values: [{ field: 'amount', agg: 'sum' }] }),
    ).toThrow('Field "nope" is not a source header.')
    try {
      buildPivotLayout(
        [
          ['a', 'a'],
          [1, 2],
        ],
        { rowFields: 'a', values: [{ field: 'a', agg: 'sum' }] },
      )
    } catch (err) {
      expect((err as PivotLayoutError).code).toBe('headerDuplicate')
    }
    expect(
      areasOverlap(
        { startRow: 0, startColumn: 0, endRow: 4, endColumn: 2 },
        { startRow: 4, startColumn: 2, endRow: 9, endColumn: 9 },
      ),
    ).toBe(true)
    expect(
      areasOverlap(
        { startRow: 0, startColumn: 0, endRow: 4, endColumn: 2 },
        { startRow: 5, startColumn: 0, endRow: 9, endColumn: 9 },
      ),
    ).toBe(false)
  })
})
