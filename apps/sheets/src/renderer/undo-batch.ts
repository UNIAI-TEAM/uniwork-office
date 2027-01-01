/**
 * One undo step for a whole batch of commands: who owns it, what it wrote, and whether its undo
 * is proven to take it back. One batch is open at a time; everything that needs one takes its turn
 * in `inBatchTurn`.
 */
import { IUndoRedoService } from '@univerjs/core'
import type { WorkbookOperation } from '@genoffice/xlsx-gateway/domain/workbook-dsl'

import { t } from './i18n/locale'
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
  /** a command of the batch has changed the workbook, kept in the history or not */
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

let turns: Promise<unknown> = Promise.resolve()
let taken = 0

/** Runs `work`, which opens a batch, once those before it are over; says so when it has to wait. */
export function inBatchTurn<T>(
  work: () => Promise<T>,
  setMessage: (message: string) => void,
): Promise<T> {
  const waits = taken > 0
  if (waits) setMessage(t('appWaitsForChange'))
  taken += 1
  const run = turns
    .then(() => {
      if (waits) setMessage(t('appReadyInitial'))
      return work()
    })
    .finally(() => {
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
 * Where each op leaves what it changes. `stack`: every change is in the undo entry, which puts
 * back what the edit journal keeps of it too. `journal`: nothing is on the stack. `both`: a part
 * is not. An op is `stack` only with a test that takes it back whole.
 */
export const OP_STORAGE: Record<WorkbookOperation['op'], 'stack' | 'journal' | 'both'> = {
  set_cell: 'stack',
  set_formula: 'stack',
  clear_cell: 'stack',
  set_range: 'stack',
  clear_range: 'stack',
  fill_range: 'stack',
  copy_range: 'stack',
  convert_to_values: 'stack',
  find_replace: 'stack',
  sort_range: 'stack',
  format_range: 'stack',
  merge_cells: 'stack',
  unmerge_cells: 'stack',
  insert_rows: 'stack',
  delete_rows: 'stack',
  insert_cols: 'stack',
  delete_cols: 'stack',
  set_row_height: 'stack',
  set_col_width: 'stack',
  set_rows_hidden: 'stack',
  set_cols_hidden: 'stack',
  set_freeze: 'stack',
  add_sheet: 'stack',
  rename_sheet: 'stack',
  duplicate_sheet: 'stack',
  move_sheet: 'stack',
  set_sheet_hidden: 'stack',
  set_filter: 'stack',
  clear_filter: 'stack',
  set_filter_criteria: 'stack',
  add_conditional_format: 'stack',
  clear_conditional_formats: 'stack',
  set_data_validation: 'stack',
  add_defined_name: 'stack',
  delete_defined_name: 'stack',
  add_chart: 'stack',
  edit_chart: 'stack',
  add_shape: 'stack',
  add_image: 'stack',
  delete_visual: 'stack',
  // what is not put back: the sheet's comment threads, and those a move lands on
  delete_sheet: 'both',
  move_range: 'both',
  // the link's address is the journal's alone; the stack holds how the cell looks
  set_hyperlink: 'both',
  // the table and the pivot are the journal's; the stack holds the cells
  add_table: 'both',
  add_table_row: 'both',
  add_table_column: 'both',
  delete_table_row: 'both',
  delete_table_column: 'both',
  add_pivot: 'both',
  refresh_pivot: 'both',
  delete_table: 'journal',
  edit_shape: 'journal',
  add_sparkline: 'journal',
  protect_sheet: 'journal',
  set_page_setup: 'journal',
  // changes the grid's notes by a bare mutation, which leaves no undo entry
  set_note: 'journal',
}

/**
 * The one answer to whether an apply can be taken back: the undo entry that does it, or nothing.
 * `ops` are those it ran, `whole` that it ran all it had to.
 */
export function provenUndo(
  batch: UndoBatch,
  ops: Iterable<WorkbookOperation['op']>,
  whole: boolean,
): object | undefined {
  return whole && [...ops].every((op) => OP_STORAGE[op] === 'stack') ? batch.soleEntry() : undefined
}
