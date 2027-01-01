/**
 * The Mind panel of a document (UniWork ADR 0114), one for every editor on the web and the app: the
 * conversation the document holds, one box that both asks and edits, and the state the panel is in.
 * It draws with the Ask Mind thread and box, so it looks as Mind does everywhere.
 */
import { useMemo, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { AiQueueStrip } from '../AiQueueStrip'
import { AI_QUEUE_LABELS } from '../strings-ai-queue'
import { askUniText } from '../strings-ask-uni'
import { mindText } from '../strings-mind-document'
import { AskUniAdapterProvider, type AskUniAdapter } from '../ask-uni/adapter'
import { AskUniModeButton } from '../ask-uni/AskUniModeButton'
import { ASKUNI_MAX_QUESTION, AskUniComposerBox } from '../ask-uni/AskUniComposerBox'
import { AskUniThread } from '../ask-uni/AskUniThread'
import '../ask-uni/ask-uni.css'
import { MindHeader } from './MindHeader'
import { MindButton, MindCard, MindState, MindWorkLine, workLineKey } from './MindNotices'
import { PlanCard } from './plan-card'
import { ReviewCard } from './review-card'
import type { MindSession } from './use-mind-session'
import './mind-document.css'

export interface MindPanelProps {
  session: MindSession
  /** the open file's name, as the editor already shows it */
  documentName: string
  /** a chat the person is in elsewhere: they opened this document themselves */
  elsewhere?: { id: string; title: string; onGoBack(): void } | undefined
  /** the host's own header controls (the side switch) */
  headerExtra?: ReactNode
}

function useThreadAdapter(session: MindSession): AskUniAdapter {
  const { host, lang, loadMessages } = session
  return useMemo(
    () => ({
      // turns go through the session: the thread only reads
      stream: async () => ({ ok: false, error: 'error' }),
      cancel: () => undefined,
      onEvent: () => undefined,
      loadMessages,
      feedbackSet: (req) => host!.feedback.set(req),
      feedbackClear: (req) => host!.feedback.clear(req),
      ...(host?.openCitation ? { openCitation: (c) => host.openCitation!(c) } : {}),
      t: (key, params) => askUniText(lang, key, params),
      lang,
    }),
    [host, lang, loadMessages],
  )
}

/** the words typed while Mind answers; `locked` = they can be read and removed, not sent */
function Queue({
  session,
  locked = false,
}: {
  session: MindSession
  locked?: boolean
}): ReactElement {
  const { queue, stream } = session
  return (
    <AiQueueStrip
      items={queue.queued}
      labels={AI_QUEUE_LABELS[session.lang]}
      held={queue.held}
      onUpdate={queue.update}
      onRemove={queue.remove}
      onClear={queue.clear}
      onEditing={queue.setEditing}
      maxLength={ASKUNI_MAX_QUESTION}
      {...(locked
        ? {}
        : {
            onTogglePause: queue.togglePaused,
            onMove: queue.move,
            onSendNow: (id: string) => {
              queue.sendNow(id)
              if (stream.state.status === 'streaming') stream.stop()
            },
          })}
    />
  )
}

function Composer({ session }: { session: MindSession }): ReactElement {
  const { lang, value, setValue, queue, stream } = session
  return (
    <AskUniComposerBox
      queue={{
        on: session.queueing,
        add: () => {
          queue.enqueue(value, { requestKey: crypto.randomUUID() })
          setValue('')
        },
      }}
      over={<Queue session={session} />}
      value={value}
      onValueChange={setValue}
      onSend={() => {
        session.ask(value.trim())
        setValue('')
      }}
      onStop={() => {
        queue.hold()
        stream.stop()
      }}
      streaming={stream.state.status === 'streaming' || session.joined}
      extraControl={
        <AskUniModeButton
          actions={session.actions}
          lang={lang}
          failed={session.modeFailed}
          onSave={session.saveMode}
        />
      }
      label={mindText(lang, 'composerLabel')}
      placeholder={mindText(lang, 'placeholder')}
      slot="mind-doc-composer"
    />
  )
}

/** the card waiting for a press, if any */
function Review({ session }: { session: MindSession }): ReactElement | null {
  const waiting = session.review
  if (!waiting) return null
  const { review, answer, id } = waiting
  return review.kind === 'plan' ? (
    <PlanCard key={id} review={review} lang={session.lang} onAnswer={answer} />
  ) : (
    <ReviewCard key={id} review={review} lang={session.lang} onAnswer={answer} />
  )
}

function Chat({
  session,
  documentName,
  elsewhere,
  onStatus,
}: {
  session: MindSession
  documentName: string
  elsewhere: MindPanelProps['elsewhere']
  onStatus(text: string): void
}): ReactElement {
  const { lang, stream, conversationId, queue, moved } = session
  const empty = conversationId === null && stream.state.status === 'idle'
  const waiting = queue.queued.length
  const workKey = workLineKey(session)
  const unsent =
    waiting === 0
      ? undefined
      : mindText(lang, waiting === 1 ? 'unsentOne' : 'unsentMany', { count: String(waiting) })
  return (
    <>
      {elsewhere && elsewhere.id !== conversationId ? (
        <MindCard text={mindText(lang, 'otherChat', { title: elsewhere.title })}>
          <MindButton onClick={elsewhere.onGoBack}>{mindText(lang, 'goBack')}</MindButton>
          <MindButton onClick={() => void session.pick(elsewhere)}>
            {mindText(lang, 'useHere')}
          </MindButton>
        </MindCard>
      ) : null}
      {session.hasOlder && stream.state.status !== 'streaming' ? (
        <button type="button" className="mind-doc-older" onClick={() => void session.loadOlder()}>
          {mindText(lang, 'older')}
        </button>
      ) : null}
      {empty ? (
        <MindState title={mindText(lang, 'emptyTitle')} body={mindText(lang, 'emptyBody')} />
      ) : (
        <AskUniThread
          conversationId={conversationId}
          stream={stream}
          onRegenerate={session.ask}
          onStatus={onStatus}
          divider={
            session.openedAfter
              ? {
                  afterId: session.openedAfter,
                  text: mindText(lang, 'opened', { name: documentName }),
                }
              : undefined
          }
          // the queue growing under the thread shortens it, as the work line and a card do
          tail={{
            key: `${workKey}:${waiting}:${session.review?.id ?? ''}`,
            node:
              workKey || session.review ? (
                <>
                  <MindWorkLine session={session} />
                  <Review session={session} />
                </>
              ) : null,
          }}
        />
      )}
      {session.noWebSearch ? <p className="mind-doc-note">{mindText(lang, 'noWeb')}</p> : null}
      {session.readOnly ? <p className="mind-doc-note">{mindText(lang, 'readOnly')}</p> : null}
      {session.leftBehind && waiting > 0 ? (
        <p className="mind-doc-note">{mindText(lang, 'leftBehind')}</p>
      ) : null}
      {moved ? (
        <div className="mind-doc-foot">
          <MindCard text={mindText(lang, 'moved')} detail={unsent}>
            <MindButton primary onClick={() => void session.bringBack()}>
              {mindText(lang, 'bringBack')}
            </MindButton>
          </MindCard>
          <Queue session={session} locked />
        </div>
      ) : (
        <Composer session={session} />
      )}
    </>
  )
}

function Body(props: MindPanelProps & { onStatus(text: string): void }): ReactElement {
  const { session } = props
  const { lang, phase } = session
  const words = (key: Parameters<typeof mindText>[1]) => mindText(lang, key)
  if (phase === 'ready') {
    return (
      <Chat
        session={session}
        documentName={props.documentName}
        elsewhere={props.elsewhere}
        onStatus={props.onStatus}
      />
    )
  }
  let state: ReactElement
  if (phase === 'loading') state = <MindState title={words('loading')} />
  else if (phase === 'gone') state = <MindState title={words('gone')} />
  else if (phase === 'off') state = <MindState title={words('offTitle')} body={words('offBody')} />
  else if (phase === 'update') {
    state = <MindState title={words('updateTitle')} body={words('updateBody')} />
  } else {
    state = (
      <MindState
        title={words('failed')}
        action={<MindButton onClick={session.reopen}>{words('retry')}</MindButton>}
      />
    )
  }
  return (
    <>
      {state}
      {session.queue.queued.length > 0 ? (
        <div className="mind-doc-foot">
          <Queue session={session} locked />
        </div>
      ) : null}
    </>
  )
}

export function MindPanel(props: MindPanelProps): ReactElement {
  const { session } = props
  const { lang } = session
  const adapter = useThreadAdapter(session)
  const [status, setStatus] = useState('')
  return (
    <AskUniAdapterProvider adapter={adapter}>
      <section className="askuni-doc mind-doc" aria-label={mindText(lang, 'region')}>
        <MindHeader session={session} documentName={props.documentName} extra={props.headerExtra} />
        <Body {...props} onStatus={setStatus} />
        {/* the turn's status, and what happens to the chat, each said once */}
        <p className="askuni-v2-sr" aria-live="polite" aria-atomic="true">
          {status}
        </p>
        <p className="askuni-v2-sr" aria-live="polite">
          {session.moved
            ? mindText(lang, 'moved')
            : session.review
              ? mindText(lang, 'waitingYou')
              : ''}
        </p>
      </section>
    </AskUniAdapterProvider>
  )
}
