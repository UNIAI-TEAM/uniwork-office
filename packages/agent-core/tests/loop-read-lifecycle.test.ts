import { describe, expect, it, vi } from 'vitest'
import {
  AgentLoop,
  type AgentMessage,
  type AgentSkill,
  type AgentStreamCallbacks,
  type AgentTransport,
} from '../src'

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function transportFor(step: (cb: AgentStreamCallbacks, turn: number) => void) {
  const requests: AgentMessage[][] = []
  let callbacks: AgentStreamCallbacks
  const transport: AgentTransport = {
    stream(request, cb) {
      callbacks = cb
      const turn = requests.push(request.messages) - 1
      queueMicrotask(() => step(cb, turn))
      return { cancel: () => queueMicrotask(() => cb.onDone()) }
    },
  }
  return { transport, requests, callbacks: () => callbacks }
}

function noteSkill(
  output: (query: string) => string = () => 'Launch meeting is on Friday.',
): AgentSkill {
  return {
    id: 'notes',
    systemPrompt: 'Read the local meeting notes and answer the question.',
    tools: [{ name: 'read_note', description: 'Read a note', inputSchema: { type: 'object' } }],
    executeTool: (call) => ({ output: output(String(call.input.query)), summary: 'Read note' }),
  }
}

function read(cb: AgentStreamCallbacks, turn: number, query = `meeting ${turn}`) {
  cb.onDelta(`Reading note ${turn + 1}`)
  cb.onToolCall({ id: `read-${turn}`, name: 'read_note', input: { query } })
  cb.onDone()
}

describe('ordinary read-only run lifecycle', () => {
  it('nudges repeated search results, ends the run once, and allows a fresh question', async () => {
    const driver = transportFor((cb, turn) => {
      if (turn < 20) read(cb, turn)
      else {
        cb.onDelta('Friday.')
        cb.onDone()
      }
    })
    const onError = vi.fn(),
      onRunEnd = vi.fn(),
      onDone = vi.fn()
    const loop = new AgentLoop({
      transport: driver.transport,
      skill: noteSkill(),
      events: { onError, onRunEnd, onDone },
    })
    loop.run('When is the launch meeting?')
    await flush()
    expect(driver.requests).toHaveLength(13)
    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0][0]).toContain('re-reading')
    expect(onRunEnd).toHaveBeenCalledWith(expect.any(String), { mutated: false, outcome: 'error' })
    expect(onDone).not.toHaveBeenCalled()
    const nudged = driver.requests[5].at(-1)
    expect(nudged?.role).toBe('tool')
    if (nudged?.role === 'tool') expect(nudged.results.at(-1)?.output).toContain('Stop gathering')
    expect(loop.messages).toEqual([])
    loop.run('Read the meeting note again.')
    await flush()
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Friday.', cancelled: false }),
    )
    expect(onRunEnd).toHaveBeenCalledTimes(2)
  })

  it('allows two identical queries before counting reordered results as redundant', async () => {
    let reads = 0
    const driver = transportFor((cb, turn) => read(cb, turn, 'meeting'))
    const onError = vi.fn()
    const loop = new AgentLoop({
      transport: driver.transport,
      skill: noteSkill(() => `Meeting result order ${++reads}`),
      maxTurns: 30,
      events: { onError },
    })
    loop.run('Find the meeting notes.')
    await flush()
    expect(reads).toBe(14)
    expect(onError.mock.calls[0][0]).toContain('re-reading')
  })

  it('resets the redundant streak when a new note contributes information', async () => {
    const driver = transportFor((cb, turn) => {
      if (turn < 18) read(cb, turn)
      else {
        cb.onDelta('Friday at ten.')
        cb.onDone()
      }
    })
    const onDone = vi.fn(),
      onError = vi.fn()
    const loop = new AgentLoop({
      transport: driver.transport,
      skill: noteSkill((query) =>
        Number(query.split(' ').at(-1)) < 9 ? 'Friday.' : 'Ten oclock.',
      ),
      events: { onDone, onError },
    })
    loop.run('Summarize the meeting time.')
    await flush()
    expect(onError).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ text: 'Friday at ten.' }))
  })
})

describe('usage belongs to completed turns of the current run', () => {
  it('sums a completed note read and answer while forwarding provider usage unchanged', async () => {
    const driver = transportFor((cb, turn) => {
      cb.onUsage?.({ inputTokens: turn ? 200 : 100, outputTokens: turn ? 20 : 10 })
      if (!turn) read(cb, turn)
      else {
        cb.onDelta('Friday.')
        cb.onDone()
      }
    })
    const onDone = vi.fn(),
      onUsage = vi.fn()
    const loop = new AgentLoop({
      transport: driver.transport,
      skill: noteSkill(),
      events: { onDone, onUsage },
    })
    loop.run('When is the meeting?')
    await flush()
    expect(onUsage.mock.calls).toEqual([
      [{ inputTokens: 100, outputTokens: 10 }],
      [{ inputTokens: 200, outputTokens: 20 }],
    ])
    expect(onDone.mock.calls[0][0].usage).toEqual({ inputTokens: 300, outputTokens: 30 })
  })

  it('drops a cancelled answer and late usage but keeps the earlier completed read', async () => {
    const driver = transportFor((cb, turn) => {
      cb.onUsage?.({ inputTokens: turn ? 200 : 100, outputTokens: turn ? 20 : 10 })
      if (!turn) read(cb, turn)
    })
    const onDone = vi.fn(),
      onRunEnd = vi.fn()
    const loop = new AgentLoop({
      transport: driver.transport,
      skill: noteSkill(),
      events: { onDone, onRunEnd },
    })
    loop.run('When is the meeting?')
    await flush()
    loop.cancel()
    driver.callbacks().onUsage?.({ inputTokens: 300, outputTokens: 30 })
    await flush()
    expect(onDone.mock.calls[0][0]).toMatchObject({
      cancelled: true,
      usage: { inputTokens: 100, outputTokens: 10 },
    })
    expect(onRunEnd).toHaveBeenCalledOnce()
  })

  it.each(['transport error', 'callback error', 'reset'] as const)(
    'does not carry usage after %s into the next question',
    async (ending) => {
      const driver = transportFor((cb, turn) => {
        if (!turn) {
          cb.onUsage?.({ inputTokens: 800, outputTokens: 80 })
          if (ending === 'transport error') cb.onError('Connection closed')
          if (ending === 'callback error') cb.onDelta('Friday')
        } else {
          cb.onUsage?.({ inputTokens: 20 })
          cb.onDelta('Friday.')
          cb.onDone()
        }
      })
      const onDone = vi.fn(),
        onRunEnd = vi.fn()
      let firstText = true
      const loop = new AgentLoop({
        transport: driver.transport,
        skill: noteSkill(),
        events: {
          onDone,
          onRunEnd,
          onText: () => {
            if (ending === 'callback error' && firstText) {
              firstText = false
              throw new Error('View closed')
            }
          },
        },
      })
      loop.run('Read the meeting note.')
      await flush()
      if (ending === 'reset') loop.reset()
      loop.run('What day is the meeting?')
      await flush()
      expect(onDone).toHaveBeenCalledOnce()
      expect(onDone.mock.calls[0][0].usage).toEqual({ inputTokens: 20 })
      expect(onRunEnd).toHaveBeenCalledTimes(2)
    },
  )

  it('drops usage from a transport turn reset', async () => {
    const driver = transportFor((cb) => {
      cb.onUsage?.({ inputTokens: 800 })
      cb.onTurnReset?.()
      cb.onDelta('Friday.')
      cb.onDone()
    })
    const onDone = vi.fn()
    const loop = new AgentLoop({
      transport: driver.transport,
      skill: noteSkill(),
      events: { onDone },
    })
    loop.run('When is the meeting?')
    await flush()
    expect(onDone.mock.calls[0][0].usage).toBeUndefined()
  })

  it('counts only the completed response after an empty-stream retry', async () => {
    vi.useFakeTimers()
    try {
      const driver = transportFor((cb, turn) => {
        if (!turn) {
          cb.onUsage?.({ inputTokens: 800, outputTokens: 80 })
          cb.onError('Connection ended (empty stream)')
        } else {
          cb.onUsage?.({ inputTokens: 20 })
          cb.onDelta('Friday.')
          cb.onDone()
        }
      })
      const onDone = vi.fn(),
        onRunEnd = vi.fn()
      const loop = new AgentLoop({
        transport: driver.transport,
        skill: noteSkill(),
        events: { onDone, onRunEnd },
      })
      loop.run('When is the meeting?')
      await vi.runAllTimersAsync()
      expect(onDone.mock.calls[0][0].usage).toEqual({ inputTokens: 20 })
      expect(onRunEnd).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})
