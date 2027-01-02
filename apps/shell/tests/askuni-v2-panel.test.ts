// @vitest-environment jsdom
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../src/renderer/src/locale'
import { en } from '../src/renderer/src/i18n/askuni/en'
import { vi as viStrings } from '../src/renderer/src/i18n/askuni/vi'
import { ASKUNI_MODEL_KEY } from '../src/renderer/src/askuni-v2/model-choice'
import type {
  AskUniCapabilitiesResult,
  AskUniConversation,
  AskUniConversationsResult,
  AskUniMessagesResult,
  AskUniModeResult,
  AskUniOkResult,
} from '../src/shared/askuni-api'

// S3 owns the stream hook and the thread: the panel is tested against their agreed shapes.
const mocks = vi.hoisted(() => {
  const stream = {
    state: { status: 'idle' as string, conversationId: null as string | null },
    ask: vi.fn(),
    stop: vi.fn(),
    reset: vi.fn(),
  }
  const threadProps: { current: Record<string, unknown> | null } = { current: null }
  const hookArgs: { current: unknown } = { current: null }
  return { stream, threadProps, hookArgs }
})
vi.mock('../src/renderer/src/askuni-v2/use-ask-uni-stream', () => ({
  useAskUniStream: (args: unknown) => {
    mocks.hookArgs.current = args
    return mocks.stream
  },
}))
vi.mock('../src/renderer/src/askuni-v2/AskUniThread', async () => {
  const { createElement } = await import('react')
  return {
    AskUniThread: (props: Record<string, unknown>) => {
      mocks.threadProps.current = props
      return createElement(
        'div',
        { 'data-testid': 'thread' },
        `thread:${String(props.conversationId)}`,
      )
    },
  }
})
import { AskUniPanel } from '../src/renderer/src/askuni-v2/AskUniPanel'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const CONVS: AskUniConversation[] = [
  {
    id: 'c1',
    title: 'Overdue tasks',
    createdAt: '2026-10-20T01:00:00Z',
    updatedAt: '2026-10-20T02:00:00Z',
  },
  {
    id: 'c2',
    title: 'Budget review',
    createdAt: '2026-10-19T01:00:00Z',
    updatedAt: '2026-10-19T02:00:00Z',
  },
]

describe('Ask UNI v2 panel', () => {
  let host: HTMLDivElement
  let root: Root
  let capabilities: ReturnType<typeof vi.fn<() => Promise<AskUniCapabilitiesResult>>>
  let conversations: ReturnType<typeof vi.fn<() => Promise<AskUniConversationsResult>>>
  let messages: ReturnType<typeof vi.fn<() => Promise<AskUniMessagesResult>>>
  let feedbackSet: ReturnType<typeof vi.fn<() => Promise<AskUniOkResult>>>
  let feedbackClear: ReturnType<typeof vi.fn<() => Promise<AskUniOkResult>>>

  async function flush(): Promise<void> {
    await act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve()
    })
  }
  async function mount(
    props: Partial<Parameters<typeof AskUniPanel>[0]> = {},
    lang: 'en' | 'vi' = 'en',
  ): Promise<void> {
    await act(async () => {
      root.render(
        h(LocaleProvider, {
          initial: lang,
          children: h(AskUniPanel, { workspaceId: 'ws-1', ...props }),
        }),
      )
    })
    await flush()
  }
  const hookArgs = () =>
    mocks.hookArgs.current as {
      workspaceId: string
      onConversation?: (id: string) => void
      onSettled?: () => void
    }
  async function adopt(id: string): Promise<void> {
    await act(async () => hookArgs().onConversation?.(id))
    await flush()
  }
  const box = () => host.querySelector('textarea') as HTMLTextAreaElement
  const thread = () => host.querySelector('[data-testid="thread"]')
  const trigger = () => host.querySelector('button.askuni2-title-btn') as HTMLButtonElement
  async function type(q: string): Promise<void> {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box(), q)
      box().dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  async function send(): Promise<void> {
    await act(async () => {
      box().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      )
    })
  }
  async function typeAndSend(q: string): Promise<void> {
    await type(q)
    await send()
  }
  async function openHistory(): Promise<void> {
    await act(async () => trigger().click())
    await flush()
  }

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    localStorage.clear()
    mocks.stream.state = { status: 'idle', conversationId: null }
    mocks.stream.ask.mockReset()
    mocks.stream.stop.mockReset()
    mocks.stream.reset.mockReset()
    mocks.threadProps.current = null
    capabilities = vi.fn(async () => ({
      ok: true as const,
      enabled: true,
      autoModel: 'sonnet',
      models: [
        { key: 'haiku' as const, speed: 5, intelligence: 2, cost: 1, enabled: true },
        { key: 'sonnet' as const, speed: 4, intelligence: 4, cost: 3, enabled: true },
        { key: 'opus' as const, speed: 2, intelligence: 5, cost: 5, enabled: false },
      ],
    }))
    conversations = vi.fn(async () => ({ ok: true as const, conversations: [...CONVS] }))
    messages = vi.fn(async () => ({ ok: true as const, messages: [] }))
    feedbackSet = vi.fn(async () => ({ ok: true as const }))
    feedbackClear = vi.fn(async () => ({ ok: true as const }))
    ;(window as unknown as { aiOffice: unknown }).aiOffice = {
      askUniCapabilities: capabilities,
      askUniConversations: conversations,
      askUniMessages: messages,
      askUniFeedbackSet: feedbackSet,
      askUniFeedbackClear: feedbackClear,
      askUniLookup: vi.fn(async () => ({ ok: true as const, items: [] })),
      askUniRename: vi.fn(async () => ({ ok: true as const })),
      askUniDelete: vi.fn(async () => ({ ok: true as const })),
      setLanguage: vi.fn(async () => undefined),
    }
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    delete (window as unknown as { aiOffice?: unknown }).aiOffice
  })

  describe('frame', () => {
    it('composes the header, the thread and the composer for the workspace', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await adopt('c1')
      expect(trigger()).not.toBeNull()
      expect(thread()).not.toBeNull()
      expect(box()).not.toBeNull()
      expect(host.querySelector('section[aria-label]')?.getAttribute('aria-label')).toBe(
        en.askUniTitle,
      )
    })

    it('hands the thread its props: workspace, conversation, loader, stream and the two callbacks', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await adopt('c1')
      const p = mocks.threadProps.current!
      expect(p.workspaceId).toBe('ws-1')
      expect(p.conversationId).toBe('c1')
      // the panel's stream, but for "ask again", which sends a message the queue took back
      expect(p.stream).toMatchObject({
        state: mocks.stream.state,
        ask: mocks.stream.ask,
        stop: mocks.stream.stop,
        reset: mocks.stream.reset,
      })
      expect(typeof p.loadMessages).toBe('function')
      expect(typeof p.onRegenerate).toBe('function')
      // feedback is S3's default (the bridge), the panel does not pass one
      expect(p.onFeedback).toBeUndefined()
    })

    it('loadMessages is the bridge messages call, result passed through', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      const reply = { ok: true as const, messages: [] }
      messages.mockResolvedValue(reply)
      await mount()
      const load = mocks.threadProps.current!.loadMessages as (id: string) => Promise<unknown>
      await expect(load('c1')).resolves.toBe(reply)
      expect(messages).toHaveBeenCalledWith({ conversationId: 'c1' })
      expect((mocks.hookArgs.current as { workspaceId: string }).workspaceId).toBe('ws-1')
      expect('loadMessages' in (mocks.hookArgs.current as object)).toBe(false)
    })

    it('onRegenerate resends the question in the open conversation, without focus or mentions', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await typeAndSend('Which tasks are overdue?')
      await adopt('c1')
      mocks.stream.ask.mockClear()
      const regenerate = mocks.threadProps.current!.onRegenerate as (q: string) => void
      regenerate('Which tasks are overdue?')
      expect(mocks.stream.ask).toHaveBeenCalledTimes(1)
      const req = mocks.stream.ask.mock.calls[0]![0]
      expect(req).toMatchObject({
        question: 'Which tasks are overdue?',
        conversationId: 'c1',
        locale: 'en',
      })
      expect(req.focus).toBeUndefined()
      expect(req.mentions).toBeUndefined()
    })

    it('can be hidden without unmounting', async () => {
      await mount({ visible: false })
      expect(host.querySelector('section')?.hasAttribute('hidden')).toBe(true)
      await mount({ visible: true })
      expect(host.querySelector('section')?.hasAttribute('hidden')).toBe(false)
    })
  })

  describe('empty state', () => {
    it('shows the web opening screen with three suggestions for a new idle conversation', async () => {
      await mount()
      expect(thread()).toBeNull()
      expect(host.textContent).toContain(en.askUniLede)
      expect(host.textContent).toContain(en.askUniBand)
      const buttons = [...host.querySelectorAll('[data-slot="askuni-suggestions"] button')]
      expect(buttons.map((b) => b.textContent)).toEqual([
        en.askUniV2SuggestionOverdue,
        en.askUniV2SuggestionMeetings,
        en.askUniV2SuggestionChat,
      ])
    })

    it('a suggestion click sends it as a new question', async () => {
      await mount()
      const first = host.querySelector(
        '[data-slot="askuni-suggestions"] button',
      ) as HTMLButtonElement
      await act(async () => first.click())
      expect(mocks.stream.ask).toHaveBeenCalledTimes(1)
      const req = mocks.stream.ask.mock.calls[0]![0]
      expect(req.question).toBe(en.askUniV2SuggestionOverdue)
      expect(req.conversationId).toBeUndefined()
      expect(req.locale).toBe('en')
    })

    it('uses the Vietnamese suggestions and locale', async () => {
      await mount({}, 'vi')
      expect(host.textContent).toContain(viStrings.askUniV2SuggestionOverdue)
      expect(viStrings.askUniV2SuggestionOverdue).toBe('Task nào quá hạn?')
      const first = host.querySelector(
        '[data-slot="askuni-suggestions"] button',
      ) as HTMLButtonElement
      await act(async () => first.click())
      expect(mocks.stream.ask.mock.calls[0]![0].locale).toBe('vi')
    })

    it('is replaced by the thread as soon as a turn is running', async () => {
      await mount()
      mocks.stream.state = { status: 'streaming', conversationId: null }
      await mount()
      expect(thread()).not.toBeNull()
      expect(host.textContent).not.toContain(en.askUniLede)
    })

    it('is not shown for an opened conversation', async () => {
      await mount()
      await openHistory()
      const pick = host.querySelector('[data-slot="askuni-history"] li button') as HTMLButtonElement
      await act(async () => pick.click())
      await flush()
      expect(host.textContent).not.toContain(en.askUniLede)
      expect(thread()).not.toBeNull()
    })
  })

  describe('conversation id', () => {
    it('opening one from the history resets the stream and shows it in the thread', async () => {
      await mount()
      await openHistory()
      const second = host
        .querySelectorAll('[data-slot="askuni-history"] li')[1]!
        .querySelector('button') as HTMLButtonElement
      await act(async () => second.click())
      await flush()
      expect(mocks.stream.reset).toHaveBeenCalled()
      expect(mocks.threadProps.current!.conversationId).toBe('c2')
      expect(trigger().textContent).toContain('Budget review')
    })

    it('New conversation drops the id and resets the stream', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await adopt('c1')
      mocks.stream.state = { status: 'idle', conversationId: null }
      const btn = host.querySelector(
        `button[aria-label="${en.askUniV2NewConversation}"]`,
      ) as HTMLElement
      await act(async () => btn.click())
      await flush()
      expect(mocks.stream.reset).toHaveBeenCalled()
      expect(thread()).toBeNull()
      expect(host.textContent).toContain(en.askUniLede)
    })

    it('adopts the id the server gave a new conversation (onConversation)', async () => {
      await mount()
      expect(host.textContent).toContain(en.askUniLede)
      mocks.stream.state = { status: 'streaming', conversationId: 'c-new' }
      await act(async () => hookArgs().onConversation?.('c-new'))
      await flush()
      expect(mocks.threadProps.current!.conversationId).toBe('c-new')
      expect(trigger().textContent).toContain(en.askUniV2Untitled)
    })

    it('sends follow-up questions into the same conversation', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await adopt('c1')
      await typeAndSend('And next week?')
      expect(mocks.stream.ask.mock.calls[0]![0]).toMatchObject({
        question: 'And next week?',
        conversationId: 'c1',
      })
    })

    it('a workspace switch starts a new conversation', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount({ workspaceId: 'ws-1' })
      await adopt('c1')
      mocks.stream.state = { status: 'idle', conversationId: null }
      mocks.stream.reset.mockClear()
      await mount({ workspaceId: 'ws-2' })
      expect(mocks.stream.reset).toHaveBeenCalled()
      expect((mocks.hookArgs.current as { workspaceId: string }).workspaceId).toBe('ws-2')
      expect(host.textContent).toContain(en.askUniLede)
    })

    it('reloads the history when a turn settles (onSettled)', async () => {
      mocks.stream.state = { status: 'streaming', conversationId: 'c1' }
      await mount()
      const before = conversations.mock.calls.length
      await act(async () => hookArgs().onSettled?.())
      await flush()
      expect(conversations.mock.calls.length).toBe(before + 1)
    })

    it('reloads the history when a new conversation is named', async () => {
      await mount()
      const before = conversations.mock.calls.length
      await act(async () => hookArgs().onConversation?.('c-new'))
      await flush()
      expect(conversations.mock.calls.length).toBe(before + 1)
    })
  })

  describe('messages written while Mind answers (UNI-3062)', () => {
    const running = { status: 'streaming', conversationId: 'c1', proposals: [] }
    const answered = {
      status: 'done',
      conversationId: 'c1',
      proposals: [],
      message: { content: 'Done.' },
    }
    const queued = () =>
      [...host.querySelectorAll('.ai-queue-text')].map((el) => el.textContent ?? '')
    const asked = () => mocks.stream.ask.mock.calls.map((c) => c[0] as Record<string, unknown>)
    /** a conversation whose answer is running */
    async function answering(): Promise<void> {
      mocks.stream.state = answered
      await mount()
      await adopt('c1')
      mocks.stream.state = running
      await mount()
      mocks.stream.ask.mockClear()
    }

    it('wait above the box and go out once, with what they were written with', async () => {
      localStorage.setItem(ASKUNI_MODEL_KEY, JSON.stringify({ model: 'haiku', effort: '' }))
      await answering()
      await typeAndSend('second')
      expect(queued()).toEqual(['second'])
      expect(asked()).toEqual([])
      mocks.stream.state = answered
      await mount()
      await mount()
      expect(asked()).toHaveLength(1)
      expect(asked()[0]).toMatchObject({
        question: 'second',
        conversationId: 'c1',
        model: 'haiku',
      })
      expect(queued()).toEqual([])
    })

    it('never go into another conversation, and wait held in their own', async () => {
      await answering()
      await typeAndSend('second')
      mocks.stream.state = { status: 'idle', conversationId: null }
      await openHistory()
      const other = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent?.includes('Budget review'),
      )!
      await act(async () => other.click())
      await flush()
      await mount()
      expect(queued()).toEqual([])
      expect(asked()).toEqual([])
    })

    it('are written as Ask while the mode is not read yet, whatever it turns out to be', async () => {
      await answering()
      await typeAndSend('second')
      mocks.stream.state = answered
      await mount()
      await mount()
      expect(asked()[0]).toMatchObject({ question: 'second', mode: 'ask' })
    })

    it('keep the focus in the row being edited when the chat gets its name late', async () => {
      await mount()
      mocks.stream.state = { ...running, conversationId: null }
      await mount()
      await typeAndSend('second')
      // Stop before the server named the chat: the name comes once nothing streams
      await act(async () => {
        host
          .querySelector<HTMLButtonElement>(`button[aria-label="${en.askUniStop}"]`)!
          .dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      })
      mocks.stream.state = { status: 'stopped', conversationId: null, proposals: [] }
      await mount()
      await act(async () => host.querySelector<HTMLButtonElement>('.ai-queue-open')!.click())
      const edit = host.querySelector<HTMLTextAreaElement>('.ai-queue-edit')!
      expect(document.activeElement).toBe(edit)
      mocks.stream.state = { status: 'stopped', conversationId: 'c9', proposals: [] }
      await adopt('c9')
      expect(queued()).toEqual(['second'])
      expect(document.activeElement).toBe(edit)
    })

    it('Stop holds them', async () => {
      await answering()
      await typeAndSend('second')
      const stop = host.querySelector<HTMLButtonElement>(`button[aria-label="${en.askUniStop}"]`)!
      // a pointer click: a bare .click() looks like the tail of the Enter that sent
      await act(async () => {
        stop.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      })
      expect(mocks.stream.stop).toHaveBeenCalledTimes(1)
      mocks.stream.state = { status: 'stopped', conversationId: 'c1', proposals: [] }
      await mount()
      expect(asked()).toEqual([])
      expect(queued()).toEqual(['second'])
    })
  })

  describe('model choice reaches the request', () => {
    it('sends nothing for Auto', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await adopt('c1')
      await typeAndSend('hi')
      const req = mocks.stream.ask.mock.calls[0]![0]
      expect(req.model ?? '').toBe('')
      expect(req.effort).toBeUndefined()
    })

    it('sends the stored model and effort', async () => {
      localStorage.setItem(ASKUNI_MODEL_KEY, JSON.stringify({ model: 'haiku', effort: 'high' }))
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await adopt('c1')
      await typeAndSend('hi')
      expect(capabilities).toHaveBeenCalledWith({ workspaceId: 'ws-1' })
      expect(mocks.stream.ask.mock.calls[0]![0]).toMatchObject({ model: 'haiku', effort: 'high' })
    })

    it('a stored model the organization has switched off is sent as Auto', async () => {
      localStorage.setItem(ASKUNI_MODEL_KEY, JSON.stringify({ model: 'opus', effort: 'low' }))
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await adopt('c1')
      await typeAndSend('hi')
      const req = mocks.stream.ask.mock.calls[0]![0]
      expect(req.model ?? '').toBe('')
      expect(req.effort).toBe('low')
    })

    it('a suggestion uses the chosen model too', async () => {
      localStorage.setItem(ASKUNI_MODEL_KEY, JSON.stringify({ model: 'sonnet', effort: '' }))
      await mount()
      const first = host.querySelector(
        '[data-slot="askuni-suggestions"] button',
      ) as HTMLButtonElement
      await act(async () => first.click())
      expect(mocks.stream.ask.mock.calls[0]![0].model).toBe('sonnet')
    })

    it('picking a model in the picker is remembered per account (stored under the AI key)', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await adopt('c1')
      await act(async () =>
        (host.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement).click(),
      )
      const haiku = [...host.querySelectorAll('[role="menuitemradio"]')].find((r) =>
        r.textContent?.includes(en.askUniV2ModelHaiku),
      ) as HTMLElement
      await act(async () => haiku.click())
      expect(JSON.parse(localStorage.getItem(ASKUNI_MODEL_KEY) ?? '{}').model).toBe('haiku')
      await typeAndSend('hi')
      expect(mocks.stream.ask.mock.calls[0]![0].model).toBe('haiku')
    })
  })

  describe('asking again, and the page in the box', () => {
    const page = { kind: 'document' as const, id: 'doc-7', label: 'Q3 plan.docx' }
    const known = (question: string) =>
      (mocks.threadProps.current!.canRegenerate as (q: string) => boolean)(question)
    const again = (question: string) =>
      act(async () => (mocks.threadProps.current!.onRegenerate as (q: string) => void)(question))
    const suggestions = () => host.querySelector('[data-slot="askuni-suggestions"]')

    it('sends again with the page the question was first asked about', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount({ pendingFocus: page })
      await typeAndSend('Sum it up')
      await adopt('c1')
      mocks.stream.ask.mockClear()
      expect(known('Sum it up')).toBe(true)
      await again('Sum it up')
      expect(mocks.stream.ask.mock.calls[0]![0]).toMatchObject({
        question: 'Sum it up',
        conversationId: 'c1',
        focus: { kind: 'document', id: 'doc-7' },
      })
    })

    it('does not offer it for a question whose page is not known', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount()
      await typeAndSend('Sum it up')
      await adopt('c1')
      // another conversation, opened from the history
      await adopt('c2')
      mocks.stream.ask.mockClear()
      expect(known('Sum it up')).toBe(false)
      await again('Sum it up')
      expect(mocks.stream.ask).not.toHaveBeenCalled()
    })

    it('offers no suggestion while a page is in the box: it would be sent without it', async () => {
      await mount({ pendingFocus: page })
      expect(suggestions()).toBeNull()
      await act(async () =>
        (host.querySelector('[data-chip="focus"] button') as HTMLButtonElement).click(),
      )
      expect(suggestions()).not.toBeNull()
    })

    it('drops the old page when another one is refused: nothing goes to it', async () => {
      mocks.stream.state = { status: 'done', conversationId: 'c1' }
      await mount({ pendingFocus: page })
      await typeAndSend('About Q3')
      await adopt('c1')
      mocks.stream.ask.mockClear()
      await type('And this one?')

      await mount({ notice: 'You may not see this.', refusedSeq: 1 })

      expect(host.querySelector('[data-chip="focus"]')).toBeNull()
      expect((host.querySelector('textarea') as HTMLTextAreaElement).value).toBe('And this one?')
      expect(host.querySelector('[role="alert"]')?.textContent).toBe('You may not see this.')
      await send()
      const asked = mocks.stream.ask.mock.calls[0]![0]
      expect(asked.question).toBe('And this one?')
      expect(asked.conversationId).toBeUndefined()
      expect(asked).not.toHaveProperty('focus')
    })

    const streaming = { status: 'streaming', conversationId: 'c1' }
    const finished = { status: 'done', conversationId: 'c1' }
    /** a conversation whose second answer is running, with the next question already typed */
    async function whileAnswering(first: Parameters<typeof mount>[0] = {}): Promise<void> {
      await mount(first)
      await typeAndSend('About Q3')
      await adopt('c1')
      await type('And this one?')
      mocks.stream.state = streaming
      await mount(first)
      mocks.stream.ask.mockClear()
      mocks.stream.reset.mockClear()
    }

    it('keeps a refusal that came while an answer ran for the next question', async () => {
      await whileAnswering({ pendingFocus: page })
      const refused = { notice: 'You may not see this.', refusedSeq: 1 }
      await mount(refused)
      // the answer being read stays
      expect(mocks.stream.reset).not.toHaveBeenCalled()
      mocks.stream.state = finished
      await mount(refused)
      expect(mocks.stream.reset).not.toHaveBeenCalled()
      await send()
      expect(mocks.stream.reset).toHaveBeenCalled()
      const asked = mocks.stream.ask.mock.calls[0]![0]
      expect(asked.question).toBe('And this one?')
      expect(asked.conversationId).toBeUndefined()
      expect(asked).not.toHaveProperty('focus')
    })

    it('keeps a page taken while an answer ran for the next question too', async () => {
      await whileAnswering()
      await mount({ pendingFocus: page })
      mocks.stream.state = finished
      await mount()
      await send()
      const asked = mocks.stream.ask.mock.calls[0]![0]
      expect(asked.conversationId).toBeUndefined()
      expect(asked.focus).toEqual({ kind: 'document', id: 'doc-7' })
    })

    it('forgets it once another conversation is picked', async () => {
      await whileAnswering()
      await mount({ refusedSeq: 1 })
      mocks.stream.state = finished
      await mount({ refusedSeq: 1 })
      await openHistory()
      const second = host
        .querySelectorAll('[data-slot="askuni-history"] li')[1]!
        .querySelector('button') as HTMLButtonElement
      await act(async () => second.click())
      await flush()
      await send()
      expect(mocks.stream.ask.mock.calls[0]![0].conversationId).toBe(CONVS[1]!.id)
    })

    it('says why a page cannot be asked about, until something else is asked', async () => {
      const done = vi.fn()
      await mount({ notice: 'You may not see this.', onNoticeDone: done })
      expect(host.querySelector('[role="alert"]')?.textContent).toBe('You may not see this.')
      await typeAndSend('Something else')
      expect(done).toHaveBeenCalled()
    })
  })

  describe('the mode and the note of outside text', () => {
    const modeButton = () =>
      host.querySelector('.mind-box-end .askuni-mode-trigger') as HTMLButtonElement | null
    const note = () => host.querySelector('.askuni-mode-note')
    const withMode = (mode: 'ask' | 'auto') =>
      capabilities.mockResolvedValue({
        ok: true,
        enabled: true,
        autoModel: 'sonnet',
        models: [],
        actions: { enabled: true, ceiling: 'auto', mode },
      })
    const saveMode = (result: AskUniModeResult) => {
      const save = vi.fn(async () => result)
      Object.assign((window as unknown as { aiOffice: object }).aiOffice, {
        askUniModeSet: save,
      })
      return save
    }
    async function choose(index: number): Promise<void> {
      await act(async () => modeButton()!.click())
      const items = host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
      await act(async () => items[index]!.click())
      await flush()
    }

    const sentMode = () => (hookArgs() as { mode?: string }).mode

    it('has no button and names no mode while actions are not there', async () => {
      await mount()
      expect(modeButton()).toBeNull()
      expect(sentMode()).toBeUndefined()
    })

    it('sends the mode it shows, and the newly saved one after a change', async () => {
      withMode('ask')
      const save = saveMode({ ok: true, mode: 'auto' })
      await mount()
      expect(sentMode()).toBe('ask')
      await choose(2)
      expect(save).toHaveBeenCalledExactlyOnceWith({ mode: 'auto' })
      expect(sentMode()).toBe('auto')
    })

    it('keeps sending the old mode when the server did not save the new one', async () => {
      withMode('ask')
      saveMode({ ok: false, error: 'error' })
      await mount()
      await choose(2)
      expect(host.querySelector('.askuni-mode-failed')).not.toBeNull()
      expect(sentMode()).toBe('ask')
    })

    it('reads the next workspace only after a save still out, and says one that failed there', async () => {
      withMode('auto')
      const save = Promise.withResolvers<AskUniModeResult>()
      Object.assign((window as unknown as { aiOffice: object }).aiOffice, {
        askUniModeSet: () => save.promise,
      })
      await mount()
      await choose(0)
      capabilities.mockClear()
      await mount({ workspaceId: 'ws-2' })
      expect(capabilities).not.toHaveBeenCalled()
      await act(async () => save.resolve({ ok: false, error: 'error' }))
      await flush()
      expect(capabilities).toHaveBeenCalledWith({ workspaceId: 'ws-2' })
      expect(host.querySelector('.askuni-mode-failed')).not.toBeNull()
    })

    it('notes that Auto is held back only in a conversation that read outside text', async () => {
      withMode('auto')
      conversations.mockResolvedValue({
        ok: true,
        conversations: [{ ...CONVS[0]!, tainted: true }, CONVS[1]!],
      })
      mocks.stream.state = { status: 'done', conversationId: 'c2' }
      await mount()
      await adopt('c2')
      expect(note()).toBeNull()
      await adopt('c1')
      expect(note()).not.toBeNull()
    })
  })

  describe('document entry', () => {
    it('passes a pending focus to the composer once', async () => {
      const consumed = vi.fn()
      await mount({
        pendingFocus: { kind: 'document', id: 'doc-7', label: 'Q3 plan.docx' },
        onPendingFocusConsumed: consumed,
      })
      expect(host.querySelector('[data-chip="focus"]')?.textContent).toContain('Q3 plan.docx')
      expect(consumed).toHaveBeenCalledTimes(1)
    })

    it('a workspace switch drops the scope chip, so it is never sent to the other workspace', async () => {
      await mount({ pendingFocus: { kind: 'document', id: 'doc-7', label: 'Q3 plan.docx' } })
      expect(host.querySelector('[data-chip="focus"]')).not.toBeNull()
      await mount({ workspaceId: 'ws-2' })
      expect(host.querySelector('[data-chip="focus"]')).toBeNull()
      await typeAndSend('hi')
      expect(mocks.stream.ask.mock.calls[0]![0]).not.toHaveProperty('focus')
    })
  })
})
