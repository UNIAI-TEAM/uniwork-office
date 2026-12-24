/**
 * Undo of Resize Table for the saved table. The grid takes its own table back,
 * but the save reads the size from the journal, so without this an undone
 * resize was saved with the new size next to the old totals. The step holds
 * plain data only, so it is still there after a save (see undo-carry).
 */
import { CommandType, ICommandService, IUndoRedoService } from '@univerjs/core'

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
  /// Where the table is before the step, for a renamed table of this session.
  readonly from: TableRegion
  readonly size: TableSize
}

type SizeHandler = (step: TableResizeStep) => void

const handlers = new WeakMap<object, SizeHandler>()

/// Ends the open undo batch of a resize with the size.
export function noteTableResizeUndo(
  runtime: UniverRuntime,
  table: Omit<TableResizeStep, 'size' | 'from'>,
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
  const mutation = (from: TableSize, size: TableSize) => ({
    id: TABLE_RESIZE_UNDO_COMMAND_ID,
    params: { ...table, from: from.area, size },
  })
  injector.get(IUndoRedoService).pushUndoRedo({
    unitID,
    undoMutations: [mutation(after, before)],
    redoMutations: [mutation(before, after)],
  })
}
