/** Fixtures of the mind-document tests: a scripted server, a document view and an editor. */
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'
import type { MindEditorPort } from '@genoffice/agent-core'
import type { AskUniMessage } from '@genoffice/ai-provider/askuni'
import {
  FakeMindServer,
  clientTools,
  delta,
  done,
  frame,
  runFrame,
  type Follow,
} from '../../agent-core/tests/mind-fake-server'
import type { UniworkNotice } from '../src/ai-uniwork-composer/notice'
import { MindPanel, type MindPanelProps } from '../src/mind-document/MindPanel'
import { useMindSession, type MindSessionOptions } from '../src/mind-document/use-mind-session'
import type { MindDocumentHost, MindDocumentView } from '../src/mind-document/types'
import { mindText } from '../src/strings-mind-document'

export { clientTools, delta, done, frame, runFrame }

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

export const vt = (key: Parameters<typeof mindText>[1], params?: Record<string, string>) =>
  mindText('vi', key, params)

export function msg(
  id: string,
  role: 'user' | 'assistant',
  content: string,
  extra: Partial<AskUniMessage> = {},
): AskUniMessage {
  return { id, role, content, citations: [], createdAt: '2027-01-01T03:00:00Z', ...extra }
}

export const answer = (content: string, after?: Promise<void>): Follow => ({
  frames: [runFrame(1), done(2, content)],
  ...(after ? { after } : {}),
})

export function gate(): { promise: Promise<void>; open(): void } {
  let open = (): void => {}
  const promise = new Promise<void>((resolve) => (open = resolve))
  return { promise, open }
}

export function fakeHost(view: Partial<MindDocumentView> = {}, follows: Follow[] = []) {
  const server = new FakeMindServer(follows)
  const current: MindDocumentView = { conversation: null, messages: [], ...view }
  server.conversationId = current.conversation?.id ?? 'C1'
  const host = {
    routes: server,
    open: vi.fn(async () => structuredClone(current)),
    older: vi.fn(async () => ({ messages: [msg('old-1', 'user', 'câu cũ hơn')] })),
    take: vi.fn(async (_placeKey: string, _conversationId: string) => ({ epoch: 3 })),
    release: vi.fn(async (_placeKey: string, _epoch: number) => {}),
    recent: vi.fn(async () => [{ id: 'c2', title: 'Việc tuần này' }]),
    saveMode: vi.fn(async (_mode: string) => {}),
    feedback: {
      set: vi.fn(async () => ({ ok: true as const })),
      clear: vi.fn(async () => ({ ok: true as const })),
    },
  } satisfies MindDocumentHost
  return { host, server, view: current }
}

export function editor(changes = false): MindEditorPort<string> & { undone: string[] } {
  const undone: string[] = []
  return {
    undone,
    skill: {
      id: 'test',
      systemPrompt: '',
      tools: [{ name: 'add_column', description: 'Add', inputSchema: { type: 'object' } }],
      executeTool: () => ({ output: 'ok', summary: 'Đã thêm cột T12', mutated: changes }),
    },
    captureSnapshot: () => 'before',
    undo: (snapshot) => void undone.push(snapshot),
    describe: () => [{ where: 'Thêm cột' }],
    revision: () => 'as opened',
  }
}

type Extra = Omit<MindPanelProps, 'session'>

/** a confirmed Mind notice: nothing holds Send */
export const CONFIRMED: UniworkNotice = {
  status: null,
  disclosure: {
    ackKey: { account: 'a', org: 'o' },
    variant: 'document',
    orgName: 'Org',
    waiting: false,
  },
  known: true,
  subject: { account: 'a', org: 'o', path: '' },
  subjectOf: () => ({ account: 'a', org: 'o', path: '' }),
  blocked: false,
  needsAck: false,
}

export interface Mounted {
  el: HTMLDivElement
  root: Root
  text(): string
  button(name: string): HTMLButtonElement | null
  box(): HTMLTextAreaElement | null
  /** type into the composer */
  type(text: string): Promise<void>
  /** type into the composer and press Enter */
  say(text: string): Promise<void>
  press(name: string): Promise<void>
  /** what the host holds: the session as it stands */
  session(): ReturnType<typeof useMindSession<string>>
  /** let promises, effects and timers run */
  settle(ms?: number): Promise<void>
  render(extra?: Partial<Extra>): Promise<void>
  unmount(): Promise<void>
}

/** mounts the panel with its session, in Vietnamese; call with fake timers installed */
export async function mountPanel(
  options: Omit<MindSessionOptions<string>, 'lang' | 'notice' | 'skills'> & {
    skills?: MindSessionOptions<string>['skills']
    /** the window's notice where a test is about it; a confirmed one otherwise */
    useNotice?: () => UniworkNotice
  },
  extra: Partial<Extra> = {},
): Promise<Mounted> {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  let props: Extra = {
    documentName: 'Doanh số quý 4.xlsx',
    modelBridge: null,
    onAddFile: null,
    ...extra,
  }
  let held: ReturnType<typeof useMindSession<string>>
  function Harness(p: Extra) {
    const notice = options.useNotice?.() ?? CONFIRMED
    const session = useMindSession<string>({ skills: null, ...options, notice, lang: 'vi' })
    held = session
    return h(MindPanel, { ...p, session })
  }
  const settle = async (ms = 0) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  }
  const button = (name: string) =>
    [...el.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name,
    ) ?? null
  const box = () => el.querySelector('textarea.mind-box-field') as HTMLTextAreaElement | null
  const mounted: Mounted = {
    el,
    root,
    text: () => el.textContent ?? '',
    button,
    box,
    async type(text) {
      await act(async () => {
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
        set?.call(box(), text)
        box()!.dispatchEvent(new Event('input', { bubbles: true }))
      })
    },
    async say(text) {
      await mounted.type(text)
      await act(async () => {
        box()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      await settle()
    },
    async press(name) {
      const target = button(name)
      if (!target) throw new Error(`no button "${name}" in: ${el.textContent}`)
      await act(async () => target.click())
      await settle()
    },
    session: () => held,
    settle,
    async render(more = {}) {
      props = { ...props, ...more }
      await act(async () => root.render(h(Harness, props)))
      await settle()
    },
    async unmount() {
      await act(async () => root.unmount())
      el.remove()
    },
  }
  await mounted.render()
  return mounted
}
