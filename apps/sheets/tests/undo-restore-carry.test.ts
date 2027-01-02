/// Undo across a save, on the real grid engine: formulas the grid holds only
/// the results of come back as formulas (UNI-3433).
import { IUniverInstanceService, LocaleType, LogLevel, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  createEditJournal,
  recordPivotAdd,
  recordSetRangeValues,
  recordSheetRename,
  recordStructuralOp,
  recordTableAdd,
  tornPivotName,
  toSaveEdits,
  toSavePivotAdds,
  type StructuralJournalOp,
} from '../src/renderer/edit-journal'
import { beginUndoBatch } from '../src/renderer/op-executor'
import { heldFormulaValues } from '../src/renderer/save-actions'
import {
  captureUndoCarry,
  consumePendingUndoCarry,
  runningUndoStep,
  stashUndoCarry,
} from '../src/renderer/undo-carry'
import {
  noteFormulaCellEdits,
  noteStructuralEdit,
  restoreHeldFormulas,
  withoutFileCells,
  type UndoStep,
  type UndoneDelete,
} from '../src/renderer/undo-restore'
import {
  installJournalSuppressionUndoFilter,
  type LazyWorkbookState,
  type UniverRuntime,
} from '../src/renderer/univer-state'

installJournalSuppressionUndoFilter()

const THIS_ROW = '=Items[[#This Row],[Qty]]*2'
/// The file as first opened, by "row:column" of sheet `a`.
const FILE = {
  '3:3': THIS_ROW,
  '4:3': "=ODD2(B5,$A$2:$A$9)+B9+Sums!A2+'Data'!C4",
  '8:3': '=ODD2(B5)',
}

let runtime: UniverRuntime
let state: LazyWorkbookState
let saves = 0

const sessionState = (formulas: Record<string, string>) =>
  ({
    file: {
      sheets: [
        { id: 'a', name: 'Data', rowCount: 20, columnCount: 5 },
        { id: 'b', name: 'Sums', rowCount: 5, columnCount: 5 },
      ],
    },
    editJournal: createEditJournal(),
    formulaText: new Map([['a', new Map(Object.entries(formulas))]]),
    sharedFormulaGroups: new Map(),
    cachedFormulaValues: new Map(),
  }) as unknown as LazyWorkbookState

const unitId = () => `file-${saves}`

function openUnit(data: object): void {
  runtime.univerAPI.createWorkbook({ ...data, id: unitId() })
  runtime.univer.__getInjector().get(IUniverInstanceService).focusUnit(unitId())
}

/// What App.tsx does for each grid mutation.
function journalMutations(): void {
  const undo = 'univer.command.undo'
  const kinds: Record<string, 'insert-rows' | 'remove-rows'> = {
    'sheet.mutation.insert-row': 'insert-rows',
    'sheet.mutation.remove-rows': 'remove-rows',
  }
  let undone: UndoneDelete | null = null
  let step: UndoStep | undefined
  runtime.univerAPI.addEvent(runtime.univerAPI.Event.Undo, () => {
    if (step) restoreHeldFormulas(state, step)
    step = undefined
  })
  runtime.univerAPI.addEvent(runtime.univerAPI.Event.CommandExecuted, (event) => {
    if ((event.options as { fromFormula?: boolean } | undefined)?.fromFormula) return
    const params = event.params as {
      unitId?: string
      subUnitId: string
      trigger?: string
      cellValue?: unknown
      range: { startRow: number; endRow: number }
    }
    if (params?.unitId !== unitId()) return
    const undoing = params.trigger === undo
    if (undoing) step = runningUndoStep(runtime, unitId())
    const id = params.subUnitId
    const journal = state.editJournal
    const kind = kinds[event.id]
    if (kind) {
      const { startRow, endRow } = params.range
      const op: StructuralJournalOp = { kind, index: startRow, count: endRow - startRow + 1 }
      if (!undoing) noteStructuralEdit(state, id, op, params)
      const name = id === 'a' ? 'Data' : 'Sums'
      const cancelled = recordStructuralOp(journal, id, op, name, undoing)
      undone =
        undoing && cancelled !== null && kind === 'insert-rows'
          ? { sheetId: id, axis: 'row', start: startRow, end: endRow }
          : null
    } else if (event.id === 'sheet.mutation.set-range-values') {
      if (!undoing) noteFormulaCellEdits(state, id, params.cellValue, params)
      const cells = undoing
        ? withoutFileCells(state, id, params.cellValue, undone)
        : params.cellValue
      recordSetRangeValues(journal, id, cells)
    }
  })
}

/// Save and reopen; `formulas` is what sheet `a` of the saved file holds.
function save(formulas: Record<string, string>): void {
  const old = runtime.univerAPI.getActiveWorkbook()!
  const oldId = old.getId()
  const data = structuredClone(old.save())
  stashUndoCarry(captureUndoCarry(runtime, String(saves + 1)))
  saves += 1
  runtime.univerAPI.disposeUnit(oldId)
  openUnit(data)
  state = sessionState(formulas)
  consumePendingUndoCarry(runtime, unitId())
}

const sheet = (id = 'a') => runtime.univerAPI.getActiveWorkbook()!.getSheetBySheetId(id)!
const run = (id: string) => runtime.univerAPI.executeCommand(id)
const undo = () => run('univer.command.undo')
const redo = () => run('univer.command.redo')
const saved = (key: string) => {
  const edit = toSaveEdits(state.editJournal).find(
    ({ sheetId, row, column }) => sheetId === 'a' && `${row}:${column}` === key,
  )
  return edit && (edit.formula ?? edit.value)
}
const shown = (row: number) => sheet().getRange(row, 3).getCellData()

beforeEach(() => {
  const univer = new Univer({
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
    logLevel: LogLevel.SILENT,
  })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  univer.registerPlugin(UniverSheetsFormulaPlugin)
  runtime = { univer, univerAPI: FUniver.newAPI(univer) } as unknown as UniverRuntime
  saves = 1
  openUnit({
    sheetOrder: ['a', 'b'],
    sheets: {
      a: {
        id: 'a',
        name: 'Data',
        rowCount: 20,
        columnCount: 5,
        cellData: {
          3: { 0: { v: 'x' }, 3: { v: 6 } },
          4: { 3: { v: 10 } },
          5: { 3: { v: 77 } },
          8: { 3: { v: 3 } },
        },
      },
      b: { id: 'b', name: 'Sums', rowCount: 5, columnCount: 5, cellData: {} },
    },
  })
  state = sessionState(FILE)
  journalMutations()
})
afterEach(() => runtime.univer.dispose())

describe('undo of a delete by hand of a row that was put in before', () => {
  it('a pivot and a table made over the row are as they were, and so are the rows', async () => {
    sheet().insertRows(5, 1)
    sheet().getRange(5, 0).setValue('in the new row')
    const pivot = {
      sheetId: 'a',
      sourceSheetId: 'b',
      sourceArea: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 },
      location: { startRow: 4, endRow: 7, startColumn: 3, endColumn: 4 },
      name: 'PivotTable1',
      fieldNames: ['Region', 'Sales'],
      rowFieldIndices: [0],
      rowItems: ['North', 'South'],
      values: [{ fieldIndex: 1, agg: 'sum' as const }],
    }
    const area = { startRow: 2, endRow: 5, startColumn: 0, endColumn: 1 }
    recordPivotAdd(state.editJournal, pivot)
    const columnNames = ['A', 'B']
    recordTableAdd(state.editJournal, {
      sheetId: 'a',
      name: 'T',
      area,
      columnNames,
      bandedRows: true,
    })
    sheet().deleteRows(5, 1)
    expect(tornPivotName(state.editJournal)).toBe('PivotTable1')
    await undo()
    expect(tornPivotName(state.editJournal)).toBeNull()
    expect(toSavePivotAdds(state.editJournal)).toEqual([pivot])
    expect(state.editJournal.tableAdds[0]!.area).toEqual(area)
    expect(saved('5:0')).toBe('in the new row')
    expect(state.editJournal.structuralOps.get('a')).toEqual([
      { kind: 'insert-rows', index: 5, count: 1 },
    ])
  })
})

describe('undo of a row delete made before the save', () => {
  it('saves the formulas again, and typed numbers as numbers', async () => {
    sheet().deleteRows(3, 3)
    save({ '5:3': '=ODD2(#REF!)' })
    await undo()
    expect(saved('3:3')).toBe(THIS_ROW)
    expect(saved('4:3')).toBe(FILE['4:3'])
    expect(saved('5:3')).toBe(77)
    expect(saved('3:0')).toBe('x')
    // The grid keeps the result and never sees the formula.
    expect(shown(3)).toMatchObject({ v: 6 })
    expect(shown(3)?.f).toBeUndefined()
    expect(heldFormulaValues(state)).toContainEqual({ sheetId: 'a', row: 3, column: 3, value: 6 })
  })

  it('moves the references with rows inserted before the delete, on any sheet', async () => {
    sheet().insertRows(0, 2)
    sheet('b').insertRows(0, 1)
    sheet().deleteRows(6, 1)
    save({ '5:3': THIS_ROW })
    await undo()
    expect(saved('6:3')).toBe("=ODD2(B7,$A$4:$A$11)+B11+Sums!A3+'Data'!C6")
  })

  it('moves them with rows inserted after the undo, and back', async () => {
    sheet().deleteRows(4, 1)
    save({ '3:3': THIS_ROW })
    await undo()
    sheet().insertRows(0, 1)
    expect(saved('5:3')).toBe("=ODD2(B6,$A$3:$A$10)+B10+Sums!A2+'Data'!C5")
    sheet('b').deleteRows(1, 1)
    expect(saved('5:3')).toBe("=ODD2(B6,$A$3:$A$10)+B10+Sums!#REF!+'Data'!C5")
    await undo()
    await undo()
    expect(saved('4:3')).toBe(FILE['4:3'])
  })

  it('keeps references to rows the same step deleted', async () => {
    const batch = beginUndoBatch(runtime)
    sheet().deleteRows(8, 1)
    sheet().deleteRows(3, 2)
    batch.settle()
    save({})
    await undo()
    expect(saved('3:3')).toBe(THIS_ROW)
    expect(saved('4:3')).toBe(FILE['4:3'])
    expect(saved('8:3')).toBe(FILE['8:3'])
    // The same again on the formulas the journal holds now.
    const again = beginUndoBatch(runtime)
    sheet().deleteRows(8, 1)
    sheet().deleteRows(3, 2)
    again.settle()
    expect(saved('4:3')).toBeUndefined()
    save({})
    await undo()
    expect(saved('4:3')).toBe(FILE['4:3'])
    expect(saved('8:3')).toBe(FILE['8:3'])
  })

  it('survives redo and more saves', async () => {
    sheet().deleteRows(4, 1)
    save({ '3:3': THIS_ROW })
    await undo()
    await redo()
    expect(toSaveEdits(state.editJournal)).toEqual([])
    expect(state.editJournal.structuralOps.size).toBe(0)
    await undo()
    expect(saved('4:3')).toBe(FILE['4:3'])
    save(FILE)
    await redo()
    save({ '3:3': THIS_ROW })
    await undo()
    expect(saved('4:3')).toBe(FILE['4:3'])
    save(FILE)
    await redo()
    await undo()
    expect(toSaveEdits(state.editJournal)).toEqual([])
    expect(state.editJournal.structuralOps.size).toBe(0)
  })

  it('leaves a number when the formula is not known', async () => {
    state.formulaText.clear()
    sheet().deleteRows(3, 1)
    save({})
    await undo()
    expect(saved('3:3')).toBe(6)
  })
})

describe('undo of an edit made before the save', () => {
  it('saves the formula again after a clear or a typed number', async () => {
    sheet().getRange(3, 3).setValue(9)
    sheet().getRange(4, 3).clearContent()
    save({ '8:3': FILE['8:3'] })
    await undo()
    expect(saved('4:3')).toBe(FILE['4:3'])
    await undo()
    expect(saved('3:3')).toBe(THIS_ROW)
    await redo()
    expect(saved('3:3')).toBe(9)
    await undo()
    expect(saved('3:3')).toBe(THIS_ROW)
  })

  it('tells a number typed over the formula from the formula', async () => {
    sheet().getRange(3, 3).setValue(6)
    sheet().deleteRows(3, 1)
    save({})
    await undo()
    expect(saved('3:3')).toBe(6)
    await undo()
    expect(saved('3:3')).toBe(THIS_ROW)
  })

  it('keeps the formula through a format change and its undo', async () => {
    sheet().getRange(3, 3).setFontWeight('bold')
    save(FILE)
    await undo()
    expect(saved('3:3')).toBe(THIS_ROW)
    sheet().getRange(3, 3).setFontWeight('bold')
    expect(saved('3:3')).toBe(THIS_ROW)
    await undo()
    expect(saved('3:3')).toBe(THIS_ROW)
    sheet().getRange(3, 3).setValue(1)
    expect(saved('3:3')).toBe(1)
    await undo()
    expect(saved('3:3')).toBe(THIS_ROW)
  })

  it('follows a sheet rename', async () => {
    sheet().getRange(4, 3).clearContent()
    save({})
    await undo()
    recordSheetRename(state.editJournal, 'b', 'Q 1', 'Sums')
    expect(saved('4:3')).toBe("=ODD2(B5,$A$2:$A$9)+B9+'Q 1'!A2+'Data'!C4")
  })
})
