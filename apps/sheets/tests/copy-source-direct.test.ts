import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readCopySourceDirect, readCopySourceRows } from '../src/renderer/univer-sync'
import type { LazyWorkbookState } from '../src/renderer/univer-state'
import { writing } from '../src/renderer/edit-journal'

type RangeCall = { sessionId: string; sheetId: string; range: Record<string, number> }

const readWorkbookRange = vi.fn(async (call: RangeCall): Promise<Record<string, unknown>> => ({
  cells: [{ row: 0, column: 0, value: 7, formula: '=B1*2', styleIndex: 0 }],
  rows: [],
  merges: [],
  hyperlinks: [],
  conditionalRules: [],
  dataValidations: [],
  indexedThroughRow: call.range.endRow,
  indexingComplete: true,
}))

function state(): LazyWorkbookState {
  return {
    file: {
      sessionId: 'session-1',
      name: 'book.xlsx',
      sheets: [{ id: 's1', name: 'Sheet1', rowCount: 100, columnCount: 10, tables: [] }],
      styles: [{ bold: true }],
    },
    generation: 1,
    loadedRanges: new Map(),
    restoredFilterSpans: new Map(),
    loadingKeys: new Map(),
    retryTimers: new Map(),
    appliedMerges: new Map(),
    appliedRowKeys: new Map(),
    sheetProtections: new Map(),
    sheetPageBreaks: new Map(),
    sheetProtectedRanges: new Map(),
    uninstalledDefinedNames: new Set(),
    appliedCfSheets: new Set(),
    appliedFilterSheets: new Set(),
    appliedDvSheets: new Set(),
    decorationsPendingSheets: new Set(),
    hyperlinkTargets: new Map(),
    frozenStripKeys: new Map(),
    filterOrigins: new Map(),
    showFormulaSheets: new Set(),
    formulaMode: false,
    editJournal: {
      filterDirty: new Set(),
      cells: new Map(),
      structuralOps: new Map(),
      bulkConstantFills: new Map(),
    },
    flags: { preloadComplete: false },
    closure: { status: 'idle', pinned: new Map() },
    formulaText: new Map(),
    cachedFormulaValues: new Map(),
    pivotDefinitions: new Map(),
    outline: new Map(),
    recalc: {
      timer: null,
      generation: 0,
      failures: 0,
      formulaCells: new Map(),
      overlay: new Map(),
    },
  } as unknown as LazyWorkbookState
}

const bounds = { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }
const noMessage = () => {}

describe('readCopySourceDirect: journal semantics', () => {
  beforeEach(() => {
    readWorkbookRange.mockClear()
    vi.stubGlobal('window', { desktopApi: { readWorkbookRange } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('carries file formula text and the resolved xf on a clean sheet', async () => {
    const result = await readCopySourceDirect({ current: state() }, 's1', bounds, noMessage)
    expect(result?.[0]?.[0]).toMatchObject({ v: 7, fileFormula: '=B1*2' })
    expect(result?.[0]?.[0]?.s).toMatchObject({ bl: 1 })
  })

  it('refuses file-space formula text once structural edits shifted coordinates', async () => {
    const workbook = state()
    writing(workbook.editJournal).structuralOps.set('s1', [
      { kind: 'insert-rows', index: 50, count: 1 },
    ])
    const result = await readCopySourceDirect({ current: workbook }, 's1', bounds, noMessage)
    expect(result?.[0]?.[0]?.v).toBe(7)
    expect(result?.[0]?.[0]?.fileFormula).toBeNull()
  })

  it('honors a journaled style reset over the file xf', async () => {
    const workbook = state()
    writing(workbook.editJournal).cells.set(
      's1',
      new Map([['0:0', { row: 0, column: 0, hasValue: false, value: null, styleReset: true }]]),
    )
    const result = await readCopySourceDirect({ current: workbook }, 's1', bounds, noMessage)
    expect(result?.[0]?.[0]?.v).toBe(7)
    expect(result?.[0]?.[0]?.s).toBeNull()
  })

  it('projects sparse rows, excludes file hides inside the filter, and honors live unhide', async () => {
    const wb = state()
    wb.appliedRowKeys.set('s1', new Set(['2::false:true:']))
    readWorkbookRange.mockResolvedValueOnce({
      cells: [
        { row: 1, column: 1, value: 'hidden' },
        { row: 2, column: 3, value: 'shown' },
        { row: 4, column: 2, value: 'outside' },
        { row: 3, column: 3, value: 'hook excluded' },
      ],
      rows: [1, 2, 4].map((row) => ({ row, hidden: true })),
      merges: [],
      hyperlinks: [],
      autoFilter: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 3 },
      indexingComplete: true,
      indexedThroughRow: 5,
    })
    const rows = await readCopySourceRows(
      { current: wb },
      's1',
      { startRow: 0, endRow: 5, startColumn: 1, endColumn: 3 },
      noMessage,
      (cells, width) => (cells ? cells.map((c) => c.v).join('|') : '|'.repeat(width - 1)),
      { excluded: new Set([3]), fileRange: null },
    )
    expect(rows).toEqual(['||', '||shown', '|outside|', '||'])
  })

  it('reads prior chunks before applying later journal edits and cancels an obsolete workbook', async () => {
    const wb = state()
    const ref: { current: LazyWorkbookState | null } = { current: wb }
    const range = { startRow: 0, endRow: 1000, startColumn: 0, endColumn: 99 }
    const replay = async (call: RangeCall) => {
      if (call.range.startRow! > 0)
        writing(wb.editJournal).cells.set(
          's1',
          new Map([['0:0', { row: 0, column: 0, hasValue: true, value: 'latest' }]]),
        )
      return {
        cells: [{ row: call.range.startRow, column: 0, value: 'file' }],
        rows: [],
        merges: [],
        hyperlinks: [],
        indexingComplete: true,
        indexedThroughRow: call.range.endRow,
      }
    }
    readWorkbookRange
      .mockImplementationOnce(replay)
      .mockImplementationOnce(replay)
      .mockImplementationOnce(replay)
    const project = (cells: { v: unknown }[] | undefined) => cells?.[0]?.v
    expect((await readCopySourceRows(ref, 's1', range, noMessage, project))?.[0]).toBe('latest')
    readWorkbookRange.mockImplementationOnce(async (call) => {
      ref.current = null
      return replay(call)
    })
    expect(await readCopySourceRows(ref, 's1', range, noMessage, project)).toBeNull()
  })
  it('keeps an entirely filtered selection empty without reading file cells', async () => {
    const projected = vi.fn()
    expect(
      await readCopySourceRows(
        { current: state() },
        's1',
        { startRow: 0, endRow: 1, startColumn: 0, endColumn: 2 },
        noMessage,
        projected,
        { excluded: new Set([0, 1]), fileRange: null },
      ),
    ).toEqual([])
    expect(readWorkbookRange).not.toHaveBeenCalled()
    expect(projected).not.toHaveBeenCalled()
  })
  it('applies the journal to inserted columns and drops deleted file rows before projecting TSV', async () => {
    const wb = state()
    writing(wb.editJournal).structuralOps.set('s1', [
      { kind: 'insert-cols', index: 1, count: 1 },
      { kind: 'remove-rows', index: 1, count: 1 },
    ])
    writing(wb.editJournal).cells.set(
      's1',
      new Map([['0:1', { row: 0, column: 1, hasValue: true, value: 'new' }]]),
    )
    writing(wb.editJournal).bulkConstantFills.set('s1', [
      {
        sheetId: 's1',
        startRow: 1,
        endRow: 1,
        startColumn: 1,
        endColumn: 1,
        value: 0,
        journalId: 1,
      },
    ])
    readWorkbookRange.mockResolvedValueOnce({
      cells: [
        { row: 0, column: 0, value: 'A' },
        { row: 0, column: 1, value: 'B' },
        { row: 1, column: 0, value: 'deleted' },
        { row: 2, column: 0, value: 'C' },
        { row: 2, column: 1, value: 'D' },
      ],
      rows: [],
      merges: [],
      hyperlinks: [],
      indexingComplete: true,
      indexedThroughRow: 2,
    })
    expect(
      await readCopySourceRows(
        { current: wb },
        's1',
        { startRow: 0, endRow: 1, startColumn: 0, endColumn: 2 },
        noMessage,
        (row) => row?.map((c) => c.v).join('\t'),
      ),
    ).toEqual(['A\tnew\tB', 'C\t0\tD'])
  })
  it('keeps earlier file hides when sheet-wide filter metadata arrives in a later read', async () => {
    const wb = state()
    readWorkbookRange.mockImplementation(async (call) => ({
      cells: [],
      rows: call.range.startRow === 0 ? [{ row: 1, hidden: true }] : [],
      merges: [],
      hyperlinks: [],
      autoFilter:
        call.range.startRow! >= 1000
          ? { startRow: 0, endRow: 1000, startColumn: 0, endColumn: 99 }
          : null,
      indexedThroughRow: call.range.endRow,
      indexingComplete: call.range.startRow! >= 1000,
    }))
    try {
      const rows = await readCopySourceRows(
        { current: wb },
        's1',
        { startRow: 0, endRow: 1000, startColumn: 0, endColumn: 99 },
        noMessage,
        () => 'blank',
        { excluded: new Set(), fileRange: null },
      )
      expect(rows).toHaveLength(1000)
    } finally {
      readWorkbookRange.mockReset()
    }
  })
})
