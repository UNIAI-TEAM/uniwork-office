import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import './frame.css'
import { UniAiMark } from '@genoffice/ui'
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
import { useAskUniStream } from './use-ask-uni-stream'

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

  const onConversation = useCallback((id: string) => {
    setConversationId(id)
    setRefreshKey((k) => k + 1)
  }, [])
  const onSettled = useCallback(() => setRefreshKey((k) => k + 1), [])
  const stream = useAskUniStream({ workspaceId, onConversation, onSettled })

  // another workspace has other conversations: start clean
  const streamRef = useRef(stream)
  streamRef.current = stream
  const lastWorkspace = useRef(workspaceId)
  useEffect(() => {
    if (lastWorkspace.current === workspaceId) return
    lastWorkspace.current = workspaceId
    streamRef.current.reset()
    setConversationId(null)
  }, [workspaceId])

  // a question about a document is a new one, as on the web; a running answer is left to finish
  useEffect(() => {
    if (!pendingFocus || streamRef.current.state.status === 'streaming') return
    streamRef.current.reset()
    setConversationId(null)
  }, [pendingFocus])

  const loadMessages = useCallback(async (id: string): Promise<AskUniMessagesResult> => {
    const call = frameBridge().askUniMessages
    return call ? call({ conversationId: id }) : { ok: false, error: 'error' }
  }, [])

  const locale = lang === 'vi' ? 'vi' : 'en'
  const ask = (input: AskUniComposerInput, conversation: string | null) =>
    stream.ask({
      ...input,
      conversationId: conversation ?? undefined,
      ...(selection.model ? { model: selection.model } : {}),
      ...(selection.effort ? { effort: selection.effort } : {}),
    })

  const open = (id: string | null) => {
    stream.reset()
    setConversationId(id)
  }

  const streaming = stream.state.status === 'streaming'
  const opening = conversationId === null && stream.state.status === 'idle'

  // Escape goes back to the opening screen, as on the web; a popover or a dialog takes it first, and a
  // running answer is left alone (leaving cancels it here)
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented || opening || streaming) return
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
            onRegenerate={(question) => ask({ question, locale }, conversationId)}
          />
        )}
      </div>
      <div className="askuni2-ask">
        {opening ? (
          <p className="askuni2-band">
            <UniAiMark size={16} />
            <span>{t('askUniBand')}</span>
          </p>
        ) : null}
        <AskUniComposer
          // a scope chip, mentions and the draft belong to one workspace: another one starts clean
          key={workspaceId}
          workspaceId={workspaceId}
          conversationId={conversationId}
          placeholder={t(opening ? 'askUniOpeningPlaceholder' : 'askUniFollowupPlaceholder')}
          streaming={streaming}
          selection={selection}
          pendingFocus={pendingFocus}
          onPendingFocusConsumed={onPendingFocusConsumed}
          onSend={(input) => ask(input, conversationId)}
          onStop={stream.stop}
        />
      </div>
      {opening ? (
        <div className="askuni2-under">
          <p className="askuni2-disclaimer">{t('askUniDisclaimer')}</p>
          <Suggestions onAsk={(question) => ask({ question, locale }, null)} />
          {below}
        </div>
      ) : null}
    </section>
  )
}
