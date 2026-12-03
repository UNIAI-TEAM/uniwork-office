import { describe, expect, it, vi } from 'vitest'
import {
  AgentLoop,
  type AgentMessage,
  type AgentSkill,
  type AgentStreamRequest,
  type AgentTransport,
} from '../src'

const omitted =
  '[Document context attached to this earlier request omitted; the latest request carries the current state]'
const current =
  '[Current state. It supersedes the context attached to earlier requests in this conversation]'
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function harness(
  options: {
    context?: string
    maxHistory?: number
    format?: (instruction: string, context: string) => string
  } = {},
) {
  let now = 1_000_000
  let context = options.context ?? 'Current paragraph'
  const requests: AgentStreamRequest[] = []
  const onError = vi.fn()
  const skill: AgentSkill = {
    id: 'context-test',
    systemPrompt: 'Edit the current document',
    tools: [],
    buildContext: () => context,
    executeTool: () => ({ output: 'ok', summary: 'Read' }),
  }
  const transport: AgentTransport = {
    stream(request, cb) {
      requests.push(request)
      queueMicrotask(() => {
        cb.onDelta('Done')
        cb.onDone()
      })
      return { cancel() {} }
    },
  }
  const loop = new AgentLoop({
    transport,
    skill,
    now: () => now,
    ...(options.maxHistory === undefined ? {} : { maxHistory: options.maxHistory }),
    ...(options.format ? { formatUserMessage: options.format } : {}),
    events: { onError },
  })
  return {
    loop,
    requests,
    onError,
    setContext: (next: string) => {
      context = next
    },
    advance: (ms: number) => {
      now += ms
    },
    run: async (instruction: string) => {
      loop.run(instruction)
      await flush()
    },
  }
}

describe('document context across runs', () => {
  it('keeps the warm prefix and marks the latest snapshot as current', async () => {
    const h = harness()
    await h.run('First request')
    const before = structuredClone(h.loop.messages)
    h.advance(60_000)
    h.setContext('Edited paragraph')
    await h.run('Follow-up')
    expect(h.requests[1]!.messages.slice(0, 2)).toEqual(before)
    expect(h.loop.messages[2]).toEqual({
      role: 'user',
      instruction: 'Follow-up',
      text: `Follow-up\n\n${current}\nEdited paragraph`,
    })
  })

  it('folds cold contexts without losing instructions or attached images', async () => {
    const h = harness()
    h.loop.run('First request', [{ base64: 'aGVsbG8=', mime: 'image/png' }])
    await flush()
    h.advance(5 * 60_000)
    await h.run('Follow-up')
    expect(h.loop.messages[0]).toEqual({
      role: 'user',
      instruction: 'First request',
      text: `First request\n\n${omitted}`,
      images: [{ base64: 'aGVsbG8=', mime: 'image/png' }],
    })
    expect(h.loop.messages[2]).toMatchObject({
      text: 'Follow-up\n\nCurrent paragraph',
      instruction: 'Follow-up',
    })
    // Previously submitted request objects are not rewritten in place.
    expect(h.requests[0]!.messages[0]).toMatchObject({ text: 'First request\n\nCurrent paragraph' })
  })

  it('folds bulky context snapshots even while warm', async () => {
    const h = harness({ context: 'x'.repeat(30 * 1024) })
    await h.run('First')
    await h.run('Second')
    await h.run('Third')
    expect(h.loop.messages[0]).toMatchObject({ text: `First\n\n${omitted}` })
    expect(h.loop.messages[2]).toMatchObject({ text: `Second\n\n${omitted}` })
  })

  it('does not mistake a large user instruction for a bulky document snapshot', async () => {
    const h = harness()
    const instruction = 'Review '.repeat(10_000)
    await h.run(instruction)
    await h.run('Follow-up')
    expect(h.loop.messages[0]).toMatchObject({ text: `${instruction}\n\nCurrent paragraph` })
  })

  it('removes stale snapshots when the latest request has no context', async () => {
    const h = harness()
    await h.run('First')
    h.setContext('')
    await h.run('Second')
    expect(h.loop.messages[0]).toMatchObject({ text: `First\n\n${omitted}`, instruction: 'First' })
    expect(h.loop.messages[2]).toEqual({ role: 'user', text: 'Second' })
  })

  it('does not rewrite a context-free request', async () => {
    const h = harness({ context: '' })
    await h.run('First')
    h.advance(5 * 60_000)
    await h.run('Second')
    expect(h.loop.messages[0]).toEqual({ role: 'user', text: 'First' })
  })

  it('keeps only retained snapshots in its stale-context bookkeeping', async () => {
    const h = harness({ maxHistory: 2 })
    await h.run('First')
    await h.run('Second')
    await h.run('Third')
    h.advance(5 * 60_000)
    await h.run('Fourth')
    expect(h.loop.messages).toHaveLength(4)
    expect(h.loop.messages[0]).toMatchObject({ text: `Third\n\n${omitted}` })
    expect(JSON.stringify(h.loop.messages)).not.toContain('First')
  })

  it('keeps a modest conversation beyond the old 40-message cutoff', async () => {
    const h = harness({ context: '' })
    for (let i = 0; i < 25; i++) await h.run(`Question ${i}`)
    expect(h.loop.messages).toHaveLength(50)
    expect(h.loop.messages[0]).toMatchObject({ text: 'Question 0' })
  })

  it('clears context bookkeeping on reset', async () => {
    const h = harness()
    await h.run('Old request')
    h.loop.reset()
    await h.run('New request')
    expect(h.loop.messages[0]).toMatchObject({ text: 'New request\n\nCurrent paragraph' })
  })

  it('does not partially rewrite history if the consumer formatter throws while folding', async () => {
    let folding = 0
    let fail = true
    const h = harness({
      format: (instruction, context) => {
        if (context === omitted && ++folding === 2 && fail) throw new Error('Formatter unavailable')
        return `${instruction}\n\n${context}`
      },
    })
    await h.run('First')
    await h.run('Second')
    const before: readonly AgentMessage[] = structuredClone(h.loop.messages)
    h.advance(5 * 60_000)
    await h.run('Third')
    expect(h.onError).toHaveBeenCalledWith('Formatter unavailable')
    expect(h.loop.busy).toBe(false)
    expect(h.loop.messages).toEqual(before)
    fail = false
    await h.run('Retry')
    expect(h.loop.messages[0]).toMatchObject({ text: `First\n\n${omitted}` })
  })
})
