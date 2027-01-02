import type { CellMark } from './ai/redact'
import { markPieces } from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'
import type { MarkKey } from './redact-actions'
import { screenRangeToFileRange, screenRangeToFileRanges } from './view-transform'
import type { StructuralJournalOp } from './edit-journal'

/**
 * Marks are absolute rectangles, so a row or column inserted above one leaves
 * it describing whatever shifted down into its place — and the withheld value
 * it was meant to cover is now somewhere the mark does not reach. A save
 * writes the shifted rectangle, so the leak is not visible in the app: it
 * reappears in the file, on the next open, on someone else's machine.
 *
 * The AI's own `insert_rows` / `insert_cols` are refused while a mark would
 * move (see `ai/redact-guard.ts`). This covers the other way the same thing
 * happens: a person inserting a row from the grid, which no guard sees. The
 * journal already records both — it is how streamed viewports survive a shift —
 * so the marks are replayed through the same stream rather than watched for.
 *
 * A mark whose rows or columns were all deleted is dropped: the value it
 * withheld is gone. One that lost some of them keeps covering the rest. One
 * with rows moved out of it, or into it, comes in pieces (see `markPieces`).
 */
export function shiftMarksThroughOps(
  marks: readonly CellMark[],
  ops: readonly StructuralJournalOp[],
): CellMark[] {
  if (!ops.some((op) => 'index' in op)) return [...marks]
  return marks.flatMap((mark) => markPieces(mark, ops).map((area) => ({ ...mark, ...area })))
}

/**
 * The cells of the file behind a selection: one rectangle when it shows nothing
 * but the selection, else the exact pieces. Rows and columns that are not in
 * the file yet are left out.
 */
export function areaInFile(onScreen: MarkKey, ops: readonly StructuralJournalOp[]): MarkKey[] {
  const whole = screenRangeToFileRange(ops, onScreen)
  if (whole === null) return []
  const fits = markPieces(whole, ops).every(
    (piece) =>
      piece.startRow >= onScreen.startRow &&
      piece.endRow <= onScreen.endRow &&
      piece.startColumn >= onScreen.startColumn &&
      piece.endColumn <= onScreen.endColumn,
  )
  return fits ? [whole] : screenRangeToFileRanges(ops, onScreen)
}

/** True when any op would move a mark, so a caller can refuse instead of shifting. */
export function opsWouldMoveMarks(
  marks: readonly CellMark[],
  ops: readonly StructuralJournalOp[],
): boolean {
  const shifted = shiftMarksThroughOps(marks, ops)
  return (
    shifted.length !== marks.length ||
    shifted.some((m, i) => {
      const was = marks[i]
      return (
        was !== undefined &&
        (was.startRow !== m.startRow ||
          was.endRow !== m.endRow ||
          was.startColumn !== m.startColumn ||
          was.endColumn !== m.endColumn)
      )
    })
  )
}

/** The states as the grid shows them, from a sheet list that maps names to ids. */
export function statesOnScreen(
  states: readonly { sheetName: string; marks: readonly CellMark[] }[],
  opsFor: (sheetName: string) => readonly StructuralJournalOp[],
): { sheetName: string; marks: CellMark[] }[] {
  return states.map((state) => {
    const ops = opsFor(state.sheetName)
    return ops.length === 0
      ? { sheetName: state.sheetName, marks: [...state.marks] }
      : { sheetName: state.sheetName, marks: shiftMarksThroughOps(state.marks, ops) }
  })
}
