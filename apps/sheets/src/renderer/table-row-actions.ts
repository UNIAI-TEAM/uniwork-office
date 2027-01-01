/**
 * Runs the row deletes and moves the grid does not do the way desktop Excel
 * does them (UNI-3433). The rules are in table-row-guard; this is the grid side.
 */
import { ICommandService, IUndoRedoService, type IRange } from '@univerjs/core'
import { SetSheetTableMutation, TableManager } from '@univerjs/preset-sheets-table'
import { moveFormulaRows } from '@genoffice/xlsx-gateway/gateway/xlsx-structure'

import { MOVE_ROWS_COMMAND, SET_RANGE_VALUES_COMMAND } from './app-constants'
import { rowColumnOpCount } from './edit-journal'
import { t, type StringKey } from './i18n/locale'
import { referenceRewrite } from './sheet-protection'
import { areasIntersect } from './table-design'
import {
  fileTablesOnScreen,
  gridTablesOnScreen,
  moveTables,
  planTableRowDelete,
  tablesOnScreen,
  type RowSpan,
  type TableRowDeletePlan,
} from './table-row-guard'
import { beginUndoBatch, inBatchTurn, whileBatchWaits } from './undo-batch'
import {
  lazySheetMeta,
  type ActiveWorkbook,
  type LazyWorkbookState,
  type UniverRuntime,
  type UniverWorksheet,
} from './univer-state'
import { ensureLazyRangeLoaded } from './univer-sync'

type DeleteSteps = Extract<TableRowDeletePlan, { kind: 'steps' }>

export interface RowActionContext {
  readonly runtime: UniverRuntime
  readonly lazyWorkbookRef: { current: LazyWorkbookState | null }
  readonly setMessage: (message: string) => void
  /// A refusal: the action did not happen.
  readonly refuse: (key: StringKey) => void
}

/// While one of these actions runs, its own grid commands pass the gate that
/// started it.
let running = false
export function rowActionRunning(): boolean {
  return running
}

export function planSheetRowDelete(
  state: LazyWorkbookState,
  worksheet: UniverWorksheet,
  rows: RowSpan,
): TableRowDeletePlan {
  const sheet = worksheet.getSheet()
  const sheetId = worksheet.getSheetId()
  // Rows the file's own table filter hides are plain hidden rows to the grid.
  const filtered = fileTablesOnScreen(state, sheetId)
    .filter((table) => table.filterActive)
    .map(({ range }) => ({
      start: Math.max(range.startRow, rows.start),
      end: Math.min(range.endRow, rows.end),
    }))
    .filter(({ start, end }) => start <= end)
  const known = state.flags.preloadComplete
    ? Infinity
    : (state.hiddenRowsCoveredThrough.get(sheetId) ?? -1)
  if (filtered.some(({ end }) => end > known)) {
    return { kind: 'refuse', messageKey: 'appSheetStillIndexing' }
  }
  return planTableRowDelete(
    tablesOnScreen(state, sheetId),
    rows,
    (row) =>
      sheet.getRowFiltered(row) ||
      (filtered.some(({ start, end }) => row >= start && row <= end) && !sheet.getRowVisible(row)),
  )
}

/// Deletes the plan's rows and blanks the row a table keeps. Returns why not
/// when Excel would refuse. The caller owns the undo batch.
export async function deletePlannedRows(
  ctx: Omit<RowActionContext, 'refuse'>,
  worksheet: UniverWorksheet,
  plan: DeleteSteps,
): Promise<StringKey | null> {
  const { blank } = plan
  const state = ctx.lazyWorkbookRef.current
  const sheetId = worksheet.getSheetId()
  if (blank !== null) {
    if (state && !state.flags.preloadComplete && lazySheetMeta(state, sheetId)) {
      const { runtime, lazyWorkbookRef, setMessage } = ctx
      const edits = state.editJournal.structuralOps.get(sheetId)?.length
      const loaded = await whileBatchWaits(
        ensureLazyRangeLoaded(runtime, lazyWorkbookRef, worksheet, blank, setMessage),
      )
      // The plan's rows are elsewhere if other rows went meanwhile.
      if (!loaded || state.editJournal.structuralOps.get(sheetId)?.length !== edits) {
        return 'appSheetStillIndexing'
      }
    }
    if (plan.lastRow && isBlank(worksheet, blank)) return 'appTableLastRow'
  }
  running = true
  try {
    if (blank !== null) {
      rangeOf(worksheet, blank).clearContent()
      // Locked cells of a protected sheet stay, and so do the rows.
      if (!isBlank(worksheet, blank)) return 'appProtectedCellBlocked'
    }
    for (const { start, end } of plan.deletes) worksheet.deleteRows(start, end - start + 1)
    syncGridTables(ctx, worksheet)
  } finally {
    running = false
  }
  return null
}

/// Runs a row action as one undo step once the batches before it are over.
/// Refuses when its rows are elsewhere by then.
function inRowTurn(
  ctx: RowActionContext,
  sheetId: string,
  action: () => Promise<void>,
): Promise<void> {
  const state = ctx.lazyWorkbookRef.current
  const edits = () => rowColumnOpCount(state?.editJournal.structuralOps.get(sheetId) ?? [])
  const asked = edits()
  return inBatchTurn(async () => {
    if (ctx.lazyWorkbookRef.current !== state || edits() !== asked) {
      ctx.refuse('appSheetStillIndexing')
      return
    }
    const batch = beginUndoBatch(ctx.runtime)
    try {
      await action()
    } finally {
      batch.settle()
    }
  }, ctx.setMessage)
}

/// `plan` is made when the delete runs: a table may have changed while it waited.
export function runRowDelete(
  ctx: RowActionContext,
  worksheet: UniverWorksheet,
  rows: RowSpan,
  plan: () => TableRowDeletePlan,
): Promise<void> {
  return inRowTurn(ctx, worksheet.getSheetId(), async () => {
    const now = plan()
    const steps: TableRowDeletePlan =
      now.kind === 'plain' ? { kind: 'steps', deletes: [rows], blank: null, lastRow: false } : now
    const refusal =
      steps.kind === 'steps' ? await deletePlannedRows(ctx, worksheet, steps) : steps.messageKey
    if (refusal !== null) ctx.refuse(refusal)
  })
}

export interface RowMove {
  readonly index: number
  readonly count: number
  readonly before: number
}

interface RowMoveParams {
  readonly fromRange?: IRange
  readonly toRange?: IRange
  readonly range?: IRange
}

/// The rows a move command takes: the selected whole rows it was dragged by.
export function rowMoveOf(params: unknown, worksheet: UniverWorksheet): RowMove | null {
  const { fromRange, toRange, range } = (params ?? {}) as RowMoveParams
  if (!fromRange || !toRange) return null
  const row = fromRange.startRow
  const lastColumn = worksheet.getMaxColumns() - 1
  const selections = range
    ? [range]
    : (worksheet.getSelection()?.getActiveRangeList() ?? []).map((entry) => entry.getRange())
  const moved = selections.find(
    (entry) =>
      entry.startRow <= row &&
      row <= entry.endRow &&
      (range !== undefined || (entry.startColumn <= 0 && entry.endColumn >= lastColumn)),
  )
  if (!moved) return null
  const move = {
    index: moved.startRow,
    count: moved.endRow - moved.startRow + 1,
    before: toRange.startRow,
  }
  return move.before >= move.index && move.before <= move.index + move.count ? null : move
}

/// Formulas over ranges as Excel leaves them after the move, by sheet and by
/// the cell they end up in. The grid gets some of these ranges wrong.
type MovedFormulas = Map<string, { row: number; column: number; formula: string }[]>

export function rangeFormulasAfterMove(
  workbook: ActiveWorkbook,
  sheetId: string,
  move: RowMove,
): MovedFormulas {
  const result: MovedFormulas = new Map()
  const sheetName = workbook.getSheetBySheetId(sheetId)?.getSheetName() ?? ''
  for (const sheet of workbook.getSheets()) {
    const own = sheet.getSheetId() === sheetId
    const cells: { row: number; column: number; formula: string }[] = []
    sheet
      .getSheet()
      .getCellMatrix()
      .forValue((row, column, cell) => {
        if (!cell?.f && !cell?.si) return
        const text = sheet.getRange(row, column).getFormula()
        if (!text.includes(':')) return
        const formula = moveFormulaRows(text, sheetName, { kind: 'move-rows', ...move }, !own)
        cells.push({ row: own ? rowAfterMove(row, move) : row, column, formula })
      })
    if (cells.length > 0) result.set(sheet.getSheetId(), cells)
  }
  return result
}

export interface RowMoveFixes {
  readonly formulas: MovedFormulas
  /// Merges the move would carry into a table; Excel splits them.
  readonly merges: readonly IRange[]
}

/// What the grid leaves different from Excel when it moves these rows; null
/// when nothing is.
export function rowMoveFixes(
  state: LazyWorkbookState,
  workbook: ActiveWorkbook,
  sheetId: string,
  move: RowMove,
): RowMoveFixes | null {
  const formulas = rangeFormulasAfterMove(workbook, sheetId, move)
  const tables = tablesOnScreen(state, sheetId)
  const outcome = moveTables(tables, move.index, move.count, move.before)
  const after = 'refusal' in outcome ? [] : outcome.tables
  const merges = (workbook.getSheetBySheetId(sheetId)?.getSheet().getMergeData() ?? []).filter(
    (merge) => {
      const startRow = rowAfterMove(merge.startRow, move)
      const moved = { ...merge, startRow, endRow: startRow + merge.endRow - merge.startRow }
      return after.some((table) => areasIntersect(table, moved))
    },
  )
  return formulas.size > 0 || tables.length > 0 ? { formulas, merges } : null
}

/// Moves the rows and puts right what the grid left different from Excel, in
/// one undo step.
/// `fixes` are worked out when the move runs: formulas may have changed while it waited.
export function runRowMove(
  ctx: RowActionContext,
  workbook: ActiveWorkbook,
  params: object & { readonly subUnitId?: string },
  fixes: () => RowMoveFixes | null,
): Promise<void> {
  const worksheet =
    params.subUnitId === undefined
      ? workbook.getActiveSheet()
      : workbook.getSheetBySheetId(params.subUnitId)
  return inRowTurn(ctx, worksheet?.getSheetId() ?? '', () =>
    moveRows(ctx, workbook, worksheet, params, fixes()),
  )
}

async function moveRows(
  ctx: RowActionContext,
  workbook: ActiveWorkbook,
  worksheet: UniverWorksheet | null,
  params: object,
  fixes: RowMoveFixes | null,
): Promise<void> {
  const { formulas, merges } = fixes ?? { formulas: new Map() as MovedFormulas, merges: [] }
  running = true
  try {
    if (worksheet) for (const merge of merges) rangeOf(worksheet, merge).breakApart()
    const moved = await ctx.runtime.univerAPI.executeCommand(MOVE_ROWS_COMMAND, params)
    if (moved === false) return
    if (worksheet) syncGridTables(ctx, worksheet)
    referenceRewrite.active = true
    for (const sheet of workbook.getSheets()) {
      const expected = formulas.get(sheet.getSheetId())
      if (!expected) continue
      const wrong = expected.filter(
        ({ row, column, formula }) => sheet.getRange(row, column).getFormula() !== formula,
      )
      if (wrong.length === 0) continue
      const value: Record<number, Record<number, { f: string }>> = {}
      for (const { row, column, formula } of wrong) (value[row] ??= {})[column] = { f: formula }
      const rows = wrong.map((cell) => cell.row)
      const columns = wrong.map((cell) => cell.column)
      const smallest = (list: number[]): number => list.reduce((a, b) => Math.min(a, b))
      const largest = (list: number[]): number => list.reduce((a, b) => Math.max(a, b))
      await ctx.runtime.univerAPI.executeCommand(SET_RANGE_VALUES_COMMAND, {
        unitId: workbook.getId(),
        subUnitId: sheet.getSheetId(),
        range: {
          startRow: smallest(rows),
          endRow: largest(rows),
          startColumn: smallest(columns),
          endColumn: largest(columns),
        },
        value,
      })
    }
  } finally {
    running = false
    referenceRewrite.active = false
  }
}

/// The toast and footer a refused action shows.
export function refuseWith(
  setMessage: (message: string) => void,
  toast: (message: string, kind: 'error') => void,
): (key: StringKey) => void {
  return (key) => {
    const message = t(key)
    setMessage(message)
    toast(message, 'error')
  }
}

/// The grid's own copy of each table: it does not follow moved rows, and one
/// delete over hidden rows shortens it too far.
function syncGridTables(
  ctx: Omit<RowActionContext, 'refuse' | 'setMessage'>,
  worksheet: UniverWorksheet,
): void {
  const state = ctx.lazyWorkbookRef.current
  if (!state) return
  const injector = ctx.runtime.univer.__getInjector()
  const manager = injector.get(TableManager)
  const unitId = worksheet.getSheet().getUnitId()
  const subUnitId = worksheet.getSheetId()
  const step = (tableId: string, newRange: IRange) => ({
    id: SetSheetTableMutation.id,
    params: { unitId, subUnitId, tableId, config: { updateRange: { newRange } } },
  })
  for (const { tableId, range } of gridTablesOnScreen(state, subUnitId)) {
    const old = manager.getTableById(unitId, tableId)?.getRange()
    if (!old || (old.startRow === range.startRow && old.endRow === range.endRow)) continue
    const redo = step(tableId, { ...old, startRow: range.startRow, endRow: range.endRow })
    injector.get(ICommandService).syncExecuteCommand(redo.id, redo.params)
    injector.get(IUndoRedoService).pushUndoRedo({
      unitID: unitId,
      undoMutations: [step(tableId, { ...old })],
      redoMutations: [redo],
    })
  }
}

function rowAfterMove(row: number, { index, count, before }: RowMove): number {
  if (row >= index && row < index + count) {
    return before > index ? before - count + (row - index) : before + (row - index)
  }
  if (before > index) return row >= index + count && row < before ? row - count : row
  return row >= before && row < index ? row + count : row
}

function rangeOf(
  worksheet: UniverWorksheet,
  range: IRange,
): ReturnType<UniverWorksheet['getRange']> {
  return worksheet.getRange(
    range.startRow,
    range.startColumn,
    range.endRow - range.startRow + 1,
    range.endColumn - range.startColumn + 1,
  )
}

function isBlank(worksheet: UniverWorksheet, range: IRange): boolean {
  const cells = rangeOf(worksheet, range)
  return (
    cells
      .getValues()
      .every((line) =>
        line.every((value) => value === null || value === '' || value === undefined),
      ) && cells.getFormulas().every((line) => line.every((formula) => !formula))
  )
}
