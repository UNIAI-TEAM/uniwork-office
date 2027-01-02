import { ICommandService } from '@univerjs/core'
import { describe, expect, it } from 'vitest'

import { journalExternalLinkLiterals } from '../src/renderer/univer-sync'
import {
  createEditJournal,
  recordSetRangeValues,
  recordStructuralOp,
  type EditJournal,
} from '../src/renderer/edit-journal'
import type { ExternalLinkUsageCell } from '../src/shared/desktop-api'

/// A formula cell as the grid holds it: the cached value the literal takes,
/// plus the shared-formula/style bits the rollback has to put back.
type FakeCell = Record<string, unknown>

function fakeRuntime(): {
  runtime: never
  edits: EditJournal
  /** the person changes a cell */
  change: (cell: FakeCell) => void
  matrix: Record<number, Record<number, FakeCell>>
  executed: { command: string; params: Record<string, unknown> }[]
} {
  const matrix: Record<number, Record<number, FakeCell>> = {
    0: {
      0: { f: '[1]Sheet1!A1', v: 20, t: 2 },
      1: { f: '[1]Sheet1!B1', v: 'gone!', t: 1 },
    },
  }
  const executed: { command: string; params: Record<string, unknown> }[] = []
  const edits = createEditJournal()
  const sheet = {
    getSheetName: () => 'Sheet1',
    getSheetId: () => 'sheet-1',
    getSheet: () => ({ getCellMatrix: () => ({ getMatrix: () => matrix }) }),
  }
  const workbook = { getId: () => 'unit-1', getSheets: () => [sheet] }
  const runtime = {
    univerAPI: { getActiveWorkbook: () => workbook },
    univer: {
      __getInjector: () => ({
        get: (token: unknown) =>
          token === ICommandService
            ? {
                executeCommand: (command: string, params: Record<string, unknown>) => {
                  executed.push({ command, params })
                  const value = params.value as Record<number, Record<number, FakeCell>>
                  // as the grid's change feed does it
                  recordSetRangeValues(edits, 'sheet-1', value as never)
                  for (const [row, cells] of Object.entries(value)) {
                    for (const [column, cell] of Object.entries(cells)) {
                      const { f: _f, ...kept } = {
                        ...matrix[Number(row)]![Number(column)],
                        ...cell,
                      }
                      matrix[Number(row)]![Number(column)] = cell.f ? { ...cell } : kept
                    }
                  }
                  return Promise.resolve(true)
                },
              }
            : undefined,
      }),
    },
  }
  const change = (cell: FakeCell): void => {
    matrix[0]![0] = { ...matrix[0]![0], ...cell }
    recordSetRangeValues(edits, 'sheet-1', { 0: { 0: cell } } as never)
  }
  return { runtime: runtime as never, edits, change, matrix, executed }
}

const CELLS: ExternalLinkUsageCell[] = [
  { sheet: 'Sheet1', row: 0, column: 0, value: { kind: 'number', value: 20 } },
  { sheet: 'Sheet1', row: 0, column: 1, value: { kind: 'text', value: 'gone!' } },
]

describe('journalExternalLinkLiterals', () => {
  it('writes the literals and reports how many cells it journaled', async () => {
    const { runtime, edits, executed } = fakeRuntime()
    const journal = await journalExternalLinkLiterals(runtime, CELLS, edits)
    expect(journal.journaled).toBe(2)
    expect(executed).toHaveLength(1)
    expect(executed[0]!.command).toBe('sheet.command.set-range-values')
    const value = executed[0]!.params.value as Record<number, Record<number, FakeCell>>
    expect(value[0]![0]).toEqual({ v: 20, t: 2, f: null, si: null, p: null })
    expect(value[0]![1]).toEqual({ v: 'gone!', t: 1, f: null, si: null, p: null })
  })

  it('keeps the previous formulas for the failure rollback', async () => {
    const { runtime, edits, executed } = fakeRuntime()
    const journal = await journalExternalLinkLiterals(runtime, CELLS, edits)
    await journal.restore()
    expect(executed).toHaveLength(2)
    const previous = executed[1]!.params.value as Record<number, Record<number, FakeCell>>
    expect(previous[0]![0]).toEqual({ f: '[1]Sheet1!A1', v: 20, t: 2 })
    expect(previous[0]![1]).toEqual({ f: '[1]Sheet1!B1', v: 'gone!', t: 1 })
  })

  it.each<[string, unknown, FakeCell]>([
    ['another text', 20, { v: 'typed since', t: 1 }],
    ['TRUE where 1 was', 1, { v: 1, t: 3 }],
    ['the number as text', 1, { v: '1', t: 1 }],
    ['the same number again', 1, { v: 1, t: 2 }],
    ['another colour', 1, { s: { bg: { rgb: '#FFE699' } } }],
  ])('leaves a cell alone that was given %s since', async (_name, cached, cell) => {
    const { runtime, edits, change, executed } = fakeRuntime()
    const cells = [{ ...CELLS[0]!, value: { kind: 'number', value: cached } }, CELLS[1]!]
    const journal = await journalExternalLinkLiterals(
      runtime,
      cells as ExternalLinkUsageCell[],
      edits,
    )
    change(cell)
    await journal.restore()
    expect(executed[1]!.params.value).toEqual({ 0: { 1: { f: '[1]Sheet1!B1', v: 'gone!', t: 1 } } })
  })

  it('puts nothing into a cell that a row moved there, and keeps those above it', async () => {
    const { runtime, edits, executed } = fakeRuntime()
    const journal = await journalExternalLinkLiterals(runtime, CELLS, edits)
    recordStructuralOp(edits, 'sheet-1', { kind: 'insert-rows', index: 5, count: 1 })
    await journal.restore()
    expect(Object.keys(executed[1]!.params.value as object)).toEqual(['0'])
    const again = await journalExternalLinkLiterals(runtime, CELLS, edits)
    recordStructuralOp(edits, 'sheet-1', { kind: 'insert-rows', index: 0, count: 1 })
    await again.restore()
    expect(executed).toHaveLength(3)
  })

  /** two sheets; `between` runs when the first one is written and the second is waited for */
  const twoSheets = () => {
    const edits = createEditJournal()
    const written: [string, unknown][] = []
    let between = (): void => {}
    const sheets = ['one', 'two'].map((id) => ({
      getSheetName: () => id,
      getSheetId: () => id,
      getSheet: () => ({
        getCellMatrix: () => ({ getMatrix: () => ({ 0: { 0: { f: `[1]${id}!A1`, v: 20 } } }) }),
      }),
    }))
    const executeCommand = async (
      _command: string,
      { subUnitId, value }: { subUnitId: string; value: never },
    ) => {
      if (subUnitId === 'two') {
        await Promise.resolve()
        between()
      }
      recordSetRangeValues(edits, subUnitId, value)
      written.push([subUnitId, value])
    }
    const runtime = {
      univerAPI: { getActiveWorkbook: () => ({ getId: () => 'u', getSheets: () => sheets }) },
      univer: { __getInjector: () => ({ get: () => ({ executeCommand }) }) },
    }
    const cells = ['one', 'two'].map((id) => ({ ...CELLS[0]!, sheet: id }))
    const meanwhile = (change: () => void) => (between = change)
    return {
      edits,
      written,
      meanwhile,
      run: () => journalExternalLinkLiterals(runtime as never, cells, edits),
    }
  }

  it('a cell changed on the first sheet while the second one is written is the person’s', async () => {
    const { edits, written, meanwhile, run } = twoSheets()
    meanwhile(() => void recordSetRangeValues(edits, 'one', { 0: { 0: { v: 7, t: 2 } } } as never))
    const journal = await run()
    meanwhile(() => {})
    await journal.restore()
    expect(written.slice(2).map(([id]) => id)).toEqual(['two'])
  })

  it('a cell changed on the second sheet while the first one is put back is left alone', async () => {
    const { edits, written, run } = twoSheets()
    const journal = await run()
    const entry = edits.cells.get('one')
    const restored = journal.restore()
    // the first sheet is back, the second not yet asked for
    expect(written).toHaveLength(3)
    expect(edits.cells.get('one')).toBe(entry)
    recordSetRangeValues(edits, 'two', { 0: { 0: { v: 7, t: 2 } } } as never)
    await restored
    expect(written).toHaveLength(3)
  })

  it('does not journal cells whose cache is an error or missing', async () => {
    const { runtime, edits, executed } = fakeRuntime()
    const unusable: ExternalLinkUsageCell[] = [
      { sheet: 'Sheet1', row: 0, column: 0, value: { kind: 'error', value: '#REF!' } },
      { sheet: 'Sheet1', row: 0, column: 0, value: { kind: 'missing' } },
    ]
    const journal = await journalExternalLinkLiterals(runtime, unusable, edits)
    expect(journal.journaled).toBe(0)
    expect(executed).toHaveLength(0)
  })
})
