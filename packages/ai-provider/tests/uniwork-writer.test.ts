import { describe, expect, it } from 'vitest'
import { UniworkConversations } from '../src/uniwork/conversation'
import type { UniworkError } from '../src/uniwork/errors'
import { streamUniworkWriter } from '../src/uniwork/writer'
import { terminal } from './fixtures/uniwork-fake'

// The writer route says a refusal that comes after its first words in the stream's last chunk.
describe('streamUniworkWriter: a used-up quota', () => {
  it.each([
    ['quota_exceeded', 'credits_exhausted'],
    ['ai_quota_exceeded', 'credits_exhausted'],
    ['ai_cancelled', 'ai_cancelled'],
  ])('a terminal %s ends the write as %s', async (code, expected) => {
    const conversations = new UniworkConversations()
    conversations.update('s1', { conversationId: 'conv-1', runId: 'run-1' })
    let written = ''
    const err = await streamUniworkWriter(
      {
        post: async () => terminal(code, { before: ['half'] }),
        lang: 'vi',
        signal: new AbortController().signal,
        conversations,
      },
      { sessionId: 's1', writer: { kind: 'html.page', input: {} } },
      { onDelta: (text) => (written += text) },
    ).catch((e) => e)
    expect((err as UniworkError).code).toBe(expected)
    expect(written).toBe('half')
  })
})
