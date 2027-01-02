// UNI-3062: the long writer of a document Mind turn. A server that does not take the turn's name,
// or a turn that is over, must end in another way to write, never in a second call.
import { describe, expect, it } from 'vitest'
import type { AgentTransport } from '@genoffice/agent-core'

import { streamDocDraft } from '../src/renderer/ai/doc-draft'

/** a transport that refuses every writer call, counting them */
function refusing() {
  const calls: unknown[] = []
  const transport: AgentTransport = {
    stream(request, handlers) {
      calls.push(request.writer)
      queueMicrotask(() => handlers.onError('invalid_request'))
      return { cancel: () => {} }
    },
  }
  return { transport, calls }
}

const panel = { onBlocks: () => {}, askKeep: async () => false, isStale: () => false }

describe('the writer of a Mind turn', () => {
  it('names the turn, is never sent again, and says the writer cannot be had', async () => {
    const { transport, calls } = refusing()
    const result = await streamDocDraft(
      transport,
      { plan: 'p', instruction: 'i', mindTurn: 'T1' },
      () => {},
      undefined,
      panel,
    )

    expect(calls).toEqual([expect.objectContaining({ mindTurn: 'T1' })])
    expect(result).toMatchObject({ ok: false, unavailable: true })
  })

  it('leaves the chat’s writer as it was: one more try, and a failure', async () => {
    const { transport, calls } = refusing()
    const result = await streamDocDraft(
      transport,
      { plan: 'p', instruction: 'i' },
      () => {},
      undefined,
      panel,
    )

    expect(calls).toHaveLength(2)
    expect(result).toEqual({ ok: false, error: 'invalid_request' })
  })
})
