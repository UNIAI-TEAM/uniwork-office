// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { MindRouteError } from '../../../../packages/agent-core/src/mind-port'
import type { MindFrame } from '../../../../packages/agent-core/src/mind-types'
import { createDocsFrameClient } from '../../../docs/protocol/client'
import { createDocsFrameHost } from '../../../docs/protocol/host'
import { ORIGIN, wirePair } from '../../../docs/protocol/test/fake-windows'
import { DocsProtocolError } from '../../../docs/protocol/types'
import { createMindWebHost, frameMindHost } from './mind-client'

const MOUNT = 'https://app.test/api/v1/office-frame/documents/d1/mind'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** a stream that arrives in the given pieces, cut wherever they are */
const stream = (...pieces: string[]): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder()
        for (const piece of pieces) controller.enqueue(encoder.encode(piece))
        controller.close()
      },
    }),
  )

function client(...answers: Response[]) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return answers.shift() ?? json({}, 500)
  })
  const tokens = {
    getToken: async () => 'old',
    refreshToken: vi.fn(async () => 'new'),
  }
  const host = createMindWebHost({
    apiBase: '/api',
    documentId: 'd1',
    origin: 'https://app.test',
    tokens,
    fetch,
  })
  return { host, calls, tokens }
}

const bearer = (init: RequestInit): string | null => new Headers(init.headers).get('Authorization')

describe('the panel of a document', () => {
  it('reads the chat, the turn left running, the mode and the marks', async () => {
    const { host, calls } = client(
      json({
        conversation: { id: 'c1', title: 'Quý 4' },
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: 'hỏi',
            created_at: '2027-01-01T00:00:00Z',
            file_names: ['a.docx'],
            skill_names: ['mau'],
          },
          {
            id: 'm2',
            role: 'assistant',
            content: 'đáp',
            created_at: '2027-01-01T00:00:01Z',
            citations: [{ source_id: 'S1', kind: 'moment', title: 'Họp', quote: 'q', href: '/x' }],
            proposals: [{ id: 'p' }],
          },
        ],
        has_more: true,
        turn: { id: 'T1', segment: 2, step: 2, state: 'waiting_client', on_document: true },
        marked: true,
        can_edit: false,
        mode: '',
        ceiling: 'off',
      }),
    )

    const view = await host.open()

    expect(calls[0]!.url).toBe(MOUNT)
    expect(bearer(calls[0]!.init)).toBe('Bearer old')
    expect(view.messages[0]).toMatchObject({ fileNames: ['a.docx'], skillNames: ['mau'] })
    expect(view.messages[1]!.citations).toEqual([
      { sourceId: 'S1', kind: 'other', title: 'Họp', quote: 'q', href: '/x' },
    ])
    expect(view.messages[1]).not.toHaveProperty('proposals')
    expect(view).toMatchObject({
      older: 'm1',
      liveTurn: { id: 'T1', segment: 2, state: 'waiting_client' },
      noWebSearch: true,
      canEdit: false,
      mode: { mode: 'ask', ceiling: 'off' },
    })
  })

  it('says a turn of the main panel is busy elsewhere, and gives nothing to follow', async () => {
    const { host } = client(
      json({ messages: [], turn: { id: 'T1', segment: 0, state: 'running', on_document: false } }),
    )
    const view = await host.open()
    expect(view.busyElsewhere).toBe(true)
    expect(view).not.toHaveProperty('liveTurn')
  })
})

describe('the stream of a segment', () => {
  it('reads frames cut anywhere, skips keepalives, and asks from where it was', async () => {
    const { host, calls } = client(
      stream(
        ': ping\n\nid: 4\nevent: delta\ndata: {"te',
        'xt":"một"}\n\nid: 5\r\nevent: done\r\ndata: {}\r\n\r\nid: 6\nevent: delta\ndata: {',
      ),
    )

    const frames: MindFrame[] = []
    for await (const f of host.routes.events('T 1', 2, 3, new AbortController().signal)) {
      frames.push(f)
    }

    expect(calls[0]!.url).toBe(`${MOUNT}/turns/T%201/events?segment=2`)
    expect(new Headers(calls[0]!.init.headers).get('Last-Event-ID')).toBe('3')
    expect(frames).toEqual([
      { id: 4, event: 'delta', data: { text: 'một' } },
      { id: 5, event: 'done', data: {} },
    ])
  })
})

describe('refusals and lost connections', () => {
  it('throws the server’s code, and asks once more with a fresh token on 401', async () => {
    const { host, calls, tokens } = client(
      json({}, 401),
      json({ error: { code: 'mind_busy', message: 'x' } }, 409),
    )

    const refused = await host.routes
      .results('T1', 1, [{ tool_call_id: 'a', content: 'ok' }])
      .catch((err: unknown) => err)

    expect(refused).toBeInstanceOf(MindRouteError)
    expect((refused as MindRouteError).code).toBe('mind_busy')
    expect(tokens.refreshToken).toHaveBeenCalledTimes(1)
    expect(bearer(calls[1]!.init)).toBe('Bearer new')
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({
      step: 1,
      results: [{ tool_call_id: 'a', content: 'ok' }],
    })
  })

  it('never follows a redirect with the token', async () => {
    const { host, calls } = client(json({ messages: [] }))
    await host.open()
    expect(calls[0]!.init.redirect).toBe('error')
  })

  it('takes a token the host refuses for an answer, a timeout for a lost connection', async () => {
    const refusing = (code: string) =>
      createMindWebHost({
        apiBase: '/api',
        documentId: 'd1',
        origin: 'https://app.test',
        tokens: {
          getToken: async () => Promise.reject(Object.assign(new Error(code), { code })),
          refreshToken: async () => 'new',
        },
      })

    await expect(refusing('unauthorized').routes.stop('T1')).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(refusing('timeout').routes.stop('T1')).rejects.not.toBeInstanceOf(MindRouteError)
  })

  it('takes a server that is down for a lost connection, but not AI switched off', async () => {
    const { host } = client(
      new Response('<html>', { status: 502 }),
      json({ error: { code: 'ai_disabled' } }, 503),
    )

    await expect(host.routes.stop('T1')).rejects.not.toBeInstanceOf(MindRouteError)
    await expect(host.routes.stop('T1')).rejects.toMatchObject({ code: 'ai_disabled' })
  })
})

describe('the frame’s Mind', () => {
  const port = (capabilities: Record<string, boolean>) => ({
    whenInitialized: async () => ({ capabilities, apiBase: '/api', documentId: 'd1' }) as never,
    getToken: async () => 't',
    refreshToken: async () => 't',
  })

  it('is there only where the host grants it', async () => {
    const options = { origin: 'https://app.test' }
    expect(await frameMindHost(port({ uniworkAi: true }), options)()).toBeNull()
    expect(await frameMindHost(port({ mindDocument: true }), options)()).toMatchObject({
      routes: expect.anything(),
    })
  })

  it('tells the page around the frame through the protocol', async () => {
    const heard: unknown[] = []
    const made = await frameMindHost(
      {
        ...port({ mindDocument: true }),
        reportMindOpened: (p) => heard.push(p),
        reportMindBusy: (b) => heard.push(b),
        reportMindMoved: (id) => heard.push(id),
        onMindPlace: (listener) => {
          listener({ conversationId: 'c1', queued: ['x'] })
          return () => {}
        },
      },
      { origin: 'https://app.test' },
    )()

    made!.link!.opened({ conversationId: 'c1', queued: [] })
    made!.link!.busy(true)
    made!.link!.moved('c1')
    made!.link!.onPlace((chat) => heard.push(chat))
    expect(heard).toEqual([
      { conversationId: 'c1', queued: [] },
      true,
      'c1',
      { conversationId: 'c1', queued: ['x'] },
    ])
  })
})

describe('a picture a turn made', () => {
  it('is read by its id, on the frame token', async () => {
    const { host, calls } = client(
      json({ mime: 'image/png', data_base64: 'iVBORw0KGgo=' }),
      json({ code: 'not_found' }, 404),
    )

    expect(await host.routes.image('01KABCDEFGHJKMNPQRSTVWXYZ0')).toEqual({
      mime: 'image/png',
      data: 'iVBORw0KGgo=',
    })
    await expect(host.routes.image('01KABCDEFGHJKMNPQRSTVWXYZ1')).rejects.toThrow(MindRouteError)
    expect(calls[0]?.url).toBe(`${MOUNT}/images/01KABCDEFGHJKMNPQRSTVWXYZ0`)
    expect(bearer(calls[0]!.init)).toBe('Bearer old')
  })
})

describe('the place', () => {
  it('takes, beats and releases it, and says when the step is no longer waited for', async () => {
    const waiting = { turn: { id: 'T1', step: 2, state: 'waiting_person' }, can_edit: true }
    const { host, calls } = client(
      json({ conversation_id: 'c1', epoch: 7 }),
      json({ conversation_id: '', epoch: 7 }),
      json({ conversation_id: '', epoch: 7 }),
      json(waiting),
      json(waiting),
      json({ ...waiting, can_edit: false }),
    )

    expect(await host.take('tab', 'c1')).toEqual({ epoch: 7 })
    await host.routes.beat('tab', 7)
    await host.release('tab', 7)

    expect(calls.map((c) => JSON.parse(c.init.body as string))).toEqual([
      { action: 'take', place_key: 'tab', conversation_id: 'c1' },
      { action: 'beat', place_key: 'tab', epoch: 7 },
      { action: 'release', place_key: 'tab', epoch: 7 },
    ])
    expect(await host.routes.stillWaiting('T1', 2)).toBe(true)
    expect(await host.routes.stillWaiting('T1', 1)).toBe(false)
    expect(await host.routes.stillWaiting('T1', 2)).toBe(false)
  })
})

describe('a token refresh over the protocol', () => {
  /** a frame client whose host answers `token.refresh` with `failure` */
  async function frame(failure: () => never) {
    const { host: hostWin, frame: frameWin } = wirePair()
    const host = createDocsFrameHost({
      self: hostWin,
      frame: () => frameWin,
      allowedOrigins: [ORIGIN],
      getInit: async () => ({
        token: 'old',
        tokenExpiresAt: Date.now() + 60 * 60_000,
        apiBase: '/api',
        apiMode: 'host-proxy' as const,
        documentId: 'd1',
        workspaceId: 'w1',
        locale: 'vi',
        theme: 'light' as const,
        capabilities: { mindDocument: true },
        user: { id: 'u1', displayName: 'An' },
      }),
      refreshToken: async () => failure(),
      timeoutMs: 1_000,
    })
    const client = createDocsFrameClient({
      self: frameWin,
      parent: hostWin,
      allowedOrigins: [ORIGIN],
      capabilities: { mindDocument: true },
      frameVersion: 'test',
      timeoutMs: 1_000,
    })
    await client.whenInitialized()
    const mind = createMindWebHost({
      apiBase: '/api',
      documentId: 'd1',
      origin: 'https://app.test',
      tokens: client,
      fetch: async () => json({}, 401),
    })
    return {
      mind,
      close: () => {
        client.dispose()
        host.dispose()
      },
    }
  }

  it('is a lost connection when it only failed to arrive, and a refusal when refused', async () => {
    const lost = await frame(() => {
      throw new DocsProtocolError({ code: 'network', message: 'offline', retryable: true })
    })
    await expect(lost.mind.routes.stop('T1')).rejects.not.toBeInstanceOf(MindRouteError)
    lost.close()

    const refused = await frame(() => {
      throw new DocsProtocolError({ code: 'unauthorized', message: 'signed out' })
    })
    await expect(refused.mind.routes.stop('T1')).rejects.toMatchObject({ code: 'forbidden' })
    refused.close()
  })
})
