// @vitest-environment jsdom
/** What looks hidden is withheld: the fill our command gives counts like the mark itself. */
import {
  CopySheetCommand,
  MoveRangeCommand,
  ReorderRangeCommand,
  UniverSheetsPlugin,
} from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { IUniverInstanceService, LocaleType, LogLevel, Univer } from '@univerjs/core'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { FUniver } from '@univerjs/core/lib/facade'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { redactGuardForOps } from '../src/renderer/ai/redact-guard'
import { NO_REDACTIONS, countWithheldIn } from '../src/renderer/ai/redact'
import { WITHHELD_UNKNOWN } from '../src/renderer/ai/redact-load'
import { aggregateWorkbookRange } from '../src/renderer/ai/aggregate-range'
import { getActiveSheetInfo, readCells } from '../src/renderer/ai/workbook-readers'
import { findWorkbookCells } from '../src/renderer/ai/workbook-search'
import { createEditJournal } from '../src/renderer/edit-journal'
import { MARK_FILL, restoreCellFill } from '../src/renderer/redact-tint'
import { RedactionLook } from '../src/renderer/redact-look'
import { fillsToPutBack, indexFor } from '../src/renderer/redact-actions'
import { MARKS_WAIT_MS } from '../src/renderer/redaction-marks'
import type { LazyWorkbookState, UniverRuntime } from '../src/renderer/univer-state'

const SECRET = 'SECRET-4711'
const open: Univer[] = []
afterEach(() => {
  for (const univer of open.splice(0)) univer.dispose()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function grid(cells: Record<number, Record<number, object>>) {
  const univer = new Univer({
    logLevel: LogLevel.SILENT,
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
  })
  open.push(univer)
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  const univerAPI = FUniver.newAPI(univer)
  univerAPI.createWorkbook({
    id: 'book',
    sheetOrder: ['s1'],
    sheets: { s1: { id: 's1', name: 'Data', rowCount: 50, columnCount: 20, cellData: cells } },
  } as never)
  univer.__getInjector().get(IUniverInstanceService).focusUnit('book')
  const runtime = { univer, univerAPI } as unknown as UniverRuntime
  const sheet = univerAPI.getActiveWorkbook()!.getSheetBySheetId('s1')!
  return { runtime, univerAPI, sheet }
}

/** A hidden A2 as our command leaves it, with nothing known of its mark. */
function hiddenA2() {
  const g = grid({ 0: { 0: { v: 'Item' } }, 1: { 0: { v: SECRET } }, 2: { 0: { v: 'b' } } })
  g.sheet.getRange('A2').setBackground(MARK_FILL)
  const look = new RedactionLook(
    () => g.runtime,
    () => null,
  )
  return { ...g, look, index: look.over(NO_REDACTIONS) }
}

/** The addresses that hold the secret and are open to Mind. */
function exposed(g: ReturnType<typeof hiddenA2>, sheetId = 's1'): string[] {
  const sheet = g.univerAPI.getActiveWorkbook()!.getSheetBySheetId(sheetId)!
  const open: string[] = []
  sheet
    .getSheet()
    .getCellMatrix()
    .forValue((row, column, cell) => {
      if (cell?.v === SECRET && g.index.labelAt(sheetId, row, column) === null)
        open.push(`${row}:${column}`)
    })
  return open
}
const where = (g: ReturnType<typeof hiddenA2>, sheetId = 's1') => {
  const at: string[] = []
  g.univerAPI
    .getActiveWorkbook()!
    .getSheetBySheetId(sheetId)!
    .getSheet()
    .getCellMatrix()
    .forValue((row, column, cell) => {
      if (cell?.v === SECRET) at.push(`${row}:${column}`)
    })
  return at
}
const cell = (row: number, column: number) => ({
  startRow: row,
  endRow: row,
  startColumn: column,
  endColumn: column,
})

describe('a hidden cell whose mark did not come along', () => {
  it('does not name the selected column as its header', async () => {
    const g = grid({ 0: { 0: { v: SECRET } }, 1: { 0: { v: 'b' } } })
    const look = new RedactionLook(
      () => g.runtime,
      () => null,
    )
    const columns = () =>
      getActiveSheetInfo(
        {
          univerRef: { current: g.runtime },
          lazyWorkbookRef: { current: null },
          adapterRef: {
            current: { getSnapshot: () => ({ sheets: [{ id: 's1', name: 'Data', cells: {} }] }) },
          },
          redactionIndexRef: { current: look.over(NO_REDACTIONS) },
        } as never,
        { a1: 'A1:A2', sheetId: 's1', columns: [SECRET] },
      ).selectionColumns
    expect(columns()).toEqual([SECRET])
    g.sheet.getRange('A1').setBackground(MARK_FILL)
    await Promise.resolve()
    expect(columns()).toBeUndefined()
  })

  it('is withheld after a cut or drag, its undo and its redo', async () => {
    const g = hiddenA2()
    await g.univerAPI.executeCommand(MoveRangeCommand.id, {
      fromUnitId: 'book',
      toUnitId: 'book',
      fromSubUnitId: 's1',
      toSubUnitId: 's1',
      fromRange: cell(1, 0),
      toRange: cell(4, 3),
    })
    expect(where(g)).toEqual(['4:3'])
    expect(exposed(g)).toEqual([])
    await g.univerAPI.undo()
    expect(where(g)).toEqual(['1:0'])
    expect(exposed(g)).toEqual([])
    await g.univerAPI.redo()
    expect(exposed(g)).toEqual([])
  })

  it('is withheld after a sort, its undo and its redo', async () => {
    const g = hiddenA2()
    await g.univerAPI.executeCommand(ReorderRangeCommand.id, {
      unitId: 'book',
      subUnitId: 's1',
      range: { startRow: 1, endRow: 2, startColumn: 0, endColumn: 0 },
      order: { 1: 2, 2: 1 },
    })
    expect(where(g)).toEqual(['2:0'])
    expect(exposed(g)).toEqual([])
    await g.univerAPI.undo()
    expect(where(g)).toEqual(['1:0'])
    expect(exposed(g)).toEqual([])
    await g.univerAPI.redo()
    expect(exposed(g)).toEqual([])
  })

  it('is withheld in a copy and in a duplicated sheet', async () => {
    const g = hiddenA2()
    const style = g.sheet.getRange('A2').getCellStyleData()
    g.sheet.getRange('C6').setValue({ v: SECRET, s: style } as never)
    expect(where(g)).toContain('5:2')
    expect(exposed(g)).toEqual([])
    await g.univerAPI.executeCommand(CopySheetCommand.id, { unitId: 'book', subUnitId: 's1' })
    const copy = g.univerAPI
      .getActiveWorkbook()!
      .getSheets()
      .find((sheet) => sheet.getSheetId() !== 's1')!
      .getSheetId()
    expect(where(g, copy)).toContain('1:0')
    expect(exposed(g, copy)).toEqual([])
  })

  it('is open once shown, hidden again by the undo of that, open by the redo', async () => {
    const g = hiddenA2()
    restoreCellFill(g.runtime, 's1', g.sheet.getRange('A2') as never, null, 'book')
    expect(exposed(g)).toEqual(['1:0'])
    await g.univerAPI.undo()
    expect(exposed(g)).toEqual([])
    await g.univerAPI.redo()
    expect(exposed(g)).toEqual(['1:0'])
  })

  it('takes the fill off for good when the displaced fill was our own', () => {
    const g = hiddenA2()
    restoreCellFill(g.runtime, 's1', g.sheet.getRange('A2') as never, MARK_FILL, 'book')
    expect(exposed(g)).toEqual(['1:0'])
  })

  it('counts a fill of the row or the column, but not of a cell with a fill of its own', () => {
    const g = hiddenA2()
    const core = g.sheet.getSheet()
    core.setRowStyle(2, { bg: { rgb: MARK_FILL.toLowerCase() } })
    core.setColumnStyle(5, { bg: { rgb: 'rgb(232, 225, 245)' } })
    g.sheet.getRange('B3').setBackground('#ff0000')
    expect(g.index.labelAt('s1', 2, 0)).toBe('private')
    expect(g.index.labelAt('s1', 2, 1)).toBeNull()
    expect(g.index.labelAt('s1', 9, 5)).toBe('private')
    expect(g.index.marksFor('s1').some((area) => area.startColumn === 5 && area.endRow > 40)).toBe(
      true,
    )
  })

  it('goes by the label of the mark where there is one', () => {
    const g = hiddenA2()
    const marked = indexFor(
      [{ sheetName: 's1', marks: [{ ...cell(1, 0), label: 'client' }] }],
      [{ id: 's1', name: 's1' }],
    )
    const index = g.look.over(marked)
    expect(index.labelAt('s1', 1, 0)).toBe('client')
    expect(index.isEmpty).toBe(false)
    expect(g.look.over(WITHHELD_UNKNOWN).labelAt('s1', 30, 9)).toBe('private')
  })
})

describe('where "show to Mind again" may paint', () => {
  const B2toC4 = { startRow: 1, endRow: 3, startColumn: 1, endColumn: 2 }

  it('a cell with a fill of its own on a row or column of ours keeps it', () => {
    const g = hiddenA2()
    const core = g.sheet.getSheet()
    core.setRowStyle(2, { bg: { rgb: MARK_FILL } })
    core.setColumnStyle(2, { bg: { rgb: MARK_FILL } })
    core.setRowStyle(3, { bg: { rgb: '#00ff00' } })
    g.sheet.getRange('B3').setBackground('#ff0000')
    const shown = g.look.shown('s1', B2toC4)
    expect(shown).toEqual([{ startRow: 1, endRow: 2, startColumn: 2, endColumn: 2 }])
    for (const { area, fill } of fillsToPutBack(B2toC4, [B2toC4], [], shown)) {
      const range = g.sheet.getRange(area.startRow, area.startColumn, 2, 1)
      restoreCellFill(g.runtime, 's1', range as never, fill, 'book')
    }
    expect(g.sheet.getRange('B3').getBackground()).toBe('#ff0000')
    expect(g.index.labelAt('s1', 2, 2)).toBeNull()
  })
})

describe('what Mind may do to such a cell', () => {
  const guard = (g: ReturnType<typeof hiddenA2>, op: object) =>
    redactGuardForOps([{ sheetId: 's1', ...op }], g.index)

  it('refuses to write it, read it into a formula, or take its fill away', () => {
    const g = hiddenA2()
    expect(guard(g, { op: 'set_cell', address: 'A2', value: 'x' })).not.toBeNull()
    expect(guard(g, { op: 'set_formula', address: 'C1', formula: '=SUM(A:A)' })).not.toBeNull()
    for (const format of [
      { fillColor: '#FFFFFF' },
      { fillColor: null },
      { fill: null },
      { bold: true, fill: { pattern: 'solid', fg: '#FF0000' } },
    ]) {
      expect(guard(g, { op: 'format_range', range: 'A1:D20', format })).not.toBeNull()
      expect(guard(g, { op: 'format_range', range: 'B1:D20', format })).toBeNull()
    }
    expect(guard(g, { op: 'format_range', range: 'A1:D20', format: { bold: true } })).toBeNull()
    expect(guard(g, { op: 'clear_range', range: 'A1:D20' })).not.toBeNull()
  })
})

describe('a sheet that is not in the grid', () => {
  /** 2000 rows in the file, 10 in the grid; A1500 has our fill. */
  function streamed(read?: () => Promise<never>) {
    const g = grid({})
    const styles = [{}, { fillColor: '#FFE8E1F5'.replace('FF', '') }]
    const cells = Array.from({ length: 2000 }, (_, row) => ({
      row,
      column: 0,
      value: row === 1499 ? 4711 : 1,
      ...(row === 1499 ? { styleIndex: 1 } : {}),
    }))
    const readWorkbookRange = vi.fn(
      read ??
        (async ({ range }: { range: { startRow: number; endRow: number } }) => ({
          cells: cells.filter((c) => c.row >= range.startRow && c.row <= range.endRow),
          rows: [],
          merges: [],
          hyperlinks: [],
          indexedThroughRow: range.endRow,
          indexingComplete: true,
        })),
    )
    vi.stubGlobal('window', {
      desktopApi: {
        readWorkbookRange,
        findWorkbookCells: async () => ({
          matches: [{ row: 1499, column: 0, value: 4711, valueText: '4711' }],
          complete: true,
          indexingComplete: true,
        }),
      },
    })
    const state = {
      file: {
        sessionId: 'session',
        styles,
        sheets: [{ id: 's1', name: 'Data', rowCount: 2000, columnCount: 1, tables: [] }],
        visuals: [],
      },
      editJournal: createEditJournal(),
      loadedRanges: new Map([['s1', { startRow: 0, endRow: 9, startColumn: 0, endColumn: 0 }]]),
      streamAliases: new Map(),
      flags: { preloadComplete: false, preloadRunning: false },
    } as unknown as LazyWorkbookState
    const look = new RedactionLook(
      () => g.runtime,
      () => state,
    )
    const redactionIndexRef = { current: look.over(NO_REDACTIONS) }
    const ctx = {
      univerRef: { current: g.runtime },
      lazyWorkbookRef: { current: state },
      adapterRef: { current: null as never },
      redactionIndexRef,
    }
    return { ...g, look, state, ctx, index: redactionIndexRef.current, readWorkbookRange }
  }

  it('withholds everything until the styles of the file are read, and then the cell', async () => {
    const s = streamed()
    expect(s.index.labelAt('s1', 30, 0)).toBe('private')
    await s.look.ready()
    expect(s.index.labelAt('s1', 30, 0)).toBeNull()
    expect(s.index.labelAt('s1', 1499, 0)).toBe('private')
    expect(
      countWithheldIn(s.index.marksFor('s1'), {
        startRow: 0,
        endRow: 1999,
        startColumn: 0,
        endColumn: 0,
      }),
    ).toBe(1)
    const total = await aggregateWorkbookRange(s.ctx, 's1', {
      startRow: 0,
      endRow: 1999,
      startColumn: 0,
      endColumn: 0,
    })
    expect(total.ok && total.aggregate.sum).toBe(1999)
    const found = await findWorkbookCells(s.ctx, {
      query: '4711',
      lookIn: 'values',
      regex: false,
      errorsOnly: false,
      maxResults: 5,
    } as never)
    expect(found.matches).toEqual([])
    expect(readCells(s.ctx, ['A1500'], 's1').A1500?.value).toBe('{{private}}')
    const reads = s.readWorkbookRange.mock.calls.length
    await s.look.ready()
    expect(s.readWorkbookRange.mock.calls.length).toBe(reads)
  })

  it('follows rows inserted above, and the fill the person took off', async () => {
    const s = streamed()
    await s.look.ready()
    s.state.editJournal.structuralOps.set('s1', [{ kind: 'insert-rows', index: 5, count: 2 }])
    await Promise.resolve()
    expect(s.index.labelAt('s1', 1501, 0)).toBe('private')
    expect(s.index.labelAt('s1', 1499, 0)).toBeNull()
    s.state.editJournal.cells.set(
      's1',
      new Map([
        [
          '1501:0',
          { row: 1501, column: 0, hasValue: false, value: null, style: { fillColor: null } },
        ],
      ]) as never,
    )
    await Promise.resolve()
    expect(s.index.labelAt('s1', 1501, 0)).toBeNull()
  })

  it('keeps the sheet withheld when its styles cannot be read', async () => {
    const s = streamed(async () => {
      throw new Error('no')
    })
    await s.look.ready()
    expect(s.index.labelAt('s1', 30, 0)).toBe('private')
  })

  it('a part that is not read is withheld, and is no place to paint', async () => {
    const s = streamed()
    const column = { startRow: 0, endRow: 1999, startColumn: 0, endColumn: 0 }
    expect(s.look.shown('s1', column)).toEqual([])
    await s.look.ready()
    expect(s.look.shown('s1', column)).toEqual([{ ...column, startRow: 1499, endRow: 1499 }])
  })

  it.each([
    ['stalls', () => new Promise(() => {})],
    ['is never indexed', async () => ({ indexingComplete: false, indexedThroughRow: null })],
  ])(
    'a read that %s ends, the sheet stays withheld, and a later question reads on',
    async (_, answer) => {
      vi.useFakeTimers()
      let works = false
      const s = streamed()
      const read = s.readWorkbookRange.getMockImplementation()!
      s.readWorkbookRange.mockImplementation((request) =>
        works ? read(request) : (answer() as never),
      )
      let asked = false
      const question = s.look.ready().then(() => (asked = true))
      await vi.advanceTimersByTimeAsync(MARKS_WAIT_MS)
      expect(asked).toBe(true)
      await question
      expect(s.index.labelAt('s1', 30, 0)).toBe('private')
      await vi.advanceTimersByTimeAsync(1000)
      const reads = s.readWorkbookRange.mock.calls.length
      await vi.advanceTimersByTimeAsync(MARKS_WAIT_MS)
      expect(s.readWorkbookRange.mock.calls.length).toBe(reads)
      works = true
      await s.look.ready()
      expect([s.index.labelAt('s1', 30, 0), s.index.labelAt('s1', 1499, 0)]).toEqual([
        null,
        'private',
      ])
    },
  )

  it('a part read twice counts once: the sheet stays withheld while another is missing', async () => {
    vi.useFakeTimers()
    const s = streamed()
    // two parts
    Object.assign(s.state.file.sheets[0]!, { columnCount: 18 })
    const read = s.readWorkbookRange.getMockImplementation()!
    const late: (() => void)[] = []
    s.readWorkbookRange.mockImplementation(
      (request) => new Promise((resolve) => late.push(() => resolve(read(request)))) as never,
    )
    const question = s.look.ready()
    await vi.advanceTimersByTimeAsync(MARKS_WAIT_MS)
    await question
    expect(late).toHaveLength(2)
    s.readWorkbookRange.mockImplementation(async (request) => {
      if (request.range.startRow > 0) throw new Error('busy')
      return read(request)
    })
    await s.look.ready()
    late[0]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(s.index.labelAt('s1', 30, 0)).toBe('private')
    late[1]!()
    await vi.advanceTimersByTimeAsync(0)
    expect([30, 1499].map((row) => s.index.labelAt('s1', row, 0))).toEqual([null, 'private'])
  })

  it('looks the styles of the file through once, not for every cell', async () => {
    const s = streamed()
    await s.look.ready()
    let looked = 0
    const fill = {
      get fillColor() {
        looked++
        return '#FF0000'
      },
    }
    ;(s.state.file as { styles: unknown }).styles = [fill, { fillColor: MARK_FILL }]
    for (let row = 20; row < 120; row++) s.index.labelAt('s1', row, 0)
    expect(looked).toBe(1)
  })

  it('reads nothing when no style of the file has our fill', async () => {
    const s = streamed()
    ;(s.state.file as { styles: unknown }).styles = [{}, { fillColor: '#FF0000' }]
    await s.look.ready()
    expect(s.readWorkbookRange).not.toHaveBeenCalled()
    expect(s.index.labelAt('s1', 1499, 0)).toBeNull()
  })
})
