// @vitest-environment jsdom
// Mind belongs to one organization of one account. What another one said must not stay on screen.
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../src/renderer/src/locale'
import { en } from '../src/renderer/src/i18n/askuni/en'
import {
  asAskUniProposal,
  type AskUniContext,
  type AskUniMessage,
  type AskUniStreamEvent,
} from '../src/shared/askuni-api'
import { AskUniHost } from '../src/renderer/src/AskUniHost'
import {
  noteAskUniAccount,
  requestAskUniAbout,
  resetAskUniEntryForTests,
  useAskUniAbout,
  useAskUniAccountEpoch,
} from '../src/renderer/src/askuni-entry'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** a status as main pushes it: `org` null = the push names no organization */
const status = (accountId: string, org: string | null, over: Record<string, unknown> = {}) =>
  ({
    loggedIn: true,
    state: 'signed-in',
    profile: { accountId },
    ...(org ? { org: { id: org } } : {}),
    ...over,
  }) as never
const asked = { workspaceId: 'ws-a', documentId: 'd1', title: 'Plan of A' }

describe('Ask Mind and the organization', () => {
  let host: HTMLDivElement
  let root: Root
  let flags: ReturnType<typeof vi.fn>

  const flush = () =>
    act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve()
    })
  const render = async (node: ReturnType<typeof h>) => {
    await act(async () => {
      root.render(h(LocaleProvider, { initial: 'en', children: node }))
    })
    await flush()
  }
  const push = async (next: never) => {
    await act(async () => noteAskUniAccount(next))
    await flush()
  }

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    resetAskUniEntryForTests()
    localStorage.clear()
    flags = vi.fn(async () => ({ streamEnabled: true }))
    ;(window as unknown as { aiOffice: unknown }).aiOffice = { askUniFlags: flags }
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    delete (window as unknown as { aiOffice?: unknown }).aiOffice
  })

  describe('what starts the box over', () => {
    let epoch = 0
    let about: unknown
    function Probe() {
      epoch = useAskUniAccountEpoch()
      about = useAskUniAbout()
      return null
    }
    /** pushes the statuses after `from`, with a page's question waiting */
    async function after(from: never[], next: never[]) {
      await render(h(Probe))
      for (const s of from) await push(s)
      await act(async () => requestAskUniAbout(asked))
      const before = epoch
      flags.mockClear()
      for (const s of next) await push(s)
      return { moved: epoch - before, kept: about !== null, flagsRead: flags.mock.calls.length }
    }

    it('another organization of the same account: the box and the page question go', async () => {
      const got = await after([status('a', 'o1')], [status('a', 'o2')])
      expect(got).toEqual({ moved: 1, kept: false, flagsRead: 1 })
    })

    it('the first organization: the context is read again, the page question stays', async () => {
      const got = await after([status('a', null, { state: 'refreshing' })], [status('a', 'o1')])
      expect(got).toEqual({ moved: 1, kept: true, flagsRead: 1 })
    })

    it('an organization named with the account changes nothing', async () => {
      await render(h(Probe))
      await push(status('a', 'o1'))
      expect(epoch).toBe(0)
      await push(status('a', 'o1'))
      expect(epoch).toBe(0)
    })

    it.each([
      ['the list could not be read', { orgsError: 'network' }],
      ['it is refreshing', { state: 'refreshing' }],
      ['the server is unreachable', { loggedIn: false, state: 'server-unreachable' }],
      ['the keystore is locked', { loggedIn: false, state: 'keystore-locked' }],
    ])('an organization missing for a moment is no change (%s)', async (_why, over) => {
      const got = await after([status('a', 'o1')], [status('a', null, over), status('a', 'o1')])
      expect(got).toEqual({ moved: 0, kept: true, flagsRead: 0 })
    })

    it('another one after such a moment is a change', async () => {
      const got = await after(
        [status('a', 'o1')],
        [status('a', null, { orgsError: 'network' }), status('a', 'o2')],
      )
      expect(got).toMatchObject({ moved: 1, kept: false })
    })

    it('an organization main says is gone takes the box with it', async () => {
      const got = await after([status('a', 'o1')], [status('a', null)])
      expect(got).toEqual({ moved: 1, kept: false, flagsRead: 1 })
    })

    it('another account starts the organization afresh', async () => {
      await render(h(Probe))
      await push(status('a', 'o1'))
      await push(status('b', null, { state: 'refreshing' }))
      expect(epoch).toBe(1)
      await act(async () => requestAskUniAbout(asked))
      await push(status('b', 'o2'))
      // b had none yet: its first is read, and what a page asked meanwhile stays
      expect(epoch).toBe(2)
      expect(about).not.toBeNull()
    })
  })

  describe('a conversation on screen', () => {
    const WS = (id: string) => ({ id, name: 'Workspace ' + id })
    const ctxOf = (id: string): AskUniContext => ({
      workspaces: [WS(id)],
      currentWorkspaceId: id,
      signedIn: true,
    })
    const proposal = asAskUniProposal({
      id: 'p1',
      messageId: 'm2',
      tool: 'create_task',
      level: 'l1',
      status: 'pending',
      updatedAt: '2026-10-22T00:00:00Z',
      preview: {
        target: { kind: 'task', id: '', title: 'Task of A' },
        fields: [{ field: 'title', type: 'text', from: null, to: 'Task of A', options: [] }],
      },
    })!
    const stored: AskUniMessage[] = [
      { id: 'm1', role: 'user', content: 'Ask of A', citations: [], createdAt: '2026-10-22' },
      {
        id: 'm2',
        role: 'assistant',
        content: 'Answer of A',
        citations: [],
        createdAt: '2026-10-22',
        proposals: [proposal],
      },
    ]
    const box = () => host.querySelector('textarea') as HTMLTextAreaElement
    const ask = async (question: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
          box(),
          question,
        )
        box().dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => {
        box().dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        )
      })
      await flush()
    }

    it('goes with its organization, and a running answer does not write into the new box', async () => {
      let emit: (ev: AskUniStreamEvent) => void = () => {}
      let runs = 0
      const cancel = vi.fn(async () => ({ ok: true }))
      let current = 'a'
      const context = vi.fn(async () => ctxOf(current))
      ;(window as unknown as { aiOffice: unknown }).aiOffice = {
        askUniFlags: flags,
        uniworkAskUni: vi.fn(),
        uniworkAskUniContext: context,
        askUniStream: vi.fn(async () => ({ ok: true, requestId: `r${++runs}` })),
        askUniStreamCancel: cancel,
        onAskUniStreamEvent: (cb: typeof emit) => ((emit = cb), () => {}),
        askUniMessages: vi.fn(async () => ({ ok: true, messages: stored })),
        askUniConversations: vi.fn(async () => ({ ok: true, conversations: [] })),
        askUniProposalApply: vi.fn(),
        askUniProposalReject: vi.fn(),
        askUniProposalUndo: vi.fn(),
        askUniProposalEdit: vi.fn(),
        askUniProposalApplyMany: vi.fn(),
        askUniProposalUndoMany: vi.fn(),
        askUniCapabilities: vi.fn(async () => ({
          ok: true,
          enabled: true,
          autoModel: '',
          models: [],
          actions: { enabled: true, ceiling: 'ask', mode: 'ask' },
        })),
      }
      noteAskUniAccount(status('a', 'o1'))
      await render(h(AskUniHost, {}))

      await ask('Ask of A')
      await act(async () =>
        emit({ type: 'run', requestId: 'r1', conversationId: 'c-a', runId: 'run-1' }),
      )
      await act(async () => emit({ type: 'done', requestId: 'r1', message: stored[1]! }))
      await flush()
      const regenerate = () => host.querySelector(`button[aria-label="${en.askUniV2Regenerate}"]`)
      const apply = () =>
        [...host.querySelectorAll('button')].find((b) => b.textContent === 'Apply')
      expect(host.textContent).toContain('Answer of A')
      expect(regenerate()).not.toBeNull()
      expect(apply()).toBeDefined()
      await ask('More of A')
      await act(async () =>
        emit({ type: 'run', requestId: 'r2', conversationId: 'c-a', runId: 'run-2' }),
      )
      await act(async () => emit({ type: 'delta', requestId: 'r2', text: 'Still about A' }))

      current = 'b'
      await push(status('a', 'o2'))

      expect(host.textContent).not.toContain('Answer of A')
      expect(host.textContent).not.toContain('Still about A')
      expect(regenerate()).toBeNull()
      expect(apply()).toBeUndefined()
      expect(context).toHaveBeenCalledTimes(2)
      expect(cancel).toHaveBeenCalledWith({ requestId: 'r2' })
      await act(async () => emit({ type: 'delta', requestId: 'r2', text: ' and more of A' }))
      expect(host.textContent).not.toContain('more of A')
    })
  })
})
