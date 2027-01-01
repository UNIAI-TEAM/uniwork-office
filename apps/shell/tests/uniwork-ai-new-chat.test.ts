/**
 * "New chat" starts a server conversation of its own. Driven through the panel's real agent loop
 * and IPC transport and the shell's real `ai:stream` runner with the UniWork AI adapter; only the
 * chat route is scripted.
 */
import { AgentLoop, createIpcTransport, type IpcStreamChunk } from '@genoffice/agent-core'
import {
  defaultAiSettings,
  uniworkConversations,
  type AiStreamRequest,
  type UniworkChatTransport,
} from '@genoffice/ai-provider'
import { afterEach, describe, expect, it } from 'vitest'
import { createUniworkAiStreams } from '../src/main/uniwork-auth/ai-chat'
import { uniworkToolPolicy } from '../src/main/uniwork-auth/tool-policy'

const ORG = '01J8X4ORG0N1P2Q3R4S5T6U7'
const CONVERSATION = 'x-uniwork-ai-conversation'

afterEach(() => uniworkConversations.clear())

const answer = (conversation: string) =>
  new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'X-UniWork-AI-Conversation': conversation },
  })

function panel() {
  /** the conversation each question was posted with */
  const sent: Array<string | undefined> = []
  const answers: Array<() => Promise<Response>> = []
  const chat: UniworkChatTransport = {
    post: async (req) => {
      sent.push(
        Object.entries(req.headers).find(([name]) => name.toLowerCase() === CONVERSATION)?.[1],
      )
      return answers.shift()?.() ?? answer(`conv-${sent.length}`)
    },
  }
  const streams = createUniworkAiStreams({
    transport: () => chat,
    scope: () => ({ ok: true, scope: { kind: 'org', orgId: ORG, format: 'docx' }, orgId: ORG }),
    available: async () => true,
    toolPolicy: () => uniworkToolPolicy(),
  })
  const listeners = new Set<(chunk: IpcStreamChunk) => void>()
  const running = new Map<string, AbortController>()
  const transport = createIpcTransport({
    onStream: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start: (request) => {
      const controller = new AbortController()
      running.set(request.requestId, controller)
      return streams.run({
        senderId: 1,
        request: request as unknown as AiStreamRequest,
        send: (chunk) => listeners.forEach((listener) => listener(chunk as IpcStreamChunk)),
        signal: controller.signal,
      })
    },
    cancel: (requestId) => running.get(requestId)?.abort(),
    getSettings: () => defaultAiSettings(),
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
  return { loop, sent, answers, ask }
}

describe('New chat and the server conversation (desktop)', () => {
  it('goes on in the conversation for the next question of the same chat', async () => {
    const chat = panel()
    await chat.ask('first')
    await chat.ask('second')
    expect(chat.sent).toEqual([undefined, 'conv-1'])
  })

  it('asks the first question after New chat with no conversation', async () => {
    const chat = panel()
    await chat.ask('first')
    chat.loop.reset()
    await chat.ask('second')
    await chat.ask('third')
    expect(chat.sent).toEqual([undefined, undefined, 'conv-2'])
  })

  it('is not taken back by an answer of the stopped turn that comes late', async () => {
    const chat = panel()
    let deliver: () => void = () => {}
    chat.answers.push(
      () => new Promise<Response>((resolve) => (deliver = () => resolve(answer('conv-old')))),
    )
    chat.loop.run('first')
    await new Promise((r) => setTimeout(r, 0))
    expect(chat.sent).toHaveLength(1)
    // New chat while the answer is still on its way
    chat.loop.reset()
    deliver()
    await new Promise((r) => setTimeout(r, 0))
    await chat.ask('second')
    expect(chat.sent).toEqual([undefined, undefined])
  })
})
