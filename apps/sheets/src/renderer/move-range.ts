import {
  checkRangesEditablePermission,
  getMoveRangeCommandMutations,
  MoveRangeCommand,
  type IMoveRangeCommandParams,
} from '@univerjs/sheets'
import { parseRange, rangeCellCount } from '@genoffice/xlsx-gateway/domain/cell-address'
import {
  copyTargetBounds,
  validateMoveRange,
  type MoveRangeOperation,
} from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import { MAX_PATCH_ENTRY_BYTES } from '../shared/desktop-api'
import { isViewOnly } from './capabilities'
import { redactGuardForOps } from './ai/redact-guard'
import type { RedactionIndex } from './ai/redact'
import { effectiveSheetProtection, worksheetRangesTouchLockedCell } from './sheet-protection'
import { tableOverlapping } from './plan-operations'
import {
  AI_UNDO_CELL_BUDGET,
  undoPayloadCells,
  type LazyWorkbookState,
  type UniverRuntime,
} from './univer-state'

/** Preflight both sides, then use the existing relocation command and its single undo item. */
export async function moveRange(
  runtime: UniverRuntime,
  state: LazyWorkbookState,
  op: MoveRangeOperation,
  redactions: RedactionIndex | null,
): Promise<void> {
  validateMoveRange(op)
  if (state.file.readOnly || isViewOnly()) throw new Error('This workbook is read-only.')
  if (!state.formulaMode || !state.flags.preloadComplete) {
    throw new Error('Moving a range needs the fully loaded formula mode.')
  }
  const workbook = runtime.univerAPI.getActiveWorkbook()
  if (!workbook || workbook.getId() !== `file-${state.file.sha256}`)
    throw new Error('The workbook changed before the move.')
  if (!redactions)
    throw new Error(
      'Cell privacy marks are still loading; retry the move after indexing completes.',
    )
  const refusal = redactGuardForOps([op], redactions, (id) =>
    workbook.getSheetBySheetId(id)?.getSheetName(),
  )
  if (refusal) throw new Error(refusal.reason)
  const sourceId = op.sourceSheetId ?? op.sheetId
  const source = parseRange(op.source)
  const target = copyTargetBounds(op)
  const endpointCells = rangeCellCount(source) * 2
  if (endpointCells > AI_UNDO_CELL_BUDGET)
    throw new Error('This move exceeds the undo budget; select fewer cells.')
  const areas = [
    { id: sourceId, bounds: source },
    { id: op.sheetId, bounds: target },
  ]
  for (const { id, bounds } of areas) {
    const worksheet = workbook.getSheetBySheetId(id)
    if (!worksheet || state.editJournal.sheets.removed.has(id))
      throw new Error(`Unknown sheet: ${id}`)
    // Do not grow a sheet before checking the second endpoint. A move stays
    // wholly within the current grids, like a drag of an existing selection.
    if (bounds.endRow >= worksheet.getMaxRows() || bounds.endColumn >= worksheet.getMaxColumns()) {
      throw new Error('The move extends beyond the current sheet grid.')
    }
    const meta = state.file.sheets.find((sheet) => sheet.id === id)
    if ((meta?.sourceXmlBytes ?? 0) > MAX_PATCH_ENTRY_BYTES)
      throw new Error('This sheet exceeds the worksheet save limit.')
    if (meta?.pivotRanges.length || tableOverlapping(state, id, bounds)) {
      throw new Error(
        'Moving cells on pivot sheets or across table ranges is not supported; move an ordinary range.',
      )
    }
    const protection = effectiveSheetProtection(state, id)
    if (!protection) throw new Error('Sheet permissions are still loading.')
    if (protection.protected && worksheetRangesTouchLockedCell(state, worksheet, [bounds])) {
      throw new Error(`The move touches protected cells on ${worksheet.getSheetName()}.`)
    }
    if (
      !checkRangesEditablePermission(runtime.univer.__getInjector(), workbook.getId(), id, [bounds])
    ) {
      throw new Error('The source or destination cannot be edited.')
    }
    for (const merge of worksheet.getSheet().getConfig().mergeData ?? []) {
      const overlaps =
        bounds.startRow <= merge.endRow &&
        bounds.endRow >= merge.startRow &&
        bounds.startColumn <= merge.endColumn &&
        bounds.endColumn >= merge.startColumn
      const contains =
        bounds.startRow <= merge.startRow &&
        bounds.endRow >= merge.endRow &&
        bounds.startColumn <= merge.startColumn &&
        bounds.endColumn >= merge.endColumn
      if (overlaps && !contains)
        throw new Error('The move would split a merged cell; select the complete merged range.')
    }
  }
  const params: IMoveRangeCommandParams = {
    fromUnitId: workbook.getId(),
    toUnitId: workbook.getId(),
    fromSubUnitId: sourceId,
    toSubUnitId: op.sheetId,
    fromRange: source,
    toRange: target,
  }
  const mutations = getMoveRangeCommandMutations(runtime.univer.__getInjector(), params)
  if (!mutations) throw new Error('The range cannot be moved.')
  // The existing undo filter counts cellValue matrices; move mutations hold
  // their endpoint matrices separately. Include both before any mutation, so
  // a successful move can always be reverted in one step within the same cap.
  const undoCells =
    endpointCells +
    undoPayloadCells(
      {
        unitID: workbook.getId(),
        redoMutations: mutations.redos,
      },
      AI_UNDO_CELL_BUDGET + 1,
    )
  if (undoCells > AI_UNDO_CELL_BUDGET)
    throw new Error('This move exceeds the undo budget; select fewer cells.')
  const moved = await runtime.univerAPI.executeCommand(MoveRangeCommand.id, {
    ...params,
    subUnitId: sourceId,
  })
  if (!moved) throw new Error('The move was refused by the workbook command guard.')
}
