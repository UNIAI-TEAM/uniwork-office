import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkRangesEditablePermission, getMoveRangeCommandMutations } from '@univerjs/sheets'
import { moveRange } from '../src/renderer/move-range'
import { applyChangePlan, planFromOps } from '../src/renderer/op-executor'
import { createEditJournal } from '../src/renderer/edit-journal'
import { buildRedactionIndex, NO_REDACTIONS } from '../src/renderer/ai/redact'
import {
  expandToPrimitiveOps,
  workbookOperationSchema,
} from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import type { LazyWorkbookState, UniverRuntime } from '../src/renderer/univer-state'

vi.mock('@univerjs/sheets', async (original) => ({
  ...(await original<typeof import('@univerjs/sheets')>()),
  checkRangesEditablePermission: vi.fn(() => true),
  getMoveRangeCommandMutations: vi.fn(() => ({ unitId: 'file-hash', redos: [], undos: [] })),
}))

const op = {
  op: 'move_range' as const,
  sheetId: 'target',
  sourceSheetId: 'source',
  source: 'A1:B2',
  target: 'C3',
}
const harness = () => {
  const executeCommand = vi.fn(async () => true)
  const sheets = ['source', 'target'].map((id) => ({
    getSheetId: () => id,
    getSheetName: () => id,
    getMaxRows: () => 100000,
    getMaxColumns: () => 20,
    getSheet: () => ({
      getConfig: () => ({ mergeData: [] }),
      getCellRaw: () => null,
      getRowManager: () => ({ getRow: () => null }),
      getColumnManager: () => ({ getColumn: () => null }),
      getRowCount: () => 100000,
      getColumnCount: () => 20,
      getFreeze: () => ({ ySplit: 0 }),
    }),
  }))
  const workbook = {
    getId: () => 'file-hash',
    getSheetBySheetId: (id: string) => sheets.find((s) => s.getSheetId() === id),
  }
  const runtime = {
    univer: {
      __getInjector: () => ({
        get: () => ({ onCommandExecuted: () => ({ dispose: () => {} }) }),
      }),
    },
    univerAPI: { getActiveWorkbook: () => workbook, executeCommand },
  } as unknown as UniverRuntime
  const state = {
    formulaMode: true,
    flags: { preloadComplete: true },
    file: {
      sha256: 'hash',
      readOnly: false,
      styles: [{}],
      sheets: sheets.map((s) => ({
        id: s.getSheetId(),
        name: s.getSheetName(),
        pivotRanges: [],
        tables: [],
      })),
    },
    editJournal: createEditJournal(),
    sheetProtections: new Map(sheets.map((s) => [s.getSheetId(), { protected: false }])),
    sheetProtectedRanges: new Map(),
  } as unknown as LazyWorkbookState
  return { runtime, state, executeCommand, sheets }
}

beforeEach(() => {
  vi.mocked(checkRangesEditablePermission).mockReset().mockReturnValue(true)
  vi.mocked(getMoveRangeCommandMutations).mockClear()
})

describe('move_range geometry and dispatch', () => {
  it('keeps one bounded relocation primitive and refuses overlap and mixed batches', () => {
    expect(workbookOperationSchema.parse(op)).toEqual(op)
    expect(expandToPrimitiveOps([op])).toEqual([op])
    expect(() => expandToPrimitiveOps([{ ...op, sourceSheetId: 'target', target: 'B2' }])).toThrow(
      /overlap/,
    )
    expect(() => expandToPrimitiveOps([{ ...op, target: 'XFD1048576' }])).toThrow(/grid/)
    expect(() => expandToPrimitiveOps([{ ...op, source: 'A1:C100000' }])).toThrow(/200,000/)
    expect(() =>
      expandToPrimitiveOps([op, { op: 'clear_cell', sheetId: 'target', address: 'Z1' }]),
    ).toThrow(/own batch/)
  })

  it('uses the existing move command after checking both sheets', async () => {
    const h = harness()
    await moveRange(h.runtime, h.state, op, NO_REDACTIONS)
    expect(vi.mocked(checkRangesEditablePermission).mock.calls.map((c) => c[2])).toEqual([
      'source',
      'target',
    ])
    expect(h.executeCommand).toHaveBeenCalledExactlyOnceWith(
      'sheet.command.move-range',
      expect.objectContaining({
        fromSubUnitId: 'source',
        toSubUnitId: 'target',
        fromRange: { startRow: 0, endRow: 1, startColumn: 0, endColumn: 1 },
        toRange: { startRow: 2, endRow: 3, startColumn: 2, endColumn: 3 },
      }),
    )
  })

  it.each(['source', 'target'])('refuses %s permission denial before dispatch', async (denied) => {
    const h = harness()
    vi.mocked(checkRangesEditablePermission).mockImplementation((_a, _w, id) => id !== denied)
    await expect(moveRange(h.runtime, h.state, op, NO_REDACTIONS)).rejects.toThrow(
      /cannot be edited/,
    )
    expect(h.executeCommand).not.toHaveBeenCalled()
  })

  it.each(['source', 'target'])('uses the fork locked-cell policy on the %s sheet', async (id) => {
    const h = harness()
    h.state.sheetProtections.set(id, { protected: true } as never)
    await expect(moveRange(h.runtime, h.state, op, NO_REDACTIONS)).rejects.toThrow(
      /protected cells/,
    )
    expect(h.executeCommand).not.toHaveBeenCalled()
  })

  it('refuses incomplete data, read-only workbooks, unknown privacy state and excessive undo', async () => {
    const h = harness()
    h.state.flags.preloadComplete = false
    await expect(moveRange(h.runtime, h.state, op, NO_REDACTIONS)).rejects.toThrow(/fully loaded/)
    h.state.flags.preloadComplete = true
    await expect(moveRange(h.runtime, h.state, op, null)).rejects.toThrow(/privacy/)
    await expect(
      moveRange(h.runtime, h.state, { ...op, source: 'A1:A60000' }, NO_REDACTIONS),
    ).rejects.toThrow(/undo budget/)
    expect(getMoveRangeCommandMutations).not.toHaveBeenCalled()
    Object.assign(h.state.file, { readOnly: true })
    await expect(moveRange(h.runtime, h.state, op, NO_REDACTIONS)).rejects.toThrow(/read-only/)
    expect(h.executeCommand).not.toHaveBeenCalled()
  })

  it('reports a command-level refusal without falling back to copy and clear', async () => {
    const h = harness()
    h.executeCommand.mockResolvedValue(false)
    await expect(moveRange(h.runtime, h.state, op, NO_REDACTIONS)).rejects.toThrow(/command guard/)
    expect(h.executeCommand).toHaveBeenCalledTimes(1)
    expect(h.state.editJournal.cells.size).toBe(0)
  })

  it.each([
    { sheet: 'source', row: 1, column: 1 },
    { sheet: 'target', row: 3, column: 3 },
  ])(
    'preserves marks on both the source and the full expanded destination',
    async ({ sheet, row, column }) => {
      const h = harness()
      const marks = buildRedactionIndex(
        [
          {
            sheetName: sheet,
            marks: [
              {
                startRow: row,
                endRow: row,
                startColumn: column,
                endColumn: column,
                label: 'Private',
              },
            ],
          },
        ] as never,
        h.sheets.map((s) => ({ id: s.getSheetId(), name: s.getSheetName() })),
      )
      await expect(moveRange(h.runtime, h.state, op, marks)).rejects.toThrow(/withheld/)
      expect(h.executeCommand).not.toHaveBeenCalled()
    },
  )
})

// The MCP bridge applies a batch as its first run plus `then`, whose `ops` are the whole batch.
describe('move_range applied through the MCP bridge', () => {
  const apply = (h: ReturnType<typeof harness>, ahead: (typeof op)[]) => {
    // both sheets are read already, so the batch asks the file for nothing
    Object.assign(h.state, {
      sheetPageBreaks: new Map(h.sheets.map((s) => [s.getSheetId(), null])),
    })
    return applyChangePlan(
      planFromOps(
        [op],
        { getSheetBySheetId: (id: string) => h.sheets.find((s) => s.getSheetId() === id) } as never,
        'mcp',
      ),
      {
        runtime: h.runtime,
        workbook: {},
        state: h.state,
        lazyWorkbookRef: { current: h.state },
        setMessage: () => {},
        setPendingEdits: () => {},
      } as never,
      {
        then: { ops: ahead, plans: [] },
        // past every check of the batch, before the first change
        verifyBeforeApply: () => ({ ok: false, reason: 'accepted' }),
      },
    )
  }

  it('takes the one move of the batch once', async () => {
    await expect(apply(harness(), [op])).resolves.toEqual({ ok: false, reason: 'accepted' })
  })

  it('still refuses a move beside another op of the batch', async () => {
    const outcome = await apply(harness(), [op, op])
    expect(outcome.reason).toMatch(/own batch/)
  })
})
