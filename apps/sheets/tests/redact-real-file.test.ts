// @vitest-environment jsdom
/**
 * Marks that could not be read, and marks that are not on their cells any more,
 * over a real file: a workbook written to disk, the grid's own commands, the
 * real save down to the package writer, and the saved file read again. Only the
 * answer of a read that fails is made up.
 */
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ICommandService,
  IUniverInstanceService,
  LocaleType,
  LogLevel,
  Univer,
} from '@univerjs/core'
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
    dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn(), showMessageBox: vi.fn() },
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
  parseRedactionNameMirror,
  parseRedactionPart,
  REDACTION_PART_PATH,
  serializeRedactionPart,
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
import { t } from '../src/renderer/i18n/locale'
import { mergeSourcesIntoCurrent } from '../src/renderer/merge-workbooks'
import { installMoveGate } from '../src/renderer/redact-move-gate'
import { RedactionLook } from '../src/renderer/redact-look'
import { installRedactionPlaces } from '../src/renderer/redact-places'
import { showSelection } from '../src/renderer/redact-show'
import { RedactionMarks } from '../src/renderer/redaction-marks'
import { handleSave, type SaveContext } from '../src/renderer/save-actions'
import {
  captureUndoCarry,
  consumePendingUndoCarry,
  stashUndoCarry,
} from '../src/renderer/undo-carry'
import type { UniverRuntime } from '../src/renderer/univer-state'
import type { WorkbookFile, WorkbookRedactionsResult } from '../src/shared/desktop-api'
import { IPC_CHANNELS } from '../src/shared/ipc-channels'
import { buildStructureFixture } from './fixture-builder'

place.app = join(fileURLToPath(import.meta.url), '../..')
const MARK = { startRow: 0, endRow: 1, startColumn: 0, endColumn: 0, label: 'phone' }
const HIDDEN: SheetRedactionState[] = [{ sheetName: 'Data', marks: [MARK] }]

const grids: Univer[] = []
const unitOf = (file: WorkbookFile) => `file-${file.sha256}`
beforeEach(async () => void (place.dir = await mkdtemp(join(tmpdir(), 'sheets-redact-file-'))))
afterEach(async () => {
  grids.splice(0).forEach((univer) => univer.dispose())
  await rm(place.dir, { recursive: true, force: true })
})
afterAll(() => stopSheetsSidecar())

interface Marked {
  /** the cells the names, and the record if there is one, point at */
  readonly states?: SheetRedactionState[]
  /** the cells that have the fill of a hidden one */
  readonly filled?: readonly string[]
  readonly record?: boolean
}

/** A file whose marks are in the defined names only, as another program leaves it. */
async function fileWithMarks({
  states = HIDDEN,
  filled = ['A1', 'A2'],
  record = false,
}: Marked = {}): Promise<string> {
  const zip = await JSZip.loadAsync(await buildStructureFixture())
  const edit = async (part: string, change: (xml: string) => string) =>
    void zip.file(part, change(await zip.file(part)!.async('string')))
  await edit('xl/workbook.xml', (xml) => applyRedactionNameMirror(xml, states, ['Data', 'Other']))
  await edit('xl/styles.xml', (xml) =>
    xml
      .replace(
        '</fills>',
        '<fill><patternFill patternType="solid"><fgColor rgb="FFE8E1F5"/></patternFill></fill></fills>',
      )
      .replace('</cellXfs>', '<xf fillId="1" applyFill="1"/></cellXfs>'),
  )
  await edit('xl/worksheets/sheet1.xml', (xml) =>
    filled.reduce((text, cell) => text.replace(`<c r="${cell}"`, `<c r="${cell}" s="1"`), xml),
  )
  if (record) zip.file(REDACTION_PART_PATH, serializeRedactionPart(states))
  const path = join(place.dir, 'Book.xlsx')
  await writeFile(path, await zip.generateAsync({ type: 'uint8array' }))
  return path
}

/** Opens the file as a tab does. `reads` false: its marks cannot be read until it is true. */
async function openApp(path: string, { reads = true, gate = true } = {}) {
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
      id: unitOf(file),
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
        if (id === 'sheet.mutation.remove-rows')
          recordStructuralOp(editJournal, change.subUnitId, {
            kind: 'remove-rows',
            index: change.range.startRow,
            count: change.range.endRow - change.range.startRow + 1,
          })
        marks.rebuild()
      })
    univer.__getInjector().get(IUniverInstanceService).focusUnit(unitOf(file))
    // the save asks the injector for the running calculation, and there is none here
    univerRef.current = { univerAPI } as never
    installRedactionPlaces({ univer, univerAPI } as never, marks, () => {})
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
      const carry = captureUndoCarry(runtime(), file.sha256)
      show(file, true)
      await marks.ready()
      stashUndoCarry(carry)
      consumePendingUndoCarry(runtime(), unitOf(file))
      return true
    },
    redactionStates: () => marks.forSave(),
    marksBlockSave: () => (marks.blocksSave ? 'blocked' : null),
    redactionsPending: () => marks.pending(),
  } as unknown as SaveContext
  const save = (mode: 'save' | 'save-as' | 'recovery' = 'save') =>
    marks.whileSaving(async () => {
      await marks.ready()
      return handleSave(ctx, mode, true)
    })
  const runtime = () => ({ ...univerRef.current, univer: grids.at(-1)! }) as UniverRuntime
  const look = new RedactionLook(runtime, () => open.current as never)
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
      univerRef.current.univerAPI.executeCommand(id, {
        unitId: unitOf(open.current.file),
        ...params,
      }),
    idOf,
    /** "Show to Mind again" on rows of column A. */
    show: ({ startRow, endRow }: { startRow: number; endRow: number }) => {
      const sheetId = idOf('Data')
      const cells = { startRow, endRow, startColumn: 0, endColumn: 0 }
      const request = { ...cells, sheetId, isSingleCell: startRow === endRow }
      return showSelection(runtime(), marks, request, look.shown(sheetId, cells))
    },
    /** What the model is told to be hidden at a cell of column A. */
    label: (row: number) => look.over(marks.indexRef.current).labelAt(idOf('Data'), row, 0),
    /** Whether the model gets nothing at all of this workbook. */
    closed: () => marks.indexRef.current.closed === true,
    unsaved: () => journalSize(open.current.editJournal),
    /** Hides rows of column A by hand. */
    hide: ({ startRow, endRow }: { startRow: number; endRow: number }) => {
      const cells = { startRow, endRow, startColumn: 0, endColumn: 0 }
      marks.add(idOf('Data'), cells, { label: 'phone' })
    },
    tabs: () => univerRef.current.univerAPI.getActiveWorkbook()!.getSheets().length,
    /** Merges files of one empty sheet each; `statuses` is what is known of their hidden cells. */
    merge: (statuses: readonly WorkbookRedactionsResult['status'][]) => {
      const source = (i: number) => ({
        ...{ sessionId: String(i), name: `source-${i}.xlsx`, styles: [] },
        sheets: [{ id: 's', name: `Merged ${i}`, rowCount: 1, columnCount: 1 }],
      })
      Object.assign(window.desktopApi, {
        readWorkbookRedactions: async ({ sessionId }: { sessionId: string }) =>
          ({ status: statuses[Number(sessionId)], states: [], error: '' }) as never,
        readWorkbookRange: async () => ({
          indexingComplete: true,
          cells: [],
          merges: [],
          rows: [],
        }),
        closeWorkbook: async () => undefined,
      })
      return mergeSourcesIntoCurrent(
        {
          runtime: runtime(),
          lazyWorkbookRef: { current: null },
          setMessage: () => {},
        },
        statuses.map((_, i) => source(i)) as never,
      )
    },
  }
}

type App = Awaited<ReturnType<typeof openApp>>

/** The file read again, as if it was opened for the first time. */
async function readAgain(path: string) {
  const app = await openApp(path, { reads: true, gate: true })
  const xml = await (
    await JSZip.loadAsync(await readFile(path))
  )
    .file('xl/worksheets/sheet1.xml')!
    .async('string')
  const names = (app.marks.forSave() as SheetRedactionState[]).map(({ sheetName, marks }) => ({
    sheetName,
    marks,
  }))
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

describe('a file that points at other cells than the hidden ones', () => {
  const A4A5 = { startRow: 3, endRow: 4 }
  const SLID: SheetRedactionState[] = [{ sheetName: 'Data', marks: [{ ...MARK, ...A4A5 }] }]
  const ROW = { startColumn: 0, endColumn: 8 }

  /** What the file says now: the sign, its record, and where its names point. */
  async function inFile(path: string) {
    const zip = await JSZip.loadAsync(await readFile(path))
    const workbook = await zip.file('xl/workbook.xml')!.async('string')
    const record = await zip.file(REDACTION_PART_PATH)?.async('string')
    return {
      sign: workbook.includes('<definedName name="_gxRedactionPlacesUnknown" hidden="1">'),
      record: record === undefined ? null : parseRedactionPart(record),
      names: parseRedactionNameMirror(workbook, ['Data', 'Other']),
    }
  }
  const DOUBTFUL = { sign: true, record: null, names: SLID }

  it.each([
    ['names', { states: SLID }],
    ['record', { states: SLID, record: true }],
    ['names, nothing filled', { filled: [] }],
  ])('%s: the model gets nothing, and a save trusts nothing', async (_what, file: Marked) => {
    const path = await fileWithMarks(file)
    const a = await openApp(path)
    expect(a.closed()).toBe(true)
    expect(a.marks.pending()).toBe(false)
    a.sheet('Data').getRange('B8').setValue(4711)
    expect(await a.save()).toMatchObject({ ok: true })
    expect(a.closed()).toBe(true)
    expect(await inFile(path)).toEqual({ ...DOUBTFUL, names: file.states ?? HIDDEN })
    expect((await openApp(path)).closed()).toBe(true)
  })

  it('a file whose cells all have the fill is trusted, and gets its record back', async () => {
    const path = await fileWithMarks()
    const a = await openApp(path)
    expect(a.closed()).toBe(false)
    a.sheet('Data').getRange('B8').setValue(4711)
    expect(await a.save()).toMatchObject({ ok: true })
    expect(await inFile(path)).toMatchObject({ sign: false, record: HIDDEN, names: HIDDEN })
  })

  it('rows still move, and the row the name points at may be deleted: still closed', async () => {
    const path = await fileWithMarks({ states: SLID })
    const a = await openApp(path)
    const range = { ...A4A5, ...ROW }
    await a.run('sheet.command.remove-row-by-range', { subUnitId: a.idOf('Data'), range })
    expect(a.sheet('Data').getMaxRows()).toBe(18)
    expect(await a.save()).toMatchObject({ ok: true })
    expect(await inFile(path)).toEqual(DOUBTFUL)
    expect((await openApp(path)).closed()).toBe(true)
  })

  it('the name comes to lie on filled cells: still closed', async () => {
    const path = await fileWithMarks({ states: SLID })
    const a = await openApp(path)
    a.sheet('Data').getRange('A4:A5').setBackgroundColor('#E8E1F5')
    expect(await a.save()).toMatchObject({ ok: true })
    const xml = await (
      await JSZip.loadAsync(await readFile(path))
    )
      .file('xl/worksheets/sheet1.xml')!
      .async('string')
    expect(xml).toMatch(/<c r="A4" s="\d"/)
    expect((await openApp(path)).closed()).toBe(true)
  })

  it('shown again cell by cell the file opens; undo closes it, redo opens it, a save keeps it', async () => {
    const path = await fileWithMarks({ states: SLID })
    const a = await openApp(path)
    a.show({ startRow: 3, endRow: 3 })
    expect(a.closed()).toBe(true)
    expect(await a.save()).toMatchObject({ ok: true })
    const A5 = [{ sheetName: 'Data', marks: [{ ...MARK, startRow: 4, endRow: 4 }] }]
    expect(await inFile(path)).toEqual({ ...DOUBTFUL, names: A5 })

    a.show({ startRow: 4, endRow: 4 })
    expect(a.closed()).toBe(false)
    await a.run('univer.command.undo', {})
    expect(a.closed()).toBe(true)
    await a.run('univer.command.redo', {})
    expect([a.closed(), a.marks.pending()]).toEqual([false, true])
    expect(await a.save()).toMatchObject({ ok: true })
    expect(await inFile(path)).toEqual({ sign: false, record: null, names: [] })
    expect((await openApp(path)).closed()).toBe(false)
  })

  it.each([
    ['its colour moved on', () => {}],
    ['it has a mark by hand', (a: App) => a.hide({ startRow: 4, endRow: 5 })],
  ])('a right cell among the places the file points at stays hidden: %s', async (_what, hide) => {
    const a = await openApp(await fileWithMarks({ states: SLID }))
    // another program put a row in above: the names stayed, the hidden cells are A5:A6
    a.sheet('Data').getRange('A5:A6').setBackgroundColor('#E8E1F5')
    hide(a)
    const label = a.marks.labels()[0] ?? 'private'
    expect(a.show(A4A5)).toBe('places')
    expect(a.closed()).toBe(false)
    expect([3, 4, 5].map(a.label)).toEqual([null, label, label])
    await a.run('univer.command.undo', {})
    expect(a.closed()).toBe(true)
    await a.run('univer.command.redo', {})
    expect([a.closed(), a.label(4)]).toEqual([false, label])

    expect(a.show({ startRow: 4, endRow: 4 })).toBe('shown')
    expect([4, 5].map(a.label)).toEqual([null, label])
  })

  it('shown, saved, undone and redone in the reopened file: the right cells stay hidden', async () => {
    const path = await fileWithMarks({ states: SLID, filled: [] })
    const a = await openApp(path)
    a.sheet('Data').getRange('A5:A6').setBackgroundColor('#E8E1F5')
    a.hide({ startRow: 4, endRow: 5 })
    const RIGHT = [{ sheetName: 'Data', marks: [{ ...MARK, startRow: 4, endRow: 5 }] }]
    /** What is in the file, with the cells that have the fill of a hidden one. */
    const saved = async () => {
      expect(await a.save()).toMatchObject({ ok: true })
      const zip = await JSZip.loadAsync(await readFile(path))
      const [sheet, styles] = await Promise.all(
        ['worksheets/sheet1', 'styles'].map((part) => zip.file(`xl/${part}.xml`)!.async('string')),
      )
      const fills = [...styles!.matchAll(/<fill\/>|<fill>.*?<\/fill>/gs)].map(([fill]) => fill)
      const formats = [...styles!.split('<cellXfs')[1]!.matchAll(/<xf\b[^>]*>/g)].map(
        ([format]) => /fillId="(\d+)"/.exec(format)?.[1],
      )
      const filled = ['A4', 'A5', 'A6'].filter((cell) => {
        const style = new RegExp(`<c r="${cell}" s="(\\d+)"`).exec(sheet!)?.[1]
        return style && fills[Number(formats[Number(style)])]?.includes('E8E1F5')
      })
      return { ...(await inFile(path)), filled }
    }
    const hidden = () => [a.closed(), ...[3, 4, 5].map(a.label)]
    const SAVED = { sign: false, record: RIGHT, names: RIGHT, filled: ['A5', 'A6'] }

    expect(a.show(A4A5)).toBe('places')
    expect(await saved()).toMatchObject(SAVED)
    expect(hidden()).toEqual([false, null, 'phone', 'phone'])
    await a.run('univer.command.undo', {})
    expect(a.closed()).toBe(true)
    await a.run('univer.command.redo', {})
    expect(hidden()).toEqual([false, null, 'phone', 'phone'])
    a.sheet('Data').getRange('B8').setValue(4711)
    expect(await saved()).toMatchObject(SAVED)
    expect((await readAgain(path)).marks).toMatchObject(RIGHT)
  })

  it('cells hidden anew are in the record once the file is open again', async () => {
    const path = await fileWithMarks({ states: SLID, filled: [] })
    const a = await openApp(path)
    const area = { startRow: 0, endRow: 1, startColumn: 0, endColumn: 0 }
    a.marks.add(a.idOf('Data'), area, { label: 'phone' })
    a.sheet('Data').getRange('A1:A2').setBackgroundColor('#E8E1F5')
    a.show(A4A5)
    expect(a.marks.indexRef.current.labelAt(a.idOf('Data'), 0, 0)).toBe('phone')
    expect(await a.save()).toMatchObject({ ok: true })
    expect(await inFile(path)).toMatchObject({ sign: false, record: HIDDEN })
  })

  it('the sign alone: any cell shown again opens the file', async () => {
    const path = await fileWithMarks({ states: [], filled: [] })
    const a = await openApp(path)
    a.marks.setPlaces([])
    expect(await a.save()).toMatchObject({ ok: true })
    expect(await inFile(path)).toEqual({ sign: true, record: null, names: [] })
    a.show({ startRow: 8, endRow: 8 })
    expect(a.closed()).toBe(false)
    expect([await a.save('recovery'), (await a.save()).ok]).toEqual([{ ok: true }, true])
    expect((await openApp(path)).closed()).toBe(false)
  })

  it('sheets of a file that is not sure bring the doubt along', async () => {
    const path = await fileWithMarks({ states: [], filled: [] })
    const a = await openApp(path)
    await a.merge(['absent'])
    expect(a.closed()).toBe(false)
    await a.merge(['absent', 'places-unknown'])
    expect(a.tabs()).toBe(5)
    expect(a.closed()).toBe(true)
    expect(a.marks.forSave()).toEqual({ placesUnknown: [] })
  })

  it.each(['places-unknown', 'unreadable'] as const)(
    'a merge with a file that is %s is refused when it would cost this workbook its labels',
    async (status) => {
      const path = await fileWithMarks({ record: true })
      const a = await openApp(path)
      await expect(a.merge(['absent', status])).rejects.toThrow(
        t('redactMergeLosesLabels', { file: 'source-1.xlsx' }),
      )
      expect([a.tabs(), a.closed()]).toEqual([2, false])
      a.sheet('Data').getRange('B8').setValue(4711)
      expect(await a.save()).toMatchObject({ ok: true })
      expect(await inFile(path)).toEqual({ sign: false, record: HIDDEN, names: HIDDEN })
      await a.merge(['absent', 'ok'])
      expect([a.tabs(), a.closed()]).toEqual([4, false])
    },
  )

  it('and when the marks of this workbook cannot be read', async () => {
    const a = await openApp(await fileWithMarks(), { reads: false })
    await expect(a.merge(['places-unknown'])).rejects.toThrow(t('redactMoveUnread'))
    expect(a.tabs()).toBe(2)
  })

  it('Save As and the recovery copy carry the sign', async () => {
    const path = await fileWithMarks({ states: SLID })
    const a = await openApp(path)
    a.sheet('Data').getRange('B8').setValue(4711)
    expect(await a.save('recovery')).toEqual({ ok: true })
    const copies = join(place.dir, 'userData', 'sheets-autosave')
    const [copy] = (await readdir(copies)).filter((name) => name.endsWith('.xlsx'))
    expect(await inFile(join(copies, copy!))).toEqual(DOUBTFUL)

    const target = join(place.dir, 'Copy.xlsx')
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({ canceled: false, filePath: target })
    expect(await a.save('save-as')).toMatchObject({ ok: true })
    expect(await inFile(target)).toEqual(DOUBTFUL)
  })
})

describe('the note of what the record was written with', () => {
  const SHEET = 'xl/worksheets/sheet1.xml'

  /** The note, and what the zip directory says of the same parts. */
  async function noteIn(path: string) {
    const zip = await JSZip.loadAsync(await readFile(path))
    const { parts } = JSON.parse(await zip.file(REDACTION_PART_PATH)!.async('string')) as {
      parts?: Record<string, string>
    }
    const listed = ['xl/workbook.xml', SHEET, 'xl/worksheets/sheet2.xml'].map((part) => {
      const { crc32 } = (zip.file(part) as never as { _data: { crc32: number } })._data
      return [part, (crc32 >>> 0).toString(16).padStart(8, '0')]
    })
    return { parts, zip: Object.fromEntries(listed) as Record<string, string> }
  }
  const fits = async (path: string) => {
    const { parts, zip } = await noteIn(path)
    expect(parts).toEqual(zip)
    return (await openApp(path)).closed() === false
  }
  /** A saved file where a person gave A1 another colour: the colours alone would close it. */
  async function recoloured() {
    const path = await fileWithMarks()
    const a = await openApp(path)
    a.sheet('Data').getRange('A1').setBackgroundColor('#FF0000')
    expect(await a.save()).toMatchObject({ ok: true })
    return { path, a }
  }

  it('fits after a save, a second save, Save As and in the recovery copy', async () => {
    const { path, a } = await recoloured()
    const first = join(place.dir, 'First.xlsx')
    await copyFile(path, first)
    a.sheet('Data').getRange('B8').setValue(4711)
    expect(await a.save('recovery')).toEqual({ ok: true })
    const copies = join(place.dir, 'userData', 'sheets-autosave')
    const [name] = (await readdir(copies)).filter((file) => file.endsWith('.xlsx'))
    const recovery = join(place.dir, 'Recovery.xlsx')
    await copyFile(join(copies, name!), recovery)
    expect(await a.save()).toMatchObject({ ok: true })

    const target = join(place.dir, 'Copy.xlsx')
    vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({ canceled: false, filePath: target })
    a.sheet('Data').getRange('B8').setValue(4712)
    expect(await a.save('save-as')).toMatchObject({ ok: true })
    for (const file of [first, recovery, path, target]) expect(await fits(file)).toBe(true)
    expect((await readAgain(target)).marks).toEqual(HIDDEN)
  })

  it('fits after rows were moved, with the places they moved to', async () => {
    const { path, a } = await recoloured()
    const range = { startRow: 0, endRow: 0, startColumn: 0, endColumn: 8 }
    await a.run('sheet.command.insert-row-by-range', {
      subUnitId: a.idOf('Data'),
      range,
      direction: 0,
    })
    expect(a.sheet('Data').getMaxRows()).toBe(21)
    expect(await a.save()).toMatchObject({ ok: true })
    expect(await fits(path)).toBe(true)
    expect((await readAgain(path)).marks).toEqual([
      { sheetName: 'Data', marks: [{ ...MARK, startRow: 1, endRow: 2 }] },
    ])
  })

  it('no longer fits when another program changed a sheet, and our next save does not mend that', async () => {
    const { path } = await recoloured()
    const zip = await JSZip.loadAsync(await readFile(path))
    zip.file(
      SHEET,
      (await zip.file(SHEET)!.async('string')).replace('</sheetData>', '</sheetData> '),
    )
    await writeFile(path, await zip.generateAsync({ type: 'uint8array' }))
    const b = await openApp(path)
    expect(b.closed()).toBe(true)
    b.sheet('Data').getRange('B8').setValue(4711)
    expect(await b.save()).toMatchObject({ ok: true })
    expect((await JSZip.loadAsync(await readFile(path))).file(REDACTION_PART_PATH)).toBeNull()
    expect((await openApp(path)).closed()).toBe(true)
  })
})
