/**
 * A sheets Save As answered with a legacy name (.xls) is refused like docs and slides: nothing is
 * written, no `<name>.xls.xlsx` appears beside the original, and the thrown message is the one the
 * renderer shows as the save-error toast. Driven through the registered `workbook:save` handler;
 * only the sidecar and its package writer are faked.
 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { dialog } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, views, hooks, userData, saveDialog } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  views: { nextId: 1, lastId: 0 },
  hooks: {
    writes: [] as string[],
    duringWrite: undefined as (() => void) | undefined,
    lockedReads: 0,
  },
  userData: { dir: '' },
  saveDialog: { answer: '' },
}))

// a sync client or scanner that holds the file for the next `lockedReads` reads
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return {
    ...fs,
    createReadStream: (path: string) => {
      if (hooks.lockedReads <= 0) return fs.createReadStream(path)
      hooks.lockedReads -= 1
      return new Readable({
        read() {
          this.destroy(
            Object.assign(new Error(`EBUSY: resource busy or locked, open '${path}'`), {
              code: 'EBUSY',
            }),
          )
        },
      })
    },
  }
})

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
    dialog: {
      showOpenDialog: vi.fn(),
      showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: saveDialog.answer })),
    },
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

// the package writer records where the workbook bytes would land
vi.mock('@genoffice/xlsx-gateway/gateway/xlsx-package-io', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  saveWorkbookViaSidecar: vi.fn(async (input: { targetPath: string }) => {
    hooks.writes.push(input.targetPath)
    hooks.duringWrite?.()
    mkdirSync(dirname(input.targetPath), { recursive: true })
    writeFileSync(input.targetPath, 'workbook plaintext')
    return { sha256: createHash('sha256').update('workbook plaintext').digest('hex') }
  }),
}))

import { setUiLang } from '@genoffice/i18n'
import {
  authorizeMcpSheetWrite,
  createSheetsView,
  markSheetsUnsavedNew,
} from '../src/main/sheets-main'
import { setUniworkDocumentPolicy, setUniworkUserSaveHook } from '../src/main/uniwork-policy'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'
import { workbookSaveRequestSchema } from '../src/shared/desktop-api'

const SESSION = '00000000-0000-4000-8000-000000000001'
let dir = ''

afterEach(() => {
  hooks.writes.length = 0
  hooks.duringWrite = undefined
  hooks.lockedReads = 0
  if (dir) rmSync(dir, { recursive: true, force: true })
})

function saveAsRequest() {
  return workbookSaveRequestSchema.parse({
    sessionId: SESSION,
    mode: 'save-as',
    edits: [],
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

async function openedWorkbook(name = 'Budget.xlsx', contents = 'PK\u0003\u0004') {
  dir = mkdtempSync(join(tmpdir(), 'sheets-legacy-save-as-'))
  userData.dir = join(dir, 'userData')
  const file = join(dir, name)
  writeFileSync(file, contents)
  const view = createSheetsView({ includeAiHandlers: false })
  const event = { sender: view.webContents }
  vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  await handlers.get(IPC_CHANNELS.selectWorkbook)!(event)
  return event
}

describe('in-place save admission', () => {
  const inPlace = () => ({
    ...saveAsRequest(),
    mode: 'save',
    edits: [{ sheetId: 'sheet-1', row: 0, column: 0, value: '', writeValue: true }],
  })
  it('keeps the CSV session and its source unchanged when the serialized text is missing', async () => {
    const event = await openedWorkbook('Ledger.csv', 'a,b\n1,2')
    const save = (extra: { csvContent?: string }) =>
      handlers.get(IPC_CHANNELS.saveWorkbook)!(event, { ...inPlace(), ...extra })

    await expect(save({})).rejects.toThrow(/CSV/)
    expect(hooks.writes).toEqual([])
    expect(readFileSync(join(dir, 'Ledger.csv'), 'utf8')).toBe('a,b\n1,2')

    // Empty is a valid serialization: clearing the last row still persists.
    await expect(save({ csvContent: '' })).resolves.toMatchObject({ canceled: false })
    expect(readFileSync(join(dir, 'Ledger.csv'))).toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
  })

  it('distinguishes an unreadable original from a deleted original before writing', async () => {
    const event = await openedWorkbook()
    const file = join(dir, 'Budget.xlsx')
    const save = () => handlers.get(IPC_CHANNELS.saveWorkbook)!(event, inPlace())
    rmSync(file)
    mkdirSync(file)
    await expect(save()).rejects.toThrow()
    expect(hooks.writes).toEqual([])

    rmSync(file, { recursive: true })
    await expect(save()).resolves.toMatchObject({ canceled: false })
    expect(readFileSync(file, 'utf8')).toBe('workbook plaintext')
  })
})

describe('saving while another program holds the file', () => {
  const save = (event: unknown) =>
    handlers.get(IPC_CHANNELS.saveWorkbook)!(event, {
      ...saveAsRequest(),
      mode: 'save',
      edits: [{ sheetId: 'sheet-1', row: 0, column: 0, value: '', writeValue: true }],
    })

  it('waits out a short lock and saves', async () => {
    const event = await openedWorkbook()
    hooks.lockedReads = 2
    await expect(save(event)).resolves.toMatchObject({ canceled: false })
    expect(hooks.writes).toEqual([join(dir, 'Budget.xlsx')])
  })

  it('writes nothing and gives the reason the renderer translates when the lock stays', async () => {
    const event = await openedWorkbook()
    hooks.lockedReads = Infinity
    await expect(save(event)).rejects.toThrow('The save target is locked by another program')
    expect(hooks.writes).toEqual([])
  })
})

describe('sign-out flush of a UniWork workbook', () => {
  const reported = vi.fn()
  const captureSaved = vi.fn()
  let armed = false
  afterEach(() => {
    setUniworkDocumentPolicy(null)
    setUniworkUserSaveHook(null)
    reported.mockReset()
    captureSaved.mockReset()
  })
  // as the shell arms it: one shot, consumed by the save it was armed for
  const install = () => {
    setUniworkUserSaveHook(reported)
    setUniworkDocumentPolicy({
      isBound: () => true,
      isReadOnly: () => false,
      consumeCapture: () => {
        const was = armed
        armed = false
        return was
      },
      captureSaved,
    })
  }
  const save = (event: unknown, extra: object = {}) =>
    handlers.get(IPC_CHANNELS.saveWorkbook)!(event, {
      ...saveAsRequest(),
      mode: 'save',
      origin: 'user',
      forceWrite: true,
      ...extra,
    })

  it('writes the file without reporting a user save; the next Save reports', async () => {
    const event = await openedWorkbook()
    install()
    armed = true
    await expect(save(event)).resolves.toMatchObject({ canceled: false })
    expect(hooks.writes).toEqual([join(dir, 'Budget.xlsx')])
    expect(reported).not.toHaveBeenCalled()
    expect(captureSaved).toHaveBeenCalledExactlyOnceWith(join(dir, 'Budget.xlsx'), false)

    await save(event)
    expect(reported).toHaveBeenCalledExactlyOnceWith(join(dir, 'Budget.xlsx'))
  })

  it('does the same for a converted copy that is written in place', async () => {
    const path = join(tmpdir(), `sheets-converted-${process.pid}.xlsx`)
    markSheetsUnsavedNew(path, 'Report.xlsx', tmpdir())
    writeFileSync(path, 'PK\u0003\u0004')
    try {
      const event = await openedWorkbook('Budget.xlsx')
      vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [path] })
      await handlers.get(IPC_CHANNELS.selectWorkbook)!(event)
      install()
      armed = true
      await expect(save(event, { inPlace: true })).resolves.toMatchObject({ canceled: false })
      expect(hooks.writes).toEqual([path])
      expect(reported).not.toHaveBeenCalled()
      expect(captureSaved).toHaveBeenCalledExactlyOnceWith(path, false)

      await save(event, { inPlace: true })
      expect(reported).toHaveBeenCalledExactlyOnceWith(path)
    } finally {
      rmSync(path, { force: true })
    }
  })
})

describe('sheets Save As answered with a legacy name', () => {
  it('keeps a newly created file when it appears while a non-overwrite Save As is packing', async () => {
    const event = await openedWorkbook()
    const targetPath = join(dir, 'New.xlsx')
    authorizeMcpSheetWrite(event.sender.id, targetPath)
    hooks.duringWrite = () => writeFileSync(targetPath, 'another workbook', { flag: 'wx' })
    const save = () =>
      handlers.get(IPC_CHANNELS.saveWorkbook)!(event, { ...saveAsRequest(), targetPath })
    await expect(save()).rejects.toThrow(/already exists/i)
    expect(readFileSync(targetPath, 'utf8')).toBe('another workbook')

    hooks.duringWrite = undefined
    rmSync(targetPath)
    await expect(save()).resolves.toMatchObject({ canceled: false })
    expect(readFileSync(targetPath, 'utf8')).toBe('workbook plaintext')
  })
  it('refuses an oversized binary workbook before asking the sidecar to convert it', async () => {
    const event = await openedWorkbook()
    setUiLang('en')
    const path = join(dir, 'Too large.xls')
    writeFileSync(path, '')
    truncateSync(path, 200 * 1024 * 1024 + 1)
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [path] })
    await expect(handlers.get(IPC_CHANNELS.selectWorkbook)!(event)).rejects.toThrow(/200MB limit/)
  })

  it('refuses a .xls answer: nothing is written, nothing is retargeted to <name>.xls.xlsx', async () => {
    const event = await openedWorkbook()
    setUiLang('en')
    saveDialog.answer = join(dir, 'Original.xls')
    writeFileSync(`${saveDialog.answer}.xlsx`, 'someone else')

    await expect(handlers.get(IPC_CHANNELS.saveWorkbook)!(event, saveAsRequest())).rejects.toThrow(
      /Save it as a \.xlsx file/,
    )

    expect(hooks.writes).toEqual([])
    expect(existsSync(saveDialog.answer)).toBe(false)
  })

  it('still writes an .xlsx answer, and appends the extension to a bare name', async () => {
    const event = await openedWorkbook()
    saveDialog.answer = join(dir, 'Copy.xlsx')
    await handlers.get(IPC_CHANNELS.saveWorkbook)!(event, saveAsRequest())
    saveDialog.answer = join(dir, 'Bare')
    await handlers.get(IPC_CHANNELS.saveWorkbook)!(event, saveAsRequest())

    expect(hooks.writes).toEqual([join(dir, 'Copy.xlsx'), join(dir, 'Bare.xlsx')])
  })
})
