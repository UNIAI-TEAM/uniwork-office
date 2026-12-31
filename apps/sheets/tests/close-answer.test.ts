/**
 * The answer of the close prompt names whether the changes stay unsaved: a quit asks
 * nothing, and the shell must not read its yes as "Save".
 */
import { tmpdir } from 'node:os'
import { dialog } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, views, hooks, userData } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  views: { nextId: 1, lastId: 0 },
  hooks: { duringWrite: null as null | (() => void) },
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
    dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn(async () => ({ response: 0 })) },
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
  XlsxSidecarClient: class {
    start() {}
    onProcessExit() {}
  },
}))

import {
  createSheetsView,
  markSheetsShuttingDown,
  requestSheetsClose,
  resetSheetsShuttingDown,
} from '../src/main/sheets-main'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'

afterEach(() => resetSheetsShuttingDown())

/** a workbook view holding unsaved edits */
function editedWorkbook() {
  const view = createSheetsView({ includeAiHandlers: false })
  handlers.get(IPC_CHANNELS.pendingEditsChanged)!({ sender: view.webContents }, 2)
  return view.webContents as never
}

describe('closing a workbook with unsaved edits', () => {
  it('says the edits stay unsaved when a quit answers for the person', async () => {
    const contents = editedWorkbook()
    markSheetsShuttingDown()
    const discarded = vi.fn()
    expect(await requestSheetsClose(contents, null, discarded)).toBe(true)
    expect(discarded).toHaveBeenCalled()
  })

  it('says so too when the quit comes while the prompt is open', async () => {
    const contents = editedWorkbook()
    vi.mocked(dialog.showMessageBox).mockImplementationOnce(async () => {
      markSheetsShuttingDown()
      return { response: 0, checkboxChecked: false }
    })
    const discarded = vi.fn()
    expect(await requestSheetsClose(contents, null, discarded)).toBe(true)
    expect(discarded).toHaveBeenCalled()
  })

  it('has nothing to say about a clean workbook', async () => {
    const view = createSheetsView({ includeAiHandlers: false })
    markSheetsShuttingDown()
    const discarded = vi.fn()
    expect(await requestSheetsClose(view.webContents as never, null, discarded)).toBe(true)
    expect(discarded).not.toHaveBeenCalled()
  })
})
