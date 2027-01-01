/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { MindRouteError } from '@genoffice/agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_QUEUE_LABELS } from '../src/strings-ai-queue'
import { useMindSession, type MindSession } from '../src/mind-document/use-mind-session'
import { askUniText } from '../src/strings-ask-uni'
import {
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

  it.each([
    ['last', [1, 0]],
    ['first', [0, 1]],
  ])('goes by the newest of two reads when the older answers %s', async (_name, order) => {
    const { host, server } = followed({})
    const done = gate()
    server.segments[0] = [answer('Xong rồi.', done.promise)]
    // only the newer one knows of the next turn
    const waits = [gate(), gate()]
    const views = [BOUND, { ...BOUND, liveTurn: NEXT }]
    waits.forEach((wait, i) =>
      host.open.mockImplementationOnce(async () => {
        await wait.promise
        return structuredClone(views[i]!)
      }),
    )
    const port = editor()
    let session: MindSession | undefined
    panel = await mountPanel({ host: null, editor: port })
    const Probe = () => {
      session = useMindSession<string>({ host, editor: port, lang: 'vi' })
      return null
    }
    await act(async () => panel.root.render(createElement(Probe)))
    // the thread's first read is the opening's own
    await session!.loadMessages('c1')
    done.open()
    await panel.settle()
    // the first was sent as the followed turn ended; the panel reads again meanwhile
    expect(host.open).toHaveBeenCalledTimes(2)
    let again: Promise<unknown> | undefined
    act(() => void (again = session!.loadMessages('c1')))
    expect(host.open).toHaveBeenCalledTimes(3)
    for (const i of order) {
      waits[i]!.open()
      await panel.settle()
    }
    await again

    expect(host.take).not.toHaveBeenCalled()
    expect(session!.phase).toBe('failed')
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
