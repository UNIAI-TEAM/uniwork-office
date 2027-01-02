/// Row deletes and moves on the real grid engine, against what desktop Excel
/// leaves behind (packages/xlsx-gateway/tests/fixtures/excel-row-moves.txt).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { IUniverInstanceService, LocaleType, LogLevel, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  rowMoveFixes,
  rowActionRunning,
  rowMoveOf,
  runRowDelete,
  runRowMove,
} from '../src/renderer/table-row-actions'
import { createEditJournal, recordTableAdd } from '../src/renderer/edit-journal'
import { planTableRowDelete } from '../src/renderer/table-row-guard'
import {
  installJournalSuppressionUndoFilter,
  type ActiveWorkbook,
  type LazyWorkbookState,
  type UniverRuntime,
} from '../src/renderer/univer-state'

installJournalSuppressionUndoFilter()

const TABLE = { startRow: 0, endRow: 5, startColumn: 0, endColumn: 1, headerRows: 1, totalsRows: 0 }

let runtime: UniverRuntime
let workbook: ActiveWorkbook
const refuse = vi.fn()
const context = () => ({
  runtime,
  lazyWorkbookRef: { current: null },
  setMessage: () => undefined,
  refuse,
})

beforeEach(() => {
  refuse.mockClear()
  const univer = new Univer({
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
    logLevel: LogLevel.SILENT,
  })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  univer.registerPlugin(UniverSheetsFormulaPlugin)
  const univerAPI = FUniver.newAPI(univer)
  const cellData = Object.fromEntries(
    Array.from({ length: 12 }, (_, row) => [
      row,
      Object.fromEntries([0, 1, 2].map((column) => [column, { v: `r${row + 1}c${column}` }])),
    ]),
  )
  runtime = { univer, univerAPI } as unknown as UniverRuntime
  workbook = univerAPI.createWorkbook({
    id: 'w',
    sheetOrder: ['a', 'b'],
    sheets: {
      a: { id: 'a', name: 'Data', rowCount: 40, columnCount: 5, cellData },
      b: { id: 'b', name: 'Sums', rowCount: 5, columnCount: 5, cellData: {} },
    },
  }) as unknown as ActiveWorkbook
  univer.__getInjector().get(IUniverInstanceService).focusUnit('w')
})
afterEach(() => runtime?.univer.dispose())

const sheet = (id: string) => {
  const found = workbook.getSheetBySheetId(id)
  if (!found) throw new Error(id)
  return found
}
const column = (index: number, rows: number) =>
  sheet('a')
    .getRange(0, index, rows, 1)
    .getValues()
    .map((line) => line[0] ?? null)
const undo = () => runtime.univerAPI.executeCommand('univer.command.undo')

describe('deleting every data row of a table', () => {
  it('leaves one blank row, spares cells beside the table, and undoes in one step', async () => {
    const plan = planTableRowDelete([TABLE], { start: 1, end: 6 })
    if (plan.kind !== 'steps') throw new Error(plan.kind)
    await runRowDelete(context(), sheet('a'), plan)
    expect(column(0, 4)).toEqual(['r1c0', null, 'r8c0', 'r9c0'])
    expect(column(2, 3)).toEqual(['r1c2', 'r2c2', 'r8c2'])
    expect(sheet('a').getMaxRows()).toBe(35)
    expect(rowActionRunning()).toBe(false)

    await undo()
    expect(sheet('a').getMaxRows()).toBe(40)
    expect(column(0, 8)).toEqual(['r1c0', 'r2c0', 'r3c0', 'r4c0', 'r5c0', 'r6c0', 'r7c0', 'r8c0'])
  })

  it('refuses when only a blank row is left', async () => {
    const plan = planTableRowDelete([{ ...TABLE, endRow: 1 }], { start: 1, end: 1 })
    if (plan.kind !== 'steps') throw new Error(plan.kind)
    await runRowDelete(context(), sheet('a'), plan)
    expect(refuse).not.toHaveBeenCalled()
    expect(column(0, 2)).toEqual(['r1c0', null])
    await runRowDelete(context(), sheet('a'), plan)
    expect(refuse).toHaveBeenCalledWith('appTableLastRow')
    expect(sheet('a').getMaxRows()).toBe(40)
  })
})

describe('moving rows', () => {
  const rows = (startRow: number, count: number) => ({
    startRow,
    endRow: startRow + count - 1,
    startColumn: 0,
    endColumn: 4,
    rangeType: 1,
  })
  const state = {
    file: { sheets: [] },
    streamAliases: new Map(),
    editJournal: createEditJournal(),
  } as unknown as LazyWorkbookState
  const move = async (index: number, count: number, before: number) => {
    const params = {
      unitId: 'w',
      subUnitId: 'a',
      range: rows(index, count),
      fromRange: rows(index, count),
      toRange: rows(before, count),
    }
    const found = rowMoveOf(params, sheet('a'))
    expect(found).toEqual({ index, count, before })
    const fixes = found && rowMoveFixes(state, workbook, 'a', found)
    if (fixes) await runRowMove(context(), workbook, params, fixes)
  }

  it('leaves ranges as desktop Excel does, for every move around them', async () => {
    const moves = readFileSync(
      resolve(__dirname, '../../../packages/xlsx-gateway/tests/fixtures/excel-row-moves.txt'),
      'utf8',
    )
      .trim()
      .split('\n')
      .map((line) => line.split(' '))
    const wrong: string[] = []
    for (const [index, count, before, range] of moves) {
      sheet('b').getRange(0, 0).setFormula('=SUM(Data!A5:A8)')
      await move(Number(index) - 1, Number(count), Number(before) - 1)
      const got = sheet('b').getRange(0, 0).getFormula()
      if (got !== `=SUM(Data!${range})`) wrong.push(`${index} ${count} ${before}: ${got}, ${range}`)
    }
    expect(moves).toHaveLength(321)
    expect(wrong).toEqual([])
  })

  it('splits a merge that lands in a table, and undoes in one step', async () => {
    const merges = () =>
      sheet('a')
        .getSheet()
        .getMergeData()
        .map(({ startRow, endRow }) => ({ startRow, endRow }))
    recordTableAdd(state.editJournal, {
      sheetId: 'a',
      name: 'T',
      area: { startRow: 0, endRow: 5, startColumn: 0, endColumn: 1 },
      columnNames: ['A', 'B'],
      bandedRows: true,
    })
    sheet('a').getRange(8, 0, 1, 2).merge()
    await move(8, 1, 10)
    expect(merges()).toEqual([{ startRow: 9, endRow: 9 }])
    await undo()
    await move(8, 1, 3)
    expect(merges()).toEqual([])
    expect(column(0, 4)[3]).toBe('r9c0')
    await undo()
    expect(merges()).toEqual([{ startRow: 8, endRow: 8 }])
    expect(column(0, 9)[8]).toBe('r9c0')
  })

  it('undoes the move and the ranges in one step', async () => {
    sheet('b').getRange(0, 0).setFormula('=SUM(Data!A5:A8)')
    await move(1, 1, 7)
    expect(sheet('b').getRange(0, 0).getFormula()).toBe('=SUM(Data!A4:A8)')
    await undo()
    expect(sheet('b').getRange(0, 0).getFormula()).toBe('=SUM(Data!A5:A8)')
    expect(column(0, 3)).toEqual(['r1c0', 'r2c0', 'r3c0'])
  })
})
