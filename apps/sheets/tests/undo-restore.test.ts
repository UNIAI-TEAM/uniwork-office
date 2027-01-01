import { describe, expect, it } from 'vitest'

import {
  createEditJournal,
  recordHyperlinkEdit,
  recordSetRangeValues,
  recordStructuralOp,
} from '../src/renderer/edit-journal'
import type { LazyWorkbookState } from '../src/renderer/univer-state'
import { noteFormulaCellEdits, withoutFileCells } from '../src/renderer/undo-restore'

/// D4 (3:3) holds =Table[...]*2 in the file; the grid only has its result, 6.
const open = () => ({
  file: { sheets: [] as never[] } as unknown as LazyWorkbookState['file'],
  editJournal: createEditJournal(),
  formulaText: new Map([['s1', new Map([['3:3', '=T[[#This Row],[Q]]*2']])]]),
  sharedFormulaGroups: new Map(),
  cachedFormulaValues: new Map([['s1', new Map<string, string | number | boolean>([['3:3', 6]])]]),
})

const undoWrite = (
  state: ReturnType<typeof open>,
  cellValue: unknown,
  undone: Parameters<typeof withoutFileCells>[3] = null,
) => recordSetRangeValues(state.editJournal, 's1', withoutFileCells(state, 's1', cellValue, undone))

describe('undo of a row delete', () => {
  const remove = { kind: 'remove-rows', index: 3, count: 1 } as const
  const insert = { kind: 'insert-rows', index: 3, count: 1 } as const
  const undone = { sheetId: 's1', axis: 'row', start: 3, end: 3 } as const

  it('leaves the file its formula', () => {
    const state = open()
    recordStructuralOp(state.editJournal, 's1', remove)
    expect(recordStructuralOp(state.editJournal, 's1', insert, undefined, true)).not.toBeNull()
    undoWrite(state, { 3: { 0: { v: 'x' }, 3: { v: 6, t: 2 } } }, undone)
    expect(state.editJournal.cells.get('s1')?.size ?? 0).toBe(0)
    expect(state.editJournal.structuralOps.size).toBe(0)
  })

  it('brings back the edits the rows had, and only those', () => {
    const state = open()
    recordSetRangeValues(state.editJournal, 's1', { 3: { 0: { v: 'typed' } }, 5: { 0: { v: 1 } } })
    recordHyperlinkEdit(state.editJournal, 's1', 3, 0, 'https://example.com')
    recordStructuralOp(state.editJournal, 's1', remove)
    recordStructuralOp(state.editJournal, 's1', insert, undefined, true)
    undoWrite(state, { 3: { 0: { v: 'typed' }, 3: { v: 6 } } }, undone)
    expect([...(state.editJournal.cells.get('s1')?.keys() ?? [])].sort()).toEqual(['3:0', '5:0'])
    expect(state.editJournal.hyperlinks.get('s1')?.get('3:0')).toBe('https://example.com')
  })

  it('still journals the cells outside those rows', () => {
    const state = open()
    undoWrite(state, { 8: { 0: { v: 'back' } } }, undone)
    expect(state.editJournal.cells.get('s1')?.get('8:0')?.value).toBe('back')
  })
})

describe('undo of an edit over a formula the grid cannot run', () => {
  it('drops the edit instead of saving the result as a number', () => {
    const state = open()
    recordSetRangeValues(state.editJournal, 's1', { 3: { 3: { v: null, f: null } } })
    undoWrite(state, { 3: { 3: { v: 6, t: 2, f: null } } })
    expect(state.editJournal.cells.size).toBe(0)
  })

  it('keeps the cell style and an earlier typed value', () => {
    const state = open()
    recordSetRangeValues(state.editJournal, 's1', { 3: { 3: { v: 9, s: { bl: 1 } } } })
    undoWrite(state, { 3: { 3: { v: 7 } } })
    expect(state.editJournal.cells.get('s1')?.get('3:3')).toMatchObject({
      hasValue: true,
      value: 7,
    })
    undoWrite(state, { 3: { 3: { v: 6 } } })
    const entry = state.editJournal.cells.get('s1')?.get('3:3')
    expect(entry?.hasValue).toBe(false)
    expect(entry?.style).toBeDefined()
  })
})

describe('undo of noted edits', () => {
  const edit = (state: ReturnType<typeof open>, cellValue: unknown) => {
    noteFormulaCellEdits(state, 's1', cellValue)
    recordSetRangeValues(state.editJournal, 's1', cellValue)
  }

  it('finds the formula where the rows around it moved to', () => {
    const state = open()
    recordStructuralOp(state.editJournal, 's1', { kind: 'insert-rows', index: 0, count: 1 })
    edit(state, { 4: { 3: { v: null, f: null } } })
    undoWrite(state, { 4: { 3: { v: 6 } } })
    expect(state.editJournal.cells.get('s1')?.size ?? 0).toBe(0)
  })

  it('keeps a result the user pasted over the formula', () => {
    const state = open()
    edit(state, { 3: { 3: { v: 6 } } })
    edit(state, { 3: { 3: { v: null, f: null } } })
    undoWrite(state, { 3: { 3: { v: 6 } } })
    expect(state.editJournal.cells.get('s1')?.get('3:3')).toMatchObject({
      hasValue: true,
      value: 6,
    })
    undoWrite(state, { 3: { 3: { v: 6 } } })
    expect(state.editJournal.cells.get('s1')?.size ?? 0).toBe(0)
  })
})
