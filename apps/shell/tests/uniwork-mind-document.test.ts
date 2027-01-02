import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MIND_DOC_CHANNELS,
  createMindDocBridge,
  type MindDocStreamEvent,
} from '@genoffice/ai-provider/askuni'
import { createAppMindHost } from '../../../packages/ui/src/mind-document/app-host'
import { createMindDocumentWire } from '../src/main/uniwork-askuni/mind-document-client'
import {
  createMindDocumentService,
  registerMindDocumentIpc,
  type MindDocSender,
} from '../src/main/uniwork-askuni/mind-document-service'
import {
  documentMindTarget,
  mindServerRefusal,
  type MindDocBinding,
} from '../src/main/uniwork-askuni/mind-document-target'
import { IPC_SENDER_REFUSED } from '../src/main/ipc-sender-guard'
import {
  EDITOR_URL,
  FOREIGN_URL,
  createGuardedFakeIpc,
  fakeView,
  fromMainFrame,
} from './uniwork-askuni-guard-fixture'

/**
 * UNI-3062: the document Mind of an editor in the app (`uniwork:askuni-doc:mind-*`). Main derives
 * the document from the asking view's own file, forwards only the mind routes of that document with
 * the device bearer, and refuses a view whose account or file has become another.
 */

const ORIGIN = 'https://uniwork.test'
const DOC = '01J8DOC0000000000000000001'
const OTHER_DOC = '01J8DOC0000000000000000009'
const ORG = '01J8ORG0000000000000000001'
const WS = '01J8WS00000000000000000001'

interface Asked {
  method: string
  url: string
  headers: Record<string, string>
  body?: string
}

type Answer = (asked: Asked, signal: AbortSignal) => Response | Promise<Response>

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** an event stream the test feeds and ends */
function feed(signal: AbortSignal) {
  const encoder = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const state = { cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (controller = c),
    cancel: () => void (state.cancelled = true),
  })
  signal.addEventListener('abort', () => void (state.cancelled = true), { once: true })
  return {
    state,
    response: new Response(body, { status: 200 }),
    push: (text: string) => controller.enqueue(encoder.encode(text)),
    end: () => controller.close(),
    fail: () => controller.error(new Error('reset')),
  }
}

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const done of cleanups.splice(0)) done()
  vi.useRealTimers()
})

function setup(opts: { answer?: Answer; capabilities?: unknown } = {}) {
  const state = {
    signedIn: true,
    account: 'dep:alice' as string | null,
    token: 'alice-token',
    binding: { workspaceId: WS, documentId: DOC, orgId: ORG } as MindDocBinding,
    answer: opts.answer ?? ((): Response => json(200, { ok: 1 })),
    capabilities: 'capabilities' in opts ? opts.capabilities : { mind_document: true },
    /** what a renewal of the sign-in does before the retry */
    onRenew: (): void => {},
  }
  const asked: Asked[] = []
  const wire = createMindDocumentWire(() => ({
    apiOrigin: ORIGIN,
    isSignedIn: () => state.signedIn,
    async authorized(call) {
      try {
        return await call(state.token)
      } catch (err) {
        if ((err as { status?: number }).status !== 401) throw err
        state.onRenew()
        return call(state.token)
      }
    },
    async fetch(url, init) {
      const one: Asked = {
        method: init.method ?? 'GET',
        url,
        headers: init.headers as Record<string, string>,
        ...(init.body instanceof Blob ? { body: await init.body.text() } : {}),
      }
      asked.push(one)
      if (url.endsWith(`/orgs/${ORG}/office/capabilities`)) return json(200, state.capabilities)
      return state.answer(one, init.signal!)
    },
  }))
  const service = createMindDocumentService({
    isSignedIn: () => state.signedIn,
    account: () => state.account,
    target() {
      const binding = state.binding
      if (binding === null) return { code: 'local_file' }
      if (binding === 'hidden') return { code: 'forbidden' }
      return documentMindTarget(binding, () => mindServerRefusal(wire, binding.orgId, () => true))
    },
    wire,
    scopeCheckMs: 5,
  })
  return { state, asked, service, mindCalls: () => asked.filter((a) => a.url.includes('/mind')) }
}

function view(id = 7) {
  const events: MindDocStreamEvent[] = []
  const gone = new Set<() => void>()
  const sender: MindDocSender & { events: MindDocStreamEvent[]; destroy(): void } = {
    id,
    events,
    isDestroyed: () => false,
    send: (channel, ev) => {
      expect(channel).toBe(MIND_DOC_CHANNELS.event)
      events.push(ev)
    },
    once: (_event, listener) => void gone.add(listener),
    on: () => undefined,
    removeListener: (_event, listener) => void gone.delete(listener),
    destroy: () => [...gone].forEach((listener) => listener()),
  }
  cleanups.push(() => sender.destroy())
  return sender
}

async function attached(service: ReturnType<typeof setup>['service'], sender = view()) {
  const made = await service.attach(sender)
  if (!made.ok) throw new Error(made.code)
  return { sender, grant: made.grant }
}

const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => setTimeout(r, 2))
  expect(done()).toBe(true)
}

describe('the document Mind of an editor in the app', () => {
  it('an editor never names its document', async () => {
    const { service, mindCalls } = setup()
    const { sender, grant } = await attached(service)

    const body = JSON.stringify({
      question: 'q',
      request_key: 'k',
      document_id: OTHER_DOC,
      workspace_id: 'other',
      // a turn would wait for a press the panel does not have
      can_ask_outgoing: true,
    })
    await service.request(sender, { grant, method: 'POST', path: 'turns', body, documentId: 'x' })
    const [call] = mindCalls()
    expect(call.url).toBe(`${ORIGIN}/api/v1/documents/${DOC}/mind/turns`)
    expect(call.headers.Authorization).toBe('Bearer alice-token')
    expect(JSON.parse(call.body!)).toEqual({ question: 'q', request_key: 'k' })

    for (const path of [
      `../${OTHER_DOC}/mind`,
      `/documents/${OTHER_DOC}/mind`,
      'https://evil.test/',
      'turns/a/../../../x/stop',
      'turns/%2e%2e/stop',
      'turns/a%2Fb/stop',
      'turns/x/stop?organization_id=1',
      'messages?before=1&before=2',
      'messages?before=../x',
      'conversations/../../workspaces',
      'turns/',
      'outgoing/abc',
    ]) {
      for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
        const refused = await service.request(sender, { grant, method, path, body: '{}' })
        expect(refused, `${method} ${path}`).toEqual({ ok: false, code: 'forbidden' })
      }
    }
    expect(mindCalls()).toHaveLength(1)
  })

  it('reaches every route the panel uses, under the bound document alone', async () => {
    const { service, mindCalls } = setup()
    const { sender, grant } = await attached(service)
    const calls: Array<[string, string, string?]> = [
      ['GET', ''],
      ['GET', 'messages?before=01ABC'],
      ['GET', 'conversations'],
      ['POST', 'turns', '{}'],
      ['POST', 'turns/t1/results', '{"step":1,"results":[]}'],
      ['POST', 'turns/t1/stop'],
      ['POST', 'place', '{"action":"beat"}'],
      ['PUT', 'mode', '{"mode":"ask"}'],
      ['GET', 'images/img1'],
    ]
    for (const [method, path, body] of calls) {
      const answer = await service.request(sender, {
        grant,
        method,
        path,
        ...(body ? { body } : {}),
      })
      expect(answer.ok, `${method} ${path}`).toBe(true)
    }
    const mount = `${ORIGIN}/api/v1/documents/${DOC}/mind`
    expect(mindCalls().map((c) => [c.method, c.url])).toEqual(
      calls.map(([method, path]) => [
        method,
        path === '' ? mount : path.startsWith('?') ? mount + path : `${mount}/${path}`,
      ]),
    )
  })

  it('a grant is of one view: another view cannot use it', async () => {
    const { service, mindCalls } = setup()
    const { grant } = await attached(service, view(7))
    const other = view(8)
    expect(await service.request(other, { grant, method: 'GET', path: '' })).toEqual({
      ok: false,
      code: 'mind_turn_over',
    })
    expect(mindCalls()).toHaveLength(0)
  })

  it('a local file, another account copy and a signed-out app open nothing', async () => {
    const { service, state, asked } = setup()
    state.binding = null
    expect(await service.attach(view())).toEqual({ ok: false, code: 'local_file' })
    state.binding = 'hidden'
    expect(await service.attach(view())).toEqual({ ok: false, code: 'forbidden' })
    state.signedIn = false
    expect(await service.attach(view())).toEqual({ ok: false, code: 'signed_out' })
    expect(asked).toHaveLength(0)
  })

  it('an old server shows the update line', async () => {
    const old = setup({ capabilities: { ai_uniwork: true } })
    expect(await old.service.attach(view())).toEqual({ ok: false, code: 'update_required' })
    const off = setup({ capabilities: { ai_uniwork: false, mind_document: false } })
    expect(await off.service.attach(view())).toEqual({ ok: false, code: 'mind_disabled' })
    expect(old.mindCalls()).toHaveLength(0)
    expect(off.mindCalls()).toHaveLength(0)
  })

  it("passes the server's refusal on as its status and code", async () => {
    const { service } = setup({
      answer: () => json(409, { error: { code: 'mind_busy', message: 'busy' } }),
    })
    const { sender, grant } = await attached(service)
    const answer = await service.request(sender, {
      grant,
      method: 'POST',
      path: 'turns',
      body: '{}',
    })
    expect(answer).toEqual({ ok: true, status: 409, body: '{"code":"mind_busy"}' })
  })

  it('results survive a dropped connection', async () => {
    let down = true
    const { service, mindCalls } = setup({
      answer: () => {
        if (down) throw new TypeError('fetch failed')
        return json(200, { segment: 1 })
      },
    })
    const { sender, grant } = await attached(service)
    const send = () =>
      service.request(sender, {
        grant,
        method: 'POST',
        path: 'turns/t1/results',
        body: '{"step":1,"results":[{"tool_call_id":"c","content":"ok"}]}',
      })
    expect(await send()).toEqual({ ok: false, code: 'network' })
    down = false
    expect(await send()).toEqual({ ok: true, status: 200, body: '{"segment":1}' })
    expect(mindCalls()[1].body).toBe(mindCalls()[0].body)
  })

  it('follows a segment and hands its text to the asking view', async () => {
    let stream!: ReturnType<typeof feed>
    const { service, mindCalls } = setup({
      answer: (_asked, signal) => (stream = feed(signal)).response,
    })
    const { sender, grant } = await attached(service)
    service.stream(sender, {
      streamId: 's1',
      grant,
      path: 'turns/t1/events?segment=0',
      lastEventId: '4',
    })
    await until(() => sender.events.length === 1)
    expect(mindCalls()[0].headers['Last-Event-ID']).toBe('4')
    stream.push('id: 5\nevent: delta\n')
    stream.push('data: {"text":"Xin chào"}\n\n')
    await until(() => sender.events.length === 3)
    stream.end()
    await until(() => sender.events.length === 4)
    expect(sender.events.map((e) => e.type)).toEqual(['head', 'data', 'data', 'end'])
    expect(sender.events.at(-1)).toMatchObject({ failed: false })
    expect(service.active()).toBe(0)
  })

  it('a broken stream says so, so that it is followed again', async () => {
    let stream!: ReturnType<typeof feed>
    const { service } = setup({ answer: (_a, signal) => (stream = feed(signal)).response })
    const { sender, grant } = await attached(service)
    service.stream(sender, { streamId: 's1', grant, path: 'turns/t1/events?segment=0' })
    await until(() => sender.events.length === 1)
    stream.fail()
    await until(() => sender.events.length === 2)
    expect(sender.events[1]).toMatchObject({ type: 'end', failed: true })
  })

  it('switching the account ends the turn', async () => {
    let stream!: ReturnType<typeof feed>
    const { service, state, mindCalls } = setup({
      answer: (_a, signal) => (stream = feed(signal)).response,
    })
    const { sender, grant } = await attached(service)
    service.stream(sender, { streamId: 's1', grant, path: 'turns/t1/events?segment=0' })
    await until(() => sender.events.length === 1)

    state.account = 'dep:bob'
    state.token = 'bob-token'
    await until(() => sender.events.length === 2)
    expect(sender.events[1]).toMatchObject({ type: 'end', failed: true })
    expect(stream.state.cancelled).toBe(true)
    expect(service.active()).toBe(0)

    const late = await service.request(sender, {
      grant,
      method: 'POST',
      path: 'turns/t1/results',
      body: '{"step":1,"results":[]}',
    })
    expect(late).toEqual({ ok: false, code: 'mind_turn_over' })
    service.stream(sender, { streamId: 's2', grant, path: 'turns/t1/events?segment=0' })
    expect(sender.events.at(-1)).toMatchObject({
      type: 'head',
      response: { ok: false, code: 'mind_turn_over' },
    })
    // nothing of the first account's turn ever went out on the second one's token
    expect(mindCalls().some((c) => c.headers.Authorization === 'Bearer bob-token')).toBe(false)
  })

  it('sends nothing when the account changes while the sign-in is renewed', async () => {
    let first = true
    const { service, state, mindCalls } = setup({
      answer: () => {
        if (first) {
          first = false
          return json(401, { code: 'unauthorized' })
        }
        return json(200, {})
      },
    })
    const { sender, grant } = await attached(service)
    state.onRenew = () => {
      state.account = 'dep:bob'
      state.token = 'bob-token'
    }
    const answer = await service.request(sender, {
      grant,
      method: 'POST',
      path: 'turns/t1/results',
      body: '{"step":1,"results":[]}',
    })
    expect(answer).toEqual({ ok: false, code: 'mind_turn_over' })
    expect(mindCalls()).toHaveLength(1)
  })

  it('a file replaced in the view ends the grant, a rename keeps it', async () => {
    const { service, state } = setup()
    const { sender, grant } = await attached(service)
    state.binding = { workspaceId: 'renamed', documentId: DOC, orgId: ORG }
    expect((await service.request(sender, { grant, method: 'GET', path: '' })).ok).toBe(true)
    state.binding = { workspaceId: WS, documentId: OTHER_DOC, orgId: ORG }
    expect(await service.request(sender, { grant, method: 'GET', path: '' })).toEqual({
      ok: false,
      code: 'mind_turn_over',
    })
  })

  it('cancels only its own streams, and all of them when the view goes away', async () => {
    const feeds: ReturnType<typeof feed>[] = []
    const { service } = setup({
      answer: (_a, signal) => {
        const one = feed(signal)
        feeds.push(one)
        return one.response
      },
    })
    const a = await attached(service, view(7))
    const b = await attached(service, view(8))
    const path = 'turns/t1/events?segment=0'
    service.stream(a.sender, { streamId: 's1', grant: a.grant, path })
    await until(() => a.sender.events.length === 1)
    service.cancel(b.sender, { streamId: 's1' })
    expect(service.active()).toBe(1)
    service.stream(b.sender, { streamId: 's1', grant: b.grant, path })
    await until(() => b.sender.events.length === 1)
    service.cancel(a.sender, { streamId: 's1' })
    await until(() => service.active() === 1)
    b.sender.destroy()
    await until(() => service.active() === 0)
    await until(() => feeds.every((f) => f.state.cancelled))
    expect(a.sender.events).toHaveLength(1)
  })

  /** a panel that took the chat's place: the server answers a take and a started turn with it */
  const placed = async () => {
    let epoch = 2
    const made = setup({ answer: () => json(200, { epoch: ++epoch }) })
    const { sender, grant } = await attached(made.service)
    const post = (path: string, body: unknown): Promise<unknown> =>
      made.service.request(sender, { grant, method: 'POST', path, body: JSON.stringify(body) })
    const releases = (): string[] =>
      made
        .mindCalls()
        .filter((a) => a.body?.includes('"release"'))
        .map((a) => `${a.url.slice(ORIGIN.length)} ${a.body}`)
    return { ...made, sender, post, releases }
  }

  it('a sleeping tab gives up its place', async () => {
    const { sender, post, releases } = await placed()
    await post('place', { action: 'take', place_key: 'p1', conversation_id: 'c1' })
    sender.destroy()
    await until(() => releases().length > 0)
    expect(releases()).toEqual([
      `/api/v1/documents/${DOC}/mind/place {"action":"release","place_key":"p1","epoch":3}`,
    ])
  })

  it('closing a tab returns the chat a turn placed there, and asks nothing once given back', async () => {
    const turn = await placed()
    await turn.post('turns', { question: 'q', request_key: 'k', place_key: 'p2' })
    turn.sender.destroy()
    await until(() => turn.releases().length > 0)
    expect(turn.releases()).toHaveLength(1)
    expect(turn.releases()[0]).toContain('"place_key":"p2","epoch":3')

    const back = await placed()
    await back.post('place', { action: 'take', place_key: 'p3', conversation_id: 'c1' })
    await back.post('place', { action: 'release', place_key: 'p3', epoch: 3 })
    back.sender.destroy()
    await new Promise((r) => setTimeout(r, 20))
    expect(back.releases()).toHaveLength(1)
  })

  it('a tab closed after the account changed sends nothing under the new one', async () => {
    const { state, sender, post, releases } = await placed()
    await post('place', { action: 'take', place_key: 'p1', conversation_id: 'c1' })
    state.account = 'dep:bob'
    sender.destroy()
    await new Promise((r) => setTimeout(r, 20))
    expect(releases()).toEqual([])
  })

  it('answers editor views alone', async () => {
    const { service } = setup()
    const fake = createGuardedFakeIpc({ shell: () => null, editors: new Set([7]) })
    registerMindDocumentIpc(fake.ipcMain, { mind: service })
    const editor = fakeView(7, EDITOR_URL)
    expect(await fake.call(MIND_DOC_CHANNELS.attach, fromMainFrame(editor))).toMatchObject({
      ok: true,
    })
    for (const stranger of [fakeView(9, EDITOR_URL), fakeView(7, FOREIGN_URL)]) {
      for (const channel of [
        MIND_DOC_CHANNELS.attach,
        MIND_DOC_CHANNELS.request,
        MIND_DOC_CHANNELS.stream,
        MIND_DOC_CHANNELS.cancel,
      ]) {
        await expect(fake.call(channel, fromMainFrame(stranger), {})).rejects.toThrow(
          IPC_SENDER_REFUSED,
        )
      }
    }
  })
})

/** the preload's bridge, wired to the main service as ipcRenderer and ipcMain would be */
function wired(service: ReturnType<typeof setup>['service']) {
  const listeners = new Set<(event: unknown, payload: unknown) => void>()
  const sender = view()
  sender.send = (_channel, ev) => {
    // what crosses IPC is a copy, one turn later
    const copy = structuredClone(ev)
    setImmediate(() => listeners.forEach((listener) => listener({}, copy)))
  }
  const bridge = createMindDocBridge({
    async invoke(channel, input) {
      const C = MIND_DOC_CHANNELS
      if (channel === C.attach) return service.attach(sender)
      if (channel === C.request) return service.request(sender, input)
      if (channel === C.stream) return service.stream(sender, input)
      return service.cancel(sender, input)
    },
    on: (_channel, listener) => void listeners.add(listener),
    removeListener: (_channel, listener) => void listeners.delete(listener),
  })
  return { host: createAppMindHost(bridge), listeners }
}

describe('the panel of the app, through the preload and main', () => {
  const panel = {
    conversation: { id: 'c1', title: 'Doanh thu' },
    messages: [],
    can_edit: true,
    mode: 'ask',
    ceiling: 'auto',
  }

  it('opens, asks, follows the turn and sends the results', async () => {
    let stream!: ReturnType<typeof feed>
    const { service, mindCalls } = setup({
      answer: (asked, signal) => {
        if (asked.url.includes('/events')) return (stream = feed(signal)).response
        if (asked.url.endsWith('/mind')) return json(200, panel)
        return json(200, { turn_id: 't1', conversation_id: 'c1', segment: 0, epoch: 2 })
      },
    })
    const { host, listeners } = wired(service)
    await expect(host.open()).resolves.toMatchObject({
      conversation: { id: 'c1', title: 'Doanh thu' },
      mode: { mode: 'ask', ceiling: 'auto' },
    })
    await expect(host.routes.start({ question: 'q' } as never)).resolves.toMatchObject({
      turn_id: 't1',
    })

    const seen: unknown[] = []
    const following = (async () => {
      for await (const frame of host.routes.events('t1', 0, 0, new AbortController().signal)) {
        seen.push(frame)
      }
    })()
    await until(() => listeners.size === 1 && !!stream)
    stream.push('id: 1\nevent: delta\ndata: {"text":"Chào"}\n\n: ping\n\n')
    stream.push('id: 2\nevent: done\ndata: {}\n\n')
    stream.end()
    await following
    expect(seen).toEqual([
      { id: 1, event: 'delta', data: { text: 'Chào' } },
      { id: 2, event: 'done', data: {} },
    ])
    await until(() => listeners.size === 0)

    await host.routes.results('t1', 1, [{ tool_call_id: 'c', content: 'ok' }])
    expect(mindCalls().at(-1)!.url).toBe(`${ORIGIN}/api/v1/documents/${DOC}/mind/turns/t1/results`)
  })

  it('a stop ends the follow and main drops the request', async () => {
    let stream!: ReturnType<typeof feed>
    const { service } = setup({
      answer: (asked, signal) =>
        asked.url.includes('/events') ? (stream = feed(signal)).response : json(200, panel),
    })
    const { host, listeners } = wired(service)
    await host.open()
    const abort = new AbortController()
    const following = (async () => {
      for await (const _ of host.routes.events('t1', 0, 0, abort.signal)) abort.abort()
    })()
    await until(() => !!stream)
    stream.push('id: 1\nevent: run\ndata: {}\n\n')
    await expect(following).rejects.toThrow('aborted')
    await until(() => stream.state.cancelled && service.active() === 0)
    expect(listeners.size).toBe(0)
  })

  it('tells a lost connection from a refusal', async () => {
    let down = true
    const { service } = setup({
      answer: () => {
        if (down) throw new TypeError('fetch failed')
        return json(409, { error: { code: 'mind_moved' } })
      },
    })
    const { host } = wired(service)
    await expect(host.routes.stop('t1')).rejects.toMatchObject({ name: 'Error' })
    down = false
    await expect(host.routes.stop('t1')).rejects.toMatchObject({
      name: 'MindRouteError',
      code: 'mind_moved',
    })
  })

  it('never carries on under another account', async () => {
    const { service, state, mindCalls } = setup({ answer: () => json(200, panel) })
    const { host } = wired(service)
    await host.open()
    state.account = 'dep:bob'
    await expect(host.routes.stop('t1')).rejects.toMatchObject({ code: 'mind_turn_over' })
    // opened again by the same panel: still not the new account's
    await expect(host.open()).rejects.toMatchObject({ code: 'mind_turn_over' })
    expect(mindCalls()).toHaveLength(1)
  })
})
