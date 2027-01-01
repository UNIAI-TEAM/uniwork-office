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
  it('lists cells with before and after, naming the sheet once there are two', () => {
    const one = planChanges(plan({ cellChanges: [cell('s1', 'A1', 'cũ', '=1+1')] }), (id) => id, t)
    expect(one).toEqual([{ where: 'A1', before: 'cũ', after: '=1+1' }])

    const two = planChanges(
      plan({ cellChanges: [cell('s1', 'A1', null), cell('s2', 'B2', 'x')] }),
      (id) => (id === 's1' ? 'Doanh số' : 'Kế hoạch'),
      t,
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
  const skill: AgentSkill = {
    id: 's',
    systemPrompt: '',
    tools: [],
    executeTool: () => ({ output: 'ok', summary: 's', write: { sheet: 'x' } }) as never,
  }

  function host(depth: { now: number }) {
    const undone: number[] = []
    const wrote: unknown[] = []
    const made: SheetsMindHost = {
      undoDepth: () => depth.now,
      undo: async (steps) => void undone.push(steps),
      ready: async () => {},
      runStarted: () => {},
      runEnded: () => {},
      preview: async () => [],
      revision: () => 'r',
      wrote: (write) => wrote.push(write),
    }
    return { made, undone, wrote }
  }

  it('takes back as many undo steps as the turn added, and says when none are left', async () => {
    const depth = { now: 3 }
    const { made, undone } = host(depth)
    const port = createSheetsMindPort(skill, () => made)
    const point = port.captureSnapshot!()
    depth.now = 7

    await port.undo!(point)
    expect(undone).toEqual([4])
    depth.now = 3
    await expect(port.undo!(point)).rejects.toThrow()
    expect(undone).toEqual([4])
  })

  it('passes on where a tool wrote', async () => {
    const { made, wrote } = host({ now: 0 })
    const port = createSheetsMindPort(skill, () => made)

    await port.skill.executeTool({ id: 'a', name: 'n', input: {} })

    expect(wrote).toEqual([{ sheet: 'x' }])
  })
})
