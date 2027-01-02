import { afterEach, describe, expect, it, vi } from 'vitest'
import { MIND_DOC_CHANNELS, type MindDocStreamEvent } from '@genoffice/ai-provider/askuni'
import { policyForChannel, IPC_SENDER_REFUSED } from '../src/main/ipc-sender-guard'
import { registerUniworkAskUni, type UniworkAskUniWiring } from '../src/main/uniwork-askuni/index'
import { mindDocBinding } from '../src/main/uniwork-askuni/doc-binding'
import { createMindDocumentWire } from '../src/main/uniwork-askuni/mind-document-client'
import {
  createMindDocumentService,
  type MindDocSender,
} from '../src/main/uniwork-askuni/mind-document-service'
import {
  documentMindTarget,
  mindServerRefusal,
  type MindDocBinding,
} from '../src/main/uniwork-askuni/mind-document-target'
import {
  EDITOR_URL,
  SHELL_URL,
  createGuardedFakeIpc,
  fakeView,
  fromMainFrame,
} from './uniwork-askuni-guard-fixture'

/**
 * UNI-3062, what an editor view can reach through the document Mind: the cases
 * uniwork-mind-document.test.ts does not hold.
 */

const ORIGIN = 'https://uniwork.test'
const DOC = '01J8DOC0000000000000000001'
const OTHER_DOC = '01J8DOC0000000000000000009'
const ORG = '01J8ORG0000000000000000001'
const WS = '01J8WS00000000000000000001'
const MOUNT = `${ORIGIN}/api/v1/documents/${DOC}/mind`

interface Asked {
  method: string
  url: string
  headers: Record<string, string>
  redirect: string | undefined
  body?: string
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function feed() {
  const encoder = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const state = { cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (controller = c),
    cancel: () => void (state.cancelled = true),
  })
  return {
    state,
    response: new Response(body, { status: 200 }),
    push: (text: string) => controller.enqueue(encoder.encode(text)),
  }
}

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const done of cleanups.splice(0)) done()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function setup(opts: { scopeCheckMs?: number } = {}) {
  const state = {
    signedIn: true,
    account: 'dep:alice' as string | null,
    token: 'alice-token',
    binding: { workspaceId: WS, documentId: DOC, orgId: ORG } as MindDocBinding,
    answer: (_asked: Asked): Response | Promise<Response> => json(200, { ok: 1 }),
    capabilities: (): Response => json(200, { mind_document: true }),
    /** what a renewal before the first try does (an access token near its expiry) */
    beforeCall: (): void => {},
    /** what a renewal after a 401 does */
    onRenew: (): void => {},
  }
  const asked: Asked[] = []
  const wire = createMindDocumentWire(() => ({
    apiOrigin: ORIGIN,
    isSignedIn: () => state.signedIn,
    async authorized(call) {
      await Promise.resolve()
      state.beforeCall()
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
        redirect: init.redirect,
        ...(init.body instanceof Blob ? { body: await init.body.text() } : {}),
      }
      asked.push(one)
      return url.endsWith('/office/capabilities') ? state.capabilities() : state.answer(one)
    },
  }))
  const service = createMindDocumentService({
    isSignedIn: () => state.signedIn,
    account: () => state.account,
    target() {
      const binding = state.binding
      if (binding === null) return { code: 'local_file' }
      if (binding === 'hidden') return { code: 'forbidden' }
      const account = state.account
      return documentMindTarget(binding, () =>
        mindServerRefusal(wire, binding.orgId, () => state.account === account),
      )
    },
    wire,
    scopeCheckMs: opts.scopeCheckMs ?? 5,
  })
  const switchToBob = (): void => {
    state.account = 'dep:bob'
    state.token = 'bob-token'
  }
  const bobs = () => asked.filter((a) => a.headers.Authorization === 'Bearer bob-token')
  return { state, asked, service, switchToBob, bobs }
}

function view(id = 7) {
  const events: MindDocStreamEvent[] = []
  const gone = new Set<() => void>()
  const sender: MindDocSender & { events: MindDocStreamEvent[]; destroy(): void } = {
    id,
    events,
    isDestroyed: () => false,
    send: (_channel, ev) => void events.push(ev),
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
const settle = () => new Promise((r) => setTimeout(r, 25))

const EVENTS = 'turns/t1/events?segment=0'
const OVER = { ok: false, code: 'mind_turn_over' }

describe('what an editor view can name', () => {
  it('each body keeps only its route fields, whatever else names a target', async () => {
    const { service, asked } = setup()
    const { sender, grant } = await attached(service)
    const forged = {
      document_id: OTHER_DOC,
      documentId: OTHER_DOC,
      Document_ID: OTHER_DOC,
      workspace_id: 'other',
      organization_id: 'other',
      user_id: 'bob',
      Conversation_ID: 'c9',
      Tools: [],
    }
    const cases: Array<[string, string, Record<string, unknown>]> = [
      ['POST', 'turns/t1/results', { step: 1, results: [] }],
      ['POST', 'place', { action: 'beat', place_key: 'p', epoch: 1 }],
      ['PUT', 'mode', { mode: 'ask' }],
    ]
    for (const [method, path, own] of cases) {
      asked.length = 0
      const body = `{"__proto__":{"x":1},${JSON.stringify({ ...forged, ...own }).slice(1)}`
      await service.request(sender, { grant, method, path, body })
      expect(asked[0].url).toBe(`${MOUNT}/${path}`)
      expect(JSON.parse(asked[0].body!)).toEqual(own)
    }
  })

  it('a stream path, its cursor and a trailing line cannot leave the mount', async () => {
    const { service, asked } = setup()
    const { sender, grant } = await attached(service)
    asked.length = 0
    const bad: Array<Record<string, unknown>> = [
      { path: `../${OTHER_DOC}/mind/${EVENTS}` },
      { path: 'turns/../events?segment=0' },
      { path: 'turns/%2e%2e/events?segment=0' },
      { path: 'turns/t1/events?segment=0&x=1' },
      { path: 'turns/t1/events?segment=0#/x' },
      { path: 'turns/t1/events?segment=0\n' },
      { path: EVENTS, lastEventId: '1\r\nAuthorization: x' },
      { path: EVENTS, lastEventId: 1 },
    ]
    bad.forEach((input, i) => service.stream(sender, { streamId: `s${i}`, grant, ...input }))
    expect(sender.events).toHaveLength(bad.length)
    for (const ev of sender.events) {
      expect(ev).toMatchObject({ type: 'head', response: { ok: false, code: 'forbidden' } })
    }
    for (const path of ['turns/t1/stop\n', 'turns/t1\n/stop', 'turns/t1/stop#x', EVENTS]) {
      expect(await service.request(sender, { grant, method: 'POST', path })).toEqual({
        ok: false,
        code: 'forbidden',
      })
    }
    expect(asked).toHaveLength(0)
  })

  it('a made-up or missing grant reaches nothing', async () => {
    const { service, asked } = setup()
    const { sender } = await attached(service)
    asked.length = 0
    for (const grant of [undefined, '', 'x', '__proto__', 'constructor', {}, ['x']]) {
      expect(await service.request(sender, { grant, method: 'GET', path: '' })).toEqual(OVER)
    }
    expect(asked).toHaveLength(0)
  })

  it('a document id from the binding that is no id is refused', () => {
    for (const documentId of ['', '..', 'a/b', `${DOC}?x=1`, `${DOC}\n`]) {
      expect(documentMindTarget({ documentId, orgId: ORG }, async () => null)).toEqual({
        code: 'forbidden',
      })
    }
  })

  it('another account copy, an unreadable copy and a local file have no binding', () => {
    const doc = { binding: { workspaceId: WS, documentId: DOC, orgId: ORG } }
    const service = (found: unknown, inside: boolean, owns: boolean) =>
      ({
        store: { lookup: () => found, isInside: () => inside },
        owns: () => owns,
      }) as never
    expect(mindDocBinding(service(doc, true, true), '/w/a.docx')).toEqual(doc.binding)
    expect(mindDocBinding(service(doc, true, false), '/w/a.docx')).toBe('hidden')
    expect(mindDocBinding(service(null, true, true), '/w/a.docx')).toBe('hidden')
    expect(mindDocBinding(service(null, false, true), '/home/a.docx')).toBeNull()
  })

  it('a copy that stops being this account own ends the grant', async () => {
    const { service, state, asked } = setup()
    const { sender, grant } = await attached(service)
    asked.length = 0
    state.binding = 'hidden'
    expect(await service.request(sender, { grant, method: 'GET', path: '' })).toEqual(OVER)
    expect(asked).toHaveLength(0)
  })

  it('refuses the shell page, a frame inside an editor, a dead view and no event', async () => {
    const shell = fakeView(1, SHELL_URL)
    const editor = fakeView(7, EDITOR_URL)
    const fake = createGuardedFakeIpc({ shell: () => shell, editors: new Set([7]) })
    registerUniworkAskUni(fake.ipcMain, wiring())
    const dead = fakeView(7, EDITOR_URL)
    dead.destroy()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const channel of Object.values(MIND_DOC_CHANNELS)) {
      expect(policyForChannel(channel)).toBe('editor')
      if (channel === MIND_DOC_CHANNELS.event) continue
      for (const event of [
        fromMainFrame(shell),
        { sender: editor, senderFrame: { url: EDITOR_URL } },
        fromMainFrame(dead),
        undefined,
      ]) {
        await expect(fake.call(channel, event, {})).rejects.toThrow(IPC_SENDER_REFUSED)
      }
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})

function wiring(over: Partial<UniworkAskUniWiring> = {}): UniworkAskUniWiring {
  return {
    profile: () => ({ apiOrigin: ORIGIN }) as never,
    authorized: (call) => call('alice-token'),
    isSignedIn: () => true,
    scopeKey: () => 'dep:alice:org',
    selectedOrgId: () => 'another-org',
    activeWorkspaceId: () => 'another-ws',
    packaged: false,
    env: {},
    openDocument: async () => ({ ok: true, value: { path: '/w/a.docx' } }),
    openExternal: async () => undefined,
    editorPath: (sender) => (sender.id === 7 ? '/w/a.docx' : null),
    mindBinding: (path) =>
      path === '/w/a.docx' ? { workspaceId: WS, documentId: DOC, orgId: ORG } : null,
    accountKey: () => 'dep:alice',
    ...over,
  }
}

describe('who decides the document', () => {
  it('main does, from the path the asking view shows', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url)
      return json(200, { mind_document: true })
    })
    const fake = createGuardedFakeIpc({ shell: () => null, editors: new Set([7, 9]) })
    registerUniworkAskUni(fake.ipcMain, wiring())
    const editor = fromMainFrame(fakeView(7, EDITOR_URL))
    const forged = { documentId: OTHER_DOC, path: '/w/other.docx', orgId: 'x' }
    const made = (await fake.call(MIND_DOC_CHANNELS.attach, editor, forged)) as {
      ok: true
      grant: string
    }
    expect(made.ok).toBe(true)
    await fake.call(MIND_DOC_CHANNELS.request, editor, {
      ...forged,
      grant: made.grant,
      method: 'GET',
      path: '',
    })
    expect(urls).toEqual([`${ORIGIN}/api/v1/orgs/${ORG}/office/capabilities`, MOUNT])
    // a view that shows no bound file has no document, whatever it says
    const other = fromMainFrame(fakeView(9, EDITOR_URL))
    expect(await fake.call(MIND_DOC_CHANNELS.attach, other, forged)).toEqual({
      ok: false,
      code: 'local_file',
    })
    expect(urls).toHaveLength(2)
  })
})

describe('the account changes', () => {
  it('while an answer is on its way: the answer goes nowhere', async () => {
    const t = setup()
    const { sender, grant } = await attached(t.service)
    t.state.answer = () => {
      t.switchToBob()
      return json(200, { messages: ['alice only'] })
    }
    expect(await t.service.request(sender, { grant, method: 'GET', path: '' })).toEqual(OVER)
  })

  it('during a renewal before the first try: nothing is sent', async () => {
    const t = setup()
    const { sender, grant } = await attached(t.service)
    t.asked.length = 0
    t.state.beforeCall = t.switchToBob
    const call = { grant, method: 'POST', path: 'turns', body: '{"question":"q"}' }
    expect(await t.service.request(sender, call)).toEqual(OVER)
    expect(t.asked).toHaveLength(0)
  })

  it('while a stream renews the sign-in: no second try', async () => {
    const t = setup()
    const { sender, grant } = await attached(t.service)
    t.state.answer = () => json(401, {})
    t.state.onRenew = t.switchToBob
    t.service.stream(sender, { streamId: 's1', grant, path: EVENTS })
    await until(() => t.service.active() === 0 && sender.events.length > 0)
    expect(sender.events).toEqual([{ streamId: 's1', type: 'head', response: OVER }])
    expect(t.bobs()).toHaveLength(0)
  })

  it('a chunk that arrives after it is not delivered', async () => {
    const t = setup({ scopeCheckMs: 60_000 })
    const { sender, grant } = await attached(t.service)
    const stream = feed()
    t.state.answer = () => stream.response
    t.service.stream(sender, { streamId: 's1', grant, path: EVENTS })
    await until(() => sender.events.length === 1)
    t.switchToBob()
    stream.push('data: alice only\n\n')
    await until(() => sender.events.length === 2)
    expect(sender.events[1]).toMatchObject({ type: 'end', failed: true })
    expect(stream.state.cancelled).toBe(true)
  })

  it('signing out ends a running stream', async () => {
    const t = setup()
    const { sender, grant } = await attached(t.service)
    const stream = feed()
    t.state.answer = () => stream.response
    t.service.stream(sender, { streamId: 's1', grant, path: EVENTS })
    await until(() => sender.events.length === 1)
    t.state.signedIn = false
    t.state.account = null
    await until(() => stream.state.cancelled && t.service.active() === 0)
    expect(sender.events.map((e) => e.type)).toEqual(['head', 'end'])
  })

  it('while a panel is being opened: no grant, and no call on the new token', async () => {
    const t = setup()
    t.state.capabilities = () => {
      t.switchToBob()
      return json(200, { mind_document: true })
    }
    expect(await t.service.attach(view())).toEqual(OVER)

    const renewing = setup()
    renewing.state.capabilities = () => json(401, {})
    renewing.state.onRenew = renewing.switchToBob
    expect(await renewing.service.attach(view())).toEqual(OVER)
    expect(renewing.bobs()).toHaveLength(0)
  })

  it('while a closing view gives its place back: no release on the new token', async () => {
    const t = setup()
    const { sender, grant } = await attached(t.service)
    t.state.answer = () => json(200, { epoch: 3 })
    const body = '{"action":"take","place_key":"p1"}'
    await t.service.request(sender, { grant, method: 'POST', path: 'place', body })
    t.asked.length = 0
    t.state.answer = () => json(401, {})
    t.state.onRenew = t.switchToBob
    sender.destroy()
    await settle()
    expect(t.asked).toHaveLength(1)
    expect(t.bobs()).toHaveLength(0)
  })

  it('one view stream is never told to another view', async () => {
    const t = setup()
    const a = await attached(t.service, view(7))
    const b = await attached(t.service, view(8))
    const stream = feed()
    t.state.answer = () => stream.response
    t.service.stream(a.sender, { streamId: 's1', grant: a.grant, path: EVENTS })
    stream.push('data: x\n\n')
    await until(() => a.sender.events.length === 2)
    expect(b.sender.events).toEqual([])
  })
})

describe('the token stays in main', () => {
  it('is in no answer, no event and no log, also when a failure quotes it', async () => {
    const logged: unknown[] = []
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args))
    }
    const t = setup()
    const { sender, grant } = await attached(t.service)
    const seen: unknown[] = []
    const quoted = 'Bearer alice-token'
    const failures: Array<() => Response> = [
      () => json(400, { error: { code: 'invalid', message: quoted, fields: { q: quoted } } }),
      () => json(401, { error: { code: 'unauthorized', message: quoted } }),
      () => json(500, { message: quoted }),
      () => new Response(null, { status: 302, headers: { Location: 'https://evil.test/' } }),
      () => {
        throw new TypeError(`fetch failed ${quoted}`)
      },
    ]
    for (const [i, fail] of failures.entries()) {
      t.state.answer = fail
      seen.push(await t.service.request(sender, { grant, method: 'GET', path: '' }))
      t.service.stream(sender, { streamId: `s${i}`, grant, path: EVENTS })
      await until(() => sender.events.length === i + 1)
    }
    expect(JSON.stringify([seen, sender.events, logged])).not.toContain('alice-token')
    // the bearer goes to the deployment's API alone, and follows no redirect
    for (const call of t.asked) {
      expect(call.url.startsWith(`${ORIGIN}/api/v1/`)).toBe(true)
      expect(call.redirect).toBe('error')
    }
  })
})
