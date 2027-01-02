/** A pivot made in this session moves with the rows and columns of its sheets, like its cells. */
import { describe, expect, it } from 'vitest'
import {
  createEditJournal,
  recordPivotAdd,
  recordStructuralOp,
  recordTableAdd,
  toSavePivotAdds,
  tornPivotName,
  type EditJournal,
} from '../src/renderer/edit-journal'
import type { WorkbookPivotAdd } from '../src/shared/desktop-api'

type Op = Parameters<typeof recordStructuralOp>[2]

/** source A1:B4 on `data`, output D5:E8 on `out` */
const pivot = (more: Partial<WorkbookPivotAdd> = {}): WorkbookPivotAdd => ({
  sheetId: 'out',
  sourceSheetId: 'data',
  sourceArea: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 },
  location: { startRow: 4, endRow: 7, startColumn: 3, endColumn: 4 },
  name: 'PivotTable1',
  fieldNames: ['Region', 'Sales'],
  rowFieldIndices: [0],
  rowItems: ['North', 'South'],
  values: [{ fieldIndex: 1, agg: 'sum' }],
  ...more,
})

function after(sheetId: string, op: Op, more?: Partial<WorkbookPivotAdd>): EditJournal {
  const journal = createEditJournal()
  recordPivotAdd(journal, pivot(more))
  recordStructuralOp(journal, sheetId, op)
  return journal
}
/** [output rows, output columns, source rows, source columns] */
const places = (journal: EditJournal) =>
  toSavePivotAdds(journal).map(({ location: to, sourceArea: from }) => [
    [to.startRow, to.endRow],
    [to.startColumn, to.endColumn],
    [from.startRow, from.endRow],
    [from.startColumn, from.endColumn],
  ])

describe('the output', () => {
  it.each<[string, Op, number[], number[]]>([
    ['a row above', { kind: 'insert-rows', index: 2, count: 2 }, [6, 9], [3, 4]],
    ['a row below', { kind: 'insert-rows', index: 8, count: 1 }, [4, 7], [3, 4]],
    ['a row taken out above', { kind: 'remove-rows', index: 0, count: 1 }, [3, 6], [3, 4]],
    ['a column before', { kind: 'insert-cols', index: 0, count: 1 }, [4, 7], [4, 5]],
    [
      'rows moved from below over it',
      { kind: 'move-rows', index: 9, count: 2, before: 0 },
      [6, 9],
      [3, 4],
    ],
  ])('moves with %s', (_name, op, rows, columns) => {
    expect(places(after('out', op))).toEqual([[rows, columns, [0, 3], [0, 1]]])
  })

  it.each<[string, Op]>([
    ['a row put into it', { kind: 'insert-rows', index: 5, count: 1 }],
    ['a row taken out of it', { kind: 'remove-rows', index: 5, count: 1 }],
    ['a column put into it', { kind: 'insert-cols', index: 4, count: 1 }],
    ['all of it taken out', { kind: 'remove-rows', index: 4, count: 4 }],
    ['its rows moved apart', { kind: 'move-rows', index: 4, count: 1, before: 7 }],
  ])('has no place after %s', (_name, op) => {
    const journal = after('out', op)
    expect(toSavePivotAdds(journal)).toEqual([])
    expect(tornPivotName(journal)).toBe('PivotTable1')
  })

  it('takes its report filters along, and is cut by a row between them', () => {
    const filters = { pageFieldIndices: [0], pageLevelItems: [['North']], pageItems: [null] }
    expect(
      tornPivotName(after('out', { kind: 'insert-rows', index: 2, count: 1 }, filters)),
    ).toBeNull()
    expect(tornPivotName(after('out', { kind: 'insert-rows', index: 3, count: 1 }, filters))).toBe(
      'PivotTable1',
    )
  })
})

describe('the source', () => {
  it.each<[string, Op, number[]]>([
    ['a row above', { kind: 'insert-rows', index: 0, count: 1 }, [1, 4]],
    ['a row put in between', { kind: 'insert-rows', index: 2, count: 1 }, [0, 4]],
    ['a row taken out of it', { kind: 'remove-rows', index: 2, count: 1 }, [0, 2]],
    ['rows put in another order', { kind: 'move-rows', index: 1, count: 1, before: 4 }, [0, 3]],
  ])('follows %s', (_name, op, rows) => {
    expect(places(after('data', op))[0]![2]).toEqual(rows)
  })

  it.each<[string, Op]>([
    ['its header', { kind: 'remove-rows', index: 0, count: 1 }],
    ['a field', { kind: 'remove-cols', index: 1, count: 1 }],
    ['all of it', { kind: 'remove-rows', index: 0, count: 9 }],
  ])('is no source any more without %s', (_name, op) => {
    expect(tornPivotName(after('data', op))).toBe('PivotTable1')
  })
})

it('undo gives it back as it was', () => {
  const journal = after('out', { kind: 'remove-rows', index: 5, count: 1 })
  recordStructuralOp(journal, 'out', { kind: 'insert-rows', index: 5, count: 1 }, undefined, true)
  expect(tornPivotName(journal)).toBeNull()
  expect(toSavePivotAdds(journal)).toEqual([pivot()])
})

it('undo moves a pivot that was made after what it takes back', () => {
  const journal = createEditJournal()
  recordStructuralOp(journal, 'data', { kind: 'insert-rows', index: 0, count: 1 })
  recordPivotAdd(
    journal,
    pivot({ sourceArea: { startRow: 1, endRow: 4, startColumn: 0, endColumn: 1 } }),
  )
  recordStructuralOp(journal, 'data', { kind: 'remove-rows', index: 0, count: 1 }, undefined, true)
  expect(toSavePivotAdds(journal)).toEqual([pivot()])
})

describe('a new table made after a row was put in', () => {
  const area = { startRow: 1, endRow: 4, startColumn: 0, endColumn: 1 }
  const made = (at: 'before' | 'after'): EditJournal => {
    const journal = createEditJournal()
    const add = (by: number): void =>
      recordTableAdd(journal, {
        sheetId: 'out',
        name: 'Table1',
        area: { ...area, startRow: area.startRow - by, endRow: area.endRow - by },
        columnNames: ['A', 'B'],
        bandedRows: true,
      })
    if (at === 'before') add(1)
    recordStructuralOp(journal, 'out', { kind: 'insert-rows', index: 0, count: 1 })
    if (at === 'after') add(0)
    return journal
  }
  it.each(['before', 'after'] as const)('%s it: goes up with the undo', (at) => {
    const journal = made(at)
    expect(journal.tableAdds[0]!.area).toEqual(area)
    recordStructuralOp(journal, 'out', { kind: 'remove-rows', index: 0, count: 1 }, undefined, true)
    expect(journal.tableAdds.map((table) => table.area)).toEqual([
      { ...area, startRow: 0, endRow: 3 },
    ])
  })
})

it('leaves a pivot of other sheets alone', () => {
  expect(places(after('elsewhere', { kind: 'insert-rows', index: 0, count: 1 }))).toEqual([
    [
      [4, 7],
      [3, 4],
      [0, 3],
      [0, 1],
    ],
  ])
})
