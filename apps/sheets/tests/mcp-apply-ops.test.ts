/** An MCP write goes to the workbook it was asked for, or nowhere. */
import { describe, expect, it, vi } from 'vitest'
import { applyMcpOps } from '../src/renderer/mcp-apply-ops'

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
