/**
 * What comes while a save is running is never lost: the workbook that was saved
 * stays open beside the written file, and the file takes its place only when it
 * holds everything a save would write by then. Anything new is written once more,
 * from the same base with the whole journal; what is still new after that stays
 * in the open workbook, unsaved.
 */
import { isWriteRefused } from '@genoffice/ui'
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** what the grid holds of the things that are read from it at a save */
const grid = vi.hoisted(() => ({
  filters: [] as unknown[],
  formats: [] as unknown[],
  names: null as unknown,
}))
vi.mock('../src/renderer/univer-sync', async (original) => ({
  ...(await original<object>()),
  collectFilterStates: () => [...grid.filters],
  collectCfStates: () => [...grid.formats],
  collectDvStates: () => [],
  collectNoteStates: () => [],
  collectDefinedNamesState: () => grid.names,
}))
const toasts = vi.hoisted(() => [] as string[])
vi.mock('../src/renderer/csv-export', async (original) => ({
  ...(await original<object>()),
  serializeActiveSheetCsv: (sheet: { getSheetId(): string }) => `values of ${sheet.getSheetId()}`,
}))
vi.mock('../src/renderer/toast-bus', () => ({ showToast: (text: string) => toasts.push(text) }))

import { handleSave, linkOpsWritten, type SaveContext } from '../src/renderer/save-actions'
import {
  createEditJournal,
  journalSize,
  recordBulkConstantFill,
  recordChartEdit,
  recordPivotAdd,
  recordSetRangeValues,
  recordSheetInsert,
  recordSheetRename,
  recordStructuralOp,
  recordTableAdd,
  recordVisualAdd,
  type EditJournal,
} from '../src/renderer/edit-journal'
import { t } from '../src/renderer/i18n/locale'
import { RedactionMarks } from '../src/renderer/redaction-marks'
import type { LazyWorkbookState } from '../src/renderer/univer-state'
import {
  workbookSaveRequestSchema,
  workbookSaveResultSchema,
  type ExternalLinkOps,
  type WorkbookPivotAdd,
} from '../src/shared/desktop-api'

const SHEET = 'sheet-1'
const BOOK = 'saved-session'
/** the wire takes uuids; the tests read names */
const sessionIds: string[] = []
const idOf = (name: string): string => {
  if (!sessionIds.includes(name)) sessionIds.push(name)
  return `00000000-0000-4000-8000-${String(sessionIds.indexOf(name)).padStart(12, '0')}`
}
const nameOf = (id: string): string => sessionIds[Number(id.slice(-12))]!

const cell = (journal: EditJournal, row: number, value: string): void => {
  recordSetRangeValues(journal, SHEET, { [row]: { 0: { v: value } } })
}
/** more than one request holds: they are sent ahead of it */
const fillRows = (journal: EditJournal): void =>
  void recordSetRangeValues(
    journal,
    SHEET,
    Object.fromEntries(Array.from({ length: 30_000 }, (_, row) => [row, { 0: { v: row } }])),
  )
const table = (journal: EditJournal, sheetId = SHEET): void =>
  recordTableAdd(journal, {
    sheetId,
    name: 'Table1',
    area: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 },
    columnNames: ['A', 'B'],
    bandedRows: true,
  })
const ANCHOR = {
  fromRow: 0,
  fromColumn: 5,
  fromRowOffset: 0,
  fromColumnOffset: 0,
  toRow: 9,
  toColumn: 9,
  toRowOffset: 0,
  toColumnOffset: 0,
}
const MARK = { startRow: 1, endRow: 1, startColumn: 1, endColumn: 1, label: 'Hidden' }
const FILTER = {
  sheetId: SHEET,
  filter: null,
  hiddenRows: [],
  visibilityRange: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 },
}
/** output at D5:E8, source A1:B4 */
const PIVOT: WorkbookPivotAdd = {
  sheetId: SHEET,
  sourceSheetId: SHEET,
  sourceArea: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 },
  location: { startRow: 4, endRow: 7, startColumn: 3, endColumn: 4 },
  name: 'PivotTable1',
  fieldNames: ['Region', 'Sales'],
  rowFieldIndices: [0],
  rowItems: ['North', 'South'],
  values: [{ fieldIndex: 1, agg: 'sum' }],
}
const insertRow = (journal: EditJournal): void => {
  recordStructuralOp(journal, SHEET, { kind: 'insert-rows', index: 0, count: 1 })
}

type Request = Record<string, unknown> & { sessionId: string; mode: string; keepSession: unknown }

const shaOf = (text: string): string => createHash('sha256').update(text).digest('hex')

function bookState(sessionId: string, file: object = {}): LazyWorkbookState {
  return {
    editJournal: createEditJournal(),
    recalc: { formulaCells: new Map(), overlay: new Map() },
    formulaText: new Map(),
    sheetProtectedRanges: new Map(),
    flags: { preloadComplete: true },
    file: {
      sessionId: idOf(sessionId),
      path: '/books/a.xlsx',
      name: 'a.xlsx',
      sha256: shaOf('as-opened'),
      entryCount: 1,
      sheets: [
        {
          id: SHEET,
          name: 'Budget',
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
      readOnly: false,
      needsSaveAs: false,
      restoredFromRecovery: false,
      ...file,
    },
  } as unknown as LazyWorkbookState
}

/** The main process and the app around `handleSave`: the n-th write and the n-th wait can be given something to do. */
function setUp(file: object = {}) {
  const state = bookState(BOOK, file)
  const requests: Request[] = []
  const closed: string[] = []
  const pending: number[] = []
  /** the count main has: a close asks by it */
  const told: number[] = []
  const tell = (count: number): void => void (pending.push(count), told.push(count))
  const status: string[] = []
  const duringWrite: (undefined | (() => unknown))[] = []
  const beforeSwap: (undefined | (() => unknown))[] = []
  const answers: (object | undefined)[] = []
  let swaps = 0
  const lazyWorkbookRef: { current: LazyWorkbookState | null } = { current: state }
  const saveWorkbookEdits = vi.fn(async (request: Request) => {
    // what main would refuse is no save
    workbookSaveRequestSchema.parse(request)
    requests.push({
      ...(JSON.parse(JSON.stringify(request)) as Request),
      sessionId: nameOf(request.sessionId),
    })
    const nth = requests.length
    await duringWrite[nth - 1]?.()
    const written = { ...bookState(`written-${nth}`).file, sha256: shaOf(`written-${nth}`) }
    // what the window would refuse is no answer
    return workbookSaveResultSchema.parse(
      answers[nth - 1] ?? {
        canceled: false,
        sessionKept: true,
        ...(request.keepSession === true ? {} : { file: written }),
        touchedEntries: [],
      },
    )
  })
  ;(globalThis as unknown as { window: unknown }).window = {
    desktopApi: {
      saveWorkbookEdits,
      closeWorkbook: async (sessionId: string) => void closed.push(nameOf(sessionId)),
    },
  }
  const keepWorkbook = vi.fn()
  const ctx: SaveContext = {
    univerRef: { current: null },
    lazyWorkbookRef,
    setMessage: (text) => status.push(text),
    setPendingEdits: tell,
    showPending: (count) => void told.push(count),
    stashViewRestore: () => {},
    keepWorkbook,
    openLazyWorkbook: async (opened, opts) => {
      await beforeSwap[swaps++]?.()
      if (opts?.mayReplace && !(await opts.mayReplace())) return false
      lazyWorkbookRef.current = { ...bookState(nameOf(opened.sessionId)), file: opened }
      tell(0)
      return true
    },
  }
  return {
    ctx,
    state,
    journal: state.editJournal,
    requests,
    closed,
    pending,
    told,
    status,
    duringWrite,
    beforeSwap,
    answers,
    lazyWorkbookRef,
    keepWorkbook,
    open: () => nameOf(lazyWorkbookRef.current!.file.sessionId),
  }
}

beforeEach(() => {
  grid.filters = []
  grid.formats = []
  grid.names = null
  toasts.length = 0
})

describe('nothing came during the save', () => {
  it('goes on with the written file after one write', async () => {
    const app = setUp()
    table(app.journal)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((request) => request.keepSession)).toEqual(['beside'])
    expect(app.open()).toBe('written-1')
    expect(app.closed).toEqual([])
    expect(app.pending.at(-1)).toBe(0)
  })

  it('a cell written again as it was is nothing new', async () => {
    const app = setUp()
    table(app.journal)
    cell(app.journal, 1, 'x')
    app.duringWrite[0] = () => cell(app.journal, 1, 'x')
    await handleSave(app.ctx, 'save')
    expect(app.requests).toHaveLength(1)
  })
})

/** each thing that can come, and where the second write has it */
const late: [string, (app: ReturnType<typeof setUp>) => unknown, (request: Request) => unknown][] =
  [
    ['a cell', (app) => cell(app.journal, 5, 'late'), (r) => r.edits],
    ['a table', (app) => table(app.journal), (r) => r.tableAdditions],
    [
      'a chart',
      (app) =>
        recordVisualAdd(app.journal, {
          id: 'chart-1',
          sheetId: SHEET,
          kind: 'chart',
          anchor: ANCHOR,
          chart: {
            chartTypes: ['barChart'],
            title: 'Late',
            series: [{ name: 'S', categories: ['a'], values: [1] }],
          },
        } as never),
      (r) => r.visualAdditions,
    ],
    [
      'a change to a chart',
      (app) => recordChartEdit(app.journal, 'xl/charts/chart1.xml', { title: 'Late' } as never),
      (r) => JSON.stringify(r.chartEdits).includes('Late'),
    ],
    [
      'a picture',
      (app) =>
        recordVisualAdd(app.journal, {
          id: 'image-1',
          sheetId: SHEET,
          kind: 'image',
          mediaType: 'image/png',
          mediaDataUrl: 'data:image/png;base64,AA==',
          name: 'Picture',
          anchor: ANCHOR,
        } as never),
      (r) => r.visualAdditions,
    ],
    [
      'a large fill',
      (app) =>
        recordBulkConstantFill(app.journal, {
          sheetId: SHEET,
          startRow: 0,
          endRow: 99_999,
          startColumn: 2,
          endColumn: 2,
          value: 1,
        }),
      (r) => r.bulkConstantFills,
    ],
    ['a row', (app) => insertRow(app.journal), (r) => r.structuralOps],
    [
      'rows moved',
      (app) =>
        recordStructuralOp(app.journal, SHEET, {
          kind: 'move-rows',
          index: 2,
          count: 1,
          before: 6,
        }),
      (r) => r.structuralOps,
    ],
    ['a filter', () => (grid.filters = [FILTER]), (r) => r.filterStates],
    [
      'a conditional format',
      () => (grid.formats = [{ sheetId: SHEET, rules: [] }]),
      (r) => r.cfStates,
    ],
    [
      'a name',
      () => (grid.names = { names: [{ name: 'Late', formula: 'Sheet1!$A$1' }], preserveNames: [] }),
      (r) => r.definedNamesState,
    ],
    ['a pivot', (app) => recordPivotAdd(app.journal, PIVOT), (r) => r.pivotAdditions],
  ]

describe.each(late)('%s that came', (_name, change, written) => {
  const holds = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : !!value)

  it('during the write is in the file before it is called saved', async () => {
    const app = setUp()
    recordChartEdit(app.journal, 'xl/charts/first.xml', { title: 'x' } as never)
    app.duringWrite[0] = () => {
      change(app)
    }
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests).toHaveLength(2)
    expect(app.requests.map((request) => request.sessionId)).toEqual([BOOK, BOOK])
    expect(holds(written(app.requests[1]!))).toBe(true)
    // the whole journal again: what the first write had is in the second too
    expect(JSON.stringify(app.requests[1]!.chartEdits)).toContain('first')
    expect(app.open()).toBe('written-2')
    expect(app.pending.at(-1)).toBe(0)
    expect(app.status.filter((text) => text === t('appSaved'))).toHaveLength(1)
    expect(toasts).toEqual([t('appSaved')])
  })

  it('while the file was being put in place is written too', async () => {
    const app = setUp()
    recordChartEdit(app.journal, 'xl/charts/first.xml', { title: 'x' } as never)
    app.beforeSwap[0] = () => {
      change(app)
    }
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests).toHaveLength(2)
    expect(app.open()).toBe('written-2')
  })
})

const SLICER = {
  sheetId: SHEET,
  pivotPath: 'xl/pivotTables/pivotTable1.xml',
  sourceName: 'Region',
  caption: 'Region',
  items: [{ x: 0, selected: true }],
}

describe('what else counts as new', () => {
  it.each([
    ['a mark', 'redactionStates', [{ sheetName: 'S', marks: [MARK] }]],
    ['a slicer', 'slicerState', { slicers: [SLICER], removals: [] }],
  ])('%s', async (_name, member, value) => {
    const app = setUp()
    table(app.journal)
    let now: unknown = null
    Object.assign(app.ctx, { [member]: () => now })
    app.duringWrite[0] = () => (now = value)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((request) => request[member])).toEqual([null, value])
  })

  it('a mark set while the marks of the file could not be read', async () => {
    const app = setUp()
    table(app.journal)
    let pending = false
    app.ctx.redactionsPending = () => pending
    app.duringWrite[0] = () => (pending = true)
    await handleSave(app.ctx, 'save')
    expect(app.requests).toHaveLength(2)
  })

  it('a sheet, with the cells on it', async () => {
    const app = setUp()
    app.ctx.univerRef = {
      current: {
        univerAPI: { getActiveWorkbook: () => ({ getSheets: () => [{ getSheetId: () => 'n' }] }) },
      },
    } as never
    table(app.journal)
    app.duringWrite[0] = () => {
      recordSheetInsert(app.journal, 'n', 'New')
      recordSetRangeValues(app.journal, 'n', { 0: { 0: { v: 'on it' } } })
    }
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.open()).toBe('written-2')
    expect(app.requests[1]!.sheetOps).toHaveLength(1)
    expect(JSON.stringify(app.requests[1]!.edits)).toContain('on it')
  })

  it('a cell that was taken back: the file must not keep it', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.duringWrite[0] = () => app.journal.cells.get(SHEET)!.delete('1:0')
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests[1]).toMatchObject({ edits: [], forceWrite: true })
  })
})

describe('a person who keeps working', () => {
  it('gets one following write, and the rest stays unsaved in the open workbook', async () => {
    const app = setUp()
    table(app.journal)
    app.duringWrite[0] = () => cell(app.journal, 5, 'one')
    app.duringWrite[1] = () => cell(app.journal, 6, 'two')
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.requests).toHaveLength(2)
    expect(app.open()).toBe(BOOK)
    expect(app.journal.cells.get(SHEET)!.size).toBe(2)
    expect(app.pending.at(-1)).toBeGreaterThan(0)
    expect(app.closed).toEqual(['written-2'])
    expect(app.status).not.toContain(t('appSaved'))
    expect(app.status.at(-1)).toBe(t('appSaveLateUnsaved'))

    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests).toHaveLength(3)
    expect(JSON.stringify(app.requests[2]!.edits)).toContain('two')
    expect(app.open()).toBe('written-3')
  })

  it('is not written for again while a cell is still being typed in', async () => {
    const app = setUp()
    table(app.journal)
    app.ctx.untilIdle = async () => false
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.requests).toHaveLength(1)
    expect(app.open()).toBe(BOOK)
    expect(journalSize(app.journal)).toBeGreaterThan(0)
  })

  it('has the cell that was being typed in written once it is entered', async () => {
    const app = setUp()
    table(app.journal)
    let typed = false
    app.ctx.untilIdle = async () => {
      if (!typed) cell(app.journal, 9, 'entered')
      typed = true
      return true
    }
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(JSON.stringify(app.requests[1]!.edits)).toContain('entered')
  })

  it('has plain cells written in place twice, without a reopen', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.duringWrite[0] = () => cell(app.journal, 2, 'late')
    await expect(
      handleSave(app.ctx, 'save', true, undefined, false, 'keep'),
    ).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((request) => request.keepSession)).toEqual([true, true])
    expect(app.open()).toBe(BOOK)
    expect(journalSize(app.journal)).toBe(0)
  })

  it('a table that came during such a write goes through the reopen', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.duringWrite[0] = () => table(app.journal)
    await expect(
      handleSave(app.ctx, 'save', true, undefined, false, 'keep'),
    ).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((request) => request.keepSession)).toEqual([true, 'beside'])
    expect(app.open()).toBe('written-2')
  })
})

describe('the second write does not come through', () => {
  it.each([
    ['fails', () => Promise.reject(new Error('disk full'))],
    ['is refused', undefined],
  ])('when it %s, the change stays unsaved', async (_name, failing) => {
    const app = setUp()
    table(app.journal)
    app.duringWrite[0] = () => cell(app.journal, 5, 'late')
    if (failing) app.duringWrite[1] = failing
    else app.answers[1] = { canceled: true }
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.open()).toBe(BOOK)
    expect(app.pending.at(-1)).toBeGreaterThan(0)
    expect(app.closed).toEqual(['written-1'])
    expect(app.status).not.toContain(t('appSaved'))
  })

  it('a write in place that fails the second time leaves the cell unsaved', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.duringWrite[0] = () => cell(app.journal, 2, 'late')
    app.duringWrite[1] = () => Promise.reject(new Error('disk full'))
    await handleSave(app.ctx, 'save', true, undefined, false, 'keep')
    expect(journalSize(app.journal)).toBeGreaterThan(0)
    expect(app.pending.at(-1)).toBeGreaterThan(0)
  })

  it('a row under a table on a new sheet says what to do', async () => {
    const app = setUp()
    app.ctx.univerRef = {
      current: {
        univerAPI: { getActiveWorkbook: () => ({ getSheets: () => [{ getSheetId: () => 'n' }] }) },
      },
    } as never
    recordSheetInsert(app.journal, 'n', 'New')
    table(app.journal, 'n')
    app.duringWrite[0] = () =>
      recordStructuralOp(app.journal, 'n', { kind: 'insert-rows', index: 0, count: 1 })
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.requests).toHaveLength(1)
    expect(app.status.at(-1)).toBe(t('appSaveLateStranded'))
    expect(app.open()).toBe(BOOK)
    expect(journalSize(app.journal)).toBeGreaterThan(0)
  })
})

describe('a save in two steps', () => {
  const split = (file?: object) => {
    const app = setUp(file)
    insertRow(app.journal)
    table(app.journal)
    return app
  }

  it('writes the second step on the first, and goes on with that', async () => {
    const app = split()
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((r) => [r.sessionId, r.keepSession])).toEqual([
      [BOOK, 'more'],
      ['written-1', 'beside'],
    ])
    expect(app.open()).toBe('written-2')
  })

  it('a change between the steps takes both steps again from the same base', async () => {
    const app = split()
    app.duringWrite[1] = () => cell(app.journal, 5, 'late')
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((r) => r.sessionId)).toEqual([BOOK, 'written-1', BOOK, 'written-3'])
    expect(app.open()).toBe('written-4')
  })

  it.each([
    ['fails', () => Promise.reject(new Error('no')), undefined],
    ['is canceled', undefined, { canceled: true }],
  ])('the table stays in the open workbook when the second step %s', async (_n, run, answer) => {
    const app = split()
    app.duringWrite[1] = run
    app.answers[1] = answer
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.open()).toBe(BOOK)
    expect(app.journal.tableAdds).toHaveLength(1)
    expect(app.pending.at(-1)).toBeGreaterThan(0)
    expect(app.closed).toEqual(['written-1'])
  })

  it.each([0, 1])('another workbook opened during step %i: the table is written', async (step) => {
    const app = split()
    app.duringWrite[step] = () => (app.lazyWorkbookRef.current = bookState('other'))
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.requests).toHaveLength(2)
    expect(app.requests[1]!.tableAdditions).toHaveLength(1)
    expect(app.open()).toBe('other')
    expect(app.closed).toEqual(['written-2'])
  })
})

describe('another workbook is opened', () => {
  it.each([
    ['during the write', 'duringWrite', 0],
    ['before the swap', 'beforeSwap', 0],
    ['during the following write', 'duringWrite', 1],
    ['before the second swap', 'beforeSwap', 1],
  ] as const)('%s: it stays, and the written file is let go', async (_name, when, nth) => {
    const app = setUp()
    table(app.journal)
    if (nth === 1) app.duringWrite[0] = () => cell(app.journal, 5, 'late')
    app[when][nth] = () => (app.lazyWorkbookRef.current = bookState('other'))
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.requests).toHaveLength(nth + 1)
    expect(app.open()).toBe('other')
    expect(app.closed.at(-1)).toBe(`written-${nth + 1}`)
    expect(app.keepWorkbook).not.toHaveBeenCalled()
  })
})

describe('the other ways to save', () => {
  const lateOnce = (app: ReturnType<typeof setUp>): void => {
    table(app.journal)
    app.duringWrite[0] = () => cell(app.journal, 5, 'late')
  }
  const saved = (file: object) => ({
    canceled: false,
    sessionKept: true,
    file: { ...bookState('written').file, ...file },
    touchedEntries: [],
  })

  it('a Save As asks for the place once; the second write goes to it', async () => {
    const app = setUp()
    lateOnce(app)
    app.answers[0] = saved({ path: '/books/b.xlsx', name: 'b.xlsx' })
    await expect(handleSave(app.ctx, 'save-as')).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((request) => request.mode)).toEqual(['save-as', 'save'])
  })

  it('a Save As that stays behind leaves the open workbook at the new place', async () => {
    const app = setUp({ needsSaveAs: true })
    lateOnce(app)
    app.duringWrite[1] = () => cell(app.journal, 6, 'later')
    app.answers[0] = saved({ path: '/books/b.xlsx', name: 'b.xlsx' })
    app.answers[1] = app.answers[0]
    await handleSave(app.ctx, 'save-as')
    expect(app.lazyWorkbookRef.current!.file).toMatchObject({
      sessionId: idOf(BOOK),
      path: '/books/b.xlsx',
      needsSaveAs: false,
      sha256: shaOf('as-opened'),
    })
    expect(app.keepWorkbook).toHaveBeenCalledTimes(1)
  })

  it('a given target is asked for once', async () => {
    const app = setUp()
    lateOnce(app)
    await handleSave(app.ctx, 'save-as', true, { path: '/books/c.xlsx', overwrite: false })
    expect(app.requests[0]).toMatchObject({ targetPath: '/books/c.xlsx' })
    expect(app.requests[1]).not.toHaveProperty('targetPath')
  })

  it('a first save is the Save As of a new workbook, and a plain one after it', async () => {
    const app = setUp({ unsavedNew: true, needsSaveAs: true })
    lateOnce(app)
    app.answers[0] = saved({ path: '/books/new.xlsx' })
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((request) => request.mode)).toEqual(['save-as', 'save'])
  })

  it('a restored copy is written back once; the second write is a plain one', async () => {
    const app = setUp({ restoredFromRecovery: true })
    lateOnce(app)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((request) => request.restoreWriteBack)).toEqual([true, undefined])
  })

  it('a UniWork document is forced both times, by the same person', async () => {
    const app = setUp({ uniworkBound: true })
    cell(app.journal, 1, 'x')
    app.duringWrite[0] = () => cell(app.journal, 2, 'late')
    app.answers[0] = saved({ uniworkBound: true })
    await handleSave(app.ctx, 'save', false, undefined, false, 'keep')
    expect(app.requests.map((r) => [r.keepSession, r.forceWrite, r.origin])).toEqual([
      ['beside', true, 'user'],
      ['beside', true, 'user'],
    ])
    expect(app.open()).toBe('written-2')
  })
})

it('an edit taken back after a write in place is unsaved until it is written', async () => {
  const app = setUp()
  cell(app.journal, 1, 'x')
  await handleSave(app.ctx, 'save', true, undefined, false, 'keep')
  expect(journalSize(app.journal)).toBe(0)
  app.journal.cells.get(SHEET)!.delete('1:0')
  expect(journalSize(app.journal)).toBe(1)
  await expect(handleSave(app.ctx, 'save', true, undefined, false, 'keep')).resolves.toMatchObject({
    ok: true,
  })
  expect(app.requests[1]).toMatchObject({ edits: [], forceWrite: true })
  expect(journalSize(app.journal)).toBe(0)
})

describe('what is taken back while the save runs', () => {
  const rename = (journal: EditJournal, name: string): void =>
    recordSheetRename(journal, SHEET, name, 'Budget')

  it('a sheet renamed and named back: unsaved from the first moment, and written again', async () => {
    const app = setUp()
    app.ctx.univerRef = {
      current: {
        univerAPI: {
          getActiveWorkbook: () => ({ getSheets: () => [{ getSheetId: () => SHEET }] }),
        },
      },
    } as never
    rename(app.journal, 'Plan')
    const during: number[] = []
    app.duringWrite[0] = () => {
      rename(app.journal, 'Budget')
      // the badge and the close question take this number
      during.push(journalSize(app.journal))
    }
    app.duringWrite[1] = () => {
      during.push(journalSize(app.journal))
    }
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(during).toEqual([1, 1])
    expect(app.requests.map((request) => (request.sheetOps as unknown[]).length)).toEqual([1, 0])
    expect(app.requests[1]).toMatchObject({ forceWrite: true })
    expect(app.open()).toBe('written-2')
  })

  it('a write whose end is not known leaves it unsaved, and the next Save writes it', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.duringWrite[0] = () => {
      app.journal.cells.get(SHEET)!.delete('1:0')
      return Promise.reject(new Error('the saved workbook could not be reopened'))
    }
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.open()).toBe(BOOK)
    expect(journalSize(app.journal)).toBe(1)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests[1]).toMatchObject({ edits: [], forceWrite: true })
  })

  it('a canceled Save As leaves nothing unsaved that was not', async () => {
    const app = setUp()
    app.answers[0] = { canceled: true }
    await handleSave(app.ctx, 'save-as')
    expect(journalSize(app.journal)).toBe(0)
  })

  it('a refused write of an unchanged workbook does not make it unsaved', async () => {
    const app = setUp({ uniworkBound: true })
    app.duringWrite[0] = () => Promise.reject(new Error('disk full'))
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(journalSize(app.journal)).toBe(0)
  })
})

describe('a save in place', () => {
  const inPlace = (app: ReturnType<typeof setUp>) =>
    handleSave(app.ctx, 'save', false, undefined, false, 'keep')

  it('waits for the cell that is being typed in, and writes it', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    let typed = false
    app.ctx.untilIdle = async () => {
      // still unsaved while it waits
      expect(journalSize(app.journal)).toBeGreaterThan(0)
      if (!typed) cell(app.journal, 9, 'entered')
      typed = true
      return true
    }
    await expect(inPlace(app)).resolves.toMatchObject({ ok: true })
    expect(app.requests).toHaveLength(2)
    expect(JSON.stringify(app.requests[1]!.edits)).toContain('entered')
    expect(journalSize(app.journal)).toBe(0)
  })

  it('is not called saved while the typing goes on', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.ctx.untilIdle = async () => false
    await expect(inPlace(app)).resolves.toMatchObject({ ok: false })
    expect(app.requests).toHaveLength(1)
    expect(app.status).not.toContain(t('appSaved'))
    // the file has all but the cell that is open, and that one counts by itself
    expect(journalSize(app.journal)).toBe(0)
  })

  it('takes a value typed over by itself as written', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.duringWrite[0] = () => cell(app.journal, 1, 'x')
    await expect(inPlace(app)).resolves.toMatchObject({ ok: true })
    expect(app.requests).toHaveLength(1)
    expect(journalSize(app.journal)).toBe(0)
  })
})

describe('link changes', () => {
  it('are written again by every save from the same base', async () => {
    const app = setUp()
    let queued: ExternalLinkOps | null = { broken: [2], retargets: [] }
    app.ctx.externalLinkOps = () => queued
    app.duringWrite[0] = () => cell(app.journal, 5, 'one')
    app.duringWrite[1] = () => cell(app.journal, 0, 'two')
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(linkOpsWritten(app.state)).toBe(true)

    // the panel has let go of it; the next one comes on top
    queued = { broken: [], retargets: [{ index: 1, target: 'file:///b.xlsx' }] }
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.map((request) => request.externalLinkOps)).toEqual([
      { broken: [2], retargets: [] },
      { broken: [2], retargets: [] },
      { broken: [2], retargets: [{ index: 1, target: 'file:///b.xlsx' }] },
    ])
  })

  it('that no write took are not kept', async () => {
    const app = setUp()
    let queued: ExternalLinkOps | null = { broken: [2], retargets: [] }
    app.ctx.externalLinkOps = () => queued
    app.answers[0] = { canceled: true }
    await handleSave(app.ctx, 'save')
    expect(linkOpsWritten(app.state)).toBe(false)
    queued = null
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ reason: 'no-edits' })
  })
})

it('a .csv is written from the sheet it was saved from, both times', async () => {
  const file = { csvPath: '/books/a.csv', path: '/tmp/a.xlsx' }
  const app = setUp(file)
  app.answers[0] = {
    canceled: false,
    sessionKept: true,
    file: { ...bookState('written-1').file, ...file },
    touchedEntries: [],
  }
  ;(window.desktopApi as unknown as Record<string, unknown>).confirmCsvSave = async () => 'csv'
  let active = SHEET
  const sheets = [SHEET, 'sheet-2'].map((id) => ({ getSheetId: () => id, getSheet: () => null }))
  app.ctx.univerRef = {
    current: {
      univerAPI: {
        getActiveWorkbook: () => ({
          getSheets: () => sheets,
          getActiveSheet: () => sheets.find((sheet) => sheet.getSheetId() === active),
          getSheetBySheetId: (id: string) => sheets.find((sheet) => sheet.getSheetId() === id),
        }),
      },
    },
  } as never
  cell(app.journal, 1, 'x')
  app.duringWrite[0] = () => {
    cell(app.journal, 2, 'late')
    active = 'sheet-2'
  }
  await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
  expect(app.requests.map((request) => request.csvContent)).toEqual([
    'values of sheet-1',
    'values of sheet-1',
  ])
})

it('a .csv is written from the sheet on screen when it was asked for, not when its turn came', async () => {
  const app = setUp({ csvPath: '/books/a.csv', path: '/tmp/a.xlsx' })
  ;(window.desktopApi as unknown as Record<string, unknown>).confirmCsvSave = async () => 'csv'
  const sheets = [SHEET, 'sheet-2'].map((id) => ({ getSheetId: () => id, getSheet: () => null }))
  app.ctx.univerRef = {
    current: {
      univerAPI: {
        getActiveWorkbook: () => ({
          getSheets: () => sheets,
          getActiveSheet: () => sheets[1],
          getSheetBySheetId: (id: string) => sheets.find((sheet) => sheet.getSheetId() === id),
        }),
      },
    },
  } as never
  cell(app.journal, 1, 'x')
  await handleSave({ ...app.ctx, csvSheetId: SHEET }, 'save')
  expect(app.requests[0]!.csvContent).toBe('values of sheet-1')
})

describe('the count a close asks by', () => {
  const links: ExternalLinkOps = { broken: [2], retargets: [] }

  it('has a save of link changes alone, before its first byte is prepared', async () => {
    const app = setUp()
    app.ctx.externalLinkOps = () => links
    const atWrite: (number | undefined)[] = []
    app.duringWrite[0] = () => void atWrite.push(app.told.at(-1))
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(atWrite).toEqual([1])
    expect(app.told.at(-1)).toBe(0)
  })

  it('does not fall to zero when the change is taken back while it is prepared', async () => {
    const app = setUp()
    fillRows(app.journal)
    const sent: number[] = []
    Object.assign(window.desktopApi, {
      beginSaveEditsTransfer: async () => {
        sent.push(app.told.at(-1)!)
        // undo, as the grid reports it
        app.journal.cells.get(SHEET)!.clear()
        app.ctx.setPendingEdits!(journalSize(app.journal))
        sent.push(app.told.at(-1)!)
      },
      sendSaveEditsChunk: async () => {},
    })
    await handleSave(app.ctx, 'save')
    expect(sent).toEqual([30_000, 1])
  })

  it('is taken back when the save is given up in its dialog', async () => {
    const app = setUp()
    app.answers[0] = { canceled: true }
    await handleSave(app.ctx, 'save-as')
    expect(app.told).toEqual([1, 0])
  })

  it('is taken back when the save cannot be prepared', async () => {
    const app = setUp()
    fillRows(app.journal)
    Object.assign(window.desktopApi, {
      beginSaveEditsTransfer: async () => {
        app.journal.cells.get(SHEET)!.clear()
        throw new Error('gone')
      },
    })
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.told.at(-1)).toBe(0)
    expect(journalSize(app.journal)).toBe(0)
  })
})

describe('a file that is written and cannot be opened again', () => {
  const notReopened = {
    canceled: false,
    sessionKept: true,
    notReopened: 'engine gone',
    touchedEntries: [],
  }
  const links: ExternalLinkOps = { broken: [], retargets: [{ index: 1, target: 'file:///b.xlsx' }] }

  it('keeps its link changes: the next Save is made from the bytes of before', async () => {
    const app = setUp()
    app.ctx.externalLinkOps = () => links
    app.answers[0] = notReopened
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.told.at(-1)).toBeGreaterThan(0)
    expect(app.status).not.toContain(t('appSaved'))
    // what happened and what to do, the reason after it
    expect(app.status.at(-1)).toBe(`${t('appSaveNotReopened')} (engine gone)`)
    expect(linkOpsWritten(app.state), 'they are in the file').toBe(true)
    // the panel has let go of what is written
    app.ctx.externalLinkOps = () => null
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests[1]!.externalLinkOps).toEqual(links)
  })

  it('brings out of it what was undone afterwards', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.answers[0] = notReopened
    await handleSave(app.ctx, 'save')
    app.journal.cells.get(SHEET)!.delete('1:0')
    expect(journalSize(app.journal)).toBeGreaterThan(0)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests[1]).toMatchObject({ edits: [], forceWrite: true })
  })

  it('is not taken for a refused write, which would ask for another place', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.answers[0] = { ...notReopened, notReopened: "EPERM: operation not permitted, open 'a'" }
    const saved = await handleSave(app.ctx, 'save')
    expect(app.status.at(-1)).toContain('EPERM')
    expect(isWriteRefused(saved.error)).toBe(false)
  })

  it('says nothing of it over another workbook', async () => {
    const app = setUp()
    cell(app.journal, 1, 'x')
    app.answers[0] = notReopened
    app.duringWrite[0] = () => (app.lazyWorkbookRef.current = bookState('other'))
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.status).toHaveLength(1)
    expect(toasts).toEqual([])
  })
})

it('a write that fails says nothing over another workbook', async () => {
  const app = setUp()
  cell(app.journal, 1, 'x')
  app.duringWrite[0] = () => {
    app.lazyWorkbookRef.current = bookState('other')
    throw new Error('disk full')
  }
  await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
  expect(app.status).toHaveLength(1)
  expect(toasts).toEqual([])
})

it('a save of a workbook that was left while it was prepared is not sent', async () => {
  const app = setUp()
  fillRows(app.journal)
  const abortSaveEditsTransfer = vi.fn(async () => {})
  Object.assign(window.desktopApi, {
    beginSaveEditsTransfer: async () => {
      app.lazyWorkbookRef.current = bookState('other')
    },
    sendSaveEditsChunk: async () => {},
    abortSaveEditsTransfer,
  })
  await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
  expect(app.requests).toEqual([])
  expect(abortSaveEditsTransfer).toHaveBeenCalledTimes(1)
})

describe('made after a row was put in, which is taken out again during the save', () => {
  const takeOut = (app: ReturnType<typeof setUp>): void =>
    void recordStructuralOp(
      app.journal,
      SHEET,
      { kind: 'remove-rows', index: 0, count: 1 },
      undefined,
      true,
    )

  it('a pivot is written where its cells are by then', async () => {
    const app = setUp()
    insertRow(app.journal)
    recordPivotAdd(app.journal, {
      ...PIVOT,
      sourceArea: { ...PIVOT.sourceArea, startRow: 1, endRow: 4 },
      location: { ...PIVOT.location, startRow: 5, endRow: 8 },
    })
    app.duringWrite[0] = () => takeOut(app)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.at(-1)!.pivotAdditions).toEqual([PIVOT])
  })

  it('a table too', async () => {
    const app = setUp()
    insertRow(app.journal)
    recordTableAdd(app.journal, {
      sheetId: SHEET,
      name: 'Table1',
      area: { startRow: 1, endRow: 4, startColumn: 0, endColumn: 1 },
      columnNames: ['A', 'B'],
      bandedRows: true,
    })
    app.duringWrite[0] = () => takeOut(app)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.at(-1)!.tableAdditions).toMatchObject([
      { area: { startRow: 0, endRow: 3 } },
    ])
  })
})

describe('made over a row that was put in, and the row deleted by hand during the save', () => {
  const row = (app: ReturnType<typeof setUp>, kind: 'insert-rows' | 'remove-rows', undo = false) =>
    void recordStructuralOp(app.journal, SHEET, { kind, index: 5, count: 1 }, undefined, undo)

  it('a pivot is out of the file until that is undone, as the text says', async () => {
    const app = setUp()
    row(app, 'insert-rows')
    recordPivotAdd(app.journal, PIVOT)
    app.duringWrite[0] = () => row(app, 'remove-rows')
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.status.at(-1)).toBe(t('appSavePivotTorn', { name: PIVOT.name }))
    row(app, 'insert-rows', true)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.at(-1)!.pivotAdditions).toEqual([PIVOT])
  })

  it('a table has its rows again', async () => {
    const app = setUp()
    row(app, 'insert-rows')
    const area = { startRow: 2, endRow: 5, startColumn: 0, endColumn: 1 }
    const columnNames = ['A', 'B']
    recordTableAdd(app.journal, { sheetId: SHEET, name: 'T', area, columnNames, bandedRows: true })
    row(app, 'remove-rows')
    expect(app.journal.tableAdds[0]!.area).toEqual({ ...area, endRow: 4 })
    row(app, 'insert-rows', true)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests.at(-1)!.tableAdditions).toMatchObject([{ area }])
    expect(app.requests[0]!.structuralOps).toHaveLength(1)
  })
})

describe('a pivot made in this session, and rows that come during the save', () => {
  const row = (app: ReturnType<typeof setUp>, index: number): void =>
    void recordStructuralOp(app.journal, SHEET, { kind: 'insert-rows', index, count: 1 })

  it('is written where it stands by then', async () => {
    const app = setUp()
    recordPivotAdd(app.journal, PIVOT)
    app.duringWrite[0] = () => row(app, 0)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    // once more, the row first and the pivot on top of it
    expect(app.requests).toHaveLength(3)
    expect(app.requests[1]!.pivotAdditions).toEqual([])
    expect(app.requests[2]!.pivotAdditions).toEqual([
      {
        ...PIVOT,
        location: { ...PIVOT.location, startRow: 5, endRow: 8 },
        sourceArea: { ...PIVOT.sourceArea, startRow: 1, endRow: 4 },
      },
    ])
    expect(app.open()).toBe('written-3')
  })

  it('stays out of the file when a row cuts it, and the workbook stays unsaved and says so', async () => {
    const app = setUp()
    recordPivotAdd(app.journal, PIVOT)
    cell(app.journal, 1, 'x')
    app.duringWrite[0] = () => row(app, 6)
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.requests).toHaveLength(2)
    expect(app.requests[1]).toMatchObject({ pivotAdditions: [], structuralOps: [{}] })
    expect(app.open()).toBe(BOOK)
    expect(app.status.at(-1)).toBe(t('appSavePivotTorn', { name: PIVOT.name }))
    expect(app.pending.at(-1)).toBeGreaterThan(0)

    // the row taken out again: the pivot is whole, and is written
    recordStructuralOp(
      app.journal,
      SHEET,
      { kind: 'remove-rows', index: 6, count: 1 },
      undefined,
      true,
    )
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(app.requests[2]!.pivotAdditions).toEqual([PIVOT])
  })
})

/** The marks as the window keeps them, over a file that has none. */
async function withMarks(app: ReturnType<typeof setUp>): Promise<RedactionMarks> {
  const marks = new RedactionMarks(async () => ({ status: 'absent' }))
  marks.open({ sessionId: BOOK, sheets: [{ id: SHEET, name: 'S' }] }, app.journal)
  await marks.ready()
  app.ctx.redactionStates = () => marks.forSave()
  app.ctx.redactionsPending = () => marks.pending()
  return marks
}
const hide = (marks: RedactionMarks, sheetId: string, row: number): boolean =>
  marks.add(
    sheetId,
    { startRow: row, endRow: row, startColumn: 0, endColumn: 0 },
    { label: 'Hidden' },
  )

it('a row and the fill of a cell hidden from Mind, both during the save, are both written', async () => {
  const app = setUp()
  table(app.journal)
  cell(app.journal, 4, 'secret')
  const marks = await withMarks(app)
  app.duringWrite[0] = () => {
    insertRow(app.journal)
    recordSetRangeValues(app.journal, SHEET, { 5: { 0: { s: { bg: { rgb: '#FFE699' } } } } })
    hide(marks, SHEET, 5)
  }
  await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
  const edits = app.requests[1]!.edits as { row: number; value: unknown; style?: object }[]
  expect(edits).toEqual([
    expect.objectContaining({
      row: 5,
      value: 'secret',
      style: expect.objectContaining({ fillColor: '#FFE699' }),
    }),
  ])
  expect(app.requests[1]!.structuralOps).toHaveLength(1)
  // the mark goes by the rows of the file, which the same request moves
  expect(app.requests.map((request) => request.redactionStates)).toEqual([
    [],
    [{ sheetName: 'S', marks: [expect.objectContaining({ startRow: 4, endRow: 4 })] }],
    // the table is a second step, over a file that has the marks
    null,
  ])
})

describe('a cell hidden from Mind during the save, on a sheet added before it', () => {
  async function addedSheet() {
    const app = setUp()
    app.ctx.univerRef = {
      current: {
        univerAPI: { getActiveWorkbook: () => ({ getSheets: () => [{ getSheetId: () => 'n' }] }) },
      },
    } as never
    recordSheetInsert(app.journal, 'n', 'New')
    recordSetRangeValues(app.journal, 'n', { 0: { 0: { v: 'secret' } } })
    const marks = await withMarks(app)
    app.duringWrite[0] = () => {
      recordSetRangeValues(app.journal, 'n', { 0: { 0: { s: { bg: { rgb: '#FFE699' } } } } })
      hide(marks, 'n', 0)
    }
    return app
  }

  it('is written with its fill before the written file takes over', async () => {
    const app = await addedSheet()
    const openWhileWriting: string[] = []
    app.duringWrite[1] = () => openWhileWriting.push(app.open())
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: true })
    expect(openWhileWriting).toEqual([BOOK])
    expect(JSON.stringify(app.requests[0])).not.toContain('#FFE699')
    expect(app.requests[1]!.sheetOps).toHaveLength(1)
    expect(app.requests[1]!.edits).toEqual([
      expect.objectContaining({
        value: 'secret',
        style: expect.objectContaining({ fillColor: '#FFE699' }),
      }),
    ])
    expect(app.requests.map((request) => request.redactionStates)).toEqual([
      [],
      [{ sheetName: 'New', added: true, marks: [expect.objectContaining({ startRow: 0 })] }],
    ])
    expect(app.open()).toBe('written-2')
  })

  it('stays in the open workbook, unsaved, when the following write fails', async () => {
    const app = await addedSheet()
    app.duringWrite[1] = () => Promise.reject(new Error('disk full'))
    await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
    expect(app.open()).toBe(BOOK)
    expect(app.pending.at(-1)).toBeGreaterThan(0)
    expect(app.journal.cells.get('n')?.get('0:0')?.value).toBe('secret')
  })
})

it('the second step is not written for a host that has no session beside, once another is open', async () => {
  const app = setUp()
  insertRow(app.journal)
  table(app.journal)
  app.answers[0] = { canceled: false, file: bookState('swapped').file, touchedEntries: [] }
  app.duringWrite[0] = () => (app.lazyWorkbookRef.current = bookState('other'))
  await expect(handleSave(app.ctx, 'save')).resolves.toMatchObject({ ok: false })
  expect(app.requests).toHaveLength(1)
  expect(app.closed).toEqual(['swapped'])
})
