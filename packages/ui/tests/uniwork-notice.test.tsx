/** @vitest-environment jsdom */
// The Mind notice, one rule for the six editors: the words follow where the question goes (bound to
// UniWork or not, never the path), the confirmation is kept for account and organization only, and
// Send waits until all three are known, but never for good.
import { act, createElement, createRef, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  UNIWORK_ACK_STORAGE_KEY,
  UNIWORK_NOTICE_WAIT_MS,
  ack,
  clearUniworkAcks,
  isAcked,
  uniworkNotice,
  useUniworkBinding,
  useUniworkNotice,
  type UniworkNoticeFacts,
} from '../src/ai-uniwork-composer'
import { AiComposer } from '../src/AiComposer'

const signedIn = { signedIn: true, accountId: 'acct-1', orgId: 'org-1', orgName: 'Org One' }
const known: UniworkNoticeFacts = { status: signedIn, bound: false, waitedTooLong: false }
const key = { account: 'acct-1', org: 'org-1' }

describe('the notice rule', () => {
  it.each([
    ['a blank or saved file on the computer', {}, 'local', false, key],
    [
      'a UniWork document, and a file just saved into UniWork',
      { bound: true },
      'document',
      false,
      key,
    ],
    [
      'another organization',
      { status: { ...signedIn, orgId: 'org-2' } },
      'local',
      false,
      { account: 'acct-1', org: 'org-2' },
    ],
    [
      'another account',
      { status: { ...signedIn, accountId: 'acct-2' } },
      'local',
      false,
      { account: 'acct-2', org: 'org-1' },
    ],
    ['the status not read yet', { status: null }, 'local', true, { account: '', org: '' }],
    [
      'signed in, the account not named yet',
      { status: { signedIn: true } },
      'local',
      true,
      { account: '', org: '' },
    ],
    ['the binding not answered yet', { bound: null }, 'document', true, key],
    [
      'the status that never came',
      { status: null, waitedTooLong: true },
      'local',
      false,
      { account: '', org: '' },
    ],
    [
      'the binding that never came: words that claim no place',
      { bound: null, waitedTooLong: true },
      'document',
      false,
      key,
    ],
    ['signed out', { status: { signedIn: false } }, 'local', false, { account: '', org: '' }],
    [
      'a host that cannot name the organization: nothing to wait for, nothing to keep',
      { status: { signedIn: true, identityUnavailable: true, orgName: 'Org One' } },
      'local',
      false,
      { account: '', org: '' },
    ],
    [
      'nothing to read a status from',
      { status: undefined },
      'local',
      false,
      { account: '', org: '' },
    ],
  ] as const)('%s', (_case, facts, variant, waiting, ackKey) => {
    const notice = uniworkNotice({ ...known, ...facts })
    expect(notice.variant).toBe(variant)
    expect(notice.waiting).toBe(waiting)
    expect(notice.ackKey).toEqual(ackKey)
  })
})

describe('the confirmation', () => {
  beforeEach(() => {
    localStorage.clear()
    clearUniworkAcks()
  })

  it('is kept for the account and the organization, whatever the file', () => {
    ack(key)
    expect(isAcked(key)).toBe(true)
    expect(JSON.parse(localStorage.getItem(UNIWORK_ACK_STORAGE_KEY)!)).toEqual(['acct-1|org-1'])
    expect(isAcked({ account: 'acct-1', org: 'org-2' })).toBe(false)
    expect(isAcked({ account: 'acct-2', org: 'org-1' })).toBe(false)
  })

  it('counts one stored under an old per-file key, for that account and organization alone', () => {
    localStorage.setItem(UNIWORK_ACK_STORAGE_KEY, JSON.stringify(['acct-1|org-1|C:\\a.docx']))
    expect(isAcked(key)).toBe(true)
    expect(isAcked({ account: 'acct-1', org: 'org-10' })).toBe(false)
    expect(isAcked({ account: 'acct-1', org: 'org' })).toBe(false)
    expect(isAcked({ account: 'acct-2', org: 'org-1' })).toBe(false)
  })
})

let root: Root | null = null
let container: HTMLElement | null = null

function mount(node: ReactNode): void {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root!.render(node))
}
const render = (node: ReactNode): void => act(() => root!.render(node))
const settle = async (): Promise<void> => {
  await act(async () => {})
  await act(async () => {})
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
afterEach(() => {
  if (root) act(() => root!.unmount())
  container?.remove()
  root = container = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
  clearUniworkAcks()
  localStorage.clear()
})

describe('useUniworkNotice', () => {
  let seen: ReturnType<typeof useUniworkNotice>
  function Probe(props: { status: typeof signedIn | null; bound: boolean | null }) {
    seen = useUniworkNotice(props.status, props.bound)
    return null
  }
  const bridge = () => {
    ;(window as unknown as { uniworkCloudStatus: unknown }).uniworkCloudStatus = {}
  }

  it('holds Send while the status is unread, and gives up after a while', () => {
    vi.useFakeTimers()
    bridge()
    mount(createElement(Probe, { status: null, bound: false }))
    expect(seen.blocked).toBe(true)
    expect(seen.needsAck).toBe(false)
    act(() => vi.advanceTimersByTime(UNIWORK_NOTICE_WAIT_MS))
    // the card shows now; its confirmation is held in memory only
    expect(seen.blocked).toBe(true)
    expect(seen.needsAck).toBe(true)
    expect(seen.disclosure.waiting).toBe(false)
  })

  it('lets a confirmed person send as soon as all three are known', () => {
    bridge()
    ack(key)
    mount(createElement(Probe, { status: null, bound: null }))
    expect(seen.blocked).toBe(true)
    render(createElement(Probe, { status: signedIn, bound: null }))
    expect(seen.blocked).toBe(true)
    render(createElement(Probe, { status: signedIn, bound: false }))
    expect(seen.blocked).toBe(false)
    expect(seen.disclosure.variant).toBe('local')
    expect(seen.disclosure.orgName).toBe('Org One')
  })

  it('has nothing to wait for without a status bridge', () => {
    mount(createElement(Probe, { status: null, bound: false }))
    expect(seen.disclosure.waiting).toBe(false)
    expect(seen.needsAck).toBe(true)
  })
})

describe('useUniworkBinding', () => {
  let seen: boolean | null
  type Api = Parameters<typeof useUniworkBinding>[0]
  function Probe(props: { api: Api; path: string | null }) {
    seen = useUniworkBinding(props.api, props.path)
    return null
  }
  const apiOf = (answer: () => boolean) => {
    const pings = new Set<(path: string) => void>()
    const api: Api = {
      uniworkState: async () => ({ bound: answer() }),
      onUniworkStateChanged: (cb) => {
        pings.add(cb)
        return () => pings.delete(cb)
      },
    }
    return { api, ping: () => pings.forEach((cb) => cb('/any')) }
  }

  it('asks for the open file, keeps the last answer while asking again, and hears pings', async () => {
    let bound = false
    const { api, ping } = apiOf(() => bound)
    mount(createElement(Probe, { api, path: '/a' }))
    expect(seen).toBeNull()
    await settle()
    expect(seen).toBe(false)
    // a local file saved into UniWork while open: a new path, then the words follow
    bound = true
    render(createElement(Probe, { api, path: '/uniwork/a' }))
    expect(seen).toBe(false)
    await settle()
    expect(seen).toBe(true)
    bound = false
    act(() => ping())
    await settle()
    expect(seen).toBe(false)
  })

  it('a blank file is not in UniWork, and neither is one with no way to ask', () => {
    mount(createElement(Probe, { api: apiOf(() => true).api, path: null }))
    expect(seen).toBe(false)
    render(createElement(Probe, { api: undefined, path: '/a' }))
    expect(seen).toBe(false)
  })

  it('a state that cannot be read stays unknown: no location is claimed', async () => {
    const failing: Api = { uniworkState: async () => Promise.reject(new Error('gone')) }
    mount(createElement(Probe, { api: failing, path: '/a' }))
    await settle()
    expect(seen).toBeNull()
  })

  it('a file that gets its path is unknown until the answer is there', async () => {
    const { api } = apiOf(() => true)
    mount(createElement(Probe, { api, path: null }))
    render(createElement(Probe, { api, path: '/a' }))
    expect(seen).toBeNull()
    await settle()
    expect(seen).toBe(true)
  })

  it('a web frame is the UniWork document', () => {
    const api: Api = {
      capabilities: { platform: 'web' },
      uniworkState: async () => ({ bound: false }),
    }
    mount(createElement(Probe, { api, path: '/a' }))
    expect(seen).toBe(true)
  })
})

describe('the composer while the notice waits', () => {
  it('keeps the sentence in view, shows no card and sends nothing', () => {
    const onSend = vi.fn()
    const composer = (waiting: boolean) =>
      createElement(AiComposer, {
        value: 'hello',
        busy: false,
        placeholder: '',
        sendLabel: 'Send',
        stopLabel: 'Stop',
        textareaRef: createRef<HTMLTextAreaElement>(),
        onChange: () => {},
        onSend,
        onStop: () => {},
        uniwork: {
          lang: 'en',
          disclosure: { ackKey: key, variant: 'local', orgName: 'Org One', waiting },
        },
      })
    mount(composer(true))
    expect(container!.querySelector('.ai-uniwork-disclosure')).toBeNull()
    expect(container!.querySelector('.ai-uniwork-disclosure-short')).not.toBeNull()
    const send = () => container!.querySelector<HTMLButtonElement>('.ai-send-btn')!
    expect(send().disabled).toBe(true)
    act(() => send().click())
    act(() => {
      container!
        .querySelector('textarea')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onSend).not.toHaveBeenCalled()
    // known, and this person has not confirmed: the card
    render(composer(false))
    expect(container!.querySelector('.ai-uniwork-disclosure-ack')).not.toBeNull()
  })
})
