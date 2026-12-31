import { describe, expect, it, vi } from 'vitest'
import { createAskUniProposalClient } from '../src/main/uniwork-askuni/proposal-client'
import { createAskUniProposalService } from '../src/main/uniwork-askuni/proposal-service'
import { createAskUniStreamClient, parseMessage } from '../src/main/uniwork-askuni/stream-client'
import { parseStreamRequest } from '../src/main/uniwork-askuni/stream-service'
import type { FetchLike } from '../src/main/uniwork-docs/client'

/**
 * UNI-3062: the commands of Mind's proposal card in the shell main process (apply, skip, undo, edit,
 * approve several) and the mode save, through the real client against an in-memory fetch.
 */

const BASE = 'https://uniwork.example/api/v1'
const CONV = '01K4AICONV000000000000001'
const MSG = '01K4AIMSG0000000000000001'
const ROW_A = '01K4AIPRP0000000000000001'
const ROW_B = '01K4AIPRP0000000000000002'
const T1 = '2027-01-01T03:00:00.123456Z'
const T2 = '2027-01-01T03:00:05.000001Z'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const refusal = (status: number, code: string) => json(status, { error: { code, message: 'x' } })

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  message_id: MSG,
  position: id === ROW_A ? 1 : 2,
  tool: 'create_task',
  level: 'l1',
  mode: 'ask',
  status: 'pending',
  can_undo: false,
  error_code: '',
  updated_at: T1,
  preview: {
    target: { kind: 'task', id: '', title: 'Chốt hợp đồng' },
    fields: [{ field: 'title', type: 'text', from: null, to: 'Chốt hợp đồng', options: [] }],
    body: '',
    refs: [],
    audience: { visibility: '', room_members: 0, notifies: [], notifies_more: false },
  },
  result: { object_id: '', href: '', changes: [], note: '', skipped: [] },
  ...over,
})

const messages = (...rows: unknown[]) => ({
  messages: [{ id: MSG, role: 'assistant', content: 'ok', created_at: T1, proposals: rows }],
})

const at = { conversationId: CONV, messageId: MSG }

function setup(fetch: FetchLike) {
  let scope = 'u1/o1'
  const calls: { method: string; path: string; body: unknown }[] = []
  const recording: FetchLike = async (url, init) => {
    calls.push({
      method: init.method ?? 'GET',
      path: url.slice(BASE.length),
      body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
    })
    return fetch(url, init)
  }
  const client = createAskUniProposalClient({
    apiOrigin: 'https://uniwork.example',
    authorized: (call) => call('tok'),
    isSignedIn: () => true,
    fetch: recording,
  })
  const service = createAskUniProposalService({
    isSignedIn: () => true,
    scopeKey: () => scope,
    client,
  })
  return { service, calls, switchAccount: () => (scope = 'u2/o1') }
}

describe('one row', () => {
  it('applies with the version the card showed and answers the row as the server has it', async () => {
    const { service, calls } = setup(async () =>
      json(200, row(ROW_A, { status: 'applied', can_undo: true, updated_at: T2 })),
    )
    const res = await service.apply({ ...at, proposalId: ROW_A, seenUpdatedAt: T1 })
    expect(res.ok).toBe(true)
    expect(res.rows).toMatchObject([{ id: ROW_A, status: 'applied', canUndo: true }])
    expect(calls).toEqual([
      { method: 'POST', path: `/ai/proposals/${ROW_A}/apply`, body: { seen_updated_at: T1 } },
    ])
  })

  it('a refusal keeps the server code and reads the rows again', async () => {
    const { service, calls } = setup(async (url) =>
      url.endsWith('/messages')
        ? json(200, messages(row(ROW_A, { status: 'failed', error_code: 'revision_conflict' })))
        : refusal(409, 'revision_conflict'),
    )
    const res = await service.apply({ ...at, proposalId: ROW_A, seenUpdatedAt: T1 })
    expect(res).toMatchObject({ ok: false, error: 'revision_conflict' })
    expect(res.rows).toMatchObject([{ id: ROW_A, status: 'failed' }])
    expect(calls.map((c) => c.method)).toEqual(['POST', 'GET'])
  })

  it('a lost answer is unknown and is not sent again', async () => {
    const { service, calls } = setup(async (url) => {
      if (url.endsWith('/messages')) return json(200, messages(row(ROW_A, { status: 'applying' })))
      throw new TypeError('socket hang up')
    })
    const res = await service.apply({ ...at, proposalId: ROW_A, seenUpdatedAt: T1 })
    expect(res).toMatchObject({ ok: false, error: 'unknown_outcome' })
    expect(res.rows).toMatchObject([{ status: 'applying' }])
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  it('a server failure without an answer of its own is unknown too', async () => {
    const { service } = setup(async () => new Response('bad gateway', { status: 502 }))
    const res = await service.undo({ ...at, proposalId: ROW_A })
    expect(res).toEqual({ ok: false, error: 'unknown_outcome', rows: [] })
  })

  it('pressed twice while the first call runs, it is sent once', async () => {
    const answer = Promise.withResolvers<Response>()
    const fetch = vi.fn<FetchLike>(() => answer.promise)
    const { service } = setup(fetch)
    const input = { ...at, proposalId: ROW_A, seenUpdatedAt: T1 }
    const first = service.apply(input)
    const second = service.apply(input)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    answer.resolve(json(200, row(ROW_A, { status: 'applied' })))
    expect(await second).toEqual(await first)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('an answer that arrives after an account switch carries nothing', async () => {
    let switchAccount = () => {}
    const s = setup(async () => {
      switchAccount()
      return json(200, row(ROW_A, { status: 'applied' }))
    })
    switchAccount = s.switchAccount
    const res = await s.service.apply({ ...at, proposalId: ROW_A, seenUpdatedAt: T1 })
    expect(res).toEqual({ ok: false, error: 'cancelled', rows: [] })
  })

  it('refuses ids and changes that are not what a card sends, before the network', async () => {
    const { service, calls } = setup(async () => json(200, row(ROW_A)))
    const bad = { ok: false, error: 'error', rows: [] }
    expect(await service.apply({ ...at, proposalId: '../x', seenUpdatedAt: T1 })).toEqual(bad)
    expect(await service.reject({ ...at, proposalId: ROW_A })).toEqual(bad)
    expect(await service.edit({ ...at, proposalId: ROW_A, changes: {} })).toEqual(bad)
    expect(await service.edit({ ...at, proposalId: ROW_A, changes: { picks: [1] } })).toEqual(bad)
    expect(calls).toEqual([])
  })

  it('sends an edit as the changed arguments only', async () => {
    const { service, calls } = setup(async () => json(200, row(ROW_A, { updated_at: T2 })))
    await service.edit({ ...at, proposalId: ROW_A, changes: { title: 'Mới', due_date: null } })
    expect(calls).toEqual([
      {
        method: 'PATCH',
        path: `/ai/proposals/${ROW_A}`,
        body: { changes: { title: 'Mới', due_date: null } },
      },
    ])
  })
})

describe('several rows at once', () => {
  const shown = [
    { id: ROW_A, updatedAt: T1 },
    { id: ROW_B, updatedAt: T1 },
  ]

  it('reads the rows again, then applies the chosen ones', async () => {
    const { service, calls } = setup(async (url) =>
      url.endsWith('/messages')
        ? json(200, messages(row(ROW_A), row(ROW_B)))
        : json(200, {
            proposals: [row(ROW_A, { status: 'applied' }), row(ROW_B, { status: 'rejected' })],
          }),
    )
    const res = await service.applyMany({ ...at, ids: [ROW_A], shown })
    expect(res.ok).toBe(true)
    expect(res.rows.map((r) => r.status)).toEqual(['applied', 'rejected'])
    expect(calls).toEqual([
      { method: 'GET', path: `/ai/conversations/${CONV}/messages`, body: undefined },
      {
        method: 'POST',
        path: `/ai/conversations/${CONV}/messages/${MSG}/proposals/apply`,
        body: { proposal_ids: [ROW_A] },
      },
    ])
  })

  it.each([
    ['a chosen row changed', [row(ROW_A, { updated_at: T2 }), row(ROW_B)]],
    ['a row left out changed', [row(ROW_A), row(ROW_B, { updated_at: T2 })]],
    ['a row appeared', [row(ROW_A), row(ROW_B), row('01K4AIPRP0000000000000003')]],
  ])('sends nothing when %s since it was shown', async (_what, now) => {
    const { service, calls } = setup(async () => json(200, messages(...now)))
    const res = await service.applyMany({ ...at, ids: [ROW_A], shown })
    expect(res).toMatchObject({ ok: false, error: 'proposal_changed' })
    expect(res.rows).toHaveLength(now.length)
    expect(calls.map((c) => c.method)).toEqual(['GET'])
  })

  it.each([
    ['a level 3 row', { level: 'l3' }],
    ['a device row', { preview: { ...row(ROW_A).preview, device: true } }],
  ])('never approves %s with the others', async (_what, over) => {
    const { service, calls } = setup(async () => json(200, messages(row(ROW_A, over), row(ROW_B))))
    const res = await service.applyMany({ ...at, ids: [ROW_A, ROW_B], shown })
    expect(res).toMatchObject({ ok: false, error: 'proposal_single_only' })
    expect(calls.map((c) => c.method)).toEqual(['GET'])
  })

  it('sends nothing when the rows cannot be read again', async () => {
    const { service, calls } = setup(async () => refusal(500, ''))
    const res = await service.applyMany({ ...at, ids: [ROW_A], shown })
    expect(res.ok).toBe(false)
    expect(calls.map((c) => c.method)).toEqual(['GET'])
  })
})

describe('commands that cross', () => {
  it('answers busy, unsent, to a different command on a row whose command runs', async () => {
    const answer = Promise.withResolvers<Response>()
    const fetch = vi.fn<FetchLike>(() => answer.promise)
    const { service } = setup(fetch)
    const first = service.edit({ ...at, proposalId: ROW_A, changes: { title: 'Một' } })
    expect(await service.edit({ ...at, proposalId: ROW_A, changes: { title: 'Hai' } })).toEqual({
      ok: false,
      error: 'busy',
      rows: [],
    })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    answer.resolve(json(200, row(ROW_A)))
    expect((await first).ok).toBe(true)
  })

  it('keeps the rows a refused batch carried when they cannot be read again', async () => {
    let reads = 0
    const { service } = setup(async (url) => {
      if (url.endsWith('/messages')) {
        reads += 1
        return reads === 1 ? json(200, messages(row(ROW_A), row(ROW_B))) : refusal(500, '')
      }
      return json(409, {
        error: {
          code: 'revision_conflict',
          message: 'x',
          fields: {
            proposals: [
              row(ROW_A, { status: 'applied', can_undo: true }),
              row(ROW_B, { status: 'failed' }),
            ],
          },
        },
      })
    })
    const res = await service.applyMany({
      ...at,
      ids: [ROW_A, ROW_B],
      shown: [
        { id: ROW_A, updatedAt: T1 },
        { id: ROW_B, updatedAt: T1 },
      ],
    })
    expect(res).toMatchObject({ ok: false, error: 'revision_conflict' })
    expect(res.rows).toMatchObject([
      { id: ROW_A, status: 'applied', canUndo: true },
      { id: ROW_B, status: 'failed' },
    ])
  })

  it('undoes several one after another and names the ones refused', async () => {
    const { service, calls } = setup(async (url) => {
      if (url.endsWith(`${ROW_A}/undo`)) return refusal(409, 'undo_unavailable')
      if (url.endsWith('/messages')) return json(200, messages(row(ROW_A, { status: 'applied' })))
      return json(200, row(ROW_B, { status: 'undone' }))
    })
    const res = await service.undoMany({ ...at, ids: [ROW_A, ROW_B] })
    expect(res).toMatchObject({ ok: false, refused: [{ id: ROW_A, code: 'undo_unavailable' }] })
    expect(res.rows.map((r) => r.status)).toEqual(['applied', 'undone'])
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2)
  })

  it('holds every row of a batch, so none is undone twice at once', async () => {
    const gate = Promise.withResolvers<void>()
    const fetch = vi.fn<FetchLike>(async () => {
      await gate.promise
      return json(200, row(ROW_A, { status: 'undone' }))
    })
    const { service } = setup(fetch)
    const batch = service.undoMany({ ...at, ids: [ROW_A, ROW_B] })
    const single = service.undo({ ...at, proposalId: ROW_B })
    gate.resolve()
    expect(await single).toEqual({ ok: false, error: 'busy', rows: [] })
    await batch
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(await service.undoMany({ ...at, ids: [ROW_A, ROW_A] })).toMatchObject({ ok: false })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('holds the rows a plan leaves out too, which approving it rejects', async () => {
    const gate = Promise.withResolvers<void>()
    const fetch = vi.fn<FetchLike>(async (url) => {
      await gate.promise
      return url.endsWith('/messages')
        ? json(200, messages(row(ROW_A), row(ROW_B)))
        : json(200, { proposals: [row(ROW_A, { status: 'applied' })] })
    })
    const { service } = setup(fetch)
    const approve = service.applyMany({
      ...at,
      ids: [ROW_A],
      shown: [
        { id: ROW_A, updatedAt: T1 },
        { id: ROW_B, updatedAt: T1 },
      ],
    })
    const other = service.reject({ ...at, proposalId: ROW_B, seenUpdatedAt: T1 })
    gate.resolve()
    expect(await other).toEqual({ ok: false, error: 'busy', rows: [] })
    await approve
  })

  it('stops undoing when the account changes between two rows', async () => {
    let switchAccount = () => {}
    const s = setup(async () => {
      switchAccount()
      return json(200, row(ROW_A, { status: 'undone' }))
    })
    switchAccount = s.switchAccount
    const res = await s.service.undoMany({ ...at, ids: [ROW_A, ROW_B] })
    expect(res).toEqual({ ok: false, error: 'cancelled', rows: [] })
    expect(s.calls).toHaveLength(1)
  })
})

describe('what the stream and a stored answer carry', () => {
  it('passes the rows, the thinking and what a step read', async () => {
    const frames = [
      ['reasoning', { text: 'Cần tìm việc.' }],
      ['step', { round: 1, phase: 'tool', tool: 'read', label: 'Giao ban', ref: 'meeting' }],
      ['proposal', { proposals: [row(ROW_A, { mode: 'auto', status: 'applied' })] }],
      ['done', { message: { id: MSG, role: 'assistant', content: 'ok' } }],
    ]
      .map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
      .join('')
    const events: unknown[] = []
    await createAskUniStreamClient({
      apiOrigin: 'https://uniwork.example',
      authorized: (call) => call('tok'),
      isSignedIn: () => true,
      fetch: async () => new Response(frames, { headers: { 'Content-Type': 'text/event-stream' } }),
    }).stream(
      { workspaceId: 'ws1', question: 'q', locale: 'vi' },
      { signal: new AbortController().signal, onEvent: (ev) => events.push(ev) },
    )
    expect(events).toMatchObject([
      { type: 'reasoning', text: 'Cần tìm việc.' },
      { type: 'step', tool: 'read', label: 'Giao ban', ref: 'meeting' },
      { type: 'proposal', proposals: [{ id: ROW_A, status: 'applied' }] },
    ])
  })

  it('keeps a stored answer’s rows and steps, and marks a row too large to show', () => {
    const long = 'x'.repeat(5000)
    const message = parseMessage({
      id: MSG,
      role: 'assistant',
      content: 'ok',
      steps: [{ tool: 'search', label: 'ngân sách', counts: { task: 3 }, pages: [2] }],
      proposals: [
        row(ROW_A, {
          preview: { ...row(ROW_A).preview, fields: [{ field: 'title', type: 'text', to: long }] },
        }),
        row(ROW_B),
        { tool: 'no id' },
      ],
    })
    expect(message?.steps).toMatchObject([{ tool: 'search', counts: { task: 3 }, pages: [2] }])
    expect(message?.proposals?.map((p) => [p.id, p.clipped])).toEqual([
      [ROW_A, true],
      [ROW_B, false],
    ])
  })
})

describe('the mode sent with a question', () => {
  const sentMode = async (mode?: unknown) => {
    const req = parseStreamRequest({ workspaceId: 'ws1', question: 'q', locale: 'vi', mode })
    if (!req) return null
    let body: Blob | undefined
    await createAskUniStreamClient({
      apiOrigin: 'https://uniwork.example',
      authorized: (call) => call('tok'),
      isSignedIn: () => true,
      fetch: async (_url, init) => {
        body = init.body as Blob
        return refusal(500, 'x')
      },
    }).stream(req, { signal: new AbortController().signal, onEvent: () => {} })
    return JSON.parse(await body!.text()).mode as string
  }

  it('is ask unless the surface with the card names another', async () => {
    expect(await sentMode()).toBe('ask')
    expect(await sentMode('plan')).toBe('plan')
    expect(await sentMode('auto')).toBe('auto')
    expect(await sentMode('all')).toBeNull()
  })
})

describe('mode', () => {
  it('saves the chosen mode and answers the saved one', async () => {
    const { service, calls } = setup(async () => json(200, { mode: 'plan' }))
    expect(await service.setMode({ mode: 'plan' })).toEqual({ ok: true, mode: 'plan' })
    expect(calls).toEqual([{ method: 'PUT', path: '/me/ask-uni-mode', body: { mode: 'plan' } }])
  })

  it('sends saves one after another, and none pressed under an account since left', async () => {
    const gate = Promise.withResolvers<void>()
    const fetch = vi.fn<FetchLike>(async () => {
      await gate.promise
      return json(200, { mode: 'plan' })
    })
    const { service, switchAccount } = setup(fetch)
    const first = service.setMode({ mode: 'plan' })
    const second = service.setMode({ mode: 'auto' })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    switchAccount()
    gate.resolve()
    expect(await first).toEqual({ ok: false, error: 'cancelled' })
    expect(await second).toEqual({ ok: false, error: 'cancelled' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('refuses another word, and says when the save failed', async () => {
    const { service, calls } = setup(async () => refusal(403, 'ai_actions_disabled'))
    expect(await service.setMode({ mode: 'all' })).toEqual({ ok: false, error: 'error' })
    expect(calls).toEqual([])
    expect(await service.setMode({ mode: 'auto' })).toMatchObject({ ok: false })
  })
})
