import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSkill } from '@genoffice/agent-core'
import type { ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'

import { createSheetsMindPort, type SheetsMindHost } from '../src/renderer/ai/mind-port'
import { holdFrameRun, withFrameRun, withoutUndoButton } from '../src/renderer/ai/use-sheets-mind'
import { planChanges, previewCall } from '../src/renderer/ai/mind-preview'
import { translateFor } from '../src/renderer/i18n/locale'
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

  it('names the sheet of a range write and of formatting too', () => {
    const lines = planChanges(
      plan({
        structuralChanges: [{ op: { op: 'move_range', sheetId: 's2' } as never, label: 'A1 → C1' }],
        formatChanges: [{ sheetId: 's2', range: 'A1', format: {}, label: 'bold' }],
      }),
      () => 'Kế hoạch',
      t,
      true,
    )
    expect(lines.map((l) => l.where)).toEqual([
      'aiChangeStructure · Kế hoạch',
      'aiChangeFormat · Kế hoạch',
    ])
  })

  it('names both sheets of a change that reads one and writes another', () => {
    const where = (op: object) =>
      planChanges(
        plan({ structuralChanges: [{ op: op as never, label: 'x' }] }),
        (id) => (id === 's1' ? 'Nguồn' : 'Đích'),
        t,
        true,
      )[0]!.where

    expect(where({ op: 'move_range', sourceSheetId: 's1', sheetId: 's2' })).toBe(
      'aiChangeStructure · Nguồn → Đích',
    )
    expect(where({ op: 'add_pivot', sheetId: 's1', targetSheetId: 's2' })).toBe(
      'aiChangeStructure · Nguồn → Đích',
    )
    expect(where({ op: 'copy_range', sourceSheetId: 's2', sheetId: 's2' })).toBe(
      'aiChangeStructure · Đích',
    )
  })

  it('writes a Vietnamese card with no English name of an action', () => {
    const op = (fields: object) => ({ op: fields as never, label: 'Delete sheet s2' })
    const lines = planChanges(
      plan({
        structuralChanges: [
          op({ op: 'delete_sheet', sheetId: 's2' }),
          op({ op: 'delete_rows', sheetId: 's2', row: 3, count: 2 }),
          op({ op: 'delete_table', sheetId: 's2', tableName: 'Orders' }),
          op({ op: 'sort_range', sheetId: 's2', range: 'A1:B4', byColumn: 'B', order: 'asc' }),
          // a chart, a picture or a drawn shape: the id alone does not say which
          op({ op: 'delete_visual', sheetId: 's2', visualId: 'shape-1' }),
        ],
        formatChanges: [
          {
            sheetId: 's2',
            range: 'A1',
            format: { bold: true, horizontalAlign: 'center', border: { type: 'all' } },
            label: 'A1: bold, align center, border all',
          },
        ],
        warnings: ['Formulas reference deleted targets and will break (#REF!): C1'],
      }),
      () => 'Kế hoạch',
      translateFor('vi'),
    )

    expect(lines.map((line) => line.after)).toEqual([
      'Xóa trang tính Kế hoạch',
      'Xóa các hàng 3–4',
      'Xóa bảng “Orders”',
      'Sắp xếp A1:B4 theo B, tăng dần',
      'Xóa đối tượng shape-1',
      'A1: in đậm, căn ngang giữa, đường viền mọi cạnh',
      'Công thức trỏ tới ô đã xóa và sẽ hiện #REF!: C1',
    ])
    // a language without these sentences reads the English, as elsewhere in the sheet
    expect(translateFor('ja')('cardDeleteSheet', { sheet: 'S' })).toBe('Delete sheet S')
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
  /** an undo stack that the Mind's applies and the person both push on */
  function sheet() {
    const stack: object[] = [{ by: 'opening' }]
    const undone: number[] = []
    const wrote: unknown[] = []
    const redo: object[] = []
    let heard = () => {}
    const made: SheetsMindHost = {
      undoSteps: () => [...stack],
      redoSteps: () => [...redo],
      watchHistory: (listener) => {
        heard = listener
        return () => {}
      },
      /** the workbook’s own Undo, pressed by the person */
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
      executeTool: (call) =>
        ({ output: 'ok', summary: 's', write: { sheet: 'x' }, ...call.input }) as never,
    }
    const port = createSheetsMindPort(skill, () => made)
    /** a call of the Mind's that changed the workbook; `undoEntry` when its undo is proven */
    const call = (result: { mutated?: boolean; undoEntry?: object }) =>
      port.skill.executeTool(
        { id: 'c', name: 'propose_operations', input: result },
        new AbortController().signal,
      )
    const apply = async () => {
      const undoEntry = { by: 'mind' }
      stack.push(undoEntry)
      await call({ mutated: true, undoEntry })
    }
    const type = () => stack.push({ by: 'person' })
    const lock = () => (readOnly = true)
    const pressUndo = () => {
      redo.push(stack.pop()!)
      heard()
    }
    /** an edit of the person's after an undo: redo lets go of what it held */
    const editAfterUndo = () => {
      redo.length = 0
      type()
    }
    return { port, stack, undone, wrote, call, apply, type, lock, pressUndo, editAfterUndo }
  }

  it('takes back the applies of a turn, and of the turns after it', async () => {
    const s = sheet()
    const first = s.port.captureSnapshot!()
    await s.apply()
    const second = s.port.captureSnapshot!()
    await s.apply()
    await s.apply()

    await s.port.undo!(first)
    expect(s.undone).toEqual([3])
    await expect(s.port.undo!(second)).rejects.toThrow()
    await expect(s.port.undo!(first)).rejects.toThrow()
  })

  it('never takes back what the person typed, between two applies or after them', async () => {
    const between = sheet()
    const first = between.port.captureSnapshot!()
    await between.apply()
    between.type()
    await between.apply()
    await expect(between.port.undo!(first)).rejects.toThrow()

    const after = sheet()
    const point = after.port.captureSnapshot!()
    await after.apply()
    // taken back by hand, and something else typed in its place: the depth is the same again
    after.stack.pop()
    after.type()
    await expect(after.port.undo!(point)).rejects.toThrow()
    expect([...between.undone, ...after.undone]).toEqual([])
  })

  it('names no key once the person typed between two writes of a turn', async () => {
    const s = sheet()
    const point = s.port.captureSnapshot!()
    await s.apply()
    s.type()
    await s.apply()
    expect(s.port.undoKeys!(point)).toBeUndefined()
  })

  it('takes back nothing when the stack no longer keeps all of a turn', async () => {
    const s = sheet()
    const point = s.port.captureSnapshot!()
    await s.apply()
    await s.apply()
    // the stack is bounded: its oldest steps fall off
    s.stack.splice(0, 2)

    await expect(s.port.undo!(point)).rejects.toThrow()
    expect(s.undone).toEqual([])
  })

  it('cannot take back a turn with an apply that kept no undo entry', async () => {
    const s = sheet()
    const point = s.port.captureSnapshot!()
    await s.apply()
    expect(s.port.undoable!(point)).toBe(true)
    await s.call({})
    expect(s.port.undoable!(point)).toBe(true)
    await s.call({ mutated: true })

    // nor is the workbook's key named for it
    expect(s.port.undoKeys!(point)).toBeUndefined()
    expect(s.port.undoable!(point)).toBe(false)
    await expect(s.port.undo!(point)).rejects.toThrow()
    expect(s.undone).toEqual([])
  })

  it('takes a tool that only reads for no change, also while it is at work', async () => {
    const s = sheet()
    const point = s.port.captureSnapshot!()
    const reading = s.port.skill.executeTool({ id: 'r', name: 'web_search', input: {} })
    expect(s.port.undoable!(point)).toBeUndefined()
    await reading
    expect(s.port.undoable!(point)).toBeUndefined()

    const writing = s.call({})
    expect(s.port.undoable!(point)).toBe(false)
    await writing
    expect(s.port.undoable!(point)).toBeUndefined()
  })

  it('leaves the card without an undo, for the workbook’s own to take a change back', async () => {
    const s = sheet()
    const port = withoutUndoButton(s.port)
    const point = port.captureSnapshot!()
    await s.apply()
    // both are needed for the card to say so: an `undo` to take back with, and `false`
    expect(port.undo).toBeDefined()
    expect(port.undoable!(point)).toBe(false)
  })

  it('stops naming an undo for what the workbook’s own undo has taken back', async () => {
    const s = sheet()
    const port = withoutUndoButton(s.port)
    const point = port.captureSnapshot!()
    await s.apply()
    await s.apply()
    expect(port.undoKeys!(point)).toMatchObject({ presses: 2 })

    s.pressUndo()
    expect(port.undoable!(point)).toBe(false)
    expect(port.undoKeys!(point)).toMatchObject({ presses: 1 })

    // all of it is back: nothing of the turn is left that could not be undone
    s.pressUndo()
    expect(port.undoable!(point)).toBeUndefined()
  })

  it('stays silent about a turn taken back once redo has let go of it', async () => {
    const s = sheet()
    const port = withoutUndoButton(s.port)
    const point = port.captureSnapshot!()
    await s.apply()
    await s.apply()
    // nothing is drawn between the two presses and the edit
    s.pressUndo()
    s.pressUndo()
    s.editAfterUndo()

    expect(port.undoable!(point)).toBeUndefined()
  })

  it('does not keep the cells of a step the stack let go of', async () => {
    const s = sheet()
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc') as () => void
    const left = await (async () => {
      await s.apply()
      return new WeakRef(s.stack.pop()!)
    })()

    await vi.waitFor(() => {
      gc()
      expect(left.deref() === undefined).toBe(true)
    })
  })

  it('passes on where a tool wrote, and offers the tools the workbook allows now', async () => {
    const s = sheet()
    await s.port.skill.executeTool({ id: 'a', name: 'write', input: {} })
    expect(s.wrote).toEqual([{ sheet: 'x' }])
    expect(s.port.skill.tools).toHaveLength(1)
    s.lock()
    expect(s.port.skill.tools).toHaveLength(0)
  })
})

describe('a Mind turn as an AI run of the frame', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('stays one until the tool a stop did not wait for is through', async () => {
    const mindRun = vi.fn()
    vi.stubGlobal('window', { desktopApi: { mindRun } })
    let finish = (): void => {}
    const held = new Promise<void>((resolve) => (finish = resolve))
    const port = withFrameRun(
      {
        skill: {
          id: 's',
          systemPrompt: '',
          tools: [],
          executeTool: () => held.then(() => ({ output: '', summary: '' })),
        },
        preview: () => [],
        revision: () => '',
      },
      () => {},
    )
    port.runStarted!({ question: 'q' })
    const call = port.skill.executeTool(
      { id: 'c', name: 'propose_operations', input: {} },
      new AbortController().signal,
    )
    port.runEnded!({ mutated: false })
    await Promise.resolve()
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true])

    // a turn followed meanwhile holds the same run: neither ends it for the other
    const followed = holdFrameRun(() => {})
    finish()
    await call
    await new Promise((resolve) => setTimeout(resolve))
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true, true])

    followed()
    expect(mindRun.mock.calls.map(([running]) => running)).toEqual([true, true, false])
  })
})
