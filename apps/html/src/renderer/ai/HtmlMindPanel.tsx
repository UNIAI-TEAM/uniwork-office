/**
 * HTML's AI dock as the document's Mind (UNI-3062): the shared panel and its session, in the place
 * and with the width of the earlier panel, around the same tools. The component stays mounted
 * while the dock is collapsed, so a turn goes on and what was typed is kept.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { EditorState } from '@codemirror/state'
import { composeSkills, type AgentMessage } from '@genoffice/agent-core'
import type { AiSettings } from '@genoffice/ai-provider'
import type { UniworkCloudStatusSnapshot } from '@genoffice/electron-utils/uniwork-cloud-status'
import {
  AiPanelSideButton,
  AttachmentCardIcon,
  belowDraft,
  ClarifyCard,
  formatAttachmentSize,
  MindPanel,
  useHandedQuestion,
  mindRunStop,
  reportMindRun,
  useMindSession,
  useOverlayDock,
  useUniworkNotice,
  type HandedQuestions,
  type MindDocumentHost,
} from '@genoffice/ui'

import { ATTACHMENT_IMAGE_EXTS } from '../../shared/ipc'
import type { AttachmentAddResult, AttachmentMeta } from '../../shared/ipc'
import { cap, platform } from '../capabilities'
import { BriefCard } from '../components/BriefCard'
import { IconCollapse } from '../components/IconCollapse'
import { isDocEmpty } from '../document/blank'
import type { Brief } from '../document/brief'
import { useI18n } from '../i18n/locale'
import type { MindMark } from '../preview/mind-mark'
import { MODEL_BRIDGE, type AiPreset, type HtmlAiDeps } from './AiPanel'
import { pastedBase64Image } from './base64-paste'
import {
  buildQueueInstruction,
  buildSelectionInstruction,
  excerptOf,
  liveItems,
  resolveQueue,
  type EditQueueItem,
} from './edit-queue'
import { EditQueueCard } from './EditQueueCard'
import { createFilesSkill } from './files-skill'
import { createDocumentSkill } from './html-skill'
import { createIntentSkill, type PageIntent } from './intent'
import { IntentBar } from './IntentBar'
import { describeWrite } from './mind-describe'
import { unseenLoad } from './mind-loads'
import { createHtmlMindPort, type HtmlMindHost, type HtmlMindPort } from './mind-port'
import { PartialPageCard } from './PartialPageCard'
import { buildProjection } from './redact'
import { EDIT_STARTERS, GENERATE_STARTERS, WRITE_STARTERS } from './starters'
import type { BriefDecision, ClarifyQuestion } from './tools'
import { createElectronTransport } from './transport'
import { usePanelWidth } from './use-panel-width'
import { writeBrief, writePage } from './writers'

/** what the turn's undo needs of the source editor, beside what the tools read */
export interface HtmlMindPage {
  /** the source editor's state; null while there is none */
  source(): EditorState | null
  /** lands in the source what the page view and the open panels still hold */
  flush(): void
  /** one press of the editor's undo */
  undo(): void
  /** the last time a save rewrote the source by itself, such as a picture moved beside the file */
  savedRewrite?(): { from: string; to: string } | null
}

export interface HtmlMindPanelProps {
  host: MindDocumentHost
  documentName: string
  filePath: string | null
  deps: HtmlAiDeps
  page: HtmlMindPage
  preset: AiPreset | null
  handed?: { current: HandedQuestions<AiPreset> } | undefined
  editQueue: EditQueueItem[]
  onQueueEditInstruction(qid: string, instruction: string): void
  onQueueRemove(qid: string): void
  onQueueClear(): void
  onQueueFocus(qid: string): void
  onQueueConsume(qids: string[]): void
  readOnly?: boolean | undefined
  open: boolean
  dockHidden: boolean
  onCollapse(): void
  /** what the conversation of this file says about the web, for the page view */
  onMark(mark: MindMark): void
}

/** what one question may change: an element, the elements of the queue, or the whole page */
interface Scope {
  fence: readonly number[] | null
  /** a queue batch names its own targets: the live selection is kept from the model */
  queueRun: boolean
  label?: string | undefined
}

const WHOLE_PAGE: Scope = { fence: null, queueRun: false }

const NOTICE_MS = 5000

/** a read a stop does not wait for: nothing once the turn is stopped */
function unlessStopped<T>(
  read: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T | undefined> {
  if (!signal) return read
  return new Promise((resolve, reject) => {
    const stopped = () => resolve(undefined)
    if (signal.aborted) stopped()
    else signal.addEventListener('abort', stopped, { once: true })
    void read.then(resolve, reject).finally(() => signal.removeEventListener('abort', stopped))
  })
}

export function HtmlMindPanel(props: HtmlMindPanelProps): React.JSX.Element {
  const { t, lang } = useI18n()
  const { open, dockHidden, readOnly = false, editQueue } = props
  // the port and its tools are made once and read the editor of now through this
  const live = useRef(props)
  live.current = props
  const langRef = useRef(lang)
  langRef.current = lang
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly

  const [intent, setIntent] = useState<PageIntent>('design')
  const intentRef = useRef(intent)
  intentRef.current = intent
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([])
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)
  const say = (text: string): void => {
    setNotice(text)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), NOTICE_MS)
  }
  useEffect(() => () => window.clearTimeout(noticeTimer.current), [])

  /** files of earlier questions: the files tool goes on reading them */
  const sentRef = useRef<AttachmentMeta[]>([])
  /** files of the question on its way: they join those once the server took it */
  const stagedRef = useRef<AttachmentMeta[]>([])
  const chatFiles = (): AttachmentMeta[] => {
    const seen = new Set(sentRef.current.map((a) => a.path))
    return [...sentRef.current, ...stagedRef.current.filter((a) => !seen.has(a.path))]
  }

  const scopeRef = useRef<Scope>(WHOLE_PAGE)
  /** the scope of the preset or queue being asked now */
  const askingScope = useRef<Scope | null>(null)
  const questionRef = useRef('')
  const answersRef = useRef('')
  const turnRef = useRef<string | undefined>(undefined)
  const settingsRef = useRef<AiSettings | null>(null)
  const [writing, setWriting] = useState<number | null>(null)
  const [partial, setPartial] = useState<number | null>(null)
  const partialRef = useRef<((keep: boolean) => void) | null>(null)
  const decidePartial = (keep: boolean): void => {
    partialRef.current?.(keep)
    partialRef.current = null
    setPartial(null)
  }
  const [clarify, setClarify] = useState<ClarifyQuestion[] | null>(null)
  const clarifyRef = useRef<((r: { answers: string; cancelled?: boolean }) => void) | null>(null)
  const settleClarify = (result: { answers: string; cancelled?: boolean }): void => {
    clarifyRef.current?.(result)
    clarifyRef.current = null
    setClarify(null)
  }
  const [brief, setBrief] = useState<Brief | null>(null)
  const briefRef = useRef<((decision: BriefDecision) => void) | null>(null)
  const settleBrief = (decision: BriefDecision): void => {
    if (decision.kind === 'confirmed') live.current.deps.onBriefConfirmed(decision.brief)
    briefRef.current?.(decision)
    briefRef.current = null
    setBrief(null)
  }
  const dismissCards = (): void => {
    settleClarify({ answers: '', cancelled: true })
    settleBrief({ kind: 'cancelled' })
  }

  /** the panel is gone: a writer that resumes must not open a card */
  const goneRef = useRef(false)
  useEffect(() => {
    goneRef.current = false
    return () => {
      goneRef.current = true
      partialRef.current?.(false)
      partialRef.current = null
      clarifyRef.current?.({ answers: '', cancelled: true })
      clarifyRef.current = null
      briefRef.current?.({ kind: 'cancelled' })
      briefRef.current = null
    }
  }, [])

  const stopRef = useRef<() => void>(() => {})
  const runsRef = useRef<string | null>(null)

  const transportRef = useRef<ReturnType<typeof createElectronTransport> | null>(null)
  transportRef.current ??= createElectronTransport(() => settingsRef.current!)

  /** what the conversation held before the question being answered, for the brief writer */
  const transcript = async (signal: AbortSignal | undefined): Promise<AgentMessage[]> => {
    const view = await unlessStopped(live.current.host.open(), signal).catch(() => null)
    const messages: AgentMessage[] = (view?.messages ?? []).map((m) =>
      m.role === 'user'
        ? { role: 'user', text: m.content }
        : { role: 'assistant', text: m.content, toolCalls: [] },
    )
    const question = questionRef.current
    const last = messages.at(-1)
    if (question && !(last?.role === 'user' && last.text === question)) {
      messages.push({ role: 'user', text: question })
    }
    if (answersRef.current) messages.push({ role: 'user', text: answersRef.current })
    return messages
  }

  const hostRef = useRef<HtmlMindHost>(null!)
  hostRef.current = {
    source: () => live.current.page.source(),
    flush: () => live.current.page.flush(),
    history: {
      begin(id) {
        runsRef.current = id
        live.current.deps.runHistory?.begin(id)
      },
      end() {
        if (runsRef.current) live.current.deps.runHistory?.end(runsRef.current, true)
        runsRef.current = null
      },
    },
    undo: () => live.current.page.undo(),
    savedRewrite: () => live.current.page.savedRewrite?.() ?? null,
    describe(call) {
      const { access } = live.current.deps
      return describeWrite(call, {
        text: access.getText(),
        map: access.getMap(),
        lang: langRef.current,
      })
    },
    async ready() {
      settingsRef.current = await window.htmlApi.getAiSettings()
    },
    gone: () => goneRef.current,
    turnNamed(turnId) {
      turnRef.current = turnId
      sentRef.current = chatFiles()
      stagedRef.current = []
    },
    runStarted(question) {
      questionRef.current = question
      answersRef.current = ''
      turnRef.current = undefined
      live.current.deps.clearHighlights()
      reportMindRun(
        window.htmlApi,
        true,
        mindRunStop(
          () => stopRef.current(),
          () => decidePartial(false),
        ),
      )
    },
    runEnded(_mutated, sealed) {
      scopeRef.current = WHOLE_PAGE
      // a question the server never took leaves nothing of its files to be read
      stagedRef.current = []
      dismissCards()
      // a write a stop cut off may still wait for "keep or discard"
      void sealed.then(() => {
        reportMindRun(window.htmlApi, false)
        setWriting(null)
      })
    },
    async markBeforeWrite(signal) {
      // read now, not as last drawn: a turn that has read UniWork data marks the chat midway
      let marked = true
      try {
        const view = await unlessStopped(live.current.host.open(), signal)
        // stopped: nothing will be written, so there is nothing to hold the page view for
        if (!view) return
        marked = view.noWebSearch === true
      } catch {
        // not known is treated as marked
      }
      // the page view holds the block before the write reaches it
      if (marked) flushSync(() => live.current.onMark('marked'))
    },
  }

  const portRef = useRef<HtmlMindPort | null>(null)
  if (!portRef.current) {
    const access = () => live.current.deps.access
    const port: HtmlMindPort = createHtmlMindPort(
      composeSkills('html+files', '', [
        createDocumentSkill(
          {
            getText: () => access().getText(),
            getVersion: () => access().getVersion(),
            getMap: () => access().getMap(),
            getLastManualVersion: () => access().getLastManualVersion(),
            getFilePath: () => access().getFilePath(),
            getSelectedSid: () => (scopeRef.current.queueRun ? null : access().getSelectedSid()),
            applyOps: (ops, label) => {
              const why = unseenLoad(access().getText(), access().getMap(), ops)
              return why
                ? { ok: false, errors: [{ index: 0, kind: 'bad_args', message: why }] }
                : port.wrote(() => access().applyOps(ops, label))
            },
            replaceAll: (html, label) => port.wrote(() => access().replaceAll(html, label)),
            askClarification: (questions) =>
              new Promise((resolve) => {
                clarifyRef.current?.({ answers: '', cancelled: true })
                clarifyRef.current = resolve
                setClarify(questions)
              }),
            confirmBrief: (drafted) =>
              new Promise((resolve) => {
                briefRef.current?.({ kind: 'cancelled' })
                briefRef.current = resolve
                setBrief(drafted)
              }),
            writePage: (spec, signal) =>
              writePage(spec, {
                transport: transportRef.current!,
                lang: langRef.current,
                signal,
                mindTurn: turnRef.current,
                preview: (html) => {
                  if (!goneRef.current) live.current.deps.previewDraft(html)
                },
                onLines: setWriting,
                askKeep: (lines) =>
                  goneRef.current
                    ? Promise.resolve(false)
                    : new Promise((resolve) => {
                        partialRef.current = resolve
                        setPartial(lines)
                      }),
              }).finally(() => setWriting(null)),
            planBrief: async (spec, signal) =>
              writeBrief(spec, await transcript(signal), {
                transport: transportRef.current!,
                lang: langRef.current,
                signal,
                mindTurn: turnRef.current,
              }),
            getInstruction: () => questionRef.current,
            getEditFence: () => scopeRef.current.fence,
          },
          () => readOnlyRef.current,
          // the server makes and searches pictures for a Mind turn
          () => false,
        ),
        createFilesSkill(chatFiles),
        createIntentSkill(
          () => intentRef.current,
          () => isDocEmpty(access().getText()),
        ),
      ]),
      () => hostRef.current,
    )
    portRef.current = port
  }
  const port = portRef.current

  const uniworkNotice = useUniworkNotice<UniworkCloudStatusSnapshot>(window.htmlApi, props.filePath)
  /** drops what the window still holds for the chat being left */
  const dropHanded = useRef<() => void>(() => {})
  const session = useMindSession({
    // installed skills are the desktop's; the web frame has none to offer
    skills: platform() === 'web' ? null : window.htmlApi,
    host: props.host,
    editor: port,
    lang,
    notice: uniworkNotice,
    onLeaveChat: () => dropHanded.current(),
    box: {
      empty: () => attachmentsRef.current.length === 0,
      preset: () => {
        const scope = askingScope.current ?? WHOLE_PAGE
        return {
          ...(scope.label ? { label: scope.label } : {}),
          apply: () => {
            scopeRef.current = scope
            stagedRef.current = []
          },
          restore: () => {},
        }
      },
      take: () => {
        const files = attachmentsRef.current
        if (files.length === 0) return null
        setAttachments([])
        attachmentsRef.current = []
        return {
          files: files.map((f) => f.name),
          apply: () => {
            scopeRef.current = WHOLE_PAGE
            stagedRef.current = files
          },
          restore: () => {
            setAttachments((now) => [
              ...files,
              ...now.filter((a) => !files.some((f) => f.path === a.path)),
            ])
          },
        }
      },
    },
  })

  const { request, compose } = session
  stopRef.current = session.stream.stop
  // a turn left running and followed again starts no run of the editor's, and is one all the same
  useEffect(() => {
    if (!session.joined) return
    reportMindRun(
      window.htmlApi,
      true,
      mindRunStop(
        () => stopRef.current(),
        () => decidePartial(false),
      ),
    )
    return () => reportMindRun(window.htmlApi, false)
  }, [session.joined])

  // the page view blocks the web for a chat that has read UniWork data, which it remembers for
  // the file, and for as long as that is not known, which it does not
  const mark: MindMark =
    session.phase === 'loading' || session.phase === 'failed'
      ? 'unknown'
      : session.noWebSearch
        ? 'marked'
        : 'clean'
  useLayoutEffect(() => live.current.onMark(mark), [mark])

  // files sent in one chat are not another chat's to read
  const chatRef = useRef({ id: session.conversationId, resets: session.stream.resets })
  useEffect(() => {
    const was = chatRef.current
    chatRef.current = { id: session.conversationId, resets: session.stream.resets }
    // the first question of a chat names it: the same chat
    if (was.resets === session.stream.resets && (was.id === null || was.id === chatRef.current.id))
      return
    sentRef.current = []
    stagedRef.current = []
  }, [session.conversationId, session.stream.resets])

  /** ask with a scope: what is asked now, and not the box, says what the turn may change */
  const ask = (text: string, scope: Scope): ReturnType<typeof request> => {
    askingScope.current = scope
    const how = request(text)
    askingScope.current = null
    return how
  }

  /**
   * An element ask, built anew from the page as it is: the words handed over quote the element's
   * source, and what the person hid in it must not go out.
   */
  const ofElement = (preset: AiPreset): { text: string; scope: Scope } => {
    const sid = preset.fenceSids?.[0]
    if (sid === undefined) return { text: preset.text, scope: WHOLE_PAGE }
    const { page, deps } = live.current
    page.flush()
    const map = deps.access.getMap()
    const entry = map.bySid.get(sid)
    const asked = preset.displayText ?? ''
    const scope: Scope = {
      fence: preset.fenceSids!,
      queueRun: false,
      label: preset.scope?.label,
    }
    // an element that is gone is not quoted: the turn may still touch nothing else
    if (!entry) return { text: asked, scope }
    const excerpt = excerptOf(buildProjection(deps.access.getText(), map), entry)
    return {
      text: buildSelectionInstruction(
        { sid, tag: entry.tag, excerpt, start: entry.range[0] },
        asked,
      ),
      scope,
    }
  }

  // a preset of the ribbon, the element popover or a web host: once each
  const dropHandedQuestions = useHandedQuestion({
    question: props.preset,
    store: props.handed,
    notice: uniworkNotice,
    take: (preset: AiPreset, { mayRun }) => {
      // one that does not run goes into the box as the person phrased it, below what stands there
      if (preset.autoRun === false || !mayRun) {
        const kept = preset.fenceSids ? (preset.displayText ?? '') : preset.text
        compose(belowDraft(session.value, kept))
        return
      }
      const { text, scope } = ofElement(preset)
      ask(text, scope)
    },
  })
  dropHanded.current = () => dropHandedQuestions()

  /** Mind takes no picture with a question: one is refused with the reason */
  const addFiles = (result: AttachmentAddResult | null): void => {
    if (!result) return
    const text = result.accepted.filter((a) => !ATTACHMENT_IMAGE_EXTS.has(a.ext))
    if (text.length > 0) {
      setAttachments((now) => {
        const seen = new Set(now.map((a) => a.path))
        return [...now, ...text.filter((a) => !seen.has(a.path))]
      })
    }
    const refused = [
      ...result.rejected,
      ...(text.length < result.accepted.length ? [t('aiMindNoPictures')] : []),
    ]
    if (refused.length > 0) say(refused.join('; '))
  }
  const pickFiles = async (): Promise<void> => addFiles(await window.htmlApi.pickAttachments())
  const takeFiles = async (files: File[]): Promise<void> => {
    const paths = files.map((f) => window.htmlApi.getPathForFile(f)).filter(Boolean)
    if (paths.length > 0) addFiles(await window.htmlApi.addAttachmentPaths(paths))
    // a pasted bitmap has no path, and is a picture
    if (paths.length < files.length) say(t('aiMindNoPictures'))
  }
  const takesFiles = cap('attachments')
  /** a picture pasted as base64 text is a picture, not words: it stays out of the box */
  const holdBack = (e: React.ClipboardEvent): void => {
    const box = e.target
    if (!(box instanceof HTMLTextAreaElement) || !box.closest('.mind-box-field')) return
    if (e.clipboardData.files.length > 0) return
    if (!pastedBase64Image(e.clipboardData.getData('text/plain'))) return
    e.preventDefault()
    // the box puts pasted text in itself: it must not see this one
    e.stopPropagation()
    say(t(takesFiles ? 'aiMindNoPictures' : 'aiMindNoFiles'))
  }

  // while nobody can say whom a question is for, or the chat is not here, the edits stay marked
  const holdsEdits = session.phase !== 'ready' || uniworkNotice.disclosure.waiting
  const sendEdits = (): void => {
    if (holdsEdits) return
    const { page, deps } = live.current
    page.flush()
    const map = deps.access.getMap()
    const entries = liveItems(
      resolveQueue(buildProjection(deps.access.getText(), map), map, editQueue),
    )
    // nothing to run: the entries stay for the person to remove
    if (entries.length === 0) {
      say(t('aiQueueOrphan'))
      return
    }
    const how = ask(buildQueueInstruction(entries), {
      fence: entries.map((entry) => entry.target.sid),
      queueRun: true,
    })
    // words left in the box are not asked yet: their passages stay marked
    if (how !== 'composer') live.current.onQueueConsume(editQueue.map((item) => item.qid))
  }

  const asideRef = useRef<HTMLElement>(null)
  const { resizing, startResize } = usePanelWidth(asideRef)
  // under 900 px the dock overlays the document: modal dialog, composer focus, Esc, focus return
  useOverlayDock({
    rootRef: asideRef,
    open: open && !dockHidden,
    onClose: () => live.current.onCollapse(),
    label: 'Mind',
  })

  const docEmpty = isDocEmpty(props.deps.access.getText())
  const starters = readOnly
    ? []
    : docEmpty
      ? intent === 'write'
        ? WRITE_STARTERS
        : GENERATE_STARTERS
      : EDIT_STARTERS
  // a collapsed panel has no box in the page: it says that it holds something unsent
  const held = session.value.trim() !== '' || session.queue.queued.length > 0

  return (
    <>
      {!open && held && <span data-ai-held="" hidden />}
      <aside
        ref={asideRef}
        style={{ width: '100%' }}
        dir={lang === 'ar' || lang === 'he' ? 'rtl' : undefined}
        className={`copilot html-mind${resizing ? ' ai-panel-resizing' : ''}`}
        onPasteCapture={holdBack}
      >
        <div
          className="ai-panel-resizer"
          onPointerDown={startResize}
          role="separator"
          aria-orientation="vertical"
          aria-label="Mind"
        />
        <MindPanel
          session={session}
          documentName={props.documentName}
          editsDirectly={!readOnly}
          modelBridge={MODEL_BRIDGE}
          headerExtra={
            <>
              <AiPanelSideButton
                lang={lang}
                onMove={(side) => window.htmlApi.setAiPanelPrefs({ side })}
              />
              <button
                className="ai-header-btn ai-panel-collapse"
                onClick={props.onCollapse}
                data-tip={t('aiCollapsePanel')}
                aria-label={t('aiCollapsePanel')}
              >
                <IconCollapse />
              </button>
            </>
          }
          chips={
            attachments.length > 0 ? (
              <div className="ai-attachments">
                {attachments.map((a) => (
                  <span key={a.path} className="ai-attachment-card" title={a.path}>
                    <span className="ai-attachment-card-icon">
                      <AttachmentCardIcon ext={a.ext} />
                    </span>
                    <span className="ai-attachment-card-meta">
                      <span className="ai-attachment-card-name">{a.name}</span>
                      <span className="ai-attachment-card-size">
                        {formatAttachmentSize(a.sizeBytes)}
                      </span>
                    </span>
                    <button
                      className="ai-attachment-thumb-remove"
                      onClick={() => setAttachments((now) => now.filter((x) => x.path !== a.path))}
                      data-tip={t('aiRemoveAttachmentTitle')}
                      aria-label={t('aiRemoveAttachmentTitle')}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : undefined
          }
          onAddFile={takesFiles ? () => void pickFiles() : null}
          onPasteFiles={takesFiles ? (files) => void takeFiles(files) : undefined}
          onDropFiles={takesFiles ? (files) => void takeFiles(files) : undefined}
          below={
            <>
              {notice && <div className="ai-attach-notice">{notice}</div>}
              {writing !== null && partial === null && (
                <p className="ai-result-meta" role="status">
                  {t('aiWritingPage', { lines: writing })}
                </p>
              )}
              {partial !== null && <PartialPageCard lines={partial} onDecide={decidePartial} />}
              {!readOnly && editQueue.length > 0 && (
                <EditQueueCard
                  items={editQueue}
                  text={props.deps.access.getText()}
                  map={props.deps.access.getMap()}
                  busy={session.queueing || holdsEdits}
                  onEditInstruction={props.onQueueEditInstruction}
                  onRemove={props.onQueueRemove}
                  onDiscardAll={props.onQueueClear}
                  onFocus={props.onQueueFocus}
                  onSend={sendEdits}
                />
              )}
            </>
          }
          asking={
            clarify ? (
              <ClarifyCard
                t={t}
                questions={clarify}
                onSubmit={(answers) => {
                  answersRef.current = answers
                  settleClarify({ answers })
                }}
                onSkip={() => settleClarify({ answers: '', cancelled: true })}
              />
            ) : brief ? (
              <BriefCard
                key={brief.core_hook + brief.sections.length}
                brief={brief}
                onDecide={settleBrief}
              />
            ) : undefined
          }
          starters={
            <>
              {docEmpty && !readOnly && <IntentBar intent={intent} onPick={setIntent} />}
              <div className="ai-starter-list">
                {starters.map(([label, prompt]) => (
                  <button key={label} className="ai-starter" onClick={() => compose(t(prompt))}>
                    {t(label)}
                  </button>
                ))}
              </div>
            </>
          }
        />
      </aside>
    </>
  )
}
