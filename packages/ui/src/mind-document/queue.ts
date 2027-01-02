/**
 * The messages typed while Mind answers, in a document's panel (plan section 1.8). The queue
 * belongs to its conversation and never goes into another one; on top of the shared queue's rules
 * it holds when the chat is elsewhere, when Mind cannot answer here, and on a card waiting.
 */
import { useEffect, useRef, useState } from 'react'
import type { UniworkSendGate } from '../ai-uniwork-composer/send-gate'
import { useChatRunQueue, type ChatRunQueue } from '../chat-run-queue'
import { askUniEnding } from '../ask-uni/queue'
import type { AskUniStreamHandle } from '../ask-uni/use-ask-uni-stream'
import type { MindBoxContents } from './types'

/** what goes with one message besides its words, taken when it was typed */
export interface MindAttached {
  /** the chosen skills by name; their texts are read as the message goes */
  skills: readonly string[]
  box: MindBoxContents | null
}

/** one queued message's own request key, so that it is asked once */
export interface MindQueued {
  requestKey: string
  /** absent for words carried from a panel that is gone */
  attached?: MindAttached
}

/** the words waiting for one chat, as the host carries them to that chat's next panel */
export interface MindCarriedQueue {
  /** null for a chat the server has not named */
  conversationId: string | null
  texts: readonly string[]
}

export interface MindQueueOptions {
  stream: AskUniStreamHandle
  /** the conversation on screen */
  conversationId: string | null
  /** nothing may be sent: the chat moved, or this panel cannot ask */
  blocked: boolean
  /** the last answer left a card waiting for the person */
  cardWaiting: boolean
  /** a queued message stays for whom it was typed: for anyone else it waits for the person */
  gate: Pick<UniworkSendGate, 'permit' | 'under'>
  /** words that came with the chat from a panel that is gone; `ready` once they can be placed */
  initial?: MindCarriedQueue | undefined
  ready: boolean
  onChange?: ((queue: MindCarriedQueue) => void) | undefined
  /** false when it cannot go just now, and stays queued */
  submit(question: string, message: MindQueued): boolean | void
}

export function useMindQueue(options: MindQueueOptions): {
  queue: ChatRunQueue<MindQueued>
  /** what is typed now joins the queue instead of going out */
  queueing: boolean
  /** words from another panel wait here, without what their boxes held */
  carried: boolean
  /** words from another panel: in line, and none of them goes by itself */
  hold(texts: readonly string[]): void
  /**
   * Names the chat the queued words on screen belong to: the queue turns to another chat a render
   * after the panel does
   */
  owner: string
} {
  const { stream, blocked, cardWaiting, conversationId, ready } = options
  const busy = stream.state.status === 'streaming' || stream.settling
  const queue = useChatRunQueue<MindQueued>({
    busy,
    scope: conversationId ?? '',
    unnamedScope: '',
    bound: stream.state.conversationId ?? '',
    draft: stream.resets,
    accepted: stream.state.started,
    gate: options.gate,
    ending: () => {
      const { started, status } = stream.state
      // a turn the server never took up gives its message back, whatever else holds the queue
      if (!started && (blocked || status === 'error')) return 'refused'
      if (blocked) return 'stopped'
      return cardWaiting ? 'card' : askUniEnding(stream.state)
    },
    submit: (text, meta) => {
      if (blocked) return false
      return options.submit(text, meta) !== false
    },
  })

  const waiting = queue.queued.length
  const { setPaused } = queue
  const pause = useRef(setPaused)
  pause.current = setPaused
  useEffect(() => {
    if (blocked && waiting > 0) pause.current(true)
  }, [blocked, waiting])

  // declared after the queue's own effects, so that it changes in the render the words do
  const chat = `${conversationId ?? ''}:${stream.resets}`
  const [owner, setOwner] = useState(chat)
  useEffect(() => setOwner(chat), [chat])

  const hold = (texts: readonly string[]): void => {
    if (texts.length === 0) return
    // held before the first is in: nothing that came from elsewhere goes by itself
    queue.setPaused(true)
    for (const text of texts) queue.enqueue(text, { requestKey: crypto.randomUUID() })
  }

  const seeded = useRef(false)
  useEffect(() => {
    if (seeded.current || !ready) return
    seeded.current = true
    const { initial } = options
    // words written for another chat never become this one's
    if (!initial || initial.conversationId !== conversationId) return
    hold(initial.texts)
    // only once, when the chat the document holds is known
  }, [ready])

  const onChange = useRef(options.onChange)
  onChange.current = options.onChange
  // nothing is reported for a queue that never held a word: it would erase what the host carries
  const reported = useRef(false)
  useEffect(() => {
    const texts = queue.queued.map((m) => m.text)
    if (texts.length === 0 && !reported.current) return
    reported.current = true
    onChange.current?.({ conversationId, texts })
  }, [queue.queued, conversationId])

  const carried = queue.queued.some((m) => !m.meta.attached)
  return { queue, queueing: busy || (waiting > 0 && !queue.paused), carried, hold, owner }
}
