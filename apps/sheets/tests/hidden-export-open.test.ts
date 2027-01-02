/**
 * A PDF written by a hidden export window inside the running app (agent or CLI
 * export) is not opened in a tab; the same export from a window the user
 * watches is.
 */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setHiddenExport } from '@genoffice/electron-utils'
import { describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, views } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  views: { nextId: 1, lastId: 0 },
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
    dialog: {},
    Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
    net: {},
    screen: {},
    session: {},
    shell: { showItemInFolder: vi.fn() },
    systemPreferences: {},
    webContents: { getAllWebContents: () => [], fromId: () => null },
    nativeTheme: { shouldUseDarkColors: false, on: vi.fn() },
    contextBridge: { exposeInMainWorld: vi.fn() },
    ipcRenderer: { invoke: vi.fn(), on: vi.fn(), send: vi.fn(), removeListener: vi.fn() },
    webUtils: { getPathForFile: () => '' },
    ipcMain: {
      handle: vi.fn((channel: string, handler: IpcHandler) => void handlers.set(channel, handler)),
      on: vi.fn(),
      removeHandler: vi.fn(),
    },
  }
})

vi.mock('../src/main/xlsx-sidecar-client', () => ({
  WorkbookPasswordError: class extends Error {},
  XlsxSidecarClient: class {
    start() {}
    onProcessExit() {}
  },
}))

const target = join(tmpdir(), 'hidden-export.pdf')
vi.mock('../src/main/pdf-export', () => ({
  exportPdf: vi.fn(async () => ({ canceled: false, path: target })),
  printWorkbook: vi.fn(),
}))

import { configureSheetsRuntime, createSheetsView } from '../src/main/sheets-main'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'

const opened = vi.fn(() => true)
configureSheetsRuntime({
  preloadPath: '',
  rendererUrl: undefined,
  openGeneratedPath: opened,
} as never)

const request = {
  fileName: 'Book.pdf',
  html: '<html></html>',
  landscape: false,
  pageSize: 'A4',
  margins: { top: 0, bottom: 0, left: 0, right: 0 },
  scale: 1,
}

describe('opening an exported PDF', () => {
  it('opens it for a window the user watches and not for a hidden export window', async () => {
    createSheetsView()
    const event = { sender: { id: views.lastId } }
    const exportHandler = handlers.get(IPC_CHANNELS.exportPdf)!

    await exportHandler(event, request)
    expect(opened).toHaveBeenCalledExactlyOnceWith(target)

    opened.mockClear()
    setHiddenExport(views.lastId, true)
    await exportHandler(event, request)
    setHiddenExport(views.lastId, false)
    expect(opened).not.toHaveBeenCalled()
  })
})
