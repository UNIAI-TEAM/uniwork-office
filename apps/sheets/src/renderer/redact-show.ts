/** "Show the selection to Mind again", on the grid and the marks of the open workbook. */
import { fillsToPutBack, type MarkKey } from './redact-actions'
import type { SelectionRequest } from './redact-menu'
import { pushPlacesUndo } from './redact-places'
import { restoreCellFill } from './redact-tint'
import type { RedactionMarks } from './redaction-marks'
import { changeRunning } from './undo-batch'
import type { UniverRuntime } from './univer-state'

/**
 * - `places`: the file points at other cells now, or at none.
 * - `change-running`, `needs-save`: nothing was shown.
 * - `nothing`: nothing there was hidden.
 */
export type Shown = 'shown' | 'places' | 'nothing' | 'change-running' | 'needs-save'

/**
 * `looks`: the cells of the selection with the fill of a hidden one.
 *
 * While the places are not known, this only takes the selection out of what the
 * file points at. What is hidden there by a mark or by its colour may be right,
 * and stays hidden; shown once more, when the places are known, it opens.
 */
export function showSelection(
  runtime: UniverRuntime | null,
  marks: RedactionMarks,
  request: SelectionRequest,
  looks: readonly MarkKey[],
): Shown {
  if (marks.placesUnknown !== null) {
    if (changeRunning()) return 'change-running'
    const change = marks.showPlaces(request.sheetId, request)
    if (runtime && change) pushPlacesUndo(runtime, change)
    return 'places'
  }
  const cleared = marks.clear(request.sheetId, request)
  if (cleared === null) return 'needs-save'
  // The tint is the only thing the mark ever did to the reader's own
  // formatting, and it hides the cell by itself: it goes with the mark.
  const remaining = marks.onScreen().marksFor(request.sheetId)
  const fills = fillsToPutBack(request, cleared, remaining, looks)
  marks.hold(
    request.sheetId,
    fills.map(({ area }) => area),
  )
  const workbook = runtime?.univerAPI.getActiveWorkbook()
  for (const { area, fill } of fills) {
    try {
      const range = workbook
        ?.getSheetBySheetId(request.sheetId)
        ?.getRange(
          area.startRow,
          area.startColumn,
          area.endRow - area.startRow + 1,
          area.endColumn - area.startColumn + 1,
        )
      if (runtime && workbook && range)
        restoreCellFill(runtime, request.sheetId, range as never, fill, workbook.getId())
    } catch {
      // A cell the grid will not hand out (filtered out, never loaded)
      // keeps its tint, and stays withheld with it.
    }
  }
  return cleared.length + fills.length === 0 ? 'nothing' : 'shown'
}
