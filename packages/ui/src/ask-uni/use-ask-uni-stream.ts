import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AskUniCitation,
  AskUniMessage,
  AskUniProposal,
  AskUniStep,
  AskUniStreamEvent,
  AskUniWriteMode,
  AskUniV2ErrorCode,
} from '@genoffice/ai-provider/askuni'
import type { AskUniAdapter, AskUniAdapterRequest } from './adapter'

export type AskStreamStatus = 'idle' | 'streaming' | 'done' | 'stopped' | 'error'

export interface AskStreamState {
  status: AskStreamStatus
  question: string
  /** the conversation the turn was asked in; null until `run` names a new one */
  conversationId: string | null
  /** the server took the turn up (`run`): only such a turn may be in the history */
  started: boolean
  /** text of the current model call; cleared on every step */
  draft: string
  /** one entry per tool step, in arrival order */
  steps: AskUniStep[]
  /** thinking summary of the current model call; the next step takes it */
  thinking: string
  /** the rows Mind proposes in this turn, as the last `proposal` event told them */
  proposals: AskUniProposal[]
  citations: AskUniCitation[]
  message: AskUniMessage | null
  errorCode: AskUniV2ErrorCode | null
  retryAfterSeconds: number | null
  /** bumped whenever the stored conversation should be loaded again (done, Stop, ~1.5 s after Stop) */
  reloadTick: number
  /** no answer to the person's Stop: the run may be going on, or the question never left */
  stopUnconfirmed?: boolean
  /** the skills the question went with */
  skillNames?: string[] | undefined
  /** the names of the files it went with */
  fileNames?: string[] | undefined
  /** what the selection chip said of it */
  quote?: string | undefined
}

/** what a turn is asked with: the request minus what the hook knows (workspace) or defaults (locale) */
export type AskUniAskInput = Omit<AskUniAdapterRequest, 'workspaceId' | 'locale'> & {
  locale?: 'vi' | 'en'
}

export interface UseAskUniStreamOptions {
  /**
   * The workspace Home asks in. null = no workspace yet: an ask fails with `error`. Left out (an
   * editor) the request carries no workspace id at all: main derives it from the asking tab.
   */
  workspaceId?: string | null
  /** how Mind's changes are approved, read at each send; left out, the host's default applies */
  mode?: AskUniWriteMode
  /** `run` named the conversation (a new one has no id before): the owner keeps it */
  onConversation?: (conversationId: string) => void
  /** the turn ended (done, Stop or error): refresh history, quota, ... */
  onSettled?: (info: {
    status: 'done' | 'stopped' | 'error'
    conversationId: string | null
  }) => void
}

/**
 * A cancel is best effort: a host that throws or rejects has nothing left to stop. `stop` is the
 * person's Stop: the server ends the run too, and its terminal event still comes.
 */
function cancelQuietly(adapter: AskUniAdapter, requestId: string, stop = false): void {
  try {
    const sent = stop ? adapter.cancel(requestId, true) : adapter.cancel(requestId)
    void Promise.resolve(sent).then(undefined, () => undefined)
  } catch {
    /* a host that throws synchronously has nothing left to cancel */
  }
}

const IDLE: AskStreamState = {
  status: 'idle',
  question: '',
  conversationId: null,
  draft: '',
  steps: [],
  thinking: '',
  proposals: [],
  citations: [],
  message: null,
  errorCode: null,
  retryAfterSeconds: null,
  started: false,
  reloadTick: 0,
}

/** the server stores a stopped turn only after it notices the cancel */
const STOP_RELOAD_MS = 1500
/** a stopped run whose end never comes is taken as over */
export const STOP_SETTLE_MS = 15_000

const isApplied = (p: AskUniProposal): boolean => p.status === 'applied'

interface Run {
  /** null until askUniStream answered; events that come first wait in `queue` */
  requestId: string | null
  queue: AskUniStreamEvent[]
  /** the person pressed Stop before the start answered */
  stopped?: boolean
}

/**
 * Drives one streamed Ask UNI turn at a time over the host's session (the adapter). A newer ask, an
 * unmount or a workspace switch cancels the older request; its late events no longer count.
 */
export function useAskUniStream(adapter: AskUniAdapter, options: UseAskUniStreamOptions = {}) {
  const adapterRef = useRef(adapter)
  adapterRef.current = adapter
  const [state, setState] = useState<AskStreamState>(IDLE)
  const optionsRef = useRef(options)
  optionsRef.current = options
  const runRef = useRef<Run | null>(null)
  const turnConversation = useRef<string | null>(null)
  const lastInput = useRef<AskUniAskInput | null>(null)
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // a stopped run the server has not ended yet: a turn asked now would run beside it
  const [settling, setSettling] = useState(false)
  const stoppedId = useRef<string | null>(null)
  /** the stopped run still awaited; anything asked or reset since lets it go */
  const stopping = useRef<Run | null>(null)
  // how many times the chat was reset: each new chat is its own
  const [resets, setResets] = useState(0)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearReloadTimer = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current)
    reloadTimer.current = null
  }, [])

  const endSettling = useCallback(() => {
    if (settleTimer.current) clearTimeout(settleTimer.current)
    settleTimer.current = null
    stoppedId.current = null
    setSettling(false)
  }, [])

  const cancelRun = useCallback(
    (stop = false) => {
      const run = runRef.current
      runRef.current = null
      stopping.current = null
      clearReloadTimer()
      endSettling()
      // a start that has not answered is cancelled when it does (see ask)
      if (run && stop) run.stopped = true
      if (run?.requestId) cancelQuietly(adapterRef.current, run.requestId, stop)
    },
    [clearReloadTimer, endSettling],
  )

  const settle = useCallback((status: 'done' | 'stopped' | 'error') => {
    optionsRef.current.onSettled?.({ status, conversationId: turnConversation.current })
  }, [])

  /** a turn that was cut off may still be being stored: read the conversation once more, later */
  const reloadLater = useCallback(() => {
    if (!turnConversation.current) return
    clearReloadTimer()
    reloadTimer.current = setTimeout(() => {
      reloadTimer.current = null
      setState((s) => ({ ...s, reloadTick: s.reloadTick + 1 }))
    }, STOP_RELOAD_MS)
  }, [clearReloadTimer])

  /** a stopped turn the server never took up failed: it was not stopped */
  const refused = useCallback((code: AskUniV2ErrorCode, retryAfterSeconds?: number) => {
    setState((s) =>
      s.started
        ? s
        : {
            ...s,
            status: 'error',
            errorCode: code,
            retryAfterSeconds: retryAfterSeconds ?? null,
          },
    )
  }, [])

  const apply = useCallback(
    (run: Run, ev: AskUniStreamEvent) => {
      if (runRef.current !== run) return
      switch (ev.type) {
        case 'run':
          turnConversation.current = ev.conversationId
          setState((s) => ({ ...s, conversationId: ev.conversationId, started: true }))
          optionsRef.current.onConversation?.(ev.conversationId)
          break
        case 'step':
          // the call's thinking leads to this step; its text was the note the step now carries
          setState((s) => ({
            ...s,
            draft: '',
            thinking: '',
            steps: [
              ...s.steps,
              {
                tool: ev.tool,
                label: ev.label ?? '',
                counts: ev.counts,
                note: ev.note ?? '',
                thought: s.thinking,
                kind: '',
                pages: ev.pages ?? [],
                ref: ev.ref ?? '',
                range: ev.range ?? '',
              },
            ],
          }))
          break
        case 'reasoning':
          setState((s) => ({ ...s, thinking: s.thinking + ev.text }))
          break
        case 'proposal':
          setState((s) => ({ ...s, proposals: ev.proposals }))
          break
        case 'delta':
          setState((s) => ({ ...s, draft: s.draft + ev.text }))
          break
        case 'citations':
          setState((s) => ({ ...s, citations: ev.citations }))
          break
        case 'done': {
          runRef.current = null
          const status = ev.message.notice === 'stopped' ? 'stopped' : 'done'
          setState((s) => ({
            ...s,
            status,
            thinking: '',
            // the finished message has the rows as they ended; of a stopped turn only what is known
            // to be applied stays, until the store says more
            proposals:
              status === 'stopped'
                ? (ev.message.proposals ?? s.proposals).filter(isApplied)
                : (ev.message.proposals ?? s.proposals),
            message: ev.message,
            reloadTick: s.reloadTick + 1,
          }))
          settle(status)
          break
        }
        case 'error':
          runRef.current = null
          setState((s) => ({
            ...s,
            status: 'error',
            errorCode: ev.code,
            retryAfterSeconds: ev.retryAfterSeconds ?? null,
            // the server stores the turn, and may apply in Auto, before it announces anything:
            // a turn that named its conversation is read again even with no row announced
            reloadTick: turnConversation.current ? s.reloadTick + 1 : s.reloadTick,
          }))
          reloadLater()
          settle('error')
          break
      }
    },
    [settle, reloadLater],
  )

  // one subscription for the life of the hook; events of other requests are dropped
  useEffect(() => {
    const off = adapterRef.current.onEvent((ev) => {
      if (ev.requestId === stoppedId.current) {
        if (ev.type === 'done' || ev.type === 'error') {
          // the server ended the stopped run: its answer is stored now
          endSettling()
          const unheard = ev.type === 'error' && ev.unconfirmed === true
          setState((s) => ({
            ...s,
            reloadTick: s.reloadTick + 1,
            ...(unheard ? { stopUnconfirmed: true } : {}),
          }))
          if (ev.type === 'error' && !unheard && ev.code !== 'cancelled') {
            refused(ev.code, ev.retryAfterSeconds)
          }
        } else if (ev.type === 'run') {
          // stopped before a new chat had its id: what waits for it goes there, not into a new one
          turnConversation.current = ev.conversationId
          setState((s) => ({ ...s, conversationId: ev.conversationId, started: true }))
          optionsRef.current.onConversation?.(ev.conversationId)
        }
        return
      }
      const run = runRef.current
      if (!run) return
      if (run.requestId === null) run.queue.push(ev)
      else if (ev.requestId === run.requestId) apply(run, ev)
    })
    return () => {
      off?.()
      cancelRun()
    }
  }, [apply, cancelRun, endSettling, refused])

  // undefined (an editor) and null (not ready) are different scopes, so they differ in the key too
  const workspaceId = options.workspaceId
  useEffect(
    () => () => {
      cancelRun()
      lastInput.current = null
      setState((s) => ({ ...IDLE, reloadTick: s.reloadTick }))
    },
    [workspaceId, cancelRun],
  )

  const ask = useCallback(
    (input: AskUniAskInput) => {
      cancelRun()
      lastInput.current = input
      turnConversation.current = input.conversationId ?? null
      const run: Run = { requestId: null, queue: [] }
      runRef.current = run
      setState((s) => ({
        ...IDLE,
        reloadTick: s.reloadTick,
        status: 'streaming',
        question: input.question,
        conversationId: input.conversationId ?? null,
      }))
      const fail = (code: AskUniV2ErrorCode, retryAfterSeconds?: number) => {
        if (runRef.current !== run) return
        runRef.current = null
        setState((s) => ({
          ...s,
          status: 'error',
          errorCode: code,
          retryAfterSeconds: retryAfterSeconds ?? null,
        }))
        settle('error')
      }
      const host = adapterRef.current
      const wsId = optionsRef.current.workspaceId
      if (wsId === null || wsId === '') {
        fail('error')
        return
      }
      const locale = input.locale ?? (host.lang === 'vi' ? 'vi' : 'en')
      // no workspace id when the host has none: the editor request is the question and its options
      // the mode in force now, so that "ask again" never sends the one of an earlier press
      const { mode } = optionsRef.current
      // a queued message keeps the mode it was written with
      const sent = { ...(mode ? { mode } : {}), ...input, locale }
      const req: AskUniAdapterRequest = wsId === undefined ? sent : { ...sent, workspaceId: wsId }
      let start: ReturnType<AskUniAdapter['stream']>
      try {
        start = host.stream(req)
      } catch {
        fail('error')
        return
      }
      start.then(
        (res) => {
          if (runRef.current !== run) {
            // replaced or stopped while the start was in flight: the request is still running in main
            const awaited = stopping.current === run
            if (res.ok) {
              if (awaited) stoppedId.current = res.requestId
              cancelQuietly(host, res.requestId, run.stopped)
            } else if (awaited) {
              endSettling()
              refused(res.error, res.retryAfterSeconds)
            }
            return
          }
          if (!res.ok) {
            fail(res.error, res.retryAfterSeconds)
            return
          }
          run.requestId = res.requestId
          const early = run.queue
          run.queue = []
          for (const ev of early) if (ev.requestId === res.requestId) apply(run, ev)
        },
        () => {
          if (stopping.current !== run) return fail('error')
          endSettling()
          refused('error')
        },
      )
    },
    [apply, cancelRun, endSettling, refused, settle],
  )

  const stop = useCallback(() => {
    const run = runRef.current
    if (!run) return
    cancelRun(true)
    stopping.current = run
    stoppedId.current = run.requestId
    setSettling(true)
    settleTimer.current = setTimeout(() => {
      endSettling()
      setState((s) => ({ ...s, stopUnconfirmed: true }))
    }, STOP_SETTLE_MS)
    setState((s) =>
      s.status === 'streaming'
        ? {
            ...s,
            status: 'stopped',
            proposals: s.proposals.filter(isApplied),
            reloadTick: s.reloadTick + 1,
          }
        : s,
    )
    settle('stopped')
    // the server stores the question and the partial answer with the stopped notice
    reloadLater()
  }, [cancelRun, endSettling, settle, reloadLater])

  /** asks the last question again with the same options */
  const retry = useCallback(() => {
    if (lastInput.current) ask(lastInput.current)
  }, [ask])

  /** back to idle (New chat): cancels what runs and forgets the turn */
  const reset = useCallback(() => {
    cancelRun()
    lastInput.current = null
    turnConversation.current = null
    setResets((n) => n + 1)
    setState((s) => ({ ...IDLE, reloadTick: s.reloadTick }))
  }, [cancelRun])

  return { state, settling, resets, ask, stop, retry, reset }
}

/** the hook's return, for the panel and the thread to share */
export type AskUniStreamHandle = ReturnType<typeof useAskUniStream>
export type AskStreamApi = AskUniStreamHandle
