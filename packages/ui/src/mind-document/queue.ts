/**
 * The messages typed while Mind answers, in a document's panel (plan section 1.8). The queue
 * belongs to its conversation and never goes into another one; on top of the shared queue's rules
 * it holds when the chat is elsewhere, when Mind cannot answer here, and on a card waiting.
 */
import { useEffect, useRef } from 'react'
import { useChatRunQueue, type ChatRunQueue } from '../chat-run-queue'
import { askUniEnding } from '../ask-uni/queue'
import type { AskUniStreamHandle } from '../ask-uni/use-ask-uni-stream'

/** one queued message's own request key, so that it is asked once */
export interface MindQueued {
  requestKey: string
}

export interface MindQueueOptions {
  stream: AskUniStreamHandle
  /** the conversation on screen */
  conversationId: string | null
  /** nothing may be sent: the chat moved, or this panel cannot ask */
  blocked: boolean
  /** the last answer left a card waiting for the person */
  cardWaiting: boolean
  /** words that came with the chat from a panel that is gone; `ready` once they can be placed */
  initial?: readonly string[] | undefined
  ready: boolean
  /** the words waiting, for the host to carry to the chat's next panel */
  onChange?: ((texts: string[]) => void) | undefined
  submit(question: string, requestKey: string): void
}

export function useMindQueue(options: MindQueueOptions): {
  queue: ChatRunQueue<MindQueued>
  /** what is typed now joins the queue instead of going out */
  queueing: boolean
} {
  const { stream, blocked, cardWaiting } = options
  const busy = stream.state.status === 'streaming' || stream.settling
  const queue = useChatRunQueue<MindQueued>({
    busy,
    scope: options.conversationId ?? '',
    unnamedScope: '',
    bound: stream.state.conversationId ?? '',
    draft: stream.resets,
    accepted: stream.state.started,
    ending: () => {
      const { started, status } = stream.state
      // a turn the server never took up gives its message back, whatever else holds the queue
      if (!started && (blocked || status === 'error')) return 'refused'
      if (blocked) return 'stopped'
      return cardWaiting ? 'card' : askUniEnding(stream.state)
    },
    submit: (text, meta) => {
      if (blocked) return false
      options.submit(text, meta.requestKey)
      return true
    },
  })

  const waiting = queue.queued.length
  const { setPaused } = queue
  const pause = useRef(setPaused)
  pause.current = setPaused
  useEffect(() => {
    if (blocked && waiting > 0) pause.current(true)
  }, [blocked, waiting])

  const seeded = useRef(false)
  useEffect(() => {
    if (seeded.current || !options.ready || !options.initial?.length) return
    seeded.current = true
    // held before the first is in: nothing that came from elsewhere goes by itself
    queue.setPaused(true)
    for (const text of options.initial) queue.enqueue(text, { requestKey: crypto.randomUUID() })
    // only once, when the conversation they belong to is on screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.ready])

  const onChange = useRef(options.onChange)
  onChange.current = options.onChange
  useEffect(() => {
    onChange.current?.(queue.queued.map((m) => m.text))
  }, [queue.queued])

  return { queue, queueing: busy || (waiting > 0 && !queue.paused) }
}
