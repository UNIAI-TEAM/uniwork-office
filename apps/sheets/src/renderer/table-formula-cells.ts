import type { ICellData } from '@univerjs/core'
import { FormulaDataModel, needsQuoting, quoteSheetName } from '@univerjs/engine-formula'
import { TableManager } from '@univerjs/sheets-table'
import { columnLabel } from '@genoffice/xlsx-gateway/domain/cell-address'

import { replaceTableColumns } from './formula-closure'
import type { UniverRuntime } from './univer-state'

/// Gives every formula that names a column of the grid's table the cells of
/// that column instead: `Sales[Qty]` becomes `$B$2:$B$4`.
export function pointFormulasAtCells(runtime: UniverRuntime, tableId: string): void {
  const workbook = runtime.univerAPI.getActiveWorkbook()
  if (!workbook) return
  const injector = runtime.univer.__getInjector()
  const unitId = workbook.getId()
  const table = injector.get(TableManager).getTableById(unitId, tableId)
  if (!table) return
  const { name, range, columns, subUnitId } = table.getTableInfo()
  const sheetName = workbook.getSheetBySheetId(subUnitId)?.getSheetName() ?? ''
  const prefix = `${needsQuoting(sheetName) ? `'${quoteSheetName(sheetName)}'` : sheetName}!`
  const model = injector.get(FormulaDataModel)
  for (const [sheetId, rows] of Object.entries(model.getFormulaData()[unitId] ?? {})) {
    const cells: Record<number, Record<number, ICellData>> = {}
    for (const [rowKey, row] of Object.entries(rows ?? {})) {
      for (const columnKey of Object.keys(row ?? {})) {
        const at = Number(rowKey)
        const formula = model.getFormulaStringByCell(at, Number(columnKey), sheetId, unitId)
        if (!formula) continue
        const next = replaceTableColumns(formula, (tableName, column, ownRow) => {
          const index = columns.findIndex(({ displayName }) => displayName === column)
          if (tableName !== name || index < 0) return null
          const letters = `$${columnLabel(range.startColumn + index)}`
          const address = ownRow
            ? `${letters}${at + 1}`
            : `${letters}$${range.startRow + 2}:${letters}$${range.endRow + 1}`
          return sheetId === subUnitId ? address : prefix + address
        })
        if (next !== formula) (cells[at] ??= {})[Number(columnKey)] = { f: next, si: null }
      }
    }
    if (Object.keys(cells).length === 0) continue
    runtime.univerAPI.syncExecuteCommand('sheet.command.set-range-values', {
      unitId,
      subUnitId: sheetId,
      // the command wants one, and writes the cells of `value`
      range,
      value: cells,
    })
  }
}
