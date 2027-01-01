import { describe, expect, it, vi } from 'vitest'
import type { AgentSkill } from '@genoffice/agent-core'
import type { ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'

import { createSheetsMindPort, type SheetsMindHost } from '../src/renderer/ai/mind-port'
import { planChanges, previewCall } from '../src/renderer/ai/mind-preview'
import type { SheetsSkillDeps } from '../src/renderer/ai/tools'

const t = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key} ${JSON.stringify(params)}` : key) as never

const plan = (over: Partial<ChangePlan> = {}): ChangePlan => ({
  transactionId: 'x',
  baseRevision: 0,
  cellChanges: [],
  sheetRenames: [],
  structuralChanges: [],
  formatChanges: [],
  warnings: [],
  ...over,
})

const cell = (sheetId: string, address: string, before: string | null, formula?: string) => ({
  sheetId,
  address,
  before: { value: before },
  after: { value: null, ...(formula ? { formula } : {}) },
})

describe('what a plan says it would change', () => {
  it('lists cells with before and after, naming the sheet in a workbook of several', () => {
    const one = planChanges(plan({ cellChanges: [cell('s1', 'A1', 'cũ', '=1+1')] }), (id) => id, t)
    expect(one).toEqual([{ where: 'A1', before: 'cũ', after: '=1+1' }])

    const two = planChanges(
      plan({ cellChanges: [cell('s1', 'A1', null), cell('s2', 'B2', 'x')] }),
      (id) => (id === 's1' ? 'Doanh số' : 'Kế hoạch'),
      t,
      true,
    )
    expect(two.map((l) => l.where)).toEqual(['Doanh số!A1', 'Kế hoạch!B2'])
    expect(two[0]).toEqual({ where: 'Doanh số!A1', after: 'aiCellEmpty' })
  })

  it('counts the cells it does not list', () => {
    const many = Array.from({ length: 53 }, (_, i) => cell('s1', `A${i + 1}`, 'x'))
    const lines = planChanges(plan({ cellChanges: many }), (id) => id, t)

    expect(lines).toHaveLength(51)
    expect(lines.at(-1)).toEqual({ where: '…', after: 'aiMoreCells {"count":3}' })
  })
})

describe('the preview of a call', () => {
  const deps = (propose: SheetsSkillDeps['proposeOperations']) =>
    ({
      getActiveSheetInfo: () => ({
        sheetId: 's1',
        sheetName: 'Doanh số',
        sheets: [{ id: 's1', name: 'Doanh số' }],
      }),
      proposeOperations: propose,
      isUniworkBound: () => false,
      getAttachments: () => [],
      imageUrls: { has: () => true },
    }) as unknown as SheetsSkillDeps
  const call = {
    id: 'c1',
    name: 'propose_operations',
    input: {
      summary: 'Ghi tổng',
      operations: [{ op: 'set_cell', sheetId: 's1', address: 'A1', value: 1 }],
    },
  }

  it('plans through the tool’s own checks and shows what would be written', async () => {
    const propose = vi.fn(() => ({
      ok: true as const,
      plan: plan({ cellChanges: [cell('s1', 'A1', 'cũ')] }),
      applied: Promise.resolve({ ok: false, reason: 'preview' }),
    }))

    await expect(previewCall(call, deps(propose), t)).resolves.toEqual([
      { where: 'A1', before: 'cũ', after: 'aiCellEmpty' },
    ])
    expect(propose).toHaveBeenCalledTimes(1)
  })

  it('names the sheet of every cell in a workbook of several', async () => {
    const propose = () => ({
      ok: true as const,
      plan: plan({ cellChanges: [cell('s2', 'A1', 'cũ')] }),
    })
    const several = {
      ...deps(propose),
      getActiveSheetInfo: () => ({
        sheetId: 's1',
        sheetName: 'Doanh số',
        sheets: [
          { id: 's1', name: 'Doanh số' },
          { id: 's2', name: 'Kế hoạch' },
        ],
      }),
    } as unknown as SheetsSkillDeps

    const lines = await previewCall(call, several, t)
    expect(lines[0]!.where).toBe('Kế hoạch!A1')
  })

  it('says why a batch cannot be planned', async () => {
    const propose = () => ({ ok: false as const, error: 'That cell is still streaming in' })

    await expect(previewCall(call, deps(propose), t)).rejects.toThrow('still streaming in')
  })

  it('shows nothing for a tool it cannot plan', async () => {
    await expect(
      previewCall({ id: 'c2', name: 'create_document', input: {} }, deps(vi.fn()), t),
    ).resolves.toEqual([])
  })
})

describe('the sheet as the Mind sees it', () => {
  /** an undo stack the Mind's tool and the person both push on */
  function sheet() {
    const stack: object[] = [{ by: 'opening' }]
    const undone: number[] = []
    const wrote: unknown[] = []
    const made: SheetsMindHost = {
      undoSteps: () => [...stack],
      undo: async (steps) => {
        undone.push(steps)
        stack.length -= steps
      },
      ready: async () => {},
      runStarted: () => {},
      runEnded: () => {},
      preview: async () => [],
      revision: () => 'r',
      wrote: (write) => wrote.push(write),
    }
    let readOnly = false
    const skill: AgentSkill = {
      id: 's',
      systemPrompt: '',
      get tools() {
        return readOnly ? [] : [{ name: 'write', description: '', inputSchema: {} }]
      },
      executeTool: () => {
        stack.push({ by: 'mind' })
        return { output: 'ok', summary: 's', write: { sheet: 'x' } } as never
      },
    }
    const port = createSheetsMindPort(skill, () => made)
    const write = () => port.skill.executeTool({ id: 'a', name: 'write', input: {} })
    const type = () => stack.push({ by: 'person' })
    const lock = () => (readOnly = true)
    return { port, stack, undone, wrote, write, type, lock }
  }

  it('takes back the steps its own writes added, and says when none are left', async () => {
    const s = sheet()
    const point = s.port.captureSnapshot!()
    await s.write()
    await s.write()

    await s.port.undo!(point)
    expect(s.undone).toEqual([2])
    await expect(s.port.undo!(point)).rejects.toThrow()
    expect(s.wrote).toHaveLength(2)
  })

  it('never takes back what the person typed, between two writes or after them', async () => {
    const between = sheet()
    const first = between.port.captureSnapshot!()
    await between.write()
    between.type()
    await between.write()
    await expect(between.port.undo!(first)).rejects.toThrow('by hand')

    const after = sheet()
    const point = after.port.captureSnapshot!()
    await after.write()
    // taken back by hand, and something else typed in its place: the depth is the same again
    after.stack.pop()
    after.type()
    await expect(after.port.undo!(point)).rejects.toThrow('by hand')
    expect([...between.undone, ...after.undone]).toEqual([])
  })

  it('goes back past a later turn of its own', async () => {
    const s = sheet()
    const first = s.port.captureSnapshot!()
    await s.write()
    s.port.captureSnapshot!()
    await s.write()

    await s.port.undo!(first)
    expect(s.undone).toEqual([2])
  })

  it('offers the tools the workbook allows now, not those at mount', () => {
    const s = sheet()
    expect(s.port.skill.tools).toHaveLength(1)
    s.lock()
    expect(s.port.skill.tools).toHaveLength(0)
  })
})
