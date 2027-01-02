/**
 * What looks hidden from the model is hidden from it.
 *
 * A mark stays on its rectangle while a cell can go elsewhere: cut, drag, sort,
 * copy, a duplicated sheet, an undo. The fill the command gave the cell
 * (`MARK_FILL`) goes with it. So a cell is withheld when it has a mark or that
 * fill. A reader's own fill of exactly that colour counts too: too much is
 * withheld then, never too little.
 *
 * The fill is asked of the grid at the moment of reading. Cells that are not in
 * the grid are answered from the file's styles, which `ready()` reads once per
 * session and only when the file has a style of that colour. Until then, or if
 * the read fails or does not end, those cells are withheld.
 */
import type { IStyleData, Nullable, Styles, Worksheet } from '@univerjs/core'

import type { CellMark, RedactionIndex } from './ai/redact'
import { UNKNOWN_REDACTION_LABEL } from './ai/redact-load'
import { MARKS_WAIT_MS } from './redaction-marks'
import { overlap } from './redact-actions'
import { isMarkFill } from './redact-tint'
import { lazyFileSheetId, type LazyWorkbookState, type UniverRuntime } from './univer-state'
import { fileToScreen, screenToFile } from './view-transform'

/** Cells read per request, the budget the range readers use. */
const BATCH_CELLS = 18_000
const PARALLEL_READS = 4
const INDEXING_RETRY_MS = 200
const LAST = Number.MAX_SAFE_INTEGER

type Area = Omit<CellMark, 'label'>
/** file row → the columns with the fill */
type SheetLook = Map<number, Set<number>>
/** A part of a sheet whose styles are not read yet. */
interface Unread {
  readonly sheetId: string
  readonly range: { startRow: number; endRow: number; startColumn: number; endColumn: number }
}
interface FileLook {
  readonly sheets: ReadonlyMap<string, SheetLook>
  readonly unread: Set<Unread>
  /** how many parts of each sheet are in `unread` */
  readonly left: Map<string, number>
}

const NO_ROWS: ReadonlyMap<number, ReadonlySet<number>> = new Map()

interface SheetView {
  readonly core: Worksheet
  readonly styles: Styles
  readonly byStyleId: Map<string, boolean | undefined>
  readonly rows: Map<number, boolean | undefined>
  readonly columns: Map<number, boolean | undefined>
  areas?: readonly Area[]
}

/** Whether a style has the fill, another one, or says nothing of it. */
function fillVerdict(style: Nullable<IStyleData>): boolean | undefined {
  return style?.bg === undefined ? undefined : isMarkFill(style.bg?.rgb)
}

export class RedactionLook {
  private views = new Map<string, SheetView | null>()
  private readonly inFile = new WeakMap<LazyWorkbookState, FileLook>()
  private readonly reading = new WeakMap<LazyWorkbookState, Promise<void>>()
  private readonly marked = new WeakMap<object, Set<number>>()

  constructor(
    private readonly runtime: () => UniverRuntime | null,
    private readonly workbook: () => LazyWorkbookState | null,
  ) {}

  /** `marks`, and every cell that only looks hidden. */
  over(marks: RedactionIndex): RedactionIndex {
    if (marks.closed) return marks
    const areas = (sheetId: string): CellMark[] =>
      this.areas(sheetId).map((area) => ({ ...area, label: UNKNOWN_REDACTION_LABEL }))
    return {
      // whether a cell has the fill is only known by looking
      isEmpty: false,
      sheetIds: marks.sheetIds,
      labelAt: (sheetId, row, column) =>
        marks.labelAt(sheetId, row, column) ??
        (this.hidden(sheetId, row, column) ? UNKNOWN_REDACTION_LABEL : null),
      labelsFor: (sheetId) => [
        ...new Set([
          ...marks.labelsFor(sheetId),
          ...(this.areas(sheetId).length > 0 ? [UNKNOWN_REDACTION_LABEL] : []),
        ]),
      ],
      marksFor: (sheetId) => [...marks.marksFor(sheetId), ...areas(sheetId)],
    }
  }

  /** Once the cells outside the grid are known too, or not within the limit: asking again goes on. */
  async ready(): Promise<void> {
    const state = this.workbook()
    if (!state || state.flags.preloadComplete || this.fileStyles(state).size === 0) return
    let reading = this.reading.get(state)
    if (!reading) {
      reading = this.readFile(state).then((all) => void (all || this.reading.delete(state)))
      this.reading.set(state, reading)
    }
    await reading
  }

  /** The cells of a sheet that have the fill, as rectangles. */
  areas(sheetId: string): readonly Area[] {
    const view = this.view(sheetId)
    if (!view) return []
    return (view.areas ??= [...this.gridAreas(view), ...this.fileAreas(sheetId, view)])
  }

  /**
   * The cells of `within` that are known to show the fill: not one with a fill
   * of its own on a row or column that has ours, and none that is not read yet.
   */
  shown(sheetId: string, within: Area): readonly Area[] {
    const view = this.view(sheetId)
    if (!view) return []
    const own = new Map<number, Map<number, boolean>>()
    view.core.getCellMatrix().forValue((row, column, cell) => {
      const fill = cell?.s ? this.ownFill(view, cell.s) : undefined
      if (fill === undefined || row < within.startRow || row > within.endRow) return
      if (!own.has(row)) own.set(row, new Map())
      own.get(row)!.set(column, fill)
    })
    const runs = new Runs()
    const lastColumn = Math.min(within.endColumn, view.core.getColumnCount() - 1)
    const lastRow = Math.min(within.endRow, view.core.getRowCount() - 1)
    const columns: number[] = []
    for (let column = within.startColumn; column <= lastColumn; column++) {
      if (this.columnFill(view, column)) columns.push(column)
    }
    for (let row = within.startRow; row <= lastRow; row++) {
      const cells = own.get(row)
      const fill = this.rowFill(view, row)
      if (fill) {
        for (let column = within.startColumn; column <= lastColumn; column++) {
          if (cells?.get(column) !== false) runs.add(row, column)
        }
        continue
      }
      if (fill === undefined) {
        for (const column of columns) if (cells?.get(column) !== false) runs.add(row, column)
      }
      for (const [column, ours] of cells ?? []) if (ours) runs.add(row, column)
    }
    const state = this.workbook()
    const known = state && (state.flags.preloadComplete || this.lookInFile(state, sheetId))
    const inFile = known ? this.fileAreas(sheetId, view) : []
    return [...runs.areas, ...inFile].flatMap((area) => overlap(area, within) ?? [])
  }

  private hidden(sheetId: string, row: number, column: number): boolean {
    const view = this.view(sheetId)
    if (!view) return false
    const own = this.ownFill(view, view.core.getCellRaw(row, column)?.s)
    if (own ?? (this.rowFill(view, row) || this.columnFill(view, column))) return true
    // an edit carried over a save is not in the grid at once
    const state = this.workbook()
    if (state && this.journalFill(state, sheetId, row, column)) return true
    return this.outsideGrid(sheetId, row, column) && this.hiddenInFile(sheetId, row, column)
  }

  /** Good for the synchronous stretch it is asked in: the grid may change after it. */
  private view(sheetId: string): SheetView | null {
    const known = this.views.get(sheetId)
    if (known !== undefined) return known
    if (this.views.size === 0) queueMicrotask(() => this.views.clear())
    const workbook = this.runtime()?.univerAPI.getActiveWorkbook()
    const core = workbook?.getSheetBySheetId(sheetId)?.getSheet()
    const view =
      workbook && core
        ? {
            core,
            styles: workbook.getWorkbook().getStyles(),
            byStyleId: new Map(),
            rows: new Map(),
            columns: new Map(),
          }
        : null
    this.views.set(sheetId, view)
    return view
  }

  private ownFill(view: SheetView, style: string | Nullable<IStyleData>): boolean | undefined {
    if (!style) return undefined
    if (typeof style !== 'string') return fillVerdict(style)
    if (!view.byStyleId.has(style)) view.byStyleId.set(style, fillVerdict(view.styles.get(style)))
    return view.byStyleId.get(style)
  }

  private rowFill(view: SheetView, row: number): boolean | undefined {
    if (!view.rows.has(row)) view.rows.set(row, this.ownFill(view, view.core.getRowStyle(row)))
    return view.rows.get(row)
  }

  private columnFill(view: SheetView, column: number): boolean | undefined {
    if (!view.columns.has(column))
      view.columns.set(column, this.ownFill(view, view.core.getColumnStyle(column)))
    return view.columns.get(column)
  }

  private gridAreas(view: SheetView): Area[] {
    const areas: Area[] = []
    for (const row of Object.keys(view.core.getRowManager().getRowData()).map(Number)) {
      if (this.rowFill(view, row))
        areas.push({ startRow: row, endRow: row, startColumn: 0, endColumn: LAST })
    }
    for (const column of Object.keys(view.core.getColumnManager().getColumnData()).map(Number)) {
      if (this.columnFill(view, column))
        areas.push({ startRow: 0, endRow: LAST, startColumn: column, endColumn: column })
    }
    const runs = new Runs()
    view.core.getCellMatrix().forValue((row, column, cell) => {
      if (cell?.s && this.ownFill(view, cell.s)) runs.add(row, column)
    })
    return [...areas, ...runs.areas]
  }

  private fileStyles(state: LazyWorkbookState): Set<number> {
    const { styles } = state.file
    let marked = this.marked.get(styles)
    if (!marked) {
      marked = new Set(
        styles.flatMap((style, index) => (isMarkFill(style?.fillColor) ? [index] : [])),
      )
      this.marked.set(styles, marked)
    }
    return marked
  }

  private outsideGrid(sheetId: string, row: number, column: number): boolean {
    const state = this.workbook()
    if (!state || state.flags.preloadComplete) return false
    const loaded = state.loadedRanges.get(sheetId)
    return !(
      loaded &&
      row >= loaded.startRow &&
      row <= loaded.endRow &&
      column >= loaded.startColumn &&
      column <= loaded.endColumn
    )
  }

  /** What this session's own edits say of a cell the grid has let go of. */
  private journalFill(
    state: LazyWorkbookState,
    sheetId: string,
    row: number,
    column: number,
  ): boolean | undefined {
    const entry = state.editJournal.cells.get(sheetId)?.get(`${row}:${column}`)
    if (entry?.style?.fillColor !== undefined) return isMarkFill(entry.style.fillColor)
    return entry?.styleReset ? false : undefined
  }

  /** null: not known */
  private lookInFile(
    state: LazyWorkbookState,
    sheetId: string,
  ): ReadonlyMap<number, ReadonlySet<number>> | null {
    const fileSheetId = lazyFileSheetId(state, sheetId)
    if (!state.file.sheets.some((sheet) => sheet.id === fileSheetId)) return NO_ROWS
    if (this.fileStyles(state).size === 0) return NO_ROWS
    const look = this.inFile.get(state)
    if (!look || look.left.get(fileSheetId)) return null
    return look.sheets.get(fileSheetId) ?? NO_ROWS
  }

  private hiddenInFile(sheetId: string, row: number, column: number): boolean {
    const state = this.workbook()
    if (!state) return false
    const edited = this.journalFill(state, sheetId, row, column)
    if (edited !== undefined) return edited
    const look = this.lookInFile(state, sheetId)
    if (look === null) return true
    if (look.size === 0) return false
    const ops = state.editJournal.structuralOps.get(sheetId) ?? []
    const fileRow = screenToFile(ops, 'row', row)
    const fileColumn = screenToFile(ops, 'column', column)
    return fileRow !== null && fileColumn !== null && !!look.get(fileRow)?.has(fileColumn)
  }

  private fileAreas(sheetId: string, view: SheetView): Area[] {
    const state = this.workbook()
    if (!state) return []
    const look = state.flags.preloadComplete ? NO_ROWS : this.lookInFile(state, sheetId)
    if (look === null) return [{ startRow: 0, endRow: LAST, startColumn: 0, endColumn: LAST }]
    const ops = state.editJournal.structuralOps.get(sheetId) ?? []
    const runs = new Runs()
    for (const [fileRow, columns] of look) {
      const row = fileToScreen(ops, 'row', fileRow)
      if (row === null) continue
      for (const fileColumn of columns) {
        const column = fileToScreen(ops, 'column', fileColumn)
        if (
          column !== null &&
          this.outsideGrid(sheetId, row, column) &&
          this.journalFill(state, sheetId, row, column) === undefined
        )
          runs.add(row, column)
      }
    }
    for (const entry of state.editJournal.cells.get(sheetId)?.values() ?? []) {
      if (
        isMarkFill(entry.style?.fillColor) &&
        !this.ownFill(view, view.core.getCellRaw(entry.row, entry.column)?.s)
      )
        runs.add(entry.row, entry.column)
    }
    return runs.areas
  }

  /** Reads what is not read yet, as far as the time goes; true once all of it is. */
  private async readFile(state: LazyWorkbookState): Promise<boolean> {
    const marked = this.fileStyles(state)
    const look = this.inFile.get(state) ?? this.nothingRead(state)
    this.inFile.set(state, look)
    const parts = look.unread.values()
    let over = false
    const read = async ({ sheetId, range }: Unread): Promise<boolean> => {
      for (;;) {
        const { sessionId } = state.file
        const result = await window.desktopApi.readWorkbookRange({ sessionId, sheetId, range })
        const { indexingComplete, indexedThroughRow } = result
        if (!indexingComplete && (indexedThroughRow ?? -1) < range.endRow) {
          if (over || this.workbook() !== state) return false
          await new Promise((resolve) => setTimeout(resolve, INDEXING_RETRY_MS))
          continue
        }
        const rows = look.sheets.get(sheetId)!
        for (const { row, column, styleIndex } of result.cells) {
          if (styleIndex === undefined || !marked.has(styleIndex)) continue
          const columns = rows.get(row)
          if (columns) columns.add(column)
          else rows.set(row, new Set([column]))
        }
        return true
      }
    }
    const reader = async (): Promise<void> => {
      for (const part of parts) {
        if (over || this.workbook() !== state) return
        try {
          if ((await read(part)) && look.unread.delete(part))
            look.left.set(part.sheetId, look.left.get(part.sheetId)! - 1)
        } catch (error: unknown) {
          console.warn('[sheets] cannot read the cell styles, the sheet stays withheld', error)
        }
      }
    }
    let limit: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.all(Array.from({ length: PARALLEL_READS }, reader)),
      new Promise<void>((resolve) => (limit = setTimeout(resolve, MARKS_WAIT_MS))),
    ])
    clearTimeout(limit)
    over = true
    this.views.clear()
    return look.unread.size === 0
  }

  private nothingRead(state: LazyWorkbookState): FileLook {
    const unread = new Set<Unread>()
    const left = new Map<string, number>()
    for (const { id, rowCount, columnCount } of state.file.sheets) {
      if (rowCount <= 0 || columnCount <= 0) continue
      const batch = Math.max(1, Math.floor(BATCH_CELLS / columnCount))
      for (let startRow = 0; startRow < rowCount; startRow += batch) {
        const endRow = Math.min(startRow + batch, rowCount) - 1
        unread.add({
          sheetId: id,
          range: { startRow, endRow, startColumn: 0, endColumn: columnCount - 1 },
        })
        left.set(id, (left.get(id) ?? 0) + 1)
      }
    }
    return { sheets: new Map(state.file.sheets.map(({ id }) => [id, new Map()])), unread, left }
  }
}

/** Joins cells that lie below each other. */
class Runs {
  readonly areas: { -readonly [K in keyof Area]: Area[K] }[] = []
  private readonly last = new Map<number, (typeof this.areas)[number]>()

  add(row: number, column: number): void {
    const run = this.last.get(column)
    if (run && row >= run.startRow && row <= run.endRow + 1) {
      run.endRow = Math.max(run.endRow, row)
      return
    }
    const area = { startRow: row, endRow: row, startColumn: column, endColumn: column }
    this.last.set(column, area)
    this.areas.push(area)
  }
}
