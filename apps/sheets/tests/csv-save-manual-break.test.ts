import {
  CellValueType,
  LocaleType,
  LogLevel,
  Univer,
  UniverInstanceType,
  type Workbook,
} from '@univerjs/core'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import { FWorkbook } from '@univerjs/sheets/facade'
import { expect, it, vi } from 'vitest'
import { serializeActiveSheetCsv, type CsvWorksheet } from '../src/renderer/csv-export'
import { createEditJournal } from '../src/renderer/edit-journal'
import { installCachedValueFallbackInterceptor } from '../src/renderer/formula-cached-fallback'
import type { LazyWorkbookState, UniverRuntime } from '../src/renderer/univer-state'

it('keeps stored manual breaks on in-place CSV save and ends no field with a line break', () => {
  const stored = 'said "yes"\nnext'
  const shown = 'said "yes"next\r\n'
  const getCellRaw = vi.fn((_row: number, col: number) =>
    col === 0 ? { v: stored, p: {} } : { v: 'other\nvalue', p: {}, f: '=A1' },
  )
  const sheet = {
    getLastRow: () => 0,
    getLastColumn: () => 2,
    getSheetId: () => 's1',
    getSheet: () => ({
      getCellRaw,
      getCell: (_row: number, col: number) => ({
        p: { body: { dataStream: col === 0 ? shown : 'computed\r\n' } },
      }),
    }),
    getRange: () => ({ getDisplayValues: () => [[shown, 'computed\r\n', 'plain']] }),
  } as unknown as CsvWorksheet
  expect(serializeActiveSheetCsv(sheet, null)).toBe('"said ""yes""next",computed,plain\r\n')
  getCellRaw.mockClear()
  expect(serializeActiveSheetCsv(sheet, null, false, undefined, true)).toBe(
    '"said ""yes""\nnext",computed,plain\r\n',
  )
  expect(getCellRaw.mock.calls).toEqual([
    [0, 0],
    [0, 1],
  ])
})

it('writes a cell typed with Alt+Enter, or partly formatted, as its text alone', () => {
  const univer = new Univer({ logLevel: LogLevel.ERROR, locale: LocaleType.EN_US, locales: {} })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  // the shape Univer's editor leaves behind: the document, and no value
  const typed = (dataStream: string) => ({
    v: null,
    p: { id: 'd', documentStyle: {}, body: { dataStream, textRuns: [], paragraphs: [] } },
  })
  const unit = univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
    id: 'wb1',
    sheetOrder: ['s1'],
    name: 'wb',
    styles: {},
    sheets: {
      s1: {
        id: 's1',
        name: 'Data',
        rowCount: 5,
        columnCount: 5,
        cellData: {
          0: {
            0: typed('A\rB\r\n'),
            1: typed('one two\r\n'),
            2: { v: 'ends\r\n', t: CellValueType.STRING },
          },
        },
      },
    },
  })
  const sheet = univer
    .__getInjector()
    .createInstance(FWorkbook, unit as Workbook)
    .getActiveSheet()
  const expected = '"A\nB",one two,"ends\n"\r\n'
  expect(serializeActiveSheetCsv(sheet as unknown as CsvWorksheet, null)).toBe(expected)
  expect(
    serializeActiveSheetCsv(sheet as unknown as CsvWorksheet, null, false, undefined, true),
  ).toBe(expected)
  univer.dispose()
})

it('keeps the last line break of a formula result shown from the file', () => {
  const univer = new Univer({ logLevel: LogLevel.ERROR, locale: LocaleType.EN_US, locales: {} })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  const unit = univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
    id: 'wb1',
    sheetOrder: ['s1'],
    name: 'wb',
    styles: {},
    sheets: {
      s1: {
        id: 's1',
        name: 'Data',
        rowCount: 5,
        columnCount: 5,
        // the engine has no such function, so the grid shows the file's result
        cellData: { 0: { 0: { v: '#NAME?', f: '=MYFN()' } } },
      },
    },
  })
  const state = {
    editJournal: createEditJournal(),
    cachedFormulaValues: new Map([['s1', new Map([['0:0', 'total\r\n']])]]),
  } as unknown as LazyWorkbookState
  installCachedValueFallbackInterceptor({ univer } as unknown as UniverRuntime, { current: state })
  const sheet = univer
    .__getInjector()
    .createInstance(FWorkbook, unit as Workbook)
    .getActiveSheet() as unknown as CsvWorksheet
  expect(serializeActiveSheetCsv(sheet, null)).toBe('"total\n"\r\n')
  expect(serializeActiveSheetCsv(sheet, null, false, undefined, true)).toBe('"total\n"\r\n')
  univer.dispose()
})
