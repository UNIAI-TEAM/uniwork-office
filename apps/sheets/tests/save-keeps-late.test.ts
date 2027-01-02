/**
 * What comes while a save is running is never lost: the workbook that was saved
 * stays open beside the written file, and the file takes its place only when it
 * holds everything a save would write by then. Anything new is written once more,
 * from the same base with the whole journal; what is still new after that stays
 * in the open workbook, unsaved.
 */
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
vi.mock('../src/renderer/toast-bus', () => ({ showToast: (text: string) => toasts.push(text) }))

import { handleSave, type SaveContext } from '../src/renderer/save-actions'
import {
  createEditJournal,
  journalSize,
  recordBulkConstantFill,
  recordChartEdit,
  recordPivotAdd,
  recordSetRangeValues,
  recordSheetInsert,
  recordStructuralOp,
  recordTableAdd,
  recordVisualAdd,
  type EditJournal,
} from '../src/renderer/edit-journal'
import { t } from '../src/renderer/i18n/locale'
import type { LazyWorkbookState } from '../src/renderer/univer-state'

const SHEET = 'sheet-1'
const BOOK = 'saved-session'

const cell = (journal: EditJournal, row: number, value: string): void => {
  recordSetRangeValues(journal, SHEET, { [row]: { 0: { v: value } } })
}
const table = (journal: EditJournal, sheetId = SHEET): void =>
  recordTableAdd(journal, {
    sheetId,
    name: 'Table1',
    range: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 },
    columnNames: ['A', 'B'],
  } as never)
const insertRow = (journal: EditJournal): void => {
  recordStructuralOp(journal, SHEET, { kind: 'insert-rows', index: 0, count: 1 })
}

type Request = Record<string, unknown> & { sessionId: string; mode: string; keepSession: unknown }

function bookState(sessionId: string, file: object = {}): LazyWorkbookState {
  return {
    editJournal: createEditJournal(),
    recalc: { formulaCells: new Map(), overlay: new Map() },
    formulaText: new Map(),
    sheetProtectedRanges: new Map(),
    flags: { preloadComplete: true },
    file: {
      sessionId,
      path: '/books/a.xlsx',
      name: 'a.xlsx',
      sha256: 'as-opened',
      sheets: [],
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
  const status: string[] = []
  const duringWrite: (undefined | (() => unknown))[] = []
  const beforeSwap: (undefined | (() => unknown))[] = []
  const answers: (object | undefined)[] = []
  let swaps = 0
  const lazyWorkbookRef: { current: LazyWorkbookState | null } = { current: state }
  const saveWorkbookEdits = vi.fn(async (request: Request) => {
    requests.push(JSON.parse(JSON.stringify(request)) as Request)
    const nth = requests.length
    await duringWrite[nth - 1]?.()
    const answer = answers[nth - 1]
    if (answer) return answer
    if (request.keepSession === true) return { canceled: false, sessionKept: true }
    return {
      canceled: false,
      sessionKept: true,
      file: { ...bookState(`written-${nth}`).file, sha256: `written-${nth}` },
    }
  })
  ;(globalThis as unknown as { window: unknown }).window = {
    desktopApi: {
      saveWorkbookEdits,
      closeWorkbook: async (sessionId: string) => void closed.push(sessionId),
    },
  }
  const keepWorkbook = vi.fn()
  const ctx: SaveContext = {
    univerRef: { current: null },
    lazyWorkbookRef,
    setMessage: (text) => status.push(text),
    setPendingEdits: (count) => pending.push(count),
    stashViewRestore: () => {},
    keepWorkbook,
    openLazyWorkbook: async (opened, opts) => {
      await beforeSwap[swaps++]?.()
      if (opts?.mayReplace && !(await opts.mayReplace())) return false
      lazyWorkbookRef.current = { ...bookState(opened.sessionId), file: opened }
      pending.push(0)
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
    status,
    duringWrite,
    beforeSwap,
    answers,
    lazyWorkbookRef,
    keepWorkbook,
    open: () => lazyWorkbookRef.current?.file.sessionId,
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
          anchor: {},
          chart: { chartTypes: ['barChart'], title: 'Late', series: [] },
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
          anchor: {},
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
          from: 2,
          count: 1,
          to: 5,
        } as never),
      (r) => r.structuralOps,
    ],
    ['a filter', () => (grid.filters = [{ sheetId: SHEET }]), (r) => r.filterStates],
    ['a conditional format', () => (grid.formats = [{ sheetId: SHEET }]), (r) => r.cfStates],
    ['a name', () => (grid.names = { names: [{ name: 'Late' }] }), (r) => r.definedNamesState],
    [
      'a pivot',
      (app) =>
        recordPivotAdd(app.journal, {
          sheetId: SHEET,
          sourceSheetId: SHEET,
          fieldNames: ['A'],
          rowItems: [],
          columnItems: [],
          sharedItems: [],
        } as never),
      (r) => r.pivotAdditions,
    ],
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

describe('what else counts as new', () => {
  it.each([
    ['a mark', 'redactionStates', [{ sheetName: 'S', marks: [{ row: 1, column: 1 }] }]],
    ['a slicer', 'slicerState', { slicers: [{ sourceName: 'Region' }], removals: [] }],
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
    await handleSave(app.ctx, 'save').catch(() => undefined)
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
      sessionId: BOOK,
      path: '/books/b.xlsx',
      needsSaveAs: false,
      sha256: 'as-opened',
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
