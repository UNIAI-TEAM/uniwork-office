import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiStreamRequest } from '@genoffice/ai-provider'
import { defaultAiSettings } from '@genoffice/ai-provider'
import { MIND_DOC_CHANNELS, createMindDocBridge } from '@genoffice/ai-provider/askuni'
import { createAppMindHost } from '../../../packages/ui/src/mind-document/app-host'
import { registerUniworkAskUni, type UniworkAskUniWiring } from '../src/main/uniwork-askuni/index'
import type { MindLocal } from '../src/main/uniwork-askuni/mind-local-target'
import type { MindDocBinding } from '../src/main/uniwork-askuni/mind-document-target'
import {
  createUniworkAiChatTransport,
  createUniworkAiStreams,
} from '../src/main/uniwork-auth/ai-chat'
import type { DeploymentProfile } from '../src/main/uniwork-auth/deployment'
import {
  EDITOR_URL,
  createGuardedFakeIpc,
  fakeView,
  fromMainFrame,
} from './uniwork-askuni-guard-fixture'

/**
 * UNI-3062 review: what Mind on a local file may not reach. No path of this computer leaves it, a
 * token put back changes nothing of a document, a local chat stays with its account, workspace,
 * window and file, and main alone names the workspace and the file. The harness is the one of
 * `uniwork-mind-local.test.ts`, with more of the app's side open to the test.
 */

const ORIGIN = 'https://uniwork.test'
const ORG = '01J8ORG0000000000000000001'
const WS = '01J8WS00000000000000000001'
const WS2 = '01J8WS00000000000000000002'
const DOC = '01J8DOC0000000000000000001'
const PROFILE: DeploymentProfile = {
  deploymentId: 'dep',
  apiOrigin: ORIGIN,
  clientId: 'uniwork-office',
  channel: 'stable',
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

interface Asked {
  method: string
  /** under the origin and `/api/v1` */
  path: string
  token: string
  body?: Record<string, unknown>
}

interface Chat {
  owner: string
  workspace: string
  questions: string[]
}

function fakeServer() {
  const asked: Asked[] = []
  const chats = new Map<string, Chat>()
  /** document id -> the chat bound to it */
  const documents = new Map<string, string>()
  const turns = new Map<string, unknown>()
  const state = {
    capabilities: { mind_document: true, mind_local: true } as Record<string, unknown>,
    /** what the document's take answers instead of binding */
    documentTake: null as number | null,
    /** what a turn's event stream and its results route answer with */
    events: null as (() => Response) | null,
    results: null as (() => unknown) | null,
    /** a turn's start is answered only once this has settled */
    hold: null as Promise<void> | null,
  }

  const panel = (id: string | null) => {
    const chat = id ? chats.get(id)! : null
    return {
      conversation: id ? { id, title: chat!.questions[0] } : null,
      messages: (chat?.questions ?? []).map((content, i) => ({
        id: `${id}-m${i}`,
        role: 'user',
        content,
        created_at: '2027-01-01T00:00:00Z',
      })),
      has_more: false,
      can_edit: true,
      mode: 'ask',
      ceiling: 'auto',
    }
  }

  async function fetch(url: string, init: RequestInit): Promise<Response> {
    const at = new URL(url)
    const path = at.pathname.replace('/api/v1', '')
    const token = String((init.headers as Record<string, string>).Authorization).slice(7)
    const body =
      init.body instanceof Blob
        ? (JSON.parse(await init.body.text()) as Record<string, unknown>)
        : undefined
    asked.push({
      method: init.method ?? 'GET',
      path: path + at.search,
      token,
      ...(body ? { body } : {}),
    })
    if (path === `/orgs/${ORG}/workspaces`) {
      return json(200, {
        workspaces: [
          { id: WS, name: 'Team', organization_id: ORG },
          { id: WS2, name: 'Finance', organization_id: ORG },
        ],
      })
    }
    if (path === `/orgs/${ORG}/office/capabilities`) return json(200, state.capabilities)

    const doc = /^\/documents\/([^/]+)\/mind(\/.*)?$/.exec(path)
    if (doc) {
      const [, documentId, rest] = doc
      if (rest === '/place' && body?.action === 'take') {
        if (state.documentTake !== null) return json(state.documentTake, { code: 'mind_disabled' })
        documents.set(documentId!, String(body.conversation_id))
        return json(200, { conversation_id: body.conversation_id, epoch: 1 })
      }
      return json(200, panel(documents.get(documentId!) ?? null))
    }

    const local = /^\/workspaces\/([^/]+)\/ai\/mind-local(\/.*)?$/.exec(path)
    if (!local) return json(404, { code: 'not_found' })
    const [, workspace, rest = ''] = local
    const mine = (id: unknown): boolean => {
      const chat = chats.get(String(id))
      return chat?.owner === token && chat.workspace === workspace
    }
    const gone = (): Response => json(404, { code: 'not_found' })
    if (rest === '') {
      const id = at.searchParams.get('conversation_id')
      return id !== null && !mine(id) ? gone() : json(200, panel(id))
    }
    if (rest === '/turns') {
      if (state.hold) await state.hold
      const key = `${token} ${String(body!.request_key)}`
      if (turns.has(key)) return json(200, turns.get(key))
      let id = body!.conversation_id as string | undefined
      if (id !== undefined && !mine(id)) return gone()
      if (id === undefined) {
        id = `c${chats.size + 1}`
        chats.set(id, { owner: token, workspace: workspace!, questions: [] })
      }
      chats.get(id)!.questions.push(String(body!.question))
      const turn = {
        turn_id: `t${turns.size + 1}`,
        conversation_id: id,
        state: 'running',
        epoch: 1,
        segment: 0,
      }
      turns.set(key, turn)
      return json(200, turn)
    }
    if (rest === '/place') {
      if (body!.conversation_id !== undefined && !mine(body!.conversation_id)) return gone()
      return json(200, { conversation_id: body!.conversation_id, epoch: 2 })
    }
    if (rest.endsWith('/stop')) return new Response(null, { status: 204 })
    if (rest.endsWith('/events') && state.events) return state.events()
    if (rest.endsWith('/results') && state.results) return json(200, state.results())
    return json(200, { turn_id: 't1', conversation_id: 'c1', state: 'running', segment: 1 })
  }

  return {
    asked,
    chats,
    documents,
    state,
    fetch,
    local: () => asked.filter((a) => a.path.includes('/mind-local')),
  }
}

let dir: string
let server: ReturnType<typeof fakeServer>
const views: ReturnType<typeof fakeView>[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mind-local-'))
  server = fakeServer()
  vi.stubGlobal('fetch', server.fetch)
})
afterEach(() => {
  for (const view of views.splice(0)) view.destroy()
  vi.unstubAllGlobals()
  rmSync(dir, { recursive: true, force: true })
})

/** one run of the app: what a restart makes anew, over the same files on disk */
function app(options: { folders?: string[]; file?: string } = {}) {
  const state = {
    account: 'alice',
    chosen: WS as string | null,
    /** what each editor view shows */
    shown: new Map<number, { kind: string; filePath?: string }>(),
    bindings: new Map<string, MindDocBinding>(),
  }
  const fake = createGuardedFakeIpc({ shell: () => null, editors: new Set([7, 8]) })
  let local!: Pick<MindLocal, 'fileMoved' | 'savedAs' | 'uploaded'>
  const wiring: UniworkAskUniWiring = {
    profile: () => PROFILE,
    authorized: (call) => call(state.account),
    isSignedIn: () => true,
    scopeKey: () => `dep:${state.account}:${ORG}`,
    selectedOrgId: () => ORG,
    activeWorkspaceId: () => state.chosen,
    packaged: true,
    env: {},
    openDocument: async () => ({ ok: false }) as never,
    openExternal: async () => undefined,
    accountKey: () => `dep:${state.account}`,
    editorPath: (sender) => state.shown.get(sender.id)?.filePath ?? null,
    editorView: (sender) => state.shown.get(sender.id) ?? null,
    mindBinding: (path) => state.bindings.get(path) ?? null,
    mindLocalFile: () => options.file ?? join(dir, 'uniwork-mind-local.json'),
    mindFolders: () => options.folders ?? [],
    onMindLocal: (made) => (local = made),
  }
  registerUniworkAskUni(fake.ipcMain, wiring)

  /** the editor view `id`, showing `filePath`, and the host its panel is made with */
  function editor(filePath: string | undefined, id = 7) {
    state.shown.set(id, { kind: 'docs', ...(filePath ? { filePath } : {}) })
    const view = fakeView(id, EDITOR_URL)
    views.push(view)
    const listeners = new Set<(event: unknown, payload: unknown) => void>()
    view.send = (_channel, ev) => void listeners.forEach((listener) => listener({}, ev))
    const bridge = createMindDocBridge({
      invoke: (channel, ...args) => fake.call(channel, fromMainFrame(view), ...args),
      on: (_c, listener) => void listeners.add(listener),
      removeListener: (_c, listener) => void listeners.delete(listener),
    })
    const host = createAppMindHost(bridge)
    const ask = (question: string, extra: Record<string, unknown> = {}) =>
      host.routes.start({
        request_key: `k-${question}`,
        place_key: 'p1',
        question,
        ...extra,
      } as never)
    return {
      view,
      bridge,
      host,
      ask,
      /** what a renderer could send on the channel, past the panel's own host */
      raw: (channel: string, ...args: unknown[]) =>
        fake.call(channel, fromMainFrame(view), ...args),
      /** the same view goes on with another path, as the renderer's new host does */
      renamed: (next: string) => state.shown.set(id, { kind: 'docs', filePath: next }),
      attach: () => fake.call(MIND_DOC_CHANNELS.attach, fromMainFrame(view)),
    }
  }
  return { state, editor, local: () => local }
}

const file = (name = 'report.docx'): string => {
  const path = join(dir, name)
  writeFileSync(path, 'x')
  return path
}
const kept = (): { rows: unknown[]; moves: unknown[] } => {
  try {
    return JSON.parse(readFileSync(join(dir, 'uniwork-mind-local.json'), 'utf8'))
  } catch {
    return { rows: [], moves: [] }
  }
}

/** the server says back what the editor sent as the first result, as Mind writing it would */
function echo(): void {
  server.state.results = () => {
    const sent = server.local().at(-1)!.body as { results: { content: string }[] }
    return {
      turn_id: 't1',
      conversation_id: 'c1',
      state: 'running',
      segment: 1,
      said: sent.results[0]!.content,
    }
  }
}

const everythingSent = (): string => JSON.stringify(server.asked.map((a) => [a.path, a.body]))

/** a start the server does not answer until `answer` is called */
function holdStarts() {
  let answer!: () => void
  server.state.hold = new Promise<void>((resolve) => (answer = resolve))
  return () => {
    server.state.hold = null
    answer()
  }
}
const startReachedServer = () =>
  vi.waitFor(() => expect(server.local().some((a) => a.path.endsWith('/turns'))).toBe(true))

describe('no path of this computer leaves it', () => {
  it("takes the open file's folder and the app's folders out of every field, spaces and all", async () => {
    const folder = join(dir, 'Khach Hang Acme')
    mkdirSync(folder)
    const path = join(folder, 'bao cao.docx')
    writeFileSync(path, 'x')
    const saves = '/srv/data/Cong Ty ABC'
    const { host, ask, raw, attach } = app({ folders: [saves] }).editor(path)
    await host.open()
    const both = `${folder} and ${saves}`
    await ask('one', {
      request_key: `k ${both}`,
      place_key: `p ${both}`,
      question: `look in ${both} now`,
      context: both,
      model: both,
      effort: both,
      locale: both,
      tools: [{ type: 'function', function: { name: both, description: both } }],
      skills: [{ name: both, text: both }],
      file_names: [`${folder}/x y.pdf`],
    })
    await host.routes.results('t1', 1, [{ tool_call_id: both, content: both }])
    await host.take(`p ${both}`, 'c1')
    const { grant } = (await attach()) as { grant: string }
    await raw(MIND_DOC_CHANNELS.request, {
      grant,
      method: 'PUT',
      path: 'mode',
      body: JSON.stringify({ mode: both }),
    })
    const sent = everythingSent()
    for (const word of ['Khach', 'Acme', 'Cong Ty', 'ABC', 'bao cao']) {
      expect(sent, word).not.toContain(word)
    }
    // the start, the results, the take and the mode all reached the server
    const routes = server.local().map((a) => a.path.replace(/^.*\/ai\/mind-local/, ''))
    for (const route of ['/turns', '/turns/t1/results', '/place', '/mode']) {
      expect(routes).toContain(route)
    }
  })

  it('a chat map that cannot be written logs no path and answers none', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const blocked = join(file('a file, not a folder'), 'uniwork-mind-local.json')
    const path = file()
    const { host, ask } = app({ file: blocked }).editor(path)
    await host.open()
    const answer = await ask('one')
    expect(warn).toHaveBeenCalledWith('[mind] could not keep the chats of local files')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('mind-local-')
    expect(JSON.stringify(answer)).not.toContain('mind-local-')
    warn.mockRestore()
  })

  it('the long writer takes a file under the home folder out whole, spaces and all', async () => {
    const calls: string[] = []
    const transport = createUniworkAiChatTransport({
      profile: () => PROFILE,
      authorized: async (call) => call('alice'),
      fetch: async (_url, init) => {
        calls.push(String(init.body))
        return new Response('data: [DONE]\n\n', {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      },
    })
    const streams = createUniworkAiStreams({
      transport: () => transport,
      scope: () => ({ ok: true, scope: { kind: 'org', orgId: ORG, format: 'html' }, orgId: ORG }),
      available: async () => true,
      toolPolicy: () => ({ cloudTools: false }),
    })
    const request: AiStreamRequest = {
      requestId: 'w1',
      sessionId: 's1',
      settings: { ...defaultAiSettings(), provider: 'uniwork' },
      system: 'not sent',
      messages: [],
      tools: [],
      purpose: 'one-shot',
      writer: {
        kind: 'docs.write_document',
        mindTurn: 't1',
        input: { plan: `from ${join(homedir(), 'Acme Holdings Ltd', 'plan.docx')} now` },
      },
    }
    await streams.run({
      senderId: 7,
      request,
      send: () => undefined,
      signal: new AbortController().signal,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).not.toContain('Acme')
    expect(calls[0]).toMatch(/from \[path-[0-9a-f]{8}\] now/)
  })
})

describe('a token put back changes nothing of the document', () => {
  it('paths however they are written come back exactly', async () => {
    const { host, ask } = app().editor(file())
    await host.open()
    await ask('one')
    echo()
    for (const content of [
      'Add C:\\tools\\bin to PATH, then "D:\\Clients\\O\'Brien & Co" and \\\\nas01\\Acme\\t.',
      'file:///C:/Users/anna/Acme/logo.png\n~/Documents/acme/a.docx\n%TEMP%\\x.tmp',
      'permission denied means this: "and/or" and /etc/hosts',
    ]) {
      const answered = await host.routes.results('t1', 1, [{ tool_call_id: 'a', content }])
      expect(answered).toMatchObject({ said: content })
    }
  })

  it('a value of a JSON result that Mind writes back is the value that was read', async () => {
    const { host, ask } = app().editor(file())
    await host.open()
    await ask('one')
    // the values Mind reads, each written back on its own, as a tool call's input holds them
    server.state.results = () => {
      const sent = server.local().at(-1)!.body as { results: { content: string }[] }
      const wrote: unknown = JSON.parse(sent.results[0]!.content)
      return { turn_id: 't1', conversation_id: 'c1', state: 'running', segment: 1, wrote }
    }
    const read = { A1: 'C:\\tools\\bin', 'C:\\keys\\stay': ['/home/anna/x y.csv'] }
    const answered = await host.routes.results('t1', 1, [
      { tool_call_id: 'a', content: JSON.stringify(read, null, 2) },
    ])
    expect(answered).toMatchObject({ wrote: read })
    expect(JSON.stringify(server.local().at(-1)!.body)).not.toContain('tools')
  })

  it("a document's own words that look like a token stay as they are", async () => {
    const { host, ask } = app().editor(file())
    await host.open()
    await ask('one')
    echo()
    const content = 'see [path-00000000] and [path-zz] and [pa'
    await expect(
      host.routes.results('t1', 1, [{ tool_call_id: 'a', content }]),
    ).resolves.toMatchObject({ said: content })
    expect(server.local().at(-1)!.body).toMatchObject({ results: [{ content }] })
  })
})

describe('a local chat stays with its account, workspace, window and file', () => {
  it.each([
    ['the account', (state: { account: string }) => (state.account = 'bob')],
    ['the workspace', (state: { chosen: string | null }) => (state.chosen = WS2)],
  ])('%s changing while a turn starts keeps the chat where it began', async (_name, change) => {
    const path = file()
    const run = app()
    const one = run.editor(path)
    await one.host.open()
    const answer = holdStarts()
    const started = one.ask('one')
    const refused = expect(started).rejects.toMatchObject({ code: 'mind_turn_over' })
    await startReachedServer()
    change(run.state)
    answer()
    await refused
    expect(kept().rows).toMatchObject([
      { userId: 'dep:alice', workspaceId: WS, conversationId: 'c1' },
    ])
    await expect(run.editor(path).host.open()).resolves.toMatchObject({ conversation: null })
  })

  it("a chat not saved yet is its window's and its account's alone, also at the first save", async () => {
    const run = app()
    const mine = run.editor(undefined, 7)
    await mine.host.open()
    await mine.ask('one')
    await expect(run.editor(undefined, 8).host.open()).resolves.toMatchObject({
      conversation: null,
    })

    // the first save is seen while another account is signed in
    run.state.account = 'bob'
    const path = file('saved later.docx')
    run.local().savedAs({ id: 7 }, path)
    mine.renamed(path)
    await expect(run.editor(path).host.open()).resolves.toMatchObject({ conversation: null })
    expect(kept().rows).toMatchObject([{ userId: 'dep:alice', conversationId: 'c1' }])
    run.state.account = 'alice'
    await expect(run.editor(path).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
  })

  it("an upload moves only the uploading account's chat", async () => {
    const path = file()
    const run = app()
    const one = run.editor(path)
    await one.host.open()
    await one.ask('one')
    run.local().uploaded('dep:bob', path, DOC)
    expect(kept().moves).toEqual([])

    run.local().uploaded('dep:alice', path, DOC)
    run.state.bindings.set(path, { workspaceId: WS, documentId: DOC, orgId: ORG })
    run.state.account = 'bob'
    await run.editor(path).host.open()
    expect(server.asked.filter((a) => a.path.endsWith('/mind/place'))).toEqual([])
    expect(kept().moves).toHaveLength(1)
  })

  it('a chat the server refuses leaves the chat of the file in place', async () => {
    server.chats.set('bobs', { owner: 'bob', workspace: WS, questions: ['theirs'] })
    server.chats.set('other', { owner: 'alice', workspace: WS2, questions: ['finance'] })
    const path = file()
    const { host, ask } = app().editor(path)
    await host.open()
    await ask('one')
    for (const id of ['bobs', 'other']) {
      await expect(host.take('p9', id)).rejects.toMatchObject({ code: 'not_found' })
    }
    // the file's own: the third chat this server has
    expect(kept().rows).toMatchObject([{ conversationId: 'c3' }])
  })
})

describe('main alone names the workspace and the file', () => {
  it('reads nothing of a workspace, a file or a conversation out of what the editor sends', async () => {
    const path = file()
    const run = app()
    const one = run.editor(path)
    await one.host.open()
    await one.ask('one', {
      workspace_id: WS2,
      workspaceId: WS2,
      path: 'elsewhere',
      file_key: 'elsewhere',
      module: 'sheets',
      conversation_id: 'named-by-the-editor',
    })
    const sent = server.local().at(-1)!
    expect(sent.path).toBe(`/workspaces/${WS}/ai/mind-local/turns`)
    expect(sent.body).toMatchObject({ module: 'docs' })
    for (const key of ['workspace_id', 'workspaceId', 'path', 'file_key', 'conversation_id']) {
      expect(sent.body).not.toHaveProperty(key)
    }

    const grant = ((await one.attach()) as { grant: string }).grant
    const before = server.asked.length
    for (const route of [`../${WS2}/ai/mind-local`, `/workspaces/${WS2}/ai/mind-local`, '?x=1']) {
      await expect(
        one.raw(MIND_DOC_CHANNELS.request, { grant, method: 'GET', path: route }),
      ).resolves.toMatchObject({ ok: false })
    }
    // another window has no use of this window's grant
    await expect(
      run.editor(file('b.docx'), 8).raw(MIND_DOC_CHANNELS.request, {
        grant,
        method: 'GET',
        path: '',
      }),
    ).resolves.toMatchObject({ ok: false, code: 'mind_turn_over' })
    expect(server.asked.slice(before).filter((a) => a.path.includes('/mind-local'))).toEqual([])
  })

  it("a stored pick that is not one of the account's workspaces is never sent to", async () => {
    const run = app()
    run.state.chosen = '01J8WSSOMEONEELSE000000001'
    const one = run.editor(file())
    await one.host.open()
    expect(one.host.workspace).toBe('Team')
    await one.ask('one')
    expect(everythingSent()).not.toContain('SOMEONEELSE')
  })
})
