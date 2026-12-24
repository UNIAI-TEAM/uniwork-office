/**
 * Undo of Resize Table for the saved table. The grid takes its own table back,
 * but the save reads the size from the journal, so without this an undone
 * resize was saved with the new size next to the old totals. The step holds
 * plain data only, so it is still there after a save (see undo-carry).
 */
import { CommandType, ICommandService, IUndoRedoService } from '@univerjs/core'
import { SetSheetTableMutation } from '@univerjs/sheets-table'

import type { TableRegion } from './table-actions'
import type { UniverRuntime } from './univer-state'

export const TABLE_RESIZE_UNDO_COMMAND_ID = 'sheets.mutation.table-size'

export interface TableSize {
  readonly area: TableRegion
  readonly columnNames?: readonly string[]
}

export interface TableResizeStep {
  readonly sheetId: string
  readonly tableName: string
  /// Place in the file's own list, for a table renamed since.
  readonly tableIndex?: number
  readonly size: TableSize
}

type SizeHandler = (step: TableResizeStep) => void

const handlers = new WeakMap<object, SizeHandler>()

/// Adds the size to the undo step of the grid's own resize, or makes a step
/// when the grid has no such table (one without a header row).
export function noteTableResizeUndo(
  runtime: UniverRuntime,
  gridTableId: string | null,
  table: Omit<TableResizeStep, 'size'>,
  before: TableSize,
  after: TableSize,
  handler: SizeHandler,
): void {
  const unitID = runtime.univerAPI.getActiveWorkbook()?.getId()
  if (!unitID) return
  const injector = runtime.univer.__getInjector()
  if (!handlers.has(runtime)) {
    injector.get(ICommandService).registerCommand({
      id: TABLE_RESIZE_UNDO_COMMAND_ID,
      type: CommandType.MUTATION,
      // Never false: Univer would keep the step on the stack and undo nothing more.
      handler: (_accessor, step?: TableResizeStep) => {
        if (step) handlers.get(runtime)?.(step)
        return true
      },
    })
  }
  handlers.set(runtime, handler)
  const mutation = (size: TableSize) => ({
    id: TABLE_RESIZE_UNDO_COMMAND_ID,
    params: { ...table, size },
  })
  const undoRedo = injector.get(IUndoRedoService)
  const top = undoRedo.pitchTopUndoElement()
  const ownStep = top?.redoMutations.some(
    ({ id, params }) =>
      id === SetSheetTableMutation.id &&
      gridTableId !== null &&
      (params as { tableId?: string }).tableId === gridTableId,
  )
  if (top && top.unitID === unitID && ownStep) {
    top.undoMutations.push(mutation(before))
    top.redoMutations.push(mutation(after))
    return
  }
  undoRedo.pushUndoRedo({
    unitID,
    undoMutations: [mutation(before)],
    redoMutations: [mutation(after)],
  })
}
