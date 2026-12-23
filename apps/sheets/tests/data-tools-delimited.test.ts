import {
  CellValueType,
  ICommandService,
  LocaleType,
  LogLevel,
  Univer,
  UniverInstanceType,
  type Workbook,
} from '@univerjs/core'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { SetRangeValuesMutation, UniverSheetsPlugin } from '@univerjs/sheets'
import { FWorkbook } from '@univerjs/sheets/facade'
import { expect, it, vi } from 'vitest'
import { handleImportCsv, type DataToolsContext } from '../src/renderer/data-tools-actions'
import { createEditJournal, recordSetRangeValues, toSaveEdits } from '../src/renderer/edit-journal'

it.each([
  ['samples.TSV', 'id\tnote\n007\tNorth, South, East, West\n42\t"one\ttwo"'],
  ['samples.csv', 'sep=;\nid;note\n007;North, South, East, West\n42;"one\ttwo"'],
])('imports %s into the selection without splitting its notes', async (name, text) => {
  const bytes = new TextEncoder().encode('\uFEFF' + text)
  const file = { name, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer }
  const input = {
    files: [file],
    onchange: null as (() => void) | null,
    click() {
      this.onchange?.()
    },
  }
  const setValues = vi.fn()
  const getRange = vi.fn(() => ({ setValues }))
  vi.stubGlobal('document', { createElement: () => input })
  vi.stubGlobal('window', { desktopApi: { getCsvImportLimit: async () => 64 } })
  try {
    handleImportCsv({
      univerRef: {
        current: {
          univerAPI: {
            getActiveWorkbook: () => ({
              getActiveSheet: () => ({ getRange }),
              getActiveRange: () => ({ getRow: () => 2, getColumn: () => 3 }),
            }),
          },
        },
      },
      setMessage: vi.fn(),
    } as unknown as DataToolsContext)
    await vi.waitFor(() => expect(setValues).toHaveBeenCalledTimes(1))
    expect(getRange).toHaveBeenCalledWith(2, 3, 3, 2)
    expect(setValues).toHaveBeenCalledWith([
      [
        { v: 'id', t: CellValueType.STRING },
        { v: 'note', t: CellValueType.STRING },
      ],
      [
        { v: '007', t: CellValueType.STRING },
        { v: 'North, South, East, West', t: CellValueType.STRING },
      ],
      [{ v: 42 }, { v: 'one\ttwo', t: CellValueType.STRING }],
    ])
  } finally {
    vi.unstubAllGlobals()
  }
})

it('imports TRUE and FALSE as logical values that formulas count', async () => {
  const univer = new Univer({ logLevel: LogLevel.ERROR, locale: LocaleType.EN_US, locales: {} })
  univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  const unit = univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
    id: 'wb1',
    sheetOrder: ['s1'],
    name: 'wb',
    styles: {},
    sheets: { s1: { id: 's1', name: 'Data', rowCount: 10, columnCount: 5, cellData: {} } },
  })
  const workbook = univer.__getInjector().createInstance(FWorkbook, unit as Workbook)
  const sheet = workbook.getActiveSheet()
  sheet.setActiveSelection(sheet.getRange(0, 0, 1, 1))
  const journal = createEditJournal()
  univer
    .__getInjector()
    .get(ICommandService)
    .onCommandExecuted((command) => {
      if (command.id !== SetRangeValuesMutation.id) return
      recordSetRangeValues(journal, 's1', (command.params as { cellValue: unknown }).cellValue)
    })
  const bytes = new TextEncoder().encode('flag\nTRUE\nfalse\ntrue story')
  const input = {
    files: [{ name: 'a.csv', size: bytes.byteLength, arrayBuffer: async () => bytes.buffer }],
    onchange: null as (() => void) | null,
    click() {
      this.onchange?.()
    },
  }
  vi.stubGlobal('document', { createElement: () => input })
  vi.stubGlobal('window', { desktopApi: { getCsvImportLimit: async () => 64 } })
  try {
    handleImportCsv({
      univerRef: { current: { univerAPI: { getActiveWorkbook: () => workbook } } },
      setMessage: vi.fn(),
    } as unknown as DataToolsContext)
    const cell = (row: number) => {
      const raw = sheet.getSheet().getCellRaw(row, 0)
      return { v: raw?.v, t: raw?.t }
    }
    await vi.waitFor(() => expect(cell(0).v).toBe('flag'))
    expect([cell(1), cell(2), cell(3)]).toEqual([
      { v: 1, t: CellValueType.BOOLEAN },
      { v: 0, t: CellValueType.BOOLEAN },
      { v: 'true story', t: CellValueType.STRING },
    ])
    expect(toSaveEdits(journal).map((edit) => edit.value)).toEqual([
      'flag',
      true,
      false,
      'true story',
    ])
  } finally {
    vi.unstubAllGlobals()
    univer.dispose()
  }
})
