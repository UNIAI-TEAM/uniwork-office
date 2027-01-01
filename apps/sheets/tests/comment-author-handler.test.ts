/**
 * G8-02 (UNI-1397), BE-7: the registered `user:display-name` handler answers
 * for the workbook session the renderer names — opened through the real open
 * IPC, with only the sidecar process faked — and the preload forwards that
 * session id. A bound workbook answers the signed-in display name, a local one
 * "User", and an unknown/stale session "User"; never the OS account name.
 */
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { userInfo, tmpdir } from 'node:os'
import { join } from 'node:path'
import { dialog } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

function open(event: unknown, path: string) {
  vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [path] })
  return handlers.get(IPC_CHANNELS.selectWorkbook)!(event)
}

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, views, invoked } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  views: { nextId: 1, lastId: 0 },
  invoked: [] as unknown[][],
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
    dialog: { showOpenDialog: vi.fn() },
    Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
    net: {},
    screen: {},
    session: {},
    shell: {},
    systemPreferences: {},
    webContents: { getAllWebContents: () => [], fromId: () => null },
    nativeTheme: { shouldUseDarkColors: false, on: vi.fn() },
    contextBridge: { exposeInMainWorld: vi.fn() },
    ipcRenderer: {
      invoke: vi.fn(async (...args: unknown[]) => void invoked.push(args)),
      on: vi.fn(),
      send: vi.fn(),
      removeListener: vi.fn(),
    },
    webUtils: { getPathForFile: () => '' },
    ipcMain: {
      handle: vi.fn((channel: string, handler: IpcHandler) => void handlers.set(channel, handler)),
      on: vi.fn((channel: string, handler: IpcHandler) => void handlers.set(channel, handler)),
      removeHandler: vi.fn(),
    },
  }
})

// the sidecar process: open answers a one-sheet workbook with a fresh session
vi.mock('../src/main/xlsx-sidecar-client', () => ({
  WorkbookPasswordError: class extends Error {},
  XlsxSidecarClient: class {
    private next = 0
    start() {}
    onProcessExit() {}
    async open(path: string) {
      this.next += 1
      return {
        sessionId: `00000000-0000-4000-8000-00000000000${this.next}`,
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
    async archiveManifest() {
      return { entries: [] }
    }
  },
}))

import { createSheetsView } from '../src/main/sheets-main'
import * as queryReader from '@genoffice/xlsx-gateway/gateway/xlsx-connections'
import * as queryFetch from '../src/main/remote-table'
import { setUniworkDocumentPolicy } from '../src/main/uniwork-policy'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'

const NAME = 'Nguyễn An'
const OS_ACCOUNT = userInfo().username

function workbook(dir: string, name: string): string {
  const path = join(dir, name)
  writeFileSync(path, 'PK\u0003\u0004')
  return path
}

afterEach(() => setUniworkDocumentPolicy(null))

it.each(['read-only', 'close', 'replace'])(
  'discards an in-flight query after %s',
  async (change) => {
    const dir = mkdtempSync(join(tmpdir(), 'sheets-query-session-'))
    const path = workbook(dir, 'Rates.xlsx')
    let readOnly = false
    setUniworkDocumentPolicy({ isBound: (p) => p === path, isReadOnly: () => readOnly })
    const view = createSheetsView({ includeAiHandlers: false })
    const event = { sender: view.webContents }
    const { sessionId } = (await open(event, path)) as { sessionId: string }
    const listing = vi
      .spyOn(queryReader, 'queriesFromManifest')
      .mockResolvedValue([
        { name: 'Rates', kind: 'web', refreshId: '1', source: 'https://example.com/rates.csv' },
      ])
    const fetcher = vi.spyOn(queryFetch, 'fetchRemoteTable').mockImplementation(async () => {
      if (change === 'read-only') readOnly = true
      else if (change === 'close') await handlers.get(IPC_CHANNELS.closeWorkbook)!(event, sessionId)
      else await open(event, workbook(dir, 'Other.xlsx'))
      return { headers: ['Rate'], rows: [['7']] }
    })
    try {
      const result = handlers.get(IPC_CHANNELS.refreshWorkbookConnection)!(event, {
        sessionId,
        connectionId: '1',
      })
      await expect(result).rejects.toThrow(/no longer displayed|not available/)
      expect(fetcher).toHaveBeenCalledOnce()
    } finally {
      fetcher.mockRestore()
      listing.mockRestore()
    }
  },
)

describe('user:display-name (registered handler, BE-7)', () => {
  it('answers for the session the renderer names; a stale or unknown session is "User"', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sheets-comment-author-'))
    const bound = workbook(dir, 'Budget.xlsx')
    const local = join(dir, 'Budget copy.xlsx')
    copyFileSync(bound, local)
    let signedIn: string | null = NAME
    setUniworkDocumentPolicy({
      isBound: (p) => p === bound,
      isReadOnly: () => false,
      commentAuthor: (p) => (p === bound && signedIn ? signedIn : 'User'),
    })

    const view = createSheetsView({ includeAiHandlers: false })
    const event = { sender: view.webContents }
    const author = handlers.get(IPC_CHANNELS.userDisplayName)!

    const boundFile = (await open(event, bound)) as { sessionId: string }
    const localFile = (await open(event, local)) as { sessionId: string }
    expect(author(event, boundFile.sessionId)).toBe(NAME)
    expect(author(event, localFile.sessionId)).toBe('User')
    expect(author(event, 'not-a-session')).toBe('User')
    expect(author(event, undefined)).toBe('User')

    signedIn = null // the session expires while the bound workbook stays open
    expect(author(event, boundFile.sessionId)).toBe('User')
    for (const id of [boundFile.sessionId, localFile.sessionId]) {
      expect(author(event, id)).not.toBe(OS_ACCOUNT)
    }
  })

  it('the preload forwards the renderer session id to the handler', async () => {
    let api: { getUserDisplayName(sessionId?: string): Promise<string> } | undefined
    const { contextBridge } = await import('electron')
    vi.mocked(contextBridge.exposeInMainWorld).mockImplementation((name, value) => {
      if (name === 'desktopApi') api = value as typeof api
    })
    await import('../src/preload/index')
    await api!.getUserDisplayName('session-7')
    expect(invoked.at(-1)).toEqual([IPC_CHANNELS.userDisplayName, 'session-7'])
  })
})

describe('EL-1(b) fix6: sheets:uniwork-state and sheets:uniwork-read-only-save', () => {
  it('answers { bound, readOnly } for the sender workbook path and forwards read-only save only for a path the sender owns', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sheets-uniwork-state-'))
    const bound = workbook(dir, 'Budget.xlsx')
    const other = workbook(dir, 'Other.xlsx')
    let readOnly = true
    const readOnlySaves: string[] = []
    const policy = {
      isBound: (p: string) => p === bound,
      isReadOnly: (p: string) => p === bound && readOnly,
      readOnlySave: (p: string) => void readOnlySaves.push(p),
    }
    setUniworkDocumentPolicy(policy)

    const view = createSheetsView({ includeAiHandlers: false })
    const event = { sender: view.webContents }
    const unknownEvent = { sender: { id: 99999, isDestroyed: () => false } }
    const stateHandler = handlers.get('sheets:uniwork-state')
    const roSaveHandler = handlers.get('sheets:uniwork-read-only-save')
    expect(typeof stateHandler).toBe('function')
    expect(typeof roSaveHandler).toBe('function')
    if (!stateHandler || !roSaveHandler) return

    // Before opening a workbook -> unbound, editable
    expect(stateHandler(event)).toEqual({ bound: false, readOnly: false })
    expect(stateHandler(unknownEvent)).toEqual({ bound: false, readOnly: false })

    await open(event, bound)
    expect(stateHandler(event)).toEqual({ bound: true, readOnly: true })

    readOnly = false
    expect(stateHandler(event)).toEqual({ bound: true, readOnly: false })

    // Read-only save with sender's path or pathless -> forwards; foreign path or unknown sender -> ignored
    roSaveHandler(event, bound)
    roSaveHandler(event)
    roSaveHandler(event, other)
    roSaveHandler(unknownEvent, bound)
    expect(readOnlySaves).toEqual([bound, bound])
  })
})

describe('EL-1(b) fix10 (EL1B-BE-R3-1): the state / read-only-save handlers follow the displayed workbook', () => {
  it('a later merge-source session never answers for, or takes the read-only save of, the displayed workbook', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sheets-uniwork-displayed-'))
    const displayed = workbook(dir, 'Budget.xlsx')
    const source = workbook(dir, 'Source.xlsx')
    let displayedReadOnly = false
    const readOnlySaves: string[] = []
    setUniworkDocumentPolicy({
      isBound: (p) => p === displayed,
      isReadOnly: (p) => p === displayed && displayedReadOnly,
      readOnlySave: (p) => void readOnlySaves.push(p),
    })

    const view = createSheetsView({ includeAiHandlers: false })
    const event = { sender: view.webContents }
    const merge = handlers.get(IPC_CHANNELS.selectWorkbooksForMerge)!
    const state = handlers.get(IPC_CHANNELS.uniworkState)!
    const roSave = handlers.get(IPC_CHANNELS.uniworkReadOnlySave)!

    const shown = (await open(event, displayed)) as { sessionId: string }
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [source] })
    await merge(event)
    expect(state(event)).toEqual({ bound: true, readOnly: false })

    displayedReadOnly = true // the displayed workbook loses its edit lock
    expect(state(event)).toEqual({ bound: true, readOnly: true })
    roSave(event)
    expect(readOnlySaves).toEqual([displayed])

    const closeSession = handlers.get(IPC_CHANNELS.closeWorkbook)!
    await closeSession(event, shown.sessionId)
    expect(state(event)).toEqual({ bound: false, readOnly: false })
  })
})
