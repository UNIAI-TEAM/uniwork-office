import { describe, expect, it } from 'vitest'

import { shiftTableArea } from '@genoffice/xlsx-gateway/gateway/xlsx-structure'

import {
  createEditJournal,
  recordSheetDuplicate,
  recordStructuralOp,
  recordTableAdd,
} from '../src/renderer/edit-journal'
import {
  clipToTableData,
  filterCrossesTable,
  moveSplitsArray,
  moveTables,
  planTableRowDelete,
  recordArrayRanges,
  tableFilterRange,
  tablesJoinedByMove,
  tablesShortenedByDelete,
  tablesOnScreen,
} from '../src/renderer/table-row-guard'
import type { LazyWorkbookState } from '../src/renderer/univer-state'

/// Expectations read off desktop Excel. A1:D6: header and five data rows.
const plain = { startRow: 0, endRow: 5, startColumn: 0, endColumn: 3, headerRows: 1, totalsRows: 0 }
const totals = { ...plain, endRow: 6, totalsRows: 1 }
const range = (startRow: number, startColumn: number, endRow: number, endColumn: number) => ({
  startRow,
  startColumn,
  endRow,
  endColumn,
})

describe('moveSplitsArray', () => {
  it('is true when only part of an array formula moves or rows land in it', () => {
    const editJournal = createEditJournal()
    const state = { editJournal } as unknown as LazyWorkbookState
    recordArrayRanges(state, 's1', [{ arrayRef: 'H2:H3' }, {}])
    const splits = (index: number, count: number, before: number) =>
      moveSplitsArray(state, 's1', { index, count, before })
    expect(splits(1, 1, 4)).toBe(true)
    expect(splits(5, 1, 2)).toBe(true)
    expect(splits(1, 2, 5)).toBe(false)
    expect(splits(4, 1, 7)).toBe(false)
    recordStructuralOp(editJournal, 's1', { kind: 'insert-rows', index: 0, count: 3 })
    expect(splits(1, 1, 4)).toBe(false)
    expect(splits(4, 1, 7)).toBe(true)
  })

  it('knows the array formulas of a copied sheet', () => {
    const editJournal = createEditJournal()
    const state = { editJournal } as unknown as LazyWorkbookState
    recordArrayRanges(state, 's1', [{ arrayRef: 'D2:D3' }])
    recordSheetDuplicate(editJournal, 'copy', 'Data (2)', 's1')
    expect(moveSplitsArray(state, 'copy', { index: 1, count: 1, before: 4 })).toBe(true)
    expect(moveSplitsArray(state, 'copy', { index: 1, count: 2, before: 5 })).toBe(false)
  })
})

describe('planTableRowDelete', () => {
  const plan = (start: number, end: number, tables = [plain], hidden: number[] = []) =>
    planTableRowDelete(tables, { start, end }, (row) => hidden.includes(row))

  it('leaves ordinary deletes to the grid', () => {
    expect(plan(2, 3)).toEqual({ kind: 'plain' })
    expect(plan(8, 9)).toEqual({ kind: 'plain' })
    expect(plan(6, 6, [totals])).toEqual({ kind: 'plain' })
    expect(plan(0, 3, [])).toEqual({ kind: 'plain' })
  })

  it('never takes the hidden rows with the visible ones', () => {
    const long = { ...plain, endRow: 4000 }
    const every2nd = (last: number) =>
      planTableRowDelete([long], { start: 1, end: last }, (row) => row % 2 === 0)
    const some = every2nd(600)
    expect(some.kind === 'steps' && some.deletes.every(({ start, end }) => start === end)).toBe(
      true,
    )
    expect(every2nd(4000)).toEqual({ kind: 'refuse', messageKey: 'appTableTooManyRuns' })
  })

  it('refuses the header row, not the whole table', () => {
    const refused = { kind: 'refuse', messageKey: 'appTableHeaderDelete' }
    expect(plan(0, 0)).toEqual(refused)
    expect(plan(0, 2)).toEqual(refused)
    expect(plan(0, 5)).toEqual({ kind: 'plain' })
    // rows a filter hides stay, so the table is not deleted whole
    expect(plan(0, 5, [plain], [3])).toEqual(refused)
  })

  it('keeps the first data row, blank, when every data row goes', () => {
    const blank = range(1, 0, 1, 3)
    expect(plan(1, 5)).toEqual({
      kind: 'steps',
      deletes: [{ start: 2, end: 5 }],
      blank,
      lastRow: false,
    })
    expect(plan(1, 5, [totals])).toEqual({
      kind: 'steps',
      deletes: [{ start: 2, end: 5 }],
      blank,
      lastRow: false,
    })
    expect(plan(1, 6, [totals])).toEqual({
      kind: 'steps',
      deletes: [
        { start: 6, end: 6 },
        { start: 2, end: 5 },
      ],
      blank,
      lastRow: false,
    })
    expect(plan(1, 8)).toEqual({
      kind: 'steps',
      deletes: [
        { start: 6, end: 8 },
        { start: 2, end: 5 },
      ],
      blank,
      lastRow: false,
    })
    expect(plan(1, 1, [{ ...plain, endRow: 1 }])).toEqual({
      kind: 'steps',
      deletes: [],
      blank,
      lastRow: true,
    })
  })

  it('deletes only the visible rows, each run on its own', () => {
    expect(plan(1, 5, [plain], [2, 4])).toEqual({
      kind: 'steps',
      deletes: [
        { start: 5, end: 5 },
        { start: 3, end: 3 },
        { start: 1, end: 1 },
      ],
      blank: null,
      lastRow: false,
    })
  })

  it('refuses to empty one of two tables side by side', () => {
    const beside = { ...plain, startColumn: 9, endColumn: 9, endRow: 3 }
    expect(plan(1, 5, [plain, beside])).toEqual({
      kind: 'refuse',
      messageKey: 'appTableSideBySide',
    })
    expect(plan(2, 2, [plain, beside])).toEqual({ kind: 'plain' })
  })
})

describe('moveTables', () => {
  it('refuses what Excel refuses', () => {
    const refused = { refusal: 'appTableMoveRows' }
    expect(moveTables([plain], 0, 1, 3)).toEqual(refused)
    expect(moveTables([totals], 6, 1, 2)).toEqual(refused)
    expect(moveTables([plain], 2, 1, 9)).toEqual(refused)
    expect(moveTables([plain], 2, 1, 5)).toEqual({ tables: [plain] })
    expect(moveTables([plain], 9, 1, 3)).toEqual({ tables: [{ ...plain, endRow: 6 }] })
    expect(moveTables([plain], 0, 6, 9)).toEqual({ tables: [{ ...plain, startRow: 3, endRow: 8 }] })
  })

  it('refuses to drop one table inside another', () => {
    const below = { ...plain, startRow: 9, endRow: 11 }
    expect(moveTables([plain, below], 9, 3, 3)).toEqual({ refusal: 'appTableMoveRows' })
    expect(moveTables([plain, below], 9, 3, 0)).toMatchObject({
      tables: [{ startRow: 3 }, { startRow: 0 }],
    })
  })
})

describe('tablesJoinedByMove', () => {
  const joined = (index: number, before: number, tables = [plain], count = 1) =>
    tablesJoinedByMove(tables, { index, count, before })

  it('names the tables that take rows in, and no other move', () => {
    expect(joined(6, 3)).toEqual([0])
    expect(joined(7, 3, [totals])).toEqual([0])
    expect(joined(5, 3)).toEqual([])
    expect(joined(0, 9, [plain], 6)).toEqual([])
    expect(joined(9, 7)).toEqual([])
    expect(joined(0, 3)).toBeUndefined()
  })

  it('undone after a save, puts each table back as it was', () => {
    // Row 7 is the last row of the longer table and joins the shorter one.
    const longer = { ...plain, startColumn: 5, endColumn: 6, endRow: 6 }
    const before = [plain, longer]
    const undo = joined(6, 3, before)
    expect(undo).toEqual([0])
    const move = { kind: 'move-rows', index: 6, count: 1, before: 3 } as const
    const back = { kind: 'move-rows', index: 3, count: 1, before: 7, undo: undo ?? true } as const
    expect(before.map((table) => shiftTableArea(table, [move, back]))).toEqual(before)
  })
})

describe('tablesShortenedByDelete', () => {
  it('undone after a save, puts each table back as it was', () => {
    for (const [index, count] of [
      [5, 1],
      [4, 2],
      [2, 2],
    ] as const) {
      const undo = tablesShortenedByDelete([plain], { start: index, end: index + count - 1 })
      expect(undo).toEqual([0])
      const ops = [
        { kind: 'remove-rows', index, count },
        { kind: 'insert-rows', index, count, undo },
      ] as const
      expect(shiftTableArea(plain, ops)).toEqual(plain)
    }
  })

  it('leaves out tables that keep their rows or go whole', () => {
    expect(tablesShortenedByDelete([plain], { start: 6, end: 8 })).toEqual([])
    expect(tablesShortenedByDelete([plain], { start: 0, end: 5 })).toEqual([])
  })
})

describe('filters over a table', () => {
  it('may sit inside, never across', () => {
    expect(filterCrossesTable([plain], range(0, 0, 5, 3))).toBe(false)
    expect(filterCrossesTable([plain], range(0, 0, 5, 5))).toBe(true)
    expect(filterCrossesTable([plain], range(0, 5, 5, 6))).toBe(false)
  })

  it('ends above the totals row when it starts in a table', () => {
    expect(clipToTableData([totals], range(0, 0, 7, 3))).toEqual(range(0, 0, 5, 3))
    expect(clipToTableData([totals], range(8, 0, 12, 3))).toEqual(range(8, 0, 12, 3))
  })

  it('takes the whole table without its totals row from a cell inside it', () => {
    expect(tableFilterRange([totals], range(2, 1, 2, 1))).toEqual(range(0, 0, 5, 3))
    expect(tableFilterRange([totals], range(2, 8, 2, 8))).toBeNull()
  })
})

describe('tables follow the session', () => {
  const state = (): LazyWorkbookState =>
    ({
      file: {
        sheets: [
          {
            id: 's1',
            name: 'Data',
            tables: [
              {
                name: 'Sales',
                range: range(0, 0, 6, 3),
                headerRowCount: 1,
                totalsRowCount: 1,
              },
            ],
          },
        ],
      },
      streamAliases: new Map(),
      editJournal: createEditJournal(),
    }) as unknown as LazyWorkbookState
  const add = {
    sheetId: 's1',
    name: 'New',
    area: range(9, 0, 12, 1),
    columnNames: ['A', 'B'],
    bandedRows: true,
  }

  it('moves file and new tables with the rows, and brings them back on undo', () => {
    const current = state()
    const journal = current.editJournal
    recordTableAdd(journal, add)
    recordStructuralOp(journal, 's1', { kind: 'insert-rows', index: 0, count: 2 })
    expect(tablesOnScreen(current, 's1').map((table) => table.startRow)).toEqual([2, 11])

    recordStructuralOp(journal, 's1', { kind: 'remove-rows', index: 8, count: 1 })
    expect(tablesOnScreen(current, 's1')[0]).toMatchObject({ endRow: 7, totalsRows: 0 })
    recordStructuralOp(journal, 's1', { kind: 'insert-rows', index: 8, count: 1 }, 'Data', true)
    expect(tablesOnScreen(current, 's1')[0]).toMatchObject({ endRow: 8, totalsRows: 1 })

    recordStructuralOp(journal, 's1', { kind: 'remove-rows', index: 2, count: 14 })
    expect(tablesOnScreen(current, 's1')).toEqual([])
    expect(journal.tableAdds).toEqual([])
    recordStructuralOp(journal, 's1', { kind: 'insert-rows', index: 2, count: 14 }, 'Data', true)
    expect(tablesOnScreen(current, 's1')).toHaveLength(2)
    expect(journal.tableAdds[0]?.area).toEqual(range(11, 0, 14, 1))
  })

  it('undoing a delete that cut a merge brings the file rows back', () => {
    const journal = state().editJournal
    const merge = (kind: 'merge-cells' | 'unmerge-cells', endRow: number) =>
      ({ kind, range: range(8, 0, endRow, 1) }) as const
    recordStructuralOp(journal, 's1', merge('unmerge-cells', 10))
    recordStructuralOp(journal, 's1', { kind: 'remove-rows', index: 9, count: 1 })
    recordStructuralOp(journal, 's1', merge('merge-cells', 9))
    recordStructuralOp(journal, 's1', merge('unmerge-cells', 9))
    recordStructuralOp(journal, 's1', { kind: 'insert-rows', index: 9, count: 1 }, 'Data', true)
    recordStructuralOp(journal, 's1', merge('merge-cells', 10))
    expect(journal.structuralOps.get('s1')).toEqual([
      merge('unmerge-cells', 10),
      merge('merge-cells', 10),
    ])
  })

  it('finds the tables of a copied sheet', () => {
    const current = state()
    recordStructuralOp(current.editJournal, 's1', { kind: 'insert-rows', index: 0, count: 2 })
    recordSheetDuplicate(current.editJournal, 'copy', 'Data (2)', 's1')
    recordStructuralOp(current.editJournal, 'copy', { kind: 'insert-rows', index: 0, count: 1 })
    expect(tablesOnScreen(current, 'copy')).toMatchObject([{ startRow: 3, endRow: 9 }])
  })

  it('a blank row inserted where one was deleted is a new row', () => {
    const journal = state().editJournal
    recordStructuralOp(journal, 's1', { kind: 'remove-rows', index: 3, count: 1 })
    recordStructuralOp(journal, 's1', { kind: 'insert-rows', index: 3, count: 1 })
    expect(journal.structuralOps.get('s1')).toHaveLength(2)
  })

  it('keeps a new table one name per column', () => {
    const journal = state().editJournal
    recordTableAdd(journal, add)
    recordStructuralOp(journal, 's1', { kind: 'insert-cols', index: 1, count: 1 })
    expect(journal.tableAdds[0]).toMatchObject({ columnNames: ['A', 'Column1', 'B'] })
    expect(journal.cells.get('s1')?.get('9:1')).toMatchObject({ value: 'Column1', hasValue: true })
    recordStructuralOp(journal, 's1', { kind: 'remove-cols', index: 0, count: 1 })
    expect(journal.tableAdds[0]).toMatchObject({
      area: range(9, 0, 12, 1),
      columnNames: ['Column1', 'B'],
    })
  })
})
