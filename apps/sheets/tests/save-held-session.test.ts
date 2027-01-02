/**
 * The session a Save was asked for stays open beside the written file until the
 * renderer has settled which of the two goes on. Driven through the registered
 * handlers; only the engine is faked.
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
    /** runs while the written file is being opened */
    duringOpen: undefined as undefined | (() => unknown),
    /** runs while a file is being written */
    duringWrite: undefined as undefined | (() => unknown),
    /** runs while the engine lets go of a session */
    duringClose: undefined as undefined | (() => unknown),
    snapshots: [] as string[],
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
        engine.snapshots.push(path)
        const during = engine.duringOpen
        engine.duringOpen = undefined
        await during?.()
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
        const during = engine.duringClose
        engine.duringClose = undefined
        await during?.()
      }
    },
  }
})

vi.mock('@genoffice/xlsx-gateway/gateway/xlsx-package-io', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  saveWorkbookViaSidecar: vi.fn(async (input: { sourcePath: string; targetPath: string }) => {
    const during = engine.duringWrite
    engine.duringWrite = undefined
    await during?.()
    if (engine.failWrite) throw new Error('disk full')
    engine.writes.push(input.targetPath)
    engine.bases.push(input.sourcePath)
    const bytes = `PK\u0003\u0004 workbook ${engine.writes.length}`.padEnd(5000)
    writeFileSync(input.targetPath, bytes)
    return {
      touchedEntries: [],
      removedEntries: [],
      addedEntries: [],
      sha256: createHash('sha256').update(bytes).digest('hex'),
    }
  }),
}))

import {
  createSheetsView,
  markSheetsUnsavedNew,
  setSheetsUserSaveHook,
  setSheetsWorkbookOpenedHook,
  setUniworkDocumentPolicy,
} from '../src/main/sheets-main'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'
import { workbookSaveRequestSchema, workbookSaveResultSchema } from '../src/shared/desktop-api'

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
  setSheetsWorkbookOpenedHook(null)
  setUniworkDocumentPolicy(null)
  engine.failNextOpen = false
  engine.snapshots.length = 0
  engine.duringOpen = engine.duringWrite = engine.duringClose = undefined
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

type Saved = { file: Opened; sessionKept?: true; notReopened?: string }

async function open(name = 'Budget.xlsx', contents = 'PK\u0003\u0004') {
  const view = workbookView(name, contents)
  const told: string[] = []
  /** whether the file UniWork was told of is behind the workbook */
  const behind: boolean[] = []
  setSheetsUserSaveHook((path, isBehind) => {
    told.push(path)
    behind.push(isBehind === true)
  })
  setUniworkDocumentPolicy({ isBound: (path) => path === view.file, isReadOnly: () => false })
  const opened = await view.call(IPC_CHANNELS.selectWorkbook)
  const save = async (sessionId: string, more: object = {}): Promise<Saved> => {
    const answer = await view.call(IPC_CHANNELS.saveWorkbook, {
      ...saveRequest(sessionId),
      origin: 'user',
      keepSession: 'beside',
      ...more,
    })
    // what the window would refuse is no answer
    workbookSaveResultSchema.parse(answer)
    return answer as unknown as Saved
  }
  const close = (sessionId: string) => view.call(IPC_CHANNELS.closeWorkbook, sessionId)
  /** the window opens another workbook: this one is shown from then on */
  const openOther = async (): Promise<Opened> => {
    const other = join(dir, 'Other.xlsx')
    writeFileSync(other, 'PK\u0003\u0004 other')
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [other] })
    return view.call(IPC_CHANNELS.selectWorkbook)
  }
  return { ...view, opened, save, close, openOther, told, behind }
}

describe('a save that keeps the session beside the written file', () => {
  it('writes again from the same base, and UniWork hears once, at the end', async () => {
    const { opened, save, close, told, behind, file } = await open()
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
    expect(behind, 'the written file goes on').toEqual([false])
    expect(existsSync(engine.bases[0]!)).toBe(false)

    // the next Save is a version of its own
    const third = await save(second.file.sessionId)
    await close(second.file.sessionId)
    expect(told).toHaveLength(2)
    await close(third.file.sessionId)
    expect(told).toHaveLength(2)
  })

  it('goes on with the kept session when the renderer does', async () => {
    const { opened, save, close, behind } = await open()
    const first = await save(opened.sessionId)
    await close(first.file.sessionId)
    expect(behind, 'the workbook has more than the file').toEqual([true])
    await expect(save(opened.sessionId)).resolves.toMatchObject({ sessionKept: true })
    expect(engine.bases[1]).toBe(engine.bases[0])
  })

  it('tells once when the second write fails', async () => {
    const { opened, save, close, told, behind } = await open()
    const first = await save(opened.sessionId)
    engine.failWrite = true
    await expect(save(opened.sessionId)).rejects.toThrow('disk full')
    expect(told).toEqual([])
    await close(first.file.sessionId)
    expect(behind).toEqual([true])
    await close(opened.sessionId)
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
    const { opened, save, destroy, behind } = await open()
    await save(opened.sessionId)
    destroy()
    expect(behind).toEqual([true])
  })

  it.each([
    ['is written', false],
    ['fails', true],
  ])('tells once when the tab goes during the following write, and it %s', async (_name, fails) => {
    const { opened, save, destroy, told } = await open()
    await save(opened.sessionId)
    engine.duringWrite = () => {
      engine.failWrite = fails
      destroy()
      expect(told, 'the write that runs ends the Save').toEqual([])
    }
    const last = save(opened.sessionId)
    if (fails) await expect(last).rejects.toThrow('disk full')
    else await last
    expect(told).toHaveLength(1)
  })

  it('closes the written file when the tab goes while it is being opened', async () => {
    const { opened, save, destroy, told } = await open()
    engine.duringOpen = destroy
    const saved = await save(opened.sessionId)
    expect(engine.closed).toEqual([opened.sessionId, saved.file.sessionId])
    expect(engine.snapshots.filter((path) => existsSync(path))).toEqual([])
    expect(told).toHaveLength(1)
  })

  const changedOnDisk = '工作簿在打开后被磁盘上的改动覆盖'
  it('still refuses a file another program changed', async () => {
    const { opened, save, file } = await open()
    await save(opened.sessionId)
    writeFileSync(file, 'changed elsewhere')
    await expect(save(opened.sessionId)).rejects.toThrow(changedOnDisk)
    expect(readFileSync(file, 'utf8')).toBe('changed elsewhere')
  })

  it.each([
    ['and that one opens', false],
    ['and the open fails', true],
  ])("does not take another program's file for its own, %s", async (_name, fails) => {
    const { opened, save, file } = await open()
    const foreign = 'PK\u0003\u0004 from another program'
    // after the write, before the written file is read again
    const refuse = (path: string): boolean => {
      if (path === file && engine.writes.length === 1) writeFileSync(file, foreign)
      return false
    }
    setUniworkDocumentPolicy({
      isBound: () => false,
      isReadOnly: () => false,
      refuseOpen: refuse,
    })
    engine.failNextOpen = fails
    const first = save(opened.sessionId)
    if (fails) await expect(first).resolves.toMatchObject({ notReopened: 'engine gone' })
    else await expect(first).rejects.toThrow(changedOnDisk)
    await expect(save(opened.sessionId)).rejects.toThrow(changedOnDisk)
    expect(readFileSync(file, 'utf8')).toBe(foreign)
    expect(engine.writes).toHaveLength(1)
  })

  it('can save again when the written file could not be opened', async () => {
    const { opened, save, close, told, behind, file } = await open()
    engine.failNextOpen = true
    // what is on disk is said, and why the workbook did not go on with it
    await expect(save(opened.sessionId)).resolves.toMatchObject({
      sessionKept: true,
      notReopened: 'engine gone',
    })
    expect(readFileSync(file, 'utf8')).toContain('workbook 1')
    expect(told).toEqual([file])
    expect(behind, 'the workbook is not settled').toEqual([true])
    const again = await save(opened.sessionId)
    expect(again).toMatchObject({ sessionKept: true })
    expect(engine.bases[1]).toBe(engine.bases[0])
    await close(opened.sessionId)
    expect(behind).toEqual([true, false])
  })

  it('tells once when the following write lands and cannot be opened', async () => {
    const { opened, save, close, told, behind } = await open()
    const first = await save(opened.sessionId)
    engine.failNextOpen = true
    await expect(save(opened.sessionId)).resolves.toMatchObject({ notReopened: 'engine gone' })
    expect(told).toEqual([])
    await close(first.file.sessionId)
    expect(behind).toEqual([true])
  })

  it('tells once when the tab goes while the file of the first write is let go', async () => {
    const { opened, save, destroy, told, behind } = await open()
    const first = await save(opened.sessionId)
    engine.duringClose = () => {
      destroy()
      expect(told, 'the write that runs ends the Save').toEqual([])
    }
    const second = await save(opened.sessionId)
    expect(told).toHaveLength(1)
    expect(behind).toEqual([true])
    // every session is closed once, and nothing of them stays
    expect([...engine.closed].sort()).toEqual(
      [opened.sessionId, first.file.sessionId, second.file.sessionId].sort(),
    )
    expect(engine.snapshots.filter((path) => existsSync(path))).toEqual([])
  })

  it('leaves the title to a workbook opened while the file of the first write is let go', async () => {
    const view = await open()
    const titles: string[] = []
    setSheetsWorkbookOpenedHook((_contents, path) => void titles.push(path))
    await view.save(view.opened.sessionId)
    engine.duringClose = view.openOther
    await view.save(view.opened.sessionId)
    expect(titles).toEqual([view.file, join(dir, 'Other.xlsx')])
  })

  it('can write a .csv again when its copy could not be opened', async () => {
    const { opened, save, file } = await open('Ledger.csv', 'a,b')
    engine.failNextOpen = true
    await expect(save(opened.sessionId, { csvContent: 'x,b' })).resolves.toMatchObject({
      notReopened: 'engine gone',
    })
    await save(opened.sessionId, { csvContent: 'x,y' })
    expect(readFileSync(file, 'utf8')).toContain('x,y')
  })

  it('leaves the title to another workbook that was opened, and tells of its own file', async () => {
    const view = await open()
    const titles: string[] = []
    setSheetsWorkbookOpenedHook((_contents, path) => void titles.push(path))
    const first = await view.save(view.opened.sessionId, { keepSession: 'more' })
    expect(titles).toEqual([view.file])
    const shown = await view.openOther()
    const other = join(dir, 'Other.xlsx')
    await view.close(view.opened.sessionId)
    const second = await view.save(first.file.sessionId)
    await view.close(second.file.sessionId)
    expect(titles).toEqual([view.file, other])
    expect(view.told).toEqual([view.file])
    // the one shown is saved as ever
    await view.save(shown.sessionId)
    expect(titles.at(-1)).toBe(other)
    expect(titles).toHaveLength(3)
  })

  it('comes back after a crash from the bytes its edits were made on', async () => {
    const { opened, save, close, call, file } = await open(
      'Budget.xlsx',
      'PK\u0003\u0004 as opened',
    )
    const first = await save(opened.sessionId)
    // something came during it: the workbook goes on, the file has its edits already
    await close(first.file.sessionId)
    expect(readFileSync(file, 'utf8')).toContain('workbook 1')
    const again = await call(IPC_CHANNELS.reopenWorkbook, file)
    expect(readFileSync(engine.snapshots.at(-1)!, 'utf8')).toBe('PK\u0003\u0004 as opened')
    // the file is known as its own, and one changed elsewhere is not
    await save(again.sessionId)
    expect(engine.bases[1]).toBe(engine.snapshots.at(-2))
    writeFileSync(file, 'changed elsewhere')
    const reopened = await call(IPC_CHANNELS.reopenWorkbook, file)
    await expect(save(reopened.sessionId)).rejects.toThrow(changedOnDisk)
  })

  it('does not come back over another workbook that was opened while it was read', async () => {
    const view = await open()
    let other: Opened | undefined
    engine.duringOpen = async () => {
      other = await view.openOther()
    }
    await expect(view.call(IPC_CHANNELS.reopenWorkbook, view.file)).resolves.toBeNull()
    // the other one is the one shown: a crash of it is answered with its own file
    await expect(
      view.call(IPC_CHANNELS.reopenWorkbook, join(dir, 'Other.xlsx')),
    ).resolves.toMatchObject({ path: join(dir, 'Other.xlsx') })
    expect(engine.closed).toContain(other!.sessionId)
    await view.close(view.opened.sessionId)
    expect(engine.snapshots.filter((path) => existsSync(path))).toHaveLength(1)
  })

  it('does not come back over another workbook while the dead session is let go', async () => {
    const view = await open()
    engine.duringClose = view.openOther
    await view.call(IPC_CHANNELS.reopenWorkbook, view.file)
    await expect(
      view.call(IPC_CHANNELS.reopenWorkbook, join(dir, 'Other.xlsx')),
    ).resolves.toMatchObject({ path: join(dir, 'Other.xlsx') })
  })

  describe('a save and a recovery of the same workbook', () => {
    /** long enough for the other one to end, if it does not wait for its turn */
    const unlessItWaits = (other: Promise<unknown>) =>
      Promise.race([other, new Promise((resolve) => setTimeout(resolve, 100))])
    const saveAs = (target: string) => {
      vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({ canceled: false, filePath: target })
      return { mode: 'save-as' }
    }

    it.each([
      ['while the workbook is opened again', 'duringOpen'],
      ['while it is written', 'duringWrite'],
    ] as const)('a Save As %s: both writes reach the new file', async (_name, when) => {
      const view = await open()
      const before = readFileSync(view.file, 'utf8')
      const target = join(dir, 'Copy.xlsx')
      const save = () => view.save(view.opened.sessionId, saveAs(target))
      const recover = () => view.call(IPC_CHANNELS.reopenWorkbook, view.file)
      const [first, second] = when === 'duringOpen' ? [recover, save] : [save, recover]
      let other!: Promise<unknown>
      engine[when] = () => unlessItWaits((other = second()))
      const answers = [await first(), await other] as unknown as [Opened & Saved, Opened & Saved]
      const again = answers.find((answer) => answer.sessionId !== undefined)!
      // what came meanwhile is written once more, under the id the window has by then
      await view.save(again.sessionId)
      expect(engine.writes).toEqual([target, target])
      expect(readFileSync(view.file, 'utf8')).toBe(before)
      expect(readFileSync(target, 'utf8')).toContain('workbook 2')
    })

    it.each([
      ['while the workbook is opened again', 'duringOpen'],
      ['while it is written', 'duringWrite'],
    ] as const)('a save in place %s: its own file is not refused', async (_name, when) => {
      const view = await open()
      const save = () => view.save(view.opened.sessionId)
      const recover = () => view.call(IPC_CHANNELS.reopenWorkbook, view.file)
      const [first, second] = when === 'duringOpen' ? [recover, save] : [save, recover]
      let other!: Promise<unknown>
      engine[when] = () => unlessItWaits((other = second()))
      const answers = [await first(), await other] as unknown as [Opened & Saved, Opened & Saved]
      const again = answers.find((answer) => answer.sessionId !== undefined)!
      await view.save(again.sessionId)
      expect(engine.writes).toEqual([view.file, view.file])
      // the outside change of another program is refused still
      writeFileSync(view.file, 'changed elsewhere')
      await expect(view.save(again.sessionId)).rejects.toThrow(changedOnDisk)
    })

    it('knows the workbook by its old name until the window has heard of the new one', async () => {
      const view = await open()
      await view.save(view.opened.sessionId, saveAs(join(dir, 'Copy.xlsx')))
      await expect(view.call(IPC_CHANNELS.reopenWorkbook, view.file)).resolves.toMatchObject({
        path: join(dir, 'Copy.xlsx'),
      })
    })

    it('takes the cells that were sent ahead before the recovery', async () => {
      const view = await open()
      const { sessionId } = view.opened
      const transferId = randomUUID()
      await view.call(IPC_CHANNELS.saveEditsBegin, { sessionId, transferId, total: 1 })
      await view.call(IPC_CHANNELS.reopenWorkbook, view.file)
      const editsJson = JSON.stringify(saveRequest(sessionId).edits)
      await view.call(IPC_CHANNELS.saveEditsChunk, { sessionId, transferId, seq: 0, editsJson })
      await view.save(sessionId, { edits: [], editsTransferId: transferId })
      expect(engine.writes).toEqual([view.file])
    })
  })

  it('a source picked for a link while a save gives the workbook another session is taken', async () => {
    const view = await open()
    setUniworkDocumentPolicy(null)
    const source = join(dir, 'Source.xlsx')
    const pick = (meanwhile: () => Promise<unknown>) => {
      vi.mocked(dialog.showOpenDialog).mockImplementationOnce(async () => {
        await meanwhile()
        return { canceled: false, filePaths: [source] }
      })
      return view.call(IPC_CHANNELS.selectExternalLinkSource)
    }
    const saveAndGoOn = async () => {
      await view.save(view.opened.sessionId)
      await view.close(view.opened.sessionId)
    }
    await expect(pick(saveAndGoOn)).resolves.toBe(source)
    await expect(pick(view.openOther), 'not for another workbook').resolves.toBeNull()
  })

  it('goes on with the same Save when the engine died between its writes', async () => {
    const { opened, save, close, call, told, behind, file } = await open()
    await save(opened.sessionId)
    const again = await call(IPC_CHANNELS.reopenWorkbook, file)
    await save(again.sessionId)
    expect(told).toEqual([])
    await close(again.sessionId)
    expect(behind).toEqual([false])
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
    // as the shell makes it: the file alone in a directory of its own
    const backing = join(userData.dir, 'genoffice-imports', randomUUID())
    mkdirSync(backing, { recursive: true })
    const first = join(backing, 'Untitled.xlsx')
    writeFileSync(first, 'PK\u0003\u0004')
    vi.mocked(dialog.showOpenDialog).mockReset()
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [first] })
    markSheetsUnsavedNew(first, join(dir, 'Book1.xlsx'), backing)
    const opened = await view.call(IPC_CHANNELS.selectWorkbook)
    const save = (more: object = {}) =>
      view.call(IPC_CHANNELS.saveWorkbook, {
        ...saveRequest(opened.sessionId),
        keepSession: 'beside',
        ...more,
      }) as unknown as Promise<Saved>
    const quiet = await save({ quiet: true })
    await view.call(IPC_CHANNELS.closeWorkbook, quiet.file.sessionId)
    expect(engine.writes).toEqual([first])
    expect(existsSync(first), 'the workbook that stays open saves into it').toBe(true)
    const target = join(dir, 'Report.xlsx')
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({ canceled: false, filePath: target })
    await save()
    expect(existsSync(first)).toBe(true)
    const last = await save()
    expect(engine.writes.slice(1)).toEqual([target, target])
    expect(vi.mocked(dialog.showSaveDialog)).toHaveBeenCalledTimes(1)
    // the written file goes on, and the temporary one has no workbook any more
    await view.call(IPC_CHANNELS.closeWorkbook, opened.sessionId)
    expect(existsSync(backing)).toBe(false)
    expect(existsSync(last.file.path)).toBe(true)
  })

  it('tells a flush that its file is behind when the written copy cannot be opened', async () => {
    const view = workbookView('Untitled.xlsx', 'PK\u0003\u0004')
    const backing = join(userData.dir, 'genoffice-imports', randomUUID())
    mkdirSync(backing, { recursive: true })
    const first = join(backing, 'Untitled.xlsx')
    writeFileSync(first, 'PK\u0003\u0004')
    vi.mocked(dialog.showOpenDialog).mockReset()
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [first] })
    markSheetsUnsavedNew(first, join(dir, 'Book2.xlsx'), backing)
    const opened = await view.call(IPC_CHANNELS.selectWorkbook)
    const told: unknown[][] = []
    setSheetsUserSaveHook((...args) => void told.push(args))
    const flush = (more: object) =>
      view.call(IPC_CHANNELS.saveWorkbook, {
        ...saveRequest(opened.sessionId),
        keepSession: 'beside',
        ...more,
      })
    engine.failNextOpen = true
    await expect(flush({ inPlace: true, origin: 'user' })).resolves.toMatchObject({
      notReopened: 'engine gone',
    })
    expect(told).toEqual([[first, true]])
    // an AutoSave of it waits for nobody
    engine.failNextOpen = true
    await flush({ quiet: true })
    expect(told).toHaveLength(1)
  })

  it('has no session again that was closed while its password was changed', async () => {
    const view = workbookView('Budget.xls', 'legacy')
    await view.call(IPC_CHANNELS.selectWorkbook)
    const opened = await view.call(IPC_CHANNELS.openEncryptedWorkbook, {
      path: view.file,
      password: 'sesame',
    })
    const target = join(dir, 'Budget.xlsx')
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({ canceled: false, filePath: target })
    const saved = (await view.call(
      IPC_CHANNELS.saveWorkbook,
      saveRequest(opened.sessionId),
    )) as unknown as Saved
    const { sessionId } = saved.file
    const change = view.call(IPC_CHANNELS.updateWorkbookPassword, {
      sessionId,
      newPassword: 'simsalabim',
    })
    engine.duringClose = () => change
    await view.call(IPC_CHANNELS.closeWorkbook, sessionId)
    await change
    await expect(view.call(IPC_CHANNELS.saveWorkbook, saveRequest(sessionId))).rejects.toThrow(
      'Unknown workbook session.',
    )
  }, 30_000)
})
