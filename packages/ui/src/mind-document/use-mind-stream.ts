/**
 * The turn controller of the document Mind as the stream the shared thread reads
 * (`AskUniStreamHandle`), with what only a document has: the editor's changes and their undo, a
 * chat that moved, and a turn left running from before the panel opened.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import {
  MindRouteError,
  MindTurn,
  type AgentTokenUsage,
  type MindEditorPort,
  type MindReview,
  type MindRoutes,
  type MindMapTreeNode,
  type MindSendOptions,
  type MindUndoKeys,
} from '@genoffice/agent-core'
import {
  ASKUNI_V2_NOTICES,
  type AskUniMessage,
  type AskUniV2ErrorCode,
  type AskUniV2Notice,
} from '@genoffice/ai-provider/askuni'
import type { Lang } from '@genoffice/i18n'
import type { AskStreamState, AskUniStreamHandle } from '../ask-uni/use-ask-uni-stream'

/** what the turn did to the open file */
export interface MindWork {
  running: boolean
  /** what the editor said of each change, in order */
  changes: string[]
  /** where the edits agreed to on the last card were not made */
  left: string[]
  /** takes the turn back; null when that cannot be done now */
  undo: (() => Promise<void>) | null
  undone: boolean
  undoFailed: boolean
  /** the turn changed the file, and the editor cannot take it back now */
  noUndo: boolean
  /** with `noUndo`: the editor's own undo key still takes the turn back */
  undoKeys?: MindUndoKeys | undefined
  /** with `undo`: the editor's own undo key would not get all of it back */
  byButtonOnly?: boolean | undefined
  /** what the editor said its undo could not take back */
  undoNote?: string | undefined
}

/** tokens as the server counted them */
export interface MindUsageTotals {
  /** null while an answer runs, and for one the server did not count */
  reply: AgentTokenUsage | null
  total: AgentTokenUsage
}

const addUsage = (a: AgentTokenUsage, b: AgentTokenUsage): AgentTokenUsage => ({
  inputTokens: (a.inputTokens ?? 0) + (b.inputTokens ?? 0),
  outputTokens: (a.outputTokens ?? 0) + (b.outputTokens ?? 0),
  cacheReadTokens: (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0),
  cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
})

/** a card of the turn; `answer` is null once it can no longer be pressed */
export interface MindCardWaiting {
  id: number
  review: MindReview
  answer: ((yes: boolean) => void) | null
}

/** what is kept of it: whether it can be undone is asked each time it is drawn */
interface WorkState extends Omit<MindWork, 'undo' | 'noUndo' | 'undoKeys' | 'byButtonOnly'> {
  /** how to take back the turn that is over and may have changed the file */
  point: Point | null
}

const NO_MAPS: readonly MindMapTreeNode[] = []

const IDLE_WORK: WorkState = {
  running: false,
  changes: [],
  left: [],
  point: null,
  undone: false,
  undoFailed: false,
}

const IDLE: AskStreamState = {
  status: 'idle',
  question: '',
  conversationId: null,
  started: false,
  draft: '',
  steps: [],
  thinking: '',
  proposals: [],
  citations: [],
  message: null,
  errorCode: null,
  retryAfterSeconds: null,
  reloadTick: 0,
}

/** the server's codes as the thread words them; anything else is the plain failure */
const ERROR_CODES: Record<string, AskUniV2ErrorCode> = {
  ai_disabled: 'disabled',
  mind_disabled: 'disabled',
  ai_org_key_missing: 'disabled',
  ai_quota_exceeded: 'quota',
  ai_rate_limited: 'rate_limited',
  rate_limited: 'rate_limited',
  ai_provider_error: 'provider_error',
  provider_unreachable: 'provider_error',
  ai_model_unavailable: 'provider_error',
  ai_provider_timeout: 'provider_timeout',
  ai_output_invalid: 'output_invalid',
  ai_refused: 'refused',
  refused: 'refused',
  ai_tool_not_allowed: 'tool_not_allowed',
  ai_cancelled: 'cancelled',
  forbidden: 'forbidden',
  ai_context_forbidden: 'forbidden',
  not_found: 'forbidden',
  unauthorized: 'session',
  connection_lost: 'stream_ended',
  interrupted: 'stream_ended',
}

const isNotice = (notice: string | undefined): notice is AskUniV2Notice =>
  notice !== undefined && ASKUNI_V2_NOTICES.has(notice)

/** one earlier state of the file, on the editor it was read from */
interface Point {
  /** whether the file can be put back to it now; undefined when it never left it */
  reachable(): boolean | undefined
  /** where the editor's undo key still gets there, asked when it is not reachable */
  keys(): MindWork['undoKeys']
  /** the undo key would leave a part of it, which only `goBack` takes */
  keysMiss(): boolean
  goBack(): ReturnType<NonNullable<MindEditorPort['undo']>>
}

export interface MindStreamOptions<S> {
  routes: MindRoutes | null
  editor: MindEditorPort<S>
  lang: Lang
  model?: (() => { model: string; effort: string }) | undefined
  /** taken as a question is asked; answers, right before it is sent, whether it still may go */
  permit?: (() => () => boolean) | undefined
  /** the mode save under way, if one is: false when what it saved does not hold */
  saving?: (() => Promise<boolean> | null) | undefined
}

/** the failure of a question held for a mode save that failed: it was never asked */
export const MIND_MODE_NOT_SAVED = 'mind_mode_not_saved'

/**
 * How following a turn ended: `over` for sure; `error` may be a refused follow of a turn that still
 * runs; `lost` out of touch; `moved` took the chat away
 */
export type MindJoinEnd = 'over' | 'error' | 'lost' | 'moved'

export interface MindStream<S> {
  turn: MindTurn<S>
  stream: AskUniStreamHandle
  /** the conversation on screen; null for one the server has not named */
  conversationId: string | null
  /** the server's code of the last failure */
  code: string | null
  /** the last answer left a card waiting for the person */
  cardWaiting: boolean
  /** what waits for the person's press before the file is changed */
  review: MindCardWaiting | null
  moved: boolean
  work: MindWork
  /** a turn left from before is being followed */
  joined: boolean
  /** show this conversation, with nothing running */
  adopt(conversationId: string | null): void
  /** null before the first answer */
  usage: MindUsageTotals | null
  /** takes back the turn that wrote this answer, and those after it; undefined when it cannot */
  rollBack(messageId: string): (() => void) | undefined
  /** what the selection chip said of the question this answer was given to, while known */
  quoteOf(answerId: string): string | undefined
  /** the mind maps the tools of this answer's turn handed over, while the panel is open */
  mapsOf(answerId: string): readonly MindMapTreeNode[]
  /** grows with each map: what follows the thread grew */
  mapCount: number
  /** an undo is putting the file back: nothing is asked until it is there */
  restoring: boolean
  /** as of this instant, which a render may not show yet: a run or an undo holds the file */
  held(): boolean
  /** the request key of the last question asked */
  lastKey(): string | null
  /** forget a turn that never was asked: nothing of it stays in the chat */
  dismiss(): void
  /** ask with a key the caller keeps, so that one message is asked once */
  ask(question: string, requestKey: string, prepare?: MindSendOptions['prepare']): void
  /** run the job waiting on the file; `shown` is the question history will hold */
  runPending(shown: string): void
  /** follow a turn left running; it stays `joined` until `settled` is done too */
  join(turnId: string, segment: number, settled: (end: MindJoinEnd) => Promise<void>): void
  /** the chat is back in this panel */
  back(): void
  /** the chat is at work somewhere else: nothing is asked here until it is brought back */
  away(): void
  /** read the stored conversation again */
  reload(): void
}

export function useMindStream<S>(options: MindStreamOptions<S>): MindStream<S> {
  const latest = useRef(options)
  latest.current = options

  const [state, setState] = useState<AskStreamState>(IDLE)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [joined, setJoined] = useState(false)
  const [resets, setResets] = useState(0)
  const [moved, setMoved] = useState(false)
  const [cardWaiting, setCardWaiting] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const [done, setWork] = useState<WorkState>(IDLE_WORK)
  const [review, setReview] = useState<MindCardWaiting | null>(null)
  const [usage, setUsage] = useState<MindUsageTotals | null>(null)
  /** how to put the file back as it was before each answer that changed it, oldest first */
  const points = useRef(new Map<string, Point>())
  /** what the selection chip said of the question behind each answer, from memory alone */
  const quotes = useRef(new Map<string, string>())
  /** the mind maps drawn for each answer: no server keeps them */
  const maps = useRef(new Map<string, readonly MindMapTreeNode[]>())
  const [mapCount, setMapCount] = useState(0)
  const quoting = useRef<string | undefined>(undefined)
  const [restoring, setRestoring] = useState(false)
  const undoing = useRef(false)
  /** counts the turns shown: what an undo says belongs to the one it was pressed on */
  const shownTurns = useRef(0)
  const live = useRef({
    /** the editor this run started with: its snapshot goes back to that one alone */
    editor: undefined as MindEditorPort<S> | undefined,
    /** the undo of a turn that changed the file and stored no answer */
    unnamed: undefined as Point | undefined,
    /** the id of the answer this turn stored */
    answer: undefined as string | undefined,
    /** the mind maps of the turn on screen */
    maps: NO_MAPS,
    /** the card nobody has pressed yet */
    asking: null as MindReview | null,
    cards: 0,
    conversationId: null as string | null,
    /** the next question opens a new conversation */
    fresh: false,
    joined: false,
    moved: false,
    snapshot: undefined as S | undefined,
    last: null as {
      question: string
      key: string
      pending: boolean
      /** what went with it, put in place again when it is asked again */
      prepare?: MindSendOptions['prepare']
    } | null,
    code: null as string | null,
  })

  const patch = useCallback((next: Partial<AskStreamState>) => {
    setState((s) => ({ ...s, ...next }))
  }, [])
  const reload = useCallback(() => setState((s) => ({ ...s, reloadTick: s.reloadTick + 1 })), [])

  const [turn] = useState(
    () =>
      new MindTurn<S>({
        get routes(): MindRoutes {
          // a panel with no server starts no turn
          return latest.current.routes!
        },
        get editor() {
          return latest.current.editor
        },
        locale: () => latest.current.lang,
        model: () => latest.current.model?.() ?? { model: '', effort: '' },
        events: {
          onUsage(tokens) {
            setUsage((u) => ({ reply: tokens, total: addUsage(u?.total ?? {}, tokens) }))
          },
          onRunStart() {
            live.current.editor = latest.current.editor
          },
          onStarted(started) {
            live.current.conversationId = started.conversation_id
            live.current.fresh = false
            setConversationId(started.conversation_id)
            patch({ conversationId: started.conversation_id, started: true })
          },
          onText(text) {
            if (!live.current.joined) patch({ draft: text })
          },
          onToolStart(_, snapshotBefore) {
            // a tool a stop cuts off never says what it changed: an editor that can tell is asked
            if (live.current.editor?.undoable) live.current.snapshot ??= snapshotBefore
            setWork((w) => ({ ...w, running: true }))
          },
          onToolExecuted({ execution, snapshotBefore }) {
            if (snapshotBefore !== undefined) live.current.snapshot = snapshotBefore
            const map = execution.display?.kind === 'mindmap' ? execution.display.tree : undefined
            // a tool cut off or refused hands over none: no half card
            if (map && !execution.isError) {
              live.current.maps = [...live.current.maps, map]
              setMapCount((n) => n + 1)
            }
            setWork((w) => ({
              ...w,
              running: false,
              changes: execution.mutated ? [...w.changes, execution.summary] : w.changes,
            }))
          },
          onRunEnd(_, { mutated }) {
            setReview(null)
            const { answer, editor, snapshot } = live.current
            if (answer && live.current.maps.length > 0) maps.current.set(answer, live.current.maps)
            let point: Point | null = null
            if (mutated && editor?.undo && snapshot !== undefined) {
              point = {
                reachable: () => (editor.undoable ? editor.undoable(snapshot) : true),
                keys: () => editor.undoKeys?.(snapshot),
                keysMiss: () => editor.keysMiss?.(snapshot) === true,
                goBack: () => editor.undo!(snapshot),
              }
              if (answer) points.current.set(answer, point)
              else live.current.unnamed = point
            }
            setWork((w) => ({ ...w, running: false, point }))
          },
          onMessage(message) {
            live.current.answer = message.id
            if (quoting.current) quotes.current.set(message.id, quoting.current)
            if (live.current.maps.length > 0) maps.current.set(message.id, live.current.maps)
            const proposals: unknown = message.proposals
            setCardWaiting(
              Array.isArray(proposals) && proposals.some((p) => p?.status === 'pending'),
            )
            if (live.current.joined) return
            // citations come with the stored message, which is read next
            const shown: AskUniMessage = {
              id: message.id,
              role: 'assistant',
              content: message.content,
              citations: [],
              createdAt: new Date().toISOString(),
              ...(isNotice(message.notice) ? { notice: message.notice } : {}),
            }
            patch({ message: shown })
          },
          onDone({ cancelled }) {
            setState((s) => ({
              ...s,
              status: live.current.joined ? s.status : cancelled ? 'stopped' : 'done',
              reloadTick: s.reloadTick + 1,
            }))
          },
          onError(_, failure) {
            live.current.code = failure ?? 'error'
            setCode(live.current.code)
            setState((s) => ({
              ...s,
              status: live.current.joined ? s.status : 'error',
              errorCode: ERROR_CODES[failure ?? ''] ?? 'error',
              reloadTick: live.current.conversationId ? s.reloadTick + 1 : s.reloadTick,
            }))
          },
          onReview(next) {
            const id = ++live.current.cards
            live.current.asking = next
            // a new card asks again for what the last one left
            setWork((w) => (w.left.length > 0 ? { ...w, left: [] } : w))
            return new Promise<boolean>((resolve) => {
              setReview({
                id,
                review: next,
                answer(yes) {
                  live.current.asking = null
                  setReview(null)
                  resolve(yes)
                },
              })
            })
          },
          onEditsLeft: (changes) => setWork((w) => ({ ...w, left: changes.map((c) => c.where) })),
          // the controller went on without a press: it waited too long
          onTurnEnd() {
            live.current.asking = null
            setReview(null)
          },
          onMoved() {
            live.current.moved = true
            setMoved(true)
            // a card the move cut off stays, locked, so what was asked can still be read
            const asking = live.current.asking
            if (asking) setReview({ id: ++live.current.cards, review: asking, answer: null })
          },
        },
      }),
  )

  /** as of this instant: a run, or an undo, has the file */
  const held = useCallback(() => turn.running || undoing.current, [turn])

  /** the file goes back to `point`, which every later change is gone from */
  async function takeBack(point: Point, answer: string | undefined): Promise<void> {
    // the press may come from a button drawn before another run or undo: a point that is spent
    // puts nothing back
    const known = answer ? points.current.get(answer) : live.current.unnamed
    if (held() || known !== point) return
    const ids = [...points.current.keys()]
    const from = answer ? ids.indexOf(answer) : -1
    undoing.current = true
    setRestoring(true)
    const shown = shownTurns.current
    const say = (next: Partial<WorkState>): void => {
      if (shown === shownTurns.current) setWork((w) => ({ ...w, ...next }))
    }
    try {
      const note = await point.goBack()
      if (from >= 0) ids.slice(from).forEach((id) => points.current.delete(id))
      live.current.unnamed = undefined
      say({ point: null, undone: true, undoFailed: false, undoNote: note || undefined })
    } catch (err) {
      console.warn('[mind] undo failed', err)
      say({ undone: false, undoNote: undefined, undoFailed: true })
    } finally {
      undoing.current = false
      setRestoring(false)
    }
  }

  const { point: last, ...told } = done
  const reachable = last && !held() ? last.reachable() : undefined
  const work: MindWork = {
    ...told,
    undo: last && reachable ? () => takeBack(last, live.current.answer) : null,
    noUndo: reachable === false,
    undoKeys: reachable === false ? last!.keys() : undefined,
    byButtonOnly: !!reachable && last!.keysMiss(),
  }

  const rollBack = (messageId: string): (() => void) | undefined => {
    const point = points.current.get(messageId)
    if (!point || held() || !point.reachable()) return undefined
    // the last turn has its undo in the work line
    if (messageId === live.current.answer && work.undo) return undefined
    return () => void takeBack(point, messageId)
  }

  const quoteOf = useCallback((answerId: string) => quotes.current.get(answerId), [])
  // a turn that stored no answer is on screen as 'live', and so are its maps
  const mapsOf = useCallback(
    (answerId: string) =>
      maps.current.get(answerId) ?? (answerId === 'live' ? live.current.maps : NO_MAPS),
    [],
  )

  /** forget what the last turn left on screen */
  const clear = useCallback(() => {
    shownTurns.current++
    setUsage((u) => u && { ...u, reply: null })
    live.current.answer = undefined
    live.current.maps = NO_MAPS
    live.current.moved = false
    live.current.snapshot = undefined
    live.current.unnamed = undefined
    // a joined turn asks nothing here, and must not be given the last question's label
    quoting.current = undefined
    live.current.asking = null
    live.current.code = null
    setReview(null)
    setCode(null)
    setCardWaiting(false)
    setWork(IDLE_WORK)
  }, [])

  const begin = useCallback(
    (question: string, run: () => Promise<void>) => {
      if (turn.running) return
      clear()
      setState((s) => ({
        ...IDLE,
        reloadTick: s.reloadTick,
        status: 'streaming',
        question,
        conversationId: live.current.conversationId,
      }))
      void run()
    },
    [turn, clear],
  )

  /** `pending`: the job waiting on the file, which `question` only names */
  const send = useCallback(
    (question: string, key: string, pending: boolean, prepare?: MindSendOptions['prepare']) => {
      if (held()) return
      live.current.last = { question, key, pending, prepare }
      // a mode save under way at the press: the question goes after it, in the mode it saved
      const saving = latest.current.saving?.()
      // the question on screen names the skills it went with
      const named: MindSendOptions['prepare'] =
        prepare &&
        (async (requestKey) => {
          const prepared = await prepare(requestKey)
          return (
            prepared && {
              ...prepared,
              commit: () => {
                prepared.commit?.()
                quoting.current = prepared.label
                patch({
                  skillNames: prepared.skills?.map((s) => s.name),
                  fileNames: prepared.fileNames,
                  quote: prepared.label,
                })
              },
            }
          )
        })
      const waiting: MindSendOptions['prepare'] = saving
        ? async (requestKey) => {
            if (!(await saving)) throw new MindRouteError(MIND_MODE_NOT_SAVED)
            return named?.(requestKey)
          }
        : named
      const permitted = latest.current.permit?.()
      const may = permitted ? { permitted } : {}
      const prepared = waiting ? { prepare: waiting } : {}
      begin(question, () =>
        pending
          ? turn.runPending('', { requestKey: key, ...may, ...prepared })
          : turn.send(question, {
              ...may,
              requestKey: key,
              fresh: live.current.fresh,
              ...prepared,
            }),
      )
    },
    [turn, begin, patch, held],
  )

  const ask = useCallback(
    (question: string, requestKey: string, prepare?: MindSendOptions['prepare']) =>
      send(question, requestKey, false, prepare),
    [send],
  )

  const runPending = useCallback((shown: string) => send(shown, crypto.randomUUID(), true), [send])

  const stop = useCallback(() => {
    if (!turn.running) return
    setStopping(true)
    void turn.stop().then((heard) => {
      setStopping(false)
      setState((s) => ({
        ...s,
        reloadTick: s.reloadTick + 1,
        ...(heard ? {} : { stopUnconfirmed: true }),
      }))
    })
  }, [turn])

  const retry = useCallback(() => {
    const { last, code: failure } = live.current
    if (!last) return
    // a lost connection keeps the key: the turn it opened is followed, and nothing runs twice
    const key = failure === 'connection_lost' ? last.key : crypto.randomUUID()
    send(last.question, key, last.pending, last.prepare)
  }, [send])

  const adopt = useCallback(
    (next: string | null) => {
      stop()
      live.current.conversationId = next
      live.current.fresh = false
      live.current.last = null
      setConversationId(next)
      setMoved(false)
      setUsage(null)
      clear()
      setState((s) => ({ ...IDLE, reloadTick: s.reloadTick }))
    },
    [stop, clear],
  )

  const reset = useCallback(() => {
    adopt(null)
    live.current.fresh = true
    setResets((n) => n + 1)
  }, [adopt])

  const join = useCallback(
    (turnId: string, segment: number, settled: (end: MindJoinEnd) => Promise<void>) => {
      if (turn.running) return
      live.current.joined = true
      setJoined(true)
      void turn
        .join(turnId, segment)
        .then(() => {
          const { code: failure, moved: gone } = live.current
          if (gone) return settled('moved')
          return settled(failure === 'connection_lost' ? 'lost' : failure ? 'error' : 'over')
        })
        .finally(() => {
          live.current.joined = false
          setJoined(false)
        })
    },
    [turn],
  )

  const back = useCallback(() => setMoved(false), [])
  const away = useCallback(() => setMoved(true), [])
  const dismiss = useCallback(() => {
    live.current.last = null
    clear()
    setState((s) => ({ ...IDLE, reloadTick: s.reloadTick }))
  }, [clear])
  const lastKey = useCallback(() => live.current.last?.key ?? null, [])

  // the queue waits for each of these
  const settling = stopping || joined || restoring
  const stream = useMemo<AskUniStreamHandle>(
    () => ({
      state,
      settling,
      resets,
      // the thread never asks through here: a question needs the key its caller keeps
      ask: (input) => ask(input.question, crypto.randomUUID()),
      stop,
      retry,
      reset,
    }),
    [state, settling, resets, ask, stop, retry, reset],
  )

  return {
    turn,
    stream,
    conversationId,
    code,
    usage,
    restoring,
    held,
    quoteOf,
    mapsOf,
    mapCount,
    rollBack,
    lastKey,
    dismiss,
    cardWaiting,
    review,
    moved,
    work,
    joined,
    adopt,
    ask,
    runPending,
    join,
    back,
    away,
    reload,
  }
}
