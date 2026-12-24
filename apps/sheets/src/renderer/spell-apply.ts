import {
  replaceInRichDoc,
  replaceSuggestion,
  type RichDoc,
  spellCellText,
  type SpellSnapshotCell,
  type SpellFinding,
} from './spell-check'

/**
 * Structural slice of Univer's FWorkbook/FWorksheet the dialog needs; keeps
 * the component off the full facade types and the write path unit-testable.
 */
export interface SpellWorkbookLike {
  getSheets(): { getSheetId(): string; getSheetName(): string }[] | null
  getSnapshot(): unknown
  getSheetBySheetId(sheetId: string): SpellWorksheetLike | null
}

export interface SpellWorksheetLike {
  getSheet(): {
    getCellRaw(row: number, column: number): SpellSnapshotCell | null | undefined | void
  }
  getRange(row: number, column: number): object
}

/**
 * Writes one replacement into a cell, against its CURRENT value — the user
 * may have edited it since the scan — through Univer so undo, journal and
 * dirty state all see it. A rich-text cell (cell.p) keeps its runs: the
 * replacement rewrites the document's dataStream and shifts the runs, the
 * shape Excel's own in-cell corrector leaves behind.
 *
 * Returns whether the live cell really holds the corrected text afterwards:
 * the protection / view-only guards veto a write by cancelling the command,
 * and Univer's facade reports nothing then, so the cell is read back.
 */
export function applySpellReplacement(
  workbook: SpellWorkbookLike | null,
  finding: SpellFinding,
  suggestion: string,
): boolean {
  const { sheetId, row, column } = finding.cell
  const worksheet = workbook?.getSheetBySheetId(sheetId)
  if (!workbook || !worksheet) return false
  const sheet = worksheet.getSheet()
  const cell = sheet.getCellRaw(row, column) ?? null
  const text = spellCellText(cell)
  if (text === null) return false
  const next = replaceSuggestion(text, finding.word, suggestion)
  if (next === text) return false
  const rich = cell?.p as RichDoc | null | undefined
  let doc: RichDoc | null = null
  if (rich !== undefined && rich !== null) {
    doc = replaceInRichDoc(rich, finding.word, suggestion)
    if (doc === null) return false
  }
  // setValues takes the exact cell object (no formula / number / date
  // re-parse of the new text, unlike setValue); p carries a rich document
  // the cast only erases the facade's branded matrix types
  const range = worksheet.getRange(row, column) as {
    setValues(values: { v: string; p: RichDoc | null; f: null }[][]): unknown
  }
  range.setValues([[{ v: next, p: doc, f: null }]])
  return spellCellText(sheet.getCellRaw(row, column) ?? null) === next
}
