// @vitest-environment jsdom
/**
 * While it is not known what is hidden, rows, columns and sheets stay where they
 * are: every way in is refused before it changes anything, and works again once
 * the marks are read. Typing is not refused.
 */
import { IUniverInstanceService, LocaleType, LogLevel, Univer } from '@univerjs/core'
import { FUniver } from '@univerjs/core/lib/facade'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'
import { handleCreateSubtotal } from '../src/renderer/data-tools-actions'
import { createEditJournal } from '../src/renderer/edit-journal'
import { t } from '../src/renderer/i18n/locale'
import { applyChangePlan } from '../src/renderer/op-executor'
import { installMoveGate } from '../src/renderer/redact-move-gate'
import { RedactionMarks } from '../src/renderer/redaction-marks'
import { UNPROTECTED_SHEET } from '../src/renderer/sheet-protection'
import type { UniverRuntime } from '../src/renderer/univer-state'
import type { WorkbookRedactionsResult } from '../src/shared/desktop-api'

const open: Univer[] = []
afterEach(() => open.splice(0).forEach((univer) => univer.dispose()))

const UNREAD: WorkbookRedactionsResult = { status: 'unreadable', error: 'busy' }
const rows = (startRow: number, endRow: number) => ({
  startRow,
  endRow,
  startColumn: 0,
  endColumn: 19,
  rangeType: 1,
})
const columns = (startColumn: number, endColumn: number) => ({
  startRow: 0,
  endRow: 9,
  startColumn,
  endColumn,
  rangeType: 2,
})
const book = { unitId: 'book', subUnitId: 's1' }

function setup() {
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
    [
      ['Group', 'Amount'],
      ['a', 1],
      ['a', 2],
      ['b', 3],
    ].map((cells, row) => [row, Object.fromEntries(cells.map((v, column) => [column, { v }]))]),
  )
  const sheet = { rowCount: 10, columnCount: 20 }
  univerAPI.createWorkbook({
    id: 'book',
    sheetOrder: ['s1', 's2'],
    sheets: {
      s1: { ...sheet, id: 's1', name: 'Data', cellData },
      s2: { ...sheet, id: 's2', name: 'Other', cellData: {} },
    },
  } as never)
  univer.__getInjector().get(IUniverInstanceService).focusUnit('book')
  univerAPI.getActiveWorkbook()!.getActiveSheet().getRange('A2').activate()
  const runtime = { univer, univerAPI } as unknown as UniverRuntime

  let answer: WorkbookRedactionsResult | Promise<WorkbookRedactionsResult> = { status: 'absent' }
  const marks = new RedactionMarks(async () => answer)
  const told = vi.fn()
  installMoveGate(runtime, marks, told)
  const openWith = (next: typeof answer) => {
    answer = next
    marks.open({ sessionId: 'f', sheets: [{ id: 's1', name: 'Data' }] }, createEditJournal())
  }
  const workbook = () => univerAPI.getActiveWorkbook()!
  /** everything on the grid: the order and names of the sheets, their size, their cells */
  const all = () => {
    const { sheetOrder, sheets } = workbook().save()
    return JSON.stringify(
      sheetOrder.map((id) => {
        const { name, rowCount, columnCount, cellData } = sheets[id]!
        return { id, name, rowCount, columnCount, cellData }
      }),
    )
  }
  const run = (id: string, params: object = {}) =>
    univerAPI.executeCommand(id, { ...book, ...params })
  const perSheet = (value: unknown) => new Map(['s1', 's2'].map((id) => [id, value]))
  const state = {
    editJournal: createEditJournal(),
    file: {
      definedNames: [],
      visuals: [],
      sheets: ['Data', 'Other'].map((name, i) => ({
        ...{ id: `s${i + 1}`, name, rowCount: 10, columnCount: 20 },
        ...{ tables: [], pivotTables: [], pivotRanges: [], sparklines: [], comments: [] },
      })),
    },
    loadedRanges: perSheet({ startRow: 0, endRow: 9, startColumn: 0, endColumn: 19 }),
    sheetProtections: perSheet(UNPROTECTED_SHEET),
    sheetPageBreaks: perSheet({ rowBreaks: [], colBreaks: [] }),
    sheetProtectedRanges: perSheet([]),
    formulaText: new Map(),
    cachedFormulaValues: new Map(),
    hiddenFileRows: new Map(),
    flags: { preloadComplete: true, preloadRunning: false },
  }
  const apply = (plan: Partial<ChangePlan>) =>
    applyChangePlan(
      {
        structuralChanges: [],
        cellChanges: [],
        formatChanges: [],
        sheetRenames: [],
        ...plan,
      } as unknown as ChangePlan,
      {
        runtime,
        workbook: workbook(),
        state,
        lazyWorkbookRef: { current: state },
        setMessage: () => {},
        setPendingEdits: () => {},
      } as never,
    )
  return {
    runtime,
    univerAPI,
    workbook,
    marks,
    told,
    openWith,
    setAnswer: (next: typeof answer) => void (answer = next),
    all,
    run,
    apply,
  }
}
type App = ReturnType<typeof setup>

const op = (operation: object) =>
  ({ structuralChanges: [{ op: operation }] }) as unknown as Partial<ChangePlan>

/** how it is done, and what has to be there before */
const WAYS: [string, (app: App) => unknown, ((app: App) => unknown)?][] = [
  ['menu: insert a row', (a) => a.run('sheet.command.insert-row-before', { value: 1 })],
  ['menu: insert rows below', (a) => a.run('sheet.command.insert-multi-rows-after', { value: 2 })],
  ['menu: delete a row', (a) => a.run('sheet.command.remove-row', { range: rows(1, 1) })],
  ['menu: insert a column', (a) => a.run('sheet.command.insert-col-before', { value: 1 })],
  ['menu: delete a column', (a) => a.run('sheet.command.remove-col', { range: columns(1, 1) })],
  [
    'menu: insert cells that push others past the last one',
    (a) =>
      a.run('sheet.command.insert-range-move-down', { range: { ...rows(1, 2), endColumn: 0 } }),
  ],
  [
    'drag of a row',
    (a) =>
      a.run('sheet.command.move-rows', {
        fromRange: rows(1, 1),
        toRange: rows(4, 4),
        range: rows(1, 1),
      }),
  ],
  ['drag of a tab', (a) => a.run('sheet.command.set-worksheet-order', { order: 1 })],
  ['new tab', (a) => a.run('sheet.command.insert-sheet')],
  ['copy of a tab', (a) => a.run('sheet.command.copy-sheet')],
  ['tab deleted', (a) => a.run('sheet.command.remove-sheet')],
  ['tab renamed', (a) => a.run('sheet.command.set-worksheet-name', { name: 'New' })],
  ['paste past the last row', (a) => a.run('sheet.mutation.insert-row', { range: rows(10, 12) })],
  [
    'undo',
    (a) => a.univerAPI.undo(),
    (a) => a.run('sheet.command.insert-row-by-range', { range: rows(1, 1), direction: 0 }),
  ],
  [
    'redo',
    (a) => a.univerAPI.redo(),
    async (a) => {
      await a.run('sheet.command.set-worksheet-order', { order: 1 })
      await a.univerAPI.undo()
    },
  ],
  ['script', (a) => a.workbook().getSheetBySheetId('s1')!.insertRowsBefore(1, 1)],
  [
    'subtotal',
    (a) =>
      handleCreateSubtotal(
        {
          univerRef: { current: a.runtime },
          lazyWorkbookRef: { current: null },
          setMessage: () => {},
        } as never,
        { groupCol: 0, valueCol: 1, agg: 'sum' },
      ),
    (a) => a.workbook().getSheetBySheetId('s1')!.getRange('A1:B4').activate(),
  ],
  [
    'Mind, MCP, ribbon: a row',
    (a) => a.apply(op({ op: 'insert_rows', sheetId: 's1', row: 2, count: 1 })),
  ],
  [
    'Mind, MCP, ribbon: a tab',
    (a) => a.apply(op({ op: 'move_sheet', sheetId: 's1', position: 2 })),
  ],
  [
    'Mind, MCP, ribbon: a name',
    (a) => a.apply({ sheetRenames: [{ sheetId: 's1', before: 'Data', after: 'New' }] as never }),
  ],
]

describe('rows, columns and sheets while the hidden cells are not known', () => {
  it.each(WAYS)(
    '%s: refused before anything changes, and done once they are known',
    async (_, act, before) => {
      const a = setup()
      await before?.(a)
      a.openWith(UNREAD)
      await a.marks.ready()
      const was = a.all()
      await Promise.resolve(act(a)).catch(() => {})
      expect(a.all()).toBe(was)
      expect(a.told).toHaveBeenCalledWith(t('redactMoveUnread'))
      expect(a.told).toHaveBeenCalledTimes(1)
      // the refusal reads them again: that one is over before the next
      await a.marks.ready()
      a.setAnswer({ status: 'absent' })
      await a.marks.ready()
      await act(a)
      expect(a.all()).not.toBe(was)
      expect(a.told).toHaveBeenCalledTimes(1)
    },
  )

  it('a refused drag of a tab lets the tab bar draw itself again, or it takes no more clicks', async () => {
    const a = setup()
    a.openWith(UNREAD)
    await a.marks.ready()
    const heard: string[] = []
    a.univerAPI.addEvent(a.univerAPI.Event.CommandExecuted, ({ id }) => void heard.push(id))
    await a.run('sheet.command.set-worksheet-order', { order: 1 })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(heard).toContain('sheet.operation.set-worksheet-active')
  })

  it('a refused new name does not stay on the tab', async () => {
    const a = setup()
    a.openWith(UNREAD)
    await a.marks.ready()
    const tab = document.body.appendChild(document.createElement('div'))
    tab.innerHTML = '<div data-u-comp="slide-tab-item" data-id="s1"><span>New</span></div>'
    await a.run('sheet.command.set-worksheet-name', { name: 'New' })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(tab.textContent).toBe('Data')
    tab.remove()
  })

  it('typing, and the undo of it, go on', async () => {
    const a = setup()
    a.openWith(UNREAD)
    await a.marks.ready()
    const was = a.all()
    a.workbook().getActiveSheet().getRange('A5').setValue('typed')
    expect(a.workbook().getActiveSheet().getRange('A5').getValue()).toBe('typed')
    await a.univerAPI.undo()
    expect(a.all()).toBe(was)
    expect(a.told).not.toHaveBeenCalled()
  })

  it('while they are being read: a click says so and can be repeated, a plan waits', async () => {
    const a = setup()
    let give = (_: WorkbookRedactionsResult): void => {}
    a.openWith(new Promise((resolve) => (give = resolve)))
    const was = a.all()
    await a.run('sheet.command.insert-row-before', { value: 1 })
    expect(a.told.mock.calls).toEqual([[t('redactMoveLoading')]])
    const plan = a.apply(op({ op: 'insert_rows', sheetId: 's1', row: 2, count: 1 }))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(a.all()).toBe(was)
    give({ status: 'absent' })
    await expect(plan).resolves.toEqual({ ok: true })
    expect(a.all()).not.toBe(was)
    expect(a.told).toHaveBeenCalledTimes(1)
  })

  it('a refusal reads them again: the next try goes through by itself', async () => {
    const a = setup()
    a.openWith(UNREAD)
    await a.marks.ready()
    a.setAnswer({ status: 'absent' })
    const was = a.all()
    await a.run('sheet.command.insert-row-before', { value: 1 })
    expect(a.all()).toBe(was)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await a.run('sheet.command.insert-row-before', { value: 1 })
    expect(a.all()).not.toBe(was)
  })
})
