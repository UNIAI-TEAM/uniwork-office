/**
 * A fill, a clear or a copy over rows that are not loaded waits for them. What the
 * person types meanwhile is newer than the command: the command leaves it alone, and
 * so does its undo. On the real grid engine, with a file that answers when it is told to.
 */
import { CellValueType, IUniverInstanceService, LocaleType, LogLevel, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/lib/facade'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { buildRedactionIndex, type CellMark } from '../src/renderer/ai/redact'
import { redactGuardForWorkbook } from '../src/renderer/ai/redact-guard'
import type { WorkbookOperation } from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import type { ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'
import {
  createEditJournal,
  journalCellContentAt,
  recordSetRangeValues,
} from '../src/renderer/edit-journal'
import { applyChangePlan, type OpExecutorContext } from '../src/renderer/op-executor'
import type { PivotActionContext } from '../src/renderer/pivot-actions'
import { UNPROTECTED_SHEET } from '../src/renderer/sheet-protection'
import {
  installJournalSuppressionUndoFilter,
  journalSuppression,
  type LazyWorkbookState,
  type UniverRuntime,
} from '../src/renderer/univer-state'
import type { VisualActionContext } from '../src/renderer/visual-actions'

type Refusal = (ops: readonly WorkbookOperation[]) => string | null

const UNIT_ID = 'book'
const SHEET_ID = 'sheet'
const SHEET_NAME = 'Data'
const ROWS = 3000

installJournalSuppressionUndoFilter()

/** what the file holds in a cell */
type FileValue = (row: number, column: number) => string | number
const placeName: FileValue = (row, column) => `${row}:${column}`

function bootWorkbook(rows = ROWS, inFile = placeName) {
  const univer = new Univer({
    logLevel: LogLevel.SILENT,
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
  })
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  const univerAPI = FUniver.newAPI(univer)
  univerAPI.createWorkbook({
    id: UNIT_ID,
    name: 'book.xlsx',
    sheetOrder: [SHEET_ID],
    sheets: {
      [SHEET_ID]: {
        id: SHEET_ID,
        name: SHEET_NAME,
        rowCount: rows,
        columnCount: 6,
      },
    },
  })
  const injector = univer.__getInjector()
  injector.get(IUniverInstanceService).focusUnit(UNIT_ID)
  const workbook = univerAPI.getActiveWorkbook()!
  const worksheet = workbook.getActiveSheet()!
  const runtime = { univer, univerAPI } as unknown as UniverRuntime

  const state: LazyWorkbookState = {
    file: {
      sessionId: 'sgrid-session',
      path: '/tmp/book.xlsx',
      name: 'book.xlsx',
      sha256: 'sgrid-sha',
      styles: [],
      definedNames: [],
      visuals: [],
      sheets: [
        {
          id: SHEET_ID,
          name: SHEET_NAME,
          rowCount: rows,
          columnCount: 3,
          hidden: false,
          showGridLines: true,
          tabColor: null,
          defaultRowHeight: null,
          defaultColumnWidth: null,
          freeze: null,
          columnWidths: [],
          tables: [],
          pivotTables: [],
          pivotRanges: [],
          sparklines: [],
          comments: [],
        },
      ],
    },
    generation: 1,
    loadedRanges: new Map(),
    streamAliases: new Map(),
    loadingKeys: new Map(),
    retryTimers: new Map(),
    appliedMerges: new Map(),
    appliedRowKeys: new Map(),
    measuredWrapRows: new Map(),
    rowColStyleKeys: new Map(),
    appliedCfSheets: new Set([SHEET_ID]),
    appliedFilterSheets: new Set([SHEET_ID]),
    appliedDvSheets: new Set([SHEET_ID]),
    decorationsPendingSheets: new Set(),
    sheetProtections: new Map([[SHEET_ID, UNPROTECTED_SHEET]]),
    sheetPageBreaks: new Map([[SHEET_ID, { rowBreaks: [], colBreaks: [] }]]),
    sheetFilePageSetups: new Map(),
    sheetProtectedRanges: new Map([[SHEET_ID, []]]),
    uninstalledDefinedNames: new Set(),
    hyperlinkTargets: new Map(),
    frozenStripKeys: new Map(),
    filterOrigins: new Map(),
    restoredFilterSpans: new Map(),
    showFormulaSheets: new Set(),
    formulaMode: false,
    editJournal: createEditJournal(),
    flags: { preloadComplete: false, preloadRunning: false },
    closure: { status: 'idle', pinned: new Map() },
    formulaText: new Map(),
    formulaTextTruncated: new Set(),
    sharedFormulaGroups: new Map(),
    cachedFormulaValues: new Map(),
    pivotDefinitions: new Map(),
    hiddenFileRows: new Map(),
    hiddenRowsCoveredThrough: new Map(),
    outline: new Map(),
    recalc: {
      timer: null,
      generation: 0,
      failures: 0,
      engineOverBudget: false,
      formulaCells: new Map(),
      overlay: new Map(),
      externalOverlay: new Map(),
      follow: new Map(),
      running: false,
      lastRunAt: 0,
    },
  } as unknown as LazyWorkbookState

  const lazyWorkbookRef = { current: state as LazyWorkbookState | null }
  const emptyVisualContext = {} as VisualActionContext
  const emptyPivotContext = {} as PivotActionContext
  const execCtx: OpExecutorContext = {
    runtime,
    workbook,
    state,
    lazyWorkbookRef,
    sparklineDisposablesRef: { current: [] },
    sparklineTimerRef: { current: null },
    shapeEditRef: { current: () => {} },
    chartEditRef: { current: () => {} },
    setMessage: () => {},
    setPendingEdits: () => {},
    visualContext: () => emptyVisualContext,
    pivotContext: () => emptyPivotContext,
    queueChartDataSync: () => {},
  }

  // what App.tsx does for each change of a cell
  univerAPI.addEvent(univerAPI.Event.CommandExecuted, ({ id, params, options }) => {
    if (id !== 'sheet.mutation.set-range-values' || journalSuppression.active) return
    if ((options as { fromFormula?: boolean } | undefined)?.fromFormula) return
    const { subUnitId, cellValue } = params as { subUnitId: string; cellValue: unknown }
    recordSetRangeValues(state.editJournal, subUnitId, cellValue)
  })

  // the file, which gives its cells when it is told to
  let asked = 0
  const onRead: { current: (count: number) => void } = { current: () => {} }
  const reads: (() => void)[] = []
  vi.stubGlobal('window', {
    desktopApi: {
      readWorkbookRange: async ({ range }: { range: Record<string, number> }) => {
        onRead.current((asked += 1))
        await new Promise<void>((resolve) => reads.push(resolve))
        const cells = []
        for (let row = range.startRow!; row <= range.endRow!; row += 1)
          for (let column = range.startColumn!; column <= range.endColumn!; column += 1)
            cells.push({ row, column, value: inFile(row, column) })
        return {
          cells,
          rows: [],
          merges: [],
          hyperlinks: [],
          conditionalRules: [],
          dataValidations: [],
          rowBreaks: [],
          colBreaks: [],
          protectedRanges: [],
          indexedThroughRow: rows - 1,
          indexingComplete: true,
        }
      },
    },
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
  /** lets the file answer until `done` */
  const answer = async <T>(done: Promise<T>): Promise<T> => {
    let over = false
    void done.finally(() => (over = true))
    while (!over) {
      reads.splice(0).forEach((give) => give())
      await settle()
    }
    return done
  }
  /** gives the command; `waits` until it waits for the file; `refusal` as Mind's changes have it */
  const begin = async (op: WorkbookOperation, waits = true, refusal?: Refusal) => {
    const plan: ChangePlan = {
      transactionId: 't',
      baseRevision: 0,
      summary: 't',
      operations: [op],
      cellChanges: [],
      formatChanges: [],
      sheetRenames: [],
      structuralChanges: [{ op, label: 't' }],
      warnings: [],
    } as never
    const done = applyChangePlan(plan, execCtx, refusal ? { refusal } : {})
    if (waits) await vi.waitFor(() => expect(reads.length).toBeGreaterThan(0))
    return { done }
  }
  /** what a save writes into the cell; undefined: nothing, the file's own stays */
  const kept = (row: number, column: number) => {
    const at = journalCellContentAt(state.editJournal, SHEET_ID, row, column)
    return at.found ? (at.formula ?? at.value) : undefined
  }
  const undo = async () => {
    await answer(univerAPI.executeCommand('univer.command.undo'))
  }
  return { univer, univerAPI, worksheet, begin, answer, kept, undo, onRead, reads: () => asked }
}

const open: Univer[] = []
const boot = (...file: Parameters<typeof bootWorkbook>) => {
  const world = bootWorkbook(...file)
  open.push(world.univer)
  return world
}
afterEach(() => {
  open.splice(0).forEach((univer) => univer.dispose())
  vi.unstubAllGlobals()
})

const source = { sheetId: SHEET_ID }
const commands: [string, WorkbookOperation, unknown][] = [
  [
    'a fill',
    { ...source, op: 'fill_range', source: 'E1:E2', target: 'A1:A3000' } as WorkbookOperation,
    'new',
  ],
  ['a clear', { ...source, op: 'clear_range', range: 'A1:A3000' } as WorkbookOperation, null],
  [
    'a copy',
    { ...source, op: 'copy_range', source: 'E1:E3000', target: 'A1' } as WorkbookOperation,
    'new',
  ],
]

describe.each(commands)('what is typed while %s waits for its rows', (_name, op, written) => {
  const begun = async () => {
    const world = boot()
    world.worksheet.getRange('E1:E3000').setValues(Array.from({ length: ROWS }, () => ['new']))
    const { done } = await world.begin(op)
    world.worksheet.getRange('A2000').setValue('typed')
    return { ...world, done }
  }

  it('stays, and every other cell gets what the command writes', async () => {
    const { done, answer, kept, worksheet } = await begun()
    expect(await answer(done)).toMatchObject({ ok: true })
    expect(kept(1999, 0)).toBe('typed')
    expect(worksheet.getRange('A2000').getValue()).toBe('typed')
    expect([0, 1998, 2000, 2999].map((row) => kept(row, 0))).toEqual(Array(4).fill(written))
  })

  it('has its own undo step, and the undo of the command leaves it', async () => {
    const { done, answer, kept, undo } = await begun()
    await answer(done)
    await undo()
    expect(kept(1999, 0)).toBe('typed')
    expect([0, 1998, 2000, 2999].map((row) => kept(row, 0))).toEqual([
      '0:0',
      '1998:0',
      '2000:0',
      '2999:0',
    ])
    await undo()
    expect(kept(1999, 0)).not.toBe('typed')
  })
})

it('a fill of one value leaves what is typed before its turn comes', async () => {
  const { worksheet, begin, answer, kept } = boot()
  worksheet.getRange('E1').setValue('new')
  const { done } = await begin(
    { ...source, op: 'fill_range', source: 'E1', target: 'A1:A3000' } as WorkbookOperation,
    false,
  )
  worksheet.getRange('A2000').setValue('typed')
  expect(await answer(done)).toMatchObject({ ok: true })
  expect([1998, 1999, 2000].map((row) => kept(row, 0))).toEqual(['new', 'typed', 'new'])
})

it('a block that is pasted stays as a whole, a colour alone does not hold a cell', async () => {
  const { worksheet, begin, answer, kept } = boot()
  const { done } = await begin({ ...source, op: 'clear_range', range: 'A1:C3000' } as never)
  worksheet.getRange('B10:C12').setValues(Array.from({ length: 3 }, () => ['p', 'q']))
  worksheet.getRange('A20').setBackgroundColor('#ff0000')
  await answer(done)
  for (const row of [9, 10, 11]) {
    expect([0, 1, 2].map((column) => kept(row, column))).toEqual([null, 'p', 'q'])
  }
  for (const row of [8, 12, 19]) {
    expect([0, 1, 2].map((column) => kept(row, column))).toEqual([null, null, null])
  }
})

it('a sort moves nothing when a cell of it was typed over while it read the rows', async () => {
  const { worksheet, begin, answer, kept } = boot()
  const { done } = await begin({
    ...source,
    op: 'sort_range',
    range: 'A1:B3000',
    byColumn: 'A',
    order: 'desc',
  } as never)
  worksheet.getRange('A2000').setValue('typed')
  expect(await answer(done)).toMatchObject({ ok: false })
  expect(kept(1999, 0)).toBe('typed')
  expect(kept(0, 0)).toBeUndefined()
})

it.each([
  ['a colour is undone', 'typed', null, 'typed'],
  // the grid keeps it in a form of its own
  ['a colour on 1.0 is undone', '1.0', null, 1],
  ['a colour on TRUE is undone', 'TRUE', null, true],
  ['a colour on 0123 is undone', '0123', null, 123],
  ['the colour of a formula is undone', null, '=E1', '=E1'],
])('a typed cell stays when %s over it', async (_name, value, formula, stored) => {
  const { worksheet, begin, answer, kept, undo } = boot()
  worksheet.getRange('E1:E2').setValues([['new'], ['new']])
  const { done } = await begin({
    ...source,
    op: 'fill_range',
    source: 'E1:E2',
    target: 'A1:A3000',
  } as never)
  const cell = worksheet.getRange('A2000')
  if (formula) cell.setFormula(formula)
  else cell.setValue(value!)
  cell.setBackgroundColor('#ff0000')
  await undo()
  await answer(done)
  expect([1998, 1999, 2000].map((row) => kept(row, 0))).toEqual(['new', stored, 'new'])
})

it('a cell whose typing is undone is written, also when the same was typed twice', async () => {
  const { univerAPI, worksheet, begin, answer, kept } = boot()
  worksheet.getRange('E1:E2').setValues([['new'], ['new']])
  const { done } = await begin({
    ...source,
    op: 'fill_range',
    source: 'E1:E2',
    target: 'A1:A3000',
  } as never)
  worksheet.getRange('A2000').setValue('typed')
  worksheet.getRange('A2000').setValue('typed')
  // while the fill waits: the file is not told to answer yet
  await univerAPI.executeCommand('univer.command.undo')
  await univerAPI.executeCommand('univer.command.undo')
  await answer(done)
  expect(kept(1999, 0)).toBe('new')
})

describe('cells are hidden from Mind while its change waits for the rows', () => {
  const sheets = [{ id: SHEET_ID, name: SHEET_NAME }]
  const hiding = () => {
    const world = boot()
    world.worksheet.getRange('E1:E3000').setValues(Array.from({ length: ROWS }, () => ['new']))
    let marks: CellMark[] = []
    return {
      ...world,
      hide: (row: number, column: number) => {
        marks = [
          { startRow: row, endRow: row, startColumn: column, endColumn: column, label: 'name' },
        ]
      },
      refusal: ((ops) =>
        redactGuardForWorkbook(
          ops,
          buildRedactionIndex([{ sheetName: SHEET_NAME, marks }], sheets),
          sheets,
        )?.reason ?? null) as Refusal,
    }
  }
  const one = { ...source, op: 'fill_range', source: 'E1', target: 'A1:A3000' } as WorkbookOperation

  it.each(commands)('%s writes over none of them', async (_name, op) => {
    const { begin, answer, kept, hide, refusal } = hiding()
    const { done } = await begin(op, true, refusal)
    hide(1999, 0)
    expect(await answer(done)).toMatchObject({
      ok: false,
      reason: expect.stringContaining('A2000'),
    })
    expect(kept(1999, 0)).toBeUndefined()
  })

  it.each([
    ['rows', commands[0]![1]],
    ['its turn, with one value', one],
  ])('a fill that waits for %s copies nothing out of them', async (_name, op) => {
    const { worksheet, begin, answer, kept, hide, refusal } = hiding()
    const first = await begin(commands[1]![1])
    const { done } = await begin(op, false, refusal)
    hide(0, 4)
    worksheet.getRange('E1').setValue('secret')
    await answer(first.done)
    expect(await answer(done)).toMatchObject({ ok: false })
    expect([0, 1999].map((row) => kept(row, 0))).toEqual([null, null])
  })

  const moving: [string, Partial<WorkbookOperation>][] = [
    ['a fill of one cell', { op: 'fill_range', source: 'D1', target: 'D2' }],
    ['a fill of more', { op: 'fill_range', source: 'D1', target: 'D1:D2000' }],
    ['a copy', { op: 'copy_range', source: 'D1', target: 'D2' }],
  ]
  it.each(moving)('%s writes no formula that points at one', async (_name, op) => {
    const { worksheet, begin, answer, kept, hide, refusal } = hiding()
    worksheet.getRange('D1').setFormula('=A1')
    const first = await begin(commands[1]![1])
    const { done } = await begin({ ...source, ...op } as WorkbookOperation, false, refusal)
    hide(1, 0)
    await answer(first.done)
    expect(await answer(done)).toMatchObject({ ok: false, reason: expect.stringContaining('A2') })
    expect(kept(1, 3)).toBeUndefined()
  })

  it.each(moving)('%s goes on when its formulas point elsewhere', async (_name, op) => {
    const { worksheet, begin, answer, kept, hide, refusal } = hiding()
    worksheet.getRange('D1').setFormula('=A1')
    hide(1, 1)
    const { done } = await begin({ ...source, ...op } as WorkbookOperation, false, refusal)
    expect(await answer(done)).toMatchObject({ ok: true })
    expect(kept(1, 3)).toBe('=A2')
  })

  it('a cell of its own is left alone as well', async () => {
    const { begin, answer, kept, hide, refusal } = hiding()
    const first = await begin(commands[1]![1])
    const set = { ...source, op: 'set_cell', address: 'C5', value: 'x' } as WorkbookOperation
    const { done } = await begin(set, false, refusal)
    hide(4, 2)
    await answer(first.done)
    expect(await answer(done)).toMatchObject({ ok: false })
    expect(kept(4, 2)).toBeUndefined()
  })

  it('a change of the person goes on', async () => {
    const { begin, answer, kept, hide } = hiding()
    const { done } = await begin(one)
    hide(1999, 0)
    expect(await answer(done)).toMatchObject({ ok: true })
    expect(kept(1999, 0)).toBe('new')
  })
})

it('formatted text goes through a sort, its undo and its redo', async () => {
  // the first two rows change places; the cell keeps the plain value it had before
  const inFile: FileValue = (row, column) =>
    column === 0 ? (row < 2 ? 2 - row : row + 1) : `name ${row}`
  const { univerAPI, worksheet, begin, answer, kept, undo } = boot(ROWS, inFile)
  const rich = univerAPI.newRichText().insertText('formatted').setStyle(0, 4, { bl: 1 })
  const op = { ...source, op: 'sort_range', range: 'A1:B3000', byColumn: 'A', order: 'asc' }
  // loaded first, so that the cell is changed in the grid
  await answer((await begin({ ...op, op: 'clear_range', range: 'C1:C3000' } as never)).done)
  worksheet.getRange('B1').setRichTextValueForCell(rich)
  const text = () => worksheet.getRange('B1').getCellDatas()[0]![0]?.p?.body?.dataStream
  expect(text()).toContain('formatted')
  const { done } = await begin(op as never, false)
  expect(await answer(done)).toMatchObject({ ok: true })
  expect(text()).toBeUndefined()
  expect([0, 1].map((row) => kept(row, 1))).toEqual(['name 1', 'formatted'])
  await undo()
  expect(text()).toContain('formatted')
  expect([0, 1].map((row) => kept(row, 1))).toEqual(['formatted', 'name 1'])
  await answer(univerAPI.executeCommand('univer.command.redo'))
  expect([0, 1].map((row) => kept(row, 1))).toEqual(['name 1', 'formatted'])
})

it('digits written as formatted text stay text through sorts, undo and redo', async () => {
  const inFile: FileValue = (row, column) =>
    column === 0 ? (row < 2 ? 2 - row : row + 1) : `name ${row}`
  const { univerAPI, worksheet, begin, answer, kept, undo } = boot(ROWS, inFile)
  await answer((await begin({ ...source, op: 'clear_range', range: 'C1:C3000' } as never)).done)
  const rich = univerAPI.newRichText().insertText('0123').setStyle(0, 1, { bl: 1 })
  worksheet.getRange('B1').setRichTextValueForCell(rich)
  const sort = async (order: string) => {
    const op = { ...source, op: 'sort_range', range: 'A1:B3000', byColumn: 'A', order }
    expect(await answer((await begin(op as never, false)).done)).toMatchObject({ ok: true })
  }
  const at = (row: number) => {
    const cell = worksheet.getRange(row, 1).getCellDatas()[0]![0]
    const text = cell?.t === CellValueType.STRING || cell?.t === CellValueType.FORCE_STRING
    return { grid: cell?.v, text, kept: kept(row, 1) }
  }
  const text = { grid: '0123', text: true, kept: '0123' }
  await sort('asc')
  expect(at(1)).toEqual(text)
  await undo()
  expect(kept(0, 1)).toBe('0123')
  await answer(univerAPI.executeCommand('univer.command.redo'))
  expect(at(1)).toEqual(text)
  await sort('desc')
  // 3000 rows, the last but one of them
  expect(at(ROWS - 2)).toEqual(text)
})

describe('a sort of more rows than are loaded at once', { timeout: 30_000 }, () => {
  const MANY = 50_001
  const SORT = `A1:B${MANY}`
  const all = (at: (row: number) => unknown) => Array.from({ length: MANY }, (_, row) => at(row))

  // the file gives the range in three pieces, then the rows on screen
  it.each([1, 2, 3, 4])('loses no row to what is typed at read %i', async (when) => {
    const inFile: FileValue = (row, column) => (column === 0 ? row : `name ${row}`)
    const { worksheet, begin, answer, kept, onRead, reads } = boot(MANY, inFile)
    const inCell = (row: number) => kept(row, 1) ?? inFile(row, 1)
    let under: unknown
    const type = () => {
      under = inCell(0)
      worksheet.getRange('B1').setValue('typed')
    }
    onRead.current = (count) => {
      if (count === when) queueMicrotask(type)
    }
    const op = { ...source, op: 'sort_range', range: SORT, byColumn: 'A', order: 'desc' }
    const { done } = await begin(op as never)
    await answer(done)
    expect(reads()).toBe(4)
    expect(inCell(0)).toBe('typed')
    const there = new Set(all(inCell))
    expect(all((row) => inFile(row, 1)).filter((name) => !there.has(name))).toEqual([under])
  })

  it('is taken back in one step, also where the rows are not loaded', async () => {
    const swapped = (row: number) => (row === 0 ? MANY - 1 : row === MANY - 1 ? 0 : row)
    const inFile: FileValue = (row, column) =>
      column === 0 ? swapped(row) : `name ${swapped(row)}`
    const { univerAPI, begin, answer, kept, undo } = boot(MANY, inFile)
    const ends = () => [0, MANY - 1].map((row) => [0, 1].map((column) => kept(row, column)))
    const op = { ...source, op: 'sort_range', range: SORT, byColumn: 'A', order: 'asc' }
    const sorted = [
      [0, 'name 0'],
      [MANY - 1, `name ${MANY - 1}`],
    ]
    const { done } = await begin(op as never)
    expect(await answer(done)).toMatchObject({ ok: true })
    expect(ends()).toEqual(sorted)
    await undo()
    expect(ends()).toEqual([...sorted].reverse())
    await answer(univerAPI.executeCommand('univer.command.redo'))
    expect(ends()).toEqual(sorted)
    expect(kept(1, 1)).toBeUndefined()
  })
})
