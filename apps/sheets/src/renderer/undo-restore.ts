/**
 * An undo writes cells back as the grid holds them. A formula the grid cannot
 * run is held there as its result only, so journaling that write would save
 * the number over the file's formula (UNI-3433).
 */
import { shiftFormulaForOp } from '@genoffice/xlsx-gateway/gateway/xlsx-structure'

import {
  heldEntryAt,
  heldShiftMark,
  journalCellContentAt,
  type EditJournal,
  type JournalEntry,
  type StructuralJournalOp,
  writing,
} from './edit-journal'
import { COORDINATE_SHIFTING_OPS } from './formula-cached-fallback'
import type { LazyWorkbookState } from './univer-state'
import { fileToScreen, screenToFile } from './view-transform'

/// Rows or columns an undo just brought back, with the journal's own edits.
export interface UndoneDelete {
  readonly sheetId: string
  readonly axis: 'row' | 'column'
  readonly start: number
  readonly end: number
}

type RestoreState = Pick<
  LazyWorkbookState,
  'editJournal' | 'cachedFormulaValues' | 'formulaText' | 'sharedFormulaGroups' | 'file'
>

/// For each formula cell of the file, by its file address: whether each edit
/// that can still be undone found the file's formula replaced already.
const replacedBefore = new WeakMap<EditJournal, Map<string, boolean[]>>()

/// The file address of a cell that holds a formula in the file.
function formulaCellFinder(
  state: RestoreState,
  sheetId: string,
): ((row: number, column: number) => string | null) | null {
  const texts = state.formulaText.get(sheetId)
  const shared = state.sharedFormulaGroups.get(sheetId)
  if (!texts && !shared) return null
  const ops = state.editJournal.structuralOps.get(sheetId) ?? []
  return (row, column) => {
    const fileRow = screenToFile(ops, 'row', row)
    const fileColumn = screenToFile(ops, 'column', column)
    if (fileRow === null || fileColumn === null) return null
    const key = `${fileRow}:${fileColumn}`
    return texts?.has(key) || shared?.groupAt(fileRow, fileColumn) ? `${sheetId}!${key}` : null
  }
}

/// Call before an edit that is not an undo is journaled. `params` are the
/// mutation's own, which the undo stack keeps too.
export function noteFormulaCellEdits(
  state: RestoreState,
  sheetId: string,
  cellValue: unknown,
  params?: object,
): void {
  noteEditedFormulas(state, sheetId, cellValue, params)
  const find = formulaCellFinder(state, sheetId)
  if (!find) return
  const journal = state.editJournal
  const notes = replacedBefore.get(journal) ?? new Map<string, boolean[]>()
  replacedBefore.set(journal, notes)
  eachCell(cellValue, (row, column) => {
    const key = find(row, column)
    if (key === null) return
    const replaced = journal.cells.get(sheetId)?.get(`${row}:${column}`)?.hasValue === true
    const edits = notes.get(key)
    if (edits) edits.push(replaced)
    else notes.set(key, [replaced])
  })
}

/// The cells of an undo's write that are edits. Cells back to the file's own
/// formula drop their journaled content, so the save keeps the formula.
export function withoutFileCells(
  state: RestoreState,
  sheetId: string,
  cellValue: unknown,
  undone: UndoneDelete | null,
): unknown {
  const span = undone?.sheetId === sheetId ? undone : null
  const find = formulaCellFinder(state, sheetId)
  if (!span && !find) return cellValue
  const notes = replacedBefore.get(state.editJournal)
  const shifted = state.editJournal.structuralOps
    .get(sheetId)
    ?.some((op) => COORDINATE_SHIFTING_OPS.has(op.kind))
  // Results are filed by the address they were read at.
  const results = shifted ? undefined : state.cachedFormulaValues.get(sheetId)

  const kept: Record<number, Record<number, unknown>> = {}
  eachCell(cellValue, (row, column, cell) => {
    const position = span?.axis === 'column' ? column : row
    if (span && position >= span.start && position <= span.end) return
    const keep = (value: unknown): void => {
      ;(kept[row] ??= {})[column] = value
    }
    const fileKey = find?.(row, column) ?? null
    if (fileKey === null) return keep(cell)
    // An edit made before the last save is not noted here.
    const replaced = notes?.get(fileKey)?.pop()
    if (!isResultOnly(cell)) return keep(cell)
    if (replaced ?? !sameResult(cell.v, results?.get(`${row}:${column}`))) return keep(cell)
    dropContent(state, sheetId, `${row}:${column}`)
    if ('s' in cell) keep({ s: cell.s })
  })
  return kept
}

function eachCell(
  cellValue: unknown,
  visit: (row: number, column: number, cell: unknown) => void,
): void {
  if (typeof cellValue !== 'object' || cellValue === null) return
  for (const [row, cells] of Object.entries(cellValue as Record<string, unknown>)) {
    if (typeof cells !== 'object' || cells === null) continue
    for (const [column, cell] of Object.entries(cells as Record<string, unknown>)) {
      visit(Number(row), Number(column), cell)
    }
  }
}

function isResultOnly(cell: unknown): cell is { readonly v?: unknown; readonly s?: unknown } {
  if (typeof cell !== 'object' || cell === null) return false
  const { f, si, p } = cell as { f?: unknown; si?: unknown; p?: unknown }
  return !f && !si && !p
}

function sameResult(value: unknown, result: string | number | boolean | undefined): boolean {
  if (result === undefined) return false
  return value === result || (typeof result === 'boolean' && value === Number(result))
}

function dropContent(state: RestoreState, sheetId: string, key: string): void {
  const entry = state.editJournal.cells.get(sheetId)?.get(key)
  if (!entry?.hasValue) return
  const journal = writing(state.editJournal)
  const cells = journal.cells.get(sheetId)!
  if (entry.style === undefined && !entry.styleReset) {
    cells.delete(key)
    if (cells.size === 0) journal.cells.delete(sheetId)
    return
  }
  const styleOnly: JournalEntry = {
    row: entry.row,
    column: entry.column,
    hasValue: false,
    value: null,
    ...(entry.style === undefined ? {} : { style: entry.style }),
    ...(entry.styleReset ? { styleReset: true } : {}),
  }
  cells.set(key, styleOnly)
}

/// The formulas an undo step brings back that the grid only has the results
/// of: by sheet and "row:column", as they were before the step was done. Plain
/// data on the step, so a save carries it with the undo stack.
export type HeldFormulas = Record<string, Record<string, string>>

export interface UndoStep {
  readonly undoMutations: readonly { readonly id: string; readonly params?: unknown }[]
  readonly redoMutations: readonly { readonly id: string; readonly params?: unknown }[]
  heldFormulas?: HeldFormulas
}

type RowColumnOp = Extract<StructuralJournalOp, { index: number }>

/// A formula cell an edit touched, where it was then: the file's own, or a
/// journaled one.
type TouchedFormula = { readonly row: number; readonly column: number } & (
  { readonly fileRow: number; readonly fileColumn: number } | { readonly entry: JournalEntry }
)

interface EditNote {
  readonly state: RestoreState
  readonly sheetId: string
  /// The row and column ops journaled before the edit.
  readonly ops: ReadonlyMap<string, readonly RowColumnOp[]>
  readonly mark: number
  readonly touched: readonly TouchedFormula[]
}

/// By the params of the mutation, which the undo step holds as its redo.
const editNotes = new WeakMap<object, EditNote>()

function noteEdit(
  state: RestoreState,
  sheetId: string,
  params: object,
  touched: readonly TouchedFormula[],
): void {
  const ops = new Map(
    [...state.editJournal.structuralOps].map(([id, list]) => [
      id,
      list.filter((op): op is RowColumnOp => 'index' in op),
    ]),
  )
  editNotes.set(params, { state, sheetId, ops, mark: heldShiftMark(), touched })
}

function hasFileFormula(state: RestoreState, sheetId: string, row: number, column: number) {
  return (
    state.formulaText.get(sheetId)?.has(`${row}:${column}`) === true ||
    state.sharedFormulaGroups.get(sheetId)?.groupAt(row, column) !== undefined
  )
}

/// Visits the file's formula cells only: a sheet can hold millions of others.
/// A cell can be visited twice.
function eachFileFormula(
  state: RestoreState,
  sheetId: string,
  visit: (row: number, column: number) => void,
): void {
  for (const key of state.formulaText.get(sheetId)?.keys() ?? []) {
    const colon = key.indexOf(':')
    visit(Number(key.slice(0, colon)), Number(key.slice(colon + 1)))
  }
  const shared = state.sharedFormulaGroups.get(sheetId)
  for (const group of shared?.groups ?? []) visit(group.row, group.column)
  shared?.forEachFollower(visit)
}

function touchedFormula(
  state: RestoreState,
  sheetId: string,
  row: number,
  column: number,
  fileRow: number | null,
  fileColumn: number | null,
): TouchedFormula | null {
  const entry = state.editJournal.cells.get(sheetId)?.get(`${row}:${column}`)
  if (entry?.heldFormula !== undefined) return { row, column, entry }
  if (fileRow === null || fileColumn === null) return null
  if (!hasFileFormula(state, sheetId, fileRow, fileColumn)) return null
  if (journalCellContentAt(state.editJournal, sheetId, row, column).found) return null
  return { row, column, fileRow, fileColumn }
}

function noteEditedFormulas(
  state: RestoreState,
  sheetId: string,
  cellValue: unknown,
  params: object | undefined,
): void {
  if (!params) return
  const ops = state.editJournal.structuralOps.get(sheetId) ?? []
  const touched: TouchedFormula[] = []
  eachCell(cellValue, (row, column) => {
    const cell = touchedFormula(
      state,
      sheetId,
      row,
      column,
      screenToFile(ops, 'row', row),
      screenToFile(ops, 'column', column),
    )
    if (cell) touched.push(cell)
  })
  if (touched.length > 0) noteEdit(state, sheetId, params, touched)
}

/// Call before a row or column edit that is not an undo is journaled.
export function noteStructuralEdit(
  state: RestoreState,
  sheetId: string,
  op: StructuralJournalOp,
  params: object | undefined,
): void {
  if (!params || !('index' in op)) return
  const touched: TouchedFormula[] = []
  if (op.kind === 'remove-rows' || op.kind === 'remove-cols') {
    const byRow = op.kind === 'remove-rows'
    const inside = (position: number) => position >= op.index && position < op.index + op.count
    for (const entry of state.editJournal.cells.get(sheetId)?.values() ?? []) {
      if (entry.heldFormula === undefined || !inside(byRow ? entry.row : entry.column)) continue
      touched.push({ row: entry.row, column: entry.column, entry })
    }
    const ops = state.editJournal.structuralOps.get(sheetId) ?? []
    // By file line: most formulas are outside, so that is checked first.
    const removed = new Map<number, number>()
    for (let at = op.index; at < op.index + op.count; at += 1) {
      const file = screenToFile(ops, byRow ? 'row' : 'column', at)
      if (file !== null) removed.set(file, at)
    }
    eachFileFormula(state, sheetId, (fileRow, fileColumn) => {
      const at = removed.get(byRow ? fileRow : fileColumn)
      if (at === undefined) return
      const across = fileToScreen(ops, byRow ? 'column' : 'row', byRow ? fileColumn : fileRow)
      if (across === null) return
      const [row, column] = byRow ? [at, across] : [across, at]
      const cell = touchedFormula(state, sheetId, row, column, fileRow, fileColumn)
      if (cell && 'fileRow' in cell) touched.push(cell)
    })
  }
  noteEdit(state, sheetId, params, touched)
}

/// Works out the step's held formulas from its notes. Call while the session
/// the edits were made in is still open.
export function settleHeldFormulas(step: UndoStep): void {
  const notes = step.redoMutations.flatMap(({ params }) => {
    const note = typeof params === 'object' && params !== null ? editNotes.get(params) : undefined
    return note ? [note] : []
  })
  const first = notes[0]
  if (!first) return
  const run = formulasTheGridRuns(step)
  const held: HeldFormulas = {}
  for (const note of notes) {
    for (const cell of note.touched) {
      if (run.has(`${note.sheetId}!${cell.row}:${cell.column}`)) continue
      const before =
        'entry' in cell ? entryBefore(cell.entry, first) : fileCellBefore(cell, note, first)
      if (!before) continue
      const cells = (held[note.sheetId] ??= {})
      cells[`${before.row}:${before.column}`] ??= before.formula
    }
  }
  // What an earlier session noted still holds: the step was done from the
  // same sheet every time.
  for (const [sheetId, cells] of Object.entries(step.heldFormulas ?? {})) {
    held[sheetId] = { ...held[sheetId], ...cells }
  }
  if (Object.keys(held).length > 0) step.heldFormulas = held
}

interface FormulaBefore {
  readonly row: number
  readonly column: number
  readonly formula: string
}

function entryBefore(entry: JournalEntry, { mark }: EditNote): FormulaBefore | null {
  const { row, column, heldFormula } = heldEntryAt(entry, mark)
  return heldFormula === undefined ? null : { row, column, formula: heldFormula }
}

function fileCellBefore(
  { fileRow, fileColumn }: { readonly fileRow: number; readonly fileColumn: number },
  { state, sheetId }: EditNote,
  { ops }: EditNote,
): FormulaBefore | null {
  const own = ops.get(sheetId) ?? []
  const row = fileToScreen(own, 'row', fileRow)
  const column = fileToScreen(own, 'column', fileColumn)
  const text =
    state.formulaText.get(sheetId)?.get(`${fileRow}:${fileColumn}`) ??
    state.sharedFormulaGroups.get(sheetId)?.textAt(fileRow, fileColumn)
  if (row === null || column === null || !text) return null
  let formula = text.startsWith('=') ? text : `=${text}`
  for (const [id, list] of ops) {
    const name = state.file.sheets.find((sheet) => sheet.id === id)?.name
    if (name === undefined) continue
    for (const op of list) formula = shiftFormulaForOp(formula, name, op, id !== sheetId)
  }
  return { row, column, formula }
}

/// The cells the undo gives their formula back itself.
function formulasTheGridRuns(step: UndoStep): Set<string> {
  const run = new Set<string>()
  for (const { params } of step.undoMutations) {
    const { subUnitId, cellValue } = (params ?? {}) as { subUnitId?: string; cellValue?: unknown }
    eachCell(cellValue, (row, column, cell) => {
      const { f, si } = (cell ?? {}) as { f?: unknown; si?: unknown }
      if (f || si) run.add(`${subUnitId}!${row}:${column}`)
    })
  }
  return run
}

/// Call once the whole undo is journaled: the sheet is then as it was before
/// the step, so each held formula is right as noted. A cell the undo gave its
/// file formula or a runnable one is left alone.
export function restoreHeldFormulas(state: RestoreState, step: UndoStep): void {
  settleHeldFormulas(step)
  const journal = state.editJournal
  for (const [sheetId, formulas] of Object.entries(step.heldFormulas ?? {})) {
    const find = formulaCellFinder(state, sheetId)
    for (const [key, heldFormula] of Object.entries(formulas)) {
      const [row, column] = key.split(':').map(Number)
      if (row === undefined || column === undefined) continue
      const entry = journal.cells.get(sheetId)?.get(key)
      if (entry?.formula !== undefined || entry?.heldFormula !== undefined) continue
      const written = journalCellContentAt(journal, sheetId, row, column).found
      if (!written && find?.(row, column)) continue
      const journaled = writing(journal).cells
      const cells = journaled.get(sheetId) ?? new Map<string, JournalEntry>()
      cells.set(key, { row, column, value: null, ...entry, hasValue: true, heldFormula })
      journaled.set(sheetId, cells)
    }
  }
}
