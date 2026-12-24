/**
 * When a table gets wider, Univer puts the new column before the last one, and
 * when its left edge moves it counts from the edge of the sheet. A name like
 * `Sales[Qty]` then reads the cells of another column. Give the table its
 * columns by their place on the sheet, new ones named by their header cell.
 */
import { TableManager } from '@univerjs/sheets-table'

import type { UniverRuntime } from './univer-state'

const fixed = new WeakSet<TableManager>()

/// Univer has its table manager only once a workbook is there, so this runs at
/// each open.
export function installTableColumnsFix(runtime: Pick<UniverRuntime, 'univer'>): void {
  const manager = runtime.univer.__getInjector().get(TableManager)
  if (fixed.has(manager)) return
  fixed.add(manager)
  const update = manager.updateTableRange.bind(manager)
  manager.updateTableRange = (unitId, tableId, config) => {
    const table = manager.getTableById(unitId, tableId)
    if (!table) return
    const old = table.getRange()
    const { newRange } = config
    if (old.startColumn === newRange.startColumn && old.endColumn === newRange.endColumn) {
      update(unitId, tableId, config)
      return
    }
    const { columns } = table.getTableInfo()
    const headers = manager.getColumnHeader(unitId, table.getSubunitId(), newRange)
    const next = headers.map((displayName, index) => {
      const column = newRange.startColumn + index
      return (
        columns[column - old.startColumn] ?? {
          ...columns[0]!,
          id: `${tableId}-col-at-${column}`,
          displayName,
        }
      )
    })
    table.setColumns(next)
    // The columns are right already; the rest of the update stays Univer's.
    const own = { insertColumn: table.insertColumn, removeColumn: table.removeColumn }
    Object.assign(table, { insertColumn: () => undefined, removeColumn: () => undefined })
    try {
      update(unitId, tableId, config)
    } finally {
      Object.assign(table, own)
    }
  }
}
