import { LocaleType, LogLevel, Univer, UniverInstanceType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createEditJournal, type JournalEntry, writing } from '../src/renderer/edit-journal'
import { applyJournalOverlay } from '../src/renderer/univer-sync'

const settle = () => new Promise((resolve) => setTimeout(resolve, 700))

let univer: Univer
let api: FUniver

beforeEach(async () => {
  univer = new Univer({
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
    logLevel: LogLevel.ERROR,
  })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  univer.registerPlugin(UniverSheetsFormulaPlugin)
  univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
    id: 'wb',
    sheetOrder: ['s1'],
    sheets: {
      s1: {
        id: 's1',
        name: 'Data',
        rowCount: 20,
        columnCount: 5,
        cellData: { 0: { 0: { v: 2 } } },
      },
    },
  })
  api = FUniver.newAPI(univer)
  sheet().getRange('B1').setFormula('=A1*2')
  await settle()
  expect(cell('B1')).toMatchObject({ f: '=A1*2', v: 4 })
})

afterEach(() => univer.dispose())

const sheet = () => api.getActiveWorkbook()!.getSheetBySheetId('s1')!
const cell = (ref: string) => sheet().getRange(ref).getCellData()
const overlay = (entry: Partial<JournalEntry> & { column: number }) => {
  const journal = createEditJournal()
  writing(journal).cells.set(
    's1',
    new Map([[`0:${entry.column}`, { row: 0, value: null, hasValue: false, ...entry }]]),
  )
  const range = { startRow: 0, startColumn: 0, endRow: 4, endColumn: 4 }
  applyJournalOverlay(sheet(), journal, range)
}

describe('session styles painted again over a formula', () => {
  it.each([
    ['a style', { style: { bold: true } }],
    ['a style taken off', { styleReset: true }],
    ['a lock', { style: { protectionLocked: false } }],
  ])('keep the formula of the file under %s', async (_name, entry) => {
    overlay({ column: 1, ...entry } as never)
    expect(cell('B1')).toMatchObject({ f: '=A1*2', v: 4 })
    sheet().getRange('A1').setValue(5)
    await settle()
    expect(cell('B1')?.v).toBe(10)
  })

  it('keep a formula of the session with a style', async () => {
    overlay({ column: 2, hasValue: true, formula: '=A1+1', style: { bold: true } } as never)
    await settle()
    expect(cell('C1')).toMatchObject({ f: '=A1+1', v: 3 })
  })
})
