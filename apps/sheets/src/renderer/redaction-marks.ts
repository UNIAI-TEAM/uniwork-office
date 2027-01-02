/**
 * The cells withheld from the model, for the workbook that is open.
 *
 * The marks are kept in the coordinates of the file the session was opened
 * from, by sheet id (`sheetName` holds the id here): a tab can be renamed while
 * the workbook is open, its id stays. The package part names sheets, so names
 * come in when the part is read and go out with a save.
 *
 * A save swaps the session for one over the written file. A cell hidden while
 * it ran has no mark there; it is withheld by its fill (see ./redact-look),
 * which is carried over with the other late edits. Until the marks of a session
 * are read, everything in it is withheld.
 *
 * A file can be unsure which cells are hidden (`places-unknown`). Then the model
 * gets nothing until the person has shown the cells the file points at. These
 * places stay on their addresses whatever happens to rows and columns: they are
 * the ones the person was told, and nobody knows that they are right.
 */
import type {
  RedactionMark,
  RedactionSave,
  SheetRedactionState,
} from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'
import type { WorkbookRedactionsResult } from '../shared/desktop-api'
import { NO_REDACTIONS, type RedactionIndex } from './ai/redact'
import { PLACES_UNKNOWN, UNKNOWN_REDACTION_LABEL, WITHHELD_UNKNOWN } from './ai/redact-load'
import type { EditJournal, StructuralJournalOp } from './edit-journal'
import {
  addMark,
  hasPendingRedactionChange,
  indexFor,
  isCovered,
  labelsIn,
  overlap,
  without,
  type MarkKey,
} from './redact-actions'
import { areaInFile, shiftMarksThroughOps, statesOnScreen } from './redact-marks-shift'

type States = readonly SheetRedactionState[]

/** How long anything waits for the marks. The cells stay withheld after it. */
export const MARKS_WAIT_MS = 10_000

interface Session {
  readonly sessionId: string
  readonly sheets: readonly { readonly id: string; readonly name: string }[]
  readonly journal: EditJournal
  /** Hears the answer, and once that it cannot be read: a later try says nothing new. */
  readonly told: (result: WorkbookRedactionsResult) => void
}

export class RedactionMarks {
  /** What the model may not see. Stricter than the grid while a save runs. */
  readonly indexRef: { current: RedactionIndex } = { current: NO_REDACTIONS }
  private session: Session | null = null
  private states: States = []
  /** What the file holds; null while that is not known. */
  private inFile: States | null = null
  /** Where the file points while nobody knows which cells are hidden; null when they are known. */
  private places: States | null = null
  private placesInFile: States | null = null
  /** The places as they were changed during the save that reopened the workbook. */
  private latePlaces: { readonly places: States | null } | null = null
  private reading: Promise<void> | null = null
  private stopWaiting = (): void => {}
  /** The running save: every mark there was since it began, and whether it reopened the workbook. */
  private save: {
    held: States
    readonly places: States | null
    reopened: boolean
    end: Promise<void>
  } | null = null

  constructor(private readonly read: (sessionId: string) => Promise<WorkbookRedactionsResult>) {}

  /** Whether the marks of the open workbook are read. Once they are, they stay so until the next one. */
  get known(): boolean {
    return this.session === null || this.inFile !== null
  }

  get loading(): boolean {
    return this.reading !== null
  }

  /** Once the marks of the open workbook are read, or not within the limit: asking again reads again. */
  async ready(): Promise<void> {
    let session
    do {
      session = this.session
      if (session && this.inFile === null) await (this.reading ??= this.load(session))
    } while (session !== this.session)
  }

  /** The same for a question: a save that has reopened the workbook ends first. */
  async settled(): Promise<void> {
    await this.ready()
    while (this.save?.reopened) {
      await this.save.end
      await this.ready()
    }
  }

  /** `reopened`: the same workbook, over the file the running save wrote. */
  open(
    file: { readonly sessionId: string; readonly sheets: Session['sheets'] },
    journal: EditJournal,
    reopened = false,
    told: Session['told'] = () => {},
  ): void {
    const sheets = file.sheets.map(({ id, name }) => ({ id, name }))
    let failed = false
    const once: Session['told'] = (result) => {
      const again = failed && result.status === 'unreadable'
      failed = result.status === 'unreadable'
      if (!again) told(result)
    }
    const session: Session = { sessionId: file.sessionId, sheets, journal, told: once }
    this.latePlaces =
      this.save && reopened && this.save.places !== this.places ? { places: this.places } : null
    if (this.save) Object.assign(this.save, { held: [], reopened })
    this.places = this.placesInFile = null
    this.states = []
    this.inFile = null
    this.session = session
    this.stopWaiting()
    this.reading = this.load(session)
    this.rebuild()
  }

  private async load(session: Session): Promise<void> {
    let limit: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      this.read(session.sessionId).then(
        (result) => this.loaded(session, result),
        (error: unknown) => {
          if (session === this.session) session.told({ status: 'unreadable', error: String(error) })
        },
      ),
      new Promise<void>((resolve) => {
        limit = setTimeout(resolve, MARKS_WAIT_MS)
        this.stopWaiting = resolve
      }),
    ])
    clearTimeout(limit)
    if (session === this.session) this.reading = null
  }

  /** An answer after the limit counts too. */
  private loaded(session: Session, result: WorkbookRedactionsResult): void {
    if (session !== this.session || this.inFile !== null) return
    if (result.status !== 'unreadable') {
      const idOf = new Map(session.sheets.map(({ id, name }) => [name, id]))
      const byId = (states: States): States =>
        states.map(({ sheetName, marks }) => ({
          sheetName: idOf.get(sheetName) ?? sheetName,
          marks,
        }))
      this.inFile = result.status === 'ok' ? byId(result.states) : []
      this.placesInFile = result.status === 'places-unknown' ? byId(result.states) : null
      this.places = this.latePlaces ? this.latePlaces.places : this.placesInFile
      this.latePlaces = null
      this.states = this.states.reduce(
        (states, { sheetName, marks }) =>
          marks.reduce((all, mark) => addMark(all, sheetName, mark), states),
        this.inFile,
      )
    }
    this.rebuild()
    session.told(result)
  }

  /**
   * Runs a save, from before its first wait to its end. Nothing that was hidden
   * during it is given to the model before it is over.
   */
  async whileSaving<T>(run: () => Promise<T>): Promise<T> {
    let over = (): void => {}
    const end = new Promise<void>((resolve) => (over = resolve))
    this.save = { held: this.states, places: this.places, reopened: false, end }
    try {
      return await run()
    } finally {
      this.save = null
      over()
      this.rebuild()
    }
  }

  /** Hides the cells at `onScreen`; false when none of them is in the file yet. */
  add(
    sheetId: string,
    onScreen: MarkKey,
    { label, previousFill = null }: Pick<RedactionMark, 'label' | 'previousFill'>,
  ): boolean {
    const areas = areaInFile(onScreen, this.opsOf(sheetId))
    this.set(
      areas.reduce(
        (states, area) => addMark(states, sheetId, { ...area, label, previousFill }),
        this.states,
      ),
    )
    return areas.length > 0
  }

  /**
   * Takes the cells at `onScreen` out of every mark, and returns what was taken.
   * null, and nothing changes, when another cell would come to light with them: a
   * row put into a mark is hidden by it, but is in no piece the file can keep.
   */
  clear(
    sheetId: string,
    onScreen: MarkKey,
  ): (MarkKey & Pick<RedactionMark, 'previousFill'>)[] | null {
    const ops = this.opsOf(sheetId)
    const holes = areaInFile(onScreen, ops)
    const taken: RedactionMark[] = []
    const cut: RedactionMark[] = []
    const marks = (mark: RedactionMark): RedactionMark[] => {
      const cuts = holes.flatMap((hole) => overlap(mark, hole) ?? [])
      if (cuts.length === 0) return [mark]
      cut.push(mark)
      taken.push(...cuts.map((area) => ({ ...mark, ...area })))
      return cuts
        .reduce((parts, cut) => parts.flatMap((part) => without(part, cut)), [mark as MarkKey])
        .map((area) => ({ ...mark, ...area }))
    }
    const states = this.states.map((state) =>
      state.sheetName === sheetId ? { ...state, marks: state.marks.flatMap(marks) } : state,
    )
    const left = shiftMarksThroughOps(
      states.find((state) => state.sheetName === sheetId)?.marks ?? [],
      ops,
    )
    const others = shiftMarksThroughOps(cut, ops).flatMap((area) => without(area, onScreen))
    if (!others.every((area) => isCovered(area, left))) return null
    if (taken.length > 0) this.set(states.filter((state) => state.marks.length > 0))
    return shiftMarksThroughOps(taken, ops)
  }

  /** Cells that stop to look hidden during a save stay withheld until it is over. */
  hold(sheetId: string, onScreen: readonly MarkKey[]): void {
    if (!this.save) return
    const marks = onScreen
      .flatMap((area) => areaInFile(area, this.opsOf(sheetId)))
      .map((area) => ({ ...area, label: UNKNOWN_REDACTION_LABEL }))
    this.save.held = [...this.save.held, { sheetName: sheetId, marks }]
    this.rebuild()
  }

  /** The marks as the grid shows them: what a right-click is about. */
  onScreen(): RedactionIndex {
    return this.index(this.states)
  }

  labels(): string[] {
    return labelsIn(this.states)
  }

  /** What the file points at, by the names the sheets have now; null when the places are known. */
  get placesUnknown(): States | null {
    if (this.places === null || !this.session) return null
    const { sheets, journal } = this.session
    const nameOf = new Map(sheets.map(({ id, name }) => [id, name]))
    return this.places
      .filter((state) => !journal.sheets.removed.has(state.sheetName))
      .map(({ sheetName: id, marks }) => ({
        sheetName: journal.sheets.renamed.get(id) ?? nameOf.get(id) ?? id,
        marks,
      }))
  }

  /**
   * Takes the cells at `onScreen` out of the places the file points at. Once it
   * points at none, the places are known again. Returns both sides for the undo,
   * null when they were known already.
   */
  showPlaces(
    sheetId: string,
    onScreen: MarkKey,
  ): { readonly before: States; readonly after: States | null } | null {
    const before = this.places
    if (before === null) return null
    const left = before.flatMap((state) => {
      if (state.sheetName !== sheetId) return [state]
      const marks = state.marks.flatMap((mark) =>
        without(mark, onScreen).map((area) => ({ ...mark, ...area })),
      )
      return marks.length > 0 ? [{ ...state, marks }] : []
    })
    const removed = this.session?.journal.sheets.removed
    const after = left.some((state) => !removed?.has(state.sheetName)) ? left : null
    this.setPlaces(after)
    return { before, after }
  }

  setPlaces(places: States | null): void {
    this.places = places
    this.rebuild()
  }

  /** What a save sends: by the sheet names of the file, null leaves the file's marks alone. */
  forSave(): RedactionSave | null {
    if (this.inFile === null || !this.session) return null
    const { sheets, journal } = this.session
    const nameOf = new Map(sheets.map(({ id, name }) => [id, name]))
    if (this.places !== null) {
      return {
        placesUnknown: this.places.map(({ sheetName: id, marks }) => ({
          sheetName: nameOf.get(id) ?? id,
          marks,
        })),
      }
    }
    return this.states.flatMap(({ sheetName: id, marks }) => {
      const added = journal.sheets.added.get(id)
      if (!added) return [{ sheetName: nameOf.get(id) ?? id, marks }]
      return journal.sheets.removed.has(id) ? [] : [{ sheetName: added.name, added: true, marks }]
    })
  }

  /**
   * Whether a save would leave marks it does not know on the wrong cells: they
   * stay as they are in the file, while rows, columns or sheets change.
   */
  get blocksSave(): boolean {
    if (!this.session || this.inFile !== null) return false
    const { structuralOps, sheets } = this.session.journal
    return (
      [...structuralOps.values()].some((ops) => ops.some((op) => 'index' in op)) ||
      sheets.orderDirty ||
      sheets.added.size + sheets.removed.size + sheets.renamed.size > 0
    )
  }

  /** Whether a save would change the marks in the file. */
  pending(): boolean {
    if (this.inFile === null) return false
    return (
      hasPendingRedactionChange(this.states, this.inFile) ||
      JSON.stringify(this.places) !== JSON.stringify(this.placesInFile)
    )
  }

  /** After the rows, columns or marks changed. */
  rebuild(): void {
    this.indexRef.current =
      this.session === null
        ? NO_REDACTIONS
        : this.inFile === null || this.save?.reopened
          ? WITHHELD_UNKNOWN
          : this.places !== null || this.save?.places
            ? PLACES_UNKNOWN
            : this.index([...this.states, ...(this.save?.held ?? [])])
  }

  private set(states: States): void {
    // also those that came in after the save began, before they are taken off
    if (this.save) this.save.held = [...this.save.held, ...this.states, ...states]
    this.states = states
    this.rebuild()
  }

  private opsOf(sheetId: string): readonly StructuralJournalOp[] {
    return this.session?.journal.structuralOps.get(sheetId) ?? []
  }

  private index(states: States): RedactionIndex {
    const ids = [...new Set(states.map((state) => state.sheetName))]
    return indexFor(
      statesOnScreen(states, (id) => this.opsOf(id)),
      ids.map((id) => ({ id, name: id })),
    )
  }
}
