import { useEffect, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import type {
  AskUniMessage,
  AskUniMessagesResult,
  AskUniProposal,
  AskUniV2ErrorCode,
} from '@genoffice/ai-provider/askuni'
import type { AskUniStringKey } from '../strings-ask-uni'
import { useAskUniAdapter, type AskUniFeedbackApi } from './adapter'
import { AskUniTurn, type AskUniTurnMessage } from './AskUniAnswer'
import { runningLine } from './AskUniSteps'
import { useProposalPatches } from './proposals/use-proposal-patches'
import { newer } from './proposals/values'
import type { AskUniStreamHandle } from './use-ask-uni-stream'
import './ask-uni.css'

export type { AskUniStreamHandle }

export interface AskUniThreadProps {
  /** Home's workspace: a different one reloads. Left out in an editor, which has one document */
  workspaceId?: string
  /** null = a new conversation (nothing stored yet; the live turn shows until `run` names it) */
  conversationId: string | null
  /** the stored messages of a conversation; a failed load keeps what is shown. Defaults to the adapter's */
  loadMessages?: (conversationId: string) => Promise<AskUniMessagesResult | AskUniMessage[]>
  stream: AskUniStreamHandle
  /** the panel resends this question (the last stored one) in the same conversation, with the
   *  skills it was stored with */
  onRegenerate: (question: string, skillNames?: string[]) => void
  /** false for a question the panel cannot send as it was first asked: no regenerate for it */
  canRegenerate?: ((question: string) => boolean) | undefined
  /** the running turn waits for the person: nothing says it is thinking */
  waiting?: boolean | undefined
  /** for an answer whose changes to the file can still be taken back: what its button says and does */
  rollBack?: ((messageId: string) => { label: string; press(): void } | undefined) | undefined
  /** what a selection chip said of the question an answer was given to */
  quoteOf?: ((answerId: string) => string | undefined) | undefined
  /** what stands under one answer, such as the mind map an editor's tool drew */
  under?: ((answerId: string) => ReactNode) | undefined
  /** defaults to the adapter's feedback calls; null where the host cannot take a rating */
  onFeedback?: AskUniFeedbackApi | null
  /**
   * The host's one polite live region (an editor panel has exactly one): the turn status goes
   * there, and the thread renders no region of its own. It is cleared when the thread goes away.
   */
  onStatus?: ((text: string) => void) | undefined
  /** whose turns the questions are; "You" when left out */
  userName?: string | undefined
  /** a line under one stored turn: where a document's panel says the chat came to it */
  divider?: { afterId: string; text: string } | undefined
  /** what follows the last turn, scrolled with it; `key` changes when its height may */
  tail?: { key: string; node: ReactNode } | undefined
  /**
   * Mind's proposals may be decided here: the server says actions are on and the organization's
   * ceiling allows them. Anything else shows the rows with no button.
   */
  actionsOn?: boolean | undefined
}

/** the reader counts as "at the bottom" within this many pixels */
const NEAR_BOTTOM_PX = 80

const ERROR_KEYS: Partial<Record<AskUniV2ErrorCode, AskUniStringKey>> = {
  forbidden: 'askUniErrForbidden',
  quota: 'askUniErrQuota',
  rate_limited: 'askUniErrRateLimited',
  disabled: 'askUniErrDisabled',
  offline: 'askUniErrOffline',
  session: 'askUniErrSession',
  signed_out: 'askUniSignedOut',
  error: 'askUniErrDefault',
  provider_error: 'askUniV2ErrProviderError',
  provider_timeout: 'askUniV2ErrProviderTimeout',
  output_invalid: 'askUniV2ErrOutputInvalid',
  tool_not_allowed: 'askUniV2ErrToolNotAllowed',
  refused: 'askUniV2ErrRefused',
  cancelled: 'askUniV2ErrCancelled',
  stream_ended: 'askUniV2ErrStreamEnded',
}
/** asking again would fail the same way: no retry button */
const NO_RETRY: ReadonlySet<string> = new Set([
  'signed_out',
  'session',
  'disabled',
  'forbidden',
  'quota',
])

/** the round "!" the web puts beside a turn that failed */
function ErrorMark(): ReactElement {
  return (
    <span className="askuni-v2-error-mark" aria-hidden="true">
      <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        focusable="false"
      >
        <circle cx="8" cy="8" r="6" />
        <path d="M8 5v3.5M8 11h.01" />
      </svg>
    </span>
  )
}

/** an answer with an applied change that the history has not supplied yet */
type OwedAnswer = Pick<AskUniMessage, 'content' | 'citations' | 'notice'> & { conversation: string }

/** `message` with its known rows: an applied or undone one it lacks, a newer version of one it has */
function withKnownRows(message: AskUniMessage, rows: AskUniProposal[]): AskUniMessage {
  const byId = new Map((message.proposals ?? []).map((p) => [p.id, p]))
  let changed = false
  for (const row of rows) {
    if (row.messageId !== message.id) continue
    const had = byId.get(row.id)
    // a waiting row the answer lacks was dropped: only what was applied comes back, undone or not
    if (had ? newer(row, had) === had : row.status !== 'applied' && row.status !== 'undone')
      continue
    byId.set(row.id, row)
    changed = true
  }
  return changed ? { ...message, proposals: [...byId.values()] } : message
}

/**
 * The scrollable message area of Ask UNI: the stored turns of the conversation, then the live
 * question and answer until a reload holds them. The header and the composer belong to the panel.
 */
export function AskUniThread({
  workspaceId = '',
  conversationId,
  loadMessages,
  stream,
  onRegenerate,
  canRegenerate: askable,
  waiting = false,
  rollBack,
  quoteOf,
  under,
  onFeedback,
  onStatus,
  userName,
  actionsOn = false,
  divider,
  tail,
}: AskUniThreadProps): ReactElement {
  const patches = useProposalPatches()
  const proposalState = { patches, readOnly: !actionsOn }
  const adapter = useAskUniAdapter()
  const { t } = adapter
  const { state } = stream
  const [stored, setStored] = useState<AskUniMessage[]>([])
  const [loaded, setLoaded] = useState(false)
  // the first load of a stored conversation failed (a later reload that fails keeps what is shown)
  const [loadFailed, setLoadFailed] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const loadRef = useRef(loadMessages ?? ((id: string) => adapter.loadMessages(id)))
  loadRef.current = loadMessages ?? ((id: string) => adapter.loadMessages(id))
  const loadedFor = useRef<string | null>(null)

  // load on a new conversation or workspace, and again whenever the stream says the store changed
  useEffect(() => {
    const scope = `${workspaceId}/${conversationId ?? ''}`
    if (loadedFor.current !== scope) {
      loadedFor.current = scope
      setStored([])
      setLoaded(false)
    }
    setLoadFailed(false)
    if (conversationId === null) return
    let alive = true
    loadRef
      .current(conversationId)
      .then(
        (res) => (Array.isArray(res) ? res : res.ok ? res.messages : null),
        () => null,
      )
      .then((messages) => {
        if (!alive) return
        if (messages === null) {
          setLoadFailed(true)
          return
        }
        setStored(messages)
        setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [workspaceId, conversationId, state.reloadTick, retryTick])

  const streaming = state.status === 'streaming'
  // how many stored turns there were when the live turn started (null until the history has loaded)
  const [base, setBase] = useState<number | null>(null)
  // the history had not been read when the turn started: its count cannot tell this turn apart
  const [blind, setBlind] = useState(false)
  useEffect(() => {
    if (streaming) {
      const count = conversationId === null ? 0 : loaded ? stored.length : null
      setBase(count)
      setBlind(count === null)
    }
    // only a new question starts a turn; later loads must not move the base
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streaming, state.question])
  useEffect(() => {
    if (base !== null || !loaded || state.status === 'idle') return
    setBase(stored.length)
    // read before the server took the turn up: it is the history without it
    if (!state.started) setBlind(false)
  }, [base, loaded, stored.length, state.status, state.started])

  // the content match is only for a thread that mounted with the turn already stopped; a turn stopped while mounted
  // is told apart by the count above (the same question asked again would match the previous stopped turn)
  const mountedStopped = useRef(state.status === 'stopped')
  useEffect(() => {
    if (streaming) mountedStopped.current = false
  }, [streaming, state.question])

  // the answer's own id: from `done`, or from the rows the turn announced before it was cut off
  const answerId = state.message?.id ?? state.proposals[0]?.messageId
  const inStore = !!answerId && stored.some((m) => m.id === answerId)
  // without an id, a turn the server stored all the same is told by its question and answer at the
  // end of a history that grew, or that was not read yet when the question was asked. Another
  // turn arriving late grows the history too, so the count alone does not say it is this one
  const storedEnd = stored.slice(-2)
  const endsWithTurn =
    !answerId &&
    storedEnd.length === 2 &&
    storedEnd[0]?.role === 'user' &&
    storedEnd[0].content === state.question &&
    storedEnd[1]?.role === 'assistant'
  const grew = base !== null && stored.length >= base + 2
  // a turn the server never took up is not in the history, whatever the history ends with
  const storedFailed = state.status === 'error' && state.started && endsWithTurn && (grew || blind)
  // the history holds the failed turn: it is answered there, whichever way that was told
  const recovered = state.status === 'error' && (inStore || storedFailed)
  // a stopped turn has no message of its own; a thread mounted after it (the dock was collapsed and
  // expanded), or one that had not read the history, also asks for the stopped notice
  const storedStopped =
    state.status === 'stopped' &&
    endsWithTurn &&
    (grew || ((mountedStopped.current || blind) && storedEnd[1]?.notice === 'stopped'))
  const sameConversation = state.conversationId === conversationId
  const live =
    state.status !== 'idle' && sameConversation && !inStore && !storedStopped && !storedFailed

  // a stored conversation that has not loaded yet: busy while it loads, an error with Retry if it failed
  const firstLoad = conversationId !== null && !loaded && !live
  const loading = firstLoad && !loadFailed

  const lastAssistant = [...stored]
    .reverse()
    .find((m) => m.role === 'assistant' && !m.id.startsWith('pending-'))
  const asked = [...stored].reverse().find((m) => m.role === 'user')
  const lastQuestion = asked?.content ?? ''
  const askAgain = (question: string, skillNames: string[] | undefined) =>
    skillNames ? onRegenerate(question, skillNames) : onRegenerate(question)
  // a finished live turn carries the regenerate itself; while one runs the stored one shows disabled
  const canRegenerate =
    lastQuestion !== '' &&
    (askable?.(lastQuestion) ?? true) &&
    !(live && state.status !== 'streaming')

  // follow the answer as it grows, but only while the reader is at the bottom
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const onScroll = () => {
    const el = scroller.current
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
  }
  useEffect(() => {
    if (streaming) pinned.current = true
  }, [streaming, state.question])
  useEffect(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [stored.length, state.draft, state.status, state.steps, state.proposals, live, tail?.key])

  const errorText = (): string => {
    const code = state.errorCode
    if (code === 'rate_limited' && state.retryAfterSeconds && state.retryAfterSeconds > 0) {
      return t('askUniErrRateLimitedIn', { seconds: String(Math.ceil(state.retryAfterSeconds)) })
    }
    return t((code && ERROR_KEYS[code]) || 'askUniErrDefault')
  }

  // the one polite live region: the turn status, never every delta of the answer
  let status = ''
  if (sameConversation) {
    if (state.status === 'streaming') {
      // the step in hand once there is one; never the deltas
      status = waiting
        ? ''
        : state.steps.length > 0
          ? runningLine(adapter.lang, state.steps, state.draft !== '', state.thinking)
          : t('askUniThinking')
    } else if (state.status === 'done' || recovered) status = t('askUniV2AnswerReady')
    else if (state.status === 'stopped') status = t('askUniV2NoticeStopped')
    else if (state.status === 'error') status = errorText()
  }

  // an editor panel owns the one live region: hand it the status, and clear it with the thread
  const statusRef = useRef(onStatus)
  statusRef.current = onStatus
  useEffect(() => {
    statusRef.current?.(status)
  }, [status])
  useEffect(() => () => statusRef.current?.(''), [])

  // rows a failed turn had already applied may be stored by now: show each in one place only
  const storedRows = new Set(stored.flatMap((m) => m.proposals?.map((p) => p.id) ?? []))
  const liveRows = state.proposals.filter((p) => !storedRows.has(p.id))
  // the finished answer's own steps have what the stream did not say (the last thinking)
  const steps = state.message?.steps?.length ? state.message.steps : state.steps
  // its id once known, so that the stored answer takes over this very element: an open edit, a
  // press in flight and the unticked steps stay
  const liveMessage: AskUniTurnMessage = {
    id: state.message?.id ?? liveRows[0]?.messageId ?? 'live',
    role: 'assistant',
    content: state.message?.content ?? state.draft,
    citations: state.message?.citations ?? state.citations,
    ...(steps.length > 0 ? { steps } : {}),
    ...(liveRows.length > 0 ? { proposals: liveRows } : {}),
    ...(state.message?.notice
      ? { notice: state.message.notice }
      : state.status === 'stopped'
        ? { notice: 'stopped' as const }
        : {}),
  }
  // a failed turn keeps the rows it already announced: what Auto applied must not disappear
  const showLiveAnswer =
    (streaming && !waiting) ||
    state.message !== null ||
    state.draft !== '' ||
    state.status === 'stopped' ||
    liveRows.length > 0
  const liveFinished = state.status === 'done' || state.status === 'stopped'

  // an applied change outlives its turn: the history may lag it, fail to load, or be read after the
  // next question. A waiting row is not kept: a later word of the turn may drop it
  const { put } = patches
  const [owed, setOwed] = useState<Readonly<Record<string, OwedAnswer>>>({})
  useEffect(() => {
    const applied = state.proposals.filter((p) => p.status === 'applied')
    const conversation = state.conversationId
    if (applied.length === 0 || conversation === null) return
    put(applied)
    const notice = state.message?.notice ?? (state.status === 'stopped' ? 'stopped' : undefined)
    const answer: OwedAnswer = {
      conversation,
      content: state.message?.content ?? state.draft,
      citations: state.message?.citations ?? state.citations,
      ...(notice ? { notice } : {}),
    }
    setOwed((o) => ({
      ...o,
      ...Object.fromEntries(applied.map((p) => [p.messageId, answer])),
    }))
    // the words are taken as they are when the rows or the end of the turn arrive, not per delta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.proposals, state.status, state.message, put])
  // once the history holds the answer it speaks for it, a later undo and all
  useEffect(() => {
    setOwed((o) => {
      const held = stored.filter((m) => o[m.id])
      if (held.length === 0) return o
      const next = { ...o }
      for (const m of held) delete next[m.id]
      return next
    })
  }, [stored, owed])
  const knownRows = Object.values(patches.rows)

  // one keyed list: the live answer and the stored one it becomes share a key
  const quoted = (m: AskUniMessage, next: AskUniMessage | undefined): AskUniTurnMessage => {
    const quote = m.role === 'user' && next ? quoteOf?.(next.id) : undefined
    return quote ? { ...m, quote } : m
  }
  /** an entry of its own beside the turn, so the turn stays the same element as it is stored */
  const below = (answerId: string): ReactElement[] => {
    const node = under?.(answerId)
    return node
      ? [
          <li key={`under-${answerId}`} className="askuni-v2-under">
            {node}
          </li>,
        ]
      : []
  }
  const turns: ReactElement[] = stored.flatMap((m, i) => [
    <AskUniTurn
      key={m.id}
      message={quoted(withKnownRows(m, knownRows), stored[i + 1])}
      userName={userName}
      conversationId={conversationId}
      proposalState={proposalState}
      onRegenerate={
        canRegenerate && m.id === lastAssistant?.id
          ? () => askAgain(lastQuestion, asked?.skillNames)
          : undefined
      }
      rollBack={m.role === 'assistant' ? rollBack?.(m.id) : undefined}
      regenerateDisabled={streaming}
      feedback={onFeedback}
    />,
    ...(m.role === 'assistant' ? below(m.id) : []),
  ])
  const cut = divider ? turns.findIndex((turn) => turn.key === divider.afterId) : -1
  if (divider && cut >= 0) {
    turns.splice(
      turns[cut + 1]?.key === `under-${divider.afterId}` ? cut + 2 : cut + 1,
      0,
      <li key="divider" className="askuni-v2-divider">
        {divider.text}
      </li>,
    )
  }
  // answers with such a change that neither the history nor the live turn shows
  for (const [id, { conversation, ...answer }] of Object.entries(owed)) {
    if (conversation !== conversationId || (live && id === liveMessage.id)) continue
    if (stored.some((m) => m.id === id)) continue
    turns.push(
      <AskUniTurn
        key={id}
        // its rows as last known, undone ones too
        message={{
          ...answer,
          id,
          role: 'assistant',
          proposals: knownRows.filter((r) => r.messageId === id),
          cardOnly: answer.content === '',
        }}
        conversationId={conversationId}
        proposalState={proposalState}
      />,
    )
  }
  if (live) {
    turns.push(
      <AskUniTurn
        key="live-question"
        userName={userName}
        message={{
          id: 'live-question',
          role: 'user',
          content: state.question,
          citations: [],
          ...(state.skillNames?.length ? { skillNames: state.skillNames } : {}),
          ...(state.fileNames?.length ? { fileNames: state.fileNames } : {}),
          ...(state.quote ? { quote: state.quote } : {}),
        }}
      />,
    )
    if (showLiveAnswer) {
      turns.push(
        <AskUniTurn
          key={liveMessage.id}
          message={liveMessage}
          streaming={streaming}
          waiting={waiting}
          conversationId={conversationId}
          thinking={state.thinking}
          proposalState={proposalState}
          rollBack={liveFinished ? rollBack?.(liveMessage.id) : undefined}
          onRegenerate={
            liveFinished && (askable?.(state.question) ?? true)
              ? () => askAgain(state.question, state.skillNames)
              : undefined
          }
          feedback={onFeedback}
        />,
        ...below(liveMessage.id),
      )
    }
  }

  return (
    <div ref={scroller} onScroll={onScroll} className="askuni-v2-thread">
      {onStatus ? null : (
        <p className="askuni-v2-sr" aria-live="polite" aria-atomic="true">
          {status}
        </p>
      )}
      <ul className="askuni-v2-turns" aria-busy={streaming || loading}>
        {turns}
        {tail?.node ? <li>{tail.node}</li> : null}
        {loading ? <li className="askuni-v2-loading">{t('askUniV2ThreadLoading')}</li> : null}
        {firstLoad && loadFailed ? (
          <li className="askuni-v2-error" role="alert">
            <ErrorMark />
            <p>{t('askUniV2ThreadLoadFailed')}</p>
            <button
              type="button"
              className="askuni-v2-retry"
              onClick={() => setRetryTick((n) => n + 1)}
            >
              {t('askUniV2Retry')}
            </button>
          </li>
        ) : null}
        {live && state.status === 'error' ? (
          <li className="askuni-v2-error">
            <ErrorMark />
            <p>{errorText()}</p>
            {state.errorCode && NO_RETRY.has(state.errorCode) ? null : (
              <button type="button" className="askuni-v2-retry" onClick={stream.retry}>
                {t('askUniV2AskAgain')}
              </button>
            )}
          </li>
        ) : null}
      </ul>
    </div>
  )
}
