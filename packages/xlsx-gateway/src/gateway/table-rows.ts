/// What a whole-row delete or move does to an Excel table, taken from Excel
/// itself: shared by the save, which replays the operations against the table
/// part, and by the editor, which refuses at the action what Excel refuses.
/// Rows are 0-based and inclusive.

export interface TableRows {
  readonly startRow: number
  readonly endRow: number
  readonly headerRows: number
  readonly totalsRows: number
}

export type TableRowRefusal =
  /// Header rows removed while part of the table stays.
  | 'header-deleted'
  /// Every data row removed while the header or totals row stays.
  | 'no-data-rows'
  /// The header row leaves its place, or rows land above it.
  | 'header-moved'
  | 'totals-moved'
  /// Data rows would leave the table, or be mixed with outside rows.
  | 'data-moved-out'

export type TableRowOutcome =
  { readonly table: TableRows | null } | { readonly refusal: TableRowRefusal }

function overlapCount(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart) + 1)
}

export function tableDataRows(table: TableRows): { start: number; end: number } {
  return { start: table.startRow + table.headerRows, end: table.endRow - table.totalsRows }
}

/// Deleting every row of a table deletes the table; deleting its totals row
/// turns the totals off. `table: null` is a deleted table.
export function deleteTableRows(table: TableRows, start: number, end: number): TableRowOutcome {
  if (start <= table.startRow && end >= table.endRow) return { table: null }
  const data = tableDataRows(table)
  if (overlapCount(start, end, table.startRow, data.start - 1) > 0) {
    return { refusal: 'header-deleted' }
  }
  const dataCount = data.end - data.start + 1
  const dataDeleted = overlapCount(start, end, data.start, data.end)
  if (dataDeleted > 0 && dataDeleted === dataCount) return { refusal: 'no-data-rows' }
  const totalsDeleted = overlapCount(start, end, data.end + 1, table.endRow)
  const above = overlapCount(start, end, 0, table.startRow - 1)
  return {
    table: {
      ...table,
      startRow: table.startRow - above,
      endRow: table.endRow - above - dataDeleted - totalsDeleted,
      totalsRows: table.totalsRows - totalsDeleted,
    },
  }
}

/// Moves `count` rows from `index` to before the row `before`. Data rows may
/// change places, a table moves whole, and an outside row dropped between the
/// table's rows joins it.
export function moveTableRows(
  table: TableRows,
  index: number,
  count: number,
  before: number,
): TableRowOutcome {
  const last = index + count - 1
  const data = tableDataRows(table)
  const taken = overlapCount(index, last, table.startRow, table.endRow)
  const size = table.endRow - table.startRow + 1
  // Where the table sits once the moved rows are lifted out, then put back.
  const place = (rowsInside: number): TableRowOutcome => {
    const lifted = table.startRow - overlapCount(index, last, 0, table.startRow - 1)
    const landing = before > last ? before - count : before
    const startRow = landing <= lifted ? lifted + count : lifted
    return { table: { ...table, startRow, endRow: startRow + size + rowsInside - 1 } }
  }
  if (taken === size) {
    const landing = before > last ? before - count : before
    const startRow = landing + (table.startRow - index)
    return { table: { ...table, startRow, endRow: startRow + size - 1 } }
  }
  if (taken === 0) {
    const joins = before > table.startRow && before <= table.endRow
    if (!joins) return place(0)
    return before < data.start ? { refusal: 'header-moved' } : place(count)
  }
  if (overlapCount(index, last, table.startRow, data.start - 1) > 0) {
    return { refusal: 'header-moved' }
  }
  if (overlapCount(index, last, data.end + 1, table.endRow) > 0) return { refusal: 'totals-moved' }
  if (taken < count || before < data.start || before > data.end + 1) {
    return { refusal: 'data-moved-out' }
  }
  return { table }
}

/// Undoing a move saved earlier: rows that joined the table leave it again.
export function undoTableRowMove(
  table: TableRows,
  index: number,
  count: number,
  before: number,
): TableRowOutcome {
  const lifted = deleteTableRows(table, index, index + count - 1)
  if ('refusal' in lifted || lifted.table === null) return lifted
  const { startRow, endRow } = lifted.table
  const landing = before > index ? before - count : before
  return {
    table: {
      ...lifted.table,
      startRow: landing <= startRow ? startRow + count : startRow,
      endRow: landing <= endRow ? endRow + count : endRow,
    },
  }
}
