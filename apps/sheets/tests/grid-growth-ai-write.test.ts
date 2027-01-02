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
  ICommandService,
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
import { UniverDataValidationPlugin } from '@univerjs/data-validation'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import '@univerjs/engine-formula/facade'
import { UniverSheetsConditionalFormattingPlugin } from '@univerjs/sheets-conditional-formatting'
import '@univerjs/sheets-conditional-formatting/facade'
import { UniverSheetsDataValidationPlugin } from '@univerjs/sheets-data-validation'
import '@univerjs/sheets-data-validation/facade'
import { UniverSheetsFilterPlugin } from '@univerjs/sheets-filter'
import '@univerjs/sheets-filter/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import { UniverSheetsTablePlugin } from '@univerjs/sheets-table'
import JSZip from 'jszip'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
import { executeWorkbookTool, type SheetsSkillDeps } from '../src/renderer/ai/tools'
import { anchorTileExpansion } from '../src/renderer/clipboard-anchor-tile'
import { ROW_COLUMN_MUTATIONS } from '../src/renderer/app-constants'
import { applyDataTable } from '../src/renderer/data-table'
import {
  bulkConstantFillValueAt,
  createEditJournal,
  recordNotePicture,
  recordRemoveNumfmt,
  recordSetNumfmt,
  recordSetRangeValues,
  recordTableAdd,
  recordVisualAdd,
  toSaveEdits,
} from '../src/renderer/edit-journal'
import { t } from '../src/renderer/i18n/locale'
import { applyChangePlan, planFromOps, type OpExecutorContext } from '../src/renderer/op-executor'
import type { PivotActionContext } from '../src/renderer/pivot-actions'
import { handleTableDesignCommand } from '../src/renderer/table-design-actions'
import { sheetsHint } from '../src/renderer/sheets-keymap'
import { UNPROTECTED_SHEET } from '../src/renderer/sheet-protection'
import { proposeOperations, type PlanContext } from '../src/renderer/plan-operations'
import {
  installJournalSuppressionUndoFilter,
  journalSuppression,
  type LazyWorkbookState,
  type UniverRuntime,
} from '../src/renderer/univer-state'
import { ServerAnchorStore } from '../src/renderer/server-comments/anchor-store'
import { refusedDuringChange, runRowDelete, runRowMove } from '../src/renderer/table-row-actions'
import { beginUndoBatch, changeRunning, UNDOABLE_OPS } from '../src/renderer/undo-batch'
import { consumePendingUndoCarry, undoStackItems } from '../src/renderer/undo-carry'
import {
  applyExternalLinkValues,
  loadWorkbookSkeleton,
  MINIMUM_SHEET_COLUMN_COUNT,
} from '../src/renderer/univer-sync'
import { handleInsertScreenshot, type VisualActionContext } from '../src/renderer/visual-actions'
import {
  applyChartEdit,
  applyShapeEdit,
  queueChartDataSync,
  type VisualSyncContext,
} from '../src/renderer/visual-edit-sync'
import { buildStructureFixture } from './fixture-builder'

const UNIT_ID = 'sgrid-w2-unit'
const SHEET_ID = 'sgrid-w2-sheet'
const SHEET_NAME = 'Data'

function bootWorkbook(
  rowCount = 1000,
  columnCount = 26,
  fileExtent: { rowCount: number; columnCount: number } = { rowCount: 10, columnCount: 7 },
  /** with the formula engine, filters, conditional formats and validations of the real app */
  full = false,
) {
  const univer = new Univer({
    logLevel: LogLevel.SILENT,
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
  })
  univer.registerPlugin(UniverRenderEnginePlugin)
  if (full) univer.registerPlugin(UniverFormulaEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  if (full) {
    univer.registerPlugin(UniverSheetsFormulaPlugin)
    univer.registerPlugin(UniverSheetsFilterPlugin)
    univer.registerPlugin(UniverDataValidationPlugin)
    univer.registerPlugin(UniverSheetsDataValidationPlugin)
    univer.registerPlugin(UniverSheetsConditionalFormattingPlugin)
    univer.registerPlugin(UniverSheetsTablePlugin)
  }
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
      incompleteRuns: new Set(),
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
    clearStack: () => undoRedoService.clearUndoRedo(UNIT_ID),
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

describe('UNI-3062: undo of a Mind turn', () => {
  afterEach(() => vi.unstubAllGlobals())

  /** the Mind's port over the real tool, the real apply and the real undo stack */
  const reads = { fail: false }
  function mind(...boot: Parameters<typeof bootWorkbook>) {
    installJournalSuppressionUndoFilter()
    const book = bootWorkbook(...boot)
    journalGrid(book)
    const said: string[] = []
    book.execCtx.setMessage = (message) => said.push(message)
    const deps = {
      getActiveSheetInfo: () => ({
        mode: 'lazy',
        sheetId: SHEET_ID,
        sheetName: SHEET_NAME,
        knownAddresses: [],
        sheets: [{ id: SHEET_ID, name: SHEET_NAME }],
      }),
      readCells: () => {
        if (reads.fail) throw new Error('the grid is gone')
        return {}
      },
      proposeOperations: (operations: readonly WorkbookOperation[]) => {
        const plan = planFromOps(operations, book.workbook, 'test')
        return { ok: true, plan, applied: applyChangePlan(plan, book.execCtx, { mind: true }) }
      },
    } as unknown as SheetsSkillDeps
    const port = createSheetsMindPort(
      {
        id: 's',
        systemPrompt: '',
        tools: [],
        executeTool: (call) => executeWorkbookTool(call, deps),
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
    const run = async (...operations: WorkbookOperation[]) =>
      port.skill.executeTool(
        { id: 'c', name: 'propose_operations', input: { operations, summary: 'test' } },
        new AbortController().signal,
      )
    const write = (address: string, value: number) =>
      run({ op: 'set_cell', sheetId: SHEET_ID, address, value })
    const cell = (address: string) => book.worksheet.getRange(address).getValue()
    return { ...book, port, run, write, cell, said }
  }

  const rows = (from: number, to: number) => ({
    cells: Array.from({ length: to - from + 1 }, (_, at) => ({
      row: from + at,
      column: 0,
      value: `file-A${from + at + 1}`,
    })),
    rows: [],
    merges: [],
    hyperlinks: [],
    conditionalRules: [],
    dataValidations: [],
    rowBreaks: [],
    colBreaks: [],
    protectedRanges: [],
    indexedThroughRow: to,
    indexingComplete: true,
  })

  /** a large clear of rows that are not loaded yet: it waits for the first read until the end */
  async function pendingClear(m: ReturnType<typeof mind>, first: WorkbookOperation[] = []) {
    m.state.flags.preloadComplete = false
    Object.assign(m.state.file.sheets[0]!, { rowCount: 400, columnCount: 7 })
    m.state.loadedRanges.set(SHEET_ID, { startRow: 0, endRow: 49, startColumn: 0, endColumn: 6 })
    let open = (): void => {}
    let fail = (_: Error): void => {}
    const held = new Promise<void>((resolve, reject) => {
      open = resolve
      fail = reject
    })
    const read = vi.fn(async (call: { range: { startRow: number; endRow: number } }) => {
      await held
      return rows(call.range.startRow, call.range.endRow)
    })
    vi.stubGlobal('desktopApi', { readWorkbookRange: read })
    const done = m.run(...first, { op: 'clear_range', sheetId: SHEET_ID, range: 'A51:G400' })
    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    return {
      finish: async () => {
        open()
        const execution = await done
        expect(execution.isError).toBeFalsy()
        return execution
      },
      fail: async () => {
        fail(new Error('no connection'))
        const execution = await done
        expect(execution.isError).toBe(true)
        return execution
      },
    }
  }

  /** neither way back may be named to the model */
  const expectNoWayBack = (output: string) => {
    expect(output).not.toMatch(/\[Undo\]/)
    expect(output).not.toContain(sheetsHint('sheets-07'))
  }

  it('takes back every apply of a turn', async () => {
    const m = mind()
    const point = m.port.captureSnapshot!()
    expectNoWayBack((await m.write('A1', 1)).output)
    await m.write('B1', 2)

    expect(m.port.undoable!(point)).toBe(true)
    await m.port.undo!(point)
    expect([m.cell('A1'), m.cell('B1')]).toEqual([null, null])
  })

  it('a readback that throws leaves the turn changed, with no undo and its first point', async () => {
    const m = mind(1000, 26, { rowCount: 10, columnCount: 7 }, true)
    const point = m.port.captureSnapshot!()
    reads.fail = true
    const failed = await m.run({
      op: 'set_formula',
      sheetId: SHEET_ID,
      address: 'A1',
      formula: '=1+1',
    })
    reads.fail = false
    expect(m.worksheet.getRange('A1').getFormula()).toBe('=1+1')
    expect(failed).toMatchObject({ isError: true, mutated: true })
    expect(failed.output).toContain('the workbook has changed')
    expect(failed.output).toContain('the grid is gone')
    expectNoWayBack(failed.output)

    expect((await m.write('B1', 2)).isError).toBeFalsy()
    expect(m.port.undoable!(point)).toBe(false)
    await expect(m.port.undo!(point)).rejects.toThrow()
  })

  it('refuses once the person typed after an apply, and leaves both', async () => {
    const m = mind()
    const point = m.port.captureSnapshot!()
    await m.write('A1', 1)
    m.worksheet.getRange('B1').setValue(2)

    await expect(m.port.undo!(point)).rejects.toThrow()
    expect([m.cell('A1'), m.cell('B1')]).toEqual([1, 2])
  })

  describe('A: offered only when it is proven', () => {
    it('offers it for the ops that write values, formulas and formats alone', () => {
      expect([...UNDOABLE_OPS].sort()).toEqual([
        'clear_cell',
        'clear_range',
        'convert_to_values',
        'copy_range',
        'fill_range',
        'find_replace',
        'format_range',
        'set_cell',
        'set_formula',
        'set_range',
        'sort_range',
      ])
    })

    const on = { sheetId: SHEET_ID }
    const table = {
      sheetId: SHEET_ID,
      name: 'Sales',
      area: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 },
      columnNames: ['k', 'n'],
      bandedRows: true,
    }
    const samples: Partial<Record<WorkbookOperation['op'], { op: object; before?: object[] }>> = {
      set_cell: { op: { address: 'A1', value: 9 } },
      set_formula: { op: { address: 'C1', formula: '=A1' } },
      clear_cell: { op: { address: 'A2' } },
      set_range: { op: { range: 'A1:B1', values: [[1, 2]] } },
      clear_range: { op: { range: 'A1:C900' } },
      fill_range: { op: { source: 'A2:B2', target: 'A3:B9' } },
      copy_range: { op: { source: 'A1:B4', target: 'D1' } },
      convert_to_values: {
        op: { range: 'C1:C2' },
        before: [{ op: 'set_formula', address: 'C1', formula: '=B2' }],
      },
      insert_rows: { op: { row: 2, count: 2 } },
      delete_rows: { op: { row: 2, count: 2 } },
      insert_cols: { op: { column: 'B', count: 1 } },
      delete_cols: { op: { column: 'A', count: 1 } },
      add_sheet: { op: { name: 'New' } },
      rename_sheet: { op: { name: 'Renamed' } },
      duplicate_sheet: { op: {} },
      set_sheet_hidden: { op: { hidden: true }, before: [{ op: 'add_sheet', name: 'Other' }] },
      move_sheet: { op: { position: 2 }, before: [{ op: 'add_sheet', name: 'Other' }] },
      merge_cells: { op: { range: 'D1:E2' } },
      unmerge_cells: {
        op: { range: 'D1:E2' },
        before: [{ op: 'merge_cells', range: 'D1:E2' }],
      },
      set_row_height: { op: { row: 2, count: 1, heightPoints: 40 } },
      set_col_width: { op: { column: 'B', count: 1, widthPx: 200 } },
      set_rows_hidden: { op: { row: 2, count: 1, hidden: true } },
      set_cols_hidden: { op: { column: 'B', count: 1, hidden: true } },
      format_range: { op: { range: 'A1:B2', format: { bold: true, fillColor: '#FFEECC' } } },
      sort_range: { op: { range: 'A2:B4', byColumn: 'B', order: 'desc' } },
      find_replace: { op: { range: 'A1:B4', find: 'x', replace: 'q' } },
      set_freeze: { op: { rows: 1, columns: 0 } },
      add_defined_name: { op: { name: 'Total', ref: 'Data!$A$1' } },
      delete_defined_name: {
        op: { name: 'Total' },
        before: [{ op: 'add_defined_name', name: 'Total', ref: 'Data!$A$1' }],
      },
      set_filter: { op: { range: 'A1:B4' } },
      clear_filter: { op: {}, before: [{ op: 'set_filter', range: 'A1:B4' }] },
      set_filter_criteria: {
        op: { column: 'A', values: ['x'] },
        before: [{ op: 'set_filter', range: 'A1:B4' }],
      },
      add_conditional_format: {
        op: { range: 'A1:B4', rule: { kind: 'dataBar' } },
      },
      clear_conditional_formats: {
        op: {},
        before: [{ op: 'add_conditional_format', range: 'A1:B4', rule: { kind: 'dataBar' } }],
      },
      set_data_validation: {
        op: { range: 'A1:B4', validation: { kind: 'numberBetween', min: 1, max: 2 } },
      },
      add_shape: { op: { shapeType: 'rect', anchorCell: 'D4' } },
      add_chart: { op: { chartType: 'column', dataRange: 'A1:B4', anchorCell: 'D4' } },
      edit_chart: { op: { chartPath: 'added-chart-1', title: 'New', sheetId: undefined } },
      add_image: { op: { path: PNG, anchorCell: 'A2', placement: 'inCell' } },
      delete_visual: { op: { visualId: 'added-chart-1' } },
    }

    /** a workbook with a little of everything, and the sample's own preparation done */
    async function prepared(name: string, sample: { op: object; before?: object[] }) {
      const m = mind(1000, 26, { rowCount: 10, columnCount: 7 }, true)
      withVisuals(m)
      m.worksheet.getRange('A1:B4').setValues([
        ['k', 'n'],
        ['x', 3],
        ['y', 1],
        ['z', 2],
      ])
      const as = (op: object) =>
        JSON.parse(JSON.stringify({ op: name, ...on, ...op })) as WorkbookOperation
      for (const op of sample.before ?? []) await m.run(as(op))
      return { m, op: as(sample.op) }
    }
    const offered = (name: string) => UNDOABLE_OPS.has(name as WorkbookOperation['op'])

    it('takes an op for undoable only with a test of its undo', () => {
      expect(Object.keys(samples).filter(offered).sort()).toEqual([...UNDOABLE_OPS].sort())
    })

    it.each(Object.entries(samples).filter(([name]) => offered(name)))(
      'takes %s back whole in its one undo',
      async (name, sample) => {
        const { m, op } = await prepared(name, sample)
        const book = () => content(m)
        const before = book()
        const depth = m.undoDepth()
        const point = m.port.captureSnapshot!()

        const { output, isError } = await m.run(op)
        expect([output, isError]).toEqual([expect.stringContaining('Auto-applied'), undefined])
        expect(book()).not.toEqual(before)
        expect(m.undoDepth()).toBe(depth + 1)
        expect(m.port.undoable!(point)).toBe(true)
        await m.port.undo!(point)
        expect(book()).toEqual(before)
      },
    )

    it.each(Object.entries(samples).filter(([name]) => !offered(name)))(
      'offers none for %s',
      async (name, sample) => {
        const { m, op } = await prepared(name, sample)
        const point = m.port.captureSnapshot!()
        const { output, isError } = await m.run(op)
        expect([output, isError]).toEqual([expect.stringContaining('Auto-applied'), undefined])
        expectNoWayBack(output)
        expect(m.port.undoable!(point)).toBe(false)
        const depth = m.undoDepth()
        await expect(m.port.undo!(point)).rejects.toThrow()
        expect(m.undoDepth()).toBe(depth)
      },
    )

    it.each<[string, WorkbookOperation]>([
      ['row', { op: 'delete_rows', ...on, row: 2, count: 1 }],
      ['column', { op: 'delete_cols', ...on, column: 'A', count: 1 }],
    ])(
      'offers none for the %s a server comment was anchored in, which undo does not give back',
      async (_, op) => {
        const m = mind()
        m.worksheet.getRange('A2').setValue('kept')
        // what the app does with the grid's mutations
        const anchors = new ServerAnchorStore()
        anchors.track(
          [{ id: 'c1', anchor: { format: 'xlsx', v: 1, sheet: SHEET_NAME, range: 'A2' } }],
          [{ id: SHEET_ID, name: SHEET_NAME }],
        )
        m.runtime.univer
          .__getInjector()
          .get(ICommandService)
          .onCommandExecuted(({ id, params }) => {
            const change = ROW_COLUMN_MUTATIONS[id]
            if (!change) return
            const { range } = params as { range: Record<string, number> }
            const [from, to] =
              change.axis === 'row'
                ? [range.startRow!, range.endRow!]
                : [range.startColumn!, range.endColumn!]
            anchors.applyStructuralOp(SHEET_ID, {
              kind: change.kind,
              index: from,
              count: to - from + 1,
            })
          })
        const point = m.port.captureSnapshot!()
        await m.run(op)
        expect(m.port.undoable!(point)).toBe(false)
        await expect(m.port.undo!(point)).rejects.toThrow()

        // the person's own undo: the cell is back, the comment is not
        await m.univerAPI.undo()
        expect(m.cell('A2')).toBe('kept')
        expect(anchors.locationOf('c1')).toBeNull()
      },
    )

    it('offers none once the person edited between two applies of the turn', async () => {
      const m = mind()
      const point = m.port.captureSnapshot!()
      await m.write('A1', 1)
      expect(m.port.undoable!(point)).toBe(true)
      m.worksheet.getRange('B1').setValue('typed')
      expect(m.port.undoable!(point)).toBe(false)
      const { output } = await m.write('C1', 3)

      expectNoWayBack(output)
      expect(m.port.undoable!(point)).toBe(false)
      await expect(m.port.undo!(point)).rejects.toThrow()
      expect([m.cell('A1'), m.cell('B1'), m.cell('C1')]).toEqual([1, 'typed', 3])
    })

    it('promises no undo when the person edits while the formula is read back', async () => {
      const m = mind(1000, 26, { rowCount: 10, columnCount: 7 }, true)
      const point = m.port.captureSnapshot!()
      const call = m.run({ op: 'set_formula', ...on, address: 'A1', formula: '=1+1' })
      await vi.waitFor(() => expect(m.undoDepth()).toBe(1), { interval: 0 })
      expect(m.port.undoable!(point)).toBe(false)
      m.worksheet.getRange('B1').setValue('typed')

      expectNoWayBack((await call).output)
      expect(m.port.undoable!(point)).toBe(false)
      await expect(m.port.undo!(point)).rejects.toThrow()
      expect(m.cell('B1')).toBe('typed')
    })

    it('offers none for an earlier turn once a later one set up the page', async () => {
      const m = mind()
      const first = m.port.captureSnapshot!()
      await m.write('A1', 1)
      expect(m.port.undoable!(first)).toBe(true)
      await m.run({ op: 'set_page_setup', ...on, orientation: 'landscape' })
      expect(m.port.undoable!(first)).toBe(false)
      await expect(m.port.undo!(first)).rejects.toThrow()
      expect(m.cell('A1')).toBe(1)
    })

    it.each<[string, WorkbookOperation]>([
      ['page setup', { op: 'set_page_setup', ...on, orientation: 'landscape' }],
      ['protection', { op: 'protect_sheet', ...on, protected: true }],
      ['a sparkline', { op: 'add_sparkline', ...on, type: 'line', dataRange: 'A1:B2' }],
      ['a deleted table', { op: 'delete_table', ...on, tableName: 'Sales' }],
    ])('offers none with %s, which the stack does not hold', async (_, op) => {
      const m = mind()
      recordTableAdd(m.state.editJournal, table)
      const point = m.port.captureSnapshot!()
      const execution = await m.run(op, { op: 'set_cell', ...on, address: 'A1', value: 1 })
      // it would draw the sparkline, which takes the app's own plugins
      clearTimeout(m.execCtx.sparklineTimerRef.current ?? undefined)
      expect(execution.isError).toBeFalsy()
      expect(m.cell('A1')).toBe(1)

      expectNoWayBack(execution.output)
      expect(m.port.undoable!(point)).toBe(false)
      await expect(m.port.undo!(point)).rejects.toThrow()
      expect(m.cell('A1')).toBe(1)
    })

    it('offers none while an apply is still at work, however the turn ended', async () => {
      const m = mind()
      const point = m.port.captureSnapshot!()
      await m.write('A1', 1)
      const apply = await pendingClear(m)
      expect(m.port.undoable!(point)).toBe(false)
      await apply.finish()
      expect(m.port.undoable!(point)).toBe(true)
    })

    it('offers none when the person took the entry off the stack meanwhile', async () => {
      const m = mind()
      const point = m.port.captureSnapshot!()
      const apply = await pendingClear(m, [
        { op: 'merge_cells', sheetId: SHEET_ID, range: 'X1:Y1' },
      ])
      await m.univerAPI.undo()
      await apply.finish()
      expect(m.port.undoable!(point)).toBe(false)
    })
  })

  describe('B: one owner of a batch', () => {
    it('refuses a second batch and leaves the open one as it was', async () => {
      const m = mind()
      const batch = beginUndoBatch(m.runtime)
      m.worksheet.getRange('A1').setValue(1)
      expect(() => beginUndoBatch(m.runtime)).toThrow()
      m.worksheet.getRange('B1').setValue(2)
      batch.settle()
      expect(m.undoDepth()).toBe(1)
      beginUndoBatch(m.runtime).settle()
    })

    it('keeps what the person typed before a waiting apply wrote, and takes the apply back', async () => {
      const m = mind()
      const point = m.port.captureSnapshot!()
      const apply = await pendingClear(m)
      m.worksheet.getRange('Z1').setValue('typed')
      await apply.finish()
      expect(m.undoDepth()).toBe(2)

      await m.port.undo!(point)
      expect(m.undoDepth()).toBe(1)
      expect(m.cell('Z1')).toBe('typed')
    })

    it('keeps what the person typed between two writes of one apply, which then has no undo', async () => {
      const m = mind()
      const point = m.port.captureSnapshot!()
      const apply = await pendingClear(m, [
        { op: 'merge_cells', sheetId: SHEET_ID, range: 'X1:Y1' },
      ])
      expect(m.undoDepth()).toBe(1)
      m.worksheet.getRange('Z1').setValue('typed')
      expectNoWayBack((await apply.finish()).output)
      expect(m.undoDepth()).toBe(3)

      expect(m.port.undoable!(point)).toBe(false)
      await expect(m.port.undo!(point)).rejects.toThrow()
      // the person's own undo goes back through the same steps, each one whole
      await m.univerAPI.undo()
      expect(m.cell('Z1')).toBe('typed')
      await m.univerAPI.undo()
      expect(m.cell('Z1')).toBeNull()
      expect(m.worksheet.getRange('X1:Y1').isMerged()).toBe(true)
    })

    it('what the person types while a Data Table calculates keeps an undo of its own', async () => {
      const m = mind(1000, 26, { rowCount: 10, columnCount: 7 }, true)
      m.worksheet.getRange('K1').setValue(1)
      m.worksheet.getRange('N1').setFormula('=K1*2')
      m.worksheet.getRange('M2').setValue(5)
      const before = m.undoDepth()
      const made = applyDataTable(m.runtime, {
        tableRange: 'M1:N2',
        rowInputCell: null,
        columnInputCell: 'K1',
      })
      await vi.waitFor(() => expect(m.cell('K1')).toBe(5), { interval: 0 })
      m.worksheet.getRange('Z1').setValue('typed')
      await made
      expect(m.undoDepth()).toBe(before + 2)
      await m.univerAPI.undo()
      expect([m.cell('N2'), m.cell('Z1')]).toEqual([null, 'typed'])
      await m.univerAPI.undo()
      expect(m.cell('Z1')).toBeNull()
    }, 20_000)

    /** what an action of the person's on rows needs of the app */
    const person = (m: ReturnType<typeof mind>) => ({
      runtime: m.runtime,
      lazyWorkbookRef: m.execCtx.lazyWorkbookRef,
      setMessage: m.execCtx.setMessage,
      refuse: vi.fn(),
    })
    const row5 = {
      kind: 'steps',
      deletes: [{ start: 4, end: 4 }],
      blank: null,
      lastRow: false,
    } as const
    const rowRange = (row: number) => ({
      startRow: row,
      endRow: row,
      startColumn: 0,
      endColumn: 25,
      rangeType: RANGE_TYPE.ROW,
    })
    const moveOfRow5 = { range: rowRange(4), fromRange: rowRange(4), toRange: rowRange(1) }

    it.each<[string, (m: ReturnType<typeof mind>, ctx: ReturnType<typeof person>) => unknown]>([
      ['the delete of a table row', (m, ctx) => runRowDelete(ctx, m.worksheet, row5)],
      [
        'the move of a row',
        (m, ctx) => runRowMove(ctx, m.workbook, moveOfRow5, { formulas: new Map(), merges: [] }),
      ],
      ['a row inserted in the grid', (m) => m.worksheet.insertRowsBefore(1, 1)],
      ['a row deleted in the grid', (m) => m.worksheet.deleteRows(4, 1)],
      ['a column deleted in the grid', (m) => m.worksheet.deleteColumns(0, 1)],
    ])('refuses %s while an apply waits, and never does it later', async (_, act) => {
      const m = mind(1000, 26, { rowCount: 10, columnCount: 7 }, true)
      m.worksheet.getRange('Z5').setValue('row 5')
      const ctx = person(m)
      m.univerAPI.addEvent(m.univerAPI.Event.BeforeCommandExecute, (event) => {
        refusedDuringChange(event, ctx.refuse)
      })
      const apply = await pendingClear(m)
      void act(m, ctx)
      expect(ctx.refuse.mock.calls).toEqual([['appChangeRunning']])
      await apply.finish()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(m.cell('Z5')).toBe('row 5')
      expect(m.worksheet.getMaxColumns()).toBe(26)
      // what the person typed, and the clear
      expect(m.undoDepth()).toBe(2)

      // the apply is over, and Mind may be thinking: nothing holds the sheet
      await act(m, ctx)
      expect(ctx.refuse).toHaveBeenCalledOnce()
      await vi.waitFor(() => expect(m.undoDepth()).toBe(3))
    })

    it('refuses the same from the ribbon with a line, and never does it later', async () => {
      const m = mind()
      m.worksheet.getRange('Z5').setValue('row 5')
      const plan = planFromOps(
        [{ op: 'delete_rows', sheetId: SHEET_ID, row: 5, count: 1 }],
        m.workbook,
        'ribbon',
      )
      const click = () => applyChangePlan(plan, m.execCtx, { userFacing: true })
      const apply = await pendingClear(m)
      await expect(click()).resolves.toEqual({ ok: false, reason: t('appChangeRunning') })
      expect(m.said.at(-1)).toBe(t('appChangeRunning'))
      await apply.finish()
      expect(m.cell('Z5')).toBe('row 5')
      await expect(click()).resolves.toMatchObject({ ok: true })
      expect(m.cell('Z5')).toBeNull()
    })

    it('refuses a Data Table meanwhile, and leaves the apply its own batch', async () => {
      const m = mind(1000, 26, { rowCount: 10, columnCount: 7 }, true)
      m.worksheet.getRange('K1').setValue(1)
      m.worksheet.getRange('N1').setFormula('=K1*2')
      m.worksheet.getRange('M2').setValue(5)
      const point = m.port.captureSnapshot!()
      const apply = await pendingClear(m)
      const table = { tableRange: 'M1:N2', rowInputCell: null, columnInputCell: 'K1' }
      await expect(applyDataTable(m.runtime, table)).rejects.toThrow(t('appChangeRunning'))
      await apply.finish()
      expect(m.cell('N2')).toBeNull()
      expect(m.port.undoable!(point)).toBe(true)
    })

    it('holds nothing between two calls of a turn', async () => {
      const m = mind()
      const call = m.write('A1', 1)
      expect(changeRunning()).toBe(true)
      await call
      expect(changeRunning()).toBe(false)
    })

    it('keeps nothing of a batch that is over', async () => {
      const m = mind()
      setFlagsFromString('--expose-gc')
      const gc = runInNewContext('gc') as () => void
      const entry = await (async () => {
        await m.write('A1', 1)
        return new WeakRef(undoStackItems(m.runtime).at(-1)!)
      })()
      m.clearStack()
      await vi.waitFor(() => {
        gc()
        expect(entry.deref() === undefined).toBe(true)
      })
    })
  })

  describe('D: none once anyone else wrote to the workbook', () => {
    type Mind = ReturnType<typeof mind>
    const on = { sheetId: SHEET_ID }
    const full = () => mind(1000, 26, { rowCount: 10, columnCount: 7 }, true)

    const tableDesign = (m: Mind, command: string) =>
      handleTableDesignCommand(
        {
          univerRef: { current: m.runtime },
          lazyWorkbookRef: m.execCtx.lazyWorkbookRef,
          setMessage: (message) => m.said.push(message),
          setPendingEdits: () => {},
          refreshSelection: () => {},
        },
        command,
      )

    /** an action of the person's that waits for its rows to load, until `finish` */
    function lateTable(m: Mind, command: string) {
      m.state.flags.preloadComplete = false
      m.state.loadedRanges.clear()
      let open = (): void => {}
      const held = new Promise<void>((resolve) => (open = resolve))
      const read = vi.fn(async (call: { range: { startRow: number; endRow: number } }) => {
        await held
        return { ...rows(call.range.startRow, call.range.endRow), cells: [] }
      })
      vi.stubGlobal('desktopApi', { readWorkbookRange: read })
      tableDesign(m, command)
      expect(read).toHaveBeenCalled()
      return open
    }
    const table = {
      ...on,
      name: 'Sales',
      area: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 },
      columnNames: ['k', 'n'],
      bandedRows: true,
    }

    /** what starts before the turn writes, and how it ends after that */
    const others: [string, (m: Mind) => () => unknown][] = [
      ['a cell of the person', (m) => () => m.worksheet.getRange('K1').setValue('typed')],
      [
        'a picture that arrives late',
        (m) => () => handleInsertScreenshot(m.execCtx.visualContext(), PNG, 10, 10),
      ],
      [
        'a chart',
        (m) => () =>
          applyChangePlan(
            planFromOps(
              [{ op: 'add_chart', ...on, chartType: 'column', dataRange: 'A1:B4' }],
              m.workbook,
              'ribbon',
            ),
            m.execCtx,
            { userFacing: true },
          ),
      ],
      [
        'a table made late',
        (m) => {
          const open = lateTable(m, 'table-create:D1:E4:1')
          return async () => {
            open()
            await vi.waitFor(() => expect(m.said).toContain(t('appTableCreated')))
            expect(m.state.editJournal.tableAdds).toHaveLength(1)
          }
        },
      ],
      [
        'the totals row of a table, made late',
        (m) => {
          recordTableAdd(m.state.editJournal, table)
          m.worksheet.getRange('A1').activate()
          const open = lateTable(m, 'table-option:totalsRow:1')
          return async () => {
            open()
            await vi.waitFor(() =>
              expect(m.state.editJournal.tableAdds[0]).toMatchObject({ totalsRow: true }),
            )
          }
        },
      ],
      [
        'another style of a table, which the undo stack does not hold',
        (m) => {
          recordTableAdd(m.state.editJournal, table)
          m.worksheet.getRange('A1').activate()
          return () => tableDesign(m, 'table-option:firstColumn:1')
        },
      ],
      [
        'the picture of a note',
        (m) => () =>
          recordNotePicture(m.state.editJournal, { ...on, row: 9, column: 9, picture: null }),
      ],
      [
        'the values of a changed link source',
        (m) => () =>
          applyExternalLinkValues(m.state, m.runtime, {
            cells: [
              { sheet: SHEET_NAME, row: 9, column: 9, kind: 'number', number: 2, formatted: '2' },
            ] as never,
          }),
      ],
      [
        'a save that builds the undo stack again',
        (m) => () => consumePendingUndoCarry(m.runtime, UNIT_ID),
      ],
    ]

    it.each(others)('%s takes the button away, and Ctrl+Z still works', async (_, act) => {
      const m = full()
      withVisuals(m)
      m.worksheet.getRange('A1:B4').setValues([
        ['k', 'n'],
        ['x', 3],
        ['y', 1],
        ['z', 2],
      ])
      m.worksheet.getRange('A1').activate()
      const finish = act(m)
      const point = m.port.captureSnapshot!()
      await m.write('G1', 1)
      const depth = m.undoDepth()
      expect(m.port.undoable!(point)).toBe(true)

      await finish()
      expect(m.port.undoable!(point)).toBe(false)
      await expect(m.port.undo!(point)).rejects.toThrow()
      expect(m.cell('G1')).toBe(1)

      // the person goes back themselves: theirs first, and the button does not return
      while (m.undoDepth() > depth) await m.univerAPI.undo()
      expect(m.cell('G1')).toBe(1)
      expect(m.port.undoable!(point)).toBe(false)
      await m.univerAPI.undo()
      expect(m.cell('G1')).toBeNull()
    })

    it('an undo and a redo of the person take it away', async () => {
      const m = mind()
      const point = m.port.captureSnapshot!()
      await m.write('A1', 1)
      await m.univerAPI.undo()
      expect(m.port.undoable!(point)).toBe(false)
      await m.univerAPI.redo()
      expect(m.cell('A1')).toBe(1)
      expect(m.port.undoable!(point)).toBe(false)
      await m.univerAPI.undo()
      expect(m.cell('A1')).toBeNull()
    })

    it('what the person typed between two writes of an apply, and took back, takes it away', async () => {
      const m = mind()
      const point = m.port.captureSnapshot!()
      const apply = await pendingClear(m, [
        { op: 'fill_range', ...on, source: 'K1:L1', target: 'K2:L3' },
      ])
      expect(m.undoDepth()).toBe(1)
      m.worksheet.getRange('Z1').setValue('typed')
      await m.univerAPI.undo()
      await apply.finish()
      expect(m.undoDepth()).toBe(1)
      expect(m.port.undoable!(point)).toBe(false)
      await m.univerAPI.undo()
      expect(m.undoDepth()).toBe(0)
    })

    it('leaves the button of an earlier turn when Mind takes a later one back', async () => {
      const m = mind()
      const first = m.port.captureSnapshot!()
      await m.write('A1', 1)
      const second = m.port.captureSnapshot!()
      await m.write('B1', 2)
      await m.port.undo!(second)
      expect(m.port.undoable!(first)).toBe(true)
      await m.port.undo!(first)
      expect([m.cell('A1'), m.cell('B1')]).toEqual([null, null])
    })

    it('keeps the button when a chart takes over what the turn wrote', async () => {
      const m = full()
      withVisuals(m)
      const values = () => m.state.editJournal.visualAdds.at(-1)?.chart?.series[0]?.values
      recordVisualAdd(m.state.editJournal, {
        ...m.state.editJournal.visualAdds[0]!,
        id: 'added-chart-2',
        chart: {
          chartTypes: ['barChart'],
          title: '',
          series: [{ name: 's', categories: [], values: [0], valuesRef: `'${SHEET_NAME}'!$A$1` }],
        },
      })
      const sync = {
        ...m.execCtx.visualContext(),
        chartSyncRef: { current: { timer: null, dirty: new Map(), pending: new Map() } },
      } as unknown as VisualSyncContext
      const cell = { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }
      const point = m.port.captureSnapshot!()
      await m.write('A1', 7)
      queueChartDataSync(sync, SHEET_ID, cell)
      await vi.waitFor(() => expect(values()).toEqual([7]), 2000)

      expect(m.port.undoable!(point)).toBe(true)
      await m.port.undo!(point)
      queueChartDataSync(sync, SHEET_ID, cell)
      await vi.waitFor(() => expect(values()).toEqual([0]), 2000)
    })

    it('keeps the button once the results of a formula and the rows of the sheet have come', async () => {
      const m = full()
      const point = m.port.captureSnapshot!()
      await m.run(
        { op: 'set_cell', ...on, address: 'A1', value: 2 },
        { op: 'set_formula', ...on, address: 'B1', formula: '=A1*2' },
        { op: 'format_range', ...on, range: 'A1:B1', format: { wrapText: true, fontSize: 30 } },
      )
      await vi.waitFor(() => expect(m.cell('B1')).toBe(4))
      await new Promise((resolve) => setTimeout(resolve, 200))
      journalSuppression.active = true
      m.worksheet.getRange('A9').setValue('loaded')
      journalSuppression.active = false
      expect(m.port.undoable!(point)).toBe(true)
      await m.port.undo!(point)
      expect([m.cell('A1'), m.cell('B1')]).toEqual([null, null])
    })
  })

  describe('C: what was written is known chunk by chunk', () => {
    it('a clear whose second read fails is partly applied, and keeps the turn its undo point', async () => {
      const m = mind(15_000, 26, { rowCount: 15_000, columnCount: 10 })
      m.state.flags.preloadComplete = false
      m.state.loadedRanges.clear()
      m.worksheet.getRange('A9000').setValue('there')
      const read = vi.fn(async (call: { range: { startRow: number; endRow: number } }) => {
        if (call.range.endRow >= 10_000) throw new Error('no connection')
        return rows(call.range.startRow, call.range.endRow)
      })
      vi.stubGlobal('desktopApi', { readWorkbookRange: read })
      const point = m.port.captureSnapshot!()
      const execution = await m.run({
        op: 'clear_range',
        sheetId: SHEET_ID,
        range: 'A1:J15000',
      })

      expect(m.cell('A9000')).toBeNull()
      expect(execution).toMatchObject({ isError: true, mutated: true })
      expect(execution.output).toContain('MID-BATCH')
      expect(execution.output).not.toContain('UNCHANGED')
      expectNoWayBack(execution.output)
      expect(m.port.undoable!(point)).toBe(false)
    }, 30_000)

    it('a link in the journal counts as written when the cell then takes no style', async () => {
      const m = mind()
      const proto = Object.getPrototypeOf(m.worksheet.getRange('A1')) as { setValue(): void }
      const setValue = vi.spyOn(proto, 'setValue').mockImplementation(() => {
        throw new Error('the cell is gone')
      })
      const execution = await m.run({
        op: 'set_hyperlink',
        sheetId: SHEET_ID,
        address: 'A1',
        target: 'https://example.com',
      })
      setValue.mockRestore()
      expect(m.state.editJournal.hyperlinks.get(SHEET_ID)?.size).toBe(1)
      expect(execution).toMatchObject({ isError: true, mutated: true })
      expect(execution.output).not.toContain('UNCHANGED')
      expectNoWayBack(execution.output)
    })

    it('a constant fill in the journal counts as written when its undo cannot be kept', async () => {
      const m = mind()
      m.worksheet.getRange('A1').setValue('CONST')
      const fills = m.state.editJournal.bulkConstantFills
      const injector = m.runtime.univer.__getInjector()
      vi.spyOn(m.runtime.univer, '__getInjector').mockImplementation(() => {
        if (fills.size > 0) throw new Error('no undo service')
        return injector
      })
      const point = m.port.captureSnapshot!()
      const execution = await m.run({
        op: 'fill_range',
        sheetId: SHEET_ID,
        source: 'A1',
        target: 'B1:B900',
      })
      expect(fills.size).toBe(1)
      expect(execution).toMatchObject({ isError: true, mutated: true })
      expect(execution.output).not.toContain('UNCHANGED')
      vi.restoreAllMocks()
      expect(m.port.undoable!(point)).toBe(false)
    })

    it('a merge of one cell before a failed read wrote nothing, and says so', async () => {
      const m = mind()
      const point = m.port.captureSnapshot!()
      const apply = await pendingClear(m, [
        { op: 'merge_cells', sheetId: SHEET_ID, range: 'X1:X1' },
      ])
      const execution = await apply.fail()
      expect(execution.mutated).toBe(false)
      expect(execution.output).toContain('UNCHANGED')
      expect(m.undoDepth()).toBe(0)
      expect(m.port.undoable!(point)).toBeUndefined()
    })

    it('a constant fill counts as written when the op after it fails', async () => {
      const m = mind()
      m.worksheet.getRange('A1').setValue('CONST')
      vi.stubGlobal('desktopApi', {
        readWorkbookRange: async (call: { range: { startRow: number; endRow: number } }) =>
          rows(call.range.startRow, call.range.endRow),
      })
      const execution = await m.run(
        { op: 'fill_range', sheetId: SHEET_ID, source: 'A1', target: 'B1:B900' },
        { op: 'delete_visual', visualId: 'gone' } as WorkbookOperation,
      )
      expect(execution).toMatchObject({ isError: true, mutated: true })
      expect(execution.output).not.toContain('UNCHANGED')
    })
  })
})

/** the cells and number formats the grid changes reach the edit journal, as App.tsx has it */
function journalGrid({ runtime, state }: ReturnType<typeof bootWorkbook>): void {
  runtime.univerAPI.addEvent(runtime.univerAPI.Event.CommandExecuted, (event) => {
    const options = event.options as { fromFormula?: boolean } | undefined
    if (journalSuppression.active || options?.fromFormula) return
    const params = event.params as { subUnitId?: string; cellValue?: unknown } | undefined
    if (!params?.subUnitId) return
    if (event.id === 'sheet.mutation.set-range-values')
      recordSetRangeValues(state.editJournal, params.subUnitId, params.cellValue)
    else if (event.id === 'sheet.mutation.set.numfmt')
      recordSetNumfmt(state.editJournal, params.subUnitId, params)
    else if (event.id === 'sheet.mutation.remove.numfmt')
      recordRemoveNumfmt(state.editJournal, params.subUnitId, params)
  })
}

/** a chart in the journal, and what the visual ops need of the app */
function withVisuals(book: ReturnType<typeof bootWorkbook>): void {
  const { runtime, state, execCtx } = book
  recordVisualAdd(state.editJournal, {
    id: 'added-chart-1',
    sheetId: SHEET_ID,
    kind: 'chart',
    anchor: {
      fromRow: 0,
      fromColumn: 5,
      fromRowOffset: 0,
      fromColumnOffset: 0,
      toRow: 9,
      toColumn: 9,
      toRowOffset: 0,
      toColumnOffset: 0,
    },
    chart: { chartTypes: ['barChart'], title: 'Old', series: [] },
  })
  const ctx = {
    univerRef: { current: runtime },
    lazyWorkbookRef: { current: state },
    visualInstallTimerRef: { current: null },
    setMessage: () => {},
    setPendingEdits: () => {},
    refreshLazyVisuals: () => {},
    refreshCellImages: () => {},
  }
  execCtx.visualContext = () => ctx as unknown as VisualActionContext
  const sync = ctx as unknown as VisualSyncContext
  execCtx.chartEditRef = { current: (chart, edit) => applyChartEdit(sync, chart, edit) }
  execCtx.shapeEditRef = { current: (visual, changes) => applyShapeEdit(sync, visual, changes) }
  vi.stubGlobal('desktopApi', { fetchImage: async () => ({ base64: PNG.split(',')[1] }) })
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 1
      naturalHeight = 1
      onload = (): void => {}
      set src(_: string) {
        queueMicrotask(() => this.onload())
      }
    },
  )
}

const PNG = 'data:image/png;base64,iVBORw0KGgo='

/** what the workbook holds, without what says nothing: the style pool and empty leftovers */
function content({ workbook, state }: ReturnType<typeof bootWorkbook>): unknown {
  const { styles: _, resources = [], ...saved } = workbook.save()
  return prune({
    ...saved,
    resources: resources.map(({ name, data }) => ({ name, data: data ? JSON.parse(data) : {} })),
    visuals: state.editJournal.visualAdds,
    pictures: state.editJournal.cellImageAdds,
  })
}

/** drops empty cells and objects, and the flag that says a line is not hidden */
function prune(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value ?? undefined
  if (Array.isArray(value)) return value.length > 0 ? value.map(prune) : undefined
  const kept = Object.entries(value)
    .filter(([key, item]) => !(key === 'hd' && item === 0))
    .map(([key, item]) => [key, prune(item)])
    .filter(([, item]) => item !== undefined)
  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}
