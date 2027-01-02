// @vitest-environment jsdom
/**
 * Marks that could not be read, over a real file: a workbook written to disk,
 * the grid's own commands, the real save down to the package writer, and the
 * saved file read again. Only the answer of the first read is made up.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ICommandService, LocaleType, LogLevel, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/lib/facade'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { dialog } from 'electron'
import JSZip from 'jszip'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown
const { handlers, place } = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  place: { dir: '', app: '', nextId: 1 },
}))

vi.mock('electron', () => {
  const on = vi.fn()
  const handle = (channel: string, handler: IpcHandler) => void handlers.set(channel, handler)
  return {
    app: {
      on,
      whenReady: () => new Promise(() => {}),
      getPath: () => join(place.dir, 'userData'),
      getAppPath: () => place.app,
      getSystemLocale: () => 'en-US',
      isPackaged: false,
    },
    BrowserWindow: class {
      static fromWebContents = () => null
      static getAllWindows = () => []
    },
    WebContentsView: class {
      webContents = {
        ...{ id: place.nextId++, once: on, on, send: on, isDestroyed: () => false },
        ...{ setWindowOpenHandler: on, loadURL: async () => {}, loadFile: async () => {} },
      }
    },
    desktopCapturer: {},
    dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
    Menu: { buildFromTemplate: on, setApplicationMenu: on },
    net: {},
    screen: {},
    session: {},
    shell: {},
    systemPreferences: {},
    webContents: { getAllWebContents: () => [], fromId: () => null },
    nativeTheme: { shouldUseDarkColors: false, on },
    ipcMain: { handle, on: handle, removeHandler: on },
  }
})

import {
  applyRedactionNameMirror,
  REDACTION_PART_PATH,
  type SheetRedactionState,
} from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'
import { createSheetsView, stopSheetsSidecar } from '../src/main/sheets-main'
import {
  createEditJournal,
  journalSize,
  recordSetRangeValues,
  recordSheetOrderChange,
  recordStructuralOp,
  type EditJournal,
} from '../src/renderer/edit-journal'
import { installMoveGate } from '../src/renderer/redact-move-gate'
import { RedactionMarks } from '../src/renderer/redaction-marks'
import { handleSave, type SaveContext } from '../src/renderer/save-actions'
import type { UniverRuntime } from '../src/renderer/univer-state'
import type { WorkbookFile, WorkbookRedactionsResult } from '../src/shared/desktop-api'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'
import { buildStructureFixture } from './fixture-builder'

place.app = join(fileURLToPath(import.meta.url), '../..')
const MARK = { startRow: 0, endRow: 1, startColumn: 0, endColumn: 0, label: 'phone' }
const HIDDEN: SheetRedactionState[] = [{ sheetName: 'Data', marks: [MARK] }]

const grids: Univer[] = []
beforeEach(async () => void (place.dir = await mkdtemp(join(tmpdir(), 'sheets-redact-file-'))))
afterEach(async () => {
  grids.splice(0).forEach((univer) => univer.dispose())
  await rm(place.dir, { recursive: true, force: true })
})
afterAll(() => stopSheetsSidecar())

/** A file whose marks are in the defined names only, as another program leaves it. */
async function fileWithMarks(): Promise<string> {
  const zip = await JSZip.loadAsync(await buildStructureFixture())
  const workbook = await zip.file('xl/workbook.xml')!.async('string')
  zip.file('xl/workbook.xml', applyRedactionNameMirror(workbook, HIDDEN, ['Data', 'Other']))
  const path = join(place.dir, 'Book.xlsx')
  await writeFile(path, await zip.generateAsync({ type: 'uint8array' }))
  expect(zip.file(REDACTION_PART_PATH)).toBe(null)
  return path
}

/** Opens the file as a tab does. `reads` false: its marks cannot be read until it is true. */
async function openApp(path: string, { reads, gate }: { reads: boolean; gate: boolean }) {
  const event = { sender: createSheetsView({ includeAiHandlers: false }).webContents }
  const call = (channel: string, input?: unknown) => handlers.get(channel)!(event, input)
  Object.assign(window, {
    desktopApi: {
      saveWorkbookEdits: (request: unknown) => call(IPC_CHANNELS.saveWorkbook, request),
      writeWorkbookRecovery: (request: unknown) =>
        call(IPC_CHANNELS.writeWorkbookRecovery, request),
    },
  })
  const now = { reads }
  const marks = new RedactionMarks(async (sessionId) =>
    now.reads
      ? ((await call(IPC_CHANNELS.readWorkbookRedactions, {
          sessionId,
        })) as WorkbookRedactionsResult)
      : { status: 'unreadable', error: 'busy' },
  )
  const open = { current: null as never as { file: WorkbookFile; editJournal: EditJournal } }
  const univerRef = { current: null as never as UniverRuntime }

  const show = (file: WorkbookFile, reopened = false): void => {
    const univer = new Univer({
      logLevel: LogLevel.SILENT,
      locale: LocaleType.EN_US,
      locales: { [LocaleType.EN_US]: {} },
    })
    grids.push(univer)
    univer.registerPlugin(UniverRenderEnginePlugin)
    univer.registerPlugin(UniverSheetsPlugin)
    const univerAPI = FUniver.newAPI(univer)
    const editJournal = createEditJournal()
    univerAPI.createWorkbook({
      id: 'book',
      sheetOrder: file.sheets.map(({ id }) => id),
      sheets: Object.fromEntries(
        file.sheets.map(({ id, name }) => [id, { id, name, rowCount: 20, columnCount: 9 }]),
      ),
    } as never)
    // what the app writes down of each change of the grid
    univer
      .__getInjector()
      .get(ICommandService)
      .onCommandExecuted(({ id, params }) => {
        const change = params as never as {
          subUnitId: string
          range: { startRow: number; endRow: number }
          cellValue: never
        }
        if (id === 'sheet.mutation.set-worksheet-order') recordSheetOrderChange(editJournal)
        if (id === 'sheet.mutation.set-range-values')
          recordSetRangeValues(editJournal, change.subUnitId, change.cellValue)
        if (id === 'sheet.mutation.insert-row')
          recordStructuralOp(editJournal, change.subUnitId, {
            kind: 'insert-rows',
            index: change.range.startRow,
            count: change.range.endRow - change.range.startRow + 1,
          })
        marks.rebuild()
      })
    // the save asks the injector for the running calculation, and there is none here
    univerRef.current = { univerAPI } as never
    if (gate) installMoveGate({ univer, univerAPI } as never, marks, told)
    open.current = {
      editJournal,
      recalc: { timer: null, generation: 0, formulaCells: new Map(), overlay: new Map() },
      flags: { preloadComplete: true },
      file,
      uninstalledDefinedNames: new Set(),
    } as never
    marks.open({ sessionId: file.sessionId, sheets: file.sheets }, editJournal, reopened)
  }
  const told = vi.fn()

  const select = async (): Promise<WorkbookFile> => {
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [path] })
    return (await call(IPC_CHANNELS.selectWorkbook)) as WorkbookFile
  }
  const ctx = {
    univerRef,
    lazyWorkbookRef: open,
    setMessage: () => {},
    stashViewRestore: () => {},
    openLazyWorkbook: async (file: WorkbookFile) => {
      show(file, true)
      await marks.ready()
      return true
    },
    redactionStates: () => marks.forSave(),
    marksBlockSave: () => (marks.blocksSave ? 'blocked' : null),
    redactionsPending: () => marks.pending(),
  } as unknown as SaveContext
  const save = (mode: 'save' | 'recovery' = 'save') =>
    marks.whileSaving(async () => {
      await marks.ready()
      return handleSave(ctx, mode, true)
    })
  show(await select())
  await marks.ready()
  const idOf = (name: string) => open.current.file.sheets.find((sheet) => sheet.name === name)!.id
  return {
    now,
    marks,
    told,
    save,
    sheet: (name: string) =>
      univerRef.current.univerAPI.getActiveWorkbook()!.getSheetBySheetId(idOf(name))!,
    run: (id: string, params: object) =>
      univerRef.current.univerAPI.executeCommand(id, { unitId: 'book', ...params }),
    idOf,
    unsaved: () => journalSize(open.current.editJournal),
  }
}

/** The file read again, as if it was opened for the first time. */
async function readAgain(path: string) {
  const app = await openApp(path, { reads: true, gate: true })
  const xml = await (
    await JSZip.loadAsync(await readFile(path))
  )
    .file('xl/worksheets/sheet1.xml')!
    .async('string')
  const names = [...app.marks.forSave()!].map(({ sheetName, marks }) => ({ sheetName, marks }))
  return {
    marks: names,
    value: (cell: string) =>
      new RegExp(`<c r="${cell}"[^>]*>.*?<v>([^<]*)</v>`).exec(xml)?.[1] ?? null,
  }
}

describe('marks that could not be read, over a real file', () => {
  it('two tabs swapped: nothing is written until they are read, then the marks stay on their sheet', async () => {
    const path = await fileWithMarks()
    const before = await readFile(path)
    const a = await openApp(path, { reads: false, gate: false })
    await a.run('sheet.command.set-worksheet-order', { subUnitId: a.idOf('Data'), order: 1 })
    expect(a.unsaved()).toBe(1)
    for (const mode of ['save', 'recovery'] as const)
      expect(await a.save(mode)).toEqual({ ok: false, error: 'blocked' })
    expect((await readFile(path)).equals(before)).toBe(true)

    a.now.reads = true
    expect(await a.save()).toMatchObject({ ok: true })
    const saved = await (
      await JSZip.loadAsync(await readFile(path))
    )
      .file('xl/workbook.xml')!
      .async('string')
    expect([...saved.matchAll(/<sheet name="(\w+)"/g)].map((m) => m[1])).toEqual(['Other', 'Data'])
    expect((await readAgain(path)).marks).toMatchObject(HIDDEN)
  })

  it('a row is refused, typing is saved, and the row is moved with its marks once they are read', async () => {
    const path = await fileWithMarks()
    const a = await openApp(path, { reads: false, gate: true })
    const insert = () =>
      a.run('sheet.command.insert-row-by-range', {
        subUnitId: a.idOf('Data'),
        direction: 0,
        range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 8 },
      })
    a.sheet('Data').getRange('B8').setValue(4711)
    await insert().catch(() => {})
    expect(a.told).toHaveBeenCalledTimes(1)
    expect([a.sheet('Data').getMaxRows(), a.unsaved()]).toEqual([20, 1])
    expect(await a.save('recovery')).toEqual({ ok: true })
    expect(await a.save()).toMatchObject({ ok: true })
    const typed = await readAgain(path)
    expect(typed.marks).toMatchObject(HIDDEN)
    expect(['A1', 'B8'].map(typed.value)).toEqual(['1', '4711'])

    const b = await openApp(path, { reads: true, gate: true })
    await b.run('sheet.command.insert-row-by-range', {
      subUnitId: b.idOf('Data'),
      direction: 0,
      range: { startRow: 0, endRow: 0, startColumn: 0, endColumn: 8 },
    })
    expect(await b.save()).toMatchObject({ ok: true })
    const moved = await readAgain(path)
    expect(moved.marks).toMatchObject([
      { sheetName: 'Data', marks: [{ ...MARK, startRow: 1, endRow: 2 }] },
    ])
    expect(['A2', 'A3', 'B9'].map(moved.value)).toEqual(['1', '2', '4711'])
  })
})
