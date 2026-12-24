/**
 * Enter after a run of Tabs goes back to the column the run started in, as in
 * Excel. Univer remembers the cell where the run started and forgets it only
 * on Enter or an arrow key, so after a click or a jump to another cell Enter
 * still went back to the old column. Forget it once the selection has left
 * the cell the last Tab went to, or another sheet was shown.
 */
import type { IAccessor } from '@univerjs/core'
import {
  SetSelectionsOperation,
  SetWorksheetActiveOperation,
  SheetsSelectionsService,
  type ISetSelectionsOperationParams,
  type ISetWorksheetActiveOperationParams,
} from '@univerjs/sheets'
import { MoveSelectionEnterAndTabCommand } from '@univerjs/sheets-ui'
import { KeyCode } from '@univerjs/ui'

import type { UniverRuntime } from './univer-state'

interface Cell {
  unitId: string
  sheetId: string
  row: number
  column: number
}

/** sheets-ui does not export ShortcutExperienceService, so it is told by its shape. */
interface TabRunMemory {
  getCurrentBySearch(search: object): unknown
  remove(search: object): unknown
}

function isTabRunMemory(service: unknown): service is TabRunMemory {
  const memory = service as Partial<TabRunMemory> | null
  return (
    typeof memory?.getCurrentBySearch === 'function' &&
    typeof memory.remove === 'function' &&
    'addOrUpdate' in memory
  )
}

export function installTabRunFix(runtime: UniverRuntime): { dispose(): void } {
  /// The cell the last Tab went to; null once the selection has left it.
  let reached: Cell | null = null

  const command = MoveSelectionEnterAndTabCommand as unknown as {
    handler: (accessor: IAccessor, params?: { keycode?: KeyCode }) => unknown
  }
  const original = command.handler
  const handler: typeof original = (accessor, params) => {
    const runIsOver = reached === null
    const watched = {
      get: (...args: Parameters<IAccessor['get']>) => {
        const service: unknown = accessor.get(...args)
        const sheet = runtime.univerAPI.getActiveWorkbook()
        if (runIsOver && sheet && isTabRunMemory(service)) {
          service.remove({
            unitId: sheet.getId(),
            sheetId: sheet.getActiveSheet().getSheetId(),
            keycode: KeyCode.TAB,
          })
        }
        return service
      },
    } as unknown as IAccessor
    const selections = accessor.get(SheetsSelectionsService)
    const result = original(watched, params)
    const workbook = runtime.univerAPI.getActiveWorkbook()
    const cell = selections.getCurrentLastSelection()?.primary
    reached =
      params?.keycode === KeyCode.TAB && workbook && cell
        ? {
            unitId: workbook.getId(),
            sheetId: workbook.getActiveSheet().getSheetId(),
            row: cell.startRow,
            column: cell.startColumn,
          }
        : null
    return result
  }
  command.handler = handler

  const selectionChanges = runtime.univerAPI.addEvent(
    runtime.univerAPI.Event.CommandExecuted,
    (event) => {
      if (!reached) return
      if (event.id === SetWorksheetActiveOperation.id) {
        const shown = event.params as ISetWorksheetActiveOperationParams
        if (shown.unitId === reached.unitId && shown.subUnitId !== reached.sheetId) reached = null
        return
      }
      if (event.id !== SetSelectionsOperation.id) return
      const { unitId, subUnitId, selections } = event.params as ISetSelectionsOperationParams
      const cell = selections.at(-1)?.primary
      const same =
        unitId === reached.unitId &&
        subUnitId === reached.sheetId &&
        cell?.startRow === reached.row &&
        cell.startColumn === reached.column
      if (!same) reached = null
    },
  )
  return {
    dispose() {
      selectionChanges.dispose()
      if (command.handler === handler) command.handler = original
    },
  }
}
