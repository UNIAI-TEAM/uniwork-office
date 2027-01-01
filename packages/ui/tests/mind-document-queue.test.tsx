/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askUniText } from '../src/strings-ask-uni'
import {
  answer,
  done,
  editor,
  fakeHost,
  frame,
  gate,
  mountPanel,
  msg,
  runFrame,
  vt,
  type Mounted,
} from './mind-document-kit'

// The messages typed while Mind answers, in a document's panel (plan section 1.8): they belong to
// their conversation and never go into another one.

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

const asked = (server: { starts: Array<{ question: string }> }) =>
  server.starts.map((s) => s.question)
const waiting = () => [...panel.el.querySelectorAll('.ai-queue-text')].map((n) => n.textContent)

describe('mind document queue', () => {
  it('a message typed while Mind answers goes out once when the answer ends', async () => {
    const first = gate()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise), answer('hai')])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    expect(waiting()).toEqual(['câu hai'])

    first.open()
    await panel.settle(2_000)

    expect(asked(server)).toEqual(['câu một', 'câu hai'])
    expect(server.starts[1]!.request_key).not.toBe(server.starts[0]!.request_key)
    expect(waiting()).toEqual([])
  })

  it('the queue stays and holds when the chat moves to another place', async () => {
    const { host, server } = fakeHost(BOUND, [{ frames: [runFrame(1)], then: 'hang' }])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    server.refuse.beat = 'mind_moved'
    await panel.settle(25_000)

    expect(asked(server)).toEqual(['câu một'])
    expect(waiting()).toEqual(['câu hai'])
    expect(panel.text()).toContain(vt('unsentOne'))
    server.refuse.beat = undefined
    await panel.press(vt('bringBack'))
    await panel.settle(5_000)
    // still held: the person lets it go
    expect(asked(server)).toEqual(['câu một'])
    expect(waiting()).toEqual(['câu hai'])
  })

  it('the queued words follow the chat to another document, held, and say what was left behind', async () => {
    const onQueueChange = vi.fn()
    const { host, server } = fakeHost(BOUND)
    panel = await mountPanel({
      host,
      editor: editor(),
      initialQueue: { conversationId: 'c1', texts: ['đưa số quý 4 vào điều 3'] },
      onQueueChange,
    })
    await panel.settle(5_000)

    expect(waiting()).toEqual(['đưa số quý 4 vào điều 3'])
    expect(asked(server)).toEqual([])
    expect(panel.text()).toContain(vt('leftBehind'))
    expect(onQueueChange).toHaveBeenLastCalledWith({
      conversationId: 'c1',
      texts: ['đưa số quý 4 vào điều 3'],
    })
  })

  it('a queued message never goes into another conversation', async () => {
    const first = gate()
    const { host, server, view } = fakeHost(BOUND, [answer('một', first.promise), answer('x')])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('chỉ cho cuộc này')
    await panel.press(vt('recent'))
    view.conversation = { id: 'c2', title: 'Việc tuần này' }
    view.messages = []
    await panel.press('Việc tuần này')
    first.open()
    await panel.settle(5_000)

    expect(asked(server)).toEqual(['câu một'])
    expect(waiting()).toEqual([])

    view.conversation = { id: 'c1', title: 'Tổng hợp quý 4' }
    host.recent.mockResolvedValue([{ id: 'c1', title: 'Tổng hợp quý 4' }])
    await panel.press(vt('recent'))
    await panel.press('Tổng hợp quý 4')
    await panel.settle(5_000)
    expect(waiting()).toEqual(['chỉ cho cuộc này'])
    expect(asked(server)).toEqual(['câu một'])
  })

  it('the queue holds while a Cho tìm waits', async () => {
    // the turn is not over while it waits for the person: nothing follows it
    const { host, server } = fakeHost(BOUND, [{ frames: [runFrame(1)], then: 'hang' }])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('tìm giá vàng')
    await panel.say('câu sau')
    await panel.settle(30_000)

    expect(asked(server)).toEqual(['tìm giá vàng'])
    expect(waiting()).toEqual(['câu sau'])
  })

  it.each([
    ['a card waiting', { content: 'Bạn duyệt nhé.', proposals: [{ status: 'pending' }] }],
    ['a question', { content: 'Bạn muốn tháng nào?', proposals: [] }],
  ])('the queue holds after an answer that leaves %s', async (_, message) => {
    const first = gate()
    const { host, server } = fakeHost(BOUND, [
      {
        frames: [
          runFrame(1),
          frame(2, 'done', { message: { id: 'M9', role: 'assistant', ...message } }),
        ],
        after: first.promise,
      },
    ])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    first.open()
    await panel.settle(5_000)

    expect(asked(server)).toEqual(['câu một'])
    expect(waiting()).toEqual(['câu hai'])
  })

  it('a stop holds the queue', async () => {
    const { host, server } = fakeHost(BOUND, [{ frames: [runFrame(1)], then: 'hang' }])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    await panel.press('Dừng')
    await panel.settle(5_000)

    expect(asked(server)).toEqual(['câu một'])
    expect(waiting()).toEqual(['câu hai'])
  })

  it('an error holds the queue', async () => {
    const first = gate()
    const { host, server } = fakeHost(BOUND, [
      { frames: [frame(1, 'error', { code: 'ai_quota_exceeded' })], after: first.promise },
    ])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    first.open()
    await panel.settle(5_000)

    expect(asked(server)).toEqual(['câu một'])
    expect(waiting()).toEqual(['câu hai'])
  })

  it('a refusal holds the queue and keeps the refused message', async () => {
    const first = gate()
    const { host, server } = fakeHost(BOUND, [answer('một', first.promise)])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    server.refuse.start = 'mind_busy'
    first.open()
    await panel.settle(5_000)

    expect(asked(server)).toEqual(['câu một', 'câu hai'])
    expect(waiting()).toEqual(['câu hai'])

    // asking it again sends the queued one itself, so nothing is left to send twice
    server.refuse.start = undefined
    server.segments[0]!.push(answer('hai'))
    await panel.press(askUniText('vi', 'askUniV2AskAgain'))
    await panel.settle(5_000)
    expect(asked(server)).toEqual(['câu một', 'câu hai', 'câu hai'])
    expect(server.starts[2]!.request_key).toBe(server.starts[1]!.request_key)
    expect(waiting()).toEqual([])
  })

  it.each(['mind_moved', 'mind_disabled', 'forbidden'])(
    'a queued message refused with %s is not lost',
    async (code) => {
      const first = gate()
      const { host, server } = fakeHost(BOUND, [answer('một', first.promise)])
      panel = await mountPanel({ host, editor: editor() })
      await panel.say('câu một')
      await panel.say('câu hai')
      server.refuse.start = code
      first.open()
      await panel.settle(5_000)

      expect(asked(server)).toEqual(['câu một', 'câu hai'])
      expect(waiting()).toEqual(['câu hai'])
    },
  )

  it('a stopped answer the server stored holds the queue', async () => {
    const first = gate()
    const { host, server } = fakeHost(BOUND, [
      { frames: [runFrame(1), done(2, 'Một nửa', 'stopped')], after: first.promise },
    ])
    panel = await mountPanel({ host, editor: editor() })
    await panel.say('câu một')
    await panel.say('câu hai')
    first.open()
    await panel.settle(5_000)

    expect(asked(server)).toEqual(['câu một'])
    expect(waiting()).toEqual(['câu hai'])
  })
})
