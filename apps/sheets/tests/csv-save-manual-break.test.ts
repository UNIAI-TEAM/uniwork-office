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
    getSheet: () => ({ getCellRaw }),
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
