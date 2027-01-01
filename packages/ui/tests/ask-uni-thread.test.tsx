/** @vitest-environment jsdom */
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  asAskUniProposal,
  asAskUniStep,
  type AskUniMessagesResult,
  type AskUniProposalResult,
} from '@genoffice/ai-provider/askuni'
import {
  AskUniAdapterProvider,
  AskUniThread,
  clearAskUniRatings,
  type AskStreamState,
  type AskUniProposalApi,
  type AskUniStreamHandle,
} from '../src/ask-uni'
import { askUniText } from '../src/strings-ask-uni'
import { CITE, fakeAdapter, msg, type FakeAdapter } from './ask-uni-kit'

// The message area over an injected adapter (ported from the shell thread tests, which keep running
// through the shell wrapper): stored turns, the live turn, errors, the one polite live region.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const en = (key: Parameters<typeof askUniText>[1]) => askUniText('en', key)

const IDLE: AskStreamState = {
  status: 'idle',
  question: '',
  conversationId: null,
  draft: '',
  steps: [],
  thinking: '',
  proposals: [],
  citations: [],
  message: null,
  errorCode: null,
  retryAfterSeconds: null,
  started: false,
  reloadTick: 0,
}

describe('AskUniThread (adapter)', () => {
  let host: HTMLDivElement
  let root: Root
  let fake: FakeAdapter
  let stored: ReturnType<typeof msg>[]
  let stream: AskUniStreamHandle
  let onRegenerate: ReturnType<typeof vi.fn<(q: string) => void>>

  function streamWith(over: Partial<AskStreamState> = {}): AskUniStreamHandle {
    return {
      state: { ...IDLE, ...over },
      ask: vi.fn(),
      stop: vi.fn(),
      retry: vi.fn(),
      reset: vi.fn(),
    }
  }

  async function mount(
    over: {
      conversationId?: string | null
      state?: Partial<AskStreamState>
      lang?: 'en' | 'vi'
      onStatus?: (text: string) => void
    } = {},
  ): Promise<void> {
    if (over.lang) fake = { ...fake, adapter: fakeAdapter(over.lang).adapter }
    stream = streamWith(over.state)
    await act(async () => {
      root.render(
        h(AskUniAdapterProvider, {
          adapter: fake.adapter,
          children: h(AskUniThread, {
            conversationId: over.conversationId === undefined ? 'conv-1' : over.conversationId,
            stream,
            onRegenerate,
            onStatus: over.onStatus,
          }),
        }),
      )
    })
    await flush()
  }

  async function flush(): Promise<void> {
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    })
  }

  const scroller = () => host.querySelector('.askuni-v2-thread') as HTMLElement
  const turns = () => [...host.querySelectorAll('.askuni-v2-turns > li')]
  const copyBtns = () => host.querySelectorAll('button[aria-label="Copy"]')

  beforeEach(() => {
    clearAskUniRatings()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    fake = fakeAdapter()
    stored = [
      msg('u1', 'user', 'What is blocked?'),
      msg('a1', 'assistant', 'Billing is blocked [S1].', { citations: [CITE] }),
      msg('u2', 'user', 'And next week?'),
      msg('a2', 'assistant', 'Nothing yet.'),
    ]
    fake.loadMessages.mockImplementation(async () => ({ ok: true as const, messages: stored }))
    onRegenerate = vi.fn()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => undefined) },
      configurable: true,
    })
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  describe('stored messages', () => {
    it('loads the conversation through the adapter and shows its turns in order', async () => {
      await mount()
      expect(fake.loadMessages).toHaveBeenCalledExactlyOnceWith('conv-1')
      expect(turns().map((t) => t.textContent)).toEqual([
        expect.stringContaining('What is blocked?'),
        expect.stringContaining('Billing is blocked'),
        expect.stringContaining('And next week?'),
        expect.stringContaining('Nothing yet.'),
      ])
    })

    it('accepts a plain message array from the adapter', async () => {
      fake.loadMessages.mockResolvedValue(stored)
      await mount()
      expect(turns()).toHaveLength(4)
    })

    it('has no stored turns and no load for a new conversation', async () => {
      await mount({ conversationId: null })
      expect(fake.loadMessages).not.toHaveBeenCalled()
      expect(turns()).toHaveLength(0)
    })

    it('reloads when the conversation changes, replacing the old turns', async () => {
      await mount()
      fake.loadMessages.mockResolvedValue({ ok: true, messages: [msg('x1', 'user', 'Other chat')] })
      await mount({ conversationId: 'conv-2' })
      expect(fake.loadMessages).toHaveBeenLastCalledWith('conv-2')
      expect(turns()).toHaveLength(1)
      expect(host.textContent).not.toContain('Billing')
    })

    it('reloads when the stream asks for it and keeps the turns when the reload fails', async () => {
      await mount()
      fake.loadMessages.mockResolvedValueOnce({ ok: false, error: 'offline' })
      await mount({ state: { reloadTick: 1 } })
      expect(fake.loadMessages).toHaveBeenCalledTimes(2)
      expect(turns()).toHaveLength(4)
      fake.loadMessages.mockRejectedValueOnce(new Error('x'))
      await mount({ state: { reloadTick: 2 } })
      expect(turns()).toHaveLength(4)
    })

    it('marks the list busy while a stored conversation is loading', async () => {
      let resolve: (r: AskUniMessagesResult) => void = () => undefined
      fake.loadMessages.mockImplementationOnce(
        () =>
          new Promise<AskUniMessagesResult>((res) => {
            resolve = res
          }),
      )
      await mount()
      expect(host.querySelector('.askuni-v2-turns')?.getAttribute('aria-busy')).toBe('true')
      // no turn yet: the only row is the loading line
      expect(host.querySelectorAll('.askuni-v2-turn')).toHaveLength(0)
      await act(async () => resolve({ ok: true, messages: stored }))
      await flush()
      expect(host.querySelector('.askuni-v2-turns')?.getAttribute('aria-busy')).toBe('false')
      expect(turns()).toHaveLength(4)
    })

    it('shows a visible loading line while a stored conversation loads, and drops it after', async () => {
      let resolve: (r: AskUniMessagesResult) => void = () => undefined
      fake.loadMessages.mockImplementationOnce(
        () =>
          new Promise<AskUniMessagesResult>((r) => {
            resolve = r
          }),
      )
      await mount()
      const line = host.querySelector('li.askuni-v2-loading')
      expect(line?.textContent).toBe('Loading…')
      expect(line?.textContent).toBe(en('askUniV2ThreadLoading'))
      expect(host.querySelector('.askuni-v2-turns')?.getAttribute('aria-busy')).toBe('true')
      await act(async () => resolve({ ok: true, messages: stored }))
      await flush()
      expect(host.querySelector('li.askuni-v2-loading')).toBeNull()
      expect(host.textContent).not.toContain('Loading…')
    })

    it('shows no loading line for a new conversation or after a failed load', async () => {
      await mount({ conversationId: null })
      expect(host.querySelector('li.askuni-v2-loading')).toBeNull()
      fake.loadMessages.mockResolvedValueOnce({ ok: false, error: 'offline' })
      await mount({ conversationId: 'conv-2' })
      expect(host.querySelector('li.askuni-v2-loading')).toBeNull()
    })

    it('words a failed first load as a load failure, not as a failed ask', async () => {
      fake.loadMessages.mockResolvedValueOnce({ ok: false, error: 'offline' })
      await mount()
      expect(host.querySelector('li.askuni-v2-error')?.textContent).toContain(
        "Couldn't load this conversation.",
      )
      expect(host.textContent).not.toContain(en('askUniErrDefault'))
    })

    it('a first load that fails shows the error and a Retry that loads again', async () => {
      fake.loadMessages.mockResolvedValueOnce({ ok: false, error: 'offline' })
      await mount()
      expect(host.textContent).toContain(en('askUniV2ThreadLoadFailed'))
      expect(host.querySelector('.askuni-v2-turns')?.getAttribute('aria-busy')).toBe('false')
      const retry = [...host.querySelectorAll('button')].find(
        (b) => b.textContent === en('askUniV2Retry'),
      )
      expect(retry).toBeDefined()
      await act(async () => retry!.click())
      await flush()
      expect(fake.loadMessages).toHaveBeenCalledTimes(2)
      expect(turns()).toHaveLength(4)
      expect(host.textContent).not.toContain(en('askUniV2ThreadLoadFailed'))
    })

    it('announces a failed first load to assistive tech (role alert on the error line)', async () => {
      fake.loadMessages.mockResolvedValueOnce({ ok: false, error: 'offline' })
      await mount()
      const line = host.querySelector('li.askuni-v2-error')
      expect(line?.getAttribute('role')).toBe('alert')
      expect(line?.textContent).toContain(en('askUniV2ThreadLoadFailed'))
    })

    it('a rejected first load reads the same, and a failed reload after a good load shows no error', async () => {
      fake.loadMessages.mockRejectedValueOnce(new Error('x'))
      await mount()
      expect(host.textContent).toContain(en('askUniV2ThreadLoadFailed'))
      await mount({ state: { reloadTick: 1 } })
      expect(turns()).toHaveLength(4)
      fake.loadMessages.mockResolvedValueOnce({ ok: false, error: 'offline' })
      await mount({ state: { reloadTick: 2 } })
      expect(turns()).toHaveLength(4)
      expect(host.textContent).not.toContain(en('askUniV2ThreadLoadFailed'))
    })

    it('drops the answer of a load that finished after the conversation changed', async () => {
      let resolveOld: (r: AskUniMessagesResult) => void = () => undefined
      fake.loadMessages.mockImplementationOnce(
        () =>
          new Promise<AskUniMessagesResult>((res) => {
            resolveOld = res
          }),
      )
      await mount()
      fake.loadMessages.mockResolvedValue({ ok: true, messages: [msg('n1', 'user', 'New chat')] })
      await mount({ conversationId: 'conv-2' })
      await act(async () => {
        resolveOld({ ok: true, messages: stored })
      })
      expect(host.textContent).toContain('New chat')
      expect(host.textContent).not.toContain('Billing')
    })

    it('shows the actions under every stored answer, regenerate only under the last', async () => {
      await mount()
      expect(copyBtns()).toHaveLength(2)
      expect(host.querySelectorAll('button[aria-label="Regenerate"]')).toHaveLength(1)
      expect(turns()[3]?.querySelector('button[aria-label="Regenerate"]')).not.toBeNull()
    })
  })

  describe('regenerate and feedback', () => {
    it('hands the last question to the owner, which resends it', async () => {
      await mount()
      await act(async () => {
        ;(host.querySelector('button[aria-label="Regenerate"]') as HTMLButtonElement).click()
      })
      expect(onRegenerate).toHaveBeenCalledExactlyOnceWith('And next week?')
    })

    it('is disabled while a turn is running', async () => {
      await mount({ state: { status: 'streaming', question: 'q', conversationId: 'conv-1' } })
      expect(
        host.querySelector('button[aria-label="Regenerate"]')?.getAttribute('aria-disabled'),
      ).toBe('true')
    })

    it('sends a rating through the adapter feedback call', async () => {
      await mount()
      await act(async () => {
        ;(host.querySelectorAll('button[aria-label="Helpful"]')[1] as HTMLButtonElement).click()
        await Promise.resolve()
      })
      expect(fake.feedbackSet).toHaveBeenCalledExactlyOnceWith({
        conversationId: 'conv-1',
        messageId: 'a2',
        rating: 'up',
      })
    })
  })

  describe('the live turn', () => {
    const live = (over: Partial<AskStreamState>): Partial<AskStreamState> => ({
      status: 'streaming',
      question: 'Who owns billing?',
      conversationId: 'conv-1',
      ...over,
    })

    it('shows the question and a working state before the first text', async () => {
      await mount({ state: live({}) })
      expect(turns()).toHaveLength(6)
      expect(turns()[4]?.textContent).toContain('Who owns billing?')
      expect(host.querySelector('.askuni-v2-working')?.textContent).toContain(en('askUniThinking'))
    })

    it('shows the draft with the citations that already arrived, and the step summary', async () => {
      await mount({
        state: live({
          draft: 'Lan owns it [S1]',
          citations: [CITE],
          steps: [
            {
              tool: 'list_tasks',
              label: '',
              counts: {},
              note: '',
              thought: '',
              kind: '',
              pages: [],
              ref: '',
              range: '',
            },
          ],
        }),
      })
      const last = turns()[5]!
      expect(last.textContent).toContain('Lan owns it')
      expect(last.textContent).toContain('Writing the answer…')
      expect(last.querySelector('[aria-label="Source 1: Q3 plan.docx"]')).not.toBeNull()
    })

    it('shows a new conversation turn while the conversation is not named yet', async () => {
      await mount({
        conversationId: null,
        state: live({ conversationId: null, draft: 'First words' }),
      })
      expect(turns()).toHaveLength(2)
      expect(host.textContent).toContain('First words')
    })

    it('hides a turn that belongs to another conversation', async () => {
      await mount({ state: live({ conversationId: 'conv-other', draft: 'Not here' }) })
      expect(host.textContent).not.toContain('Not here')
      expect(turns()).toHaveLength(4)
    })

    it('shows the finished turn once, not twice, when the reload already holds it', async () => {
      const done = msg('a2', 'assistant', 'Nothing yet.')
      await mount({ state: live({ status: 'done', message: done, question: 'And next week?' }) })
      expect(turns()).toHaveLength(4)
    })

    it('a stopped turn before any text shows the note with neither copy nor rating', async () => {
      await mount({
        conversationId: null,
        state: live({ status: 'stopped', conversationId: null }),
      })
      expect(host.textContent).toContain(en('askUniV2NoticeStopped'))
      expect(copyBtns()).toHaveLength(0)
      expect(host.querySelector('button[aria-label="Helpful"]')).toBeNull()
    })

    it('a stopped turn disappears once the reload brought its question and partial answer', async () => {
      await mount({ state: live({ draft: 'Half an ans' }) })
      await mount({ state: live({ status: 'stopped', draft: 'Half an ans' }) })
      expect(turns()).toHaveLength(6)
      fake.loadMessages.mockResolvedValue({
        ok: true,
        messages: [
          ...stored,
          msg('u3', 'user', 'Who owns billing?'),
          msg('a3', 'assistant', 'Half an ans', { notice: 'stopped' }),
        ],
      })
      await mount({ state: live({ status: 'stopped', draft: 'Half an ans', reloadTick: 1 }) })
      expect(turns()).toHaveLength(6)
      expect(host.textContent?.match(/Half an ans/g)).toHaveLength(1)
    })
  })

  describe('errors', () => {
    const failed = (code: AskStreamState['errorCode'], extra: Partial<AskStreamState> = {}) => ({
      status: 'error' as const,
      question: 'Who owns billing?',
      conversationId: 'conv-1',
      errorCode: code,
      ...extra,
    })

    it.each([
      ['offline', 'askUniErrOffline'],
      ['quota', 'askUniErrQuota'],
      ['forbidden', 'askUniErrForbidden'],
      ['signed_out', 'askUniSignedOut'],
      ['error', 'askUniErrDefault'],
      ['provider_error', 'askUniV2ErrProviderError'],
      ['stream_ended', 'askUniV2ErrStreamEnded'],
    ] as const)('shows the wording for %s under the question', async (code, key) => {
      await mount({ state: failed(code) })
      expect(turns()[4]?.textContent).toContain('Who owns billing?')
      expect(host.textContent).toContain(en(key))
    })

    it('says how long to wait on a rate limit', async () => {
      await mount({ state: failed('rate_limited', { retryAfterSeconds: 12.2 }) })
      expect(host.textContent).toContain('try again in 13 seconds')
    })

    it('retry keeps the question and asks it again; some codes offer none', async () => {
      await mount({ state: failed('provider_error') })
      const retry = [...host.querySelectorAll('button')].find(
        (b) => b.textContent === en('askUniV2AskAgain'),
      )
      await act(async () => retry!.click())
      expect(stream.retry).toHaveBeenCalledTimes(1)
      await mount({ state: failed('quota') })
      expect(
        [...host.querySelectorAll('button')].some((b) => b.textContent === en('askUniV2AskAgain')),
      ).toBe(false)
    })
  })

  describe('the live region', () => {
    it('renders its own single polite region that announces the status, not every delta', async () => {
      await mount({
        state: { status: 'streaming', question: 'q', conversationId: 'conv-1', draft: 'x' },
      })
      const regions = host.querySelectorAll('[aria-live]')
      expect(regions).toHaveLength(1)
      expect(regions[0]?.getAttribute('aria-live')).toBe('polite')
      expect(regions[0]?.textContent).toBe(en('askUniThinking'))
    })

    it('hands the status to the host setter instead of rendering a region of its own', async () => {
      const onStatus = vi.fn()
      await mount({
        onStatus,
        state: { status: 'streaming', question: 'q', conversationId: 'conv-1' },
      })
      expect(host.querySelectorAll('[aria-live]')).toHaveLength(0)
      expect(onStatus).toHaveBeenLastCalledWith(en('askUniThinking'))
      await mount({
        onStatus,
        state: {
          status: 'done',
          question: 'q',
          conversationId: 'conv-1',
          message: msg('a9', 'assistant', 'Done'),
        },
      })
      expect(onStatus).toHaveBeenLastCalledWith(en('askUniV2AnswerReady'))
    })

    it('clears the host status when the thread goes away', async () => {
      const onStatus = vi.fn()
      await mount({
        onStatus,
        state: { status: 'streaming', question: 'q', conversationId: 'conv-1' },
      })
      await act(async () => root.unmount())
      expect(onStatus).toHaveBeenLastCalledWith('')
      root = createRoot(host)
    })
  })

  describe('scrolling', () => {
    function layout(scrollTop: number): void {
      const el = scroller()
      Object.defineProperty(el, 'scrollHeight', { value: 1000, configurable: true })
      Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
      el.scrollTop = scrollTop
    }
    const streaming = (draft: string): Partial<AskStreamState> => ({
      status: 'streaming',
      question: 'q',
      conversationId: 'conv-1',
      draft,
    })

    it('follows the answer while the reader is at the bottom, not after scrolling up', async () => {
      await mount({ state: streaming('a') })
      layout(600)
      await act(async () => {
        scroller().dispatchEvent(new Event('scroll'))
      })
      await mount({ state: streaming('ab') })
      expect(scroller().scrollTop).toBe(1000)
      layout(100)
      await act(async () => {
        scroller().dispatchEvent(new Event('scroll'))
      })
      await mount({ state: streaming('abc') })
      expect(scroller().scrollTop).toBe(100)
    })
  })

  it('uses the Vietnamese wording in vi', async () => {
    await mount({
      lang: 'vi',
      state: { status: 'streaming', question: 'q', conversationId: 'conv-1' },
    })
    expect(host.querySelector('.askuni-v2-working')?.textContent).toContain('Mind đang suy nghĩ…')
  })
})

describe('a live turn becoming the stored one', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  const rows = ['p1', 'p2'].map((id, i) =>
    asAskUniProposal({
      id,
      messageId: 'a9',
      position: i + 1,
      tool: 'create_task',
      level: 'l1',
      mode: 'plan',
      status: 'pending',
      updatedAt: '2027-01-01T03:00:00Z',
      preview: { target: { kind: 'task', id: '', title: id } },
    })!,
  )
  const question = msg('u9', 'user', 'Plan it')
  const answer = msg('a9', 'assistant', 'Here is the plan.', { proposals: rows })
  const state = (over: Partial<AskStreamState>): AskUniStreamHandle => ({
    state: { ...IDLE, question: 'Plan it', conversationId: 'conv-1', ...over },
    ask: vi.fn(),
    stop: vi.fn(),
    retry: vi.fn(),
    reset: vi.fn(),
  })
  const flush = () =>
    act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    })
  const render = async (
    fake: FakeAdapter,
    api: AskUniProposalApi,
    stream: AskUniStreamHandle,
    conversationId = 'conv-1',
  ) => {
    await act(async () => {
      root.render(
        h(AskUniAdapterProvider, {
          adapter: { ...fake.adapter, proposals: api },
          children: h(AskUniThread, {
            conversationId,
            stream,
            onRegenerate: () => {},
            actionsOn: true,
          }),
        }),
      )
    })
    await flush()
  }

  it('keeps the unticked step and the press in flight when the history arrives late', async () => {
    const fake = fakeAdapter()
    const history = Promise.withResolvers<AskUniMessagesResult>()
    fake.loadMessages.mockResolvedValueOnce({ ok: true, messages: [] })
    const press = Promise.withResolvers<AskUniProposalResult>()
    const applyMany = vi.fn(() => press.promise)
    const api = { applyMany } as unknown as AskUniProposalApi
    await render(fake, api, state({ status: 'streaming' }))

    fake.loadMessages.mockReturnValueOnce(history.promise)
    const done = state({
      status: 'done',
      message: { ...answer, proposals: [] },
      proposals: rows,
      reloadTick: 1,
    })
    await render(fake, api, done)
    const boxes = () => [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    await act(async () => boxes()[0]!.click())
    const approve = () =>
      [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Approve'))!
    await act(async () => approve().click())

    await act(async () => history.resolve({ ok: true, messages: [question, answer] }))
    await flush()
    expect(boxes().map((b) => b.checked)).toEqual([false, true])
    expect(approve().disabled).toBe(true)

    await act(async () => press.resolve({ ok: false, error: 'unknown_outcome', rows: [] }))
    expect(host.textContent).toContain('The outcome is not clear. Open the item to check.')
    expect(applyMany).toHaveBeenCalledTimes(1)
  })

  it('lists a failed turn the server stored once, with no second question', async () => {
    const fake = fakeAdapter()
    fake.loadMessages.mockResolvedValueOnce({ ok: true, messages: [] })
    const api = {} as AskUniProposalApi
    await render(fake, api, state({ status: 'streaming' }))
    fake.loadMessages.mockResolvedValue({ ok: true, messages: [question, answer] })
    await render(
      fake,
      api,
      state({ status: 'error', errorCode: 'stream_ended', started: true, reloadTick: 1 }),
    )
    expect(host.querySelectorAll('.askuni-v2-turn.is-user')).toHaveLength(1)
    expect(host.querySelector('.askuni-v2-error')).toBeNull()
  })

  const failedTurn = state({
    status: 'error',
    errorCode: 'stream_ended',
    started: true,
    reloadTick: 1,
  })

  it('keeps a failed turn on screen when the turn before it only now arrives', async () => {
    const fake = fakeAdapter()
    fake.loadMessages.mockResolvedValueOnce({ ok: true, messages: [] })
    const api = {} as AskUniProposalApi
    await render(fake, api, state({ status: 'streaming' }))
    fake.loadMessages.mockResolvedValue({
      ok: true,
      messages: [msg('u8', 'user', 'Earlier'), msg('a8', 'assistant', 'Done.')],
    })
    await render(fake, api, failedTurn)
    expect(host.querySelectorAll('.askuni-v2-turn.is-user')).toHaveLength(2)
    expect(host.querySelector('.askuni-v2-error')).not.toBeNull()
  })

  it('lists a failed turn once when the first history read already holds it', async () => {
    const fake = fakeAdapter()
    const history = Promise.withResolvers<AskUniMessagesResult>()
    fake.loadMessages.mockReturnValueOnce(history.promise)
    const api = {} as AskUniProposalApi
    // the server had taken the turn up before the history answered: it may hold the turn
    await render(fake, api, state({ status: 'streaming', started: true }))
    await act(async () => history.resolve({ ok: true, messages: [question, answer] }))
    fake.loadMessages.mockResolvedValue({ ok: true, messages: [question, answer] })
    await render(fake, api, failedTurn)
    expect(host.querySelectorAll('.askuni-v2-turn.is-user')).toHaveLength(1)
    expect(host.querySelector('.askuni-v2-error')).toBeNull()
    expect(host.querySelector('[aria-live]')?.textContent).toBe(
      askUniText('en', 'askUniV2AnswerReady'),
    )
  })

  it('keeps the undo of a change the stored answer does not list yet', async () => {
    const fake = fakeAdapter()
    fake.loadMessages.mockResolvedValue({
      ok: true,
      messages: [question, msg('a9', 'assistant', 'Done.')],
    })
    const undo = asAskUniProposal({
      ...rows[0],
      mode: 'auto',
      status: 'applied',
      canUndo: true,
      updatedAt: '2027-01-01T03:00:01Z',
    })!
    await render(fake, {} as AskUniProposalApi, {
      ...failedTurn,
      state: { ...failedTurn.state, proposals: [undo] },
    })
    const undoShown = () => host.querySelector('button[aria-label="Undo"]')
    expect(undoShown()).not.toBeNull()
    expect(host.querySelector('[aria-live]')?.textContent).toBe(
      askUniText('en', 'askUniV2AnswerReady'),
    )
    // the next question drops the turn's own rows: the stored answer keeps the change
    const undone = { ...undo, status: 'undone', updatedAt: '2027-01-01T03:00:02Z' }
    const api = {
      undo: vi.fn(async () => ({ ok: true as const, rows: [undone] })),
    } as unknown as AskUniProposalApi
    await render(fake, api, state({ status: 'streaming', question: 'Next' }))
    await act(async () => (undoShown() as HTMLButtonElement).click())
    // undone, the row stays on the answer that never listed it
    expect(undoShown()).toBeNull()
    expect(host.querySelectorAll('.askuni-p-row')).toHaveLength(1)
  })

  it('keeps Retry when the same question’s old answer arrived before the server took this one up', async () => {
    const fake = fakeAdapter()
    const history = Promise.withResolvers<AskUniMessagesResult>()
    fake.loadMessages.mockReturnValueOnce(history.promise)
    fake.loadMessages.mockResolvedValue({ ok: true, messages: [question, answer] })
    const api = {} as AskUniProposalApi
    await render(fake, api, state({ status: 'streaming' }))
    await act(async () => history.resolve({ ok: true, messages: [question, answer] }))
    await render(fake, api, state({ status: 'streaming', started: true }))
    await render(fake, api, failedTurn)
    expect(host.querySelectorAll('.askuni-v2-turn.is-user')).toHaveLength(2)
    expect(host.querySelector('.askuni-v2-retry')).not.toBeNull()
  })

  it('keeps an applied change when the history never supplies its answer, and no waiting one', async () => {
    const fake = fakeAdapter()
    fake.loadMessages.mockResolvedValue({ ok: false, error: 'offline' })
    const applied = asAskUniProposal({
      ...rows[0],
      mode: 'auto',
      status: 'applied',
      canUndo: true,
      updatedAt: '2027-01-01T03:00:01Z',
    })!
    const undone = { ...applied, status: 'undone', updatedAt: '2027-01-01T03:00:02Z' }
    const api = {
      undo: vi.fn(async () => ({ ok: true as const, rows: [undone] })),
    } as unknown as AskUniProposalApi
    await render(fake, api, state({ status: 'streaming', proposals: [applied, rows[1]!] }))
    // Stop keeps what is applied; then the next question, before any read succeeded
    await render(fake, api, state({ status: 'stopped', proposals: [applied] }))
    expect(host.querySelectorAll('.askuni-p-row')).toHaveLength(1)
    await render(fake, api, state({ status: 'streaming', question: 'Next' }))
    expect(host.querySelectorAll('.askuni-p-row')).toHaveLength(1)
    const undo = host.querySelector('button[aria-label="Undo"]') as HTMLButtonElement
    expect(undo).not.toBeNull()
    // undone from the card that stands alone: it stays, and nothing says Mind did not answer
    await act(async () => undo.click())
    expect(host.querySelectorAll('.askuni-p-row')).toHaveLength(1)
    expect(host.querySelector('button[aria-label="Undo"]')).toBeNull()
    expect(host.textContent).not.toContain(askUniText('en', 'askUniNoticeUnavailable'))
  })

  it('says nothing of the words of an answer it only holds the card of', async () => {
    const fake = fakeAdapter()
    fake.loadMessages.mockResolvedValue({ ok: false, error: 'offline' })
    const applied = asAskUniProposal({
      ...rows[0],
      mode: 'auto',
      status: 'applied',
      updatedAt: '2027-01-01T03:00:01Z',
    })!
    const api = {} as AskUniProposalApi
    await render(fake, api, state({ status: 'streaming', proposals: [applied] }))
    await render(fake, api, { ...failedTurn, state: { ...failedTurn.state, proposals: [applied] } })
    await render(fake, api, state({ status: 'streaming', question: 'Next' }))
    expect(host.querySelectorAll('.askuni-p-row')).toHaveLength(1)
    expect(host.querySelector('.askuni-v2-notice')).toBeNull()
    expect(host.querySelector('button[aria-label="Copy"]')).toBeNull()
  })

  it('lets the history speak for an answer once it holds it, a later undo and all', async () => {
    const fake = fakeAdapter()
    const applied = asAskUniProposal({
      ...rows[0],
      mode: 'auto',
      status: 'applied',
      canUndo: true,
      updatedAt: '2027-01-01T03:00:01Z',
    })!
    const undone = { ...applied, status: 'undone', updatedAt: '2027-01-01T03:00:02Z' }
    const api = {} as AskUniProposalApi
    fake.loadMessages.mockResolvedValue({ ok: true, messages: [] })
    await render(fake, api, state({ status: 'streaming', proposals: [applied] }))
    fake.loadMessages.mockResolvedValue({
      ok: true,
      messages: [question, msg('a9', 'assistant', 'Done.', { proposals: [undone] })],
    })
    await render(fake, api, { ...failedTurn, state: { ...failedTurn.state, proposals: [applied] } })
    fake.loadMessages.mockResolvedValue({ ok: true, messages: [] })
    await render(fake, api, state({ status: 'idle' }), 'conv-2')
    fake.loadMessages.mockReturnValue(Promise.withResolvers<AskUniMessagesResult>().promise)
    await render(fake, api, state({ status: 'idle' }))
    expect(host.querySelector('button[aria-label="Undo"]')).toBeNull()
  })

  it('keeps Retry for a question that never started, though the same one is already answered', async () => {
    const fake = fakeAdapter()
    const history = Promise.withResolvers<AskUniMessagesResult>()
    fake.loadMessages.mockReturnValueOnce(history.promise)
    const api = {} as AskUniProposalApi
    await render(fake, api, state({ status: 'streaming' }))
    await act(async () => history.resolve({ ok: true, messages: [question, answer] }))
    await render(fake, api, state({ status: 'error', errorCode: 'offline' }))
    expect(host.querySelectorAll('.askuni-v2-turn.is-user')).toHaveLength(2)
    expect(host.querySelector('.askuni-v2-retry')).not.toBeNull()
  })

  it('shows the finished answer’s own steps, and announces the one in hand', async () => {
    const fake = fakeAdapter()
    fake.loadMessages.mockResolvedValue({ ok: true, messages: [] })
    const step = asAskUniStep({ tool: 'list_tasks', label: 'late tasks' })!
    const api = {} as AskUniProposalApi
    await render(fake, api, state({ status: 'streaming', steps: [step] }))
    expect(host.querySelector('[aria-live]')?.textContent).not.toBe(
      askUniText('en', 'askUniThinking'),
    )
    // the finished answer carries one step more than the stream told
    const second = asAskUniStep({ tool: 'list_meetings', label: 'this week' })!
    await render(
      fake,
      api,
      state({ status: 'done', steps: [step], message: { ...answer, steps: [step, second] } }),
    )
    expect(host.textContent).toContain('Done in 2 steps')
  })
})
