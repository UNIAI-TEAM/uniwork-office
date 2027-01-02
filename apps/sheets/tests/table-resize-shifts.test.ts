import { describe, expect, it, vi } from 'vitest'

import { shiftTablePart, type RowColumnOp } from '@genoffice/xlsx-gateway/gateway/xlsx-structure'
import { rewriteTableXml } from '@genoffice/xlsx-gateway/gateway/xlsx-table-edit'

import {
  createEditJournal,
  recordSheetDuplicate,
  recordStructuralOp,
  toSaveTableEdits,
} from '../src/renderer/edit-journal'
import { resolvePivotSource } from '../src/renderer/pivot-source'
import { tableOverlapping } from '../src/renderer/plan-operations'
import { liveFileTables } from '../src/renderer/table-design'
import {
  handleTableDesignCommand,
  type TableDesignContext,
} from '../src/renderer/table-design-actions'
import { tablesOnScreen } from '../src/renderer/table-row-guard'
import type { LazyWorkbookState, UniverWorksheet } from '../src/renderer/univer-state'
import { workbookTableEditSchema } from '../src/shared/desktop-api'

vi.mock('../src/renderer/univer-sync', async (original) => ({
  ...(await original<typeof import('../src/renderer/univer-sync')>()),
  loadVisibleRange: vi.fn(() => Promise.resolve()),
  ensureLazyRangeLoaded: vi.fn(() => Promise.resolve(true)),
}))

const COLUMNS = ['Item', 'Amount', 'Price']
const PART =
  '<table id="1" name="Sales" displayName="Sales" ref="A1:C4"><autoFilter ref="A1:C4"/><tableColumns count="3">' +
  COLUMNS.map((name, index) => `<tableColumn id="${index + 1}" name="${name}"/>`).join('') +
  '</tableColumns></table>'

/// Sheet s1 with the file's table Sales on A1:C4, header "Sum" beside it.
function session() {
  const cells: unknown[][] = [
    [...COLUMNS, 'Sum'],
    ...Array.from({ length: 9 }, (_, index) => [`item ${index}`, index, 5, 9]),
  ]
  const journal = createEditJournal()
  const selection = { row: 1, column: 0 }
  const messages: string[] = []
  const range = (row: number, column: number, height = 1, width = 1) => ({
    getRow: () => row,
    getColumn: () => column,
    getValues: () =>
      Array.from({ length: height }, (_, r) =>
        Array.from({ length: width }, (_, c) => cells[row + r]?.[column + c] ?? null),
      ),
    getCellDatas: () =>
      Array.from({ length: height }, () => Array.from({ length: width }, () => null)),
    setValue: (value: unknown) => {
      ;(cells[row] ??= [])[column] = value
    },
    setValues: vi.fn(),
    clearContent: vi.fn(),
    setFontWeight: vi.fn(),
  })
  const worksheet = {
    getSheetId: () => 's1',
    getLastRow: () => cells.length - 1,
    getLastColumn: () => 5,
    getRange: range,
    setTableRange: vi.fn(async () => true),
    removeTable: vi.fn(async () => true),
  }
  const undoRedo = {
    __tempBatchingUndoRedo: () => ({ dispose: () => {} }),
    pushUndoRedo: vi.fn(),
    registerCommand: vi.fn(),
    onCommandExecuted: () => ({ dispose: () => {} }),
  }
  const workbook = {
    getId: () => 'wb',
    getActiveSheet: () => worksheet,
    getActiveRange: () => range(selection.row, selection.column),
  }
  const table = {
    name: 'Sales',
    range: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 2 },
    columns: [...COLUMNS],
    headerRowCount: 1,
    showRowStripes: true,
    showColumnStripes: false,
  }
  const state = {
    file: { sheets: [{ id: 's1', name: 'Data', tables: [table], rowCount: 40, columnCount: 9 }] },
    editJournal: journal,
    loadedRanges: new Map(),
    frozenStripKeys: new Set(),
    flags: { preloadComplete: true },
  } as unknown as LazyWorkbookState
  const ctx = {
    univerRef: {
      current: {
        univerAPI: { getActiveWorkbook: () => workbook },
        univer: { __getInjector: () => ({ get: () => undoRedo }) },
      },
    },
    lazyWorkbookRef: { current: state },
    setMessage: (message: string) => messages.push(message),
    setPendingEdits: vi.fn(),
    refreshSelection: vi.fn(),
  } as unknown as TableDesignContext
  const command = async (text: string) => {
    handleTableDesignCommand(ctx, text)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const change = (op: RowColumnOp, undoing = false) => {
    const { index } = op
    const count = 'count' in op ? op.count : 1
    if (op.kind === 'insert-rows') {
      cells.splice(index, 0, ...Array.from({ length: count }, () => []))
    } else if (op.kind === 'remove-rows') cells.splice(index, count)
    else if (op.kind === 'insert-cols') {
      for (const row of cells) row.splice(index, 0, ...Array.from({ length: count }, () => null))
    } else if (op.kind === 'remove-cols') for (const row of cells) row.splice(index, count)
    return recordStructuralOp(journal, 's1', op, 'Data', undoing)
  }
  const onScreen = () => {
    const placed = tablesOnScreen(state, 's1')[0]
    if (!placed) return null
    const { startRow, endRow, startColumn, endColumn } = placed
    return { startRow, endRow, startColumn, endColumn }
  }
  /// The table part a save of this session would write.
  const saved = () => {
    const [edit] = toSaveTableEdits(journal)
    if (edit) workbookTableEditSchema.parse(edit)
    const ops = journal.structuralOps.get('s1') ?? []
    const xml = shiftTablePart(
      PART,
      ops,
      [],
      [],
      'Data',
      (edit?.resizes ?? []).map(({ after, ...resize }) => ({
        after,
        apply: (part) =>
          resize.remove ? null : rewriteTableXml(part, 't', { tableName: 'Sales', ...resize }),
      })),
    )
    if (xml === null) return null
    if (edit && !edit.resizes) return rewriteTableXml(xml, 't', edit)
    return xml
  }
  const savedRef = () => /<table\b[^>]*\sref="([^"]+)"/.exec(saved() ?? '')?.[1]
  return { state, journal, selection, messages, command, change, onScreen, saved, savedRef }
}

const area = (endRow: number, endColumn: number, startRow = 0, startColumn = 0) => ({
  startRow,
  endRow,
  startColumn,
  endColumn,
})

describe('a file table resized around row and column changes', () => {
  it.each([
    ['insert-rows', 2, area(5, 3), 'A1:D6'],
    ['remove-rows', 2, area(3, 3), 'A1:D4'],
    ['insert-cols', 1, area(4, 4), 'A1:E5'],
    ['remove-cols', 1, area(4, 2), 'A1:C5'],
  ] as const)('keeps every row and column after %s', async (kind, index, expected, ref) => {
    const s = session()
    await s.command('table-resize:A1:D5')
    s.change({ kind, index, count: 1 })
    expect(s.onScreen()).toEqual(expected)
    expect(s.savedRef()).toBe(ref)
  })

  it('is resized from where it is after rows came in above it', async () => {
    const s = session()
    s.change({ kind: 'insert-rows', index: 0, count: 2 })
    expect(liveFileTables(s.state, 's1')[0]?.table.range).toEqual(area(5, 2, 2))
    s.selection.row = 5
    await s.command('table-resize:A3:D7')
    expect(s.onScreen()).toEqual(area(6, 3, 2))
    expect(s.savedRef()).toBe('A3:D7')
    s.change({ kind: 'insert-rows', index: 4, count: 1 })
    expect(s.onScreen()).toEqual(area(7, 3, 2))
    expect(s.savedRef()).toBe('A3:D8')
  })

  it('keeps an earlier shift when only its style changes', async () => {
    const s = session()
    s.change({ kind: 'insert-rows', index: 0, count: 2 })
    s.selection.row = 3
    await s.command('table-option:bandedRows:0')
    expect(s.onScreen()).toEqual(area(5, 2, 2))
    expect(s.savedRef()).toBe('A3:C6')
  })

  it('survives a delete of all the file had in it', async () => {
    const s = session()
    await s.command('table-resize:A1:D8')
    s.change({ kind: 'remove-rows', index: 1, count: 3 })
    s.change({ kind: 'remove-cols', index: 0, count: 3 })
    expect(s.onScreen()).toEqual(area(4, 0))
    expect(s.savedRef()).toBe('A1:A5')
    expect(s.saved()).toContain('name="Sum"')
  })

  it('goes back with an undone change made after or before the resize', async () => {
    const after = session()
    await after.command('table-resize:A1:D5')
    after.change({ kind: 'insert-rows', index: 2, count: 1 })
    after.change({ kind: 'remove-rows', index: 2, count: 1 }, true)
    expect(after.onScreen()).toEqual(area(4, 3))
    expect(after.savedRef()).toBe('A1:D5')

    const before = session()
    before.change({ kind: 'remove-rows', index: 2, count: 1 })
    await before.command('table-resize:A1:D5')
    expect(before.change({ kind: 'insert-rows', index: 2, count: 1 }, true)).not.toBeNull()
    expect(before.onScreen()).toEqual(area(5, 3))
    expect(before.savedRef()).toBe('A1:D6')
  })

  it('may be resized again after a change', async () => {
    const s = session()
    await s.command('table-resize:A1:D8')
    s.change({ kind: 'remove-rows', index: 1, count: 3 })
    await s.command('table-resize:A1:C3')
    s.change({ kind: 'insert-cols', index: 1, count: 1 })
    expect(s.onScreen()).toEqual(area(2, 3))
    expect(s.savedRef()).toBe('A1:D3')
    expect(s.saved()).toContain('name="Column1"')
  })

  it('keeps moving with its totals row', async () => {
    const s = session()
    // The row below the table is free.
    s.change({ kind: 'insert-rows', index: 4, count: 1 })
    await s.command('table-option:totalsRow:1')
    s.change({ kind: 'insert-rows', index: 2, count: 1 })
    expect(s.messages).toEqual([])
    expect(s.onScreen()).toEqual(area(5, 2))
    expect(s.savedRef()).toBe('A1:C6')
    expect(s.saved()).toContain('<autoFilter ref="A1:C5"/>')
  })

  it('lets its rows go after Convert to Range', async () => {
    const s = session()
    await s.command('table-convert-range')
    s.change({ kind: 'remove-rows', index: 1, count: 3 })
    expect(s.onScreen()).toBeNull()
    expect(() => s.saved()).not.toThrow()
  })

  it('is found at its place by a pivot, a new table and a copied sheet', async () => {
    const s = session()
    await s.command('table-resize:A1:D5')
    s.change({ kind: 'insert-rows', index: 2, count: 1 })
    expect(tableOverlapping(s.state, 's1', area(5, 3, 5, 3))).toBe('Sales')
    expect(tableOverlapping(s.state, 's1', area(6, 3, 6, 3))).toBeNull()
    recordSheetDuplicate(s.journal, 'copy', 'Data (2)', 's1')
    expect(tablesOnScreen(s.state, 'copy')[0]).toMatchObject(area(5, 3))
    const worksheet = { getSheetId: () => 's1' } as unknown as UniverWorksheet
    expect(resolvePivotSource(worksheet, area(5, 3, 5, 3), s.state)).toEqual(area(5, 3))
  })

  it('goes with a copy of its sheet, which later changes leave alone', async () => {
    const s = session()
    await s.command('table-rename:Orders')
    await s.command('table-resize:A1:D5')
    recordSheetDuplicate(s.journal, 'copy', 'Data (2)', 's1')
    recordStructuralOp(s.journal, 'copy', { kind: 'insert-rows', index: 2, count: 1 })
    await s.command('table-resize:A1:D8')
    const [own, copy] = toSaveTableEdits(s.journal)
    expect(own).toMatchObject({ sheetId: 's1', name: 'Orders', area: area(7, 3) })
    expect(copy).toMatchObject({
      sheetId: 'copy',
      tableName: 'Sales',
      resizes: [{ after: 0, area: area(4, 3) }],
    })
    expect(copy).not.toHaveProperty('name')
    expect(tablesOnScreen(s.state, 'copy')[0]).toMatchObject(area(5, 3))
  })

  it('needs no order when only sizes of columns change', async () => {
    const s = session()
    recordStructuralOp(s.journal, 's1', { kind: 'set-col-size', start: 0, end: 0, size: 20 })
    await s.command('table-resize:A1:D5')
    expect(toSaveTableEdits(s.journal)[0]).toMatchObject({ area: area(4, 3) })
    expect(toSaveTableEdits(s.journal)[0]?.resizes).toBeUndefined()
  })
})
