/**
 * The sheet's AI dock as the document's Mind (UNI-3062): the shared panel and its session, in the
 * place and with the width of the earlier panel. The session lives as long as the dock does, so a
 * collapsed panel goes on with its turn and keeps what was typed.
 */
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { MindEditorPort } from '@genoffice/agent-core'
import {
  AiPanelSideButton,
  AttachmentCardIcon,
  belowDraft,
  formatAttachmentSize,
  MindPanel,
  truncateCardName,
  UniAiMark,
  useMindSession,
  useOverlayDock,
  useTimedNotice,
  type MindBoxContents,
  type MindDocumentHost,
  type UniworkNotice,
} from '@genoffice/ui'

import {
  ATTACHMENT_IMAGE_EXTS,
  type AttachmentAddResult,
  type AttachmentMeta,
} from '../../shared/desktop-api'
import { useI18n } from '../i18n/locale'
import { NARROW_VIEWPORT_MAX_PX } from '../narrow-layout'
import { cap, platform } from '../capabilities'
import { IconCollapse, MODEL_BRIDGE, scopeLabel } from './AiChatPanel'
import { describeFootprint, type ApplyFootprint } from './apply-footprint'
import { ClarifyCard } from './ClarifyCard'
import type { ClarifyQa } from './clarify-receipts'
import type { SheetsPoint } from './mind-port'
import { holdFrameRun } from './use-sheets-mind'
import type { ClarifyQuestion } from './tools'
import { usePanelWidth } from './use-panel-width'

export interface SheetsMindPanelProps {
  readonly host: MindDocumentHost
  readonly port: MindEditorPort<SheetsPoint>
  /** the window's Mind notice: what its card says and whether Send is held */
  readonly notice: UniworkNotice
  /** another chat is started or picked: the shell drops what it still holds for this one */
  readonly onLeaveChat?: () => void
  /** the open workbook's name */
  readonly documentName: string
  readonly isOpen: boolean
  /** the "show the AI sidebar" setting is off: no collapsed rail */
  readonly hideRail: boolean
  readonly onExpand: () => void
  readonly onCollapse: () => void
  /** the range the next question is about, and the one a running turn froze */
  readonly scopeRange: string | null
  readonly scopeColumns: readonly string[] | null
  readonly scopeLocked: boolean
  readonly onScopeDismiss: () => void
  /** the selection of this moment, as a chip names it; `apply` makes it the turn's */
  readonly holdScope: () => {
    readonly range: string | null
    readonly columns: readonly string[] | null
    apply(): void
  }
  /** an `ask_clarification` card the running turn waits on */
  readonly clarify: {
    readonly questions: readonly ClarifyQuestion[]
    readonly onSubmit: (answers: string, qa: readonly ClarifyQa[]) => void
    readonly onSkip: () => void
  } | null
  /** where the last turn wrote, said before anything is saved */
  readonly footprint: ApplyFootprint | null
  /** words the shell has for the box, taken once */
  readonly draft: string
  readonly onDraftTaken: () => void
  /** set while the panel is mounted: the shell's presets and ribbon runs ask through it */
  readonly askRef: MutableRefObject<((text: string) => void) | null>
  /** set while the panel is mounted: stops the running turn, for the frame's host */
  readonly stopRef: MutableRefObject<(() => void) | null>
  /** set while the panel is mounted: the files of this chat, which the files tools may read */
  readonly chatFilesRef: MutableRefObject<(() => readonly AttachmentMeta[]) | null>
}

const withNew = (now: readonly AttachmentMeta[], more: readonly AttachmentMeta[]) => [
  ...now,
  ...more.filter((a) => !now.some((b) => b.path === a.path)),
]

export function SheetsMindPanel(props: SheetsMindPanelProps): React.JSX.Element {
  const { t, lang } = useI18n()
  const asideRef = useRef<HTMLElement | null>(null)
  const { isOpen, scopeRange, scopeColumns, clarify, askRef, stopRef, chatFilesRef } = props

  /** what waits in the box for the next question */
  const [files, setFiles] = useState<readonly AttachmentMeta[]>([])
  const filesRef = useRef(files)
  filesRef.current = files
  const [refused, say] = useTimedNotice()
  /** files of the questions the server took, and of the one on its way */
  const sentRef = useRef<readonly AttachmentMeta[]>([])
  /** those of the other chats left in this panel, by conversation */
  const keptRef = useRef(new Map<string, readonly AttachmentMeta[]>())
  const stagedRef = useRef<readonly AttachmentMeta[]>([])
  useEffect(() => {
    chatFilesRef.current = () => withNew(sentRef.current, stagedRef.current)
    return () => {
      chatFilesRef.current = null
    }
  }, [chatFilesRef])
  const port = useMemo<MindEditorPort<SheetsPoint>>(
    () => ({
      ...props.port,
      turnNamed(turnId) {
        sentRef.current = withNew(sentRef.current, stagedRef.current)
        stagedRef.current = []
        props.port.turnNamed?.(turnId)
      },
      // a question the server never took leaves nothing of its files to be read
      runEnded(end) {
        stagedRef.current = []
        props.port.runEnded?.(end)
      },
    }),
    [props.port],
  )

  /** one look at the selection gives both the words and the range */
  const heldSelection = (): MindBoxContents => {
    const { range, columns, apply } = props.holdScope()
    return {
      ...(range === null ? {} : { label: scopeLabel(range, columns, t) }),
      apply,
      restore: () => {},
    }
  }

  const session = useMindSession({
    // installed skills are the desktop's; the web frame has none to offer
    skills: platform() === 'web' ? null : window.desktopApi,
    host: props.host,
    editor: port,
    lang,
    notice: props.notice,
    onLeaveChat: props.onLeaveChat,
    box: {
      empty: () => filesRef.current.length === 0,
      // a question is about the selection it was typed with, however long it waits in the queue,
      // and so is a preset, about the selection it was asked for with
      take: () => {
        const selection = heldSelection()
        const taken = filesRef.current
        if (taken.length === 0) return selection
        setFiles([])
        filesRef.current = []
        return {
          ...selection,
          files: taken.map((a) => a.name),
          apply: () => {
            stagedRef.current = taken
            selection.apply()
          },
          restore: () => setFiles((now) => withNew(taken, now)),
        }
      },
      preset: heldSelection,
    },
  })

  // files sent in one chat are not another chat's to read, and are there again on coming back
  const chatRef = useRef({ id: session.conversationId, resets: session.stream.resets })
  useEffect(() => {
    const was = chatRef.current
    const id = session.conversationId
    chatRef.current = { id, resets: session.stream.resets }
    const kept = id === null ? undefined : keptRef.current.get(id)
    // the first question of a chat names it: the same chat
    if (was.resets === session.stream.resets && (was.id === null || was.id === id)) {
      // a chat with no name yet has no files, so one picked from it brings its own
      if (was.id === null && kept) sentRef.current = kept
      return
    }
    if (was.id !== null) keptRef.current.set(was.id, sentRef.current)
    sentRef.current = kept ?? []
    stagedRef.current = []
  }, [session.conversationId, session.stream.resets])

  /** Mind takes no picture with a question: one is refused with the reason */
  const addFiles = (result: AttachmentAddResult | null) => {
    if (!result) return
    const text = result.accepted.filter((a) => !ATTACHMENT_IMAGE_EXTS.has(a.ext))
    if (text.length > 0) setFiles((now) => withNew(now, text))
    const why = [
      ...result.rejected,
      ...(text.length < result.accepted.length ? [t('aiMindNoPictures')] : []),
    ]
    if (why.length > 0) say(why.join('; '))
  }
  const pickFiles = async () => addFiles(await window.desktopApi.pickAttachments())
  const takeFiles = async (dropped: File[]) => {
    const paths = dropped.map((f) => window.desktopApi.getPathForFile(f)).filter(Boolean)
    if (paths.length > 0) addFiles(await window.desktopApi.addAttachmentPaths(paths))
    // a pasted bitmap has no path, and is a picture
    if (paths.length < dropped.length) say(t('aiMindNoPictures'))
  }
  const takesFiles = cap('attachments')

  const { request, compose } = session
  stopRef.current = session.stream.stop
  // a turn left running and followed again starts no run of the editor's, and is one all the same
  useEffect(() => {
    if (!session.joined) return
    return holdFrameRun(() => stopRef.current?.())
  }, [session.joined, stopRef])
  useEffect(() => {
    askRef.current = (text) => void request(text)
    return () => {
      askRef.current = null
    }
  }, [askRef, request])

  const { draft, onDraftTaken } = props
  const typed = useRef(session.value)
  typed.current = session.value
  useEffect(() => {
    if (!draft) return
    // what stands in the box is the person's, or an earlier handoff's: the words go below it
    compose(belowDraft(typed.current, draft))
    onDraftTaken()
  }, [draft, compose, onDraftTaken])

  const { resizing, startResize } = usePanelWidth(isOpen, asideRef)
  // under 719 px the panel overlays the grid: modal dialog, composer focus, Esc, focus return
  useOverlayDock({
    rootRef: asideRef,
    open: isOpen,
    onClose: props.onCollapse,
    label: 'Mind',
    maxWidthPx: NARROW_VIEWPORT_MAX_PX,
  })

  if (!isOpen) {
    // a collapsed panel has no box in the page: it says that it holds something unsent
    const held = session.value.trim() !== '' || session.queue.queued.length > 0 ? '' : undefined
    if (props.hideRail) return held === '' ? <span data-ai-held="" hidden /> : <></>
    return (
      <aside className="copilot collapsed" data-ai-held={held}>
        <button
          className="expand-copilot"
          onClick={props.onExpand}
          data-tip={t('aiOpenAssistant')}
          aria-label={t('aiOpenAssistant')}
        >
          <UniAiMark size={22} />
        </button>
      </aside>
    )
  }

  const written = props.footprint && describeFootprint(props.footprint, t)
  return (
    <aside ref={asideRef} className={`copilot${resizing ? ' ai-panel-resizing' : ''}`}>
      <div className="ai-panel-resizer" onPointerDown={startResize} />
      <MindPanel
        onAddFile={takesFiles ? () => void pickFiles() : null}
        onPasteFiles={takesFiles ? (pasted) => void takeFiles(pasted) : undefined}
        onDropFiles={takesFiles ? (dropped) => void takeFiles(dropped) : undefined}
        session={session}
        documentName={props.documentName}
        modelBridge={MODEL_BRIDGE}
        headerExtra={
          <>
            <AiPanelSideButton
              lang={lang}
              onMove={(side) => window.desktopApi.setAiPanelPrefs({ side })}
            />
            <button
              type="button"
              className="ai-header-btn ai-panel-collapse"
              onClick={props.onCollapse}
              data-tip={t('aiCollapsePanel')}
              aria-label={t('aiCollapsePanel')}
            >
              <IconCollapse size={15} />
            </button>
          </>
        }
        chips={
          scopeRange === null && files.length === 0 ? undefined : (
            <>
              {scopeRange !== null && (
                <div className="ai-scope-row">
                  <span
                    className={`ai-scope-hint${props.scopeLocked ? ' is-locked' : ''}`}
                    data-tip={t('aiScopeRangeTip')}
                  >
                    {scopeLabel(scopeRange, scopeColumns, t)}
                    {!props.scopeLocked && (
                      <button
                        type="button"
                        className="ai-scope-clear"
                        onClick={props.onScopeDismiss}
                        data-tip={t('aiScopeClearTitle')}
                        aria-label={t('aiScopeClearTitle')}
                      >
                        ×
                      </button>
                    )}
                  </span>
                </div>
              )}
              {files.length > 0 && (
                <div className="ai-attachments">
                  {files.map((a) => (
                    <span key={a.path} className="ai-attachment-card" data-tip={a.path}>
                      <span className="ai-attachment-card-icon">
                        <AttachmentCardIcon ext={a.ext} />
                      </span>
                      <span className="ai-attachment-card-meta">
                        <span className="ai-attachment-card-name">{truncateCardName(a.name)}</span>
                        <span className="ai-attachment-card-size">
                          {formatAttachmentSize(a.sizeBytes)}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="ai-attachment-thumb-remove"
                        onClick={() => setFiles((now) => now.filter((x) => x.path !== a.path))}
                        data-tip={t('aiRemoveAttachment')}
                        aria-label={t('aiRemoveAttachment')}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </>
          )
        }
        below={
          refused || written ? (
            <>
              {refused && <div className="ai-attach-notice">{refused}</div>}
              {written && <p className="ai-result-meta ai-apply-footprint">{written}</p>}
            </>
          ) : undefined
        }
        asking={
          clarify ? (
            <ClarifyCard
              questions={clarify.questions}
              onSubmit={clarify.onSubmit}
              onSkip={clarify.onSkip}
            />
          ) : undefined
        }
      />
    </aside>
  )
}
