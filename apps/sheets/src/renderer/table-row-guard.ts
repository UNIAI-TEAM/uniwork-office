/**
 * Row and range actions over Excel tables, answered the way desktop Excel
 * answers them: what Excel does is done here and can be saved, what Excel
 * refuses is refused at the action instead of failing the next save (UNI-3433).
 */
import type { IRange } from '@univerjs/core'
import { parseRange } from '@genoffice/xlsx-gateway/domain/cell-address'
import { moveTableRows, tableDataRows } from '@genoffice/xlsx-gateway/gateway/table-rows'
import {
  StructuralShiftError,
  shiftTableArea,
  type StructuralOp,
  type TableBands,
} from '@genoffice/xlsx-gateway/gateway/xlsx-structure'

import type { WorkbookFile } from '../shared/desktop-api'
import { resolveDuplicateSource, tableEditFor, toSwapSpans } from './edit-journal'
import { fileTableId } from './file-tables'
import type { StringKey } from './i18n/locale'
import { areasIntersect, originalFileTableName, optionsOfTableAdd } from './table-design'
import { lazySheetMeta, type LazyWorkbookState } from './univer-state'
import { fileRangeToScreenRanges } from './view-transform'

export interface RowSpan {
  readonly start: number
  readonly end: number
}

/// Excel deletes only the visible rows of a filtered selection; past this many
/// separate runs one grid command is used instead of one per run.
const MAX_ROW_RUNS = 900

type FileTable = WorkbookFile['sheets'][number]['tables'][number]

interface PlacedTable {
  readonly table: FileTable
  readonly sheetId: string
  readonly index: number
}

/// The file's own tables of a sheet, or of the sheet it was copied from, where
/// this session's row and column edits left them.
function placedFileTables(state: LazyWorkbookState, sheetId: string): PlacedTable[] {
  let meta = lazySheetMeta(state, sheetId)
  if (meta === undefined) {
    const copied = resolveDuplicateSource(state.editJournal, sheetId)
    meta = copied === undefined ? undefined : lazySheetMeta(state, copied)
  }
  const ops = state.editJournal.structuralOps.get(sheetId) ?? []
  return (meta?.tables ?? []).flatMap((table, index) => {
    const placed = ops.length === 0 ? table : shiftedTable(table, ops)
    return placed && meta ? [{ table: placed, sheetId: meta.id, index }] : []
  })
}

function shiftedTable(table: FileTable, ops: readonly StructuralOp[]): FileTable | null {
  try {
    const area = shiftTableArea(bandsOf(table), ops)
    if (area === null) return null
    const { startRow, endRow, startColumn, endColumn, totalsRows } = area
    return {
      ...table,
      range: { startRow, endRow, startColumn, endColumn },
      totalsRowCount: totalsRows,
    }
  } catch (error) {
    if (error instanceof StructuralShiftError) return null
    throw error
  }
}

function bandsOf(table: FileTable): TableBands {
  return {
    ...table.range,
    headerRows: table.headerRowCount,
    totalsRows: table.totalsRowCount ?? 0,
  }
}

export function fileTablesOnScreen(state: LazyWorkbookState, sheetId: string): FileTable[] {
  return placedFileTables(state, sheetId).map((placed) => placed.table)
}

/// The rows the grid gives each file table it knows: all but the totals.
export function gridTablesOnScreen(
  state: LazyWorkbookState,
  sheetId: string,
): { readonly tableId: string; readonly range: IRange }[] {
  return placedFileTables(state, sheetId).map(({ table, index }) => ({
    tableId: fileTableId(sheetId, index),
    range: { ...table.range, endRow: tableDataRows(bandsOf(table)).end },
  }))
}

/// The sheet's tables where they sit on screen now, header and totals rows
/// included.
export function tablesOnScreen(state: LazyWorkbookState, sheetId: string): TableBands[] {
  const tables: TableBands[] = []
  for (const { table, sheetId: fileSheetId, index } of placedFileTables(state, sheetId)) {
    const name = originalFileTableName(state, fileSheetId, index, table)
    if (tableEditFor(state.editJournal, fileSheetId, name)?.remove) continue
    tables.push(bandsOf(table))
  }
  for (const add of state.editJournal.tableAdds) {
    if (add.sheetId !== sheetId) continue
    const options = optionsOfTableAdd(add)
    tables.push({
      ...add.area,
      headerRows: options.headerRow ? 1 : 0,
      totalsRows: options.totalsRow ? 1 : 0,
    })
  }
  return tables
}

export type TableRowDeletePlan =
  /// One plain delete of the whole selection.
  | { readonly kind: 'plain' }
  | { readonly kind: 'refuse'; readonly messageKey: StringKey }
  | {
      readonly kind: 'steps'
      /// Rows to delete, bottom first.
      readonly deletes: readonly RowSpan[]
      /// Excel never empties a table: its first data row stays, blank.
      readonly blank: IRange | null
      /// Nothing of the table goes but that row's content; Excel refuses when
      /// it is blank already.
      readonly lastRow: boolean
    }

export function planTableRowDelete(
  tables: readonly TableBands[],
  rows: RowSpan,
  isHidden: (row: number) => boolean = () => false,
): TableRowDeletePlan {
  const touched = tables.filter((table) => overlaps(table, rows))
  if (touched.length === 0) return { kind: 'plain' }
  let runs = visibleRuns(rows, isHidden)
  if (runs.length === 0) return { kind: 'plain' }
  let blank: IRange | null = null
  let lastRow = false
  for (const table of touched) {
    const outcome = deleteRuns(table, runs)
    if (outcome === 'header-deleted') {
      return { kind: 'refuse', messageKey: 'appTableHeaderDelete' }
    }
    if (outcome !== 'no-data-rows') continue
    if (touched.some((other) => other !== table && overlaps(other, rowsOf(table)))) {
      return { kind: 'refuse', messageKey: 'appTableSideBySide' }
    }
    const { start: kept, end } = tableDataRows(table)
    lastRow = kept === end && !(table.totalsRows > 0 && rows.end > end)
    blank = {
      startRow: kept,
      endRow: kept,
      startColumn: table.startColumn,
      endColumn: table.endColumn,
    }
  }
  if (runs.length > MAX_ROW_RUNS) return { kind: 'refuse', messageKey: 'appTableTooManyRuns' }
  if (blank !== null) runs = cutRow(runs, blank.startRow)
  // The grid shortens a table by the whole deleted span, rows below included.
  for (const table of touched) runs = splitAfter(runs, tableDataRows(table).end)
  const [only] = runs
  if (blank === null && runs.length === 1 && only?.start === rows.start && only.end === rows.end) {
    return { kind: 'plain' }
  }
  return { kind: 'steps', deletes: [...runs].reverse(), blank, lastRow }
}

/// Where the tables are after `count` rows move from `index` to before
/// `before`, or why not. Excel lets one table land inside another and dissolves
/// it; that is refused here.
export function moveTables(
  tables: readonly TableBands[],
  index: number,
  count: number,
  before: number,
): { readonly tables: readonly TableBands[] } | { readonly refusal: StringKey } {
  const moved: TableBands[] = []
  for (const table of tables) {
    const outcome = moveTableRows(table, index, count, before)
    if ('refusal' in outcome) return { refusal: 'appTableMoveRows' }
    if (outcome.table) moved.push({ ...table, ...outcome.table })
  }
  const collide = moved.some((table, at) =>
    moved.slice(at + 1).some((other) => areasIntersect(table, other)),
  )
  return collide ? { refusal: 'appTableMoveRows' } : { tables: moved }
}

/// The start columns of the tables this move adds rows to: undoing it after a
/// save takes them out again. Undefined when the move is not one Excel does.
export function tablesJoinedByMove(
  tables: readonly TableBands[],
  move: { readonly index: number; readonly count: number; readonly before: number },
): number[] | undefined {
  const outcome = moveTables(tables, move.index, move.count, move.before)
  if ('refusal' in outcome) return undefined
  const size = (table: TableBands | undefined): number =>
    table ? table.endRow - table.startRow : 0
  return outcome.tables
    .filter((table, at) => size(table) > size(tables[at]))
    .map((table) => table.startColumn)
}

/// The start columns of the tables a row delete leaves shorter: undoing it
/// after a save gives them their rows back.
export function tablesShortenedByDelete(tables: readonly TableBands[], rows: RowSpan): number[] {
  return tables
    .filter(
      (table) => overlaps(table, rows) && (rows.start > table.startRow || rows.end < table.endRow),
    )
    .map((table) => table.startColumn)
}

const arrayRanges = new WeakMap<object, Map<string, Map<string, IRange>>>()

/// Notes the file's array formulas as the sheet loads.
export function recordArrayRanges(
  state: LazyWorkbookState,
  sheetId: string,
  cells: readonly { readonly arrayRef?: string | undefined }[],
): void {
  for (const { arrayRef } of cells) {
    if (!arrayRef) continue
    const range = parseRange(arrayRef)
    const sheets = arrayRanges.get(state) ?? new Map<string, Map<string, IRange>>()
    arrayRanges.set(state, sheets)
    const ranges = sheets.get(sheetId) ?? new Map<string, IRange>()
    sheets.set(sheetId, ranges)
    ranges.set(arrayRef, range)
  }
}

/// Excel refuses to move part of an array formula's rows, or rows into them.
export function moveSplitsArray(
  state: LazyWorkbookState,
  sheetId: string,
  move: { readonly index: number; readonly count: number; readonly before: number },
): boolean {
  const ops = state.editJournal.structuralOps.get(sheetId) ?? []
  const { first, second } = toSwapSpans(move)
  // A sheet copied this session carries its source's array formulas.
  const source = resolveDuplicateSource(state.editJournal, sheetId) ?? sheetId
  return [...(arrayRanges.get(state)?.get(source)?.values() ?? [])]
    .flatMap((range) => fileRangeToScreenRanges(ops, range))
    .some(
      ({ startRow, endRow }) =>
        endRow >= first.start &&
        startRow <= second.end &&
        !(startRow >= first.start && endRow <= first.end) &&
        !(startRow >= second.start && endRow <= second.end),
    )
}

/// A sheet filter may sit inside a table, never across its edge.
export function filterCrossesTable(tables: readonly TableBands[], range: IRange): boolean {
  return tables.some((table) => areasIntersect(table, range) && !contains(table, range))
}

/// A filter that starts in a table ends above the table's totals row.
export function clipToTableData(tables: readonly TableBands[], range: IRange): IRange {
  const { startRow, startColumn } = range
  const table = tables.find((candidate) =>
    contains(candidate, { startRow, startColumn, endRow: startRow, endColumn: startColumn }),
  )
  return table ? { ...range, endRow: Math.min(range.endRow, tableDataRows(table).end) } : range
}

/// The range the Filter button takes when the selection is inside a table:
/// the whole table, without its totals row.
export function tableFilterRange(tables: readonly TableBands[], selection: IRange): IRange | null {
  const table = tables.find((candidate) => contains(candidate, selection))
  if (table === undefined || table.headerRows === 0) return null
  return {
    startRow: table.startRow,
    endRow: table.endRow - table.totalsRows,
    startColumn: table.startColumn,
    endColumn: table.endColumn,
  }
}

function overlaps(table: TableBands, rows: RowSpan): boolean {
  return table.startRow <= rows.end && rows.start <= table.endRow
}

function rowsOf(table: TableBands): RowSpan {
  return { start: table.startRow, end: table.endRow }
}

function contains(table: TableBands, range: IRange): boolean {
  return (
    range.startRow >= table.startRow &&
    range.endRow <= table.endRow &&
    range.startColumn >= table.startColumn &&
    range.endColumn <= table.endColumn
  )
}

function visibleRuns(rows: RowSpan, isHidden: (row: number) => boolean): RowSpan[] {
  const runs: RowSpan[] = []
  let start: number | null = null
  for (let row = rows.start; row <= rows.end; row += 1) {
    if (isHidden(row)) {
      if (start !== null) runs.push({ start, end: row - 1 })
      start = null
    } else start ??= row
  }
  if (start !== null) runs.push({ start, end: rows.end })
  return runs
}

/// What is left of a table once every run is deleted.
function deleteRuns(
  table: TableBands,
  runs: readonly RowSpan[],
): 'kept' | 'gone' | 'header-deleted' | 'no-data-rows' {
  const deletes = (row: number): boolean => runs.some((run) => row >= run.start && row <= run.end)
  const data = tableDataRows(table)
  const all = (start: number, end: number): boolean => {
    let next = start
    for (const run of runs) if (run.start <= next && run.end >= next) next = run.end + 1
    return next > end
  }
  if (all(table.startRow, table.endRow)) return 'gone'
  for (let row = table.startRow; row < data.start; row += 1) {
    if (deletes(row)) return 'header-deleted'
  }
  return data.start <= data.end && all(data.start, data.end) ? 'no-data-rows' : 'kept'
}

function cutRow(runs: readonly RowSpan[], row: number): RowSpan[] {
  return runs.flatMap((run) =>
    row < run.start || row > run.end
      ? [run]
      : [
          { start: run.start, end: row - 1 },
          { start: row + 1, end: run.end },
        ].filter((part) => part.start <= part.end),
  )
}

function splitAfter(runs: readonly RowSpan[], row: number): RowSpan[] {
  return runs.flatMap((run) =>
    row < run.start || row >= run.end
      ? [run]
      : [
          { start: run.start, end: row },
          { start: row + 1, end: run.end },
        ],
  )
}
