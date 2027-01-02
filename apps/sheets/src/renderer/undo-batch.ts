/**
 * One undo step for a whole batch of commands: who owns it, what it wrote, and whether its undo
 * is proven to take it back. One batch is open at a time, and only while its change is being made:
 * an apply waits for those before it in `inBatchTurn`, an action on rows, columns or tables is
 * refused while `changeRunning`.
 */
import { IUndoRedoService } from '@univerjs/core'
import type { WorkbookOperation } from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import type { ProvenUndo } from '@genoffice/xlsx-gateway/domain/workbook.types'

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
  /** an apply of Mind's: anything else writes for the person, or is not known */
  readonly mind: boolean
  /** `foreignWrites()` at the batch's first write */
  foreignBefore: number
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
export function beginUndoBatch(runtime: UniverRuntime, { mind = false } = {}): UndoBatch {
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
    mind,
    foreignBefore: 0,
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

let foreign = 0
/** what is written now is accounted for already */
let accounted = false

/** How many writes reached the workbook that are not an apply of Mind's. It only goes up, so it is
 * the same again only when there was none. */
export function foreignWrites(): number {
  return foreign
}

const watchers = new Set<() => void>()
let telling = false

/** `told` runs after foreign writes, once for all that were made together. */
export function onForeignWrite(told: () => void): () => void {
  watchers.add(told)
  return () => watchers.delete(told)
}

function countForeign(): void {
  foreign += 1
  if (telling || watchers.size === 0) return
  telling = true
  queueMicrotask(() => {
    telling = false
    for (const told of watchers) told()
  })
}

/**
 * The workbook changes now. Said where it changes: by `writing` for the edit journal and by the
 * undo service for what goes on its stack, so that nobody who writes has to say who they are. A
 * write is Mind's only inside its own open batch that does not wait; all else counts as foreign.
 * What a file load or a scroll installs comes to neither place (`journalSuppression`).
 */
export function noteWrite(): void {
  if (accounted) return
  const batch = insideBatch() ? open : null
  if (batch && !batch.wrote) {
    batch.wrote = true
    batch.foreignBefore = foreign
  }
  if (!batch?.mind) countForeign()
}

/** A copy of cells that are written already, like the values a chart keeps: whoever wrote the
 * cells is counted, and it follows them again when they are taken back. */
export function copyFromCells(write: () => void): void {
  const before = accounted
  accounted = true
  try {
    write()
  } finally {
    accounted = before
  }
}

/** Mind's own undo of its last turns, which leaves the turns before them as they were. Univer's
 * undo waits for nothing outside, so nothing of the person's can come in between. */
export async function takeBack(undo: () => Promise<void>): Promise<void> {
  accounted = true
  try {
    await undo()
  } finally {
    accounted = false
  }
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

/** The undo that takes back an apply which ran `ops` to the end, or nothing. */
export function provenUndo(
  batch: UndoBatch,
  ops: Iterable<WorkbookOperation['op']>,
): ProvenUndo | undefined {
  const entry = [...ops].every((op) => UNDOABLE_OPS.has(op)) ? batch.soleEntry() : undefined
  return entry && { entry, foreignBefore: batch.foreignBefore }
}
