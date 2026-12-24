import {
  IUniverInstanceService,
  LocaleType,
  LogLevel,
  Univer,
  UniverInstanceType,
} from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import '@univerjs/sheets-formula/facade'
import { UniverSheetsTablePlugin } from '@univerjs/sheets-table'
import '@univerjs/sheets-table/facade'
import tableLocale from '@univerjs/sheets-table/locale/en-US'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installTableFormulaCacheFix } from '../src/renderer/table-formula-cache-fix'
import { pointFormulasAtCells } from '../src/renderer/table-formula-cells'

/// As long as the ids of opened files: the engine keeps long cache keys as hashes.
const UNIT = `file-${'0123456789abcdef'.repeat(4)}`
const settle = () => new Promise((resolve) => setTimeout(resolve, 700))
const cells = (rows: (string | number | null)[][]) =>
  Object.fromEntries(
    rows.map((row, r) => [r, Object.fromEntries(row.map((v, c) => [c, v === null ? {} : { v }]))]),
  )

let univer: Univer
let api: FUniver

const sheet = (id: string) => api.getActiveWorkbook()!.getSheetBySheetId(id)!
const value = (id: string, cell: string) => sheet(id).getRange(cell).getCellData()?.v
const resize = async (endRow: number) => {
  const range = { startRow: 0, startColumn: 0, endRow, endColumn: 1 }
  const done = await (
    sheet('s1') as unknown as { setTableRange(id: string, range: object): Promise<boolean> }
  ).setTableRange('t1', range)
  expect(done).toBe(true)
  await settle()
}

beforeEach(async () => {
  univer = new Univer({
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: tableLocale },
    logLevel: LogLevel.ERROR,
  })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  univer.registerPlugin(UniverSheetsFormulaPlugin)
  univer.registerPlugin(UniverSheetsTablePlugin)
  installTableFormulaCacheFix({ univer })
  univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
    id: UNIT,
    sheetOrder: ['s1', 's2'],
    sheets: {
      s1: {
        id: 's1',
        name: 'Data 1',
        rowCount: 20,
        columnCount: 10,
        cellData: cells([
          ['Item', 'Qty'],
          ['a', 5],
          ['b', 6],
          ['c', 2],
          ['d', 3],
        ]),
      },
      s2: { id: 's2', name: 'Other', rowCount: 20, columnCount: 10, cellData: {} },
    },
  })
  api = FUniver.newAPI(univer)
  await sheet('s1').addTable(
    'Sales',
    { startRow: 0, startColumn: 0, endRow: 3, endColumn: 1 } as never,
    't1',
    {
      columns: [
        { id: 'c1', displayName: 'Item' },
        { id: 'c2', displayName: 'Qty' },
      ],
    } as never,
  )
  // the formulas come after the calculation of the new table, as when a person types them
  await settle()
  sheet('s1').getRange('F2').setFormula('=SUM(Sales[Qty])')
  sheet('s1').getRange('F3').setFormula('=F2*2')
  sheet('s2').getRange('A1').setFormula('=SUM(Sales[Qty])')
  await settle()
  expect([value('s1', 'F2'), value('s1', 'F3'), value('s2', 'A1')]).toEqual([13, 26, 13])
}, 30_000)

afterEach(() => univer.dispose())

describe('a formula that names a table follows its new size', () => {
  it('on the same sheet, through another formula and on another sheet', async () => {
    await resize(5)
    expect([value('s1', 'F2'), value('s1', 'F3'), value('s2', 'A1')]).toEqual([16, 32, 16])
  })

  it('and keeps following the cells the table took in', async () => {
    await resize(5)
    sheet('s1').getRange('B6').setValue(4)
    await settle()
    expect([value('s1', 'F2'), value('s1', 'F3'), value('s2', 'A1')]).toEqual([20, 40, 20])
  })

  it('and in a recalculation of the whole workbook', async () => {
    await resize(5)
    api.getFormula().executeCalculation()
    await settle()
    expect([value('s1', 'F2'), value('s1', 'F3'), value('s2', 'A1')]).toEqual([16, 32, 16])
  })

  it('also when the table gets smaller and when the resize is undone', async () => {
    await resize(2)
    expect([value('s1', 'F2'), value('s2', 'A1')]).toEqual([11, 11])
    univer.__getInjector().get(IUniverInstanceService).focusUnit(UNIT)
    await api.undo()
    await settle()
    expect([value('s1', 'F2'), value('s2', 'A1')]).toEqual([13, 13])
  })

  it('reads each row its own cell, also in the rows the table took in', async () => {
    for (const row of [2, 3, 4, 5]) {
      sheet('s1').getRange(`H${row}`).setFormula('=Sales[[#This Row],[Qty]]*2')
    }
    await resize(5)
    sheet('s1').getRange('B3').setValue(7)
    sheet('s1').getRange('B5').setValue(4)
    await settle()
    expect([2, 3, 4, 5].map((row) => value('s1', `H${row}`))).toEqual([10, 14, 4, 8])
  })

  it('names the cells of the table once the table goes', async () => {
    sheet('s1').getRange('H3').setFormula('=Sales[[#This Row],[Qty]]*2&" Sales[Qty]"')
    await settle()
    pointFormulasAtCells({ univer, univerAPI: api } as never, 't1')
    await (sheet('s1') as unknown as { removeTable(id: string): Promise<boolean> }).removeTable(
      't1',
    )
    await settle()
    const formula = (id: string, cell: string) => sheet(id).getRange(cell).getFormula()
    expect(formula('s1', 'F2')).toBe('=SUM($B$2:$B$4)')
    expect(formula('s1', 'H3')).toBe('=$B3*2&" Sales[Qty]"')
    expect(formula('s2', 'A1')).toBe("=SUM('Data 1'!$B$2:$B$4)")
    sheet('s1').getRange('B3').setValue(7)
    await settle()
    expect([value('s1', 'F2'), value('s1', 'H3'), value('s2', 'A1')]).toEqual([
      14,
      '14 Sales[Qty]',
      14,
    ])
  })
})
