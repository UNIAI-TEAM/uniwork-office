import { LocalUndoRedoService } from '@univerjs/core'
import { afterEach, describe, expect, it } from 'vitest'

import { beginUndoBatch, type UndoBatch } from '../src/renderer/undo-batch'
import {
  AI_UNDO_CELL_BUDGET,
  installJournalSuppressionUndoFilter,
  undoPayloadCells,
  undoSuppression,
  type UniverRuntime,
} from '../src/renderer/univer-state'

function setRangeItem(cells: number) {
  const cellValue: Record<number, Record<number, object>> = {}
  for (let r = 0; r * 10 < cells; r++) {
    const row: Record<number, object> = {}
    for (let c = 0; c < 10 && r * 10 + c < cells; c++) row[c] = { v: 1 }
    cellValue[r] = row
  }
  return { unitID: 'wb', undoMutations: [], redoMutations: [{ params: { cellValue } }] }
}

/// The real Univer service internals the patched pushUndoRedo touches.
function fakeService(stack: unknown[], redoStack: unknown[] = []) {
  return {
    _getRedoStack: () => redoStack,
    _getUndoStack: () => stack,
    _pitchUndoElement: () => (stack.length ? stack[stack.length - 1] : null),
    _batchingStatus: new Map(),
    _updateStatus: () => {},
    _tryBatchingElements: (
      LocalUndoRedoService.prototype as unknown as { _tryBatchingElements: () => void }
    )._tryBatchingElements,
    __tempBatchingUndoRedo: () => ({ dispose: () => {} }),
    onCommandExecuted: () => ({ dispose: () => {} }),
  }
}

let batch: UndoBatch | undefined
/** opens a batch on the service, and pushes to it as Univer's commands do */
function open(service: ReturnType<typeof fakeService>) {
  batch = beginUndoBatch({
    univerAPI: { getActiveWorkbook: () => ({ getId: () => 'wb' }) },
    univer: { __getInjector: () => ({ get: () => service }) },
  } as unknown as UniverRuntime)
  const push = (item: unknown) =>
    (LocalUndoRedoService.prototype.pushUndoRedo as (i: unknown) => void).call(service, item)
  return { batch, push }
}

describe('AI bulk-apply undo budget', () => {
  installJournalSuppressionUndoFilter()
  afterEach(() => batch?.settle())

  it('counts payload cells with a bounded walk', () => {
    expect(undoPayloadCells(setRangeItem(250), 1000)).toBe(250)
    expect(undoPayloadCells({ unitID: 'wb' }, 1000)).toBe(0)
    expect(
      undoPayloadCells({ unitID: 'wb', redoMutations: [{ params: { style: {} } }] }, 1000),
    ).toBe(0)
  })

  it('keeps entries pushed while undoSuppression is active off the stack', () => {
    const stack: unknown[] = []
    const { batch, push } = open(fakeService(stack))
    undoSuppression.active = true
    try {
      push(setRangeItem(1))
    } finally {
      undoSuppression.active = false
    }
    push(setRangeItem(1))
    expect(stack.length).toBe(1)
    expect(batch.entries).toEqual(stack)
  })

  it('keeps a batch under the budget on the stack', () => {
    const stack: unknown[] = []
    const { batch, push } = open(fakeService(stack))
    push({ unitID: 'cell-editor', undoMutations: [], redoMutations: [] })
    push(setRangeItem(500))
    push(setRangeItem(500))
    expect(stack.length).toBe(2)
    expect(batch.dropped).toBe(false)
    // the reply's roll-back pins the entry the batch began with
    expect(batch.entries).toEqual([stack[1]])
  })

  it('discards the whole batch once the cumulative payload crosses the budget', () => {
    const stack: unknown[] = []
    const { batch, push } = open(fakeService(stack))
    push(setRangeItem(AI_UNDO_CELL_BUDGET))
    expect(stack.length).toBe(1)
    // The next chunk crosses the budget: the already-pushed part of the batch
    // must go too, or undo would revert only some chunks of the operation.
    push(setRangeItem(10))
    expect(stack.length).toBe(0)
    expect(batch.dropped).toBe(true)
    expect(batch.entries).toEqual([])
    // Later chunks of the same batch stay dropped.
    push(setRangeItem(10))
    expect(stack.length).toBe(0)
  })

  it('discards only the batch, not what the person did while it waited', () => {
    const stack: unknown[] = []
    const { batch, push } = open(fakeService(stack))
    const before = setRangeItem(1)
    const after = setRangeItem(1)
    push(setRangeItem(AI_UNDO_CELL_BUDGET))
    batch.waiting = true
    push(before)
    batch.waiting = false
    push(setRangeItem(10))
    batch.waiting = true
    push(after)
    expect(batch.dropped).toBe(true)
    expect(stack).toEqual([before, after])
  })

  it('a batch dropped on its first item still clears stale redo', () => {
    const stack: unknown[] = []
    const redoStack: unknown[] = [setRangeItem(5)]
    const { batch, push } = open(fakeService(stack, redoStack))
    push(setRangeItem(AI_UNDO_CELL_BUDGET + 10))
    expect(stack.length).toBe(0)
    expect(redoStack.length).toBe(0)
    expect(batch.dropped).toBe(true)
  })

  it('leaves non-AI pushes alone', () => {
    const stack: unknown[] = []
    ;(LocalUndoRedoService.prototype.pushUndoRedo as (i: unknown) => void).call(
      fakeService(stack),
      setRangeItem(AI_UNDO_CELL_BUDGET + 10),
    )
    expect(stack.length).toBe(1)
  })
})
