/**
 * One undo step for a whole batch of commands: who owns it, what it wrote, and whether its undo
 * is proven to take it back. One batch is open at a time, and only while its change is being made:
 * an apply waits for those before it in `inBatchTurn`, and the person may only look meanwhile
 * (look-only.ts).
 */
import { IUndoRedoService } from '@univerjs/core'
import type { WorkbookOperation } from '@genoffice/xlsx-gateway/domain/workbook-dsl'

import type { UniverRuntime } from './univer-state'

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
  /** the one entry that holds this batch alone, while nothing lies on top of it */
  soleEntry(): object | undefined
  settle(): void
}

let open: UndoBatch | null = null

export function openUndoBatch(): UndoBatch | null {
  return open
}

/**
 * All commands until `settle` merge into a single undo entry. Refuses, with nothing touched, while
 * another batch is open.
 */
export function beginUndoBatch(runtime: UniverRuntime): UndoBatch {
  if (open) throw new Error('Another change is still being made.')
  const unitId = runtime.univerAPI.getActiveWorkbook()?.getId() ?? null
  const service = unitId
    ? (runtime.univer.__getInjector().get(IUndoRedoService) as unknown as UndoService)
    : null
  const batching = unitId ? service?.__tempBatchingUndoRedo(unitId) : undefined
  let waiting = false
  const batch: UndoBatch = {
    unitId,
    entries: [],
    cells: 0,
    dropped: false,
    wrote: false,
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

/** set from the call that starts a change until that call is over */
let starting = false

/** A change is being made, or is next. */
export function changeRunning(): boolean {
  return open !== null || taken > 0
}

/** The call that started the change is still going on: one click may send several commands, and
 * the first of them may be the change. */
export function changeStarting(): boolean {
  return starting
}

/** what runs at this moment is the batch's own, not the person's while it waits */
export function insideBatch(): boolean {
  return open !== null && !open.waiting
}

/** Runs `work`, which opens a batch, once those before it are over. */
export function inBatchTurn<T>(work: () => Promise<T>): Promise<T> {
  if (taken === 0) {
    starting = true
    queueMicrotask(() => (starting = false))
  }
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
 * The ops whose undo is offered: those that write values, formulas and formats, and move nothing.
 * Rows, columns, sheets and tables carry what the undo stack does not put back (the anchors of
 * server comments, links, the journal's own records). An op is added only with a test in the
 * running app where undo gives the same file again, server comments included.
 */
export const UNDOABLE_OPS: ReadonlySet<WorkbookOperation['op']> = new Set([
  'set_cell',
  'set_formula',
  'clear_cell',
  'set_range',
  'clear_range',
  'fill_range',
  'copy_range',
  'convert_to_values',
  'find_replace',
  'sort_range',
  'format_range',
])

/** The undo entry that takes back an apply which ran `ops` to the end, or nothing. */
export function provenUndo(
  batch: UndoBatch,
  ops: Iterable<WorkbookOperation['op']>,
): object | undefined {
  return [...ops].every((op) => UNDOABLE_OPS.has(op)) ? batch.soleEntry() : undefined
}
