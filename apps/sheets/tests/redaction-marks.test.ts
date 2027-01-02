/**
 * What is hidden from Mind stays hidden over a save. A save swaps the open
 * session for one over the written file, so a mark made or taken off while it
 * runs has to be put on the new session, on the cell the person meant.
 */
import { describe, expect, it } from 'vitest'
import {
  createEditJournal,
  recordSetRangeValues,
  recordSheetInsert,
  recordSheetRemove,
  recordSheetRename,
  recordStructuralOp,
  type EditJournal,
  type StructuralJournalOp,
} from '../src/renderer/edit-journal'
import type { WorkbookRedactionsResult } from '../src/shared/desktop-api'
import { RedactionMarks } from '../src/renderer/redaction-marks'
import {
  rekeyRedactionStates,
  type SheetRedactionState,
} from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'

const cell = (row: number, column = 1, label = 'phone') => ({
  startRow: row,
  endRow: row,
  startColumn: column,
  endColumn: column,
  label,
  previousFill: null,
})
const rows = (startRow: number, endRow: number) => ({ ...cell(startRow), endRow })
const SHEETS = [
  { id: 's1', name: 'Data' },
  { id: 's2', name: 'Other' },
]

const read = (states: readonly SheetRedactionState[]): WorkbookRedactionsResult => ({
  status: 'ok',
  states: structuredClone(states) as never,
  source: 'part',
})

function open(
  states: readonly SheetRedactionState[] = [],
  marks = new RedactionMarks(),
  sheets = SHEETS,
) {
  const journal = createEditJournal()
  const session = marks.open({ sheets }, journal)
  marks.loaded(session, read(states))
  return { marks, journal }
}

/** what the file holds after the save: the gateway's own rule for the marks it was sent */
function written(marks: RedactionMarks, journal: EditJournal): SheetRedactionState[] {
  const fileName = (id: string) => SHEETS.find((sheet) => sheet.id === id)!.name
  return rekeyRedactionStates(
    marks.forSave() ?? [],
    [...journal.sheets.renamed].map(([id, newName]) => ({ sheetName: fileName(id), newName })),
    [...journal.sheets.removed].filter((id) => SHEETS.some((s) => s.id === id)).map(fileName),
    [...journal.structuralOps].map(([id, ops]) => ({ sheetName: fileName(id), ops: [...ops] })),
    [...journal.sheets.added.values()].map((sheet) => ({ name: sheet.name })),
  )
}

/** a save of what is there now, `during` while it runs, and the reopen over the written file */
function save(
  marks: RedactionMarks,
  journal: EditJournal,
  during: () => void,
  sheets: readonly { id: string; name: string }[] = SHEETS,
) {
  marks.beginSave()
  const file = written(marks, journal)
  during()
  const next = createEditJournal()
  const session = marks.open({ sheets }, next, true)
  const between = {
    label: marks.indexRef.current.labelAt('s1', 0, 0),
    pending: marks.pending(),
  }
  const late = marks.loaded(session, read(file))
  marks.endSave()
  return { journal: next, late, between }
}
const insertRows = (index: number, count = 1): StructuralJournalOp => ({
  kind: 'insert-rows',
  index,
  count,
})

describe('a mark changed while a save runs', () => {
  it('hidden: it is on the reopened workbook, unsaved, and the next save writes it', () => {
    const { marks, journal } = open()
    const after = save(marks, journal, () => marks.add('s1', cell(4)))
    expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBe('phone')
    expect(after.between).toEqual({ label: 'private', pending: true })
    expect(marks.pending()).toBe(true)
    expect(after.late).toEqual([
      { sheetId: 's1', area: expect.objectContaining(cell(4)), hidden: true },
    ])
    save(marks, after.journal, () => {})
    expect(marks.pending()).toBe(false)
    expect(marks.forSave()).toEqual([{ sheetName: 'Data', marks: [cell(4)] }])
  })

  it('shown again: withheld until the reopened workbook is settled, then shown and unsaved', () => {
    const { marks, journal } = open([{ sheetName: 'Data', marks: [cell(4), cell(6)] }])
    save(marks, journal, () => {
      marks.clear('s1', cell(4))
      expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBe('phone')
      expect(marks.onScreen().labelAt('s1', 4, 1)).toBeNull()
    })
    expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBeNull()
    expect(marks.indexRef.current.labelAt('s1', 6, 1)).toBe('phone')
    expect(marks.pending()).toBe(true)
    expect(marks.forSave()).toEqual([{ sheetName: 'Data', marks: [cell(6)] }])
  })

  it('hidden and shown again in the same save: withheld till the end, and nothing is left', () => {
    const { marks, journal } = open()
    save(marks, journal, () => {
      marks.add('s1', cell(4))
      marks.clear('s1', cell(4))
      expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBe('phone')
    })
    expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBeNull()
    expect(marks.pending()).toBe(false)
  })

  it('a save that reopened nothing leaves what the person chose, unsaved', () => {
    const { marks } = open([{ sheetName: 'Data', marks: [cell(4)] }])
    marks.beginSave()
    marks.clear('s1', cell(4))
    marks.add('s1', cell(5))
    marks.endSave()
    expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBeNull()
    expect(marks.indexRef.current.labelAt('s1', 5, 1)).toBe('phone')
    expect(marks.pending()).toBe(true)
  })

  it('a label changed during the save is the new one', () => {
    const { marks, journal } = open([{ sheetName: 'Data', marks: [cell(4)] }])
    save(marks, journal, () => marks.add('s1', cell(4, 1, 'client')))
    expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBe('client')
    expect(marks.pending()).toBe(true)
  })

  it('another workbook takes nothing over', () => {
    const { marks } = open()
    marks.beginSave()
    marks.add('s1', cell(4))
    open([], marks)
    marks.endSave()
    expect(marks.indexRef.current.isEmpty).toBe(true)
    expect(marks.pending()).toBe(false)
  })
})

describe('where a late mark sits', () => {
  it('follows the rows and columns the save inserted and deleted', () => {
    const { marks, journal } = open()
    recordStructuralOp(journal, 's1', insertRows(0, 2))
    recordStructuralOp(journal, 's1', { kind: 'remove-cols', index: 0, count: 1 })
    // on screen row 6, column 0: row 4, column 1 of the file
    save(marks, journal, () => marks.add('s1', cell(4)))
    expect(marks.indexRef.current.labelAt('s1', 6, 0)).toBe('phone')
    expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBeNull()
  })

  it('follows the rows the save moved, every piece of a range', () => {
    const { marks, journal } = open([{ sheetName: 'Data', marks: [rows(2, 4)] }])
    recordStructuralOp(journal, 's1', { kind: 'move-rows', index: 3, count: 1, before: 10 })
    save(marks, journal, () => marks.add('s1', rows(20, 21)))
    const at = (row: number) => marks.indexRef.current.labelAt('s1', row, 1)
    expect([2, 3, 9, 20, 21].map(at)).toEqual(Array(5).fill('phone'))
    expect([4, 8, 10].map(at)).toEqual([null, null, null])
  })

  it('a mark cut by a move is still taken off as one', () => {
    const { marks, journal } = open([{ sheetName: 'Data', marks: [rows(2, 4)] }])
    recordStructuralOp(journal, 's1', { kind: 'move-rows', index: 3, count: 1, before: 10 })
    save(marks, journal, () => marks.clear('s1', marks.onScreen().marksFor('s1')[0]!))
    expect(marks.forSave()).toEqual([])
  })

  it('is not pushed by rows inserted after the save began, which the reopen does not have', () => {
    const { marks, journal } = open()
    save(marks, journal, () => {
      recordStructuralOp(journal, 's1', insertRows(0, 3))
      marks.add('s1', cell(4))
      expect(marks.indexRef.current.labelAt('s1', 7, 1)).toBe('phone')
    })
    expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBe('phone')
    expect(marks.indexRef.current.labelAt('s1', 7, 1)).toBeNull()
  })

  it('a question asked on rows that are not on the reopened grid is asked again', () => {
    const { marks, journal } = open()
    recordStructuralOp(journal, 's1', insertRows(0))
    marks.beginSave()
    expect([...marks.sheetsAsSaved()]).toEqual(['s1', 's2'])
    recordStructuralOp(journal, 's1', insertRows(0))
    expect([...marks.sheetsAsSaved()]).toEqual(['s2'])
  })

  it('goes with a renamed sheet, renamed before or during the save', () => {
    const { marks, journal } = open([{ sheetName: 'Data', marks: [cell(1)] }])
    recordSheetRename(journal, 's1', 'Clients', 'Data')
    recordStructuralOp(journal, 's1', insertRows(0))
    marks.add('s1', cell(2))
    save(
      marks,
      journal,
      () => {
        recordSheetRename(journal, 's1', 'Late name', 'Data')
        marks.add('s1', cell(3))
      },
      [{ id: 's1', name: 'Clients' }, SHEETS[1]!],
    )
    for (const row of [2, 3, 4]) expect(marks.indexRef.current.labelAt('s1', row, 1)).toBe('phone')
    expect(marks.indexRef.current.labelAt('s1', 1, 1)).toBeNull()
  })

  it('goes with a sheet added this session, which gets its own id on the reopen', () => {
    const { marks, journal } = open()
    recordSheetInsert(journal, 'new', 'First name')
    marks.add('new', cell(1))
    recordSheetRename(journal, 'new', 'Added', 'First name')
    save(marks, journal, () => marks.add('new', cell(3)), [...SHEETS, { id: 's3', name: 'Added' }])
    expect(marks.indexRef.current.labelAt('s3', 1, 1)).toBe('phone')
    expect(marks.indexRef.current.labelAt('s3', 3, 1)).toBe('phone')
  })

  it('has nowhere to sit on a sheet the save removed', () => {
    const { marks, journal } = open()
    recordSheetRemove(journal, 's2')
    save(marks, journal, () => marks.add('s2', cell(3)), [SHEETS[0]!])
    expect(marks.pending()).toBe(false)
  })

  it('a range whose first row is deleted keeps hiding the rest', () => {
    const { marks, journal } = open([{ sheetName: 'Data', marks: [rows(2, 4)] }])
    recordStructuralOp(journal, 's1', { kind: 'remove-rows', index: 2, count: 1 })
    marks.rebuild()
    expect(marks.indexRef.current.labelAt('s1', 2, 1)).toBe('phone')
    expect(marks.indexRef.current.labelAt('s1', 3, 1)).toBe('phone')
    expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBeNull()
  })
})

describe('before the marks of a workbook are known', () => {
  it('every cell is withheld, on a first open too, and a question waits', async () => {
    const marks = new RedactionMarks()
    expect(marks.indexRef.current.isEmpty).toBe(true)
    const session = marks.open({ sheets: SHEETS }, createEditJournal())
    expect(marks.indexRef.current.labelAt('s1', 0, 0)).toBe('private')
    expect(marks.loading).toBe(true)
    let asked = false
    const question = marks.ready().then(() => (asked = true))
    await Promise.resolve()
    expect(asked).toBe(false)
    marks.loaded(session, { status: 'absent' })
    await question
    expect(marks.indexRef.current.labelAt('s1', 0, 0)).toBeNull()
  })

  it('a workbook opened over another waits for the newer one', async () => {
    const marks = new RedactionMarks()
    const first = marks.open({ sheets: SHEETS }, createEditJournal())
    let asked = false
    const question = marks.ready().then(() => (asked = true))
    const second = marks.open({ sheets: SHEETS }, createEditJournal())
    marks.loaded(first, { status: 'absent' })
    await new Promise((resolve) => setTimeout(resolve))
    expect(asked).toBe(false)
    expect(marks.indexRef.current.isEmpty).toBe(false)
    marks.loaded(second, { status: 'absent' })
    await question
  })

  it('marks that cannot be read withhold everything, whatever is edited or hidden after', () => {
    const marks = new RedactionMarks()
    const journal = createEditJournal()
    const session = marks.open({ sheets: SHEETS }, journal)
    marks.loaded(session, { status: 'unreadable', error: 'damaged' })
    recordStructuralOp(journal, 's1', insertRows(0))
    marks.rebuild()
    marks.add('s1', cell(4))
    expect(marks.indexRef.current.labelAt('s2', 0, 0)).toBe('private')
    expect(marks.forSave()).toBeNull()
    expect(marks.pending()).toBe(true)
  })

  it('a late mark outlives a reopen whose marks could not be read', () => {
    const { marks } = open()
    marks.beginSave()
    marks.add('s1', cell(4))
    const journal = createEditJournal()
    marks.loaded(marks.open({ sheets: SHEETS }, journal, true), {
      status: 'unreadable',
      error: 'busy',
    })
    marks.endSave()
    expect(marks.pending()).toBe(true)
    save(marks, journal, () => {})
    expect(marks.indexRef.current.labelAt('s1', 4, 1)).toBe('phone')
    expect(marks.pending()).toBe(true)
  })
})

describe('the tint of a late mark', () => {
  it('a mark taken off is reported with the fill to put back', () => {
    const { marks, journal } = open([
      { sheetName: 'Data', marks: [{ ...cell(4), previousFill: '#FFFF00' }] },
    ])
    const { late } = save(marks, journal, () => marks.clear('s1', cell(4)))
    expect(late).toEqual([
      {
        sheetId: 's1',
        area: expect.objectContaining({ startRow: 4, previousFill: '#FFFF00' }),
        hidden: false,
      },
    ])
  })

  it('is left alone where the late cells were carried over', () => {
    const journal = createEditJournal()
    recordSetRangeValues(journal, 's1', { 4: { 1: { s: { bg: { rgb: '#E8E1F5' } } } } } as never)
    expect(RedactionMarks.tintCarried(journal, 's1', cell(4))).toBe(true)
    expect(RedactionMarks.tintCarried(journal, 's1', cell(5))).toBe(false)
  })
})
