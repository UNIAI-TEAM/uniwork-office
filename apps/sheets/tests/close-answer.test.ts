/**
 * The close prompt asks during a quit too, and its answer names whether the changes stay
 * unsaved: the shell must not read such a yes as "Save".
 */
import { tmpdir } from 'node:os'
import { dialog } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, views, userData } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  views: { nextId: 1, lastId: 0 },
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
  sheetsEditVersion,
} from '../src/main/sheets-main'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'

afterEach(() => {
  resetSheetsShuttingDown()
  vi.mocked(dialog.showMessageBox).mockReset()
})

const answer = (response: number) => ({ response, checkboxChecked: false })
const asked = () =>
  vi.mocked(dialog.showMessageBox).mock.calls.map((call) => call.at(-1) as { defaultId: number })

/** a workbook view holding unsaved edits */
function editedWorkbook() {
  const view = createSheetsView({ includeAiHandlers: false })
  handlers.get(IPC_CHANNELS.pendingEditsChanged)!({ sender: view.webContents }, 2)
  return view.webContents as never
}

describe('closing a workbook with unsaved edits', () => {
  it('asks during a quit, and Cancel keeps the workbook', async () => {
    const contents = editedWorkbook()
    markSheetsShuttingDown()
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce(answer(2))
    const discarded = vi.fn()
    expect(await requestSheetsClose(contents, null, discarded)).toBe(false)
    expect(asked()).toHaveLength(1)
    // nobody may be there to answer a shutdown: it must not fall back to Save
    expect(asked()[0]!.defaultId).toBe(2)
    expect(discarded).not.toHaveBeenCalled()
  })

  it("says the edits stay unsaved on Don't Save during a quit", async () => {
    const contents = editedWorkbook()
    markSheetsShuttingDown()
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce(answer(1))
    const discarded = vi.fn()
    expect(await requestSheetsClose(contents, null, discarded)).toBe(true)
    expect(discarded).toHaveBeenCalled()
  })

  it('saves on Save during a quit, and waits for the outcome', async () => {
    const contents = editedWorkbook() as unknown as { send: ReturnType<typeof vi.fn> }
    markSheetsShuttingDown()
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce(answer(0))
    const discarded = vi.fn()
    const closing = requestSheetsClose(contents as never, null, discarded)
    await vi.waitFor(() =>
      expect(contents.send).toHaveBeenCalledWith(IPC_CHANNELS.closeSaveRequest),
    )
    handlers.get(IPC_CHANNELS.closeSaveResult)!({ sender: contents }, true)
    expect(await closing).toBe(true)
    expect(discarded).not.toHaveBeenCalled()
  })

  it('asks again when a quit came while Save was the default button', async () => {
    const contents = editedWorkbook() as unknown as { send: ReturnType<typeof vi.fn> }
    vi.mocked(dialog.showMessageBox)
      .mockImplementationOnce(async () => {
        markSheetsShuttingDown()
        return answer(0)
      })
      .mockResolvedValueOnce(answer(2))
    expect(await requestSheetsClose(contents as never, null)).toBe(false)
    expect(asked().map((options) => options.defaultId)).toEqual([0, 2])
    expect(contents.send).not.toHaveBeenCalledWith(IPC_CHANNELS.closeSaveRequest)
  })

  it('asks again too when that quit was called off before the answer', async () => {
    const contents = editedWorkbook() as unknown as { send: ReturnType<typeof vi.fn> }
    vi.mocked(dialog.showMessageBox)
      .mockImplementationOnce(async () => {
        markSheetsShuttingDown()
        resetSheetsShuttingDown()
        return answer(0)
      })
      .mockResolvedValueOnce(answer(2))
    expect(await requestSheetsClose(contents as never, null)).toBe(false)
    expect(contents.send).not.toHaveBeenCalledWith(IPC_CHANNELS.closeSaveRequest)
  })

  it('asks once when a tab and its window close together, and both follow the answer', async () => {
    for (const [response, yes] of [
      [1, true],
      [2, false],
    ] as const) {
      vi.mocked(dialog.showMessageBox).mockClear()
      const contents = editedWorkbook()
      vi.mocked(dialog.showMessageBox).mockResolvedValueOnce(answer(response))
      const discarded = [vi.fn(), vi.fn()]
      const both = discarded.map((drop) => requestSheetsClose(contents, null, drop))
      expect(await Promise.all(both)).toEqual([yes, yes])
      expect(asked()).toHaveLength(1)
      for (const drop of discarded) expect(drop).toHaveBeenCalledTimes(yes ? 1 : 0)
    }
  })

  it('tells edits made after an answer from those it was about', () => {
    const contents = editedWorkbook() as unknown as { id: number }
    const before = sheetsEditVersion(contents.id)
    const report = (count: number, revision: number) =>
      handlers.get(IPC_CHANNELS.pendingEditsChanged)!({ sender: contents }, count, revision)
    report(2, 1)
    const first = sheetsEditVersion(contents.id)
    expect(first).not.toBe(before)
    // the same report once more is no edit
    report(2, 1)
    expect(sheetsEditVersion(contents.id)).toBe(first)
    // typed over a cell that was changed already: the count stays
    report(2, 2)
    expect(sheetsEditVersion(contents.id)).not.toBe(first)
  })

  it('does not take an answer that is no button for Save', async () => {
    const contents = editedWorkbook() as unknown as { send: ReturnType<typeof vi.fn> }
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce(answer(-1000))
    expect(await requestSheetsClose(contents as never, null)).toBe(false)
    expect(contents.send).not.toHaveBeenCalledWith(IPC_CHANNELS.closeSaveRequest)
  })

  it('has nothing to say about a clean workbook', async () => {
    const view = createSheetsView({ includeAiHandlers: false })
    markSheetsShuttingDown()
    const discarded = vi.fn()
    expect(await requestSheetsClose(view.webContents as never, null, discarded)).toBe(true)
    expect(discarded).not.toHaveBeenCalled()
  })
})
