/**
 * The cells withheld from the model, for the workbook that is open.
 *
 * The marks are kept in the coordinates of the file the session was opened
 * from, by sheet id (`sheetName` holds the id here): a tab can be renamed while
 * the workbook is open, its id stays. The package part names sheets, so names
 * come in when the part is read and go out with a save.
 *
 * A save swaps the session for one over the written file. Whatever was hidden
 * or shown while it ran is not in that file: it is carried over, moved to where
 * the save put the cell, and stays unsaved. Until the new session's own marks
 * are read, everything is withheld.
 */
import type {
  RedactionMark,
  SheetRedactionState,
} from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'
import { shiftCellArea } from '@genoffice/xlsx-gateway/gateway/xlsx-structure'
import type { WorkbookRedactionsResult } from '../shared/desktop-api'
import { NO_REDACTIONS, type RedactionIndex } from './ai/redact'
import { WITHHELD_UNKNOWN } from './ai/redact-load'
import type { EditJournal, StructuralJournalOp } from './edit-journal'
import {
  addMark,
  clearMark,
  hasPendingRedactionChange,
  indexFor,
  labelsIn,
  type MarkKey,
} from './redact-actions'
import { shiftMarksThroughOps, statesOnScreen } from './redact-marks-shift'
import { fileRangeToScreenRanges, screenRangeToFileRange } from './view-transform'

type States = readonly SheetRedactionState[]
type Ops = readonly StructuralJournalOp[]

interface Session {
  readonly sheets: readonly { readonly id: string; readonly name: string }[]
  readonly journal: EditJournal
}

/** What the running save took: the marks, and where it puts the cells. */
interface SaveSnapshot {
  readonly states: States
  readonly ops: ReadonlyMap<string, Ops>
  readonly names: ReadonlyMap<string, string>
}

interface LateMark {
  readonly sheetName: string
  readonly mark: RedactionMark
}

/** A late change, in the new session's place, for the tint that goes with it. */
export interface LateTint {
  readonly sheetId: string
  readonly area: RedactionMark
  readonly hidden: boolean
}

const sameArea = (a: MarkKey, b: MarkKey): boolean =>
  a.startRow === b.startRow &&
  a.endRow === b.endRow &&
  a.startColumn === b.startColumn &&
  a.endColumn === b.endColumn

const entriesOf = (states: States): { sheetId: string; mark: RedactionMark }[] =>
  states.flatMap(({ sheetName: sheetId, marks }) => marks.map((mark) => ({ sheetId, mark })))

/**
 * Rows moved out of a hidden range would leave it: the file moves a range as
 * one. So each piece that stays together is a mark of its own.
 */
function piecesOf(mark: RedactionMark, ops: Ops): RedactionMark[] {
  if (!ops.some((op) => op.kind === 'move-rows')) return [mark]
  const pieces = fileRangeToScreenRanges(ops, mark)
  if (pieces.length < 2) return [mark]
  return pieces.flatMap((piece) => {
    const inFile = screenRangeToFileRange(ops, piece)
    return inFile === null ? [] : [{ ...mark, ...inFile }]
  })
}

export class RedactionMarks {
  /** What the model may not see. Stricter than the grid while a save runs. */
  readonly indexRef: { current: RedactionIndex } = { current: NO_REDACTIONS }
  private session: Session | null = null
  private states: States = []
  /** What the file holds; null while that is not known. */
  private inFile: States | null = null
  private loadingEnd: { promise: Promise<void>; resolve: () => void } | null = null
  private save: SaveSnapshot | null = null
  /** every mark there was since the running save began */
  private seen: States = []
  private late: { hidden: LateMark[]; shown: LateMark[] } = { hidden: [], shown: [] }

  get loading(): boolean {
    return this.loadingEnd !== null
  }

  /** Once the marks of the workbook that is open then are read. */
  async ready(): Promise<void> {
    while (this.loadingEnd) await this.loadingEnd.promise
  }

  /** `reopened`: the same workbook, over the file the running save wrote. */
  open(
    file: { readonly sheets: Session['sheets'] },
    journal: EditJournal,
    reopened = false,
  ): Session {
    this.late = reopened ? this.lateChanges() : { hidden: [], shown: [] }
    this.save = null
    this.seen = []
    this.states = []
    this.inFile = null
    this.session = { sheets: file.sheets.map(({ id, name }) => ({ id, name })), journal }
    const waiting = this.loadingEnd
    let resolve = (): void => {}
    const promise = new Promise<void>((done) => (resolve = done))
    this.loadingEnd = { promise, resolve }
    waiting?.resolve()
    this.rebuild()
    return this.session
  }

  /** The answer for `session`. Gives back the late changes that now sit on it. */
  loaded(session: Session, result: WorkbookRedactionsResult): LateTint[] {
    if (session !== this.session) return []
    const idOf = new Map(session.sheets.map(({ id, name }) => [name, id]))
    if (result.status !== 'unreadable') {
      this.inFile =
        result.status === 'absent'
          ? []
          : result.states.map(({ sheetName, marks }) => ({
              sheetName: idOf.get(sheetName) ?? sheetName,
              marks,
            }))
    }
    this.states = this.inFile ?? []
    const tints: LateTint[] = []
    const apply = (changes: readonly LateMark[], hidden: boolean): void => {
      for (const { sheetName, mark } of changes) {
        const sheetId = idOf.get(sheetName)
        if (sheetId === undefined) continue
        this.states = hidden
          ? addMark(this.states, sheetId, mark)
          : clearMark(this.states, sheetId, mark)
        tints.push({ sheetId, area: mark, hidden })
      }
    }
    apply(this.late.shown, false)
    apply(this.late.hidden, true)
    this.late = { hidden: [], shown: [] }
    this.loadingEnd?.resolve()
    this.loadingEnd = null
    this.rebuild()
    return tints
  }

  /** Called with the request of a save being built: later changes are not in it. */
  beginSave(): void {
    if (!this.session) return
    const { sheets, journal } = this.session
    const names = new Map(
      sheets.map(({ id, name }) => [id, journal.sheets.renamed.get(id) ?? name]),
    )
    for (const [id, { name }] of journal.sheets.added) names.set(id, name)
    for (const id of journal.sheets.removed) names.delete(id)
    this.save = {
      // marks that are not known are not written: whatever is here is still to be saved
      states: this.inFile === null ? [] : this.states,
      ops: new Map([...journal.structuralOps].map(([id, ops]) => [id, [...ops]])),
      names,
    }
    this.seen = [...this.seen, ...this.states]
  }

  /** The sheets whose rows and columns are as the running save took them. */
  sheetsAsSaved(): Set<string> {
    const { save, session } = this
    if (!save || !session) return new Set()
    return new Set(
      session.sheets
        .map(({ id }) => id)
        .filter((id) => JSON.stringify(save.ops.get(id) ?? []) === JSON.stringify(this.opsOf(id))),
    )
  }

  /** The save is over, whether it reopened the workbook or not. */
  endSave(): void {
    this.save = null
    this.seen = []
    this.rebuild()
  }

  add(sheetId: string, mark: RedactionMark): void {
    this.set(addMark(this.states, sheetId, mark))
  }

  /** Takes off the mark the grid shows at `onScreen`, and returns it. */
  clear(sheetId: string, onScreen: MarkKey): RedactionMark | undefined {
    const mark = this.states
      .find((state) => state.sheetName === sheetId)
      ?.marks.find((candidate) =>
        shiftMarksThroughOps([candidate], this.opsOf(sheetId)).some((shown) =>
          sameArea(shown, onScreen),
        ),
      )
    if (mark) this.set(clearMark(this.states, sheetId, mark))
    return mark
  }

  /** The marks as the grid shows them: what a right-click is about. */
  onScreen(): RedactionIndex {
    return this.index(this.states)
  }

  labels(): string[] {
    return labelsIn(this.states)
  }

  /** What a save sends: by the sheet names of the file, null leaves the file's marks alone. */
  forSave(): SheetRedactionState[] | null {
    if (this.inFile === null || !this.session) return null
    const { sheets, journal } = this.session
    const nameOf = new Map(sheets.map(({ id, name }) => [id, name]))
    return this.states.flatMap(({ sheetName: id, marks }) => {
      const added = journal.sheets.added.get(id)
      if (added && journal.sheets.removed.has(id)) return []
      return [
        {
          sheetName: nameOf.get(id) ?? added?.name ?? id,
          marks: marks.flatMap((mark) => piecesOf(mark, this.opsOf(id))),
        },
      ]
    })
  }

  /** Whether the file does not hold what the person chose. */
  pending(): boolean {
    if (this.loading) return this.late.hidden.length + this.late.shown.length > 0
    if (this.inFile === null) return this.states.length > 0
    return hasPendingRedactionChange(this.states, this.inFile)
  }

  /** After the rows, columns or marks changed. */
  rebuild(): void {
    this.indexRef.current =
      this.session === null
        ? NO_REDACTIONS
        : this.inFile === null
          ? WITHHELD_UNKNOWN
          : this.index([...this.states, ...this.seen])
  }

  /** Whether the edits a reopen carried over hold the whole area, its tint with them. */
  static tintCarried(journal: EditJournal, sheetId: string, area: MarkKey): boolean {
    const cells = journal.cells.get(sheetId)
    if (!cells) return false
    const count = (area.endRow - area.startRow + 1) * (area.endColumn - area.startColumn + 1)
    if (count > cells.size) return false
    for (let row = area.startRow; row <= area.endRow; row += 1) {
      for (let column = area.startColumn; column <= area.endColumn; column += 1) {
        if (!cells.has(`${row}:${column}`)) return false
      }
    }
    return true
  }

  private set(states: States): void {
    this.states = states
    if (this.save) this.seen = [...this.seen, ...states]
    this.rebuild()
  }

  private opsOf(sheetId: string): Ops {
    return this.session?.journal.structuralOps.get(sheetId) ?? []
  }

  private index(states: States): RedactionIndex {
    const ids = [...new Set(states.map((state) => state.sheetName))]
    return indexFor(
      statesOnScreen(states, (id) => this.opsOf(id)),
      ids.map((id) => ({ id, name: id })),
    )
  }

  /** What changed since the running save took the marks, where that save put the cells. */
  private lateChanges(): { hidden: LateMark[]; shown: LateMark[] } {
    const save = this.save
    if (!save) return { hidden: [], shown: [] }
    const taken = new Set(save.states.flatMap((state) => state.marks))
    const now = new Set(this.states.flatMap((state) => state.marks))
    const placed = (
      changes: { sheetId: string; mark: RedactionMark }[],
      place: (mark: RedactionMark, ops: Ops) => MarkKey[],
    ): LateMark[] =>
      changes.flatMap(({ sheetId, mark }) => {
        const sheetName = save.names.get(sheetId)
        if (sheetName === undefined) return []
        return place(mark, save.ops.get(sheetId) ?? []).map((area) => ({
          sheetName,
          mark: { ...mark, ...area },
        }))
      })
    return {
      // every surviving piece, and the rows put between them
      hidden: placed(
        entriesOf(this.states).filter(({ mark }) => !taken.has(mark)),
        (mark, ops) => piecesOf(mark, ops).flatMap((piece) => shiftMarksThroughOps([piece], ops)),
      ),
      // exactly as the save wrote them, to find them again
      shown: placed(
        entriesOf(save.states).filter(({ mark }) => !now.has(mark)),
        (mark, ops) => piecesOf(mark, ops).flatMap((piece) => shiftCellArea(piece, ops) ?? []),
      ),
    }
  }
}
