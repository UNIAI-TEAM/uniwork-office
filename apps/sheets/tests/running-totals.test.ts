import {
  IUniverInstanceService,
  LocaleType,
  LogLevel,
  Univer,
  UniverInstanceType,
} from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { BaseReferenceObject, UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import '@univerjs/engine-formula/facade'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import '@univerjs/sheets-formula/facade'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setManualCalculation } from '../src/renderer/calc-options'
import { installRunningTotals } from '../src/renderer/running-totals'

const ROWS = 50

describe('running totals', () => {
  let univer: Univer
  let api: FUniver
  let installed: { dispose(): void }
  const sheet = () => api.getActiveWorkbook()!.getActiveSheet()
  const column = (index: number) =>
    Array.from({ length: ROWS }, (_, row) => sheet().getSheet().getCellRaw(row, index)?.v)

  /** The formula in each row of column C. # is the number of the row. */
  const fillDown = (formula: string) =>
    sheet()
      .getRange(0, 2, ROWS, 1)
      .setValues(
        Array.from({ length: ROWS }, (_, row) => [{ f: formula.replaceAll('#', String(row + 1)) }]),
      )
  const expectTotals = (total: (row: number) => unknown) =>
    vi.waitFor(
      () => expect(column(2)).toEqual(Array.from({ length: ROWS }, (_, row) => total(row + 1))),
      10_000,
    )

  /** A workbook with 1 to 50 in column A, and 0.1 to 5 in column B. */
  const open = (id: string, sheetId: string) => {
    const cellData = Object.fromEntries(
      Array.from({ length: ROWS }, (_, row) => [
        row,
        { 0: { v: row + 1 }, 1: { v: (row + 1) / 10 } },
      ]),
    )
    univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
      id,
      sheetOrder: [sheetId],
      sheets: { [sheetId]: { id: sheetId, name: 'Data', rowCount: 5000, cellData } },
    })
  }

  beforeEach(async () => {
    univer = new Univer({ locale: LocaleType.EN_US, locales: {}, logLevel: LogLevel.ERROR })
    univer.registerPlugin(UniverFormulaEnginePlugin)
    univer.registerPlugin(UniverSheetsPlugin)
    univer.registerPlugin(UniverSheetsFormulaPlugin)
    installed = installRunningTotals({ univer } as never)
    open('wb', 's1')
    api = FUniver.newAPI(univer)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    installed.dispose()
    univer.dispose()
  })

  it('read each cell once', async () => {
    fillDown('=SUM(A$1:A#)')
    await expectTotals((row) => (row * (row + 1)) / 2)

    const getCellData = vi.spyOn(BaseReferenceObject.prototype, 'getCellData')
    sheet().getRange('A1').setValue(101)
    await expectTotals((row) => (row * (row + 1)) / 2 + 100)
    expect(getCellData).toHaveBeenCalledTimes(ROWS)
  }, 20_000)

  it('leave out text and logical values, and end with an error', async () => {
    fillDown('=SUM(A$1:B#)')
    const total = (row: number) => Math.round(row * (row + 1) * 5.5) / 10
    await expectTotals(total)

    sheet().getRange('A2').setValue('text')
    sheet().getRange('A3').setValue(true)
    sheet().getRange('A4').clearContent()
    const without = (row: number) => (row < 5 ? (row * (row + 1)) / 2 : 10) - 1
    const next = (row: number) => Math.round((total(row) - without(row)) * 10) / 10
    await expectTotals(next)

    sheet().getRange('B10').setValue({ f: '=1/0' })
    await expectTotals((row) => (row < 10 ? next(row) : '#DIV/0!'))
  }, 40_000)

  it('preview the current cells in manual mode', async () => {
    const preview = async (formula: string) => {
      const result = await api
        .getFormula()
        .executeFormulas({ wb: { s1: { 0: { 5: [formula] } } } }, 3000)
      return result['wb']?.['s1']?.[0]?.[5]?.[0]?.value
    }
    setManualCalculation({ univer, univerAPI: api } as never, true)
    expect(await preview('=SUM(A1:A2)')).toBe(3)

    sheet().getRange('A1').setValue(101)
    // A longer range continues from a shorter one, so both have to see the edit.
    expect(await preview('=SUM(A1:A3)')).toBe(106)
    expect(await preview('=SUM(A1:A2)')).toBe(103)
  }, 20_000)

  it('give hidden rows the same results in SUM, SUBTOTAL and AGGREGATE', async () => {
    sheet()
      .getRange('E1:E4')
      .setValues([
        [{ f: '=SUM(A1:A10)' }],
        [{ f: '=SUBTOTAL(9,A1:A10)' }],
        [{ f: '=SUBTOTAL(109,A1:A10)' }],
        [{ f: '=AGGREGATE(9,5,A1:A10)' }],
      ])
    const expectResults = (results: number[]) =>
      vi.waitFor(() => expect(column(4).slice(0, 4)).toEqual(results), 10_000)
    await expectResults([55, 55, 55, 55])

    // Rows 2 and 3 are hidden: SUM and SUBTOTAL(9) keep them.
    sheet().hideRows(1, 2)
    sheet().getRange('A1').setValue(11)
    await expectResults([65, 65, 60, 60])
  }, 30_000)

  it('follow inserted and deleted rows, an undo and another sheet', async () => {
    fillDown('=SUM(A$1:A#)')
    const total = (row: number) => (row * (row + 1)) / 2
    await expectTotals(total)
    // Undo works on the focused workbook.
    univer.__getInjector().get(IUniverInstanceService).focusUnit('wb')

    sheet().deleteRows(1, 1)
    // Row 2 is gone, and the formulas moved up with it.
    await vi.waitFor(() => expect(column(2).slice(0, 3)).toEqual([1, 4, 8]), 10_000)
    await api.undo()
    await expectTotals(total)

    sheet().insertRowBefore(1)
    sheet().getRange('A2').setValue(1000)
    await vi.waitFor(
      () => expect(column(2).slice(0, 4)).toEqual([1, undefined, 1003, 1006]),
      10_000,
    )

    const other = api.getActiveWorkbook()!.create('Other', 10, 5)
    api.getActiveWorkbook()!.setActiveSheet(other)
    other.getRange('A1:B1').setValues([[{ v: 4 }, { f: '=SUM(A1:A2)' }]])
    await vi.waitFor(() => expect(other.getRange('B1').getValue()).toBe(4), 10_000)
  }, 40_000)

  it('are not mixed up with a range of the engine', async () => {
    api.disposeUnit('wb')
    // In this workbook, the engine has the same hash for both ranges.
    open('file-5d4ab604aad4404fab13c85ce5554b53f79a05d3a019525ced377ca28bed4134', 'rId3')
    sheet()
      .getRange('H1:H2')
      .setValues([[{ f: '=SUM(A13:F20)' }], [{ f: '=COUNTA(F2:F4571)' }]])
    // 13 to 20, and 1.3 to 2
    await vi.waitFor(() => expect(column(7).slice(0, 2)).toEqual([145.2, 0]), 10_000)
  }, 20_000)

  it('don’t take the cells of this sheet for a sheet that doesn’t exist', async () => {
    fillDown('=SUM(Nope!A$1:A#)')
    await expectTotals(() => '#VALUE!')
  }, 20_000)
})
