/** @vitest-environment jsdom */
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { asAskUniProposal, type AskUniProposal } from '@genoffice/ai-provider/askuni'
import type { AskUniProposalApi } from '../src/ask-uni'
import type { AskUniCitationKind } from '@genoffice/ai-provider/askuni'
import { KindIcon } from '../src/ask-uni/AskUniCitation'
import { AskUniProposalCard } from '../src/ask-uni/proposals/AskUniProposalCard'
import { useProposalPatches } from '../src/ask-uni/proposals/use-proposal-patches'

// Mind's proposal card (UNI-3062): what it draws of the server's rows, and what a press sends.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const T1 = '2027-01-01T03:00:00.000001Z'
const T2 = '2027-01-01T03:00:09Z'

function row(id: string, over: Record<string, unknown> = {}): AskUniProposal {
  return asAskUniProposal({
    id,
    messageId: 'm1',
    position: Number(id.slice(1)),
    tool: 'create_task',
    level: 'l1',
    mode: 'ask',
    status: 'pending',
    updatedAt: T1,
    preview: {
      target: { kind: 'task', id: '', title: `Việc ${id}` },
      fields: [{ field: 'title', type: 'text', from: null, to: `Tên ${id}`, options: [] }],
    },
    ...over,
  })!
}

const applied = (id: string, over: Record<string, unknown> = {}) =>
  row(id, { status: 'applied', canUndo: true, updatedAt: T2, ...over })

type FakeApi = { [K in keyof AskUniProposalApi]: Mock } & AskUniProposalApi

function fakeApi(): FakeApi {
  const done = async () => ({ ok: true as const, rows: [] })
  return {
    apply: vi.fn(done),
    reject: vi.fn(done),
    undo: vi.fn(done),
    undoMany: vi.fn(done),
    edit: vi.fn(done),
    applyMany: vi.fn(done),
    lookup: vi.fn(async () => []),
    openWeb: vi.fn(async () => true),
  } as never
}

function Card(props: { rows: AskUniProposal[]; api?: AskUniProposalApi; readOnly?: boolean }) {
  const patches = useProposalPatches()
  return h(AskUniProposalCard, {
    conversationId: 'c1',
    messageId: 'm1',
    proposals: props.rows,
    patches,
    api: props.api,
    readOnly: props.readOnly ?? false,
    lang: 'vi',
    onOpen: () => {},
  })
}

let host: HTMLDivElement
let root: Root
let api: FakeApi

const mount = async (rows: AskUniProposal[], props: { readOnly?: boolean; api?: null } = {}) => {
  await act(async () => {
    root.render(
      h(Card, {
        rows,
        ...(props.api === null ? {} : { api }),
        readOnly: props.readOnly,
      }),
    )
  })
}
const buttons = () => [...host.querySelectorAll('button')]
const button = (name: string) =>
  buttons().find((b) => b.textContent === name || b.getAttribute('aria-label') === name)
const press = async (name: string) => {
  const found = button(name)
  expect(found, `button ${name}`).toBeDefined()
  await act(async () => found!.click())
}
const rowsShown = () => [...host.querySelectorAll('.askuni-p-row')]

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  api = fakeApi()
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('a single row (ask)', () => {
  it('shows the web’s words and sends exactly the version it showed', async () => {
    api.apply.mockResolvedValue({ ok: true, rows: [applied('r1')] })
    await mount([row('r1')])
    expect(host.textContent).toContain('Mind đề xuất · cần bạn xác nhận')
    expect(host.textContent).toContain('Tên r1')
    expect(buttons().map((b) => b.textContent)).toEqual(['Áp dụng', 'Sửa', 'Bỏ qua'])
    await press('Áp dụng')
    expect(api.apply).toHaveBeenCalledExactlyOnceWith({
      conversationId: 'c1',
      messageId: 'm1',
      proposalId: 'r1',
      seenUpdatedAt: T1,
    })
    expect(host.textContent).toContain('Đã áp dụng')
    expect(button('Hoàn tác')).toBeDefined()
    expect(button('Áp dụng')).toBeUndefined()
  })

  it('takes no second press while the first one runs', async () => {
    const answer = Promise.withResolvers<{ ok: true; rows: AskUniProposal[] }>()
    api.apply.mockReturnValue(answer.promise)
    await mount([row('r1')])
    await press('Áp dụng')
    await press('Áp dụng')
    await press('Bỏ qua')
    expect(api.apply).toHaveBeenCalledTimes(1)
    expect(api.reject).not.toHaveBeenCalled()
    await act(async () => answer.resolve({ ok: true, rows: [applied('r1')] }))
  })

  it('says a lost answer is unknown, shows nothing as done and sends nothing again', async () => {
    api.apply.mockResolvedValue({ ok: false, error: 'unknown_outcome', rows: [] })
    await mount([row('r1')])
    await press('Áp dụng')
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'Chưa rõ kết quả. Mở đối tượng để kiểm tra.',
    )
    expect(host.textContent).not.toContain('Đã áp dụng')
    expect(api.apply).toHaveBeenCalledTimes(1)
  })

  it('words a refusal as the web does and repaints the row the server answered', async () => {
    api.apply.mockResolvedValue({
      ok: false,
      error: 'revision_conflict',
      rows: [row('r1', { status: 'failed', errorCode: 'revision_conflict', updatedAt: T2 })],
    })
    await mount([row('r1')])
    await press('Áp dụng')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Đối tượng đã đổi sau khi Mind đề xuất',
    )
    // a failed row is decided: the server takes no second apply
    expect(button('Áp dụng')).toBeUndefined()
  })

  it.each([
    ['expired', 'Đã hết hạn'],
    ['rejected', 'Đã bỏ qua'],
    ['undone', 'Đã hoàn tác'],
  ])('folds a %s row into one line with no action', async (status, words) => {
    await mount([row('r1', { status })])
    expect(host.textContent).toContain(words)
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Xem chi tiết'])
  })

  it('keeps the rows as history when actions are off', async () => {
    await mount([row('r1'), row('r2')], { readOnly: true })
    expect(rowsShown()).toHaveLength(2)
    expect(buttons()).toEqual([])
  })

  it('sends only what was changed in Sửa', async () => {
    await mount([row('r1')])
    await press('Sửa')
    const input = host.querySelector('input') as HTMLInputElement
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      set.call(input, 'Tên mới')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await press('Lưu')
    expect(api.edit).toHaveBeenCalledExactlyOnceWith({
      conversationId: 'c1',
      messageId: 'm1',
      proposalId: 'r1',
      changes: { title: 'Tên mới' },
    })
  })
})

describe("the kind before a row's name", () => {
  const chipIcon = async (kind: string, tool = 'create_task') => {
    await mount([
      row('r1', { tool, preview: { target: { kind, id: '', title: 'Việc r1' }, fields: [] } }),
    ])
    const chip = host.querySelector('.askuni-p-chip')
    expect(chip?.textContent).toBe('Việc r1')
    return chip!.querySelector('svg')?.innerHTML ?? null
  }
  const iconOf = async (kind: AskUniCitationKind) => {
    const probe = document.createElement('div')
    const probeRoot = createRoot(probe)
    await act(async () => probeRoot.render(h(KindIcon, { kind })))
    const drawn = probe.querySelector('svg')!.innerHTML
    act(() => probeRoot.unmount())
    return drawn
  }

  it.each([
    ['task', 'task'],
    ['meeting', 'meeting'],
    ['document', 'document'],
    ['drive_file', 'document'],
    ['chat', 'chat'],
    ['room', 'chat'],
    ['member', 'member'],
  ] as const)('of a %s target is the %s icon', async (kind, icon) => {
    expect(await chipIcon(kind)).toBe(await iconOf(icon))
  })

  it("is the target's, whatever the action is called", async () => {
    expect(await chipIcon('room', 'add_task_follower')).toBe(await iconOf('chat'))
  })

  it.each(['project', 'task_view', 'task_status', 'meeting_feedback', ''])(
    'is left out for a "%s" target, which this app has no icon for',
    async (kind) => {
      expect(await chipIcon(kind, 'create_task')).toBeNull()
    },
  )
})

describe('a row this app cannot show', () => {
  it.each([
    ['a tool this version does not know', { tool: 'brand_new_tool' }],
    ['a tree batch', { tool: 'change_units' }],
    ['a new Office file', { tool: 'create_office_document' }],
    ['a device setting', { preview: { device: true } }],
    ['a row too large to show', { clipped: true }],
  ])('%s is named, sends the person to the web and runs nothing', async (_what, over) => {
    await mount([row('r1', over)])
    expect(button('Áp dụng')).toBeUndefined()
    expect(button('Sửa')).toBeUndefined()
    expect(button('Bỏ qua')).toBeUndefined()
    expect(host.textContent).toContain('Mở UniWork trên web, rồi mở hội thoại này trong lịch sử.')
    await press('Mở UniWork trên web')
    expect(api.openWeb).toHaveBeenCalledTimes(1)
  })

  it('keeps the undo of one Auto already applied', async () => {
    await mount([applied('r1', { tool: 'brand_new_tool', mode: 'auto' })])
    await press('Hoàn tác')
    expect(api.undo).toHaveBeenCalledExactlyOnceWith({
      conversationId: 'c1',
      messageId: 'm1',
      proposalId: 'r1',
    })
  })

  it('a host that decides nothing says where to instead', async () => {
    await mount([row('r1')], { api: null })
    expect(buttons()).toEqual([])
    expect(host.textContent).toContain('Mở UniWork trên web')
  })
})

describe('what Auto applied', () => {
  it('is shown as done with its undo', async () => {
    await mount([applied('r1', { mode: 'auto' })])
    expect(host.textContent).toContain('Mind đã làm')
    expect(button('Hoàn tác')).toBeDefined()
  })
})

describe('apply all', () => {
  it('never takes a level-3 row or one the app cannot show, then folds with one undo', async () => {
    vi.useFakeTimers()
    const rows = [row('r1'), row('r2'), row('r3', { level: 'l3' }), row('r4', { tool: 'x_new' })]
    api.applyMany.mockResolvedValue({
      ok: true,
      rows: [applied('r1'), applied('r2'), rows[2]!, rows[3]!],
    })
    await mount(rows)
    await press('Áp dụng tất cả')
    expect(api.applyMany).toHaveBeenCalledExactlyOnceWith({
      conversationId: 'c1',
      messageId: 'm1',
      ids: ['r1', 'r2'],
      shown: rows.map((r) => ({ id: r.id, updatedAt: T1 })),
    })
    expect(host.textContent).toContain('Đã áp dụng 2 thay đổi')
    await press('Hoàn tác 2 thay đổi')
    expect(api.undoMany).toHaveBeenCalledExactlyOnceWith({
      conversationId: 'c1',
      messageId: 'm1',
      ids: ['r1', 'r2'],
    })
    expect(api.undo).not.toHaveBeenCalled()
  })

  it('takes the batch undo away after its time', async () => {
    vi.useFakeTimers()
    api.applyMany.mockResolvedValue({ ok: true, rows: [applied('r1'), applied('r2')] })
    await mount([row('r1'), row('r2')])
    await press('Áp dụng tất cả')
    await act(async () => vi.advanceTimersByTime(5000))
    expect(button('Hoàn tác 2 thay đổi')).toBeUndefined()
  })
})

describe('a plan', () => {
  const plan = (id: string, over: Record<string, unknown> = {}) =>
    row(id, { mode: 'plan', ...over })

  it('is approved at once for the ticked steps, a level-3 one apart', async () => {
    const rows = [plan('r1'), plan('r2'), plan('r3', { level: 'l3' })]
    await mount(rows)
    expect(host.textContent).toContain('Kế hoạch của Mind · chọn bước cần làm')
    // the level-3 step keeps its own button and has no checkbox
    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(2)
    expect(buttons().filter((b) => b.textContent === 'Áp dụng')).toHaveLength(1)
    await act(async () =>
      (host.querySelector('input[type="checkbox"]') as HTMLInputElement).click(),
    )
    await press('Duyệt kế hoạch (1 bước)')
    expect(api.applyMany).toHaveBeenCalledExactlyOnceWith({
      conversationId: 'c1',
      messageId: 'm1',
      ids: ['r2'],
      shown: rows.map((r) => ({ id: r.id, updatedAt: T1 })),
    })
  })

  it('says the plan changed when the server rows moved since they were shown', async () => {
    api.applyMany.mockResolvedValue({ ok: false, error: 'proposal_changed', rows: [] })
    await mount([plan('r1'), plan('r2')])
    await press('Duyệt kế hoạch (2 bước)')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('vừa đổi')
  })

  it('with a step the app cannot show is approved on the web, never here', async () => {
    await mount([plan('r1'), plan('r2', { tool: 'create_office_document' })])
    expect(buttons().some((b) => b.textContent?.startsWith('Duyệt kế hoạch'))).toBe(false)
    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(0)
    expect(button('Áp dụng')).toBeUndefined()
    expect(host.textContent).toContain('hãy duyệt trên web')
  })
})

describe('what a press must not run unseen', () => {
  const update = (to: string, over: Record<string, unknown> = {}) =>
    row('r1', {
      tool: 'update_document',
      preview: {
        target: { kind: 'document', id: 'd1', title: 'Kế hoạch' },
        fields: [{ field: 'title', type: 'text', from: 'Cũ', to, options: [] }],
        ...over,
      },
    })

  it('shows a long value to its end', async () => {
    await mount([update(`${'a'.repeat(900)} ĐUÔI-CUỐI`)])
    expect(host.textContent).toContain('ĐUÔI-CUỐI')
  })

  it('offers nothing for a text the server cut to fit the card', async () => {
    await mount([update('Mới', { body: 'một phần', bodyTruncated: true })])
    expect(button('Áp dụng')).toBeUndefined()
    expect(button('Mở UniWork trên web')).toBeDefined()
  })

  it('keeps a bulk row with no target out of apply all and out of a plan', async () => {
    const bulk = (over: Record<string, unknown> = {}) =>
      row('r2', { tool: 'bulk_update_tasks', preview: {}, ...over })
    await mount([row('r1'), bulk(), row('r3')])
    await press('Áp dụng tất cả')
    expect(api.applyMany.mock.calls[0]![0]).toMatchObject({ ids: ['r1', 'r3'] })
    await mount([row('r1', { mode: 'plan' }), bulk({ mode: 'plan' })])
    expect(buttons().some((b) => b.textContent?.startsWith('Duyệt kế hoạch'))).toBe(false)
  })

  it('holds the batch buttons while a row is being edited', async () => {
    await mount([
      row('r1', { mode: 'plan' }),
      row('r2', { mode: 'plan' }),
      row('r3', { mode: 'plan', level: 'l3' }),
    ])
    const approve = () => buttons().find((b) => b.textContent?.startsWith('Duyệt kế hoạch'))!
    await press('Sửa')
    expect(approve().disabled).toBe(true)
    await press('Hủy')
    expect(approve().disabled).toBe(false)
  })

  it('shows a row added elsewhere after the press that met it, and sends it the next time', async () => {
    const added = [row('r1', { mode: 'plan' }), row('r2', { mode: 'plan' })]
    api.applyMany.mockResolvedValueOnce({ ok: false, error: 'proposal_changed', rows: added })
    await mount([added[0]!])
    await press('Duyệt kế hoạch (1 bước)')
    expect(rowsShown()).toHaveLength(2)
    await press('Duyệt kế hoạch (2 bước)')
    expect(api.applyMany.mock.calls[1]![0]).toMatchObject({
      ids: ['r1', 'r2'],
      shown: [{ id: 'r1' }, { id: 'r2' }],
    })
  })

  it('says nothing of a lost answer once the row read again is decided', async () => {
    api.apply.mockResolvedValue({ ok: false, error: 'unknown_outcome', rows: [applied('r1')] })
    await mount([row('r1')])
    await press('Áp dụng')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toContain('Đã áp dụng')
  })

  it('picks a person with Enter without saving the form', async () => {
    api.lookup.mockResolvedValue([
      { id: 'u1', title: 'An' },
      { id: 'u2', title: 'Bình' },
    ])
    await mount([
      row('r1', {
        preview: {
          fields: [{ field: 'assignee_id_x', type: 'person', from: null, to: 'Cũ', options: [] }],
        },
      }),
    ])
    await press('Sửa')
    const input = host.querySelector('input[role="combobox"]') as HTMLInputElement
    const key = (name: string) =>
      act(async () => {
        input.dispatchEvent(
          new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
        )
      })
    await act(async () => input.focus())
    await key('ArrowDown')
    await key('Enter')
    expect(api.edit).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Đã chọn: Bình')
  })

  it('words a meeting state the server writes in capitals', async () => {
    await mount([
      row('r1', {
        tool: 'update_meeting',
        preview: {
          fields: [{ field: 'status', type: 'enum', from: 'SCHEDULED', to: 'ENDED', options: [] }],
        },
      }),
    ])
    expect(host.textContent).not.toContain('ENDED')
  })
})

describe('a batch whose answer was lost', () => {
  const lost = (rows: AskUniProposal[], ids: string[] = []) => ({
    ok: false as const,
    error: 'unknown_outcome',
    rows,
    refused: ids.map((id) => ({ id, code: 'unknown_outcome' })),
  })
  it('says nothing once every row read again shows what was pressed', async () => {
    api.applyMany.mockResolvedValue(lost([applied('r1'), applied('r2')]))
    api.undoMany.mockResolvedValue(
      lost(
        ['r1', 'r2'].map((id) => row(id, { status: 'undone', updatedAt: '2027-01-01T03:00:20Z' })),
        ['r1', 'r2'],
      ),
    )
    await mount([row('r1'), row('r2')])
    await press('Áp dụng tất cả')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await press('Hoàn tác 2 thay đổi')
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('drops an older press’s unknown once a later batch confirms the row', async () => {
    api.apply.mockResolvedValue(lost([row('r1')]))
    api.applyMany.mockResolvedValue({ ok: true, rows: [applied('r1'), applied('r2')] })
    await mount([row('r1'), row('r2')])
    await press('Áp dụng')
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    await press('Áp dụng tất cả')
    await act(async () => (host.querySelector('.askuni-p-fold') as HTMLButtonElement).click())
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('still says it when a row read again is not there yet', async () => {
    api.applyMany.mockResolvedValue(lost([applied('r1'), row('r2', { status: 'applying' })]))
    await mount([row('r1'), row('r2')])
    await press('Áp dụng tất cả')
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
  })
})

describe('a refused batch', () => {
  it('drops an unknown once the history reads the row decided, and it stays dropped', async () => {
    api.apply.mockResolvedValue({ ok: false, error: 'unknown_outcome', rows: [] })
    await mount([row('r1'), row('r2', { level: 'l3' })])
    await act(async () =>
      (
        [...rowsShown()[0]!.querySelectorAll('button')].find(
          (b) => b.textContent === 'Áp dụng',
        ) as HTMLButtonElement
      ).click(),
    )
    expect(rowsShown()[0]!.querySelector('[role="alert"]')).not.toBeNull()
    await mount([applied('r1'), row('r2', { level: 'l3' })])
    expect(rowsShown()[0]!.querySelector('[role="alert"]')).toBeNull()
  })

  it('says why a row failed in place of the unknown an earlier press left', async () => {
    api.apply.mockResolvedValue({ ok: false, error: 'unknown_outcome', rows: [] })
    api.applyMany.mockResolvedValue({
      ok: false,
      error: 'revision_conflict',
      rows: [
        row('r1', { status: 'failed', errorCode: 'revision_conflict', updatedAt: T2 }),
        row('r2'),
      ],
    })
    await mount([row('r1'), row('r2')])
    await press('Áp dụng')
    await press('Áp dụng tất cả')
    expect(rowsShown()[0]!.querySelector('[role="alert"]')?.textContent).toContain(
      'Đối tượng đã đổi sau khi Mind đề xuất',
    )
  })

  it('keeps the unknown of an undo whose row still reads as it did', async () => {
    api.undo.mockResolvedValue({ ok: false, error: 'unknown_outcome', rows: [applied('r1')] })
    api.applyMany.mockResolvedValue({
      ok: false,
      error: 'proposal_changed',
      rows: [applied('r1'), row('r2'), row('r3')],
    })
    await mount([applied('r1'), row('r2'), row('r3')])
    await press('Hoàn tác')
    await press('Áp dụng tất cả')
    expect(rowsShown()[0]!.querySelector('[role="alert"]')).not.toBeNull()
  })

  it('drops an older unknown of a row it answered as applied, and keeps one still waiting', async () => {
    api.apply.mockResolvedValue({ ok: false, error: 'unknown_outcome', rows: [] })
    api.applyMany.mockResolvedValue({
      ok: false,
      error: 'revision_conflict',
      rows: [applied('r1'), row('r2', { status: 'failed', updatedAt: T2 }), row('r3')],
    })
    await mount([row('r1'), row('r2'), row('r3', { level: 'l3' })])
    const applyRow = (i: number) =>
      act(async () =>
        (
          [...rowsShown()[i]!.querySelectorAll('button')].find(
            (b) => b.textContent === 'Áp dụng',
          ) as HTMLButtonElement
        ).click(),
      )
    await applyRow(0)
    await applyRow(2)
    await press('Áp dụng tất cả')
    expect(rowsShown()[0]!.querySelector('[role="alert"]')).toBeNull()
    expect(rowsShown()[2]!.querySelector('[role="alert"]')).not.toBeNull()
  })
})

describe('what the card cannot show whole', () => {
  it('offers no Apply for a target whose name was cut to fit', async () => {
    await mount([
      row('r1', { preview: { target: { kind: 'task', id: '', title: 'x'.repeat(501) } } }),
    ])
    expect(button('Áp dụng')).toBeUndefined()
  })

  it('keeps the way to the web on a settled row it cannot draw', async () => {
    await mount([row('r1', { tool: 'brand_new_tool', status: 'rejected' })])
    await press('Mở UniWork trên web')
    expect(api.openWeb).toHaveBeenCalledTimes(1)
  })
})

describe('the person picker while it searches', () => {
  it('picks nothing with Enter from what the words before found', async () => {
    api.lookup
      .mockResolvedValueOnce([{ id: 'u1', title: 'An' }])
      .mockReturnValue(new Promise(() => {}))
    await mount([
      row('r1', {
        preview: {
          fields: [{ field: 'assignee_id_x', type: 'person', from: null, to: 'Cũ', options: [] }],
        },
      }),
    ])
    await press('Sửa')
    const input = host.querySelector('input[role="combobox"]') as HTMLInputElement
    await act(async () => input.focus())
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Bì')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      )
    })
    expect(input.value).toBe('Bì')
    expect(host.textContent).not.toContain('Đã chọn: An')
  })
})
