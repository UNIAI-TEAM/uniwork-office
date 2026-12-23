/// A table saved with its header row hidden keeps its column names only in the
/// table part, where a line break is stored as `_x000a_`. The native reader
/// hands that text over as stored; the app must show and save the real name.
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'

import {
  assembleWithJsZip,
  createBufferEntrySource,
  planCellEditsToXlsx,
  readSheetRows,
} from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import { createEditJournal, toSaveTableEdits } from '../src/renderer/edit-journal'
import { handleTableDesignCommand } from '../src/renderer/table-design-actions'
import type { LazyWorkbookState, UniverRuntime } from '../src/renderer/univer-state'
import type { DesktopApi } from '../src/shared/desktop-api'
import { buildKitchenSinkFixture } from './fixture-builder'

const main = vi.hoisted(() => ({
  exposed: new Map<string, unknown>(),
  reply: undefined as unknown,
}))
vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, value: unknown) => main.exposed.set(name, value),
  },
  ipcRenderer: {
    invoke: async () => main.reply,
    on: () => undefined,
    once: () => undefined,
    send: () => undefined,
    sendSync: () => undefined,
    removeListener: () => undefined,
  },
  webFrame: {},
  webUtils: { getPathForFile: () => '' },
}))
vi.mock('../src/renderer/univer-sync', () => ({
  ensureLazyRangeLoaded: vi.fn(() => Promise.resolve(true)),
  loadVisibleRange: vi.fn(() => Promise.resolve()),
}))
vi.mock('../src/renderer/workbook-ops', () => ({
  applyAiTableAdd: vi.fn(),
  applySessionTableTheme: vi.fn(),
}))

const TABLE = 'xl/tables/table1.xml'

/// Table1 on A2:B2 without a header row, on a sheet without a filter.
async function headerlessWorkbook(stored: readonly string[]): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await buildKitchenSinkFixture())
  const sheet = 'xl/worksheets/sheet1.xml'
  zip.file(sheet, (await zip.file(sheet)!.async('string')).replace('<autoFilter ref="A1:B2"/>', ''))
  zip.file(
    TABLE,
    '<?xml version="1.0" encoding="UTF-8"?>\n<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="Table1" displayName="Table1" ref="A2:B2" headerRowCount="0"><tableColumns count="2">' +
      stored.map((name, i) => `<tableColumn id="${i + 1}" name="${name}"/>`).join('') +
      '</tableColumns></table>',
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

/// Opens the file through the preload, with the metadata the reader reports.
async function openThroughPreload(columns: readonly string[]) {
  await import('../src/preload/index')
  main.reply = {
    sessionId: '11111111-1111-4111-8111-111111111111',
    name: 'Book.xlsx',
    sha256: 'a'.repeat(64),
    entryCount: 1,
    sheets: [
      {
        id: 's1',
        name: 'Data',
        rowCount: 10,
        columnCount: 5,
        columnWidths: [],
        hidden: false,
        tabColor: null,
        showGridLines: true,
        comments: [],
        pivotRanges: [],
        tables: [
          {
            name: 'Table1',
            range: { startRow: 1, endRow: 1, startColumn: 0, endColumn: 1 },
            columns,
            headerRowCount: 0,
            showRowStripes: true,
            showColumnStripes: false,
          },
        ],
      },
    ],
    styles: [],
    dxfStyles: [],
    visuals: [],
    definedNames: [],
    readOnly: false,
  }
  const file = await (main.exposed.get('desktopApi') as DesktopApi).selectWorkbook()
  if (!file || !('sheets' in file)) throw new Error('The workbook did not open.')
  return file
}

/// Table Design > Header Row on; returns the header the grid was given and the
/// table edits of the next save.
async function showHeaderRow(file: Awaited<ReturnType<typeof openThroughPreload>>) {
  let header: string[] = []
  const worksheet = {
    getSheetId: () => 's1',
    getRange: () => ({
      getValues: () => [[null, null]],
      setValues: (values: string[][]) => (header = values[0]!),
    }),
    addTable: async () => true,
    addTableTheme: async () => true,
  }
  const runtime = {
    univerAPI: {
      getActiveWorkbook: () => ({
        getActiveSheet: () => worksheet,
        getActiveRange: () => ({ getRow: () => 1, getColumn: () => 0 }),
      }),
    },
  } as unknown as UniverRuntime
  const state = {
    file,
    editJournal: createEditJournal(),
    loadedRanges: new Map(),
    frozenStripKeys: new Set(),
  } as unknown as LazyWorkbookState
  handleTableDesignCommand(
    {
      univerRef: { current: runtime },
      lazyWorkbookRef: { current: state },
      setMessage: () => undefined,
      setPendingEdits: () => undefined,
      refreshSelection: () => undefined,
    },
    'table-option:headerRow:1',
  )
  await vi.waitFor(() => expect(header).toHaveLength(2))
  return { header, tableEdits: toSaveTableEdits(state.editJournal) }
}

describe('switching the header row back on after a reopen', () => {
  it.each([
    ['a line break', ['Tên_x000a_hàng', 'Giá'], ['Tên\nhàng', 'Giá']],
    ['text that looks like an escape', ['a_x005F_x000a_b', 'Giá'], ['a_x000a_b', 'Giá']],
  ])('restores a header with %s and saves the name unchanged', async (_, stored, shown) => {
    const { header, tableEdits } = await showHeaderRow(await openThroughPreload(stored))
    expect(header).toEqual(shown)

    const source = await headerlessWorkbook(stored)
    const args: unknown[] = [
      await createBufferEntrySource(source),
      header.map((value, column) => ({
        sheetName: 'Data',
        row: 0,
        column,
        writeValue: true,
        cell: { value },
      })),
    ]
    while (args.length < 26) args.push(args.length === 10 ? null : [])
    args[4] = undefined
    args[21] = null
    args[22] = null
    args.push(tableEdits.map(({ sheetId: _sheetId, ...edit }) => ({ ...edit, sheetName: 'Data' })))
    const plan = await planCellEditsToXlsx(...(args as Parameters<typeof planCellEditsToXlsx>))
    const { buffer } = await assembleWithJsZip(source, plan)
    const table = await (await createBufferEntrySource(buffer)).readText(TABLE)
    expect(table).toContain('ref="A1:B2"')
    expect([...table.matchAll(/<tableColumn\b[^>]*\bname="([^"]*)"/g)].map((m) => m[1])).toEqual(
      stored,
    )
    expect((await readSheetRows(buffer, 'Data'))[0]?.slice(0, 2)).toEqual(shown)
  })
})
