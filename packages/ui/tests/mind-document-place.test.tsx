/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { MindRouteError } from '@genoffice/agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_QUEUE_LABELS } from '../src/strings-ai-queue'
import { useMindSession, type MindSession } from '../src/mind-document/use-mind-session'
import { askUniText } from '../src/strings-ask-uni'
import {
  CONFIRMED,
  answer,
  clientTools,
  editor,
  fakeHost,
  gate,
  mountPanel,
  msg,
  runFrame,
  vt,
  type Mounted,
} from './mind-document-kit'

// Where the document's chat is while the panel is taking, giving back or re-reading it: nothing is
// sent, queued or taken until it is known which chat would receive it.

const BOUND = {
  conversation: { id: 'c1', title: 'Tổng hợp quý 4' },
  messages: [msg('m1', 'user', 'câu đầu'), msg('m2', 'assistant', 'Đã tạo tệp.')],
}

let panel: Mounted

beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await panel.unmount()
  vi.useRealTimers()
})

function held(mock: { mockImplementationOnce(run: () => Promise<{ epoch: number }>): unknown }) {
  const wait = gate()
  mock.mockImplementationOnce(async () => {
    await wait.promise
    return { epoch: 3 }
  })
  return wait
}

const OTHER = { id: 'c2', title: 'Việc tuần này' }
const STRIP = AI_QUEUE_LABELS.vi

async function pickOther(view: Record<string, unknown>): Promise<void> {
  await panel.press(vt('recent'))
  view.conversation = OTHER
  view.messages = []
  await panel.press(OTHER.title)
}

describe('mind document place', () => {
  it('keeps a queued message in while another chat is on its way', async () => {
    const first = gate()
    const { host, server, view } = fakeHost(BOUND, [answer('một', first.promise), answer('x')])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    const late = held(host.take)
    await pickOther(view)
    first.open()
    await panel.settle(5_000)

    expect(server.starts.map((s) => s.question)).toEqual(['câu một'])
    // nothing on the strip sends while the chat is on its way
    expect(panel.text()).not.toContain(STRIP.sendNow)
    expect(panel.el.querySelector(`[aria-label="${STRIP.resumeTitle}"]`)).toBeNull()
    late.open()
    await panel.settle(5_000)
    expect(server.starts).toHaveLength(1)
  })

  it('starts anew only once the place asked for before has settled', async () => {
    const { host, server, view } = fakeHost(BOUND, [answer('Chào.')])
    panel = await mountPanel({ host, editor: editor() })
    const late = held(host.take)
    await pickOther(view)
    await panel.press(vt('newChat'))
    await panel.say('hello')

    expect(server.starts).toEqual([])
    late.open()
    await panel.settle()
    expect(host.release).toHaveBeenCalled()
    await panel.say('hello')
    expect(server.starts[0]).toMatchObject({ new_conversation: true, place_epoch: 0 })
  })

  it('keeps each chat’s words with it when the chat is read again', async () => {
    const { host, view } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    // typed for the first chat, then the second one's take is lost after the server did it
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      set?.call(panel.box(), 'cho cuộc đầu')
      panel.box()!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    host.take.mockRejectedValueOnce(new Error('network'))
    await pickOther(view)
    await panel.press(vt('retry'))

    expect(panel.text()).toContain(OTHER.title)
    expect(panel.box()!.value).toBe('')
  })

  it('sends nothing while the place of a followed turn is being taken', async () => {
    const { host, server } = fakeHost({
      ...BOUND,
      liveTurn: { id: 'T0', segment: 0, state: 'running' },
    })
    server.segments[0] = [answer('Xong rồi.')]
    const late = held(host.take)
    panel = await mountPanel({ host, editor: editor() })
    await panel.settle(1_000)

    expect(host.take).toHaveBeenCalled()
    expect(panel.button(askUniText('vi', 'askUniV2Regenerate'))).toBeNull()
    await panel.say('câu mới')
    expect(server.starts).toEqual([])
    late.open()
    await panel.settle()
    await panel.say('câu mới')
    expect(server.starts).toHaveLength(1)
  })

  it('takes no place after a refused follow while the server still runs the turn', async () => {
    const { host, server } = fakeHost({
      ...BOUND,
      liveTurn: { id: 'T0', segment: 0, state: 'running' },
    })
    vi.spyOn(server, 'events').mockImplementation(() => {
      throw new MindRouteError('ai_rate_limited')
    })
    panel = await mountPanel({ host, editor: editor() })
    await panel.settle(1_000)

    expect(host.take).not.toHaveBeenCalled()
    expect(panel.text()).toContain(vt('failed'))
  })

  // Taking a place stops whatever runs for the chat, so on its own the panel takes one only for
  // the conversation its newest read shows, and only when that read shows no live turn.
  const LIVE = { id: 'T0', segment: 0, state: 'running' as const }
  const NEXT = { id: 'T5', segment: 0, state: 'running' as const }

  /** the opening reads T0 running in `c1`; every later read answers `later` */
  function followed(later: Record<string, unknown>) {
    const fake = fakeHost(BOUND)
    fake.host.open.mockResolvedValueOnce({ ...structuredClone(BOUND), liveTurn: LIVE })
    Object.assign(fake.view, later)
    return fake
  }

  it.each([
    ['another conversation', { conversation: OTHER, messages: [] }],
    ['the turn waiting for the editor', { liveTurn: { ...LIVE, state: 'waiting_client' } }],
    ['the turn waiting for a person', { liveTurn: { ...LIVE, state: 'waiting_person' } }],
    ['another turn', { liveTurn: NEXT }],
  ])('takes no place after a refused follow when a new read shows %s', async (_name, later) => {
    const { host, server } = followed(later)
    vi.spyOn(server, 'events').mockImplementation(() => {
      throw new MindRouteError('ai_rate_limited')
    })
    panel = await mountPanel({ host, editor: editor() })
    await panel.settle(1_000)

    expect(host.take).not.toHaveBeenCalled()
    expect(server.stops).toEqual([])
    expect(panel.text()).toContain(vt('failed'))
  })

  it.each([
    ['another conversation', { conversation: OTHER, messages: [] }],
    ['another turn', { liveTurn: NEXT }],
  ])('takes no place after the followed turn ended when a new read shows %s', async (_, later) => {
    const { host, server } = followed(later)
    server.segments[0] = [answer('Xong rồi.')]
    panel = await mountPanel({ host, editor: editor() })
    await panel.settle(1_000)

    expect(host.take).not.toHaveBeenCalled()
    expect(panel.text()).toContain(vt('failed'))
  })

  it('takes the place after a refused follow once a new read shows the turn over', async () => {
    const { host, server } = followed({})
    vi.spyOn(server, 'events').mockImplementation(() => {
      throw new MindRouteError('ai_rate_limited')
    })
    panel = await mountPanel({ host, editor: editor() })
    await panel.settle(1_000)

    expect(host.take).toHaveBeenCalledExactlyOnceWith(expect.any(String), 'c1')
    expect(panel.text()).not.toContain(vt('failed'))
  })

  /**
   * The followed turn ended, and the read sent for it waits; `again` sends a newer one. Each
   * answers what it is given, when it is given.
   */
  async function reading() {
    const { host, server } = followed({})
    const done = gate()
    server.segments[0] = [answer('Xong rồi.', done.promise)]
    const answers: Array<(liveTurn?: typeof NEXT) => Promise<void>> = []
    const port = editor()
    let session: MindSession | undefined
    panel = await mountPanel({ host: null, editor: port })
    const Probe = () => {
      session = useMindSession<string>({ host, editor: port, lang: 'vi', notice: CONFIRMED })
      return null
    }
    await act(async () => panel.root.render(createElement(Probe)))
    // the thread's first read is the opening's own
    await session!.loadMessages('c1')
    host.open.mockImplementation(
      () =>
        new Promise((resolve) =>
          answers.push(async (liveTurn) => {
            resolve({ ...structuredClone(BOUND), ...(liveTurn ? { liveTurn } : {}) })
            await panel.settle()
          }),
        ),
    )
    done.open()
    await panel.settle()
    expect(answers).toHaveLength(1)
    return { host, answers, session: () => session!, again: () => session!.loadMessages('c1') }
  }

  it.each([
    ['last', [1, 0]],
    ['first', [0, 1]],
  ])('goes by the newest of two reads when the older answers %s', async (_name, order) => {
    const { host, answers, session, again } = await reading()
    act(() => void again())
    for (const i of order) await answers[i]!(i === 1 ? NEXT : undefined)

    expect(host.take).not.toHaveBeenCalled()
    expect(session().phase).toBe('failed')
  })

  it.each([
    ['a live turn', NEXT, 0, 'failed'],
    ['no live turn', undefined, 1, 'ready'],
  ])('waits for no older read once the newest shows %s', async (_name, live, takes, phase) => {
    const { host, answers, session, again } = await reading()
    act(() => void again())
    await answers[1]!(live)

    expect(host.take).toHaveBeenCalledTimes(takes)
    expect(session()).toMatchObject({ phase, locked: phase === 'failed', joined: false })
  })

  it('takes no place when a newer read starts as the older one answers', async () => {
    const { host, answers, again } = await reading()
    void host.open.mock.results.at(-1)!.value.then(again)
    await answers[0]!()
    await answers[1]!(NEXT)

    expect(host.take).not.toHaveBeenCalled()
  })

  it('lets the person start anew while a read does not answer', async () => {
    const { host, session } = await reading()
    await act(async () => session().newChat())
    await panel.settle()

    expect(session().locked).toBe(false)
    expect(host.take).not.toHaveBeenCalled()
  })

  it('takes no place while a step nobody can run is not known to be stopped', async () => {
    const { host, server } = followed({ liveTurn: { ...LIVE, state: 'waiting_client' } })
    server.segments[0] = [
      { frames: [runFrame(1), clientTools(2, 1, [{ id: 'a', name: 'add_column' }])] },
    ]
    server.lose.stop = 99
    panel = await mountPanel({ host, editor: editor() })
    await panel.settle(5 * 60_000)

    expect(server.stops).toContain('T0')
    expect(host.take).not.toHaveBeenCalled()
    expect(panel.text()).toContain(vt('failed'))
  })

  it.each([
    ['its stop got no answer', 1, { ...LIVE, state: 'waiting_client' as const }],
    ['the next turn started meanwhile', 0, NEXT],
  ])('takes no place on opening over a waiting turn when %s', async (_name, lost, later) => {
    const { host, server, view } = fakeHost({ ...BOUND, liveTurn: later })
    host.open.mockResolvedValueOnce({
      ...structuredClone(view),
      liveTurn: { ...LIVE, state: 'waiting_client' },
    })
    server.lose.stop = lost
    panel = await mountPanel({ host, editor: editor() })

    expect(server.stops).toEqual(['T0'])
    expect(host.take).not.toHaveBeenCalled()
    expect(panel.text()).toContain(vt('failed'))
  })

  it('keeps the newest read of the chat when an older one answers last', async () => {
    const mode = { mode: 'ask' as const, ceiling: 'auto' as const }
    const { host, view } = fakeHost({ ...BOUND, mode }, [answer('một'), answer('hai')])
    const port = { ...editor(), preview: () => [], revision: () => '' }
    panel = await mountPanel({ host, editor: port })
    const wait = gate()
    const before = structuredClone(view)
    host.open.mockImplementationOnce(async () => {
      await wait.promise
      return before
    })
    await panel.say('câu một')
    view.canEdit = false
    await panel.say('câu hai')
    wait.open()
    await panel.settle()

    expect(panel.el.querySelector('.askuni-mode-trigger')).toBeNull()
  })

  it('takes no place from a running turn it lost touch with', async () => {
    const { host, server } = fakeHost({
      ...BOUND,
      liveTurn: { id: 'T0', segment: 0, state: 'running' },
    })
    server.segments[0] = Array.from({ length: 12 }, () => ({
      frames: [runFrame(1)],
      then: 'lost' as const,
    }))
    panel = await mountPanel({ host, editor: editor() })
    await panel.settle(5 * 60_000)

    expect(host.take).not.toHaveBeenCalled()
    expect(panel.text()).toContain(vt('failed'))
  })

  it('confirms a lost start with its own key, in the new chat it was for', async () => {
    const { host, server, view } = fakeHost(BOUND, [answer('Xong.'), answer('Nữa.')])
    panel = await mountPanel({ host, editor: editor() })
    await panel.press(vt('newChat'))
    // the first try and every retry get no answer
    server.lose.start = 9
    view.liveTurn = { id: 'T1', segment: 0, state: 'running' }
    await panel.say('hello')
    await panel.settle(65_000)

    expect(server.starts).toHaveLength(10)
    expect(server.starts[9]).toMatchObject({
      request_key: server.starts[0]!.request_key,
      new_conversation: true,
    })
    await panel.say('câu sau')
    expect(server.starts[10]!.new_conversation).toBeUndefined()
  })

  it('confirms a lost first question by its key though no turn runs any more', async () => {
    const { host, server } = fakeHost({}, [answer('Xong.')])
    panel = await mountPanel({ host, editor: editor() })
    server.lose.start = 9
    await panel.say('hello')
    await panel.settle(65_000)

    expect(server.starts).toHaveLength(10)
    expect(server.starts[9]!.request_key).toBe(server.starts[0]!.request_key)
  })

  it('confirms nothing once another chat is picked', async () => {
    const { host, server, view } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    server.lose.start = 9
    const wait = gate()
    const running = structuredClone(view)
    running.liveTurn = { id: 'T1', segment: 0, state: 'running' }
    // every read from here on answers late, naming the turn
    host.open.mockImplementation(async () => {
      await wait.promise
      return running
    })
    await panel.say('hello')
    await panel.settle(65_000)
    const late = held(host.take)
    await pickOther(view)
    expect(host.take).toHaveBeenLastCalledWith(expect.any(String), 'c2')
    wait.open()
    await panel.settle()
    expect(server.starts).toHaveLength(9)
    late.open()
    await panel.settle(5_000)

    expect(server.starts).toHaveLength(9)
  })

  it('asks a lost question again by its own key, not a queued one with the same words', async () => {
    const first = gate()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise), answer('hai')])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    server.refuse.start = 'mind_busy'
    first.open()
    await panel.settle(5_000)
    server.refuse.start = undefined
    // the same words typed again while the refused one is held, and their start lost
    server.lose.start = 9
    await panel.say('câu hai')
    await panel.settle(65_000)
    const typed = server.starts.at(-1)!.request_key
    expect(typed).not.toBe(server.starts[1]!.request_key)

    await panel.press(askUniText('vi', 'askUniV2AskAgain'))
    await panel.settle()
    expect(server.starts.at(-1)!.request_key).toBe(typed)
  })

  it('puts no card back when stopping a turn no longer shown fails', async () => {
    const { host, server, view } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    server.refuse.start = 'mind_busy'
    view.liveTurn = { id: 'T9', segment: 0, state: 'running' }
    await panel.say('hello')
    await panel.settle(1_000)
    let refuse = (): void => {}
    vi.spyOn(server, 'stop').mockImplementationOnce(
      () => new Promise((_, reject) => (refuse = () => reject(new Error('network')))),
    )
    await panel.press(vt('stopOther'))
    await panel.press(vt('newChat'))
    await act(async () => refuse())
    await panel.settle()

    expect(panel.text()).not.toContain(vt('otherTurn'))
  })

  const waiting = () => [...panel.el.querySelectorAll('.ai-queue-text')].map((n) => n.textContent)

  it('confirms a lost start of a carried message and leaves no copy in the queue', async () => {
    const { host, server } = fakeHost({}, [answer('Xong.')])
    const onQueueChange = vi.fn()
    panel = await mountPanel({
      host,
      editor: editor(),
      initialQueue: { conversationId: null, texts: ['hello'] },
      onQueueChange,
    })
    server.lose.start = 9
    await panel.press(STRIP.resumeTitle)
    await panel.settle(65_000)

    expect(server.starts).toHaveLength(10)
    expect(server.starts[9]!.request_key).toBe(server.starts[0]!.request_key)
    expect(waiting()).toEqual([])
    expect(onQueueChange).toHaveBeenLastCalledWith(expect.objectContaining({ texts: [] }))
  })

  /**
   * A start of `câu hai` lost after its nine tries, with the read sent for it and every beat
   * answered by hand. `queued`: it went out from the queue.
   */
  async function lostStart(queued: boolean) {
    const first = gate()
    const { host, server, view } = fakeHost(BOUND, [answer('một', first.promise), answer('hai')])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    if (!queued) first.open()
    await panel.settle()
    if (queued) await panel.say('câu hai')
    server.lose.start = 9
    const read = gate()
    const running = structuredClone(view)
    running.liveTurn = { id: 'T2', segment: 0, state: 'running' }
    host.open.mockImplementation(async () => {
      await read.promise
      return structuredClone(running)
    })
    if (queued) first.open()
    else await panel.say('câu hai')
    await panel.settle()
    await panel.settle(65_000)
    expect(server.starts).toHaveLength(10)
    let moved = (): void => {}
    vi.spyOn(server, 'beat').mockImplementation(
      () => new Promise((_, reject) => (moved = () => reject(new MindRouteError('mind_moved')))),
    )
    await panel.settle(25_000)
    return { host, server, running, read, moved: () => moved() }
  }

  it.each([
    ['typed', false],
    ['queued', true],
  ])('confirms a lost start that was %s once, when its read answers', async (_name, queued) => {
    const { server, read } = await lostStart(queued)
    await act(async () => read.open())
    await panel.settle(5_000)

    expect(server.starts).toHaveLength(11)
    expect(server.starts[10]!.request_key).toBe(server.starts[1]!.request_key)
    expect(waiting()).toEqual([])
  })

  it.each([
    ['before', false, ['moved', 'read']],
    ['before', true, ['moved', 'read']],
    ['in the same step as', false, ['moved+read']],
    ['in the same step as', true, ['read+moved']],
  ])('sends nothing when the chat moves %s the read (queued: %s)', async (_name, queued, order) => {
    const { server, read, moved } = await lostStart(queued)
    for (const step of order) {
      await act(async () => {
        for (const what of step.split('+')) (what === 'read' ? read.open : moved)()
      })
      await panel.settle()
    }
    await panel.settle(5_000)
    expect(panel.text()).toContain(vt('moved'))
    expect(server.starts).toHaveLength(10)

    // nor by itself once the chat is brought back
    await panel.press(vt('bringBack'))
    await panel.settle(5_000)
    expect(server.starts).toHaveLength(10)
    expect(waiting()).toEqual(queued ? ['câu hai'] : [])
  })

  it('sends nothing when the read shows the document holds another chat', async () => {
    const { server, running, read } = await lostStart(false)
    running.conversation = OTHER
    await act(async () => read.open())
    await panel.settle(5_000)

    expect(server.starts).toHaveLength(10)
  })

  it('sends nothing when the person removed the queued copy meanwhile', async () => {
    const { server, read } = await lostStart(true)
    await panel.press(STRIP.removeTitle)
    await act(async () => read.open())
    await panel.settle(5_000)

    expect(server.starts).toHaveLength(10)
  })

  it('sends nothing once the panel is closed', async () => {
    const { server, read } = await lostStart(false)
    await panel.unmount()
    read.open()
    await vi.advanceTimersByTimeAsync(5_000)

    expect(server.starts).toHaveLength(10)
  })

  it('does not ask again for a start the person stopped', async () => {
    const { host, server, view } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    view.liveTurn = { id: 'T1', segment: 0, state: 'running' }
    server.lose.start = 9
    await panel.say('hello')
    // a press right after the send is not taken for a stop
    await panel.settle(1_000)
    await panel.press('Dừng')
    const sent = server.starts.length
    await panel.settle(65_000)

    expect(server.starts).toHaveLength(sent)
  })

  it.each([
    ['is answered', undefined],
    ['is refused once more', 'mind_busy'],
  ])('puts no card back when the same key %s before the stop fails', async (_name, refusal) => {
    const first = gate()
    const { host, server, view } = fakeHost(BOUND, [answer('một', first.promise), answer('hai')])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    server.refuse.start = 'mind_busy'
    view.liveTurn = { id: 'T9', segment: 0, state: 'running' }
    first.open()
    await panel.settle(1_000)
    let refuse = (): void => {}
    vi.spyOn(server, 'stop').mockImplementationOnce(
      () => new Promise((_, reject) => (refuse = () => reject(new Error('network')))),
    )
    await panel.press(vt('stopOther'))
    view.liveTurn = undefined
    server.refuse.start = refusal
    await panel.press(askUniText('vi', 'askUniV2AskAgain'))
    await panel.settle(1_000)
    expect(server.starts).toHaveLength(3)
    expect(server.starts[2]!.request_key).toBe(server.starts[1]!.request_key)
    await act(async () => refuse())
    await panel.settle()

    expect(panel.text()).not.toContain(vt('otherTurn'))
  })

  it('shows what refused the next message when the answer before it came all at once', async () => {
    const { host, server, view } = fakeHost(BOUND, [answer('một')])
    panel = await mountPanel({ host, editor: editor() })
    const wait = gate()
    vi.spyOn(server, 'start').mockImplementationOnce(async () => {
      await wait.promise
      return { turn_id: 'T1', conversation_id: 'c1', epoch: 3, segment: 0 }
    })
    await panel.say('câu một')
    await panel.say('câu hai')
    server.refuse.start = 'mind_busy'
    view.liveTurn = { id: 'T9', segment: 0, state: 'running' }
    // the start's answer and the turn's end reach the panel in one render
    await act(async () => {
      wait.open()
      await vi.advanceTimersByTimeAsync(100)
    })
    await panel.settle(1_000)

    expect(server.starts.map((s) => s.question)).toEqual(['câu hai'])
    expect(panel.text()).toContain(vt('otherTurn'))
  })

  it('sends nothing later when the queued copy was open for editing as the read answered', async () => {
    const { server, read, moved } = await lostStart(true)
    await panel.press(STRIP.editTitle)
    await act(async () => read.open())
    await panel.settle(1_000)
    await act(async () => moved())
    await panel.settle(5_000)

    expect(panel.text()).toContain(vt('moved'))
    expect(server.starts).toHaveLength(10)
    expect(waiting()).toEqual(['câu hai'])
  })

  it('confirms each key by itself once, whatever was asked in between', async () => {
    const { host, server } = fakeHost({})
    panel = await mountPanel({
      host,
      editor: editor(),
      initialQueue: { conversationId: null, texts: ['một', 'hai'] },
    })
    server.lose.start = 99
    const sendSecond = async () => {
      const buttons = [...panel.el.querySelectorAll('button')].filter(
        (b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === STRIP.sendNow,
      )
      await act(async () => buttons[1]!.click())
      for (let i = 0; i < 3; i++) await panel.settle(65_000)
    }
    await panel.press(STRIP.resumeTitle)
    for (let i = 0; i < 3; i++) await panel.settle(65_000)
    expect(server.starts).toHaveLength(18)
    await sendSecond()
    expect(server.starts).toHaveLength(36)
    await sendSecond()

    expect(server.starts.slice(36).map((s) => s.question)).toEqual(Array(9).fill('một'))
  })

  it('puts the card back when the stop of the turn still in the way fails', async () => {
    const { host, server, view } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    server.refuse.start = 'mind_busy'
    view.liveTurn = { id: 'T9', segment: 0, state: 'running' }
    await panel.say('hello')
    await panel.settle(1_000)
    server.lose.stop = 1
    await panel.press(vt('stopOther'))

    expect(panel.text()).toContain(vt('otherTurn'))
  })

  it('shows another request’s turn without stopping it until asked', async () => {
    const { host, server, view } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    server.refuse.start = 'mind_busy'
    view.liveTurn = { id: 'T9', segment: 0, state: 'waiting_person' }
    await panel.say('hello')
    await panel.settle(1_000)

    expect(panel.text()).toContain(vt('otherTurn'))
    expect(server.stops).toEqual([])
    expect(server.follows).toEqual([])
    await panel.press(vt('stopOther'))
    expect(server.stops).toEqual(['T9'])
    expect(panel.text()).not.toContain(vt('otherTurn'))
  })

  it('drops the mode button once a read says the file is view only', async () => {
    const { host, view } = fakeHost({ ...BOUND, mode: { mode: 'ask', ceiling: 'auto' } }, [
      answer('x'),
    ])
    const port = { ...editor(), preview: () => [], revision: () => '' }

    panel = await mountPanel({ host, editor: port })
    expect(panel.el.querySelector('.askuni-mode-trigger')).not.toBeNull()
    view.canEdit = false
    await panel.say('hello')

    expect(panel.el.querySelector('.askuni-mode-trigger')).toBeNull()
  })
})
