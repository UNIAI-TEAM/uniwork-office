/**
 * What is hidden from Mind stays hidden over a save. These go through the real
 * save: it takes the marks, writes them by the gateway's own rule, and opens
 * the workbook again over the written file. A cell hidden meanwhile has no mark
 * there; its fill, carried with the late edits, withholds it (redact-look.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
import type { WorkbookRedactionsResult, WorkbookSaveRequest } from '../src/shared/desktop-api'
import { MARKS_WAIT_MS, RedactionMarks } from '../src/renderer/redaction-marks'
import { handleSave, type SaveContext } from '../src/renderer/save-actions'
import {
  rekeyRedactionStates,
  type SheetRedactionState,
} from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'

const at = (row: number, column = 1) => ({
  startRow: row,
  endRow: row,
  startColumn: column,
  endColumn: column,
})
const rows = (startRow: number, endRow: number) => ({ ...at(startRow), endRow })
const cell = (row: number, label = 'phone') => ({ ...at(row), label, previousFill: null })
const range = (start: number, end: number) => ({ ...cell(start), ...rows(start, end) })
const PHONE = { label: 'phone' }
const SHEETS = [
  { id: 's1', name: 'Data' },
  { id: 's2', name: 'Other' },
]
type Sheets = typeof SHEETS
type Answer = WorkbookRedactionsResult | Promise<WorkbookRedactionsResult>
const part = (...marks: SheetRedactionState['marks']): WorkbookRedactionsResult => ({
  status: 'ok',
  states: [{ sheetName: 'Data', marks: [...marks] }] as never,
  source: 'part',
})
const insertRows = (index: number, count = 1): StructuralJournalOp => ({
  kind: 'insert-rows',
  index,
  count,
})
const moveRows = (index: number, before: number, count = 1): StructuralJournalOp => ({
  kind: 'move-rows',
  index,
  count,
  before,
})

const saveWorkbookEdits = vi.fn()
beforeEach(() => {
  ;(globalThis as unknown as { window: unknown }).window = {
    desktopApi: { saveWorkbookEdits, writeWorkbookRecovery: vi.fn(async () => ({ ok: true })) },
  }
})
afterEach(() => {
  saveWorkbookEdits.mockReset()
  vi.useRealTimers()
})

/** The app around a save: `during` runs while the file is being written. */
function app(answer: Answer = { status: 'absent' }, sheets: Sheets = SHEETS) {
  const answers = new Map<string, () => Answer>([['f0', () => answer]])
  const marks = new RedactionMarks(async (id) => answers.get(id)!())
  const open = { current: null as never as { editJournal: EditJournal; file: object } }
  let files = 0
  let shown = sheets
  const openFile = (sessionId: string, now: Sheets, reopened = false): void => {
    const journal = createEditJournal()
    shown = now
    open.current = {
      editJournal: journal,
      recalc: { timer: null, generation: 0, formulaCells: new Map(), overlay: new Map() },
      flags: { preloadComplete: true },
      file: { sessionId, sheets: now, needsSaveAs: false, restoredFromRecovery: false },
      uninstalledDefinedNames: new Set(),
    } as never
    marks.open({ sessionId, sheets: now }, journal, reopened)
  }
  openFile('f0', sheets)
  const written: { now: SheetRedactionState[] | null } = { now: null }
  const label = (row: number, sheetId = 's1', column = 1) =>
    marks.indexRef.current.labelAt(sheetId, row, column)

  async function save(
    during: () => unknown = () => {},
    {
      mode = 'save' as 'save' | 'save-as' | 'recovery',
      reopen = true,
      reads = null as Answer | null,
      second = null as (() => Promise<unknown>) | null,
    } = {},
  ) {
    const { editJournal: journal } = open.current
    const before = shown
    const nameOf = (id: string) => before.find((sheet) => sheet.id === id)!.name
    let step = 0
    saveWorkbookEdits.mockImplementation(async (request: WorkbookSaveRequest) => {
      if (++step === 2 && second) return second()
      const after = before
        .filter(({ id }) => !journal.sheets.removed.has(id))
        .map(({ id, name }) => ({ id, name: journal.sheets.renamed.get(id) ?? name }))
      const added = [...journal.sheets.added].filter(([id]) => !journal.sheets.removed.has(id))
      added.forEach(([, { name }], index) => after.push({ id: `new-${index}`, name }))
      if (request.redactionStates !== null)
        written.now = rekeyRedactionStates(
          request.redactionStates as SheetRedactionState[],
          [...journal.sheets.renamed]
            .filter(([id]) => before.some((sheet) => sheet.id === id))
            .map(([id, newName]) => ({ sheetName: nameOf(id), newName })),
          [...journal.sheets.removed].filter((id) => before.some((s) => s.id === id)).map(nameOf),
          [...journal.structuralOps].map(([id, ops]) => ({
            sheetName: journal.sheets.added.get(id)?.name ?? nameOf(id),
            ops: [...ops],
          })),
          added.map(([, { name }]) => ({ name })),
        )
      await during()
      const sessionId = `f${++files}`
      const states = structuredClone(written.now)
      answers.set(
        sessionId,
        () => reads ?? { status: 'ok', states: (states ?? []) as never, source: 'part' },
      )
      return { canceled: false, file: { sessionId, sheets: after, path: 'x.xlsx' } }
    })
    // the save asks the grid for the order of the sheets
    const ids = [...before.map(({ id }) => id), ...journal.sheets.added.keys()]
    const sheetList = {
      getSheets: () =>
        ids.filter((id) => !journal.sheets.removed.has(id)).map((id) => ({ getSheetId: () => id })),
      getActiveSheet: () => null,
      getActiveRange: () => null,
      getSheetBySheetId: () => null,
      getId: () => 'book',
      getDefinedNames: () => [],
    }
    const ctx = {
      univerRef: { current: { univerAPI: { getActiveWorkbook: () => sheetList } } },
      lazyWorkbookRef: open,
      setMessage: () => {},
      stashViewRestore: () => {},
      openLazyWorkbook: async (file: { sessionId: string; sheets: Sheets }) => {
        if (!reopen) return false
        openFile(file.sessionId, file.sheets, true)
        await marks.ready()
        // read, and still nothing is shown: the late edits are not on it yet
        expect(marks.indexRef.current.labelAt('s2', 40, 9)).toBe('private')
        return true
      },
      redactionStates: () => marks.forSave(),
      redactionsPending: () => marks.pending(),
    } as unknown as SaveContext
    const outcome = await marks.whileSaving(async () => {
      await marks.ready()
      return marks.blocksSave ? { ok: false, blocked: true } : handleSave(ctx, mode, true)
    })
    await marks.ready()
    return outcome
  }
  return {
    marks,
    label,
    save,
    written,
    open: openFile,
    journal: () => open.current.editJournal,
    answer: (id: string, a: () => Answer) => answers.set(id, a),
    ready: () => marks.ready(),
  }
}

describe('a mark changed while a save runs', () => {
  it('the save writes the marks it was asked with, and the next one the rest', async () => {
    const a = app(part(cell(4)))
    await a.ready()
    a.marks.add('s1', at(6), PHONE)
    await a.save(() => a.marks.add('s1', at(8), PHONE))
    expect([4, 6].map((row) => a.label(row))).toEqual(['phone', 'phone'])
    // hidden by its fill alone from here on
    expect(a.marks.onScreen().labelAt('s1', 8, 1)).toBeNull()
    expect(a.marks.pending()).toBe(false)
  })

  it('shown again: withheld for as long as the save runs, in every mode', async () => {
    for (const mode of ['save', 'save-as'] as const) {
      const a = app(part(cell(4)))
      await a.ready()
      recordSetRangeValues(a.journal(), 's1', { 0: { 0: { v: 'x' } } })
      const seen = vi.fn()
      await a.save(
        () => {
          a.marks.clear('s1', at(4))
          seen(a.label(4), a.marks.onScreen().labelAt('s1', 4, 1))
        },
        { mode },
      )
      expect(seen).toHaveBeenCalledWith('phone', null)
    }
  })

  it('a change in the waits before the request counts as well, and the end of a failed save ends it', async () => {
    const a = app(part(cell(4)))
    await a.ready()
    const during = a.marks.whileSaving(async () => {
      a.marks.clear('s1', at(4))
      a.marks.hold('s1', at(5))
      expect([4, 5, 6].map((row) => a.label(row))).toEqual(['phone', 'private', null])
      throw new Error('disk full')
    })
    await expect(during).rejects.toThrow('disk full')
    expect([4, 5].map((row) => a.label(row))).toEqual([null, null])
    expect(a.marks.pending()).toBe(true)
  })

  it('a question waits for the save that has reopened the workbook', async () => {
    const a = app()
    await a.ready()
    let end = (): void => {}
    const saving = a.marks.whileSaving(async () => {
      a.open('f0', SHEETS, true)
      await new Promise<void>((resolve) => (end = resolve))
    })
    let asked = false
    const question = a.marks.settled().then(() => (asked = true))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect([asked, a.label(0)]).toEqual([false, 'private'])
    end()
    await Promise.all([saving, question])
    expect(a.label(0)).toBeNull()
  })

  it('two writes in one save: the second takes the marks of its moment, and nothing ends between', async () => {
    const { marks, label } = app(part(cell(4)))
    await marks.ready()
    await marks.whileSaving(async () => {
      expect(marks.forSave()).toEqual([{ sheetName: 'Data', marks: [cell(4)] }])
      marks.clear('s1', at(4))
      marks.add('s1', at(6), PHONE)
      expect(marks.forSave()).toMatchObject([{ sheetName: 'Data', marks: [cell(6)] }])
      expect([label(4), label(6)]).toEqual(['phone', 'phone'])
    })
    expect([label(4), label(6)]).toEqual([null, 'phone'])
  })

  it('a save that does not reopen keeps the marks, unsaved', async () => {
    const a = app()
    await a.ready()
    a.marks.add('s1', at(4), PHONE)
    await a.save(() => a.marks.add('s1', at(5), PHONE), { reopen: false })
    expect([a.label(4), a.label(5), a.marks.pending()]).toEqual(['phone', 'phone', true])
  })

  it('another workbook opened meanwhile takes nothing over', async () => {
    const a = app(part(cell(4)))
    a.answer('other', () => ({ status: 'absent' }))
    await a.ready()
    await a.marks.whileSaving(async () => {
      a.marks.add('s1', at(5), PHONE)
      a.open('other', SHEETS)
      await a.ready()
      expect([4, 5].map((row) => a.label(row))).toEqual([null, null])
    })
    expect(a.marks.pending()).toBe(false)
  })
})

describe('what a save writes', () => {
  it('the last mark taken off is a change of its own', async () => {
    const a = app(part(cell(4)))
    await a.ready()
    a.marks.clear('s1', at(4))
    await expect(a.save()).resolves.toMatchObject({ ok: true })
    expect(a.written.now).toEqual([])
    expect([a.label(4), a.marks.pending()]).toEqual([null, false])
    await expect(a.save()).resolves.toMatchObject({ reason: 'no-edits' })
  })

  it('follows rows and columns inserted and deleted', async () => {
    const a = app(part(cell(4)))
    await a.ready()
    recordStructuralOp(a.journal(), 's1', insertRows(0, 2))
    recordStructuralOp(a.journal(), 's1', { kind: 'remove-cols', index: 0, count: 1 })
    a.marks.add('s1', at(9, 0), PHONE)
    a.marks.rebuild()
    const before = [6, 9, 4].map((row) => a.label(row, 's1', 0))
    expect(before).toEqual(['phone', 'phone', null])
    await a.save()
    expect([6, 9, 4].map((row) => a.label(row, 's1', 0))).toEqual(before)
  })

  it('a selection over moved rows hides the rows it shows, before and after', async () => {
    const a = app()
    await a.ready()
    recordStructuralOp(a.journal(), 's1', moveRows(9, 2))
    a.marks.add('s1', rows(1, 3), PHONE)
    expect(a.marks.forSave()![0]!.marks.map((mark) => mark.startRow)).toEqual([1, 9, 2])
    const hidden = () => Array.from({ length: 12 }, (_, row) => row).filter((row) => a.label(row))
    expect(hidden()).toEqual([1, 2, 3])
    await a.save()
    expect(hidden()).toEqual([1, 2, 3])
  })

  it('a row put into a hidden range is hidden, whatever else moves', async () => {
    const a = app()
    await a.ready()
    recordStructuralOp(a.journal(), 's1', insertRows(2))
    recordStructuralOp(a.journal(), 's1', moveRows(19, 25))
    a.marks.add('s1', rows(1, 3), PHONE)
    expect([0, 1, 2, 3, 4].map((row) => a.label(row))).toEqual([
      null,
      'phone',
      'phone',
      'phone',
      null,
    ])
    await a.save()
    expect([0, 1, 2, 3, 4].map((row) => a.label(row))).toEqual([
      null,
      'phone',
      'phone',
      'phone',
      null,
    ])
  })

  it('goes with a renamed sheet and with one added this session', async () => {
    const a = app(part(cell(1)))
    await a.ready()
    recordSheetRename(a.journal(), 's1', 'Clients', 'Data')
    recordSheetInsert(a.journal(), 'made', 'First name')
    a.marks.add('made', at(3), PHONE)
    recordSheetRename(a.journal(), 'made', 'Added', 'First name')
    await a.save()
    expect([a.label(1), a.label(3, 'new-0')]).toEqual(['phone', 'phone'])
  })

  it('a new sheet may have the name of a removed one', async () => {
    const a = app(part(cell(1)))
    await a.ready()
    recordSheetRemove(a.journal(), 's1')
    recordSheetInsert(a.journal(), 'made', 'Data')
    a.marks.add('made', at(3), PHONE)
    await a.save()
    expect([a.label(1, 'new-0'), a.label(3, 'new-0')]).toEqual([null, 'phone'])
  })

  it('a new sheet may have the old name of a renamed one', async () => {
    const a = app(part(cell(1)))
    await a.ready()
    recordSheetRename(a.journal(), 's1', 'Old', 'Data')
    recordSheetInsert(a.journal(), 'made', 'Data')
    a.marks.add('made', at(3), PHONE)
    await a.save()
    expect([1, 3].map((row) => a.label(row))).toEqual(['phone', null])
    expect([1, 3].map((row) => a.label(row, 'new-0'))).toEqual([null, 'phone'])
  })
})

describe('a save in two steps', () => {
  it.each(['fails', 'is canceled'])(
    'whose second step %s keeps the marks of the first',
    async (how) => {
      const a = app(part(cell(4)))
      await a.ready()
      recordStructuralOp(a.journal(), 's1', insertRows(0))
      a.journal().definedNames.dirty = true
      a.marks.add('s1', at(8), PHONE)
      const outcome = await a.save(undefined, {
        second: async () => {
          // the written file is not open yet, and what was shown again stays withheld
          a.marks.clear('s1', at(5))
          expect(a.label(5)).toBe('phone')
          if (how === 'fails') throw new Error('locked')
          return { canceled: true }
        },
      })
      expect(outcome).toMatchObject({ ok: false })
      expect([5, 8, 4].map((row) => a.label(row))).toEqual(['phone', 'phone', null])
      expect(a.marks.pending()).toBe(false)
    },
  )
})

describe('the marks as the grid shows them', () => {
  it('a row moved out of a hidden range is a piece of it, the rows between are not', async () => {
    const a = app(part(range(1, 3)))
    await a.ready()
    recordStructuralOp(a.journal(), 's1', moveRows(2, 9))
    a.marks.rebuild()
    expect(a.marks.onScreen().marksFor('s1')).toEqual([
      expect.objectContaining(rows(1, 2)),
      expect.objectContaining(at(8)),
    ])
    expect([3, 5, 7].map((row) => a.label(row))).toEqual([null, null, null])
    expect(a.marks.clear('s1', at(5))).toBeUndefined()
    // shown again as one, each piece with the fill to put back
    expect(a.marks.clear('s1', at(8))).toEqual([
      expect.objectContaining({ ...rows(1, 2), previousFill: null }),
      expect.objectContaining({ ...at(8), previousFill: null }),
    ])
    expect(a.marks.forSave()).toEqual([])
  })

  it('a range whose first row is deleted keeps hiding the rest', async () => {
    const a = app(part(range(2, 4)))
    await a.ready()
    recordStructuralOp(a.journal(), 's1', { kind: 'remove-rows', index: 2, count: 1 })
    a.marks.rebuild()
    expect([2, 3, 4].map((row) => a.label(row))).toEqual(['phone', 'phone', null])
  })

  it('a row that is not in the file has no mark', async () => {
    const a = app()
    await a.ready()
    recordStructuralOp(a.journal(), 's1', insertRows(2))
    expect(a.marks.add('s1', at(2), PHONE)).toBe(false)
  })
})

describe('marks that are not known', () => {
  it('withhold every cell, and a question waits for the workbook that is open then', async () => {
    let give = (_: WorkbookRedactionsResult): void => {}
    const a = app(new Promise((resolve) => (give = resolve)))
    expect([a.label(0), a.marks.loading]).toEqual(['private', true])
    let asked = false
    const question = a.ready().then(() => (asked = true))
    a.answer('second', () => new Promise((resolve) => (give = resolve)))
    a.open('second', SHEETS)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(asked).toBe(false)
    give({ status: 'absent' })
    await question
    expect(a.label(0)).toBeNull()
  })

  it('that cannot be read: all stays withheld, the file keeps them, and nothing asks for a save', async () => {
    const a = app({ status: 'unreadable', error: 'damaged' })
    await a.ready()
    a.marks.add('s1', at(4), PHONE)
    recordStructuralOp(a.journal(), 's1', insertRows(0))
    a.marks.rebuild()
    expect([a.label(0), a.marks.forSave(), a.marks.pending(), a.marks.blocksSave]).toEqual([
      'private',
      null,
      false,
      false,
    ])
    await expect(a.save()).resolves.toMatchObject({ ok: true })
  })

  it('no answer: the wait ends, a plain save goes on, and one that moves cells can be tried again', async () => {
    vi.useFakeTimers()
    let answer: Answer = new Promise(() => {})
    const a = app()
    a.answer('slow', () => answer)
    a.open('slow', SHEETS)
    const waited = a.ready()
    await vi.advanceTimersByTimeAsync(MARKS_WAIT_MS)
    await waited
    expect([a.label(0), a.marks.loading, a.marks.blocksSave]).toEqual(['private', false, false])
    recordStructuralOp(a.journal(), 's1', insertRows(0))
    const saving = a.save()
    await vi.advanceTimersByTimeAsync(MARKS_WAIT_MS * 2)
    await expect(saving).resolves.toEqual({ ok: false, blocked: true })
    expect(saveWorkbookEdits).not.toHaveBeenCalled()
    expect(a.journal().structuralOps.size).toBe(1)
    answer = part(cell(1))
    await expect(a.save()).resolves.toMatchObject({ ok: true })
    expect(a.label(2)).toBe('phone')
  })

  it('a late answer, and a read that failed, are made good', async () => {
    vi.useFakeTimers()
    let give = (_: WorkbookRedactionsResult): void => {}
    const a = app(new Promise((resolve) => (give = resolve)))
    const waited = a.ready()
    await vi.advanceTimersByTimeAsync(MARKS_WAIT_MS)
    await waited
    a.marks.add('s1', at(6), PHONE)
    give(part(cell(4)))
    await vi.advanceTimersByTimeAsync(0)
    expect([4, 6, 7].map((row) => a.label(row))).toEqual(['phone', 'phone', null])
    a.answer('failing', () => Promise.reject(new Error('gone')))
    a.open('failing', SHEETS)
    await a.ready()
    expect(a.label(0)).toBe('private')
    a.answer('failing', () => ({ status: 'absent' }))
    await a.ready()
    expect(a.label(0)).toBeNull()
  })

  it('after a reopen whose marks cannot be read', async () => {
    const a = app(part(cell(4)))
    await a.ready()
    a.marks.add('s1', at(5), PHONE)
    await a.save(undefined, { reads: { status: 'unreadable', error: 'busy' } })
    expect([a.label(0), a.marks.pending()]).toEqual(['private', false])
  })
})
