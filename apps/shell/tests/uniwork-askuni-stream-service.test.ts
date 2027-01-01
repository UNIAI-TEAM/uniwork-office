import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AskUniStreamClient,
  AskUniStreamPayload,
  AskUniStreamTerminal,
} from '../src/main/uniwork-askuni/stream-client'
import {
  createAskUniFlags,
  createAskUniStreamService,
  parseStreamRequest,
  type AskUniStreamSender,
  type AskUniStreamServiceDeps,
} from '../src/main/uniwork-askuni/stream-service'
import {
  ASKUNI_V2_CHANNELS,
  type AskUniStreamEvent,
  type AskUniStreamRequest,
} from '../src/shared/askuni-api'

/**
 * UNI-2076 s1: the Ask UNI v2 stream service behind `uniwork:askuni:stream*`:
 * request validation, the workspace check, events to the asking sender only,
 * cancel / sender destroyed / sign-out, one stream per sender, exactly one
 * terminal event per request, and the `ask_uni_stream` flag read.
 */

const WS = '01J8X4K2M0N1P2Q3R4S5T6U7V8'
const CONV = '01K4AICONV000000000000001'

const DONE: AskUniStreamTerminal = {
  type: 'done',
  message: {
    id: 'm1',
    role: 'assistant',
    content: 'hi',
    citations: [],
    createdAt: '2026-10-21T08:00:00Z',
  },
}

/** a stream client the test drives: each call waits until the test ends it */
function controlledClient() {
  const calls: Array<{
    req: AskUniStreamRequest
    signal: AbortSignal
    emit(ev: AskUniStreamPayload): void
    end(t: AskUniStreamTerminal): void
    /** the terminal the server itself sent, as the real client tells it */
    serverEnd(t: AskUniStreamTerminal): void
  }> = []
  const stop = vi.fn(async (_workspaceId: string, _runId: string) => true)
  const client: AskUniStreamClient = {
    stop,
    stream: (req, { signal, onEvent, onServerEnd }) =>
      new Promise<AskUniStreamTerminal>((resolve) => {
        const serverEnd = (t: AskUniStreamTerminal) => {
          onServerEnd?.()
          resolve(t)
        }
        const call = { req, signal, emit: onEvent, end: resolve, serverEnd }
        calls.push(call)
        // a real client returns cancelled once its signal fires
        signal.addEventListener('abort', () => resolve({ type: 'error', code: 'cancelled' }), {
          once: true,
        })
      }),
  }
  return { client, calls, stop }
}

function sender(id: number) {
  const sent: AskUniStreamEvent[] = []
  const channels: string[] = []
  const listeners = new Set<() => void>()
  const navListeners = new Set<() => void>()
  let destroyed = false
  const s: AskUniStreamSender & {
    sent: AskUniStreamEvent[]
    channels: string[]
    destroy(): void
    navigate(): void
    listenerCount(): number
  } = {
    id,
    sent,
    channels,
    isDestroyed: () => destroyed,
    send: (channel: string, ev: AskUniStreamEvent) => {
      channels.push(channel)
      sent.push(ev)
    },
    once: (_name: 'destroyed', fn: () => void) => {
      listeners.add(fn)
    },
    on: (_name: 'did-navigate', fn: () => void) => {
      navListeners.add(fn)
    },
    removeListener: (name: 'destroyed' | 'did-navigate', fn: () => void) => {
      ;(name === 'destroyed' ? listeners : navListeners).delete(fn)
    },
    destroy() {
      destroyed = true
      for (const fn of [...listeners]) fn()
    },
    navigate() {
      for (const fn of [...navListeners]) fn()
    },
    listenerCount: () => listeners.size + navListeners.size,
  }
  return s
}

const tick = () => new Promise((r) => setTimeout(r, 0))
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await tick()
}

function setup(over: Partial<AskUniStreamServiceDeps> = {}) {
  const { client, calls, stop } = controlledClient()
  let scope: string | null = 'acc_1:org_a'
  let n = 0
  const checkWorkspace = vi.fn(async (id: string) => (id === WS ? null : ('error' as const)))
  const deps: AskUniStreamServiceDeps = {
    isSignedIn: () => scope !== null,
    scopeKey: () => scope,
    checkWorkspace,
    client,
    newRequestId: () => `req_${++n}`,
    scopeCheckMs: 10,
    ...over,
  }
  const service = createAskUniStreamService(deps)
  return {
    service,
    calls,
    stop,
    checkWorkspace,
    setScope: (s: string | null) => void (scope = s),
  }
}

const valid = (over: Record<string, unknown> = {}) => ({
  workspaceId: WS,
  question: '  task nào quá hạn?  ',
  locale: 'vi',
  ...over,
})

afterEach(() => vi.useRealTimers())

describe('parseStreamRequest', () => {
  it('keeps the contract fields only, trims the question', () => {
    expect(
      parseStreamRequest(
        valid({
          conversationId: CONV,
          focus: { kind: 'room', id: 'room_1', extra: 1 },
          mentions: [{ kind: 'member', id: 'usr_1' }],
          model: 'opus',
          effort: 'low',
          token: 'x',
        }),
      ),
    ).toEqual({
      workspaceId: WS,
      conversationId: CONV,
      question: 'task nào quá hạn?',
      locale: 'vi',
      focus: { kind: 'room', id: 'room_1' },
      mentions: [{ kind: 'member', id: 'usr_1' }],
      model: 'opus',
      effort: 'low',
    })
  })

  it.each([
    ['no question', { question: '   ' }],
    ['a too long question', { question: 'x'.repeat(2001) }],
    ['a bad locale', { locale: 'fr' }],
    ['a bad workspace id', { workspaceId: '../x' }],
    ['a bad conversation id', { conversationId: 'a b' }],
    ['a focus kind the server does not accept', { focus: { kind: 'member', id: 'u1' } }],
    ['a focus with a bad id', { focus: { kind: 'task', id: '../1' } }],
    ['a mention kind the server does not accept', { mentions: [{ kind: 'room', id: 'r1' }] }],
    [
      'six mentions',
      { mentions: Array.from({ length: 6 }, (_, i) => ({ kind: 'task', id: `t${i}` })) },
    ],
    ['mentions not an array', { mentions: { kind: 'task', id: 't1' } }],
    ['a bad model', { model: 'gpt' }],
    ['a bad effort', { effort: 'max' }],
  ])('refuses %s', (_name, over) => {
    expect(parseStreamRequest(valid(over))).toBeNull()
  })

  it('accepts the Auto model and refuses a non-object', () => {
    expect(parseStreamRequest(valid({ model: '' }))).toMatchObject({ model: '' })
    expect(parseStreamRequest(null)).toBeNull()
    expect(parseStreamRequest([])).toBeNull()
  })
})

describe('start', () => {
  it('refuses a bad request, signed out and an unknown workspace without calling the client', async () => {
    const { service, calls, setScope } = setup()
    const s = sender(1)
    expect(await service.start(s, valid({ locale: 'xx' }))).toEqual({ ok: false, error: 'error' })
    expect(await service.start(s, valid({ workspaceId: 'ws_other' }))).toEqual({
      ok: false,
      error: 'error',
    })
    setScope(null)
    expect(await service.start(s, valid())).toEqual({ ok: false, error: 'signed_out' })
    await flush()
    expect(calls).toHaveLength(0)
  })

  it('a workspace list failure maps to its code', async () => {
    const { service } = setup({ checkWorkspace: async () => 'offline' })
    expect(await service.start(sender(1), valid())).toEqual({ ok: false, error: 'offline' })
  })

  it('returns a requestId and pushes every event, then one terminal, to that sender only', async () => {
    const { service, calls } = setup()
    const a = sender(1)
    const b = sender(2)
    expect(await service.start(a, valid())).toEqual({ ok: true, requestId: 'req_1' })
    await flush()
    expect(calls[0].req.question).toBe('task nào quá hạn?')
    calls[0].emit({ type: 'run', runId: 'r1', conversationId: CONV })
    calls[0].emit({ type: 'delta', text: 'hi' })
    calls[0].end(DONE)
    await flush()
    expect(a.channels.every((c) => c === ASKUNI_V2_CHANNELS.streamEvent)).toBe(true)
    expect(a.sent).toEqual([
      { type: 'run', requestId: 'req_1', runId: 'r1', conversationId: CONV },
      { type: 'delta', requestId: 'req_1', text: 'hi' },
      { ...DONE, requestId: 'req_1' },
    ])
    expect(b.sent).toEqual([])
    expect(service.active()).toBe(0)
  })

  it('never forwards a terminal the client emitted as an event, nor anything after the terminal', async () => {
    const { service, calls } = setup()
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    calls[0].emit(DONE as AskUniStreamPayload)
    calls[0].end({ type: 'error', code: 'stream_ended' })
    await flush()
    calls[0].emit({ type: 'delta', text: 'late' })
    expect(a.sent).toEqual([
      { type: 'error', requestId: 'req_1', code: 'stream_ended', unconfirmed: true },
    ])
  })

  it('a client that throws still ends with exactly one error event', async () => {
    const a = sender(1)
    const { service } = setup({
      client: {
        stop: async () => true,
        stream: async () => {
          throw new Error('boom')
        },
      },
    })
    await service.start(a, valid())
    await flush()
    expect(a.sent).toEqual([
      { type: 'error', requestId: 'req_1', code: 'error', unconfirmed: true },
    ])
  })

  it('a new stream of the same sender cancels the older one; other senders keep theirs', async () => {
    const { service, calls } = setup()
    const a = sender(1)
    const b = sender(2)
    await service.start(a, valid())
    await service.start(b, valid())
    await flush()
    await service.start(a, valid())
    await flush()
    expect(calls[0].signal.aborted).toBe(true)
    expect(calls[1].signal.aborted).toBe(false)
    expect(a.sent).toEqual([{ type: 'error', requestId: 'req_1', code: 'cancelled' }])
    expect(service.active()).toBe(2)
  })
})

describe('cancel', () => {
  it('the asking sender cancels its own request: one cancelled terminal', async () => {
    const { service, calls } = setup()
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    calls[0].emit({ type: 'delta', text: 'x' })
    expect(service.cancel(a, { requestId: 'req_1' })).toEqual({ ok: true })
    await flush()
    expect(calls[0].signal.aborted).toBe(true)
    expect(a.sent.filter((e) => e.type === 'error')).toEqual([
      { type: 'error', requestId: 'req_1', code: 'cancelled' },
    ])
    expect(service.active()).toBe(0)
  })

  it('a cancel from another sender is refused and changes nothing', async () => {
    const { service, calls } = setup()
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    expect(service.cancel(sender(2), { requestId: 'req_1' })).toEqual({
      ok: false,
      error: 'forbidden',
    })
    expect(calls[0].signal.aborted).toBe(false)
    expect(service.active()).toBe(1)
  })

  it('an unknown or finished request is a no-op ok; a bad input is error', async () => {
    const { service } = setup()
    expect(service.cancel(sender(1), { requestId: 'req_9' })).toEqual({ ok: true })
    expect(service.cancel(sender(1), { requestId: 5 })).toEqual({ ok: false, error: 'error' })
    expect(service.cancel(sender(1), null)).toEqual({ ok: false, error: 'error' })
  })

  it('a destroyed sender aborts its stream and gets nothing', async () => {
    const { service, calls } = setup()
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    a.destroy()
    await flush()
    expect(calls[0].signal.aborted).toBe(true)
    expect(a.sent).toEqual([])
    expect(service.active()).toBe(0)
  })

  it('a sign-out or account switch aborts every stream with cancelled', async () => {
    const { service, calls, setScope } = setup()
    const a = sender(1)
    const b = sender(2)
    await service.start(a, valid())
    await service.start(b, valid())
    await flush()
    setScope('acc_2:org_a')
    await new Promise((r) => setTimeout(r, 30))
    await flush()
    expect(calls.every((c) => c.signal.aborted)).toBe(true)
    expect(a.sent).toEqual([{ type: 'error', requestId: 'req_1', code: 'cancelled' }])
    expect(b.sent).toEqual([{ type: 'error', requestId: 'req_2', code: 'cancelled' }])
  })

  it('an event that arrives after the scope changed is not forwarded', async () => {
    const { service, calls, setScope } = setup({ scopeCheckMs: 60_000 })
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    setScope(null)
    calls[0].emit({ type: 'delta', text: 'other account' })
    await flush()
    expect(a.sent).toEqual([{ type: 'error', requestId: 'req_1', code: 'cancelled' }])
  })

  it('abortAll cancels every stream', async () => {
    const { service, calls } = setup()
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    service.abortAll()
    await flush()
    expect(calls[0].signal.aborted).toBe(true)
    expect(a.sent).toEqual([{ type: 'error', requestId: 'req_1', code: 'cancelled' }])
  })
})

describe('s1f: terminals and watchers (reviewer_be r1)', () => {
  it('RB-1: a done that lands after an account switch (before the next scope tick) is cancelled', async () => {
    const { service, calls, setScope } = setup({ scopeCheckMs: 60_000 })
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    calls[0].emit({ type: 'run', runId: 'r1', conversationId: CONV })
    setScope('acc_2:org_a')
    calls[0].end(DONE)
    await flush()
    expect(a.sent).toEqual([
      { type: 'run', requestId: 'req_1', runId: 'r1', conversationId: CONV },
      { type: 'error', requestId: 'req_1', code: 'cancelled' },
    ])
    expect(calls[0].signal.aborted).toBe(true)
    expect(service.active()).toBe(0)
  })

  it('RB-1: an error terminal after a sign-out is cancelled too, and a rejection after a switch', async () => {
    const { service, calls, setScope } = setup({ scopeCheckMs: 60_000 })
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    setScope(null)
    calls[0].end({ type: 'error', code: 'provider_error' })
    await flush()
    expect(a.sent).toEqual([{ type: 'error', requestId: 'req_1', code: 'cancelled' }])

    let scope = 'acc_1:org_a'
    const b = sender(2)
    const rejecting = createAskUniStreamService({
      isSignedIn: () => true,
      scopeKey: () => scope,
      checkWorkspace: async () => null,
      client: {
        stop: async () => true,
        stream: async () => {
          scope = 'acc_2:org_a'
          throw new Error('boom')
        },
      },
      newRequestId: () => 'req_x',
      scopeCheckMs: 60_000,
    })
    await rejecting.start(b, valid())
    await flush()
    expect(b.sent).toEqual([{ type: 'error', requestId: 'req_x', code: 'cancelled' }])
  })

  it('RB-1: a terminal in an unchanged scope is still delivered as is', async () => {
    const { service, calls } = setup({ scopeCheckMs: 60_000 })
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    calls[0].end(DONE)
    await flush()
    expect(a.sent).toEqual([{ ...DONE, requestId: 'req_1' }])
  })

  it('RB-3: the shell page navigating (reload) aborts its stream, sends nothing and drops its listeners', async () => {
    const { service, calls } = setup()
    const a = sender(1)
    await service.start(a, valid())
    await flush()
    expect(a.listenerCount()).toBe(2)
    a.navigate()
    await flush()
    expect(calls[0].signal.aborted).toBe(true)
    expect(a.sent).toEqual([])
    expect(service.active()).toBe(0)
    expect(a.listenerCount()).toBe(0)
  })

  it('RB-8: a sender destroyed while the workspace check is pending never starts a stream', async () => {
    let release!: (code: null) => void
    const { service, calls } = setup({
      checkWorkspace: () => new Promise((resolve) => (release = resolve)),
    })
    const a = sender(1)
    const started = service.start(a, valid())
    a.destroy()
    release(null)
    expect(await started).toEqual({ ok: false, error: 'error' })
    await flush()
    expect(calls).toHaveLength(0)
    expect(service.active()).toBe(0)
  })

  it('RB-8: an account switch while the workspace check is pending is cancelled with no stream', async () => {
    let release!: (code: null) => void
    const { service, calls, setScope } = setup({
      checkWorkspace: () => new Promise((resolve) => (release = resolve)),
    })
    const a = sender(1)
    const started = service.start(a, valid())
    setScope('acc_2:org_a')
    release(null)
    expect(await started).toEqual({ ok: false, error: 'cancelled' })
    await flush()
    expect(calls).toHaveLength(0)
    expect(a.sent).toEqual([])
  })
})

describe('createAskUniFlags', () => {
  it('reads the flag once per scope within the TTL', async () => {
    let now = 1_000
    const read = vi.fn(async () => true)
    const flags = createAskUniFlags({
      isSignedIn: () => true,
      scopeKey: () => 'acc_1:org_a',
      read,
      now: () => now,
    })
    expect(await flags.flags()).toEqual({ streamEnabled: true })
    expect(await flags.flags()).toEqual({ streamEnabled: true })
    expect(read).toHaveBeenCalledTimes(1)
    now += 61_000
    await flags.flags()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('a scope change reads again', async () => {
    let scope = 'acc_1:org_a'
    const read = vi.fn(async () => scope === 'acc_1:org_a')
    const flags = createAskUniFlags({ isSignedIn: () => true, scopeKey: () => scope, read })
    expect(await flags.flags()).toEqual({ streamEnabled: true })
    scope = 'acc_1:org_b'
    expect(await flags.flags()).toEqual({ streamEnabled: false })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('keeps Mind off through a failed refresh, for the same scope only', async () => {
    let now = 1_000
    let scope = 'acc_1:org_a'
    let fail = false
    const flags = createAskUniFlags({
      isSignedIn: () => true,
      scopeKey: () => scope,
      read: async () => {
        if (fail) throw new Error('500')
        return 'off' as const
      },
      now: () => now,
    })
    expect(await flags.flags()).toEqual({ streamEnabled: false, mindOff: true })
    fail = true
    now += 61_000
    expect(await flags.flags()).toEqual({ streamEnabled: false, mindOff: true })
    scope = 'acc_1:org_b'
    expect(await flags.flags()).toEqual({ streamEnabled: false })
  })

  it('remembers Mind off for a scope left and come back to', async () => {
    let scope = 'acc_1:org_a'
    let fail = false
    let on = false
    const flags = createAskUniFlags({
      isSignedIn: () => true,
      scopeKey: () => scope,
      read: async () => {
        if (fail) throw new Error('500')
        return scope === 'acc_1:org_a' && !on ? 'off' : true
      },
    })
    await flags.flags()
    scope = 'acc_1:org_b'
    await flags.flags()
    scope = 'acc_1:org_a'
    fail = true
    expect(await flags.flags()).toEqual({ streamEnabled: false, mindOff: true })
    // until the server says otherwise
    fail = false
    on = true
    expect(await flags.flags()).toEqual({ streamEnabled: true })
  })

  const ON = { streamEnabled: true }
  const OFF = { streamEnabled: false, mindOff: true }

  /** reads answered by hand, in any order */
  function byHand() {
    const at = { scope: 'acc_1:org_a' as string | null, now: 0 }
    const reads: Array<{ answer(read: boolean | 'off'): void; fail(): void }> = []
    const flags = createAskUniFlags({
      isSignedIn: () => at.scope !== null,
      scopeKey: () => at.scope,
      now: () => at.now,
      read: () => {
        const { promise, resolve, reject } = Promise.withResolvers<boolean | 'off'>()
        reads.push({ answer: resolve, fail: () => reject(new Error('500')) })
        return promise
      },
    })
    return { at, reads, flags }
  }

  it.each([
    ['last', [1, 0]],
    ['first', [0, 1]],
  ])('the newest of two overlapping reads wins when the older answers %s', async (_name, order) => {
    const { at, reads, flags } = byHand()
    const asked = [flags.flags(), flags.flags()]
    for (const i of order) {
      reads[i].answer(i === 0 ? true : 'off')
      await asked[i]
    }
    expect(await asked[1]).toEqual(OFF)
    // whoever asked first is not told the older answer after the newer one
    if (order[0] === 1) expect(await asked[0]).toEqual(OFF)
    expect(await flags.flags()).toEqual(OFF)
    expect(reads).toHaveLength(2)
    // and a failed refresh keeps it off
    at.now += 61_000
    const refresh = flags.flags()
    reads[2].fail()
    expect(await refresh).toEqual(OFF)
  })

  it('a newer on is not undone by an older off, nor by an older failure', async () => {
    for (const settle of ['answer', 'fail'] as const) {
      const { reads, flags } = byHand()
      const asked = [flags.flags(), flags.flags()]
      reads[1].answer(true)
      await asked[1]
      reads[0][settle]('off')
      expect(await asked[0]).toEqual(ON)
      expect(await flags.flags()).toEqual(ON)
    }
  })

  it('an older off stands when the newer read fails', async () => {
    const { reads, flags } = byHand()
    const asked = [flags.flags(), flags.flags()]
    reads[0].answer('off')
    await asked[0]
    reads[1].fail()
    expect(await asked[1]).toEqual(OFF)
    expect(await flags.flags()).toEqual(OFF)
  })

  it('drops what was asked before the account or organization changed', async () => {
    const { at, reads, flags } = byHand()
    const first = flags.flags()
    at.scope = 'acc_1:org_b'
    const second = flags.flags()
    at.scope = 'acc_1:org_a'
    const third = flags.flags()
    // asked in org_a too, but before it was left
    reads[0].answer(true)
    reads[2].answer('off')
    reads[1].answer(true)
    expect(await Promise.all([first, second, third])).toEqual([OFF, OFF, OFF])
    expect(await flags.flags()).toEqual(OFF)
  })

  it.each(['fails', 'hangs'])(
    'a dropped request is told the fresh answer when the newest one %s',
    async (newest) => {
      const { at, reads, flags } = byHand()
      const dropped = flags.flags()
      at.scope = 'acc_1:org_b'
      const older = flags.flags()
      const newer = flags.flags()
      if (newest === 'fails') {
        reads[2].fail()
        await newer
      }
      reads[1].answer('off')
      await older
      reads[0].answer(true)
      expect(await dropped).toEqual(OFF)
    },
  )

  it('answers for the organization shown now when it changed during the read', async () => {
    const { at, reads, flags } = byHand()
    const first = flags.flags()
    at.scope = 'acc_1:org_b'
    reads[0].answer(true)
    await flush()
    reads[1].answer('off')
    expect(await first).toEqual(OFF)
  })

  it('drops what was asked before a sign-out', async () => {
    const { at, reads, flags } = byHand()
    const first = flags.flags()
    at.scope = null
    expect(await flags.flags()).toEqual({ streamEnabled: false })
    at.scope = 'acc_1:org_a'
    const second = flags.flags()
    reads[1].answer('off')
    await second
    reads[0].answer(true)
    expect(await first).toEqual(OFF)
    expect(await flags.flags()).toEqual(OFF)
  })

  it('is false when signed out (no read) or the read fails', async () => {
    const read = vi.fn(async (): Promise<boolean> => {
      throw new Error('offline')
    })
    const out = createAskUniFlags({ isSignedIn: () => false, scopeKey: () => null, read })
    expect(await out.flags()).toEqual({ streamEnabled: false })
    expect(read).not.toHaveBeenCalled()
    const failing = createAskUniFlags({ isSignedIn: () => true, scopeKey: () => 's', read })
    expect(await failing.flags()).toEqual({ streamEnabled: false })
  })
})

describe("the person's Stop ends the run at the server (UNI-3062)", () => {
  const STOPPED: AskUniStreamTerminal = {
    ...DONE,
    message: { ...DONE.message, content: 'Part', notice: 'stopped' },
  }

  async function streaming(over: Partial<AskUniStreamServiceDeps> = {}) {
    const s = setup(over)
    const a = sender(1)
    await s.service.start(a, valid())
    await flush()
    return { ...s, a }
  }

  it('asks the server to stop and reads on to what the server stored', async () => {
    const { service, calls, stop, a } = await streaming()
    calls[0].emit({ type: 'run', runId: 'r1', conversationId: CONV })
    expect(service.cancel(a, { requestId: 'req_1', stop: true })).toEqual({ ok: true })
    service.cancel(a, { requestId: 'req_1', stop: true })
    await flush()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledWith(WS, 'r1')
    expect(calls[0].signal.aborted).toBe(false)
    calls[0].serverEnd(STOPPED)
    await flush()
    expect(a.sent.at(-1)).toEqual({ ...STOPPED, requestId: 'req_1' })
    expect(service.active()).toBe(0)
  })

  it('a Stop before the run is named stops it as soon as it is', async () => {
    const { service, calls, stop, a } = await streaming()
    service.cancel(a, { requestId: 'req_1', stop: true })
    expect(stop).not.toHaveBeenCalled()
    calls[0].emit({ type: 'run', runId: 'r1', conversationId: CONV })
    await flush()
    expect(stop).toHaveBeenCalledWith(WS, 'r1')
    expect(calls[0].signal.aborted).toBe(false)
  })

  it('a Stop that lands before the client reads posts nothing and says so', async () => {
    const { service, calls, stop } = setup()
    const a = sender(1)
    await service.start(a, valid())
    // at once: the renderer's Stop was waiting for the start's answer
    service.cancel(a, { requestId: 'req_1', stop: true })
    // the question never reached the server, so the host must keep what it held for it
    expect(a.sent).toEqual([
      { type: 'error', requestId: 'req_1', code: 'cancelled', unconfirmed: true },
    ])
    await flush()
    expect(calls).toHaveLength(0)
    expect(stop).not.toHaveBeenCalled()
    expect(service.active()).toBe(0)

    // leaving the chat in the same window is still a plain cancel
    const b = sender(2)
    await service.start(b, valid())
    service.cancel(b, { requestId: 'req_2' })
    expect(b.sent).toEqual([{ type: 'error', requestId: 'req_2', code: 'cancelled' }])
  })

  it('a server that does not take the Stop is dropped', async () => {
    const { service, calls, stop, a } = await streaming()
    stop.mockResolvedValueOnce(false)
    calls[0].emit({ type: 'run', runId: 'r1', conversationId: CONV })
    service.cancel(a, { requestId: 'req_1', stop: true })
    await flush()
    expect(calls[0].signal.aborted).toBe(true)
    // the server's run may go on: the host must not take this for its end
    expect(a.sent.at(-1)).toEqual({
      type: 'error',
      requestId: 'req_1',
      code: 'cancelled',
      unconfirmed: true,
    })
  })

  it('marks a stream that breaks off, stopped or not, never a terminal of the server', async () => {
    const broken = await streaming()
    broken.calls[0].emit({ type: 'run', runId: 'r1', conversationId: CONV })
    broken.service.cancel(broken.a, { requestId: 'req_1', stop: true })
    await flush()
    broken.calls[0].end({ type: 'error', code: 'stream_ended' })
    await flush()
    expect(broken.a.sent.at(-1)).toMatchObject({ code: 'stream_ended', unconfirmed: true })

    const ended = await streaming()
    ended.calls[0].emit({ type: 'run', runId: 'r1', conversationId: CONV })
    ended.service.cancel(ended.a, { requestId: 'req_1', stop: true })
    await flush()
    ended.calls[0].serverEnd({ type: 'error', code: 'cancelled' })
    await flush()
    expect(ended.a.sent.at(-1)).toEqual({ type: 'error', requestId: 'req_1', code: 'cancelled' })

    // the connection gives out before main hears the Stop that is on its way over IPC
    const early = await streaming()
    early.calls[0].emit({ type: 'run', runId: 'r1', conversationId: CONV })
    early.calls[0].end({ type: 'error', code: 'stream_ended' })
    await flush()
    expect(early.a.sent.at(-1)).toMatchObject({ code: 'stream_ended', unconfirmed: true })
  })

  it('a plain cancel (leaving the chat) leaves the run to the server', async () => {
    const { service, calls, stop, a } = await streaming()
    calls[0].emit({ type: 'run', runId: 'r1', conversationId: CONV })
    service.cancel(a, { requestId: 'req_1' })
    await flush()
    expect(stop).not.toHaveBeenCalled()
    expect(calls[0].signal.aborted).toBe(true)
  })
})
