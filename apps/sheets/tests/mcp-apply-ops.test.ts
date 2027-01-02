/** An MCP write goes to the workbook it was asked for, or nowhere. */
import { describe, expect, it, vi } from 'vitest'
import { buildRedactionIndex, type CellMark } from '../src/renderer/ai/redact'
import { redactGuardForWorkbook } from '../src/renderer/ai/redact-guard'
import { applyMcpOps } from '../src/renderer/mcp-apply-ops'
import { opRuns } from '../src/renderer/mcp-sheet-refs'
import { shiftMarksThroughOps } from '../src/renderer/redact-marks-shift'

const OPS = [{ op: 'set_formula', sheetId: 's1', address: 'B1', formula: '=A1' }] as never
const STEPS = [() => OPS]
const READ = { B1: { value: 'from B', formula: '=A1' } } as never

/** Two workbooks with the same sheet ids; `next()` opens the second over the first. */
function window2() {
  let open = { id: 'A' }
  const wrote: string[] = []
  let ready = (): void => {}
  const marks = new Promise<void>((resolve) => (ready = resolve))
  const deps = {
    workbook: () => open as never,
    workbookLeft: () => {
      const then = open
      return () => open !== then
    },
    redactionsReady: () => marks,
    refusal: (_ops: unknown): string | null => null,
    run: vi.fn(async (steps: readonly (() => readonly unknown[])[]) => {
      for (const step of steps) {
        try {
          step()
        } catch (error: unknown) {
          return { ok: false, reason: (error as Error).message }
        }
        wrote.push(open.id)
      }
      return { ok: true }
    }),
    readCells: vi.fn(() => READ),
  }
  return { deps, wrote, ready, next: () => (open = { id: 'B' }) }
}

describe('an MCP write while another workbook is opened', () => {
  it.each([false, true])('is refused when that happens before it (dry run: %s)', async (dry) => {
    const w = window2()
    const answer = applyMcpOps(w.deps, STEPS, dry, OPS)
    w.next()
    w.ready()
    await expect(answer).resolves.toMatchObject({
      ok: false,
      reason: expect.stringContaining('Nothing was changed'),
    })
    expect(w.wrote).toEqual([])
  })

  it('gives no cell of the other one as its answer', async () => {
    const w = window2()
    w.ready()
    w.deps.run.mockImplementation(async (steps) => {
      steps[0]!()
      w.wrote.push('A')
      w.next()
      return { ok: true }
    })
    const answer = await applyMcpOps(w.deps, STEPS, false, OPS)
    expect(w.wrote).toEqual(['A'])
    expect(answer).toMatchObject({ ok: false })
    expect(JSON.stringify(answer)).not.toContain('from B')
    expect(w.deps.readCells).not.toHaveBeenCalled()
  })

  it('goes through otherwise, with the values', async () => {
    const w = window2()
    w.ready()
    await expect(applyMcpOps(w.deps, STEPS, false, OPS)).resolves.toMatchObject({
      ok: true,
      formulaValues: [{ address: 'B1', value: 'from B' }],
    })
    expect(w.wrote).toEqual(['A'])
  })

  it('does nothing when the batch reaches a hidden cell', async () => {
    const w = window2()
    w.ready()
    w.deps.refusal = () => 'withheld'
    const answer = await applyMcpOps(w.deps, STEPS, false, OPS)
    expect(answer).toEqual({ ok: false, reason: 'withheld' })
    expect(w.deps.run).not.toHaveBeenCalled()
  })

  it('asks again about a step once the ones before it have applied', async () => {
    const w = window2()
    w.ready()
    const later = [{ op: 'set_cell', sheetId: 'added', address: 'A1', value: 1 }] as never
    w.deps.refusal = (ops) => (ops === later ? 'withheld' : null)
    const answer = await applyMcpOps(w.deps, [() => OPS, () => later], false, OPS)
    expect(answer).toMatchObject({ ok: false, reason: 'withheld' })
    expect(w.wrote).toEqual(['A'])
  })
})

describe('a batch that deletes above a hidden cell and then writes', () => {
  const SHEETS = [{ id: 's1', name: 'Data' }]
  const row = { op: 'delete_rows', sheetId: 's1', row: 1, count: 1 }
  const column = { op: 'delete_cols', sheetId: 's1', column: 'A', count: 1 }
  const set = (address: string) => ({ op: 'set_cell', sheetId: 's1', address, value: 1 })
  const formula = (text: string) => ({ ...set('D9'), op: 'set_formula', formula: text })

  /** Runs the batch in the steps of MCP; the marks move with each delete, as in the grid. */
  async function apply(hidden: { row: number; column: number }, ops: readonly unknown[]) {
    let marks: CellMark[] = [
      {
        ...{ startRow: hidden.row, endRow: hidden.row },
        ...{ startColumn: hidden.column, endColumn: hidden.column, label: 'phone' },
      },
    ]
    const w = window2()
    w.ready()
    const done: string[] = []
    w.deps.refusal = (next) => {
      const index = buildRedactionIndex([{ sheetName: 'Data', marks }], SHEETS)
      return redactGuardForWorkbook(next as never, index, SHEETS)?.reason ?? null
    }
    w.deps.run.mockImplementation(async (steps) => {
      try {
        for (const step of steps) {
          for (const op of step() as { op: string }[]) {
            done.push(op.op)
            const kind =
              op.op === 'delete_rows' ? 'remove-rows' : op.op === 'delete_cols' && 'remove-cols'
            if (kind) marks = shiftMarksThroughOps(marks, [{ kind, index: 0, count: 1 }])
          }
        }
        return { ok: true }
      } catch (error: unknown) {
        return { ok: false, reason: (error as Error).message }
      }
    })
    const steps = opRuns(ops).map((run) => () => run.ops as never)
    const answer = (await applyMcpOps(w.deps, steps, false, ops as never)) as { ok: boolean }
    return { ok: answer.ok, done }
  }
  const A2 = { row: 1, column: 0 }
  const B1 = { row: 0, column: 1 }

  it.each([
    ['a write, after a row', A2, [row, set('A1')]],
    ['a write, after a column', B1, [column, set('A1')]],
    ['a formula, after a row', A2, [row, formula('=A1*2')]],
    ['a formula, after a column', B1, [column, formula('=Data!A1')]],
  ])('%s, to where the hidden cell went: refused with nothing done', async (_what, at, ops) => {
    expect(await apply(at, ops)).toEqual({ ok: false, done: [] })
  })

  it.each([
    ['row', A2, [row, set('A2')]],
    ['column', B1, [column, set('B1')]],
  ])('a write to where the hidden cell was, after a %s: done', async (_what, at, ops) => {
    expect(await apply(at, ops)).toEqual({ ok: true, done: [ops[0]!.op, 'set_cell'] })
  })
})
