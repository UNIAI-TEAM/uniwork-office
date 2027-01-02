/**
 * What the grid's right-click item does with the selected cells.
 *
 * One item does both jobs, as in slides: a fresh selection asks what the cells
 * stand for, and a selection that is already withheld stops withholding it.
 * The alternative — a second item — would mean a second string in a locale set
 * that must not grow, and the two would be indistinguishable on a mixed
 * selection.
 *
 * The mark is a label laid over the reader's own cells. Nothing here writes to
 * a cell: a withheld cell keeps its value, keeps its format, and keeps
 * calculating. What changes is only which view the model gets.
 */
import type { SheetRedactionState } from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'

import {
  buildRedactionIndex,
  countWithheldIn,
  type CellMark,
  type RedactionIndex,
  type SheetRefLike,
} from './ai/redact'
import type { RedactItems, SelectionRequest } from './redact-menu'

/** The open question the dialog is asking. */
export interface RedactDialogState {
  readonly sheetId: string
  readonly sheetName: string
  readonly startRow: number
  readonly endRow: number
  readonly startColumn: number
  readonly endColumn: number
  /** A1 notation of the selection, so the dialog can name what it covers */
  readonly rangeLabel: string
  /** What the dialog shows: the address, and the text of a single cell. Never a label. */
  readonly selection: string
}

/** What hiding a selection should do, before any label exists. */
export type RedactIntent =
  | { readonly kind: 'ask'; readonly dialog: RedactDialogState }
  /** Nothing to do: the sheet is not open, or the selection is hidden already. */
  | { readonly kind: 'ignore' }

/** Identifies one mark without its label, so a re-mark can replace it. */
export interface MarkKey {
  readonly startRow: number
  readonly endRow: number
  readonly startColumn: number
  readonly endColumn: number
}

const COLUMN_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** `0 -> A`, `26 -> AA`. Spreadsheets address columns by label, not index. */
export function columnLabel(index: number): string {
  let n = index
  let out = ''
  for (;;) {
    out = COLUMN_LETTERS[n % 26] + out
    n = Math.floor(n / 26) - 1
    if (n < 0) break
  }
  return out
}

function address(row: number, column: number): string {
  return `${columnLabel(column)}${row + 1}`
}

export function rangeLabelOf(request: SelectionRequest): string {
  const start = address(request.startRow, request.startColumn)
  if (request.isSingleCell) return start
  return `${start}:${address(request.endRow, request.endColumn)}`
}

export function sameArea(a: MarkKey, b: MarkKey): boolean {
  return (
    a.startRow === b.startRow &&
    a.endRow === b.endRow &&
    a.startColumn === b.startColumn &&
    a.endColumn === b.endColumn
  )
}

const keyOf = ({ startRow, endRow, startColumn, endColumn }: MarkKey): MarkKey => ({
  startRow,
  endRow,
  startColumn,
  endColumn,
})

export function overlap(a: MarkKey, b: MarkKey): MarkKey | null {
  const shared = {
    startRow: Math.max(a.startRow, b.startRow),
    endRow: Math.min(a.endRow, b.endRow),
    startColumn: Math.max(a.startColumn, b.startColumn),
    endColumn: Math.min(a.endColumn, b.endColumn),
  }
  return shared.startRow <= shared.endRow && shared.startColumn <= shared.endColumn ? shared : null
}

/** Whether every cell of `area` lies in one of `parts`. */
export function isCovered(area: MarkKey, parts: readonly MarkKey[]): boolean {
  const marks: CellMark[] = parts.map((part) => ({ ...part, label: '' }))
  const cells = (area.endRow - area.startRow + 1) * (area.endColumn - area.startColumn + 1)
  return countWithheldIn(marks, area) === cells
}

/** What is left of `area` without `hole`. */
export function without(area: MarkKey, hole: MarkKey): MarkKey[] {
  const cut = overlap(area, hole)
  if (!cut) return [area]
  const rest: MarkKey[] = []
  if (area.startRow < cut.startRow) rest.push({ ...area, endRow: cut.startRow - 1 })
  if (area.endRow > cut.endRow) rest.push({ ...area, startRow: cut.endRow + 1 })
  const middle = { ...area, startRow: cut.startRow, endRow: cut.endRow }
  if (area.startColumn < cut.startColumn) rest.push({ ...middle, endColumn: cut.startColumn - 1 })
  if (area.endColumn > cut.endColumn) rest.push({ ...middle, startColumn: cut.endColumn + 1 })
  return rest
}

/**
 * Which fills "show to Mind again" puts back, and where: on the cells of the
 * selection, as far as they still look hidden (`looks`) and no mark hides them.
 * A cell the reader has given another fill keeps it. `cleared` are the pieces
 * of marks that went, with the fill each displaced.
 */
export function fillsToPutBack(
  selection: MarkKey,
  cleared: readonly (MarkKey & { readonly previousFill?: string | null | undefined })[],
  remaining: readonly MarkKey[],
  looks: readonly MarkKey[],
): { readonly area: MarkKey; readonly fill: string | null }[] {
  const done: MarkKey[] = [...remaining]
  const out: { area: MarkKey; fill: string | null }[] = []
  for (const { previousFill, ...target } of [...cleared, { ...selection, previousFill: null }]) {
    const pieces = done.reduce(
      (parts, hole) => parts.flatMap((part) => without(part, hole)),
      [keyOf(target)],
    )
    for (const piece of pieces) {
      const areas = isCovered(piece, looks)
        ? [piece]
        : looks.flatMap((look) => overlap(look, piece) ?? [])
      for (const area of areas) out.push({ area, fill: previousFill ?? null })
    }
    done.push(keyOf(target))
  }
  return out
}

/**
 * Whether there is nothing left to hide in a selection: marks or `looks` (the
 * cells with the fill of a hidden one) withhold it from edge to edge. While the
 * places are not known, a cell with the fill alone can still get a label.
 */
function isHidden(
  request: SelectionRequest,
  index: RedactionIndex,
  looks: readonly MarkKey[],
  placesUnknown: boolean,
): boolean {
  const marks = index.marksFor(request.sheetId)
  return isCovered(request, placesUnknown ? marks : [...marks, ...looks])
}

/**
 * Which of the two menu items a selection gets: "show" when all of it is hidden,
 * otherwise "hide". While the places are not known any cells can be shown, and
 * hiding must stay possible too.
 */
export function redactItemsFor(
  request: SelectionRequest,
  index: RedactionIndex,
  looks: readonly MarkKey[],
  placesUnknown: boolean,
): RedactItems {
  if (placesUnknown) return { hide: true, show: true }
  const hidden = isHidden(request, index, looks, false)
  return { hide: !hidden, show: hidden }
}

/** What "hide" does: it asks for a label, or nothing. It never shows a cell. */
export function redactIntentFor(
  request: SelectionRequest,
  index: RedactionIndex,
  sheetNameOf: (sheetId: string) => string | undefined,
  looks: readonly MarkKey[] = [],
  placesUnknown = false,
): RedactIntent {
  const sheetName = sheetNameOf(request.sheetId)
  if (sheetName === undefined) return { kind: 'ignore' }
  if (isHidden(request, index, looks, placesUnknown)) return { kind: 'ignore' }
  return {
    kind: 'ask',
    dialog: {
      sheetId: request.sheetId,
      sheetName,
      startRow: request.startRow,
      endRow: request.endRow,
      startColumn: request.startColumn,
      endColumn: request.endColumn,
      rangeLabel: rangeLabelOf(request),
      selection: rangeLabelOf(request),
    },
  }
}

/** Drop `target` from the marks, keeping every other sheet and mark. */
export function clearMark(
  states: readonly SheetRedactionState[],
  sheetName: string,
  target: MarkKey,
): SheetRedactionState[] {
  return states
    .map((state) =>
      state.sheetName === sheetName
        ? { sheetName, marks: state.marks.filter((mark) => !sameArea(mark, target)) }
        : state,
    )
    .filter((state) => state.marks.length > 0)
}

/** Add `mark` to `sheetName`, replacing any mark covering exactly the same area. */
export function addMark(
  states: readonly SheetRedactionState[],
  sheetName: string,
  mark: MarkKey & { readonly label: string; readonly previousFill?: string | null | undefined },
): SheetRedactionState[] {
  const without = clearMark(states, sheetName, mark)
  const existing = without.find((state) => state.sheetName === sheetName)
  const next: SheetRedactionState = {
    sheetName,
    marks: [...(existing?.marks ?? []), mark],
  }
  return existing ? without.map((state) => (state === existing ? next : state)) : [...without, next]
}

/**
 * Rebuild the reader index after a change.
 *
 * Rebuilt from the same state the save uses rather than patched, so there is
 * exactly one source of truth: an index that disagreed with the part would
 * withhold cells the file does not record, and the next save would then write
 * the wrong marks.
 */
export function indexFor(
  states: readonly SheetRedactionState[],
  sheets: readonly SheetRefLike[],
): RedactionIndex {
  return buildRedactionIndex(states, sheets)
}

/**
 * True when the reader's marks differ from what the file was opened with.
 *
 * The save ticks decide whether there is anything to write from the edit
 * journal alone, and a mark is not in the journal — so without this a workbook
 * whose only edit is a withheld cell never autosaves, never gets a crash
 * recovery copy, and loses the mark when the tab closes.
 *
 * Compared as serialized text: the marks are a handful of rectangles, and both
 * sides come from the same writer, so the comparison is exact and a mark that
 * moved by one row counts as a change.
 */
export function hasPendingRedactionChange(
  current: readonly SheetRedactionState[],
  loaded: readonly SheetRedactionState[],
): boolean {
  return JSON.stringify(current) !== JSON.stringify(loaded)
}

/** Every label in the workbook: all sheets, marks the grid cannot show included. */
export function labelsIn(states: readonly SheetRedactionState[]): string[] {
  return states.flatMap((state) => state.marks.map((mark) => mark.label))
}
