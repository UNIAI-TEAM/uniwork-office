import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import './frame.css'
import {
  AI_QUEUE_LABELS,
  AiQueueStrip,
  ASKUNI_MAX_QUESTION,
  AskUniModeButton,
  AskUniTaintedNote,
  UniAiMark,
  useAskUniQueue,
  writeModeState,
} from '@genoffice/ui'
import { useI18n, type StringKey } from '../locale'
import type {
  AskUniFocusKind,
  AskUniMessagesResult,
  AskUniWorkspace,
} from '../../../shared/askuni-api'
import { AskUniComposer, type AskUniComposerInput } from './AskUniComposer'
import { AskUniHeader } from './AskUniHeader'
import { useAskUniConversations } from './AskUniHistory'
import { AskUniThread } from './AskUniThread'
import { frameBridge } from './frame-bridge'
import { greetingKey, greetingName } from './greeting'
import { useAskModelSelection } from './model-choice'
import { useAskUniStream, type AskUniAskInput } from './use-ask-uni-stream'

/** what a queued message keeps of how it was written */
interface Queued {
  input: AskUniComposerInput
  with: Pick<AskUniAskInput, 'model' | 'effort' | 'mode'>
}

const SUGGESTIONS: readonly StringKey[] = [
  'askUniV2SuggestionOverdue',
  'askUniV2SuggestionMeetings',
  'askUniV2SuggestionChat',
]

/** Mind's mark, the greeting and the question, above the box (the web's Mind home) */
function OpeningHero({ userName }: { userName: string }): ReactElement {
  const { t } = useI18n()
  const name = greetingName(userName)
  return (
    <div className="askuni2-hero">
      <UniAiMark variant="ribbon" size={44} />
      {name ? (
        <p className="askuni2-greeting">{t(greetingKey(new Date().getHours()), { name })}</p>
      ) : null}
      <h2 className="askuni2-lede">{t('askUniLede')}</h2>
    </div>
  )
}

function Suggestions({ onAsk }: { onAsk: (question: string) => void }): ReactElement {
  const { t } = useI18n()
  return (
    <div
      className="askuni2-suggestions"
      data-slot="askuni-suggestions"
      role="group"
      aria-label={t('askUniV2Suggestions')}
    >
      {SUGGESTIONS.map((key) => (
        <button
          key={key}
          type="button"
          className="askuni2-suggestion"
          onClick={() => onAsk(t(key))}
        >
          {t(key)}
        </button>
      ))}
    </div>
  )
}

/**
 * Mind for one workspace, drawn as the web draws it: the opening screen (greeting and ask box in the
 * middle) until a conversation shows, then the thread with its composer at the foot. The composer is
 * one and the same element on both, so a draft and the caret survive. The panel owns the conversation id: a new one, one opened from the history, or the id the
 * server names on the first answer. The caller resolves the signed-in context and the workspace.
 */
export function AskUniPanel({
  workspaceId,
  workspaces,
  onWorkspaceChange,
  visible = true,
  pendingFocus,
  onPendingFocusConsumed,
  notice,
  refusedSeq = 0,
  onNoticeDone,
  userName = '',
  below,
}: {
  workspaceId: string
  /** with more than one the header offers a switch */
  workspaces?: AskUniWorkspace[]
  onWorkspaceChange?: (id: string) => void
  visible?: boolean
  /** a focus an entry point wants on the next question: a UniWork page's "Hỏi Mind" */
  pendingFocus?: { kind: AskUniFocusKind; id: string; label?: string }
  onPendingFocusConsumed?: () => void
  /** why what an entry point asked for is not in the box */
  notice?: string
  /** moves with every entry point's question that was refused: the box lets its page go */
  refusedSeq?: number
  /** something else has been asked since */
  onNoticeDone?: () => void
  /** who the opening screen greets; '' = the greeting is left out */
  userName?: string
  /** what the host puts under the box on the opening screen (the recent files) */
  below?: ReactNode
}): ReactElement {
  const { t, lang } = useI18n()
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const conversations = useAskUniConversations(workspaceId, refreshKey)
  const selection = useAskModelSelection(workspaceId)

  // what each conversation's last question was sent with, so that "again" sends it the same way
  const sent = useRef(new Map<string, AskUniComposerInput>())
  const unnamed = useRef<AskUniComposerInput | null>(null)
  const [chips, setChips] = useState(false)

  const onConversation = useCallback((id: string) => {
    if (unnamed.current) sent.current.set(id, unnamed.current)
    unnamed.current = null
    setConversationId(id)
    setRefreshKey((k) => k + 1)
  }, [])
  const onSettled = useCallback(() => setRefreshKey((k) => k + 1), [])
  // the mode the button shows, sent with every question; without one the app sends `ask`
  const mode = writeModeState(selection.actions)?.mode
  const turns = useAskUniStream({ workspaceId, mode, onConversation, onSettled })
  // each conversation has its own queue; a message is sent into the one it waited in
  const unnamedScope = `${workspaceId}:`
  const { queue, stream, queueing } = useAskUniQueue<Queued>({
    stream: turns,
    scope: `${workspaceId}:${conversationId ?? ''}`,
    unnamedScope,
    submit: (question, meta) => send({ ...meta.input, question }, conversationId, meta.with),
  })

  // another workspace has other conversations: start clean
  const streamRef = useRef(stream)
  streamRef.current = stream
  const lastWorkspace = useRef(workspaceId)
  useEffect(() => {
    if (lastWorkspace.current === workspaceId) return
    lastWorkspace.current = workspaceId
    nextIsNew.current = false
    streamRef.current.reset()
    setConversationId(null)
  }, [workspaceId])

  // a question about a document is a new one, as on the web. An answer that is running stays on
  // screen: it is the next send from the box that starts without it
  const nextIsNew = useRef(false)
  const startNew = useCallback(() => {
    if (streamRef.current.state.status === 'streaming') {
      nextIsNew.current = true
      return
    }
    streamRef.current.reset()
    setConversationId(null)
  }, [])
  useEffect(() => {
    if (pendingFocus) startNew()
  }, [pendingFocus, startNew])
  // and so is the one after a page that was refused
  const lastRefusal = useRef(refusedSeq)
  useEffect(() => {
    if (lastRefusal.current === refusedSeq) return
    lastRefusal.current = refusedSeq
    startNew()
  }, [refusedSeq, startNew])

  const loadMessages = useCallback(async (id: string): Promise<AskUniMessagesResult> => {
    const call = frameBridge().askUniMessages
    return call ? call({ conversationId: id }) : { ok: false, error: 'error' }
  }, [])

  const locale = lang === 'vi' ? 'vi' : 'en'
  const chosen = (): Queued['with'] => ({
    ...(selection.model ? { model: selection.model } : {}),
    ...(selection.effort ? { effort: selection.effort } : {}),
  })
  function send(input: AskUniComposerInput, conversation: string | null, how: Queued['with']) {
    onNoticeDone?.()
    if (conversation) sent.current.set(conversation, input)
    else unnamed.current = input
    return turns.ask({ ...input, conversationId: conversation ?? undefined, ...how })
  }
  const ask = (input: AskUniComposerInput, conversation: string | null) =>
    send(input, conversation, chosen())
  // a conversation that read text the asker did not write holds Auto back
  const tainted = conversations.items.find((c) => c.id === conversationId)?.tainted === true
  /** unknown for an older conversation: its page and mentions are not stored with the messages */
  const asAsked = (question: string): AskUniComposerInput | undefined => {
    const input = conversationId ? sent.current.get(conversationId) : unnamed.current
    return input?.question === question ? input : undefined
  }

  const sendFromBox = (input: AskUniComposerInput) => {
    if (!nextIsNew.current) return ask(input, conversationId)
    nextIsNew.current = false
    unnamed.current = null
    stream.reset()
    setConversationId(null)
    return ask(input, null)
  }

  const open = (id: string | null) => {
    nextIsNew.current = false
    unnamed.current = null
    stream.reset()
    setConversationId(id)
  }

  const streaming = stream.state.status === 'streaming'
  const opening = conversationId === null && stream.state.status === 'idle'

  // Escape goes back to the opening screen, as on the web; a popover or a dialog takes it first, and a
  // running answer is left alone (leaving cancels it here)
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented || opening || streaming) return
    if (stream.settling) return
    if (e.currentTarget.querySelector('.askuni2-popover, .wb-confirm')) return
    open(null)
  }

  return (
    <section
      className={`askuni2-panel${opening ? ' is-opening' : ''}`}
      aria-label={t('askUniTitle')}
      hidden={!visible}
      onKeyDown={onKeyDown}
    >
      <AskUniHeader
        workspaceId={workspaceId}
        workspaces={workspaces}
        onWorkspaceChange={onWorkspaceChange}
        activeId={conversationId}
        conversations={conversations}
        onSelect={open}
        onNew={() => open(null)}
        onBack={opening ? undefined : () => open(null)}
      />
      <div className="askuni2-body">
        {opening ? (
          <OpeningHero userName={userName} />
        ) : (
          <AskUniThread
            workspaceId={workspaceId}
            conversationId={conversationId}
            userName={userName}
            loadMessages={loadMessages}
            stream={stream}
            // as the web: actions off, the ceiling off or not read yet leaves the rows as history
            actionsOn={selection.actions?.enabled === true && selection.actions.ceiling !== 'off'}
            canRegenerate={(question) => asAsked(question) !== undefined}
            onRegenerate={(question) => {
              const input = asAsked(question)
              if (input) void ask(input, conversationId)
            }}
          />
        )}
      </div>
      <div className="askuni2-ask">
        {notice ? (
          <p className="askuni2-notice" role="alert">
            {notice}
          </p>
        ) : null}
        {opening ? (
          <p className="askuni2-band">
            <UniAiMark size={16} />
            <span>{t('askUniBand')}</span>
          </p>
        ) : null}
        <AskUniTaintedNote tainted={tainted} actions={selection.actions} lang={lang} />
        <AskUniComposer
          // a scope chip, mentions and the draft belong to one workspace: another one starts clean
          key={workspaceId}
          workspaceId={workspaceId}
          conversationId={conversationId}
          placeholder={t(opening ? 'askUniOpeningPlaceholder' : 'askUniFollowupPlaceholder')}
          streaming={streaming}
          selection={selection}
          pendingFocus={pendingFocus}
          refusedSeq={refusedSeq}
          onPendingFocusConsumed={onPendingFocusConsumed}
          onChips={setChips}
          onSend={sendFromBox}
          extraControl={
            <AskUniModeButton
              actions={selection.actions}
              lang={lang}
              failed={selection.modeSaveFailed}
              onSave={selection.saveMode}
            />
          }
          onStop={() => {
            queue.hold()
            stream.stop()
          }}
          // a question waiting to start a new conversation does not join this one's queue
          queue={
            nextIsNew.current
              ? undefined
              : {
                  on: queueing,
                  add: (input) =>
                    queue.enqueue(input.question, {
                      input,
                      // a mode not read yet is Ask: one read later (Auto) is not this message's
                      with: { ...chosen(), mode: mode ?? 'ask' },
                    }),
                }
          }
          over={
            <AiQueueStrip
              items={queue.queued}
              labels={AI_QUEUE_LABELS[lang]}
              held={queue.held}
              onTogglePause={queue.togglePaused}
              onUpdate={queue.update}
              onMove={queue.move}
              onRemove={queue.remove}
              onClear={queue.clear}
              onEditing={queue.setEditing}
              onSendNow={(id) => {
                queue.sendNow(id)
                if (streaming) stream.stop()
              }}
              maxLength={ASKUNI_MAX_QUESTION}
            />
          }
        />
      </div>
      {opening ? (
        <div className="askuni2-under">
          <p className="askuni2-disclaimer">{t('askUniDisclaimer')}</p>
          {/* a suggestion is sent on its own: it would leave behind what is in the box */}
          {chips ? null : <Suggestions onAsk={(question) => ask({ question, locale }, null)} />}
          {below}
        </div>
      ) : null}
    </section>
  )
}
