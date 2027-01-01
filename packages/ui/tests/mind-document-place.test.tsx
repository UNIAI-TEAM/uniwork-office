/** @vitest-environment jsdom */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_QUEUE_LABELS } from '../src/strings-ai-queue'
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
