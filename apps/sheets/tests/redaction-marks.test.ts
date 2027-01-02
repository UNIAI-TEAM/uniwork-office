// @vitest-environment jsdom
/**
 * What is hidden from Mind stays hidden over a save. These go through the real
 * save: it takes the marks, writes them by the gateway's own rule, and opens
 * the workbook again over the written file. A cell hidden meanwhile has no mark
 * there; its fill, carried with the late edits, withholds it (redact-look.ts).
 */
import { LocaleType, LogLevel, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/lib/facade'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeGuardDecision } from '../src/main/close-guard'
import {
  createEditJournal,
  journalSize,
  recordSetRangeValues,
  recordSheetInsert,
  recordSheetOrderChange,
  recordSheetRemove,
  recordSheetRename,
  recordStructuralOp,
  type EditJournal,
  type StructuralJournalOp,
} from '../src/renderer/edit-journal'
import type { WorkbookRedactionsResult, WorkbookSaveRequest } from '../src/shared/desktop-api'
import { MARKS_WAIT_MS, RedactionMarks } from '../src/renderer/redaction-marks'
import { RedactionLook } from '../src/renderer/redact-look'
import { MARK_FILL, tintRange } from '../src/renderer/redact-tint'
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

const marksToSave = (marks: RedactionMarks) => marks.forSave() as SheetRedactionState[]

const saveWorkbookEdits = vi.fn()
beforeEach(() => {
  Object.assign(window, {
    desktopApi: { saveWorkbookEdits, writeWorkbookRecovery: vi.fn(async () => ({ ok: true })) },
  })
})
afterEach(() => {
  saveWorkbookEdits.mockReset()
  vi.useRealTimers()
})

/** The app around a save: `during` runs while the file is being written. */
function app(answer: Answer = { status: 'absent' }, sheets: Sheets = SHEETS) {
  const answers = new Map<string, () => Answer>([['f0', () => answer]])
  const marks = new RedactionMarks(async (id) => answers.get(id)!())
  const told = vi.fn()
  /** the last count of unsaved changes the window gave, as App.tsx gives it to the question at closing */
  const closing = { unsaved: 0 }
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
    marks.open({ sessionId, sheets: now }, journal, reopened, told)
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
      csv = null as (() => 'xlsx') | null,
      settling = (): void => {},
      reopening = (_request: WorkbookSaveRequest): void => {},
    } = {},
  ) {
    const { editJournal: journal } = open.current
    Object.assign(open.current.file, { csvPath: csv ? 'x.csv' : undefined })
    Object.assign(window.desktopApi, { confirmCsvSave: async () => csv!() })
    const before = shown
    const nameOf = (id: string) => before.find((sheet) => sheet.id === id)!.name
    let step = 0
    saveWorkbookEdits.mockImplementation(async (request: WorkbookSaveRequest) => {
      reopening(request)
      if (++step === 2 && second) return second()
      const after = before
        .filter(({ id }) => !journal.sheets.removed.has(id))
        .map(({ id, name }) => ({ id, name: journal.sheets.renamed.get(id) ?? name }))
      const added = [...journal.sheets.added].filter(([id]) => !journal.sheets.removed.has(id))
      added.forEach(([, { name }], index) => after.push({ id: `new-${index}`, name }))
      // the second step of a save sends none: the file keeps those of the first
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
        closing.unsaved = 0
        openFile(file.sessionId, file.sheets, true)
        await marks.ready()
        // read, and still nothing is shown: the late edits are not on it yet
        expect(marks.indexRef.current.labelAt('s2', 40, 9)).toBe('private')
        return true
      },
      redactionStates: () => marks.forSave(),
      marksBlockSave: () => (marks.blocksSave ? 'blocked' : null),
      setPendingEdits: (count: number) => void (closing.unsaved = count),
      redactionsPending: () => marks.pending(),
    } as unknown as SaveContext
    const outcome = await marks.whileSaving(async () => {
      await marks.ready()
      const saving = handleSave(ctx, mode, true)
      settling()
      return saving
    })
    await marks.ready()
    return outcome
  }
  return {
    marks,
    told,
    closing,
    state: () => open.current,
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
      a.marks.hold('s1', [at(5)])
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

  it('marks that come in after the save began are held once they are taken off', async () => {
    let give = (_: WorkbookRedactionsResult): void => {}
    const a = app(new Promise((resolve) => (give = resolve)))
    await a.marks.whileSaving(async () => {
      give(part(cell(4)))
      await a.ready()
      a.marks.clear('s1', at(4))
      expect([a.label(4), a.marks.onScreen().labelAt('s1', 4, 1)]).toEqual(['phone', null])
    })
    expect(a.label(4)).toBeNull()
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
    expect(marksToSave(a.marks)[0]!.marks.map((mark) => mark.startRow)).toEqual([1, 9, 2])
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

describe('a cell hidden while the file is written, on a real grid', () => {
  const open: Univer[] = []
  afterEach(() => open.splice(0).forEach((univer) => univer.dispose()))
  const gridWith = (filled: number[]) => {
    const univer = new Univer({
      logLevel: LogLevel.SILENT,
      locale: LocaleType.EN_US,
      locales: { [LocaleType.EN_US]: {} },
    })
    open.push(univer)
    univer.registerPlugin(UniverRenderEnginePlugin)
    univer.registerPlugin(UniverSheetsPlugin)
    const univerAPI = FUniver.newAPI(univer)
    const cellData = Object.fromEntries(
      Array.from({ length: 12 }, (_, row) => {
        const s = filled.includes(row) ? { s: { bg: { rgb: MARK_FILL } } } : {}
        return [row, { 1: { v: `value ${row}`, ...s } }]
      }),
    )
    const sheet = { id: 's1', name: 'Data', rowCount: 50, columnCount: 9, cellData }
    univerAPI.createWorkbook({ id: 'b', sheetOrder: ['s1'], sheets: { s1: sheet } } as never)
    return { univer, univerAPI }
  }

  it.each(['one step', 'two steps'])(
    'in %s: its colour goes over, counts as unsaved, and is in the file after the next save',
    async (how) => {
      const a = app(part(cell(4)))
      await a.ready()
      let filled: number[] = []
      let runtime = gridWith(filled)
      const look = new RedactionLook(
        () => runtime as never,
        () => a.state() as never,
      )
      const shown = (row: number) => look.over(a.marks.indexRef.current).labelAt('s1', row, 1)
      // as the app does it: the colour on the grid, its change in the journal, the mark
      const hide = (row: number): void => {
        const range = runtime.univerAPI
          .getActiveWorkbook()!
          .getSheetBySheetId('s1')!
          .getRange(row, 1, 1, 1)
        tintRange(range as never)
        recordSetRangeValues(a.journal(), 's1', { [row]: { 1: { s: range.getCellStyleData() } } })
        a.marks.add('s1', at(row), PHONE)
      }
      const sent: WorkbookSaveRequest[] = []
      const reopening = (request: WorkbookSaveRequest): void => {
        sent.push(request)
        for (const edit of request.edits)
          if (edit.style?.fillColor === MARK_FILL) filled = [...filled, edit.row]
      }
      if (how === 'two steps') {
        recordStructuralOp(a.journal(), 's1', insertRows(20))
        a.journal().definedNames.dirty = true
      }
      hide(6)
      await a.save(() => a.label(8) ?? hide(8), { reopening })
      // the written file, before the late edits are put on the grid
      runtime = gridWith(filled)
      await Promise.resolve()
      expect(
        sent.map(
          (request) =>
            (request.redactionStates as SheetRedactionState[] | null)?.[0]?.marks.length ?? null,
        ),
      ).toEqual(how === 'two steps' ? [2, null] : [2])
      expect([4, 6, 7, 8].map(shown)).toEqual(['phone', 'phone', null, 'private'])
      // closed now, before the next save: what was sent makes the window ask
      expect(a.closing.unsaved).toBe(1)
      expect(closeGuardDecision({ pendingEdits: a.closing.unsaved, destroyed: false })).toBe(
        'prompt',
      )

      await a.save(undefined, { reopening })
      expect(filled).toEqual([6, 8])
      runtime = gridWith(filled)
      await Promise.resolve()
      expect([4, 6, 7, 8].map(shown)).toEqual(['phone', 'phone', null, 'private'])
      expect([journalSize(a.journal()), a.closing.unsaved, a.marks.pending()]).toEqual([
        0,
        0,
        false,
      ])
    },
  )
})

describe('showing cells again', () => {
  const column = (at: number, previousFill: string | null) => ({
    ...rows(0, 9),
    startColumn: at,
    endColumn: at,
    label: `label ${at}`,
    previousFill,
  })

  it('takes them out of every mark, and leaves the rest of each with its label and colour', async () => {
    const a = app(part(column(0, '#00FF00'), column(1, null)))
    await a.ready()
    const first = { ...at(0, 0), endColumn: 1 }
    expect(a.marks.clear('s1', first)).toEqual([
      { ...at(0, 0), label: 'label 0', previousFill: '#00FF00' },
      { ...at(0, 1), label: 'label 1', previousFill: null },
    ])
    expect(marksToSave(a.marks)[0]!.marks).toEqual([
      { ...column(0, '#00FF00'), startRow: 1 },
      { ...column(1, null), startRow: 1 },
    ])
    a.marks.clear('s1', at(4, 0))
    expect([3, 4, 5].map((row) => a.label(row, 's1', 0))).toEqual(['label 0', null, 'label 0'])
  })

  it('takes none when a row put between them would come to light, until that is saved', async () => {
    const a = app(part(range(0, 1)))
    await a.ready()
    recordStructuralOp(a.journal(), 's1', insertRows(1))
    a.marks.rebuild()
    const hidden = () => [0, 1, 2, 3].map((row) => a.label(row))
    expect(hidden()).toEqual(['phone', 'phone', 'phone', null])
    const before = a.marks.forSave()
    for (const row of [0, 2]) expect(a.marks.clear('s1', at(row))).toBeNull()
    expect(hidden()).toEqual(['phone', 'phone', 'phone', null])
    expect(a.marks.forSave()).toEqual(before)
    expect(a.marks.pending()).toBe(false)

    await a.save()
    expect(a.marks.clear('s1', at(0))).toHaveLength(1)
    expect(hidden()).toEqual([null, 'phone', 'phone', null])
  })

  it('the same for a column, and for a row whose mark is cut away from it', async () => {
    const a = app(part({ ...range(0, 3), startColumn: 0, endColumn: 1 }))
    await a.ready()
    recordStructuralOp(a.journal(), 's1', { kind: 'insert-cols', index: 1, count: 1 })
    a.marks.rebuild()
    expect(a.marks.clear('s1', { ...at(0, 0), endRow: 3 })).toBeNull()
    expect([0, 1, 2].map((column) => a.label(0, 's1', column))).toEqual(Array(3).fill('phone'))
  })

  it('shows them when the new row is chosen too, or is hidden by what is left', async () => {
    const whole = app(part(range(0, 1)))
    await whole.ready()
    recordStructuralOp(whole.journal(), 's1', insertRows(1))
    expect(whole.marks.clear('s1', rows(0, 1))).toHaveLength(1)
    expect([0, 1, 2].map((row) => whole.label(row))).toEqual([null, null, 'phone'])

    const rest = app(part(range(0, 3)))
    await rest.ready()
    recordStructuralOp(rest.journal(), 's1', insertRows(2))
    expect(rest.marks.clear('s1', at(0))).toHaveLength(1)
    expect([0, 1, 2, 3, 4].map((row) => rest.label(row))).toEqual([
      null,
      ...Array<string>(4).fill('phone'),
    ])
  })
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
    expect(a.marks.clear('s1', at(5))).toEqual([])
    expect(a.marks.clear('s1', at(8))).toEqual([
      expect.objectContaining({ ...at(8), previousFill: null }),
    ])
    expect(marksToSave(a.marks)[0]!.marks).toMatchObject([at(1), at(3)])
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

  it('that cannot be read: all stays withheld, the file keeps them, and it is said once', async () => {
    const a = app({ status: 'unreadable', error: 'damaged' })
    await a.ready()
    a.marks.add('s1', at(4), PHONE)
    recordSetRangeValues(a.journal(), 's1', { 0: { 0: { v: 'x' } } })
    a.marks.rebuild()
    expect([a.label(0), a.marks.forSave(), a.marks.pending(), a.marks.blocksSave]).toEqual([
      'private',
      null,
      false,
      false,
    ])
    await a.ready()
    await a.ready()
    expect(a.told).toHaveBeenCalledTimes(1)
    await expect(a.save()).resolves.toMatchObject({ ok: true })
  })

  it.each(['before the save', 'while it waits for the formulas', 'while it asks for the format'])(
    'that cannot be read: no save with rows moved %s, and the next one reads them again',
    async (when) => {
      let answer: Answer = { status: 'unreadable', error: 'busy' }
      const a = app()
      a.answer('busy', () => answer)
      a.open('busy', SHEETS)
      await a.ready()
      recordSetRangeValues(a.journal(), 's1', { 0: { 0: { v: 'x' } } })
      const move = () => recordStructuralOp(a.journal(), 's1', insertRows(0))
      if (when === 'before the save') move()
      const outcome = await a.save(undefined, {
        ...(when === 'while it waits for the formulas' ? { settling: move } : {}),
        ...(when === 'while it asks for the format'
          ? { csv: () => (move(), 'xlsx' as const) }
          : {}),
      })
      expect(outcome).toEqual({ ok: false, error: 'blocked' })
      expect(saveWorkbookEdits).not.toHaveBeenCalled()
      answer = part(cell(1))
      await expect(a.save()).resolves.toMatchObject({ ok: true })
      expect(a.label(2)).toBe('phone')
    },
  )

  it('that cannot be read: no save with the tabs in another order', async () => {
    let answer: Answer = { status: 'unreadable', error: 'busy' }
    const a = app()
    a.answer('busy', () => answer)
    a.open('busy', SHEETS)
    await a.ready()
    recordSheetOrderChange(a.journal())
    for (const mode of ['save', 'recovery'] as const)
      expect(await a.save(undefined, { mode })).toEqual({ ok: false, error: 'blocked' })
    expect(saveWorkbookEdits).not.toHaveBeenCalled()
    answer = part(cell(1))
    await expect(a.save()).resolves.toMatchObject({ ok: true })
    expect(a.label(1)).toBe('phone')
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
    await expect(saving).resolves.toEqual({ ok: false, error: 'blocked' })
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
