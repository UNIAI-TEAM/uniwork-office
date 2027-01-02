/**
 * Mind's merge_attached_workbooks copies cells into the open workbook without
 * their marks, so a file that hides cells from Mind may not be a source: the
 * whole merge is refused before one file is opened. The tool and the handler are
 * the real ones; the engine process and the grid are not.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { rememberUserFiles } from '@genoffice/electron-utils'
import { REDACTION_PART_PATH } from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'
import JSZip from 'jszip'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, engine } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  engine: { opened: 0 },
}))

vi.mock('electron', () => {
  const webContentsStub = () => ({
    id: 1,
    once: vi.fn(),
    on: vi.fn(),
    send: vi.fn(),
    isDestroyed: () => false,
    setWindowOpenHandler: vi.fn(),
    loadURL: vi.fn(async () => undefined),
    loadFile: vi.fn(async () => undefined),
  })
  return {
    app: {
      on: vi.fn(),
      whenReady: vi.fn(() => new Promise(() => {})),
      getPath: () => tmpdir(),
      getAppPath: () => tmpdir(),
      getSystemLocale: () => 'en-US',
      isPackaged: false,
    },
    BrowserWindow: class {
      static fromWebContents = () => null
      static getAllWindows = () => []
    },
    WebContentsView: class {
      webContents = webContentsStub()
    },
    desktopCapturer: {},
    dialog: { showOpenDialog: vi.fn() },
    Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
    net: {},
    screen: {},
    session: {},
    shell: {},
    systemPreferences: {},
    webContents: { getAllWebContents: () => [], fromId: () => null },
    nativeTheme: { shouldUseDarkColors: false, on: vi.fn() },
    ipcMain: {
      handle: vi.fn((channel: string, handler: IpcHandler) => void handlers.set(channel, handler)),
      on: vi.fn((channel: string, handler: IpcHandler) => void handlers.set(channel, handler)),
      removeHandler: vi.fn(),
    },
  }
})

// the sidecar process: open answers a one-sheet workbook
vi.mock('../src/main/xlsx-sidecar-client', () => ({
  WorkbookPasswordError: class extends Error {},
  XlsxSidecarClient: class {
    private next = 0
    start() {}
    onProcessExit() {}
    async open(path: string) {
      this.next += 1
      engine.opened += 1
      return {
        sessionId: `00000000-0000-4000-8000-${String(this.next).padStart(12, '0')}`,
        name: path.split(/[\\/]/).pop(),
        path,
        entryCount: 1,
        sheets: [
          {
            id: 'sheet-1',
            name: 'Sheet1',
            rowCount: 1,
            columnCount: 5,
            columnWidths: [],
            defaultRowHeight: null,
            defaultColumnWidth: null,
            freeze: null,
            hidden: false,
            tabColor: null,
            showGridLines: true,
            tables: [],
            comments: [],
            pivotRanges: [],
          },
        ],
        styles: [],
        dxfStyles: [],
        visuals: [],
        definedNames: [],
      }
    }
    async close() {}
    async archiveManifest() {
      return { entries: [] }
    }
  },
}))

import { InsertSheetCommand } from '@univerjs/sheets'
import { createSheetsView } from '../src/main/sheets-main'
import { createMergeSkill } from '../src/renderer/ai/merge-skill'
import { mergeAttachedWorkbooks } from '../src/renderer/merge-workbooks'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'

const SECRET = 'SECRET-4711'
const LABEL = 'client'

let dir = ''
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sheets-merge-hidden-'))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))
afterEach(() => vi.unstubAllGlobals())

const styles = (color: string): string =>
  `<styleSheet><fills><fill><patternFill patternType="solid"><fgColor rgb="${color}"/></patternFill></fill></fills>` +
  '<cellXfs><xf fillId="0"/></cellXfs></styleSheet>'
const RECORD = JSON.stringify({
  version: 1,
  sheets: [
    {
      name: 'Data',
      marks: [
        { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0, label: LABEL, previousFill: null },
      ],
    },
  ],
})
const name = (text: string): string =>
  `<definedNames><definedName name="${text}" hidden="1">1</definedName></definedNames>`

async function workbook(
  file: string,
  more: Record<string, string> = {},
  names = '',
): Promise<string> {
  const zip = new JSZip()
  zip.file(
    'xl/workbook.xml',
    `<workbook xmlns:r="r"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets>${names}</workbook>`,
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  )
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${SECRET}</t></is></c></row></sheetData></worksheet>`,
  )
  for (const [part, text] of Object.entries({ 'xl/styles.xml': styles('FFFFFF00'), ...more }))
    zip.file(part, text)
  const path = join(dir, file)
  writeFileSync(path, await zip.generateAsync({ type: 'uint8array' }))
  return path
}

/** Mind calls the tool with these files attached; what it reads and how many sheets came in */
async function merge(paths: readonly string[]) {
  const event = { sender: createSheetsView({ includeAiHandlers: false }).webContents }
  rememberUserFiles(event.sender, [...paths])
  vi.stubGlobal('window', {
    desktopApi: {
      // a refusal comes through the bridge as Electron words it
      openWorkbooksForMerge: async (sources: string[]) => {
        try {
          return await handlers.get(IPC_CHANNELS.openWorkbooksForMerge)!(event, sources)
        } catch (error) {
          throw new Error(
            `Error invoking remote method '${IPC_CHANNELS.openWorkbooksForMerge}': ${String(error)}`,
            { cause: error },
          )
        }
      },
      closeWorkbook: async () => undefined,
      readWorkbookRedactions: async () => ({ status: 'absent' }),
      readWorkbookRange: async () => ({
        indexingComplete: true,
        cells: [{ row: 0, column: 0, value: SECRET }],
        merges: [],
        rows: [],
      }),
    },
  })
  const executeCommand = vi.fn(async (_id: string) => true)
  const runtime = {
    univerAPI: { getActiveWorkbook: () => ({ getId: () => 'u1', getSheets: () => [] }) },
    univer: { __getInjector: () => ({ get: () => ({ _undoStacks: new Map(), executeCommand }) }) },
  } as never
  const skill = createMergeSkill({
    getAttachments: () =>
      paths.map((path) => ({ path, name: basename(path), ext: 'xlsx', sizeBytes: 1 })),
    mergePaths: (sources) =>
      mergeAttachedWorkbooks(
        { runtime, lazyWorkbookRef: { current: null }, setMessage: () => {} },
        sources,
      ),
  })
  engine.opened = 0
  const result = await skill.executeTool!({
    id: 't1',
    name: 'merge_attached_workbooks',
    input: {},
  } as never)
  const added = executeCommand.mock.calls.filter(([id]) => id === InsertSheetCommand.id).length
  return { result, added, opened: engine.opened }
}

it('merges files that hide nothing', async () => {
  const { result, added } = await merge([await workbook('a.xlsx'), await workbook('b.xlsx')])
  expect(result.isError).toBeFalsy()
  expect(added).toBe(2)
})

it.each<[string, Record<string, string>, string?]>([
  ['a mark whose cell has no colour', { [REDACTION_PART_PATH]: RECORD }],
  ['the colour alone', { 'xl/styles.xml': styles('FFE8E1F5') }],
  ['a mark known by its name alone', {}, name('_gxRedaction_1')],
  ['the sign that the places are not known', {}, name('_gxRedactionPlacesUnknown')],
  ['a record that cannot be read', { [REDACTION_PART_PATH]: '{' }],
])('adds no sheet of any file when the second has %s', async (_, more, names) => {
  const paths = [await workbook('clean.xlsx'), await workbook('plan.xlsx', more, names)]
  const { result, added, opened } = await merge(paths)
  expect(result.isError).toBe(true)
  expect(result.output).toBe(
    'Merge failed: "plan.xlsx" has cells hidden from the AI, or it cannot be told whether it has, so none of the workbooks was merged.',
  )
  expect({ added, opened }).toEqual({ added: 0, opened: 0 })
})

it('adds no sheet when the package of a file cannot be read', async () => {
  const broken = join(dir, 'broken.xlsx')
  writeFileSync(broken, 'PK\u0003\u0004')
  const { result, added, opened } = await merge([await workbook('clean.xlsx'), broken])
  expect(result.output).toContain('"broken.xlsx"')
  expect({ added, opened }).toEqual({ added: 0, opened: 0 })
})
