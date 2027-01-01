/** @vitest-environment jsdom */
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useAskUniQueue, useAskUniStream } from '../src/ask-uni'
import { ev, fakeAdapter, message, type FakeAdapter } from './ask-uni-kit'

// The queue over the real stream hook (UNI-3062): what tells one new chat from the next, and the
// run that names it, comes from the stream itself.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root
let fake: FakeAdapter
let turns: ReturnType<typeof useAskUniStream>
let api: ReturnType<typeof useAskUniQueue<void>>

function Probe() {
  turns = useAskUniStream(fake.adapter, {})
  const conversationId = turns.state.conversationId
  api = useAskUniQueue<void>({
    stream: turns,
    scope: conversationId ?? '',
    submit: (question) => turns.ask({ question }),
  })
  return null
}

const run = async (fn: () => void) => {
  await act(async () => {
    fn()
    await Promise.resolve()
  })
}
const queued = () => api.queue.queued.map((m) => m.text)

beforeEach(async () => {
  host = document.createElement('div')
  root = createRoot(host)
  fake = fakeAdapter()
  await run(() => root.render(h(Probe)))
})
afterEach(async () => {
  await act(async () => root.unmount())
})

it('keeps what waits for a new chat out of the next new chat', async () => {
  await run(() => turns.ask({ question: 'A' }))
  await run(() => api.queue.enqueue('for A', undefined))
  await run(() => api.stream.reset())
  await run(() => turns.ask({ question: 'B' }))
  await run(() => fake.emit(ev.run('r2', 'conv-b')))
  expect(queued()).toEqual([])
  await run(() => fake.emit({ type: 'done', requestId: 'r2', message: message({}) }))
  expect(fake.stream).toHaveBeenCalledTimes(2)
  await run(() => api.stream.reset())
  expect(queued()).toEqual(['for A'])
  expect(api.queue.paused).toBe(true)
})

it('follows its own run to the new conversation, even named and done at once', async () => {
  await run(() => turns.ask({ question: 'A' }))
  await run(() => api.queue.enqueue('next', undefined))
  await run(() => {
    fake.emit(ev.run('r1', 'conv-a'))
    fake.emit({ type: 'done', requestId: 'r1', message: message({ content: 'Done.' }) })
  })
  expect(fake.stream.mock.calls[1]![0]).toMatchObject({ question: 'next' })
})
