/**
 * The Mind panel of a document (UniWork ADR 0114), one for every editor on the web and the app: the
 * conversation the document holds, one box that both asks and edits, and the state the panel is in.
 * It draws with the Ask Mind thread and box, so it looks as Mind does everywhere.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, ReactElement, ReactNode } from 'react'
import type { MindMapTreeNode } from '@genoffice/agent-core'
import { isRtlLang } from '@genoffice/i18n'
import { AiModelPicker, type AiModelPickerBridge } from '../AiModelPicker'
import { AiQueueStrip } from '../AiQueueStrip'
import { UniworkDisclosure, UniworkDisclosureShort } from '../ai-uniwork-composer'
import { MindPlusGlyph } from '../mind-box/MindBox'
import { SkillAttachmentDraft, SkillAttachmentMenu } from '../skill-attachments'
import { AI_QUEUE_LABELS } from '../strings-ai-queue'
import { aiUniworkText } from '../strings-ai-uniwork'
import { askUniText } from '../strings-ask-uni'
import { mindText } from '../strings-mind-document'
import { AskUniAdapterProvider, type AskUniAdapter } from '../ask-uni/adapter'
import { AskUniModeButton } from '../ask-uni/AskUniModeButton'
import { ASKUNI_MAX_QUESTION, AskUniComposerBox } from '../ask-uni/AskUniComposerBox'
import { AskUniThread } from '../ask-uni/AskUniThread'
import '../ask-uni/ask-uni.css'
import { useFitRow } from './fit-row'
import { MindHeader } from './MindHeader'
import {
  MindButton,
  MindCard,
  MindState,
  MindWorkLine,
  UNDO_KEYS,
  workLineKey,
} from './MindNotices'
import { PlanCard } from './plan-card'
import { ReviewCard } from './review-card'
import type { MindPhase, MindSession } from './use-mind-session'
import './mind-document.css'

export interface MindPanelProps {
  session: MindSession
  /** the open file's name, as the editor already shows it */
  documentName: string
  /** a chat the person is in elsewhere: they opened this document themselves */
  elsewhere?: { id: string; title: string; onGoBack(): void } | undefined
  /** the host's own header controls (the side switch) */
  headerExtra?: ReactNode
  /**
   * The editor's settings bridge: with it the model picker stands beside the mode button. This and
   * `onAddFile` are asked of every editor, null where it has none, so that none leaves one out
   */
  modelBridge: AiModelPickerBridge | null
  /** the editor's chips of what goes with the question: the selection, attached files */
  chips?: ReactNode
  /**
   * The editor's own control beside the "+", such as Track changes. It holds a mark
   * (`MindTrackGlyph`) beside its `.ai-track-label`, and its name as `title`: in a narrow panel
   * only the mark shows.
   */
  control?: ReactNode
  /** opens the editor's file picker: "+" offers files only where the editor takes them */
  onAddFile: (() => void) | null
  onPasteFiles?: ((files: File[]) => void) | undefined
  /** files dropped anywhere on the panel */
  onDropFiles?: ((files: File[]) => void) | undefined
  /** the editor's own lines and cards under the running answer: progress, a draft to keep */
  below?: ReactNode
  /** a question of the editor's own, such as a clarify card, which stands where the box was */
  asking?: ReactNode
  /** what an empty chat offers to start with; `session.compose` puts one in the box */
  starters?: ReactNode
  /**
   * The editor's tools change the file with no preview: in "auto" one sentence says so, and which
   * key takes it back, until something is asked in the chat on screen
   */
  editsDirectly?: boolean
  /**
   * The card of a mind map a tool of the editor handed over, with the editor's own actions; it
   * stands under the answer of its turn
   */
  mindMapCard?: ((tree: MindMapTreeNode) => ReactNode) | undefined
}

/** what the host puts in the box and around it */
type BoxSlots = Pick<
  MindPanelProps,
  | 'modelBridge'
  | 'chips'
  | 'control'
  | 'onAddFile'
  | 'onPasteFiles'
  | 'below'
  | 'asking'
  | 'starters'
  | 'editsDirectly'
  | 'mindMapCard'
>

/** the "+" of the editors: files, and the installed skills where there are any */
function Plus({
  session,
  onAddFile,
}: {
  session: MindSession
  onAddFile: (() => void) | null
}): ReactElement | null {
  const { lang, skills } = session
  if (skills.enabled) {
    return <SkillAttachmentMenu state={skills} lang={lang} onAddFile={onAddFile ?? undefined} />
  }
  if (!onAddFile) return null
  return (
    <button
      type="button"
      className="mind-icon-btn"
      onClick={onAddFile}
      title={mindText(lang, 'attach')}
      aria-label={mindText(lang, 'attach')}
    >
      <MindPlusGlyph />
    </button>
  )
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
      feedbackSet: (req) => host!.feedback!.set(req),
      feedbackClear: (req) => host!.feedback!.clear(req),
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

function Composer({
  session,
  slots,
  onHeld,
}: {
  session: MindSession
  slots: BoxSlots
  /** Send was pressed while the notice holds it */
  onHeld(): void
}): ReactElement {
  const { lang, value, setValue, stream, queue, skills, missingSkills, refusal } = session
  return (
    <AskUniComposerBox
      queue={{
        on: session.queueing,
        add: () => {
          // the words stay in the box until they have somewhere to go
          if (session.locked) return
          session.enqueue(value)
          setValue('')
        },
      }}
      over={<Queue session={session} locked={session.locked} />}
      above={
        <>
          {slots.chips}
          <SkillAttachmentDraft state={skills} lang={lang} />
          {refusal ? (
            <p className="mind-doc-note" role="alert">
              {mindText(lang, refusal)}
            </p>
          ) : null}
          {missingSkills.length > 0 ? (
            <p className="mind-doc-note" role="status">
              {mindText(lang, 'skillMissing', { names: missingSkills.join(', ') })}
            </p>
          ) : null}
        </>
      }
      rowStart={
        <>
          <Plus session={session} onAddFile={slots.onAddFile} />
          {slots.control}
        </>
      }
      onPasteFiles={slots.onPasteFiles}
      rowEnd={
        slots.modelBridge ? (
          // the Mind box has no Send to hold: the server says when it cannot answer
          <AiModelPicker
            bridge={slots.modelBridge}
            lang={lang}
            gatesSend={false}
            initial={session.modelChoice.current}
            onChoice={(choice) => (session.modelChoice.current = choice)}
          />
        ) : null
      }
      value={value}
      onValueChange={setValue}
      onSend={() => {
        if (session.notice.blocked) onHeld()
        else if (session.ask(value.trim())) setValue('')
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
          words={{
            title: mindText(lang, 'modeTitle'),
            ask: mindText(lang, 'modeAsk'),
            plan: mindText(lang, 'modePlan'),
            auto: mindText(lang, 'modeAuto'),
          }}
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
  slots,
  onStatus,
}: {
  session: MindSession
  documentName: string
  elsewhere: MindPanelProps['elsewhere']
  slots: BoxSlots
  onStatus(text: string): void
}): ReactElement {
  const { lang, stream, conversationId, queue, moved } = session
  const empty = conversationId === null && stream.state.status === 'idle'
  const waiting = queue.queued.length
  const { notice } = session
  const card = useRef<HTMLElement | null>(null)
  /** a card waits for the person: nothing runs */
  const asked = session.review !== null || !!slots.asking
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
        <>
          <MindState
            title={mindText(lang, 'emptyTitle')}
            body={mindText(lang, 'emptyBody')}
            action={slots.starters}
          />
          {/* the editor's own cards and lines: a new chat has no thread to hold them */}
          {slots.below ? <div className="mind-doc-below">{slots.below}</div> : null}
        </>
      ) : (
        <AskUniThread
          conversationId={conversationId}
          stream={stream}
          // a stored question asked again takes nothing of what stands in the box
          onRegenerate={(question, skillNames = []) => session.ask(question, skillNames)}
          canRegenerate={() => !session.locked}
          waiting={asked}
          {...(session.host?.feedback ? {} : { onFeedback: null })}
          quoteOf={session.quoteOf}
          under={(answerId) => {
            const maps = slots.mindMapCard ? session.mapsOf(answerId) : []
            return maps.length > 0
              ? maps.map((tree, i) => <Fragment key={i}>{slots.mindMapCard!(tree)}</Fragment>)
              : null
          }}
          rollBack={(messageId) => {
            const press = session.rollBack(messageId)
            return press && { label: mindText(lang, 'rollBack'), press }
          }}
          onStatus={onStatus}
          divider={
            session.openedAfter
              ? {
                  afterId: session.openedAfter,
                  text: mindText(lang, 'opened', { name: documentName }),
                }
              : undefined
          }
          // the queue or a card growing under the thread shortens it, as the work line does
          tail={{
            key: `${workKey}:${waiting}:${session.review?.id ?? ''}:${asked}:${session.otherTurn ?? ''}:${slots.below ? 1 : 0}:${session.mapCount}`,
            node:
              workKey || session.review || slots.below ? (
                <>
                  <MindWorkLine session={session} quiet={asked} />
                  <Review session={session} />
                  {slots.below}
                </>
              ) : null,
          }}
        />
      )}
      {session.otherTurn ? (
        <MindCard text={mindText(lang, 'otherTurn')}>
          <MindButton onClick={session.stopOther}>{mindText(lang, 'stopOther')}</MindButton>
        </MindCard>
      ) : null}
      {/* a turn's own line says how it is taken back: the two never stand together */}
      {slots.editsDirectly && stream.state.status === 'idle' && session.actions?.mode === 'auto' ? (
        <p className="mind-doc-note">{mindText(lang, 'directEdit', { keys: UNDO_KEYS })}</p>
      ) : null}
      {session.noWebSearch ? <p className="mind-doc-note">{mindText(lang, 'noWeb')}</p> : null}
      {session.readOnly ? <p className="mind-doc-note">{mindText(lang, 'readOnly')}</p> : null}
      {session.leftBehind && waiting > 0 ? (
        <p className="mind-doc-note">{mindText(lang, 'leftBehind')}</p>
      ) : null}
      {notice.needsAck ? (
        <div className="mind-doc-notice">
          <UniworkDisclosure {...notice.disclosure} needsAck lang={lang} regionRef={card} />
        </div>
      ) : null}
      {moved ? (
        <div className="mind-doc-foot" tabIndex={-1} data-mind-focus>
          <MindCard text={mindText(lang, 'moved')} detail={unsent}>
            <MindButton primary onClick={() => void session.bringBack()}>
              {mindText(lang, 'bringBack')}
            </MindButton>
          </MindCard>
          <Queue session={session} locked />
        </div>
      ) : slots.asking ? (
        <div className="mind-doc-foot">{slots.asking}</div>
      ) : (
        <Composer
          session={session}
          slots={slots}
          onHeld={() => {
            // still asking whom it would be for: there is nothing to confirm yet
            if (!notice.needsAck) return
            onStatus(aiUniworkText(lang, 'aiUniworkSendNeedsAck'))
            card.current?.focus()
          }}
        />
      )}
      {notice.needsAck ? null : <UniworkDisclosureShort {...notice.disclosure} lang={lang} />}
    </>
  )
}

/** what a panel that cannot chat says */
const STATE_TITLE = {
  loading: 'loading',
  gone: 'gone',
  off: 'offTitle',
  update: 'updateTitle',
  failed: 'failed',
} as const satisfies Record<Exclude<MindPhase, 'ready' | 'signedout'>, string>

/** the app's own sign-in; only its panel can be signed out */
const signIn = (): void =>
  void (
    window as unknown as { uniworkCloudStatus?: { signIn?(): unknown } }
  ).uniworkCloudStatus?.signIn?.()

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
        slots={props}
        onStatus={props.onStatus}
      />
    )
  }
  const why =
    phase === 'off' ? words('offBody') : phase === 'update' ? words('updateBody') : undefined
  return (
    <>
      {phase === 'signedout' ? (
        <MindState
          title={aiUniworkText(lang, 'aiUniworkFooterSignIn')}
          action={<MindButton onClick={signIn}>{aiUniworkText(lang, 'acctSignIn')}</MindButton>}
        />
      ) : (
        <MindState
          title={words(STATE_TITLE[phase])}
          body={why}
          action={
            phase === 'failed' ? (
              <MindButton onClick={session.reopen}>{words('retry')}</MindButton>
            ) : undefined
          }
        />
      )}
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
  const { phase, moved } = session
  /** what stands where the box was; 'ready' while there is one */
  const view = phase !== 'ready' ? phase : moved ? 'moved' : 'ready'
  const section = useRef<HTMLElement>(null)
  useFitRow(section)
  const was = useRef(view)
  useLayoutEffect(() => {
    const from = was.current
    was.current = view
    if (from !== 'ready' || view === 'ready' || view === 'loading') return
    // the box that held the keyboard is gone; focus elsewhere in the editor is left alone
    const at = document.activeElement
    if (at && at !== document.body && !section.current?.contains(at)) return
    section.current?.querySelector<HTMLElement>('[data-mind-focus]')?.focus()
  }, [view])
  const happened =
    view === 'moved'
      ? mindText(lang, 'moved')
      : view === 'signedout'
        ? aiUniworkText(lang, 'aiUniworkFooterSignIn')
        : view !== 'ready' && view !== 'loading'
          ? mindText(lang, STATE_TITLE[view])
          : session.review
            ? mindText(lang, 'waitingYou')
            : ''
  const { focusTick } = session
  const focused = useRef(0)
  // the box may not be there yet: the call waits for it
  useEffect(() => {
    if (focusTick === focused.current) return
    // the box's own field: a card of the editor's may have fields of its own
    const box = section.current?.querySelector<HTMLTextAreaElement>('textarea.mind-box-field')
    if (!box) return
    focused.current = focusTick
    box.focus()
  }, [focusTick, view, props.asking])
  const [dropping, setDropping] = useState(false)
  const { onDropFiles } = props
  /** a drag of files, which this panel takes */
  const takes = (e: DragEvent): boolean =>
    !!onDropFiles && view === 'ready' && e.dataTransfer.types.includes('Files')
  return (
    <AskUniAdapterProvider adapter={adapter}>
      <section
        ref={section}
        className={dropping ? 'askuni-doc mind-doc is-dropping' : 'askuni-doc mind-doc'}
        aria-label={mindText(lang, 'region')}
        dir={isRtlLang(lang) ? 'rtl' : 'ltr'}
        data-popover-bounds
        onDragOver={(e) => {
          if (!takes(e)) return
          e.preventDefault()
          setDropping(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
        }}
        onDrop={(e) => {
          if (!takes(e)) return
          e.preventDefault()
          setDropping(false)
          onDropFiles!([...e.dataTransfer.files])
        }}
      >
        <MindHeader session={session} documentName={props.documentName} extra={props.headerExtra} />
        <Body {...props} onStatus={setStatus} />
        {/* the turn's status, and what happens to the chat, each said once */}
        <p className="askuni-v2-sr" aria-live="polite" aria-atomic="true">
          {status}
        </p>
        <p className="askuni-v2-sr" aria-live="polite">
          {happened}
        </p>
      </section>
    </AskUniAdapterProvider>
  )
}
