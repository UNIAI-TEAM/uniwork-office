/**
 * The session a Save was asked for stays open beside the written file until the
 * renderer has settled which of the two goes on. Driven through the registered
 * handlers; only the engine is faked.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { dialog } from 'electron'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, views, engine, userData } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  views: { nextId: 1, lastId: 0 },
  engine: {
    opened: 0,
    failNextOpen: false,
    writes: [] as string[],
    bases: [] as string[],
    failWrite: false,
    closed: [] as string[],
  },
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
      async close(sessionId: string) {
        engine.closed.push(sessionId)
      }
    },
  }
})

vi.mock('@genoffice/xlsx-gateway/gateway/xlsx-package-io', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  saveWorkbookViaSidecar: vi.fn(async (input: { sourcePath: string; targetPath: string }) => {
    if (engine.failWrite) throw new Error('disk full')
    engine.writes.push(input.targetPath)
    engine.bases.push(input.sourcePath)
    writeFileSync(input.targetPath, `PK\u0003\u0004 workbook ${engine.writes.length}`.padEnd(5000))
    return { ok: true }
  }),
}))

import {
  createSheetsView,
  markSheetsUnsavedNew,
  setSheetsUserSaveHook,
  setUniworkDocumentPolicy,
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
  engine.bases.length = 0
  engine.closed.length = 0
  engine.failWrite = false
  setSheetsUserSaveHook(null)
  setUniworkDocumentPolicy(null)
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
  const destroy = () =>
    (event.sender.once as unknown as ReturnType<typeof vi.fn>).mock.calls
      .filter(([name]) => name === 'destroyed')
      .forEach(([, gone]) => (gone as () => void)())
  return { file, call, destroy }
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

type Saved = { file: Opened; sessionKept?: true }

async function open(name = 'Budget.xlsx', contents = 'PK\u0003\u0004') {
  const view = workbookView(name, contents)
  const told: string[] = []
  setSheetsUserSaveHook((path) => void told.push(path))
  setUniworkDocumentPolicy({ isBound: (path) => path === view.file, isReadOnly: () => false })
  const opened = await view.call(IPC_CHANNELS.selectWorkbook)
  const save = (sessionId: string, more: object = {}): Promise<Saved> =>
    view.call(IPC_CHANNELS.saveWorkbook, {
      ...saveRequest(sessionId),
      origin: 'user',
      keepSession: 'beside',
      ...more,
    }) as unknown as Promise<Saved>
  const close = (sessionId: string) => view.call(IPC_CHANNELS.closeWorkbook, sessionId)
  return { ...view, opened, save, close, told }
}

describe('a save that keeps the session beside the written file', () => {
  it('writes again from the same base, and UniWork hears once, at the end', async () => {
    const { opened, save, close, told, file } = await open()
    const first = await save(opened.sessionId)
    expect(first).toMatchObject({ sessionKept: true })
    expect(engine.closed).toEqual([])
    const second = await save(opened.sessionId)
    expect(engine.writes).toEqual([file, file])
    expect(engine.bases[1]).toBe(engine.bases[0])
    expect(existsSync(engine.bases[0]!)).toBe(true)
    expect(engine.closed).toEqual([first.file.sessionId])
    expect(told).toEqual([])
    await close(opened.sessionId)
    expect(told).toEqual([file])
    expect(existsSync(engine.bases[0]!)).toBe(false)

    // the next Save is a version of its own
    const third = await save(second.file.sessionId)
    await close(second.file.sessionId)
    expect(told).toHaveLength(2)
    await close(third.file.sessionId)
    expect(told).toHaveLength(2)
  })

  it('goes on with the kept session when the renderer does', async () => {
    const { opened, save, close, told } = await open()
    const first = await save(opened.sessionId)
    await close(first.file.sessionId)
    expect(told).toHaveLength(1)
    await expect(save(opened.sessionId)).resolves.toMatchObject({ sessionKept: true })
    expect(engine.bases[1]).toBe(engine.bases[0])
  })

  it('tells once when the second write fails', async () => {
    const { opened, save, close, told } = await open()
    const first = await save(opened.sessionId)
    engine.failWrite = true
    await expect(save(opened.sessionId)).rejects.toThrow('disk full')
    expect(told).toEqual([])
    await close(first.file.sessionId)
    expect(told).toHaveLength(1)
  })

  it('tells once for two steps, though another workbook is opened between them', async () => {
    const { opened, save, close, told } = await open()
    const first = await save(opened.sessionId, { keepSession: 'more' })
    await close(opened.sessionId)
    expect(told).toEqual([])
    const second = await save(first.file.sessionId)
    expect(told).toEqual([])
    await close(second.file.sessionId)
    expect(told).toHaveLength(1)
  })

  it('takes both steps again from the first base', async () => {
    const { opened, save } = await open()
    const first = await save(opened.sessionId, { keepSession: 'more' })
    await save(first.file.sessionId)
    const again = await save(opened.sessionId, { keepSession: 'more' })
    await save(again.file.sessionId)
    expect(engine.bases[2]).toBe(engine.bases[0])
    expect(engine.closed).not.toContain(opened.sessionId)
    expect(new Set(engine.closed).size).toBe(3)
  })

  it('tells when the tab goes before the renderer has settled it', async () => {
    const { opened, save, destroy, told } = await open()
    await save(opened.sessionId)
    destroy()
    expect(told).toHaveLength(1)
  })

  it('still refuses a file another program changed', async () => {
    const { opened, save, file } = await open()
    await save(opened.sessionId)
    writeFileSync(file, 'changed elsewhere')
    await expect(save(opened.sessionId)).rejects.toThrow()
    expect(readFileSync(file, 'utf8')).toBe('changed elsewhere')
  })

  it('can save again when the written file could not be opened', async () => {
    const { opened, save } = await open()
    engine.failNextOpen = true
    await expect(save(opened.sessionId)).rejects.toThrow('engine gone')
    await expect(save(opened.sessionId)).resolves.toMatchObject({ sessionKept: true })
  })

  it('goes to the place a Save As was given, without asking again', async () => {
    const { opened, save, close, file } = await open()
    const target = join(dir, 'Copy.xlsx')
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({ canceled: false, filePath: target })
    const first = await save(opened.sessionId, { mode: 'save-as' })
    await close(first.file.sessionId)
    await save(opened.sessionId)
    expect(engine.writes).toEqual([target, target])
    expect(vi.mocked(dialog.showSaveDialog)).toHaveBeenCalledTimes(1)
    expect(readFileSync(file, 'utf8')).toContain('PK')
  })

  it('keeps the password of a workbook for both writes', async () => {
    const view = workbookView('Budget.xls', 'legacy')
    await view.call(IPC_CHANNELS.selectWorkbook)
    const opened = await view.call(IPC_CHANNELS.openEncryptedWorkbook, {
      path: view.file,
      password: 'sesame',
    })
    const target = join(dir, 'Budget.xlsx')
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({ canceled: false, filePath: target })
    for (let write = 0; write < 2; write++) {
      rmSync(target, { force: true })
      await view.call(IPC_CHANNELS.saveWorkbook, {
        ...saveRequest(opened.sessionId),
        keepSession: 'beside',
      })
      // the container of an encrypted package
      expect(readFileSync(target).subarray(0, 4).toString('hex')).toBe('d0cf11e0')
    }
    expect(engine.bases[1]).toBe(engine.bases[0])
    // a key for the password takes its time
  }, 30_000)

  it('writes a .csv back both times, and keeps its copy while one of them is open', async () => {
    const { opened, save, close, file } = await open('Ledger.csv', 'a,b')
    const first = await save(opened.sessionId, { csvContent: 'x,b' })
    const second = await save(opened.sessionId, { csvContent: 'x,y' })
    expect(readFileSync(file, 'utf8')).toContain('x,y')
    expect(first.file.path).toBe(opened.path)
    await close(opened.sessionId)
    expect(existsSync(opened.path)).toBe(true)
    await close(second.file.sessionId)
    expect(existsSync(opened.path)).toBe(false)
  })

  it('keeps the .csv copy when the written one is let go', async () => {
    const { opened, save, close } = await open('Ledger.csv', 'a,b')
    const first = await save(opened.sessionId, { csvContent: 'x,b' })
    await close(first.file.sessionId)
    await expect(save(opened.sessionId, { csvContent: 'x,z' })).resolves.toBeTruthy()
  })

  it('asks a new workbook for its place once, and removes its first file after that', async () => {
    const view = workbookView('Untitled.xlsx', 'PK\u0003\u0004')
    const backing = join(dir, 'new')
    markSheetsUnsavedNew(view.file, join(dir, 'Book1.xlsx'), backing)
    const opened = await view.call(IPC_CHANNELS.selectWorkbook)
    const save = (more: object = {}) =>
      view.call(IPC_CHANNELS.saveWorkbook, {
        ...saveRequest(opened.sessionId),
        keepSession: 'beside',
        ...more,
      }) as unknown as Promise<Saved>
    const quiet = await save({ quiet: true })
    await view.call(IPC_CHANNELS.closeWorkbook, quiet.file.sessionId)
    expect(engine.writes).toEqual([view.file])
    const target = join(dir, 'Report.xlsx')
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({ canceled: false, filePath: target })
    await save()
    await save()
    expect(engine.writes.slice(1)).toEqual([target, target])
    expect(vi.mocked(dialog.showSaveDialog)).toHaveBeenCalledTimes(1)
  })
})
