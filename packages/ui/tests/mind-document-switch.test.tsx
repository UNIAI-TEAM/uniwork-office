/** @vitest-environment jsdom */
import { act } from 'react'
import { MindRouteError } from '@genoffice/agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askUniText } from '../src/strings-ask-uni'
import {
  answer,
  editor,
  fakeHost,
  gate,
  mountPanel,
  msg,
  vt,
  type Mounted,
} from './mind-document-kit'

// What is still on its way when the panel turns to another chat, closes, or loses the chat: a late
// answer changes nothing, and nothing is sent where the person is not looking.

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

const at = (name: 'askUniV2AskAgain' | 'askUniV2Regenerate') => askUniText('vi', name)

async function type(text: string): Promise<void> {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    set?.call(panel.box(), text)
    panel.box()!.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** the next call of a mock answers only once the gate opens */
function held<T>(mock: { mockImplementationOnce(run: () => Promise<T>): unknown }, value: T) {
  const wait = gate()
  mock.mockImplementationOnce(async () => {
    await wait.promise
    return value
  })
  return wait
}

/** the host's chat becomes another one, and the panel is asked to bring it */
async function pickOther(view: Record<string, unknown>): Promise<void> {
  await panel.press(vt('recent'))
  view.conversation = { id: 'c2', title: 'Việc tuần này' }
  view.messages = [msg('w1', 'assistant', 'Tuần này có 3 việc.')]
  await panel.press('Việc tuần này')
}

describe('mind document switching', () => {
  it('gives back a place that answers after the person started anew', async () => {
    const { host, server, view } = fakeHost(BOUND, [answer('Chào.')])
    panel = await mountPanel({ host, editor: editor() })
    const late = held(host.take, { epoch: 7 })
    await pickOther(view)
    await panel.press(vt('newChat'))
    late.open()
    await panel.settle()

    expect(host.release).toHaveBeenCalledWith(expect.any(String), 7)
    expect(panel.text()).toContain(vt('emptyTitle'))
    await panel.say('hello')
    expect(server.starts[0]).toMatchObject({ new_conversation: true, place_epoch: 0 })
  })

  it('sends nothing while a chat is on its way, and keeps the words with the chat', async () => {
    const { host, server, view } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    const late = held(host.take, { epoch: 7 })
    await pickOther(view)
    await panel.say('nói với cuộc đầu')

    expect(server.starts).toEqual([])
    expect(panel.box()!.value).toBe('nói với cuộc đầu')
    late.open()
    await panel.settle()
    // the other chat has its own words
    expect(panel.box()!.value).toBe('')
    await type('nói với cuộc sau')
    view.conversation = BOUND.conversation
    host.recent.mockResolvedValue([BOUND.conversation])
    await panel.press(vt('recent'))
    await panel.press('Tổng hợp quý 4')
    expect(panel.box()!.value).toBe('nói với cuộc đầu')
  })

  it('drops older turns that arrive for a chat no longer shown', async () => {
    const { host, view } = fakeHost({ ...BOUND, older: 'cursor-1' })
    panel = await mountPanel({ host, editor: editor() })
    const late = held(host.older, { messages: [msg('old-1', 'user', 'câu cũ hơn')] })
    await panel.press(vt('older'))
    view.older = undefined
    await pickOther(view)
    late.open()
    await panel.settle()

    expect(panel.text()).toContain('Tuần này có 3 việc.')
    expect(panel.text()).not.toContain('câu cũ hơn')
    expect(panel.text()).toContain('Việc tuần này')
  })

  it('follows a turn still running before taking its place', async () => {
    const wait = gate()
    const { host, server } = fakeHost({
      ...BOUND,
      liveTurn: { id: 'T0', segment: 1, state: 'running' },
    })
    server.segments[1] = [answer('Xong rồi.', wait.promise)]
    // taking a place stops what runs for the chat
    host.take.mockImplementation(async () => {
      await server.stop('T0')
      return { epoch: 3 }
    })
    panel = await mountPanel({ host, editor: editor() })

    expect(host.take).not.toHaveBeenCalled()
    expect(server.stops).toEqual([])
    wait.open()
    await panel.settle(1_000)
    expect(host.take).toHaveBeenCalledWith(expect.any(String), 'c1')
  })

  it('takes no place once closed while a waiting turn is being stopped', async () => {
    const { host, server } = fakeHost({
      ...BOUND,
      liveTurn: { id: 'T0', segment: 1, state: 'waiting_client' },
    })
    const wait = gate()
    server.holdStop = wait.promise
    panel = await mountPanel({ host, editor: editor() })
    await panel.unmount()
    wait.open()
    await vi.advanceTimersByTimeAsync(0)

    expect(host.take).not.toHaveBeenCalled()
    panel = await mountPanel({ host: null, editor: editor() })
  })

  it('gives back a place that answers after the panel closed', async () => {
    const { host } = fakeHost(BOUND)
    const late = held(host.take, { epoch: 7 })
    panel = await mountPanel({ host, editor: editor() })
    await panel.unmount()
    late.open()
    await vi.advanceTimersByTimeAsync(0)

    expect(host.release).toHaveBeenCalledWith(expect.any(String), 7)
    panel = await mountPanel({ host: null, editor: editor() })
  })

  it('places carried words only in the chat they were written for', async () => {
    const onQueueChange = vi.fn()
    const { host } = fakeHost(BOUND)
    panel = await mountPanel({
      host,
      editor: editor(),
      initialQueue: { conversationId: 'c9', texts: ['cho cuộc khác'] },
      onQueueChange,
    })
    await panel.settle(5_000)

    expect(panel.text()).not.toContain('cho cuộc khác')
    expect(panel.text()).not.toContain(vt('leftBehind'))
    // what the host carries is not overwritten by an empty queue
    expect(onQueueChange).not.toHaveBeenCalled()
  })

  it('offers no way to send from a chat that moved', async () => {
    const { host, server } = fakeHost(BOUND)
    panel = await mountPanel({ host, editor: editor() })
    expect(panel.button(at('askUniV2Regenerate'))).not.toBeNull()
    server.refuse.beat = 'mind_moved'
    await panel.settle(20_000)

    expect(panel.button(at('askUniV2Regenerate'))).toBeNull()
  })

  it('asks the waiting job again, not a typed question', async () => {
    const { host, server } = fakeHost({ ...BOUND, pending: { title: 'Doanh số' } }, [
      answer('Đã soạn.'),
    ])
    server.lose.start = 100
    panel = await mountPanel({ host, editor: editor() })
    await panel.settle(5 * 60_000)
    server.lose.start = 0
    const before = server.starts.length
    await panel.press(at('askUniV2AskAgain'))

    expect(server.starts).toHaveLength(before + 1)
    expect(server.starts.at(-1)).toMatchObject({
      run_pending: true,
      question: '',
      request_key: server.starts[0]!.request_key,
    })
  })

  it.each([
    ['forbidden', 'gone'],
    ['mind_disabled', 'offTitle'],
  ] as const)('closes the chat when reading it again says %s', async (code, key) => {
    const { host } = fakeHost(BOUND, [answer('x')])
    panel = await mountPanel({ host, editor: editor() })
    host.open.mockRejectedValue(new MindRouteError(code))
    await panel.say('hello')

    expect(panel.text()).toContain(vt(key))
    expect(panel.box()).toBeNull()
  })

  it('closes the chat when older turns are refused', async () => {
    const { host } = fakeHost({ ...BOUND, older: 'cursor-1' })
    host.older.mockRejectedValue(new MindRouteError('forbidden'))
    panel = await mountPanel({ host, editor: editor() })
    await panel.press(vt('older'))

    expect(panel.text()).toContain(vt('gone'))
  })

  it('says why the box is gone and keeps the keyboard in the panel', async () => {
    const { host, server } = fakeHost()
    server.refuse.start = 'mind_disabled'
    panel = await mountPanel({ host, editor: editor() })
    panel.box()!.focus()
    await panel.say('hello')

    const live = [...panel.el.querySelectorAll('[aria-live]')].map((n) => n.textContent)
    expect(live).toContain(vt('offTitle'))
    expect(panel.el.contains(document.activeElement)).toBe(true)
  })
})
