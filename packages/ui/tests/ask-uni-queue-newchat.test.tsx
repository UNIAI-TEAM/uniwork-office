/** @vitest-environment jsdom */
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AskUniStreamStart } from '@genoffice/ai-provider/askuni'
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
    submit: (question) =>
      turns.ask({ question, conversationId: turns.state.conversationId ?? undefined }),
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

it('puts a queued message back when its start is refused after Send now', async () => {
  await run(() => turns.ask({ question: 'A' }))
  await run(() => api.queue.enqueue('second', undefined))
  await run(() => api.queue.enqueue('third', undefined))
  let answer!: (r: AskUniStreamStart) => void
  fake.stream.mockImplementationOnce(
    () => new Promise<AskUniStreamStart>((resolve) => (answer = resolve)),
  )
  await run(() => fake.emit(ev.run('r1', 'conv-a')))
  await run(() => fake.emit({ type: 'done', requestId: 'r1', message: message({ content: 'A.' }) }))
  expect(queued()).toEqual(['third'])
  await run(() => {
    api.queue.sendNow(api.queue.queued[0]!.id)
    api.stream.stop()
  })
  await run(() => answer({ ok: false, error: 'rate_limited' }))
  expect(queued()).toEqual(['second', 'third'])
  expect(api.queue.held).toBe('failed')
  expect(fake.stream).toHaveBeenCalledTimes(2)
})

it('sends nothing into the refusal of a typed question after Send now', async () => {
  let answer!: (r: AskUniStreamStart) => void
  fake.stream.mockImplementationOnce(
    () => new Promise<AskUniStreamStart>((resolve) => (answer = resolve)),
  )
  await run(() => turns.ask({ question: 'A' }))
  await run(() => api.queue.enqueue('second', undefined))
  await run(() => {
    api.queue.sendNow(api.queue.queued[0]!.id)
    api.stream.stop()
  })
  await run(() => answer({ ok: false, error: 'quota' }))
  expect(queued()).toEqual(['second'])
  expect(api.queue.held).toBe('failed')
  expect(fake.stream).toHaveBeenCalledTimes(1)
})

it('holds a queued message whose Stop landed before the app posted it', async () => {
  await run(() => turns.ask({ question: 'A' }))
  await run(() => api.queue.enqueue('second', undefined))
  let answer!: (r: AskUniStreamStart) => void
  fake.stream.mockImplementationOnce(
    () => new Promise<AskUniStreamStart>((resolve) => (answer = resolve)),
  )
  await run(() => fake.emit(ev.run('r1', 'conv-a')))
  await run(() => fake.emit({ type: 'done', requestId: 'r1', message: message({ content: 'A.' }) }))
  await run(() => api.stream.stop())
  await run(() => answer({ ok: true, requestId: 'r2' }))
  await run(() =>
    fake.emit({ type: 'error', requestId: 'r2', code: 'cancelled', unconfirmed: true }),
  )
  expect(queued()).toEqual(['second'])
  expect(api.queue.held).toBe('stopped')
})
