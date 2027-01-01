/** @vitest-environment jsdom */
import { act } from 'react'
import { MindRouteError } from '@genoffice/agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_QUEUE_LABELS } from '../src/strings-ai-queue'
import { askUniText } from '../src/strings-ask-uni'
import {
  answer,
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

  it('keeps the newest read of the chat when an older one answers last', async () => {
    const mode = { mode: 'ask' as const, ceiling: 'auto' as const }
    const { host, view } = fakeHost({ ...BOUND, mode }, [answer('một'), answer('hai')])
    const port = { ...editor(), preview: () => [] }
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
    const port = { ...editor(), preview: () => [] }

    panel = await mountPanel({ host, editor: port })
    expect(panel.el.querySelector('.askuni-mode-trigger')).not.toBeNull()
    view.canEdit = false
    await panel.say('hello')

    expect(panel.el.querySelector('.askuni-mode-trigger')).toBeNull()
  })
})
