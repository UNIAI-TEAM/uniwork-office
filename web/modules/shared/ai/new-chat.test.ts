// "New chat" starts a server conversation of its own, in the web frame too. Driven through the real
// agent loop, the IPC transport and the web AI bridge with the UniWork AI adapter, over a fake frame
// route.
import { AgentLoop, createIpcTransport, type IpcStreamChunk } from '@genoffice/agent-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setUniworkAiAvailable } from '../../../../packages/ai-provider/src/providers'
import { uniworkConversations } from '../../../../packages/ai-provider/src/uniwork/conversation'
import { createWebAi, withWebAi } from './web-ai'

const ORIGIN = 'https://app.test'
const ROUTE = `${ORIGIN}/api/v1/office-frame/documents/doc-1/ai/uniwork/chat/completions`

afterEach(() => {
  setUniworkAiAvailable(false)
  uniworkConversations.clear()
})

function panel() {
  /** the conversation each question was posted with */
  const sent: Array<string | null> = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (String(input) !== ROUTE) {
      return new Response(
        JSON.stringify({
          enabled: true,
          tools: {},
          credits: {
            unit: 'ai.tokens',
            used: 0,
            limit: null,
            remaining: null,
            period_end: null,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    sent.push(new Headers(init.headers).get('X-UniWork-AI-Conversation'))
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: {
        'content-type': 'text/event-stream',
        'X-UniWork-AI-Conversation': `conv-${sent.length}`,
      },
    })
  }) as unknown as typeof globalThis.fetch
  const ai = createWebAi({
    port: {
      whenInitialized: async () => ({
        documentId: 'doc-1',
        apiBase: 'https://app.test/api/v1',
        capabilities: { uniworkAi: true },
      }),
      getToken: async () => 'tok-1',
      refreshToken: async () => 'tok-2',
    },
    capabilities: { uniworkAi: true, ai: true },
    fetch,
    origin: ORIGIN,
  })
  const api = withWebAi({}, ai) as unknown as {
    aiStream(request: unknown): Promise<void>
    aiStreamCancel(id: string): Promise<void>
    onAiStream(handler: (chunk: IpcStreamChunk) => void): () => void
  }
  const transport = createIpcTransport({
    onStream: (listener) => api.onAiStream(listener),
    start: (request) => api.aiStream(request),
    cancel: (requestId) => void api.aiStreamCancel(requestId),
    getSettings: () => ({ provider: 'uniwork', providers: {} }),
    unknownErrorText: () => 'unknown',
  })
  let settled: () => void = () => {}
  const loop = new AgentLoop({
    transport,
    skill: {
      id: 'test',
      systemPrompt: 'system',
      tools: [],
      executeTool: () => ({ output: 'ok', summary: 'done' }),
    },
    events: {
      onDone: () => settled(),
      onError: (error) => {
        throw new Error(error)
      },
    },
  })
  const ask = (words: string) =>
    new Promise<void>((resolve) => {
      settled = resolve
      loop.run(words)
    })
  return { loop, sent, ask }
}

describe('New chat and the server conversation (web frame)', () => {
  it('asks the first question after New chat with no conversation', async () => {
    const chat = panel()
    await chat.ask('first')
    await chat.ask('second')
    chat.loop.reset()
    await chat.ask('third')
    await chat.ask('fourth')
    expect(chat.sent).toEqual([null, 'conv-1', null, 'conv-3'])
  })
})
