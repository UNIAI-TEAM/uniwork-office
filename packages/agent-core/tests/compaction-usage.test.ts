import { describe, expect, it, vi } from 'vitest'
import {
  AgentLoop,
  type AgentLoopEvents,
  type AgentStreamCallbacks,
  type AgentStreamRequest,
  type AgentTransport,
} from '../src'

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
async function compacting(events: AgentLoopEvents<unknown> = {}) {
  const calls: Array<{
    request: AgentStreamRequest
    cb: AgentStreamCallbacks
    cancel: ReturnType<typeof vi.fn>
  }> = []
  const transport: AgentTransport = {
    stream(request, cb) {
      const cancel = vi.fn(() => queueMicrotask(() => cb.onDone()))
      calls.push({ request, cb, cancel })
      return { cancel }
    },
  }
  const onDone = vi.fn(),
    onUsage = vi.fn(),
    onError = vi.fn(),
    onRunEnd = vi.fn()
  const loop = new AgentLoop({
    transport,
    skill: {
      id: 'test',
      systemPrompt: 'Edit document',
      tools: [],
      executeTool: () => ({ output: 'ok', summary: 'Read' }),
    },
    compaction: { maxBytes: 500, keepRecentBytes: 100 },
    events: { onDone, onUsage, onError, onRunEnd, ...events },
  })
  loop.run('Old request')
  await flush()
  calls[0]!.cb.onDelta('Old reply '.repeat(80))
  calls[0]!.cb.onDone()
  loop.run('Recent request')
  await flush()
  calls[1]!.cb.onDelta('Recent reply')
  calls[1]!.cb.onDone()
  onDone.mockClear()
  onUsage.mockClear()
  onRunEnd.mockClear()
  loop.run('Continue')
  await flush()
  expect(calls[2]!.request.purpose).toBe('summary')
  expect(calls[2]!.request.tools).toEqual([])
  return { loop, calls, summary: calls[2]!, onDone, onUsage, onError, onRunEnd }
}

describe('compaction usage accounting', () => {
  it('keeps a completed result intact when the run-end hook starts another run', async () => {
    let startNext = () => {}
    const h = await compacting({ onRunEnd: () => startNext() })
    startNext = () => {
      startNext = () => {}
      h.loop.run('Next request')
    }
    h.summary.cb.onUsage?.({ inputTokens: 900 })
    h.summary.cb.onDone()
    await flush()
    h.calls[3]!.cb.onUsage?.({ inputTokens: 100 })
    h.calls[3]!.cb.onDelta('Continued')
    h.calls[3]!.cb.onDone()
    expect(h.onDone).toHaveBeenCalledWith({
      text: 'Continued',
      cancelled: false,
      turnLimit: false,
      usage: { inputTokens: 1000 },
    })
    await flush()
    h.calls.at(-1)!.cb.onDelta('Next reply')
    h.calls.at(-1)!.cb.onDone()
    expect(h.onDone.mock.calls.at(-1)![0]).not.toHaveProperty('usage')
  })

  it('drops the restarted summary attempt and ignores late usage after completion', async () => {
    const h = await compacting()
    h.summary.cb.onUsage?.({ inputTokens: 900, cacheReadTokens: 700 })
    h.summary.cb.onDelta('Discarded summary')
    h.summary.cb.onTurnReset?.()
    h.summary.cb.onUsage?.({ inputTokens: 100, cacheReadTokens: 80 })
    h.summary.cb.onDelta('Current summary')
    h.summary.cb.onDone()
    await flush()
    h.summary.cb.onUsage?.({ inputTokens: 999 })
    expect(h.calls[3]!.request.messages[0]).toMatchObject({
      text: expect.stringContaining('Current summary'),
    })
    expect(JSON.stringify(h.calls[3]!.request.messages)).not.toContain('Discarded summary')
    h.calls[3]!.cb.onDone()
    expect(h.onUsage).toHaveBeenCalledExactlyOnceWith({ inputTokens: 100, cacheReadTokens: 80 })
    expect(h.onDone.mock.calls[0]![0].usage).toEqual({ inputTokens: 100, cacheReadTokens: 80 })
  })

  it('includes summary usage and cache subsets once without adding cache tokens to input', async () => {
    const h = await compacting()
    h.summary.cb.onUsage?.({
      inputTokens: 900,
      outputTokens: 50,
      cacheReadTokens: 700,
      cacheWriteTokens: 100,
    })
    h.summary.cb.onDelta('Previous work')
    h.summary.cb.onDone()
    await flush()
    h.calls[3]!.cb.onUsage?.({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 80 })
    h.calls[3]!.cb.onDelta('Continued')
    h.calls[3]!.cb.onDone()
    expect(h.onUsage).toHaveBeenCalledTimes(2)
    expect(h.onDone).toHaveBeenCalledWith({
      text: 'Continued',
      cancelled: false,
      turnLimit: false,
      usage: { inputTokens: 1000, outputTokens: 60, cacheReadTokens: 780, cacheWriteTokens: 100 },
    })
  })

  it('keeps reported billing when summarization fails and the digest is used', async () => {
    const h = await compacting()
    h.summary.cb.onUsage?.({ inputTokens: 900 })
    h.summary.cb.onError('Summary unavailable')
    await flush()
    h.calls[3]!.cb.onDelta('Continued')
    h.calls[3]!.cb.onDone()
    expect(h.onDone.mock.calls[0]![0].usage).toEqual({ inputTokens: 900 })
  })

  it('does not invent usage when the UniWork summary purpose is refused', async () => {
    const h = await compacting()
    h.summary.cb.onError('unsupported')
    await flush()
    h.calls[3]!.cb.onDelta('Continued')
    h.calls[3]!.cb.onDone()
    expect(h.onUsage).not.toHaveBeenCalled()
    expect(h.onDone.mock.calls[0]![0]).not.toHaveProperty('usage')
  })

  it('discards cancelled summary usage and ignores late callbacks', async () => {
    const h = await compacting()
    h.summary.cb.onUsage?.({ inputTokens: 900 })
    h.loop.cancel()
    await flush()
    h.summary.cb.onUsage?.({ inputTokens: 999 })
    h.summary.cb.onDone()
    expect(h.onUsage).not.toHaveBeenCalled()
    expect(h.onDone).toHaveBeenCalledExactlyOnceWith({
      text: '',
      cancelled: true,
      turnLimit: false,
    })
    h.loop.run('Retry')
    await flush()
    // Complete any newly needed compaction, with no billed usage.
    let next = h.calls.at(-1)!
    if (next.request.purpose === 'summary') {
      next.cb.onDone()
      await flush()
      next = h.calls.at(-1)!
    }
    next.cb.onDelta('Retried')
    next.cb.onDone()
    expect(h.onDone.mock.calls.at(-1)![0]).not.toHaveProperty('usage')
  })

  it('does not rewrite a reset conversation from inside its usage listener', async () => {
    let reset = () => {}
    const h = await compacting({ onUsage: () => reset() })
    reset = () => {
      h.loop.reset()
      h.loop.run('Fresh request')
    }
    h.summary.cb.onUsage?.({ inputTokens: 900 })
    h.summary.cb.onDone()
    await flush()
    expect(h.calls.at(-1)!.request.messages).toEqual([{ role: 'user', text: 'Fresh request' }])
    h.calls.at(-1)!.cb.onDelta('Fresh reply')
    h.calls.at(-1)!.cb.onDone()
    expect(h.loop.messages).toEqual([
      { role: 'user', text: 'Fresh request' },
      { role: 'assistant', text: 'Fresh reply' },
    ])
  })

  it('contains a throwing usage listener and leaves the next run usable', async () => {
    const h = await compacting({
      onUsage: () => {
        throw new Error('Usage panel unavailable')
      },
    })
    h.summary.cb.onUsage?.({ inputTokens: 900 })
    h.summary.cb.onDone()
    await flush()
    expect(h.onError).toHaveBeenCalledWith('Usage panel unavailable')
    expect(h.loop.busy).toBe(false)
    expect(h.calls).toHaveLength(3)
    expect(h.onRunEnd).toHaveBeenCalledOnce()
    h.loop.run('Retry')
    await flush()
    let next = h.calls.at(-1)!
    if (next.request.purpose === 'summary') {
      next.cb.onDone()
      await flush()
      next = h.calls.at(-1)!
    }
    next.cb.onDelta('Retried')
    next.cb.onDone()
    expect(h.onDone.mock.calls.at(-1)![0].text).toBe('Retried')
  })
})
