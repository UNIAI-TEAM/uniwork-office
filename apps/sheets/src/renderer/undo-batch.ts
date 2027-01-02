/**
 * One undo step for a whole batch of commands: who owns it, what it wrote, and whether its undo
 * is proven to take it back. One batch is open at a time, and only while its change is being made:
 * an apply waits for those before it in `inBatchTurn`, an action on rows, columns or tables is
 * refused while `changeRunning`.
 */
import { ICommandService, IUndoRedoService, type ICellData, type Nullable } from '@univerjs/core'
import { SetRangeValuesMutation, type ISetRangeValuesMutationParams } from '@univerjs/sheets'
import type { WorkbookOperation } from '@genoffice/xlsx-gateway/domain/workbook-dsl'

import { UNDO_COMMAND } from './app-constants'
import { serverAnchorStore } from './server-comments/anchor-store'
import { journalSuppression, type UniverRuntime } from './univer-state'

/** the parts of Univer's service a batch works with */
export interface UndoService {
  _batchingStatus: Map<string, number>
  _getUndoStack(unitId: string): object[] | null
  _getRedoStack(unitId: string): object[] | null
  _updateStatus(): void
  __tempBatchingUndoRedo(unitId: string): { dispose(): void }
}

export interface UndoBatch {
  /** the workbook the batch edits */
  readonly unitId: string | null
  /** that workbook's stack entries the batch's commands merged into, oldest first: more than one
   * once the person changed the stack between two of them, none once `dropped` */
  entries: object[]
  cells: number
  /** past the cell budget: the batch keeps no undo entry */
  dropped: boolean
  /** the batch has changed the grid or the edit journal, kept in the history or not */
  wrote: boolean
  /** it waits for a load or a read: what is pushed meanwhile is the person's */
  waiting: boolean
  /** the cells the person gave a content to meanwhile, as `sheetId:row:column`, with the contents
   * that stand, the last one on top: the batch's later writes leave them */
  readonly typed: ReadonlyMap<string, readonly string[]>
  /** `serverAnchorStore.removals` when the batch began */
  readonly removals: number
  /** the one entry that holds this batch alone, while nothing lies on top of it */
  soleEntry(): object | undefined
  settle(): void
}

let open: UndoBatch | null = null

/** what a cell holds, to tell an undo that changes it from one that only names it again */
function contentIn({ v, f, p, t }: ICellData): string {
  if (f) return `f${f}`
  if (p) return `p${JSON.stringify(p)}`
  return v == null ? '' : JSON.stringify([v, t])
}

/** the cells a write of the person's gave a content to; their undo takes them out again */
function noteTyped(
  typed: Map<string, readonly string[]>,
  params: ISetRangeValuesMutationParams,
  held: (row: number, column: number) => Nullable<ICellData>,
): void {
  const undone = (params as { trigger?: string }).trigger === UNDO_COMMAND
  for (const [row, columns] of Object.entries(params.cellValue ?? {})) {
    for (const [column, cell] of Object.entries(columns ?? {})) {
      // a patch of the style alone says nothing of what the cell holds
      if (typeof cell !== 'object' || cell === null) continue
      if (!('v' in cell || 'f' in cell || 'p' in cell)) continue
      const key = `${params.subUnitId}:${row}:${column}`
      const stand = typed.get(key) ?? []
      // from the grid, which keeps a typed 1.0 as 1
      const now = contentIn(held(Number(row), Number(column)) ?? {})
      // an undo names the whole cell, also that of a colour: what it holds then stays typed
      const left = undone ? stand.slice(0, stand.lastIndexOf(now) + 1) : [...stand, now]
      if (left.length > 0) typed.set(key, left)
      else typed.delete(key)
    }
  }
}

/** What the person gives a content to from now on, as `UndoBatch.typed` keeps it. A command that
 * waits for its turn, or for a check before its batch, starts this when it is given. */
export interface TypedWatch {
  readonly typed: ReadonlyMap<string, readonly string[]>
  dispose(): void
}

export function watchTyped(runtime: UniverRuntime): TypedWatch {
  const workbook = runtime.univerAPI.getActiveWorkbook()
  const unitId = workbook?.getId()
  const typed = new Map<string, readonly string[]>()
  const commands = unitId ? runtime.univer.__getInjector().get(ICommandService) : undefined
  const listening = commands?.onCommandExecuted((command, options) => {
    // a write that is no batch's own, no load and no recalculation is the person's
    if (insideBatch() || journalSuppression.active || command.id !== SetRangeValuesMutation.id)
      return
    if ((options as { fromFormula?: boolean } | undefined)?.fromFormula) return
    const params = command.params as ISetRangeValuesMutationParams
    if (params.unitId !== unitId) return
    const sheet = workbook?.getSheetBySheetId(params.subUnitId)?.getSheet()
    noteTyped(typed, params, (row, column) => sheet?.getCellRaw(row, column))
  })
  return { typed, dispose: () => listening?.dispose() }
}

export function openUndoBatch(): UndoBatch | null {
  return open
}

/**
 * All commands until `settle` merge into a single undo entry. Refuses, with nothing touched, while
 * another batch is open.
 */
export function beginUndoBatch(
  runtime: UniverRuntime,
  watch: TypedWatch = watchTyped(runtime),
): UndoBatch {
  if (open) {
    watch.dispose()
    throw new Error('Another change is still being made.')
  }
  const unitId = runtime.univerAPI.getActiveWorkbook()?.getId() ?? null
  const service = unitId
    ? (runtime.univer.__getInjector().get(IUndoRedoService) as unknown as UndoService)
    : null
  const batching = unitId ? service?.__tempBatchingUndoRedo(unitId) : undefined
  let waiting = false
  const batch: UndoBatch = {
    unitId,
    typed: watch.typed,
    entries: [],
    cells: 0,
    dropped: false,
    wrote: false,
    removals: serverAnchorStore.removals,
    get waiting() {
      return waiting
    },
    set waiting(next) {
      waiting = next
      // Univer merges by this status: without it a step of the person's is an entry of its own,
      // and a batch Univer opens for them (Replace All) is not refused
      if (!unitId) return
      if (next) service?._batchingStatus.delete(unitId)
      else service?._batchingStatus.set(unitId, 0)
    },
    soleEntry() {
      const [entry, ...more] = batch.entries
      return unitId && more.length === 0 && service?._getUndoStack(unitId)?.at(-1) === entry
        ? entry
        : undefined
    },
    settle() {
      if (open !== batch) return
      open = null
      watch.dispose()
      batching?.dispose()
    },
  }
  open = batch
  return batch
}

/** Wraps every wait inside an open batch, so that what the person does meanwhile keeps an undo
 * entry of its own. `work` must write nothing undoable but through `whileBatchWrites`. */
export async function whileBatchWaits<T>(work: Promise<T>): Promise<T> {
  const batch = open
  if (batch) batch.waiting = true
  try {
    return await work
  } finally {
    if (batch && batch === open) batch.waiting = false
  }
}

/** a write of the batch's own in the middle of a wait */
export function whileBatchWrites(write: () => void): void {
  if (open) open.waiting = false
  try {
    write()
  } finally {
    if (open) open.waiting = true
  }
}

/** The edit journal changed. Said where it changes, so that a failure right after it is known to
 * have left something behind. */
export function markBatchWrite(): void {
  if (open && !open.waiting) open.wrote = true
}

let turns: Promise<unknown> = Promise.resolve()
let taken = 0

/** A change is being made, or is next: what points at a row, a column or a table now may point
 * elsewhere once it is over, so such an action of the person's is refused, never kept for later. */
export function changeRunning(): boolean {
  return open !== null || taken > 0
}

/** what runs at this moment is the batch's own, not the person's while it waits */
export function insideBatch(): boolean {
  return open !== null && !open.waiting
}

/** Runs `work`, which opens a batch, once those before it are over. */
export function inBatchTurn<T>(work: () => Promise<T>): Promise<T> {
  taken += 1
  const run = turns.then(work).finally(() => {
    taken -= 1
  })
  // without what it came to: that would keep the last apply's undo entry alive
  turns = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/**
 * The ops the workbook's undo leaves something of behind: their record stays in the edit journal,
 * or, for a note, they push no undo step at all.
 */
export const LEAVES_BEHIND: ReadonlySet<WorkbookOperation['op']> = new Set([
  'set_hyperlink',
  'set_note',
  'add_table',
  'add_table_row',
  'add_table_column',
  'delete_table_column',
  'delete_table',
  'add_pivot',
  'refresh_pivot',
  'set_page_setup',
  'protect_sheet',
  'add_sparkline',
  'edit_shape',
])

/** The undo entry that takes back all an apply of `ops` did, or nothing. */
export function provenUndo(
  batch: UndoBatch,
  ops: Iterable<WorkbookOperation['op']>,
): object | undefined {
  // undo brings a deleted row or sheet back, not the server comment that was anchored in it
  if (serverAnchorStore.removals !== batch.removals) return undefined
  return [...ops].some((op) => LEAVES_BEHIND.has(op)) ? undefined : batch.soleEntry()
}
