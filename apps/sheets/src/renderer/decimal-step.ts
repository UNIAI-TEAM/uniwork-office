import { CellValueType, isDefaultFormat, Range } from '@univerjs/core'
import {
  getDecimalFromPattern,
  INumfmtService,
  setPatternDecimal,
  SetNumfmtCommand,
  SheetsSelectionsService,
  type ISetNumfmtCommandParams,
} from '@univerjs/preset-sheets-core'
import type { UniverRuntime } from './univer-state'

/** A stored General format has no decimal precision of its own. Use the number
 * in the cell, just as for a cell that has no stored number format at all. */
export function stepSelectionDecimals(runtime: UniverRuntime, step: 1 | -1): void {
  const injector = runtime.univer.__getInjector()
  const workbook = runtime.univerAPI.getActiveWorkbook()
  const sheet = workbook?.getActiveSheet()
  const selections = injector.get(SheetsSelectionsService).getCurrentSelections()
  if (!workbook || !sheet || !selections?.length) return

  const unitId = workbook.getId()
  const subUnitId = sheet.getSheetId()
  const worksheet = sheet.getSheet()
  const formats = injector.get(INumfmtService)
  const values: ISetNumfmtCommandParams['values'] = []
  let maxDecimals = 0
  for (const { range } of selections) {
    Range.foreach(range, (row, col) => {
      const pattern = formats.getValue(unitId, subUnitId, row, col)?.pattern
      if (pattern && !isDefaultFormat(pattern)) {
        const decimals = getDecimalFromPattern(pattern)
        maxDecimals = Math.max(maxDecimals, decimals)
        const next = setPatternDecimal(pattern, decimals + step)
        if (next !== pattern) values.push({ row, col, pattern: next })
        return
      }

      const cell = worksheet.getCellRaw(row, col)
      if (cell?.t === CellValueType.NUMBER && cell.v != null) {
        const fraction = /\.(\d+)$/.exec(String(cell.v))
        if (fraction) maxDecimals = Math.max(maxDecimals, fraction[1]!.length)
      }
      // General cells share the selection's precision, known after the last cell.
      values.push({ row, col })
    })
  }

  if (!values.length) return
  const general = setPatternDecimal('0', maxDecimals + step)
  for (const value of values) value.pattern ??= general
  void runtime.univerAPI.executeCommand(SetNumfmtCommand.id, { unitId, subUnitId, values })
}
