import { useMemo } from 'react'
import { useChatRunQueue, type ChatRunEnding, type ChatRunQueue } from '../chat-run-queue'
import type { AskStreamState, AskUniStreamHandle } from './use-ask-uni-stream'

/** notices of a turn that was cut, and of one that failed */
const CUT: ReadonlySet<string> = new Set(['stopped', 'interrupted'])
const FAILED: ReadonlySet<string> = new Set(['agent_failed', 'refused'])

/** a row that waits for the person's yes */
const waits = (state: AskStreamState): boolean =>
  (state.message?.proposals ?? state.proposals).some((p) => p.status === 'pending')

/** an answer that asks: its last line ends with a question mark, or the line before a list of choices does */
function endsAsking(content: string): boolean {
  const lines = content
    .split('\n')
    .map((l) => l.replace(/(\s|\[S\d+(@[^\]]*)?\]|[*_~`"'”’)\]])+$/u, ''))
    .filter(Boolean)
  const asks = (line: string | undefined) => !!line && /[?？]$/.test(line)
  let i = lines.length - 1
  if (asks(lines[i])) return true
  while (i >= 0 && /^\s*([-*+]|\d+[.)])\s/.test(lines[i]!)) i -= 1
  return i < lines.length - 1 && asks(lines[i]?.replace(/:$/, ''))
}

/**
 * How the turn that just settled ended, as the web judges it: only a clean answer lets the next
 * queued message go by itself. A turn the server never took up gives its message back.
 */
export function askUniEnding(state: AskStreamState): ChatRunEnding {
  if (state.stopUnconfirmed) return 'unconfirmed'
  if (state.status === 'error') return state.started ? 'failed' : 'refused'
  // the person's own Stop closed the gate itself, on what was waiting then
  if (state.status === 'stopped' && !state.message) return 'next'
  if (state.status === 'stopped') return 'stopped'
  if (state.status !== 'done' || !state.message) return 'away'
  const { notice, content } = state.message
  if (notice && CUT.has(notice)) return 'stopped'
  if (notice && FAILED.has(notice)) return 'failed'
  if (waits(state)) return 'card'
  return endsAsking(content) ? 'question' : 'next'
}

/**
 * The messages written while Mind answers (UNI-3062): one queue per conversation, and the stream
 * handle whose "ask again" sends the message the queue took back rather than a copy of it.
 */
export function useAskUniQueue<M>(args: {
  stream: AskUniStreamHandle
  /** the conversation on screen: `unnamedScope` followed by its id */
  scope: string
  /** the scope of a chat with no id yet */
  unnamedScope?: string
  submit: (text: string, meta: M) => void
}): { queue: ChatRunQueue<M>; stream: AskUniStreamHandle; queueing: boolean } {
  const { stream, submit } = args
  const busy = stream.state.status === 'streaming' || stream.settling
  const unnamedScope = args.unnamedScope ?? ''
  const { conversationId, started } = stream.state
  const queue = useChatRunQueue<M>({
    busy,
    scope: args.scope,
    unnamedScope,
    bound: conversationId ? `${unnamedScope}${conversationId}` : '',
    draft: stream.resets,
    accepted: started,
    ending: () => askUniEnding(stream.state),
    submit: (text, meta) => {
      submit(text, meta)
      return true
    },
  })
  const { retry } = queue
  const handle = useMemo(
    () => ({
      ...stream,
      retry: () => {
        if (!retry(stream.state.question)) stream.retry()
      },
    }),
    [stream, retry],
  )
  // an open queue goes first: what is written now waits behind it
  const queueing = busy || (queue.queued.length > 0 && !queue.paused)
  return { queue, stream: handle, queueing }
}
