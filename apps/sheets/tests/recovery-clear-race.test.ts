/**
 * G5-11 d2-5 (UNI-1358): the crash-recovery write in flight while the shell's
 * sign-out sweep clears the workbook's recovery copy must not leave the file
 * behind (stale-recovery race). Driven through the registered
 * `writeWorkbookRecovery` handler; only the sidecar and its package writer are
 * faked, and the "sweep" runs the real exported `clearWorkbookRecovery` while
 * the writer is mid-flight.
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { app, dialog } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, views, hooks, userData } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  views: { nextId: 1, lastId: 0 },
  hooks: {
    duringWrite: null as null | (() => void),
    duringOpen: null as null | (() => void),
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
    dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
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

vi.mock('../src/main/xlsx-sidecar-client', () => ({
  WorkbookPasswordError: class extends Error {},
  XlsxSidecarClient: class {
    start() {}
    onProcessExit() {}
    async open(path: string) {
      hooks.duringOpen?.()
      return {
        sessionId: '00000000-0000-4000-8000-000000000001',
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
}))

// the package writer: lands the workbook bytes at the target, after the
// "sweep" hook had its chance to run while the write is still in flight
vi.mock('@genoffice/xlsx-gateway/gateway/xlsx-package-io', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  saveWorkbookViaSidecar: vi.fn(async (input: { targetPath: string }) => {
    hooks.duringWrite?.()
    mkdirSync(dirname(input.targetPath), { recursive: true })
    writeFileSync(input.targetPath, 'workbook plaintext')
    return { sha256: createHash('sha256').update('workbook plaintext').digest('hex') }
  }),
}))

import {
  clearWorkbookRecovery,
  createSheetsView,
  keepSheetsWork,
  markSheetsUnsavedNew,
  pendingUnsavedNewRecoveries,
  queueWorkbookForView,
  requestSheetsClose,
  sheetsSuggestedPathTaken,
} from '../src/main/sheets-main'
import { recoveryEpochEntries } from '../src/main/recovery-policy'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'
import { workbookSaveRequestSchema } from '../src/shared/desktop-api'

// taken now: what the module registered while it was loaded
const quitHandlers = vi
  .mocked(app.on)
  .mock.calls.filter(([name]) => (name as string) === 'quit')
  .map(([, run]) => run as unknown as () => void)
const appQuits = () => quitHandlers.forEach((run) => run())

const SESSION = '00000000-0000-4000-8000-000000000001'
let dir = ''

afterEach(() => {
  hooks.duringWrite = null
  hooks.duringOpen = null
  if (dir) rmSync(dir, { recursive: true, force: true })
})

function recoveryRequest() {
  return workbookSaveRequestSchema.parse({
    sessionId: SESSION,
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
}

async function openedWorkbook() {
  dir = mkdtempSync(join(tmpdir(), 'sheets-recovery-race-'))
  userData.dir = join(dir, 'userData')
  const file = join(dir, 'Budget.xlsx')
  writeFileSync(file, 'PK\u0003\u0004')
  const view = createSheetsView({ includeAiHandlers: false })
  const event = { sender: view.webContents }
  vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  await handlers.get(IPC_CHANNELS.selectWorkbook)!(event)
  return { event, file }
}

describe('a recovery write racing the sign-out sweep (G5-11 d2-5)', () => {
  it('leaves no recovery copy when the copy was cleared while the write was in flight', async () => {
    const { event, file } = await openedWorkbook()
    hooks.duringWrite = () => clearWorkbookRecovery(file)

    const res = await handlers.get(IPC_CHANNELS.writeWorkbookRecovery)!(event, recoveryRequest())

    expect(res).toEqual({ ok: false })
    expect(existsSync(join(userData.dir, 'sheets-autosave'))).toBe(true)
    const leftovers = readdirSync(join(userData.dir, 'sheets-autosave'))
    expect(leftovers).toEqual([])
  })

  it('keeps the recovery copy of a write nothing raced', async () => {
    const { event } = await openedWorkbook()

    const res = await handlers.get(IPC_CHANNELS.writeWorkbookRecovery)!(event, recoveryRequest())

    expect(res).toEqual({ ok: true })
    const names = readdirSync(join(userData.dir, 'sheets-autosave'))
    expect(names).toHaveLength(1)
  })
})

describe('the clear epoch key and lifetime (G5-11f d3-2, d3-3)', () => {
  it('a sweep that spells the workbook path differently still undoes the write in flight', async () => {
    const { event, file } = await openedWorkbook()
    // the shell builds the path from the store, the renderer opened the other spelling
    const respelled = `${dirname(file)}/sub/../Budget.xlsx`
    expect(respelled).not.toBe(file)
    hooks.duringWrite = () => clearWorkbookRecovery(respelled)

    const res = await handlers.get(IPC_CHANNELS.writeWorkbookRecovery)!(event, recoveryRequest())

    expect(res).toEqual({ ok: false })
    expect(readdirSync(join(userData.dir, 'sheets-autosave'))).toEqual([])
  })

  it('keeps no epoch entry once the write and the clears are done', async () => {
    const { event, file } = await openedWorkbook()
    hooks.duringWrite = () => {
      // an entry exists while the write is in flight
      expect(recoveryEpochEntries()).toBe(1)
      clearWorkbookRecovery(file)
    }
    await handlers.get(IPC_CHANNELS.writeWorkbookRecovery)!(event, recoveryRequest())
    expect(recoveryEpochEntries()).toBe(0)

    hooks.duringWrite = null
    await handlers.get(IPC_CHANNELS.writeWorkbookRecovery)!(event, recoveryRequest())
    clearWorkbookRecovery(file)
    expect(recoveryEpochEntries()).toBe(0)
  })
})

describe("Don't Save on a new workbook", () => {
  async function newWorkbook() {
    dir = mkdtempSync(join(tmpdir(), 'sheets-recovery-new-'))
    userData.dir = join(dir, 'userData')
    const tempDir = join(dir, 'genoffice-imports', 'u1')
    mkdirSync(tempDir, { recursive: true })
    const backing = join(tempDir, 'Book1.xlsx')
    writeFileSync(backing, 'PK\u0003\u0004')
    markSheetsUnsavedNew(backing, join(dir, 'Book1.xlsx'), tempDir)
    const { webContents } = createSheetsView({ includeAiHandlers: false })
    queueWorkbookForView(webContents, backing)
    const event = { sender: webContents }
    await handlers.get(IPC_CHANNELS.selectWorkbook)!(event)
    return event
  }
  const autoSave = (event: unknown) =>
    handlers.get(IPC_CHANNELS.saveWorkbook)!(event, {
      ...recoveryRequest(),
      origin: 'auto',
      quiet: true,
    })
  const dontSave = async (event: { sender: Electron.WebContents }) => {
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 1, checkboxChecked: false })
    expect(await requestSheetsClose(event.sender, null)).toBe(true)
  }
  const copies = () =>
    readdirSync(join(userData.dir, 'sheets-autosave')).filter((name) => name.endsWith('.xlsx'))

  it('drops the copy when the app quits, before the view is destroyed', async () => {
    const event = await newWorkbook()
    await autoSave(event)
    expect(copies()).toHaveLength(1)
    await dontSave(event)
    // the quit can still be called off
    expect(copies()).toHaveLength(1)
    appQuits()
    expect(copies()).toEqual([])
    expect(pendingUnsavedNewRecoveries()).toEqual([])
  })

  it('lists a new workbook before its recovery copy is written', async () => {
    const event = await newWorkbook()
    const index = join(userData.dir, 'sheets-autosave', 'unsaved-new.json')
    let listed: unknown
    hooks.duringWrite = () => {
      listed = existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')) : []
    }
    await handlers.get(IPC_CHANNELS.writeWorkbookRecovery)!(event, recoveryRequest())
    expect(listed).toEqual([join(dir, 'Book1.xlsx')])
    expect(pendingUnsavedNewRecoveries()).toEqual([join(dir, 'Book1.xlsx')])
  })

  it('keeps the copy when the close was called off', async () => {
    const event = await newWorkbook()
    await autoSave(event)
    await dontSave(event)
    keepSheetsWork([event.sender.id])
    appQuits()
    expect(copies()).toHaveLength(1)
  })

  it('keeps its name for itself while the first quiet save swaps the workbook', async () => {
    const event = await newWorkbook()
    const taken: boolean[] = []
    hooks.duringOpen = () => void taken.push(sheetsSuggestedPathTaken(join(dir, 'Book1.xlsx')))
    await autoSave(event)
    expect(taken).toEqual([true])
  })

  it('lets go of the name when that swap fails', async () => {
    const event = await newWorkbook()
    hooks.duringOpen = () => {
      throw new Error('engine gone')
    }
    await expect(autoSave(event)).rejects.toThrow('engine gone')
    expect(sheetsSuggestedPathTaken(join(dir, 'Book1.xlsx'))).toBe(false)
  })

  it('leaves no copy, old or new, when a quiet save was swapping the workbook', async () => {
    const event = await newWorkbook()
    await autoSave(event)
    await dontSave(event)
    let atQuit: string[] | undefined
    hooks.duringOpen = () => {
      appQuits()
      atQuit = copies()
    }
    await autoSave(event)
    expect(atQuit).toEqual([])
    expect(copies()).toEqual([])
    expect(pendingUnsavedNewRecoveries()).toEqual([])
  })
})
