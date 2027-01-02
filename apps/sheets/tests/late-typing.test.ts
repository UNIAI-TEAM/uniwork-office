/**
 * A fill, a clear or a copy over rows that are not loaded waits for them. What the
 * person types meanwhile is newer than the command: the command leaves it alone, and
 * so does its undo. On the real grid engine, with a file that answers when it is told to.
 */
import { IUniverInstanceService, LocaleType, LogLevel, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/lib/facade'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

const UNIT_ID = 'book'
const SHEET_ID = 'sheet'
const SHEET_NAME = 'Data'
const ROWS = 3000

installJournalSuppressionUndoFilter()

function bootWorkbook() {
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
        rowCount: ROWS,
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
          rowCount: ROWS,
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
  const lazyPreviewRef = {
    current: null as { sessionId: string; sheetId: string; plan: ChangePlan } | null,
  }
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

  // the file: "row:column" in every cell, given when it is told to
  const reads: (() => void)[] = []
  vi.stubGlobal('window', {
    desktopApi: {
      readWorkbookRange: async ({ range }: { range: Record<string, number> }) => {
        await new Promise<void>((resolve) => reads.push(resolve))
        const cells = []
        for (let row = range.startRow!; row <= range.endRow!; row += 1)
          for (let column = range.startColumn!; column <= range.endColumn!; column += 1)
            cells.push({ row, column, value: `${row}:${column}` })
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
          indexedThroughRow: ROWS - 1,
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
  /** gives the command; `waits` until it waits for the file */
  const begin = async (op: WorkbookOperation, waits = true) => {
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
    const done = applyChangePlan(plan, execCtx)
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
  return { univer, worksheet, begin, answer, kept, undo }
}

const open: Univer[] = []
const boot = () => {
  const world = bootWorkbook()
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
    const { done, answer, kept, undo, worksheet } = await begun()
    await answer(done)
    worksheet.getRange('F1').setValue('later')
    await undo()
    expect(kept(1999, 0)).toBe('typed')
    await undo()
    expect(kept(1999, 0), 'typing is the last thing that was done').not.toBe('typed')
    expect(kept(0, 0)).toBe(written)
    await undo()
    expect(kept(0, 0)).toBe('0:0')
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
