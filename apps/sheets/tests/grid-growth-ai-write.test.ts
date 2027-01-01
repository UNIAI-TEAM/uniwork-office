// @vitest-environment jsdom
/**
 * UNI-1922 (G7-08 X-E1): AI and UI plan writes whose targets lie outside the
 * sheet's current grid (default 1000 rows × 26 columns for A..G sheets) must:
 *   - NOT mutate the workbook at propose time (a rejected or unapplied batch
 *     leaves getMaxColumns() / getMaxRows() unchanged; cells outside the
 *     current grid but inside MAX_GRID_* read as empty during planning),
 *   - grow the worksheet grid at apply time inside beginUndoBatch (via raw
 *     set-worksheet-column-count / -row-count mutations, clamped to
 *     MAX_GRID_COLUMNS / MAX_GRID_ROWS) so the batch lands as one undo step,
 *   - refuse targets beyond MAX_GRID_* with a clear English message,
 *   - round-trip through the xlsx save + desktop open skeleton path with
 *     <dimension> covering the written cells and columnCount >= 27.
 */
import {
  IUndoRedoService,
  IUniverInstanceService,
  LocaleType,
  LogLevel,
  RANGE_TYPE,
  Univer,
} from '@univerjs/core'
import { FUniver } from '@univerjs/core/lib/facade'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'

import { columnIndex, parseAddress } from '@genoffice/xlsx-gateway/domain/cell-address'
import { InMemoryWorkbookAdapter } from '@genoffice/xlsx-gateway/domain/in-memory-workbook'
import type { WorkbookOperation } from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import type { ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'
import {
  applyCellEditsToXlsx,
  MAX_GRID_COLUMNS,
  MAX_GRID_ROWS,
  type CellEdit,
} from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import { createSheetsMindPort } from '../src/renderer/ai/mind-port'
import { anchorTileExpansion } from '../src/renderer/clipboard-anchor-tile'
import {
  bulkConstantFillValueAt,
  createEditJournal,
  recordSetRangeValues,
  toSaveEdits,
} from '../src/renderer/edit-journal'
import { applyChangePlan, planFromOps, type OpExecutorContext } from '../src/renderer/op-executor'
import type { PivotActionContext } from '../src/renderer/pivot-actions'
import { UNPROTECTED_SHEET } from '../src/renderer/sheet-protection'
import { proposeOperations, type PlanContext } from '../src/renderer/plan-operations'
import {
  installJournalSuppressionUndoFilter,
  type LazyWorkbookState,
  type UniverRuntime,
} from '../src/renderer/univer-state'
import { undoStackItems } from '../src/renderer/undo-carry'
import { loadWorkbookSkeleton, MINIMUM_SHEET_COLUMN_COUNT } from '../src/renderer/univer-sync'
import type { VisualActionContext } from '../src/renderer/visual-actions'
import { buildStructureFixture } from './fixture-builder'

const UNIT_ID = 'sgrid-w2-unit'
const SHEET_ID = 'sgrid-w2-sheet'
const SHEET_NAME = 'Data'

function bootWorkbook(
  rowCount = 1000,
  columnCount = 26,
  fileExtent: { rowCount: number; columnCount: number } = { rowCount: 10, columnCount: 7 },
) {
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
        rowCount,
        columnCount,
      },
    },
  })
  const injector = univer.__getInjector()
  injector.get(IUniverInstanceService).focusUnit(UNIT_ID)
  const undoRedoService = injector.get(IUndoRedoService)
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
          rowCount: fileExtent.rowCount,
          columnCount: fileExtent.columnCount,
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
    loadedRanges: new Map([
      [SHEET_ID, { startRow: 0, endRow: rowCount - 1, startColumn: 0, endColumn: columnCount - 1 }],
    ]),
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
    formulaMode: true,
    editJournal: createEditJournal(),
    flags: { preloadComplete: true, preloadRunning: false },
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

  /** Proposes without auto-applying so the test can inspect post-propose grid size before apply. */
  function proposeOnly(ops: readonly WorkbookOperation[], summary = 'test') {
    const planCtx: PlanContext = {
      adapterRef: { current: new InMemoryWorkbookAdapter({ revision: 0, sheets: [] }) },
      univerRef: { current: runtime },
      lazyWorkbookRef,
      lazyPreviewRef,
      setPreview: () => {},
      autoApplySafePlan: async () => ({ ok: true }),
    }
    return proposeOperations(planCtx, ops, summary)
  }

  // Univer's LocalUndoRedoService stores per-unit stacks in _undoStacks
  const undoStacks = undoRedoService as unknown as { _undoStacks: Map<string, unknown[]> }

  function undoDepth(): number {
    return undoStacks._undoStacks.get(UNIT_ID)?.length ?? 0
  }

  return {
    runtime,
    univerAPI,
    workbook,
    worksheet,
    state,
    execCtx,
    proposeOnly,
    apply: (plan: ChangePlan) => applyChangePlan(plan, execCtx),
    undoDepth,
  }
}

describe('UNI-1922: AI write past the current sheet grid grows the grid on apply', () => {
  it('case 1: set_range AA2:AA7 and set_formula AA1 on a 1000×26 sheet keep 26 cols at propose, grow on apply, and undo in one step', async () => {
    const { univerAPI, worksheet, proposeOnly, apply, undoDepth } = bootWorkbook(1000, 26)
    worksheet.getRange('A2').setValue(10)
    worksheet.getRange('B2').setValue(3)
    const undoBefore = undoDepth()

    const proposed = proposeOnly([
      {
        op: 'set_formula',
        sheetId: SHEET_ID,
        address: 'AA1',
        formula: '=SUM(AA2:AA7)',
      },
      {
        op: 'set_range',
        sheetId: SHEET_ID,
        range: 'AA2:AA7',
        values: [[30], [40], [50], [60], [70], [80]],
      },
    ])
    expect(proposed.ok).toBe(true)
    if (!proposed.ok) return
    // D2: propose must NOT mutate the workbook grid
    expect(worksheet.getMaxColumns()).toBe(26)
    expect(undoDepth()).toBe(undoBefore)

    const outcome = await apply(proposed.plan)
    expect(outcome).toEqual({ ok: true })
    expect(worksheet.getMaxColumns()).toBeGreaterThanOrEqual(27)
    expect(worksheet.getRange('AA1').getFormula()).toBe('=SUM(AA2:AA7)')
    expect(worksheet.getRange('AA2').getValue()).toBe(30)
    expect(worksheet.getRange('AA7').getValue()).toBe(80)
    // D3: exactly one undo entry for the batch (growth pushed no undo item)
    expect(undoDepth()).toBe(undoBefore + 1)

    await univerAPI.undo()
    expect(undoDepth()).toBe(undoBefore)
    expect(worksheet.getRange('AA1').getFormula()).toBeFalsy()
    expect(worksheet.getRange('AA2').getValue()).toBeNull()
    expect(worksheet.getRange('AA7').getValue()).toBeNull()

    // RSG-4: redo restores the formula and the values on the grown grid.
    await univerAPI.redo()
    expect(worksheet.getRange('AA1').getFormula()).toBe('=SUM(AA2:AA7)')
    expect(worksheet.getRange('AA2').getValue()).toBe(30)
    expect(worksheet.getRange('AA7').getValue()).toBe(80)
  })

  it('case 2: fill_range and copy_range targeting column AA propose cleanly and apply (not refused as beyond grid)', async () => {
    const { worksheet, proposeOnly, apply } = bootWorkbook(1000, 26)
    worksheet.getRange('A2').setValue(7)
    worksheet.getRange('B2').setValue(11)

    const fillProposed = proposeOnly([
      {
        op: 'fill_range',
        sheetId: SHEET_ID,
        source: 'A2',
        target: 'A2:AA2',
      },
    ])
    expect(fillProposed.ok).toBe(true)
    if (!fillProposed.ok) return
    expect(worksheet.getMaxColumns()).toBe(26)
    expect(await apply(fillProposed.plan)).toEqual({ ok: true })
    expect(worksheet.getMaxColumns()).toBeGreaterThanOrEqual(27)
    expect(worksheet.getRange('AA2').getValue()).toBe(7)

    const copyHolder = bootWorkbook(1000, 26)
    copyHolder.worksheet.getRange('A2').setValue(42)
    const copyProposed = copyHolder.proposeOnly([
      {
        op: 'copy_range',
        sheetId: SHEET_ID,
        source: 'A2:A2',
        target: 'AA2',
      },
    ])
    expect(copyProposed.ok).toBe(true)
    if (!copyProposed.ok) return
    expect(copyHolder.worksheet.getMaxColumns()).toBe(26)
    expect(await copyHolder.apply(copyProposed.plan)).toEqual({ ok: true })
    expect(copyHolder.worksheet.getMaxColumns()).toBeGreaterThanOrEqual(27)
    expect(copyHolder.worksheet.getRange('AA2').getValue()).toBe(42)
  })

  it('case 3: format_range AA1:AA5 and merge_cells AA6:AB7 grow the grid and apply without throwing', async () => {
    const { workbook, worksheet, proposeOnly, apply } = bootWorkbook(1000, 26)

    const proposed = proposeOnly([
      {
        op: 'format_range',
        sheetId: SHEET_ID,
        range: 'AA1:AA5',
        format: { bold: true, fillColor: '#FFEECC' },
      },
      {
        op: 'merge_cells',
        sheetId: SHEET_ID,
        range: 'AA6:AB7',
      },
    ])
    expect(proposed.ok).toBe(true)
    if (!proposed.ok) return
    expect(worksheet.getMaxColumns()).toBe(26)

    expect(await apply(proposed.plan)).toEqual({ ok: true })
    expect(worksheet.getMaxColumns()).toBeGreaterThanOrEqual(28)
    const aa1Cell = worksheet.getRange('AA1').getCellDatas()[0]?.[0]
    const aa1Style = workbook.getWorkbook().getStyles().getStyleByCell(aa1Cell)
    expect(aa1Style?.bl).toBe(1)
    expect(worksheet.getRange('AA6:AB7').isMerged()).toBe(true)
  })

  it('case 4: row growth — set_cell A1001 on a 1000-row sheet grows getMaxRows() to >= 1001 on apply (including via planFromOps)', async () => {
    const { workbook, worksheet, proposeOnly, apply } = bootWorkbook(1000, 26)

    const proposed = proposeOnly([
      {
        op: 'set_cell',
        sheetId: SHEET_ID,
        address: 'A1001',
        value: 'row-1001',
      },
    ])
    expect(proposed.ok).toBe(true)
    if (!proposed.ok) return
    expect(worksheet.getMaxRows()).toBe(1000)

    expect(await apply(proposed.plan)).toEqual({ ok: true })
    expect(worksheet.getMaxRows()).toBeGreaterThanOrEqual(1001)
    expect(worksheet.getRange('A1001').getValue()).toBe('row-1001')

    // Ribbon / direct planFromOps path also grows on apply without prior propose
    const uiPlan = planFromOps(
      [{ op: 'set_cell', sheetId: SHEET_ID, address: 'AB1005', value: 'from-ui' }],
      workbook,
      'ui write',
    )
    expect(worksheet.getMaxColumns()).toBe(26)
    expect(await apply(uiPlan)).toEqual({ ok: true })
    expect(worksheet.getMaxRows()).toBeGreaterThanOrEqual(1005)
    expect(worksheet.getMaxColumns()).toBeGreaterThanOrEqual(28)
    expect(worksheet.getRange('AB1005').getValue()).toBe('from-ui')
  })

  it('case 5: a rejected batch (valid AA op + invalid op) leaves getMaxColumns() at 26', () => {
    const { worksheet, proposeOnly } = bootWorkbook(1000, 26)

    // Mixed batch: valid AA write followed by unknown sheet op -> rejected byUnknown sheet, not FRange
    const unknownSheet = proposeOnly([
      { op: 'set_cell', sheetId: SHEET_ID, address: 'AA2', value: 99 },
      { op: 'set_cell', sheetId: 'no-such-sheet', address: 'A1', value: 1 },
    ])
    expect(unknownSheet.ok).toBe(false)
    if (!unknownSheet.ok) {
      expect(unknownSheet.error).toMatch(/Unknown sheet: no-such-sheet/)
    }
    expect(worksheet.getMaxColumns()).toBe(26)

    // Standalone insert_cols anchored past the current 26-col grid stays refused
    const badInsert = proposeOnly([
      { op: 'insert_cols', sheetId: SHEET_ID, column: 'AA', count: 1 },
    ])
    expect(badInsert.ok).toBe(false)
    if (!badInsert.ok) {
      expect(badInsert.error).toMatch(/insert_cols.*beyond the sheet grid/i)
    }
    expect(worksheet.getMaxColumns()).toBe(26)
  })

  it('case 6: targets beyond MAX_GRID (row 1048577 or column XFE, or copy_range overhanging XFD) stay refused with a clear English message', () => {
    const { worksheet, proposeOnly } = bootWorkbook(1000, 26)

    const pastMaxRow = proposeOnly([
      { op: 'set_cell', sheetId: SHEET_ID, address: 'A1048577', value: 1 },
    ])
    expect(pastMaxRow.ok).toBe(false)
    if (!pastMaxRow.ok) {
      expect(pastMaxRow.error).toMatch(/grid|XFD1048576/i)
    }

    const pastMaxCol = proposeOnly([
      { op: 'set_cell', sheetId: SHEET_ID, address: 'XFE1', value: 1 },
    ])
    expect(pastMaxCol.ok).toBe(false)
    if (!pastMaxCol.ok) {
      expect(pastMaxCol.error).toMatch(/grid|XFD1048576/i)
    }

    // copy_range whose single-cell target anchor is XFD1 (valid schema address)
    // but whose 2-column source overhangs past XFD (endColumn = 16384 >= MAX_GRID_COLUMNS)
    const overhangCopy = proposeOnly([
      {
        op: 'copy_range',
        sheetId: SHEET_ID,
        source: 'A1:B1',
        target: 'XFD1',
      },
    ])
    expect(overhangCopy.ok).toBe(false)
    if (!overhangCopy.ok) {
      expect(overhangCopy.error).toMatch(/extends beyond.*grid/i)
    }
    expect(worksheet.getMaxColumns()).toBe(26)
  })

  it('case 7: save round-trip — applying AA writes updates saved <dimension> to cover AA and reopens with columnCount >= 27', async () => {
    const { worksheet, state, proposeOnly, apply } = bootWorkbook(1000, 26)

    const proposed = proposeOnly([
      {
        op: 'set_range',
        sheetId: SHEET_ID,
        range: 'AA2:AA3',
        values: [[123], [456]],
      },
    ])
    expect(proposed.ok).toBe(true)
    if (!proposed.ok) return
    expect(await apply(proposed.plan)).toEqual({ ok: true })

    // Record the applied AA2:AA3 cell values into the edit journal (mirroring App.tsx:2986)
    recordSetRangeValues(state.editJournal, SHEET_ID, {
      1: { 26: { v: worksheet.getRange('AA2').getValue() } },
      2: { 26: { v: worksheet.getRange('AA3').getValue() } },
    })
    const saveEdits: CellEdit[] = toSaveEdits(state.editJournal).map((entry) => ({
      sheetName: SHEET_NAME,
      row: entry.row,
      column: entry.column,
      writeValue: entry.writeValue,
      cell: { value: entry.value, ...(entry.formula ? { formula: entry.formula } : {}) },
    }))
    expect(saveEdits).toHaveLength(2)

    // Save against a fixture whose initial <dimension ref="A1:D10"/> is narrower than AA
    const sourceBytes = await buildStructureFixture()
    const mutation = await applyCellEditsToXlsx(sourceBytes, saveEdits)
    const savedZip = await JSZip.loadAsync(mutation.buffer)
    const sheetXml = await savedZip.file('xl/worksheets/sheet1.xml')!.async('string')

    // Saved worksheet XML contains the AA cells and a <dimension> covering AA
    expect(sheetXml).toContain('<c r="AA2"><v>123</v></c>')
    expect(sheetXml).toContain('<c r="AA3"><v>456</v></c>')
    const dimMatch = /<dimension\b[^>]*\bref="([^"]+)"/.exec(sheetXml)
    expect(dimMatch?.[1]).toBe('A1:AA10')

    // Reopen through the sidecar dimension rule (workbook.rs:423-428) + loadWorkbookSkeleton
    const [, endRef = 'A1'] = dimMatch![1]!.split(':')
    const dimEnd = parseAddress(endRef)
    let maxCellRow = 0
    let maxCellCol = 0
    for (const m of sheetXml.matchAll(/<c\b[^>]*\br="([A-Z]+\d+)"/g)) {
      const addr = parseAddress(m[1]!)
      maxCellRow = Math.max(maxCellRow, addr.row)
      maxCellCol = Math.max(maxCellCol, addr.column)
    }
    const sidecarRowCount = Math.max(
      dimEnd.row + 1 < MAX_GRID_ROWS ? dimEnd.row + 1 : 0,
      maxCellRow + 1,
    )
    const sidecarColumnCount = Math.max(
      dimEnd.column + 1 < MAX_GRID_COLUMNS ? dimEnd.column + 1 : 0,
      maxCellCol + 1,
    )
    expect(sidecarColumnCount).toBe(columnIndex('AA') + 1)

    const reopenedHolder = bootWorkbook(1000, MINIMUM_SHEET_COLUMN_COUNT)
    loadWorkbookSkeleton(reopenedHolder.runtime, {
      ...state.file,
      sha256: 'reopened-sha',
      sheets: [
        {
          ...state.file.sheets[0]!,
          rowCount: sidecarRowCount,
          columnCount: sidecarColumnCount,
        },
      ],
    })
    const reopenedSheet = reopenedHolder.univerAPI.getActiveWorkbook()!.getSheetBySheetId(SHEET_ID)!
    expect(reopenedSheet.getMaxColumns()).toBeGreaterThanOrEqual(27)
    // And the grown grid accepts reading/writing AA2 without throwing FRange out-of-bounds
    reopenedSheet.getRange('AA2').setValue(123)
    expect(reopenedSheet.getRange('AA2').getValue()).toBe(123)
  })

  it('case 8 (D6): anchorTileExpansion allows repeat-paste tiling past the current 26-col grid up to MAX_GRID', () => {
    // Selecting Z2:Z5 (col 25, 4 rows) and pasting a 1×2 source (2 columns wide)
    // expands to Z2:AA5 (cols 25..26), which crosses column Z into AA; only MAX_GRID caps it.
    const acrossZ = anchorTileExpansion(
      { startRow: 1, endRow: 4, startColumn: 25, endColumn: 25 },
      1,
      2,
      { rowCount: MAX_GRID_ROWS, columnCount: MAX_GRID_COLUMNS },
    )
    expect(acrossZ).toEqual({
      startRow: 1,
      endRow: 4,
      startColumn: 25,
      endColumn: 26,
      rangeType: RANGE_TYPE.NORMAL,
    })
  })

  it('case 9 (RSG-1): a 1x1 constant fill over a resident column reloads instead of painting the whole range, and undo keeps off-viewport file values', async () => {
    // The journal-level bulk fill is the source of truth; the resident grid
    // only needs the viewport repainted. Painting the full range
    // synchronously builds an O(fill) matrix, and undo writing `null` over
    // the whole range destroys file values resident beyond the viewport.
    const { univerAPI, worksheet, state, proposeOnly, apply, undoDepth } = bootWorkbook(400, 26, {
      rowCount: 400,
      columnCount: 26,
    })
    installJournalSuppressionUndoFilter()
    // File cells resident in the preloaded grid: near the top (inside the
    // buffered viewport a reload installs) and past it.
    worksheet.getRange('C1').setValue('CONST')
    for (const address of ['C10', 'C200', 'C300', 'C400']) {
      worksheet.getRange(address).setValue(`file-${address}`)
    }
    const readCalls: { startRow: number; endRow: number }[] = []
    const desktopWindow = window as unknown as { desktopApi?: unknown }
    desktopWindow.desktopApi = {
      readWorkbookRange: vi.fn(async (call: { range: { startRow: number; endRow: number } }) => {
        readCalls.push(call.range)
        const cells = []
        for (let row = call.range.startRow; row <= call.range.endRow; row += 1) {
          cells.push({ row, column: 2, value: `file-C${row + 1}` })
        }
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
          indexedThroughRow: call.range.endRow,
          indexingComplete: true,
        }
      }),
    }
    const rangeCalls: unknown[][] = []
    const worksheetProto = Object.getPrototypeOf(worksheet) as {
      getRange: (...args: unknown[]) => unknown
    }
    const originalGetRange = worksheetProto.getRange
    vi.spyOn(worksheetProto, 'getRange').mockImplementation(function (
      this: unknown,
      ...args: unknown[]
    ) {
      rangeCalls.push(args)
      return originalGetRange.apply(this, args as never)
    })
    try {
      const proposed = proposeOnly([
        { op: 'fill_range', sheetId: SHEET_ID, source: 'C1', target: 'C2:C400' },
      ])
      expect(proposed.ok).toBe(true)
      if (!proposed.ok) return
      const undoBefore = undoDepth()
      expect(await apply(proposed.plan)).toMatchObject({ ok: true })
      // The fill is journal-truth immediately; the resident repaint is async.
      expect(bulkConstantFillValueAt(state.editJournal, SHEET_ID, 9, 2)).toEqual({
        found: true,
        value: 'CONST',
      })
      expect(undoDepth()).toBe(undoBefore + 1)
      // The viewport window shows the fill after its reload.
      await vi.waitFor(() => expect(worksheet.getRange('C10').getValue()).toBe('CONST'))
      // Let apply's reload fully finish (loadingKeys cleared) before undo:
      // a second loadVisibleRange fired while the same key is in flight is
      // deduped, which would leave the post-undo window reload un-run.
      await vi.waitFor(() => expect(state.loadingKeys.size).toBe(0))

      await univerAPI.undo()
      // Undo reloads the window, restoring the file values there…
      await vi.waitFor(() => expect(worksheet.getRange('C10').getValue()).toBe('file-C10'))
      await vi.waitFor(() => expect(state.loadingKeys.size).toBe(0))
      // …and the off-viewport resident file values survive apply + undo
      // untouched (a null-matrix write over the whole fill range destroys
      // them — RSG-1).
      expect(worksheet.getRange('C300').getValue()).toBe('file-C300')
      expect(worksheet.getRange('C400').getValue()).toBe('file-C400')
      // A reload must have actually run on both apply and undo.
      expect(readCalls.length).toBeGreaterThan(1)
      // No synchronous whole-range matrix: numeric getRange paints stay inside
      // the reloaded window, never the 399-row fill span.
      const paintedRowSpans = rangeCalls
        .filter((call) => typeof call[0] === 'number' && typeof call[2] === 'number')
        .map((call) => call[2] as number)
      expect(Math.max(0, ...paintedRowSpans)).toBeLessThan(399)
    } finally {
      vi.restoreAllMocks()
      delete desktopWindow.desktopApi
    }
  })

  it('case 10 (RSG-1): a constant fill into columns grown past the file extent still shows after the window reload', async () => {
    // The reload's window is clamped to the file's screen extent, so columns
    // grown past it (Y1:AA1 < file extent A..G, grid grows to AA on apply)
    // never come back from the sidecar — they must be painted like inserted
    // columns or the fill lands blank until save/reopen.
    const { worksheet, proposeOnly, apply } = bootWorkbook(1000, 26)
    const readCalls: unknown[] = []
    const desktopWindow = window as unknown as { desktopApi?: unknown }
    desktopWindow.desktopApi = {
      readWorkbookRange: vi.fn(async (call: { range: { endRow: number } }) => {
        readCalls.push(call.range)
        return {
          cells: [],
          rows: [],
          merges: [],
          hyperlinks: [],
          conditionalRules: [],
          dataValidations: [],
          rowBreaks: [],
          colBreaks: [],
          protectedRanges: [],
          indexedThroughRow: call.range.endRow,
          indexingComplete: true,
        }
      }),
    }
    try {
      worksheet.getRange('Y1').setValue('CONST')
      const proposed = proposeOnly([
        { op: 'fill_range', sheetId: SHEET_ID, source: 'Y1', target: 'Y2:AA2' },
      ])
      expect(proposed.ok).toBe(true)
      if (!proposed.ok) return
      expect(await apply(proposed.plan)).toMatchObject({ ok: true })
      expect(worksheet.getMaxColumns()).toBeGreaterThanOrEqual(27)
      await vi.waitFor(() => expect(readCalls.length).toBeGreaterThan(0))
      expect(worksheet.getRange('AA2').getValue()).toBe('CONST')
    } finally {
      vi.restoreAllMocks()
      delete desktopWindow.desktopApi
    }
  })
})

describe('UNI-3062: the Mind takes back only its own applies from a real undo stack', () => {
  function mind() {
    installJournalSuppressionUndoFilter()
    const book = bootWorkbook()
    const port = createSheetsMindPort(
      {
        id: 's',
        systemPrompt: '',
        tools: [],
        executeTool: () => ({ output: '', summary: '' }) as never,
      },
      () => ({
        undoSteps: () => undoStackItems(book.runtime),
        undo: async (steps) => {
          for (let step = 0; step < steps; step += 1) await book.univerAPI.undo()
        },
        ready: async () => {},
        runStarted: () => {},
        runEnded: () => {},
        preview: async () => [],
        revision: () => 'r',
        wrote: () => {},
      }),
    )
    const write = async (address: string, value: number) => {
      const proposed = book.proposeOnly([{ op: 'set_cell', sheetId: SHEET_ID, address, value }])
      if (!proposed.ok) throw new Error(proposed.error)
      port.applied(await book.apply(proposed.plan))
    }
    const cell = (address: string) => book.worksheet.getRange(address).getValue()
    return { ...book, port, write, cell }
  }

  it('takes back every apply of a turn', async () => {
    const m = mind()
    const point = m.port.captureSnapshot!()
    await m.write('A1', 1)
    await m.write('B1', 2)

    await m.port.undo!(point)
    expect([m.cell('A1'), m.cell('B1')]).toEqual([null, null])
  })

  it('refuses once the person typed after an apply, and leaves both', async () => {
    const m = mind()
    const point = m.port.captureSnapshot!()
    await m.write('A1', 1)
    m.worksheet.getRange('B1').setValue(2)

    await expect(m.port.undo!(point)).rejects.toThrow('by hand')
    expect([m.cell('A1'), m.cell('B1')]).toEqual([1, 2])
  })

  /** a large clear of rows that are not loaded yet: it waits for the first read until `open` */
  async function pendingClear(m: ReturnType<typeof mind>, first: WorkbookOperation[] = []) {
    m.state.flags.preloadComplete = false
    Object.assign(m.state.file.sheets[0]!, { rowCount: 400, columnCount: 7 })
    m.state.loadedRanges.set(SHEET_ID, { startRow: 0, endRow: 49, startColumn: 0, endColumn: 6 })
    let open = (): void => {}
    const held = new Promise<void>((resolve) => (open = resolve))
    const read = vi.fn(async (call: { range: { startRow: number; endRow: number } }) => {
      await held
      const cells = []
      for (let row = call.range.startRow; row <= call.range.endRow; row += 1) {
        cells.push({ row, column: 0, value: `file-A${row + 1}` })
      }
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
        indexedThroughRow: 399,
        indexingComplete: true,
      }
    })
    vi.stubGlobal('desktopApi', { readWorkbookRange: read })
    const done = m.apply(
      planFromOps(
        [...first, { op: 'clear_range', sheetId: SHEET_ID, range: 'A51:G400' }],
        m.workbook,
        'clear',
      ),
    )
    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    return {
      finish: async () => {
        open()
        const outcome = await done
        expect(outcome).toMatchObject({ ok: true })
        m.port.applied(outcome)
      },
    }
  }

  it('keeps what the person typed before a waiting apply wrote, and takes the apply back', async () => {
    const m = mind()
    try {
      const point = m.port.captureSnapshot!()
      const apply = await pendingClear(m)
      m.worksheet.getRange('Z1').setValue('typed')
      await apply.finish()
      expect(m.undoDepth()).toBe(2)

      await m.port.undo!(point)
      expect(m.undoDepth()).toBe(1)
      expect(m.cell('Z1')).toBe('typed')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps what the person typed between two writes of one apply, which then has no undo', async () => {
    const m = mind()
    try {
      const point = m.port.captureSnapshot!()
      const apply = await pendingClear(m, [
        { op: 'merge_cells', sheetId: SHEET_ID, range: 'X1:Y1' },
      ])
      expect(m.undoDepth()).toBe(1)
      m.worksheet.getRange('Z1').setValue('typed')
      await apply.finish()
      expect(m.undoDepth()).toBe(3)

      expect(m.port.undoable!(point)).toBe(false)
      await expect(m.port.undo!(point)).rejects.toThrow()
      // the person's own undo goes back through the same steps, each one whole
      await m.univerAPI.undo()
      expect(m.cell('Z1')).toBe('typed')
      await m.univerAPI.undo()
      expect(m.cell('Z1')).toBeNull()
      expect(m.worksheet.getRange('X1:Y1').isMerged()).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('offers no undo for an apply that also set up the page, which the stack does not hold', async () => {
    const m = mind()
    const point = m.port.captureSnapshot!()
    m.port.applied(
      await m.apply(
        planFromOps(
          [
            { op: 'set_page_setup', sheetId: SHEET_ID, orientation: 'landscape' },
            { op: 'set_cell', sheetId: SHEET_ID, address: 'A1', value: 1 },
          ],
          m.workbook,
          'landscape',
        ),
      ),
    )

    await expect(m.port.undo!(point)).rejects.toThrow()
    expect(m.port.undoable!(point)).toBe(false)
    expect(m.cell('A1')).toBe(1)
    expect(m.state.editJournal.pageSetup.get(SHEET_ID)).toEqual({ orientation: 'landscape' })
  })
})
