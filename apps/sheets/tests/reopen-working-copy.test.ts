/**
 * The engine died and the workbook is opened again before its first save. An
 * imported .xls or .csv runs on a converted copy in a temporary directory: the
 * new session has to know that, or Save writes the copy and reports success.
 * Driven through the registered handlers; only the engine is faked.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { dialog } from 'electron'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, views, engine, userData } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  views: { nextId: 1, lastId: 0 },
  engine: { opened: 0, failNextOpen: false, writes: [] as string[] },
  userData: { dir: '' },
}))

vi.mock('electron', () => {
  const webContentsStub = () => ({
    id: (views.lastId = views.nextId++),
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
      getPath: () => userData.dir,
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
    dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn(async () => ({ canceled: true })) },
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

vi.mock('../src/main/xlsx-sidecar-client', () => {
  class WorkbookPasswordError extends Error {}
  return {
    WorkbookPasswordError,
    XlsxSidecarClient: class {
      start() {}
      onProcessExit() {}
      async convertWorkbook(input: { targetPath: string; password?: string }) {
        if (input.password !== 'sesame') throw new WorkbookPasswordError('password')
        writeFileSync(input.targetPath, 'PK\u0003\u0004')
      }
      async open(path: string) {
        if (engine.failNextOpen) {
          engine.failNextOpen = false
          throw new Error('engine gone')
        }
        engine.opened += 1
        return {
          sessionId: `00000000-0000-4000-8000-${String(engine.opened).padStart(12, '0')}`,
          name: path.split(/[\\/]/).pop(),
          path,
          entryCount: 1,
          sheets: [
            {
              id: 'sheet-1',
              name: 'Sheet1',
              rowCount: 10,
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
    },
  }
})

vi.mock('@genoffice/xlsx-gateway/gateway/xlsx-package-io', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  saveWorkbookViaSidecar: vi.fn(async (input: { targetPath: string }) => {
    engine.writes.push(input.targetPath)
    writeFileSync(input.targetPath, 'workbook')
    return { sha256: createHash('sha256').update('workbook').digest('hex') }
  }),
}))

import {
  createSheetsView,
  markSheetsUnsavedNew,
  sheetsPendingEditCount,
} from '../src/main/sheets-main'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'
import { workbookSaveRequestSchema } from '../src/shared/desktop-api'

interface Opened {
  sessionId: string
  path: string
  needsSaveAs?: boolean
}

let dir = ''
// one for the whole file: the app makes its temporary directory once per process
userData.dir = mkdtempSync(join(tmpdir(), 'sheets-reopen-app-'))
afterAll(() => rmSync(userData.dir, { recursive: true, force: true }))

afterEach(() => {
  engine.writes.length = 0
  engine.failNextOpen = false
  vi.mocked(dialog.showSaveDialog).mockClear()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

function workbookView(name: string, contents: string) {
  dir = mkdtempSync(join(tmpdir(), 'sheets-reopen-'))
  const file = join(dir, name)
  writeFileSync(file, contents)
  const event = { sender: createSheetsView({ includeAiHandlers: false }).webContents }
  vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  const call = (channel: string, ...args: unknown[]) =>
    Promise.resolve(handlers.get(channel)!(event, ...args)) as Promise<Opened>
  return { file, call, viewId: event.sender.id }
}

const saveRequest = (sessionId: string) =>
  workbookSaveRequestSchema.parse({
    sessionId,
    mode: 'save',
    edits: [{ sheetId: 'sheet-1', row: 0, column: 0, writeValue: true, value: 'x' }],
    structuralOps: [],
    chartEdits: [],
    visualEdits: [],
    visualAdditions: [],
    tableAdditions: [],
    pivotAdditions: [],
    sheetOps: [],
    sheetOrder: [],
    filterStates: [],
    hyperlinkEdits: [],
    cfStates: [],
    dvStates: [],
    pageSetupStates: [],
    noteStates: [],
    formulaValues: [],
    pivotCacheRefreshPaths: [],
    pivotRefreshUpdates: [],
    sheetProtections: [],
    sparklineAdditions: [],
    definedNamesState: null,
    protectedRangeStates: [],
  })

describe('opening a working copy again after the engine died', () => {
  async function openProtectedXls() {
    const view = workbookView('Budget.xls', 'legacy')
    await view.call(IPC_CHANNELS.selectWorkbook)
    const opened = await view.call(IPC_CHANNELS.openEncryptedWorkbook, {
      path: view.file,
      password: 'sesame',
    })
    return { ...view, opened }
  }

  it('still asks where to save an imported .xls', async () => {
    const { call, opened } = await openProtectedXls()
    const reopened = await call(IPC_CHANNELS.reopenWorkbook, opened.path)
    expect(reopened.sessionId).not.toBe(opened.sessionId)
    expect(reopened.needsSaveAs).toBe(true)

    const saved = await call(IPC_CHANNELS.saveWorkbook, saveRequest(reopened.sessionId))

    expect(saved).toEqual({ canceled: true })
    expect(vi.mocked(dialog.showSaveDialog).mock.calls.flat()).toContainEqual(
      expect.objectContaining({ defaultPath: join(dir, 'Budget.xlsx') }),
    )
    expect(engine.writes).toEqual([])
  })

  it('keeps the copy until the session that uses it closes', async () => {
    const { call, opened } = await openProtectedXls()
    engine.failNextOpen = true
    await expect(call(IPC_CHANNELS.reopenWorkbook, opened.path)).rejects.toThrow('engine gone')
    expect(existsSync(opened.path)).toBe(true)

    const reopened = await call(IPC_CHANNELS.reopenWorkbook, opened.path)
    await call(IPC_CHANNELS.closeWorkbook, opened.sessionId)
    expect(existsSync(opened.path)).toBe(true)
    await call(IPC_CHANNELS.closeWorkbook, reopened.sessionId)
    expect(existsSync(opened.path)).toBe(false)
  })

  it('has nothing unsaved after a new workbook was opened again and saved', async () => {
    const { call, file, viewId } = workbookView('Untitled.xlsx', 'PK\u0003\u0004')
    markSheetsUnsavedNew(file, join(dir, 'Book1.xlsx'), join(dir, 'new'))
    const opened = await call(IPC_CHANNELS.selectWorkbook)
    await call(IPC_CHANNELS.saveWorkbook, { ...saveRequest(opened.sessionId), quiet: true })
    const autosaved = sheetsPendingEditCount(viewId)
    const reopened = await call(IPC_CHANNELS.reopenWorkbook, opened.path)
    expect([autosaved, sheetsPendingEditCount(viewId)]).toEqual([1, 1])

    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({
      canceled: false,
      filePath: join(dir, 'Report.xlsx'),
    })
    await call(IPC_CHANNELS.saveWorkbook, saveRequest(reopened.sessionId))

    expect(engine.writes.at(-1)).toBe(join(dir, 'Report.xlsx'))
    expect(sheetsPendingEditCount(viewId)).toBe(0)
  })

  it('saves an imported .csv back to that file', async () => {
    const { call, file } = workbookView('Ledger.csv', 'a,b')
    const opened = await call(IPC_CHANNELS.selectWorkbook)
    const first = await call(IPC_CHANNELS.reopenWorkbook, opened.path)
    const save = (sessionId: string) =>
      call(IPC_CHANNELS.saveWorkbook, { ...saveRequest(sessionId), csvContent: 'x,b' })
    await save(first.sessionId)
    expect(readFileSync(file, 'utf8')).toContain('x,b')
  })

  it('notices a .csv that changed on disk before the workbook was opened again', async () => {
    const { call, file } = workbookView('Ledger.csv', 'a,b')
    const opened = await call(IPC_CHANNELS.selectWorkbook)
    writeFileSync(file, 'changed elsewhere')
    const reopened = await call(IPC_CHANNELS.reopenWorkbook, opened.path)
    await expect(
      call(IPC_CHANNELS.saveWorkbook, { ...saveRequest(reopened.sessionId), csvContent: 'x,b' }),
    ).rejects.toThrow()
    expect(readFileSync(file, 'utf8')).toBe('changed elsewhere')
  })
})
