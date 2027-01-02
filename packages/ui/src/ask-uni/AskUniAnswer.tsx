import { useId, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import type { AskUniCitation, AskUniMessage } from '@genoffice/ai-provider/askuni'
import { Markdown, type MarkdownInlineToken } from '../Markdown'
import { AiFileChips, AiSkillChips } from '../AiSkillsMenu'
import '../markdown.css'
import type { AskUniStringKey } from '../strings-ask-uni'
import { UniAiMark } from '../UniAiMark'
import { useAskUniAdapter, type AskUniFeedbackApi } from './adapter'
import { AskUniActions } from './AskUniActions'
import { CitationMarker, PendingMarker, SourceChips } from './AskUniCitation'
import { AskUniSteps } from './AskUniSteps'
import { dropEchoedNames, PLACE_MARKER, SOURCE_IDS } from './echo'
import { AskUniProposalCard, openTargetOf } from './proposals/AskUniProposalCard'
import type { ProposalPatches } from './proposals/use-proposal-patches'
import './ask-uni.css'

const CITE_TOKEN = new RegExp(PLACE_MARKER + '|\\[S\\d+\\]', 'gi')

/** a question or an answer; `notice` is optional so a live turn can carry what it knows so far */
export type AskUniTurnMessage = Pick<AskUniMessage, 'id' | 'role' | 'content' | 'citations'> &
  Partial<
    Pick<AskUniMessage, 'notice' | 'createdAt' | 'proposals' | 'steps' | 'skillNames' | 'fileNames'>
  > & {
    /** stands only for its proposal card: its words are not known, so none are said of them */
    cardOnly?: boolean
    /** what the selection chip said of a question, while the panel remembers */
    quote?: string
  }

const NOTICE_KEYS: Record<string, AskUniStringKey> = {
  no_sources: 'askUniNoticeNoSources',
  empty_answer: 'askUniV2NoticeEmptyAnswer',
  stopped: 'askUniV2NoticeStopped',
  interrupted: 'askUniV2NoticeInterrupted',
  agent_failed: 'askUniV2NoticeAgentFailed',
  refused: 'askUniV2ErrRefused',
}
/** the run was cut short but what it wrote is real: the text stays and the note follows it */
const PARTIAL: ReadonlySet<string> = new Set(['stopped', 'interrupted'])

/**
 * The model-written answer as markdown: raw HTML inert, links never clickable, and `[Sn]` markers
 * that match a citation as chips naming the source, with a quote card (one card open at a time); the
 * same name written beside its marker is left out. A marker that cites a place (`[S1@p12]`) draws
 * its sources the same way, and nothing when the answer has none. A plain marker that matches no
 * citation stays text. While the turn streams its citations are not here yet, so a marker shows as
 * an inert placeholder instead of raw `[Sn]`.
 */
function AnswerBody({
  content,
  citations,
  streaming,
  onOpen,
}: {
  content: string
  citations: AskUniCitation[]
  /** the turn is still live: an unmatched marker is a placeholder, not text */
  streaming: boolean
  /** undefined = the host cannot open sources: the card has no Open action */
  onOpen: ((c: AskUniCitation) => void) | undefined
}): ReactElement {
  const [openId, setOpenId] = useState<number | null>(null)
  const byN = useMemo(() => {
    const map = new Map<string, AskUniCitation>()
    for (const c of citations) map.set(c.sourceId.toUpperCase(), c)
    return map
  }, [citations])
  // markers render in text order, so their running number is stable for one content
  let seq = 0
  const token: MarkdownInlineToken = {
    pattern: CITE_TOKEN,
    render: (m, key) => {
      const ids = m[0].toUpperCase().match(SOURCE_IDS) ?? []
      const number = (sourceId: string) => sourceId.slice(1).split('@')[0] ?? ''
      const found = ids.flatMap((id) => byN.get(id) ?? [])
      if (!found.length) {
        if (streaming) return <PendingMarker key={key} n={number(ids[0] ?? '')} />
        return m[0].includes('@') ? null : m[0]
      }
      return found.map((c, i) => {
        const id = seq++
        return (
          <CitationMarker
            key={`${key}-${i}`}
            citation={c}
            n={number(c.sourceId)}
            open={openId === id}
            onOpenChange={(next) => setOpenId((cur) => (next ? id : cur === id ? null : cur))}
            onOpen={onOpen}
          />
        )
      })
    },
  }
  return (
    <div className="askuni-v2-body">
      <Markdown text={streaming ? content : dropEchoedNames(content, byN)} inlineToken={token} />
    </div>
  )
}

/** "09:05", with the day when it was not today; an unknown time is left out */
function timeOf(createdAt: string | undefined, lang: string): string {
  const at = createdAt ? new Date(createdAt) : null
  if (!at || Number.isNaN(at.getTime())) return ''
  const time = new Intl.DateTimeFormat(lang, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at)
  if (at.toDateString() === new Date().toDateString()) return time
  return `${new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'numeric' }).format(at)} ${time}`
}

/**
 * One question or answer, headed by who wrote it and when. The action bar shows only for a finished, stored answer
 * (`conversationId` known, not a live or pending echo); `onRegenerate` is passed for the last answer.
 */
export function AskUniTurn({
  message,
  streaming = false,
  waiting = false,
  conversationId,
  thinking = '',
  proposalState,
  onRegenerate,
  regenerateDisabled,
  rollBack,
  feedback,
  onOpenCitation,
  userName,
}: {
  message: AskUniTurnMessage
  streaming?: boolean
  /** the running turn waits for the person: nothing says it is thinking or writing */
  waiting?: boolean
  conversationId?: string | null
  /** the live turn's current thinking summary */
  thinking?: string
  /** what the thread keeps for the proposal card; left out, the answer draws none */
  proposalState?: { patches: ProposalPatches; readOnly: boolean } | undefined
  onRegenerate?: (() => void) | undefined
  regenerateDisabled?: boolean | undefined
  /** takes back what this answer's turn changed, where that is still possible */
  rollBack?: { label: string; press(): void } | undefined
  feedback?: AskUniFeedbackApi | null | undefined
  /** open a cited source; false = it did not open. Defaults to the adapter's opener, if it has one */
  onOpenCitation?: (c: AskUniCitation) => Promise<boolean>
  /** who asked, over their question; a host that does not know says "You" */
  userName?: string | undefined
}): ReactElement {
  const adapter = useAskUniAdapter()
  const { t } = adapter
  const [openFailed, setOpenFailed] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const sourcesId = useId()
  const time = timeOf(message.createdAt, adapter.lang)
  const headed = (who: string): string => (time ? `${who} · ${time}` : who)
  const opener =
    onOpenCitation ??
    (adapter.openCitation
      ? (c: AskUniCitation) => adapter.openCitation!({ kind: c.kind, href: c.href })
      : undefined)

  if (message.role === 'user') {
    return (
      <li className="askuni-v2-turn is-user">
        <p className="askuni-v2-meta">{headed(userName || t('askUniYou'))}</p>
        <p className="askuni-v2-question">{message.content}</p>
        {message.quote ? <p className="askuni-v2-quote">{message.quote}</p> : null}
        <AiFileChips lang={adapter.lang} names={message.fileNames ?? []} />
        <AiSkillChips lang={adapter.lang} names={message.skillNames ?? []} />
      </li>
    )
  }

  const open = opener
    ? (c: AskUniCitation) => {
        setOpenFailed(false)
        opener(c).then(
          (ok) => setOpenFailed(!ok),
          () => setOpenFailed(true),
        )
      }
    : undefined
  const hasText = message.content.trim() !== ''
  const notice = message.notice
  // a partial answer (stopped or interrupted) keeps its text and gets the note; any other notice
  // stands in for an empty answer, and a finished answer with neither text nor notice says UNI could not answer
  let noticeKey: AskUniStringKey | null = null
  if (notice && (!hasText || PARTIAL.has(notice))) {
    noticeKey = NOTICE_KEYS[notice] ?? 'askUniNoticeUnavailable'
  } else if (!notice && !hasText && !streaming && !message.cardOnly) {
    noticeKey = 'askUniNoticeUnavailable'
  }
  const stored =
    !streaming && !!conversationId && !message.id.startsWith('pending-') && message.id !== 'live'
  const steps = message.steps ?? []
  const running = streaming && !waiting
  // the rows show once the turn has ended; each names the stored answer it belongs to
  const proposals = !streaming && conversationId ? (message.proposals ?? []) : []
  return (
    <li className="askuni-v2-turn is-assistant">
      <p className="askuni-v2-meta">
        <UniAiMark size={14} />
        <span>{headed(t('askUniUni'))}</span>
      </p>
      <div className="askuni-v2-answer">
        {steps.length > 0 || (running && thinking) ? (
          <AskUniSteps steps={steps} running={running} writing={hasText} thinking={thinking} />
        ) : null}
        {hasText ? (
          <AnswerBody
            content={message.content}
            citations={message.citations}
            streaming={streaming}
            onOpen={open}
          />
        ) : null}
        {noticeKey ? <p className="askuni-v2-notice">{t(noticeKey)}</p> : null}
        {running && !hasText && steps.length === 0 && !thinking ? (
          <p className="askuni-v2-working">
            <span className="askuni-v2-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            {t('askUniThinking')}
          </p>
        ) : null}
        {message.citations.length > 0 ? (
          <>
            <button
              type="button"
              className="askuni-v2-steps-toggle askuni-v2-sources-toggle"
              aria-expanded={sourcesOpen}
              aria-controls={sourcesOpen ? sourcesId : undefined}
              onClick={() => setSourcesOpen((o) => !o)}
            >
              <span className="askuni-v2-steps-chevron" aria-hidden="true">
                <svg
                  viewBox="0 0 16 16"
                  width="12"
                  height="12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  focusable="false"
                >
                  <path d="m6 3.5 4.5 4.5L6 12.5" />
                </svg>
              </span>
              {t('askUniSourcesCount', { count: String(message.citations.length) })}
            </button>
            {sourcesOpen ? (
              <div id={sourcesId}>
                <SourceChips citations={message.citations} onOpen={open} />
              </div>
            ) : null}
          </>
        ) : null}
        {openFailed ? <p className="askuni-v2-note">{t('askUniOpenFailed')}</p> : null}
        {proposals.length > 0 && proposalState && conversationId ? (
          <AskUniProposalCard
            conversationId={conversationId}
            messageId={proposals[0]!.messageId || message.id}
            proposals={proposals}
            patches={proposalState.patches}
            api={adapter.proposals}
            readOnly={proposalState.readOnly}
            lang={adapter.lang}
            onOpen={(row) => {
              const target = openTargetOf(row)
              if (!target || !adapter.openCitation) return
              setOpenFailed(false)
              adapter.openCitation(target).then(
                (ok) => setOpenFailed(!ok),
                () => setOpenFailed(true),
              )
            }}
          />
        ) : null}
        {stored && conversationId && !message.cardOnly ? (
          <AskUniActions
            conversationId={conversationId}
            messageId={message.id}
            content={message.content}
            citations={message.citations}
            onRegenerate={onRegenerate}
            regenerateDisabled={regenerateDisabled}
            rollBack={rollBack}
            feedback={feedback}
          />
        ) : null}
      </div>
    </li>
  )
}
