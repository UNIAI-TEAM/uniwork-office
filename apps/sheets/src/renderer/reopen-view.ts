/**
 * The place the reader was at, over the reopen that ends a save: put into the
 * new unit with the file, and shown again once its first frame is there.
 */
import type { WorkbookFile } from '../shared/desktop-api'
import {
  installScrollStates,
  reannounceSelections,
  scrollsBeforeRendered,
  viewOfWrittenSheets,
  type SheetView,
  type WorkbookView,
} from './save-view-carry'
import { loadWorkbookSkeleton } from './univer-sync'
import type { ActiveWorkbook, UniverRuntime } from './univer-state'

type Worksheet = NonNullable<ReturnType<ActiveWorkbook['getActiveSheet']>>

/**
 * Loads `file` with `view`, and gives the view back by the sheets of the file:
 * all that shows the place again later has to go by these ids. `previousNames`
 * are the sheets the view was taken from, when that was the same workbook.
 */
export function loadSkeletonWithView(
  runtime: UniverRuntime | null,
  file: WorkbookFile,
  view: WorkbookView | null,
  previousNames: ReadonlyMap<string, string> | null,
): WorkbookView | null {
  const carried =
    view && previousNames ? viewOfWrittenSheets(view, previousNames, file.sheets) : view
  loadWorkbookSkeleton(runtime, file, carried)
  return carried
}

/** The place on `worksheet`, which is open now; undefined when it starts at its origin. */
export function showCarriedView(
  runtime: UniverRuntime,
  workbook: ActiveWorkbook,
  worksheet: Worksheet,
  view: WorkbookView | null,
  stillOpen: () => boolean,
): SheetView | undefined {
  // A post-save reinstall is already on the sheet and selection the
  // reader had, and a file that kept its place opens there; anything
  // else starts at the active sheet's origin.
  const restored = view?.sheets.get(worksheet.getSheetId())
  try {
    if (restored) {
      // announce the carried selection: the name box, formula bar and
      // status bar only follow selection events
      reannounceSelections(runtime, workbook.getId(), worksheet.getSheetId())
      // scrollToCell puts its target at the viewport's top-left, so
      // scroll to the captured viewport origin — not the selection —
      // to reproduce the exact pre-save view.
      worksheet.scrollToCell(restored.anchor.row, restored.anchor.column)
    } else {
      worksheet.scrollToCell(0, 0)
    }
  } catch {
    // A workbook opened during startup (the shell's queued-open nudge)
    // can land before Univer's Rendered lifecycle registers the scroll
    // render controller, and the facade then throws a redi
    // QuantityCheckError. The fresh view is already at the origin, so
    // skipping the reset is harmless.
  }
  if (view) {
    scrollsBeforeRendered(runtime, () => {
      if (!stillOpen()) return
      installScrollStates(runtime, workbook.getId(), view, (sheetId) => {
        const sheet = workbook.getSheetBySheetId(sheetId)
        return sheet ? { rows: sheet.getMaxRows(), columns: sheet.getMaxColumns() } : null
      })
      const shown = workbook.getActiveSheet()
      const leftAt = shown && view.sheets.get(shown.getSheetId())
      if (!shown || !leftAt) return
      try {
        shown.scrollToCell(leftAt.anchor.row, leftAt.anchor.column)
      } catch {
        // the sheet stays at its origin
      }
    })
  }
  return restored
}
