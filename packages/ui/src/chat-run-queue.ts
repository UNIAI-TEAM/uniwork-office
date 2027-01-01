import { useEffect, useRef, useState } from 'react'

/**
 * The chat message queue behind "Enter queues while a reply is running"
 * (MiniMax-style): messages typed while the panel is busy wait in a strip
 * above the composer, and a pump starts the next one the moment the current
 * run settles unless the user has paused it. Nothing here knows
 * how a panel runs its loop: it observes `busy` transitions and calls
 * `submit`, which every panel maps onto its own runWith/send.
 *
 * Queue semantics:
 * - settling a run pumps the next message after a finish or an error (a
 *   failed bubble keeps its retry action); a user Stop holds the queue instead
 *   (`hold`), so the next message runs on an explicit resume or send;
 * - `paused` closes the gate: the run in flight finishes, but nothing after it
 *   starts until it is opened again. Queued messages stay editable the whole
 *   time, so editing one can never set the next one off;
 * - `held` says why the gate is closed, in the web's set of reasons
 *   (packages/core ask-queue-store), so the strip can say it;
 * - a `resetKey` change (new chat) wipes the queue; a panel that remounts per
 *   document loses it with the unmount instead;
 * - a panel with more than one conversation names the one on screen (`scope`):
 *   each keeps its own queue, shown only there. A queue come back to is held,
 *   since its answer may have ended unseen;
 * - `ending` lets a panel hold the queue by how the run ended (a question or a
 *   card waiting, an error), and take back a message the run was refused for;
 * - the queue lives in memory only, same footing as the composer draft.
 */
export interface QueuedChatMessage<M> {
  readonly id: string
  readonly text: string
  /** panel-defined snapshot taken when the message was queued (attachments, scope, …) */
  readonly meta: M
}

export interface ChatRunQueue<M> {
  readonly queued: readonly QueuedChatMessage<M>[]
  /** the run in flight still finishes, but nothing after it starts while this is true */
  readonly paused: boolean
  /** why it waits for the person; null while it runs by itself */
  readonly held: ChatQueueHold | null
  /** queue a typed draft; called while the panel is busy (the composer routes Enter here) */
  enqueue: (text: string, meta: M) => void
  /** edit a queued message's text in place (attachments/scope stay as queued) */
  update: (id: string, text: string) => void
  /** move a queued message to another position; out-of-range targets clamp to the ends */
  move: (id: string, toIndex: number) => void
  remove: (id: string) => void
  /** the message open for editing (null: none) is not sent from under the person */
  setEditing: (id: string | null) => void
  clear: () => void
  /** close or open the gate; opening it starts the next message straight away if idle */
  setPaused: (paused: boolean) => void
  /** a user Stop: close the gate when anything is waiting, so the settle does not fire it */
  hold: () => void
  togglePaused: () => void
  /**
   * That message next, even from a held queue and only it: at once when idle, else when the run
   * the caller stops next has settled.
   */
  sendNow: (id: string) => void
  /** a retry of the message the queue took back sends that one, not a copy; false when it is not one */
  retry: (text: string) => boolean
  /** forget the queue of every conversation */
  reset: () => void
}

/** why a queue waits: their pause or Stop, how the last run ended, or that it ended unseen */
export type ChatQueueHold = 'paused' | 'stopped' | 'failed' | 'card' | 'question' | 'away'

/**
 * How the run that just settled ended: send the next, take back the message it refused, or hold
 * for the reason named
 */
export type ChatRunEnding = 'next' | 'refused' | Exclude<ChatQueueHold, 'paused'>

interface Kept<M> {
  queued: QueuedChatMessage<M>[]
  held: ChatQueueHold | null
}

export function useChatRunQueue<M>(args: {
  busy: boolean
  /**
   * start a run for the dequeued message; return false to keep it queued when
   * the panel is momentarily busy some other way (e.g. a post-run QC pass) —
   * the pump retries while the queue is non-empty and the panel is idle
   */
  submit: (text: string, meta: M) => boolean
  resetKey?: string | number
  /** the conversation on screen; each has its own queue */
  scope?: string
  /** the scope of a chat with no id yet: leaving it while the run goes on is that chat being named */
  unnamedScope?: string
  /** read as a run settles; left out, the next message goes */
  ending?: () => ChatRunEnding
}): ChatRunQueue<M> {
  const { busy, submit, resetKey, scope = '', unnamedScope, ending } = args
  const [queued, setQueued] = useState<QueuedChatMessage<M>[]>([])
  const [held, setHeld] = useState<ChatQueueHold | null>(null)
  const paused = held !== null
  // the pump reads the queue synchronously (clear and pump can land in one commit)
  const queuedRef = useRef(queued)
  const busyRef = useRef(busy)
  const submitRef = useRef(submit)
  const heldRef = useRef(held)
  const nextIdRef = useRef(0)
  const scopeRef = useRef(scope)
  const keptRef = useRef(new Map<string, Kept<M>>())
  const endingRef = useRef(ending)
  /** the message "send now" chose */
  const nowRef = useRef<string | null>(null)
  const editingRef = useRef<string | null>(null)
  /** the message the run in flight was started with, and the one taken back after a refusal */
  const sentRef = useRef<QueuedChatMessage<M> | null>(null)
  const backRef = useRef<QueuedChatMessage<M> | null>(null)

  const setAll = (next: QueuedChatMessage<M>[]) => {
    queuedRef.current = next
    setQueued(next)
  }

  /** why the gate is closed; null opens it */
  const setGate = (why: ChatQueueHold | null) => {
    heldRef.current = why
    setHeld(why)
  }

  const tryPump = () => {
    if (busyRef.current) return
    const now = nowRef.current
    const next = now
      ? queuedRef.current.find((m) => m.id === now)
      : heldRef.current
        ? undefined
        : queuedRef.current[0]
    if (!next || next.id === editingRef.current) return
    if (!submitRef.current(next.text, next.meta)) return
    nowRef.current = null
    sentRef.current = next
    if (backRef.current?.id === next.id) backRef.current = null
    setAll(queuedRef.current.filter((m) => m.id !== next.id))
  }
  const tryPumpRef = useRef(tryPump)

  const settle = () => {
    const sent = sentRef.current
    sentRef.current = null
    // the stop that "send now" asked for ends this run: its message goes, whatever the ending
    if (nowRef.current) return tryPump()
    const end = endingRef.current?.() ?? 'next'
    if (end === 'refused' && sent) {
      backRef.current = sent
      setAll([sent, ...queuedRef.current])
      setGate('failed')
      return
    }
    // the person's own hold keeps its reason; a refusal of a message typed past the queue is a failure
    if (end !== 'next' && queuedRef.current.length > 0)
      return setGate(heldRef.current ?? (end === 'refused' ? 'failed' : end))
    tryPump()
  }
  const settleRef = useRef(settle)

  /** opening the gate has to be able to start a run in the same tick, so the ref leads */
  const setPaused = (next: boolean, why: ChatQueueHold = 'paused') => {
    if (next) nowRef.current = null
    setGate(next ? why : null)
    if (!next) tryPump()
  }

  useEffect(() => {
    submitRef.current = submit
    endingRef.current = ending
    tryPumpRef.current = tryPump
    settleRef.current = settle
  })

  useEffect(() => {
    const was = busyRef.current
    busyRef.current = busy
    const from = scopeRef.current
    if (from !== scope) {
      scopeRef.current = scope
      // not a naming: another conversation is on screen, with its own queue
      if (!(from === unnamedScope && was && busy)) {
        if (queuedRef.current.length > 0)
          keptRef.current.set(from, { queued: queuedRef.current, held: heldRef.current })
        const kept = keptRef.current.get(scope)
        const back = kept?.queued ?? []
        keptRef.current.delete(scope)
        nowRef.current = null
        sentRef.current = null
        backRef.current = null
        setAll(back)
        setGate(back.length > 0 ? (kept?.held ?? 'away') : null)
        return
      }
    }
    // A settle tries the next message; a user hold closes the gate first.
    if (was && !busy) settleRef.current()
  }, [busy, scope, unnamedScope])

  useEffect(() => {
    // only when a queued message is waiting and the panel is idle: covers
    // panels whose run start was refused (a QC pass, a stale guard) and will
    // not see another busy transition on its own. A paused queue needs no timer.
    if (busy || (paused && !nowRef.current) || queued.length === 0) return
    const timer = window.setInterval(() => tryPumpRef.current(), 400)
    return () => window.clearInterval(timer)
  }, [busy, paused, queued.length])

  useEffect(() => {
    if (resetKey === undefined) return
    queuedRef.current = []
    nowRef.current = null
    setQueued([])
  }, [resetKey])

  // an emptied queue reopens the gate: a hold left behind by Stop must not
  // swallow the next message typed while a later reply runs
  useEffect(() => {
    if (queued.length === 0 && heldRef.current) {
      heldRef.current = null
      setHeld(null)
    }
  }, [queued.length])

  return {
    queued,
    paused,
    held,
    setPaused,
    togglePaused: () => setPaused(!heldRef.current),
    hold: () => {
      if (queuedRef.current.length > 0) setPaused(true, 'stopped')
    },
    sendNow: (id) => {
      if (!queuedRef.current.some((m) => m.id === id)) return
      nowRef.current = id
      tryPump()
    },
    retry: (text) => {
      const back = queuedRef.current.find((m) => m.id === backRef.current?.id)
      if (!back || back.text !== text) return false
      nowRef.current = back.id
      tryPump()
      return true
    },
    reset: () => {
      keptRef.current.clear()
      nowRef.current = null
      sentRef.current = null
      backRef.current = null
      setAll([])
    },
    setEditing: (id) => {
      editingRef.current = id
      if (id === null) tryPump()
    },
    enqueue: (text, meta) => {
      const trimmed = text.trim()
      if (!trimmed) return
      const id = `q${++nextIdRef.current}`
      setAll([...queuedRef.current, { id, text: trimmed, meta }])
      // a race can leave the panel idle at enqueue time (busy flipped between
      // render and keypress): pump straight away instead of stranding the message
      tryPump()
    },
    update: (id, text) => {
      const trimmed = text.trim()
      if (!trimmed) return
      setAll(queuedRef.current.map((m) => (m.id === id ? { ...m, text: trimmed } : m)))
    },
    move: (id, toIndex) => {
      const from = queuedRef.current.findIndex((m) => m.id === id)
      if (from < 0) return
      const to = Math.max(0, Math.min(queuedRef.current.length - 1, toIndex))
      if (to === from) return
      const next = queuedRef.current.slice()
      next.splice(to, 0, ...next.splice(from, 1))
      setAll(next)
    },
    remove: (id) => {
      if (nowRef.current === id) nowRef.current = null
      setAll(queuedRef.current.filter((m) => m.id !== id))
    },
    clear: () => {
      nowRef.current = null
      setAll([])
    },
  }
}
