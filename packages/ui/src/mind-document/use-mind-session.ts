/**
 * Everything a document's Mind panel keeps while it is open: the conversation the document holds,
 * its place, the running turn, the queue and the typed words. The host's panel owns it, so that a
 * collapsed dock loses nothing.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { MindRouteError, type MindEditorPort } from '@genoffice/agent-core'
import type {
  AskUniActionsState,
  AskUniMessage,
  AskUniMessagesResult,
  AskUniWriteMode,
} from '@genoffice/ai-provider/askuni'
import type { Lang } from '@genoffice/i18n'
import type { AskUniStreamHandle } from '../ask-uni/use-ask-uni-stream'
import type { ChatRunQueue } from '../chat-run-queue'
import { mindText } from '../strings-mind-document'
import { useMindQueue, type MindQueued } from './queue'
import type { MindConversation, MindDocumentHost, MindDocumentView } from './types'
import { useMindStream, type MindCardWaiting, type MindWork } from './use-mind-stream'

/** `update`: this server cannot run the document Mind */
export type MindPhase = 'loading' | 'ready' | 'failed' | 'off' | 'gone' | 'update'

export interface MindSessionOptions<S> {
  /** null when the server has no document Mind (`mindPath`) */
  host: MindDocumentHost | null
  editor: MindEditorPort<S>
  lang: Lang
  /** words queued for this chat in a panel that is gone */
  initialQueue?: readonly string[] | undefined
  onQueueChange?: ((texts: string[]) => void) | undefined
}

const OFF_CODES: Record<string, true> = { mind_disabled: true, ai_disabled: true }
const GONE_CODES: Record<string, true> = { forbidden: true, not_found: true }

/** the state a refusal puts the whole panel in, or null for one that only fails a turn */
function phaseOf(code: string | null): 'off' | 'gone' | null {
  if (!code) return null
  if (OFF_CODES[code]) return 'off'
  return GONE_CODES[code] ? 'gone' : null
}

const codeOf = (err: unknown): string | null => (err instanceof MindRouteError ? err.code : null)

interface Older {
  cursor?: string | undefined
  messages: AskUniMessage[]
}

/** what the panel draws and does; the host's panel keeps it while the dock is collapsed */
export interface MindSession {
  host: MindDocumentHost | null
  lang: Lang
  phase: MindPhase
  stream: AskUniStreamHandle
  conversationId: string | null
  /** '' until the server has named the chat */
  title: string
  /** the chat is in another panel now */
  moved: boolean
  /** a turn left from before this panel opened is still answering */
  joined: boolean
  work: MindWork
  /** what waits for the person's press before the file is changed */
  review: MindCardWaiting | null
  /** what the mode button shows; null where there is none */
  actions: AskUniActionsState | null
  /** the organization lets Mind only read and answer */
  readOnly: boolean
  modeFailed: boolean
  saveMode(mode: AskUniWriteMode): Promise<void>
  noWebSearch: boolean
  hasOlder: boolean
  openedAfter: string | null
  /** the typed words */
  value: string
  setValue(value: string): void
  queue: ChatRunQueue<MindQueued>
  /** what is typed now joins the queue instead of going out */
  queueing: boolean
  /** what came from a panel that is gone left its selection and files behind */
  leftBehind: boolean
  ask(question: string): void
  loadMessages(conversationId: string): Promise<AskUniMessagesResult | AskUniMessage[]>
  loadOlder(): Promise<void>
  newChat(): void
  /** bring this conversation into the document */
  pick(conversation: MindConversation): Promise<void>
  bringBack(): Promise<void>
  /** read the document's chat again after a failure */
  reopen(): void
}

export function useMindSession<S>(options: MindSessionOptions<S>): MindSession {
  const { host, editor, lang } = options
  const mind = useMindStream<S>({ routes: host?.routes ?? null, editor, lang })
  const [opening, setOpening] = useState<MindPhase>(host ? 'loading' : 'update')
  const [title, setTitle] = useState('')
  const [noWebSearch, setNoWebSearch] = useState(false)
  const [mode, setMode] = useState<MindDocumentView['mode']>(undefined)
  const [canEdit, setCanEdit] = useState(true)
  const [modeFailed, setModeFailed] = useState(false)
  const [older, setOlder] = useState<Older>({ messages: [] })
  /** the last turn there was when the chat came to this document */
  const [openedAfter, setOpenedAfter] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [value, setValue] = useState('')
  const hostRef = useRef(host)
  hostRef.current = host
  const mindRef = useRef(mind)
  mindRef.current = mind
  const olderRef = useRef(older)
  olderRef.current = older
  /** holds the queue before a turn is stopped for a switch, so nothing goes out in between */
  const holdQueue = useRef(() => {})
  /** the view just read, so that opening does not read it twice */
  const fresh = useRef<MindDocumentView | undefined>(undefined)
  const alive = useRef(true)

  const phase: MindPhase = phaseOf(mind.code) ?? opening

  const show = useCallback((view: MindDocumentView) => {
    setTitle(view.conversation?.title ?? '')
    setNoWebSearch(view.noWebSearch === true)
    setMode(view.mode)
    setCanEdit(view.canEdit !== false)
    setOlder({ cursor: view.older, messages: [] })
    fresh.current = view
  }, [])

  const fail = useCallback((err: unknown) => {
    setOpening(phaseOf(codeOf(err)) ?? 'failed')
  }, [])

  const release = useCallback(() => {
    const { turn } = mindRef.current
    if (turn.epoch > 0) {
      // a place already taken elsewhere refuses this, which is as good
      void hostRef.current?.release(turn.placeKey, turn.epoch).catch(() => undefined)
    }
    turn.release()
    turn.epoch = 0
  }, [])

  /** bring a conversation into this panel */
  const take = useCallback(async (conversationId: string) => {
    const { turn } = mindRef.current
    const { epoch } = await hostRef.current!.take(turn.placeKey, conversationId)
    if (alive.current) turn.hold(epoch)
  }, [])

  useEffect(() => {
    const source = hostRef.current
    if (!source) return
    let current = true
    setOpening('loading')
    void (async () => {
      const view = await source.open()
      if (!current) return
      show(view)
      setOpenedAfter(view.conversation ? (view.messages.at(-1)?.id ?? null) : null)
      mindRef.current.adopt(view.conversation?.id ?? null)
      const live = view.liveTurn
      // the editor it was waiting for is gone, and what it had changed with it
      if (live && live.state !== 'running') {
        await source.routes.stop(live.id).catch(() => undefined)
      }
      if (view.conversation) await take(view.conversation.id)
      if (!current) return
      setOpening('ready')
      if (live?.state === 'running') mindRef.current.join(live.id, live.segment)
      else if (view.pending) {
        mindRef.current.runPending(mindText(lang, 'pendingQuestion', { title: view.pending.title }))
      }
    })().catch((err: unknown) => {
      if (current) fail(err)
    })
    return () => {
      current = false
    }
    // one opening per attempt: a new host object for the same document is not a new opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      const { turn } = mindRef.current
      // its tools cannot run without this panel
      if (turn.running) void turn.stop()
      release()
    }
  }, [release])

  const loadMessages = useCallback(
    async (conversationId: string): Promise<AskUniMessagesResult | AskUniMessage[]> => {
      const view = fresh.current ?? (await hostRef.current!.open())
      fresh.current = undefined
      if (view.conversation?.id !== conversationId) return { ok: false, error: 'error' }
      setTitle(view.conversation.title)
      setNoWebSearch(view.noWebSearch === true)
      // the organization's ceiling may have come down since
      setMode(view.mode)
      const earlier = olderRef.current.messages
      const latest = new Set(view.messages.map((m) => m.id))
      return [...earlier.filter((m) => !latest.has(m.id)), ...view.messages]
    },
    [],
  )

  const loadOlder = useCallback(async () => {
    const { cursor, messages } = olderRef.current
    if (!cursor) return
    const page = await hostRef.current!.older(cursor)
    const next = { cursor: page.older, messages: [...page.messages, ...messages] }
    olderRef.current = next
    setOlder(next)
    mindRef.current.reload()
  }, [])

  const newChat = useCallback(() => {
    holdQueue.current()
    mind.stream.reset()
    release()
    fresh.current = undefined
    setTitle('')
    setNoWebSearch(false)
    setOlder({ messages: [] })
    setOpenedAfter(null)
  }, [mind.stream, release])

  const pick = useCallback(
    async (conversation: MindConversation) => {
      holdQueue.current()
      mind.stream.stop()
      try {
        await take(conversation.id)
      } catch (err) {
        fail(err)
        return
      }
      fresh.current = undefined
      mindRef.current.adopt(conversation.id)
      setTitle(conversation.title)
      setNoWebSearch(false)
      setOlder({ messages: [] })
      setOpenedAfter(null)
    },
    [mind.stream, take, fail],
  )

  const bringBack = useCallback(async () => {
    const id = mindRef.current.conversationId
    if (!id) return
    try {
      await take(id)
    } catch (err) {
      fail(err)
      return
    }
    mindRef.current.back()
    mindRef.current.reload()
  }, [take, fail])

  const saveMode = useCallback(async (next: AskUniWriteMode) => {
    setModeFailed(false)
    try {
      await hostRef.current!.saveMode(next)
      setMode((m) => m && { ...m, mode: next })
    } catch {
      setModeFailed(true)
    }
  }, [])
  // the button comes with the preview step, and only for someone who may change the file
  const offered = canEdit && editor.preview !== undefined && mode !== undefined

  const { queue, queueing } = useMindQueue({
    stream: mind.stream,
    conversationId: mind.conversationId,
    blocked: mind.moved || phase !== 'ready',
    cardWaiting: mind.cardWaiting,
    initial: options.initialQueue,
    ready: phase === 'ready',
    onChange: options.onQueueChange,
    submit: mind.ask,
  })
  holdQueue.current = queue.hold

  return {
    host,
    lang,
    phase,
    stream: mind.stream,
    conversationId: mind.conversationId,
    title,
    moved: mind.moved,
    joined: mind.joined,
    work: mind.work,
    review: mind.review,
    actions: offered ? { enabled: true, ceiling: mode.ceiling, mode: mode.mode } : null,
    readOnly: offered && mode.ceiling === 'off',
    modeFailed,
    saveMode,
    noWebSearch,
    hasOlder: older.cursor !== undefined,
    openedAfter,
    value,
    setValue,
    queue,
    queueing,
    leftBehind: !!options.initialQueue?.length,
    ask: (question) => mind.ask(question, crypto.randomUUID()),
    loadMessages,
    loadOlder,
    newChat,
    pick,
    bringBack,
    reopen: () => setAttempt((n) => n + 1),
  }
}
