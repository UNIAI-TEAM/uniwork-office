/**
 * Univer counts the columns of a table wrongly when its range changes: a wider
 * table gets the new column before the last one, and a column inserted before
 * the table takes one away. A name like `Sales[Qty]` then reads the cells of
 * another column. A table that moves with the sheet keeps its columns; a table
 * that is resized gets them by their place, new ones named by their header.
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
    // The columns are right already; the rest of the update stays Univer's.
    const own = { insertColumn: table.insertColumn, removeColumn: table.removeColumn }
    Object.assign(table, { insertColumn: () => undefined, removeColumn: () => undefined })
    try {
      update(unitId, tableId, config)
    } finally {
      Object.assign(table, own)
    }
  }

  // A resize comes through here, a move with the sheet does not.
  const setByConfig = manager.setTableByConfig.bind(manager)
  manager.setTableByConfig = (unitId, tableId, config) => {
    const table = manager.getTableById(unitId, tableId)
    const newRange = config.updateRange?.newRange
    const old = table?.getRange()
    if (
      table &&
      old &&
      newRange &&
      (old.startColumn !== newRange.startColumn || old.endColumn !== newRange.endColumn)
    ) {
      const { columns } = table.getTableInfo()
      const headers = manager.getColumnHeader(unitId, table.getSubunitId(), newRange)
      table.setColumns(
        headers.map((displayName, index) => {
          const column = newRange.startColumn + index
          return (
            columns[column - old.startColumn] ?? {
              ...columns[0]!,
              id: `${tableId}-col-at-${column}`,
              displayName,
            }
          )
        }),
      )
    }
    setByConfig(unitId, tableId, config)
  }
}
