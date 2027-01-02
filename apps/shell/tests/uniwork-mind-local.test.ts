import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIND_DOC_CHANNELS, createMindDocBridge } from '@genoffice/ai-provider/askuni'
import { createAppMindHost } from '../../../packages/ui/src/mind-document/app-host'
import { registerUniworkAskUni, type UniworkAskUniWiring } from '../src/main/uniwork-askuni/index'
import { scrubPaths, scrubValue } from '../src/main/uniwork-askuni/mind-local-scrub'
import type { MindLocal } from '../src/main/uniwork-askuni/mind-local-target'
import type { MindDocBinding } from '../src/main/uniwork-askuni/mind-document-target'
import type { DeploymentProfile } from '../src/main/uniwork-auth/deployment'
import {
  EDITOR_URL,
  createGuardedFakeIpc,
  fakeView,
  fromMainFrame,
} from './uniwork-askuni-guard-fixture'

/**
 * UNI-3062: Mind on a file that lies only on the person's computer, through the real registration:
 * the preload's bridge, main, the map kept on disk and a fake server of the `mind-local` routes.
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
function app() {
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
    mindLocalFile: () => join(dir, 'uniwork-mind-local.json'),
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

describe('Mind on a local file in the app', () => {
  it('a local file keeps its conversation after a restart', async () => {
    const path = file()
    const first = app().editor(path)
    await expect(first.host.open()).resolves.toMatchObject({ conversation: null })
    expect(first.host.workspace).toBe('Team')
    await expect(first.ask('one')).resolves.toMatchObject({ conversation_id: 'c1' })
    expect(server.local().at(-1)!.body).toMatchObject({ module: 'docs', question: 'one' })
    expect(server.local().at(-1)!.body).not.toHaveProperty('conversation_id')

    const again = app().editor(path)
    await expect(again.host.open()).resolves.toMatchObject({ conversation: { id: 'c1' } })
    expect(server.local().at(-1)!.path).toBe(`/workspaces/${WS}/ai/mind-local?conversation_id=c1`)
    await again.host.take('p2', 'c1')
    await again.ask('two')
    expect(server.local().at(-1)!.body).toMatchObject({ conversation_id: 'c1' })
    expect(server.chats.get('c1')!.questions).toEqual(['one', 'two'])
    await again.host.release('p2', 2)
    expect(server.local().at(-1)!.body).toEqual({
      action: 'release',
      place_key: 'p2',
      epoch: 2,
      conversation_id: 'c1',
    })
    // the server is never told the file
    expect(JSON.stringify(server.asked)).not.toContain('report.docx')
  })

  it('a new conversation replaces the saved one, and a picked one does too', async () => {
    const path = file()
    const { host, ask } = app().editor(path)
    await host.open()
    await ask('one')
    await ask('two', { new_conversation: true })
    expect(server.local().at(-1)!.body).not.toHaveProperty('conversation_id')
    await expect(host.open()).resolves.toMatchObject({ conversation: { id: 'c2' } })
    await host.take('p1', 'c1')
    await expect(host.open()).resolves.toMatchObject({ conversation: { id: 'c1' } })
  })

  it('another account sees none of it', async () => {
    const path = file()
    const run = app()
    const alice = run.editor(path)
    await alice.host.open()
    await alice.ask('mine')

    run.state.account = 'bob'
    // the panel that was alice's sends nothing under bob
    await expect(alice.ask('late')).rejects.toMatchObject({ code: 'mind_turn_over' })
    const bob = run.editor(path)
    await expect(bob.host.open()).resolves.toMatchObject({ conversation: null, messages: [] })
    await bob.ask('theirs')
    const asBob = server.local().filter((a) => a.token === 'bob')
    expect(JSON.stringify(asBob)).not.toContain('c1')
    expect(JSON.stringify(asBob)).not.toContain('late')

    run.state.account = 'alice'
    await expect(run.editor(path).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
  })

  it('web to app continues the same chat', async () => {
    const path = file()
    server.chats.set('web', { owner: 'alice', workspace: WS, questions: ['asked on the web'] })
    server.documents.set(DOC, 'web')
    const run = app()
    run.state.bindings.set(path, { workspaceId: WS, documentId: DOC, orgId: ORG })
    const { host } = run.editor(path)
    await expect(host.open()).resolves.toMatchObject({
      conversation: { id: 'web' },
      messages: [{ content: 'asked on the web' }],
    })
    expect(host.workspace).toBeUndefined()
    expect(server.asked.at(-1)!.path).toBe(`/documents/${DOC}/mind`)
    expect(server.local()).toHaveLength(0)
  })

  it('a file not saved yet has a panel, and its first save keeps the conversation', async () => {
    const run = app()
    const unsaved = run.editor(undefined)
    await expect(unsaved.host.open()).resolves.toMatchObject({ conversation: null })
    await unsaved.ask('draft')
    await expect(unsaved.host.open()).resolves.toMatchObject({ conversation: { id: 'c1' } })
    expect(kept().rows).toEqual([])

    const path = file('first save.docx')
    run.local().savedAs({ id: 7 }, path)
    unsaved.renamed(path)
    // the panel of before still reaches its turn, and the new panel of the path has the chat
    await expect(unsaved.host.routes.stop('t1')).resolves.toBeUndefined()
    await expect(run.editor(path).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
    await expect(app().editor(path).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
  })

  it('a first save and a rename keep the document a panel is of, another file does not', async () => {
    const run = app()
    const unsaved = run.editor(undefined)
    await unsaved.host.open()
    await unsaved.ask('draft')

    const path = file('saved.docx')
    run.local().savedAs({ id: 7 }, path)
    unsaved.renamed(path)
    await expect(unsaved.host.sameDocument()).resolves.toBe(true)
    const next = file('renamed.docx')
    run.local().fileMoved(path, next)
    unsaved.renamed(next)
    await expect(unsaved.host.sameDocument()).resolves.toBe(true)
    // the host of before still asks, in the chat it has
    await expect(unsaved.host.open()).resolves.toMatchObject({ conversation: { id: 'c1' } })

    // one written just now, by another editor, is no more this document than an old one
    unsaved.renamed(file('another.docx'))
    await expect(unsaved.host.sameDocument()).resolves.toBe(false)
  })

  it('Save As keeps the chat under the new name, and the old file keeps it too', async () => {
    const run = app()
    const old = file('before.docx')
    const tab = run.editor(old)
    await tab.host.open()
    await tab.ask('draft')

    const copy = file('after.docx')
    run.local().savedAs({ id: 7 }, copy)
    tab.renamed(copy)
    await expect(tab.host.sameDocument()).resolves.toBe(true)
    const chat = { conversation: { id: 'c1' } }
    await expect(tab.host.open()).resolves.toMatchObject(chat)
    await expect(app().editor(copy).host.open()).resolves.toMatchObject(chat)
    await expect(app().editor(old).host.open()).resolves.toMatchObject(chat)
  })

  it('a file written over by Save As loses the chat it had', async () => {
    const run = app()
    const over = file('written over.docx')
    const first = run.editor(over)
    await first.host.open()
    await first.ask('about the file written over')

    const tab = run.editor(file('never asked about.docx'))
    await tab.host.open()
    run.local().savedAs({ id: 7 }, over)
    tab.renamed(over)
    await expect(app().editor(over).host.open()).resolves.toMatchObject({ conversation: null })
  })

  it('a copy saved to a tab of its own takes the chat, and the first tab stays', async () => {
    const run = app()
    const old = file('kept.pdf')
    const tab = run.editor(old)
    await tab.host.open()
    await tab.ask('draft')

    const copy = file('copy.pdf')
    run.local().savedAs({ id: 7 }, copy, true)
    await expect(tab.host.sameDocument()).resolves.toBe(true)
    await expect(app().editor(copy).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
  })

  it('a blank workbook in its temporary file is not saved yet either', async () => {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(dir, 'genoffice-imports'))
    const staged = file(join('genoffice-imports', 'Book.xlsx'))
    const run = app()
    const blank = run.editor(staged)
    await blank.host.open()
    await blank.ask('fill it')
    expect(kept().rows).toEqual([])
    const path = file('Book.xlsx')
    run.local().savedAs({ id: 7 }, path)
    blank.renamed(path)
    await expect(run.editor(path).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
  })

  it('a blank workbook saved straight to UniWork takes its chat along', async () => {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(dir, 'genoffice-imports'))
    const staged = file(join('genoffice-imports', 'Book.xlsx'))
    const run = app()
    const blank = run.editor(staged)
    await blank.host.open()
    await blank.ask('fill it')
    run.local().uploaded('dep:alice', staged, DOC)
    const copy = file('Book.xlsx')
    run.state.bindings.set(copy, { workspaceId: WS, documentId: DOC, orgId: ORG })
    await expect(run.editor(copy).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
    expect(kept()).toMatchObject({ rows: [], moves: [] })
  })

  it('a file opened into an unsaved tab does not take its chat, however new it is', async () => {
    const run = app()
    const unsaved = run.editor(undefined)
    await unsaved.host.open()
    await unsaved.ask('of the blank page')
    // written after the chat began, as another program's save would be
    const path = file('just written.docx')
    await expect(run.editor(path).host.open()).resolves.toMatchObject({ conversation: null })
    expect(kept().rows).toEqual([])
  })

  it('a renamed file and a renamed folder keep their chats', async () => {
    const path = file()
    const run = app()
    const one = run.editor(path)
    await one.host.open()
    await one.ask('one')
    const next = join(dir, 'renamed.docx')
    renameSync(path, next)
    run.local().fileMoved(path, next)
    one.renamed(next)
    await expect(one.host.routes.stop('t1')).resolves.toBeUndefined()
    await expect(app().editor(next).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
    const elsewhere = join(`${dir}-moved`, 'renamed.docx')
    run.local().fileMoved(dir, `${dir}-moved`)
    await expect(app().editor(elsewhere).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
  })

  it('a chat that is gone starts over', async () => {
    const path = file()
    const { host, ask } = app().editor(path)
    await host.open()
    await ask('one')
    server.chats.delete('c1')
    await expect(ask('two')).resolves.toMatchObject({ conversation_id: 'c1' })
    expect(server.local().at(-2)!.body).toMatchObject({ conversation_id: 'c1' })
    expect(server.local().at(-1)!.body).not.toHaveProperty('conversation_id')

    server.chats.clear()
    await expect(host.open()).resolves.toMatchObject({ conversation: null })
    expect(server.local().at(-1)!.path).toBe(`/workspaces/${WS}/ai/mind-local`)
    expect(kept().rows).toEqual([])
  })

  it('another workspace shows its own chat; only a running turn is still stopped in the old one', async () => {
    const path = file()
    const run = app()
    const one = run.editor(path)
    await one.host.open()
    await one.ask('in team')
    await expect(one.host.movedWorkspace()).resolves.toBe(false)

    run.state.chosen = WS2
    await expect(one.ask('late')).rejects.toMatchObject({ code: 'mind_turn_over' })
    await one.host.routes.stop('t1')
    expect(server.local().at(-1)!.path).toBe(`/workspaces/${WS}/ai/mind-local/turns/t1/stop`)
    await expect(one.host.movedWorkspace()).resolves.toBe(true)

    const two = run.editor(path)
    await expect(two.host.open()).resolves.toMatchObject({ conversation: null })
    expect(two.host.workspace).toBe('Finance')
    expect(server.local().at(-1)!.path).toBe(`/workspaces/${WS2}/ai/mind-local`)
    run.state.chosen = WS
    await expect(run.editor(path).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
  })

  it('asking again and again keeps one grant', async () => {
    const run = app()
    const one = run.editor(file())
    const grants = new Set<unknown>()
    for (let i = 0; i < 12; i++) grants.add(((await one.attach()) as { grant: string }).grant)
    expect(grants.size).toBe(1)
  })

  it('a server without mind_local shows the update line and is not asked', async () => {
    const path = file()
    for (const capabilities of [
      { mind_document: true },
      { mind_document: true, mind_local: false },
    ]) {
      server.state.capabilities = capabilities
      await expect(app().editor(path).host.open()).rejects.toMatchObject({
        code: 'update_required',
      })
    }
    expect(server.local()).toHaveLength(0)
  })

  it('no path or folder name leaves the computer', async () => {
    const path = file()
    const { host, ask } = app().editor(path)
    await host.open()
    const secrets = [dir, join(homedir(), 'Secret Client', 'plan.docx'), '/home/anna/Acme/x.txt']
    await ask(`open ${path} and ${secrets[1]}`, {
      context: `file:///C:/Users/anna/Acme/logo.png and ${secrets[2]}`,
      tools: [
        {
          type: 'function',
          function: {
            name: 'read',
            description: `reads ${path}`,
            parameters: { properties: { from: { default: secrets[1] } } },
          },
        },
      ],
      skills: [{ name: 'house', text: 'templates are in \\\\nas01\\Acme\\Templates' }],
      file_names: [join(dir, 'attached.pdf')],
      run_pending: true,
    })
    const sent = server.local().at(-1)!.body!
    expect(sent.file_names).toEqual(['attached.pdf'])
    expect(sent).not.toHaveProperty('run_pending')
    await host.routes.results('t1', 1, [
      { tool_call_id: 'a', content: `ENOENT: no such file or directory, open '${path}'` },
      { tool_call_id: 'b', content: "EACCES: permission denied, mkdir '/data/Acme'" },
    ])
    const out = JSON.stringify(server.local().map((a) => [a.path, a.body]))
    for (const word of ['Acme', 'anna', 'nas01', 'Secret', 'mind-local-', 'report.docx']) {
      expect(out.replaceAll('/ai/mind-local', ''), word).not.toContain(word)
    }
    expect(out).toContain('ENOENT: no such file or directory')
  })

  it("a path in the document's own words comes back whole when Mind writes it", async () => {
    const manual = 'Add C:\\tools\\bin to PATH.'
    const { host, ask } = app().editor(file())
    await host.open()
    await ask('fix the manual', { context: manual })
    const context = String(server.local().at(-1)!.body!.context)
    expect(context).toMatch(/^Add \[path-[0-9a-f]{8}\] to PATH\.$/)
    const token = /\[path-[0-9a-f]{8}\]/.exec(context)![0]

    // a tool result an editor wrote as JSON: the same path, the same token
    server.state.results = () => ({
      turn_id: 't1',
      conversation_id: 'c1',
      state: 'running',
      segment: 1,
      said: `write ${token}`,
    })
    const cell = JSON.stringify({ A1: 'C:\\tools\\bin' }, null, 1)
    const answered = await host.routes.results('t1', 1, [{ tool_call_id: 'a', content: cell }])
    expect(server.local().at(-1)!.body).toMatchObject({
      results: [{ content: cell.replace('C:\\\\tools\\\\bin', token) }],
    })
    expect(answered).toMatchObject({ said: 'write C:\\tools\\bin' })

    // the call that writes it, its frame cut by the network in the middle of the token
    const calls = [{ id: 'b', name: 'write', input: { text: `Add ${token} to PATH.` } }]
    const frames =
      `: ping\n\nid: 1\nevent: client_tools\ndata: ${JSON.stringify({ step: 1, calls })}\n\n` +
      `id: 2\nevent: step\ndata: {}\n\n`
    const cut = frames.indexOf(token) + 4
    server.state.events = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            const bytes = new TextEncoder()
            for (const piece of [
              frames.slice(0, cut),
              frames.slice(cut, cut + 5),
              frames.slice(cut + 5),
            ]) {
              controller.enqueue(bytes.encode(piece))
            }
            controller.close()
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      )
    const heard: unknown[] = []
    for await (const frame of host.routes.events('t1', 0, 0, new AbortController().signal)) {
      heard.push(frame.data)
    }
    expect(heard).toEqual([
      { step: 1, calls: [{ id: 'b', name: 'write', input: { text: manual } }] },
      {},
    ])
  })

  it('JSON that the document itself holds comes back character for character', async () => {
    const paragraph = '{"dir":"C:\\\\tools\\\\bin"}'
    const { host, ask } = app().editor(file())
    await host.open()
    await ask('keep it as it is', { context: paragraph })
    const context = String(server.local().at(-1)!.body!.context)
    expect(context).toMatch(/^\{"dir":"\[path-[0-9a-f]{8}\]"\}$/)

    // Mind writes back what it read: of the context, of the html read tool's envelope, whose one
    // level is the editor's, and of a read that numbers its paragraphs
    server.state.results = () => {
      const [envelope, numbered] = server.local().at(-1)!.body!.results as { content: string }[]
      return {
        turn_id: 't1',
        conversation_id: 'c1',
        state: 'running',
        segment: 1,
        wrote: [context, JSON.parse(envelope!.content).text, numbered!.content],
      }
    }
    const answer = await host.routes.results('t1', 1, [
      { tool_call_id: 'a', content: JSON.stringify({ text: paragraph }, null, 1) },
      { tool_call_id: 'b', content: `[1] ${paragraph}` },
    ])
    expect(answer).toMatchObject({ wrote: [paragraph, paragraph, `[1] ${paragraph}`] })
    expect(JSON.stringify(server.asked)).not.toContain('tools\\')
  })

  it('an uploaded file takes its chat to the document', async () => {
    const path = file()
    const run = app()
    const one = run.editor(path)
    await one.host.open()
    await one.ask('before the upload')
    run.local().uploaded('dep:alice', path, DOC)
    run.state.bindings.set(path, { workspaceId: WS, documentId: DOC, orgId: ORG })

    server.state.documentTake = 403
    await expect(run.editor(path).host.open()).resolves.toMatchObject({ conversation: null })
    expect(kept().moves).toHaveLength(1)

    server.state.documentTake = null
    await expect(run.editor(path).host.open()).resolves.toMatchObject({
      conversation: { id: 'c1' },
    })
    const take = server.asked.filter((a) => a.path === `/documents/${DOC}/mind/place`).at(-1)!
    expect(take.body).toMatchObject({ action: 'take', conversation_id: 'c1' })
    expect(take.body!.place_key).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
    expect(kept()).toMatchObject({ rows: [], moves: [] })
  })

  it('a document that cannot take the chat starts with its own', async () => {
    const path = file()
    const run = app()
    const one = run.editor(path)
    await one.host.open()
    await one.ask('one')
    run.local().uploaded('dep:alice', path, DOC)
    run.state.bindings.set(path, { workspaceId: WS, documentId: DOC, orgId: ORG })
    server.state.documentTake = 404
    await expect(run.editor(path).host.open()).resolves.toMatchObject({ conversation: null })
    expect(kept()).toMatchObject({ rows: [], moves: [] })
  })
})

describe('paths in what goes to Mind', () => {
  it('takes out paths however they are written', () => {
    const cases: Array<[string, string]> = [
      ['open C:\\Users\\An Nguyen\\My Files\\q4 report.docx now', 'open [path] now'],
      ['"C:\\\\Users\\\\an\\\\Client Folder"', '"[path]"'],
      ["'D:\\Clients\\O'Brien & Co'", "'[path]'"],
      ['see C:/work/acme/a.xlsx.', 'see [path].'],
      ['\\\\server\\share\\dept\\a.pdf', '[path]'],
      ['file:///home/an/a%20b/logo.png', '[path]'],
      ['in /home/an/clients/acme/a.md,', 'in [path],'],
      ['/Users/an/Library/Application Support/x.json', '[path]'],
      ['~/Documents/acme/a.docx', '[path]'],
      ['%USERPROFILE%\\Desktop\\a.docx', '[path]'],
      ['line\\n/tmp/acme/a.tmp', 'line\\n[path]'],
      ["EPERM: rename 'x\\y' -> 'z/w'", "EPERM: rename '[path]' -> '[path]'"],
      ['Open /opt/project/review.xlsx', 'Open [path]'],
    ]
    // the usual roots of a Linux or macOS desktop, and a drive as Git Bash or Cygwin writes it
    const absolute = [
      '/srv/share/a.docx',
      '/data/acme/a.docx',
      '/var/www/site/a.html',
      '/etc/hosts',
      '/usr/local/share/acme',
      '/bin/bash',
      '/sbin/init',
      '/lib/modules/a',
      '/lib64/ld.so',
      '/boot/grub/grub.cfg',
      '/dev/sda1',
      '/proc/1/environ',
      '/sys/class/net',
      '/snap/bin/acme',
      '/nix/store/acme',
      '/mnt/report.docx',
      '/media/anna/USB/a.docx',
      '/private/etc/hosts',
      '/Applications/Acme.app/Contents/a',
      '/Library/Acme/a.plist',
      '/System/Library/acme',
      '/Network/Servers/acme',
      '/c/Users/anna/a.docx',
      '/cygdrive/c/acme/a.docx',
    ]
    for (const path of absolute) cases.push([`open ${path} now`, 'open [path] now'])
    for (const [from, to] of cases) expect(scrubPaths(from), from).toBe(to)
  })

  it('leaves ordinary text with slashes alone', () => {
    for (const text of [
      'and/or, 24/7, km/h, 1/2, N/A',
      'https://example.com/home/an/page and http://host/tmp/x',
      '<a href="/media/logo.png">x</a> <a href="/home/about">y</a></p>',
      '// a comment\n/* another */',
      'Phụ lục A:\\nNội dung và/hoặc',
      '\\\\frac{a}{b} \\\\alpha\\\\beta',
      '=SUM(A1:B2)/C3',
      'File: summary/final',
      '<img src="/media/logo.png"> <a href="/library/books">z</a> <var>a</var>/<data>b</data>',
      './data/a.csv, src/lib/a.ts, /database/x, /optional/y and https://x.test/opt/z',
    ]) {
      expect(scrubPaths(text), text).toBe(text)
    }
  })

  it('takes out the known folders with whatever stands under them, and reads deep', () => {
    const known = ['/projects/files/Acme Co']
    expect(scrubValue({ a: ['at /projects/files/Acme Co/q 4.docx end'], n: 1 }, known)).toEqual({
      a: ['at [path] end'],
      n: 1,
    })
    expect(scrubPaths('/projects/files/Acme Cornwall', known)).toBe('/projects/files/Acme Cornwall')
  })
})
