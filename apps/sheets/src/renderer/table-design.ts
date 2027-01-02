import { columnLabel } from '@genoffice/xlsx-gateway/domain/cell-address'
import {
  shiftTableArea,
  StructuralShiftError,
  type TableBands,
} from '@genoffice/xlsx-gateway/gateway/xlsx-structure'

import type { WorkbookFile, WorkbookTableAdd, WorkbookTableEdit } from '../shared/desktop-api'
import { columnNamesAfter, tableEditFor, tableSinceResize } from './edit-journal'
import { cutUtf16Units } from './file-tables'
import { expandContiguousRegion, type TableRegion } from './table-actions'
import type { LazyWorkbookState } from './univer-state'

/// Pure Table Design rules shared by the ribbon echo, the actions and tests.

type FileTable = WorkbookFile['sheets'][number]['tables'][number]

/// Where a file table sits after the session's resizes and row and column
/// changes; null once it is deleted. `onSheetId` is a copy of its sheet. Throws for changes the save refuses too.
export function placeFileTable(
  state: LazyWorkbookState,
  sheetId: string,
  index: number,
  table: FileTable,
  onSheetId = sheetId,
): FileTable | null {
  const name = originalFileTableName(state, sheetId, index, table)
  const { area, ops } = tableSinceResize(state.editJournal, onSheetId, name)
  if (ops.length === 0) return area === undefined ? table : { ...table, range: area }
  let bands: TableBands = {
    ...(area ?? table.range),
    headerRows: table.headerRowCount,
    totalsRows: table.totalsRowCount ?? 0,
  }
  let columns = table.columns
  for (const op of ops) {
    columns &&= columnNamesAfter(bands, columns, op)
    const shifted = shiftTableArea(bands, [op])
    if (shifted === null) return null
    bands = shifted
  }
  const { startRow, endRow, startColumn, endColumn, totalsRows } = bands
  return {
    ...table,
    range: { startRow, endRow, startColumn, endColumn },
    totalsRowCount: totalsRows,
    ...(columns === undefined ? {} : { columns }),
  }
}

export interface LiveFileTable {
  readonly index: number
  /// The table as it is on screen.
  readonly table: FileTable
  /// The workbook's own entry, whose place is that of the last resize.
  readonly stored: FileTable
  readonly originalName: string
  readonly edit: WorkbookTableEdit | undefined
}

/// Open-time displayName of every file table, by `${sheetId}:${index}`: the
/// save locates the part by it after an in-session rename.
const originalNames = new WeakMap<LazyWorkbookState, Map<string, string>>()

export function originalFileTableName(
  state: LazyWorkbookState,
  sheetId: string,
  index: number,
  table: FileTable,
): string {
  let names = originalNames.get(state)
  if (!names) {
    names = new Map()
    originalNames.set(state, names)
  }
  const key = `${sheetId}:${index}`
  const known = names.get(key)
  if (known !== undefined) return known
  const name = table.name ?? ''
  names.set(key, name)
  return name
}

export function fileTableArea(table: FileTable): TableRegion {
  return table.range
}

/// File tables on a sheet that are still present after this session's removals
/// and deletes.
export function liveFileTables(state: LazyWorkbookState, sheetId: string): LiveFileTable[] {
  const sheet = state.file.sheets.find((candidate) => candidate.id === sheetId)
  if (!sheet) return []
  const live: LiveFileTable[] = []
  sheet.tables.forEach((table, index) => {
    const originalName = originalFileTableName(state, sheetId, index, table)
    const edit = tableEditFor(state.editJournal, sheetId, originalName)
    if (edit?.remove) return
    let placed: FileTable | null
    try {
      placed = placeFileTable(state, sheetId, index, table)
    } catch (error) {
      if (!(error instanceof StructuralShiftError)) throw error
      placed = table
    }
    if (placed) live.push({ index, table: placed, stored: table, originalName, edit })
  })
  return live
}

export interface TableStyleOptionFlags {
  readonly headerRow: boolean
  readonly totalsRow: boolean
  readonly bandedRows: boolean
  readonly bandedColumns: boolean
  readonly firstColumn: boolean
  readonly lastColumn: boolean
  readonly filterButton: boolean
}

export type TableOptionKey = keyof TableStyleOptionFlags

export const TABLE_OPTION_KEYS: readonly TableOptionKey[] = [
  'headerRow',
  'totalsRow',
  'bandedRows',
  'firstColumn',
  'lastColumn',
  'bandedColumns',
  'filterButton',
]

export function optionsOfTableAdd(add: WorkbookTableAdd): TableStyleOptionFlags {
  return {
    headerRow: add.headerRow ?? true,
    totalsRow: add.totalsRow ?? false,
    bandedRows: add.bandedRows,
    bandedColumns: add.bandedColumns ?? false,
    firstColumn: add.firstColumn ?? false,
    lastColumn: add.lastColumn ?? false,
    filterButton: add.filterButton ?? true,
  }
}

/// The data rows of a table added this session: the first one's sheet row, 0-based.
export function tableAddDataRows(add: WorkbookTableAdd): { start: number; count: number } {
  const { headerRow, totalsRow } = optionsOfTableAdd(add)
  const start = add.area.startRow + (headerRow ? 1 : 0)
  return { start, count: add.area.endRow - (totalsRow ? 1 : 0) - start + 1 }
}

/// The file part only carries the band counts and stripe flags; the
/// column emphasis and filter-button flags start at Excel's defaults and
/// follow the session's pending edit afterwards.
export function optionsOfFileTable(
  table: FileTable,
  edit: WorkbookTableEdit | undefined,
): TableStyleOptionFlags {
  return {
    headerRow: table.headerRowCount > 0,
    totalsRow: (table.totalsRowCount ?? 0) > 0,
    bandedRows: table.showRowStripes,
    bandedColumns: table.showColumnStripes,
    firstColumn: edit?.firstColumn ?? false,
    lastColumn: edit?.lastColumn ?? false,
    filterButton: edit?.filterButton ?? true,
  }
}

export { isValidDefinedName as isValidTableName } from '@genoffice/xlsx-gateway/gateway/xlsx-defined-names'

export function areaToA1(area: TableRegion): string {
  return (
    `${columnLabel(area.startColumn)}${area.startRow + 1}` +
    `:${columnLabel(area.endColumn)}${area.endRow + 1}`
  )
}

export function areasIntersect(a: TableRegion, b: TableRegion): boolean {
  return (
    a.startRow <= b.endRow &&
    b.startRow <= a.endRow &&
    a.startColumn <= b.endColumn &&
    b.startColumn <= a.endColumn
  )
}

export function containsCell(area: TableRegion, row: number, column: number): boolean {
  return (
    row >= area.startRow &&
    row <= area.endRow &&
    column >= area.startColumn &&
    column <= area.endColumn
  )
}

/// Ctrl+T on a single cell takes the contiguous data block around it (Excel's
/// CurrentRegion); a multi-cell selection is used as drawn.
export function resolveCreateTableRange(
  selection: TableRegion,
  hasValue: (row: number, column: number) => boolean,
  last: { row: number; column: number },
): TableRegion {
  const single =
    selection.startRow === selection.endRow && selection.startColumn === selection.endColumn
  if (!single) return selection
  return (
    expandContiguousRegion(
      hasValue,
      { row: selection.startRow, column: selection.startColumn },
      last,
    ) ?? selection
  )
}

/// Trim and truncate a table header / column label for Excel's 255-unit limit.
export function truncateTableHeader(raw: string, maxUnits = 255): string {
  const text = raw.trim()
  return text.slice(0, cutUtf16Units(text, maxUnits))
}

/// Header texts → unique column names: blanks become ColumnN, repeats take a
/// numeric suffix (case-insensitive, like Excel).
export function uniqueColumnNames(headers: readonly unknown[], width = headers.length): string[] {
  // A suffix also counts toward the header limit. Never end on half a surrogate pair.
  const clip = (s: string, length: number) =>
    s
      .slice(0, length)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd()
  const used = new Set<string>()
  const next = new Map<string, number>()
  return Array.from({ length: width }, (_, i) => {
    const base = clip(String(headers[i] ?? '').trim(), 255) || `Column${i + 1}`
    let name = base
    const key = base.toLowerCase()
    if (used.has(key)) {
      let suffix = next.get(key) ?? 2
      do {
        const number = String(suffix++)
        name = clip(base, 255 - number.length) + number
      } while (used.has(name.toLowerCase()))
      next.set(key, suffix)
    }
    used.add(name.toLowerCase())
    return name
  })
}

export type ResizeProblem = 'header-row-moved' | 'no-data-rows' | 'no-overlap'

/// Excel's Resize Table rules: the header row stays put, the new range must
/// overlap the old one and keep at least one data row beside the bands.
export function resizeProblem(
  current: TableRegion,
  next: TableRegion,
  options: Pick<TableStyleOptionFlags, 'headerRow' | 'totalsRow'>,
): ResizeProblem | null {
  if (options.headerRow && next.startRow !== current.startRow) return 'header-row-moved'
  if (!areasIntersect(current, next)) return 'no-overlap'
  const bandRows = (options.headerRow ? 1 : 0) + (options.totalsRow ? 1 : 0)
  if (next.endRow - next.startRow + 1 <= bandRows) return 'no-data-rows'
  return null
}

/// SUBTOTAL function Excel picks for a new totals row: 109 (SUM) over a
/// numeric column, 103 (COUNTA) otherwise.
export function totalsFunctionFor(values: readonly unknown[]): 109 | 103 {
  const filled = values.filter((value) => value !== null && value !== undefined && value !== '')
  if (filled.length === 0) return 103
  return filled.every((value) => typeof value === 'number') ? 109 : 103
}
