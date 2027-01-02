/**
 * Word's AI dock as the document's Mind (UNI-3062): the shared panel and its session, in the place
 * and with the width of the earlier panel, around the same tools. The component stays mounted
 * while the dock is collapsed, so a turn goes on and what was typed is kept.
 */
import { useEffect, useRef, useState } from 'react'
import { composeSkills, IMAGE_URL_REFUSAL, type ImageUrlRegistry } from '@genoffice/agent-core'
import { imageGenerationAvailable, mediaAnalysisAvailable } from '@genoffice/ai-provider/browser'
import {
  AiPanelSideButton,
  AttachmentCardIcon,
  belowDraft,
  ClarifyCard,
  formatAttachmentSize,
  MindMapCard,
  MindPanel,
  mindRunStop,
  reportMindRun,
  MindTrackGlyph,
  truncateCardName,
  UniAiMark,
  useCloudSignedIn,
  useHandedQuestion,
  useMindSession,
  useOverlayDock,
  useUniworkNotice,
  type MindDocumentHost,
} from '@genoffice/ui'

import type { AttachmentAddResult, AttachmentMeta } from '../../shared/ipc'
import { ATTACHMENT_IMAGE_EXTS } from '../../shared/ipc'
import { IconSidebarCollapse } from '../components/icons'
import { createDocsRunHistoryGroup } from '../editor/ai-run-history'
import { keepAiCaret, keepAiScope, keptAiScope } from '../editor/ai-scope-guard'
import { applyRevisionsBy } from '../editor/revisions'
import { currentDocGeneration } from '../file-actions'
import { useI18n, type StringKey } from '../i18n/locale'
import { waitForFullContent } from '../phased-content'
import { docsUniworkBoundForAi } from '../uniwork-doc-state'
import { isWebFrame } from '../capabilities'
import { MODEL_BRIDGE, type AiPanelProps } from './AiPanel'
import { DRAFT_STARTER_PROMPTS, EDIT_STARTER_PROMPTS, READ_ONLY_STARTER_PROMPTS } from './starters'
import { clearAiMarks } from './clear-marks'
import { navigateToBlock } from './doc-nav'
import { streamDocDraft } from './doc-draft'
import { createDocsSkill } from './docs-skill'
import { buildQueueInstruction, liveItems, resolveQueue } from './edit-queue'
import { EditQueueCard } from './EditQueueCard'
import { createFilesSkill } from './files-skill'
import { insertMindMapPicture } from './insert-mind-map'
import { createDocsMindPort, type DocsMindHost, type DocsMindPort } from './mind-port'
import { PartialDraftCard } from './PartialDraftCard'
import { countWords, findNumId, getSelectionScope, selectionOnlySpan } from './protocol'
import { redactDocRange } from './redact-view'
import { AI_REVISION_AUTHOR } from './revision-author'
import type { AskClarification, ClarifyQuestion } from './tools'
import { aiTrackFor, aiTracksChanges, TRACK_CHANGES_KEY } from './track-policy'
import { TrackPill } from './TrackPill'
import { createElectronTransport } from './transport'
import { usePanelWidth } from './use-panel-width'

export interface DocsMindPanelProps extends Pick<
  AiPanelProps,
  | 'editor'
  | 'blocks'
  | 'settings'
  | 'docEmpty'
  | 'numIdFallback'
  | 'preset'
  | 'handed'
  | 'presetReady'
  | 'filePath'
  | 'open'
  | 'dockHidden'
  | 'hideRail'
  | 'onExpand'
  | 'onCollapse'
  | 'editQueue'
  | 'onQueueEditInstruction'
  | 'onQueueRemove'
  | 'onQueueClear'
  | 'onQueueFocus'
  | 'onQueueConsume'
  | 'commentsAccess'
  | 'hfAccess'
  | 'pageSetupAccess'
  | 'docExtras'
  | 'notesAccess'
  | 'readOnly'
  | 'bound'
  | 'protection'
  | 'sideState'
> {
  host: MindDocumentHost
  documentName: string
}

/** the selection a question was typed with, kept until its turn is over */
interface HeldSelection {
  /** its id in the editor, which follows it through edits */
  id: string | null
  /** the turn may read and change nothing else */
  only: boolean
}

/** a selection limit that is gone: the turn may then touch nothing */
const LOST_SELECTION = { from: 0, to: 0, lost: true }

const NOTICE_MS = 5000

/**
 * The pictures a Mind turn may put in: the ones it was handed, as their own bytes. The search and
 * the picture maker run on the server, which hands over the picture itself; an address the model
 * wrote is refused and nothing is loaded from it.
 */
const HANDED_PICTURES: ImageUrlRegistry = {
  beginRun: () => {},
  register: () => {},
  isAllowed: (url) => url.startsWith('data:image/'),
  check: (url) => (url.startsWith('data:image/') ? null : IMAGE_URL_REFUSAL),
}

export function DocsMindPanel(props: DocsMindPanelProps): React.JSX.Element | null {
  const { t, lang } = useI18n()
  const {
    editor,
    open = true,
    dockHidden = false,
    readOnly = false,
    protection = 'none',
    editQueue = [],
  } = props
  // the port and its tools are made once and read the editor of now through this
  const live = useRef(props)
  live.current = props
  const signedIn = useCloudSignedIn(() => window.desktop?.aiGskStatus?.(), open)

  const [trackChanges, setTrackChanges] = useState(
    () => localStorage.getItem(TRACK_CHANGES_KEY) === '1',
  )
  const trackRef = useRef(trackChanges)
  trackRef.current = trackChanges
  const [selectionOnly, setSelectionOnly] = useState(false)
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)
  const say = (text: string) => {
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
  const askedFilesRef = useRef<AttachmentMeta[]>([])
  const heldRef = useRef<HeldSelection | null>(null)
  const questionRef = useRef('')
  const turnRef = useRef<string | undefined>(undefined)
  const [writing, setWriting] = useState<number | null>(null)
  const [partial, setPartial] = useState<number | null>(null)
  const partialRef = useRef<((keep: boolean) => void) | null>(null)
  const decidePartial = (keep: boolean) => {
    partialRef.current?.(keep)
    partialRef.current = null
    setPartial(null)
  }
  const [clarify, setClarify] = useState<ClarifyQuestion[] | null>(null)
  const clarifyRef = useRef<((r: { answers: string; cancelled?: boolean }) => void) | null>(null)
  const settleClarify = (result: { answers: string; cancelled?: boolean }) => {
    clarifyRef.current?.(result)
    clarifyRef.current = null
    setClarify(null)
  }
  const askClarification: AskClarification = (questions) =>
    new Promise((resolve) => {
      clarifyRef.current?.({ answers: '', cancelled: true })
      clarifyRef.current = resolve
      setClarify(questions)
    })
  /** the panel is gone: a writer that resumes must not open a card */
  const goneRef = useRef(false)
  useEffect(() => {
    goneRef.current = false
    return () => {
      goneRef.current = true
      portRef.current?.unwatch()
      partialRef.current?.(false)
      partialRef.current = null
      clarifyRef.current?.({ answers: '', cancelled: true })
      clarifyRef.current = null
    }
  }, [])

  const [paused, setPaused] = useState(false)
  const [running, setRunning] = useState(false)
  const stopRef = useRef<() => void>(() => {})
  const historyRef = useRef<ReturnType<typeof createDocsRunHistoryGroup> | null>(null)
  historyRef.current ??= createDocsRunHistoryGroup({ onBlockedInput: () => setPaused(true) })
  useEffect(() => {
    const group = historyRef.current!
    group.attach(editor)
    return () => group.attach(null)
  }, [editor])

  // the chips and the undo offer follow the selection and the document
  const [, redraw] = useState(0)
  useEffect(() => {
    let frame = 0
    const bump = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        redraw((n) => n + 1)
      })
    }
    editor.on('selectionUpdate', bump)
    editor.on('update', bump)
    return () => {
      cancelAnimationFrame(frame)
      editor.off('selectionUpdate', bump)
      editor.off('update', bump)
    }
  }, [editor])

  const runsRef = useRef(0)
  const transportRef = useRef<ReturnType<typeof createElectronTransport> | null>(null)
  transportRef.current ??= createElectronTransport(() => live.current.settings)

  const hostRef = useRef<DocsMindHost>(null!)
  hostRef.current = {
    editor: () => live.current.editor,
    side: () => live.current.sideState,
    async ready() {
      const generation = currentDocGeneration()
      await waitForFullContent()
      if (currentDocGeneration() !== generation) throw new Error('the document was replaced')
    },
    gone: () => goneRef.current,
    turnNamed(turnId) {
      turnRef.current = turnId
      sentRef.current = chatFiles()
      stagedRef.current = []
    },
    runStarted(question) {
      questionRef.current = question
      setPaused(false)
      setRunning(true)
      reportMindRun(
        window.desktop,
        true,
        mindRunStop(
          () => stopRef.current(),
          () => decidePartial(false),
        ),
      )
      historyRef.current!.begin(`mind-${++runsRef.current}`)
    },
    runEnded(mutated, sealed) {
      const run = `mind-${runsRef.current}`
      heldRef.current = null
      // a question the server never took leaves nothing of its files to be read
      stagedRef.current = []
      settleClarify({ answers: '', cancelled: true })
      // a write a stop cut off may still wait for "keep or discard": the page stays its
      void sealed.then(() => {
        historyRef.current!.end(run, mutated)
        reportMindRun(window.desktop, false)
        setRunning(false)
        setWriting(null)
        setPaused(false)
        redraw((n) => n + 1)
      })
    },
  }

  const portRef = useRef<DocsMindPort | null>(null)
  portRef.current ??= createDocsMindPort(
    composeSkills('docs+files', '', [
      createDocsSkill(
        () => live.current.editor,
        () => ({
          bullet:
            findNumId(live.current.blocks, 'bullet') ?? live.current.numIdFallback?.bullet ?? null,
          ordered:
            findNumId(live.current.blocks, 'ordered') ??
            live.current.numIdFallback?.ordered ??
            null,
        }),
        () => aiTrackFor(trackRef.current, live.current.protection ?? 'none', AI_REVISION_AUTHOR),
        () => live.current.commentsAccess,
        () => live.current.hfAccess,
        () => imageGenerationAvailable(live.current.settings, signedIn.loggedInRef.current),
        () => ({
          write: (spec, onProgress, signal) =>
            streamDocDraft(
              transportRef.current!,
              { ...spec, instruction: questionRef.current, mindTurn: turnRef.current },
              onProgress,
              signal,
              {
                onBlocks: setWriting,
                askKeep: (blocks) =>
                  new Promise<boolean>((resolve) => {
                    partialRef.current = resolve
                    setPartial(blocks)
                  }),
                isStale: () => goneRef.current,
              },
              // the progress line is the writer's: a card of a later tool stands without it
            ).finally(() => setWriting(null)),
        }),
        () => live.current.pageSetupAccess,
        () => live.current.docExtras,
        () => live.current.notesAccess,
        () => mediaAnalysisAvailable(live.current.settings, signedIn.loggedInRef.current),
        () => live.current.readOnly ?? false,
        () => docsUniworkBoundForAi(live.current.bound ?? false),
        () => askClarification,
        () => live.current.protection ?? 'none',
        HANDED_PICTURES,
        () => {
          const held = heldRef.current
          // a preset is asked without the box: the toggle then limits it to the live selection
          if (!held) return selectionOnlyRef.current ? true : null
          if (!held.only) return null
          return keptAiScope(live.current.editor, held.id ?? undefined) ?? LOST_SELECTION
        },
        () => {
          const held = heldRef.current
          if (!held?.id) return null
          // the passage the question was asked about: gone is not "whatever is selected now"
          return keptAiScope(live.current.editor, held.id) ?? LOST_SELECTION
        },
      ),
      createFilesSkill(chatFiles),
    ]),
    () => hostRef.current,
  )

  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  const selectionOnlyRef = useRef(selectionOnly)
  selectionOnlyRef.current = selectionOnly

  /** what the selection chip says, or nothing without a selection */
  const selectionLabel = (only: boolean): string | undefined => {
    const { from, to, empty } = editor.state.selection
    if (empty) return undefined
    const words = countWords(redactDocRange(editor.state.doc, from, to).replace(/\s+/g, ' ').trim())
    return t(only ? 'aiScopeOnlyQuote' : 'aiScopeSelection', { words })
  }

  /** the selection as a question takes it: its chip, and a scope kept through later changes */
  const holdSelection = (): { label: string | undefined; held: HeldSelection } => {
    const only = selectionOnlyRef.current
    const label = selectionLabel(only)
    const span = only
      ? selectionOnlySpan(editor, getSelectionScope(editor))
      : { from: editor.state.selection.from, to: editor.state.selection.to }
    return {
      label,
      // with nothing selected the caret is kept: what is selected later is not its passage
      held: {
        id: label ? keepAiScope(editor, span) : keepAiCaret(editor, editor.state.selection.to),
        only: !!label && only,
      },
    }
  }

  /** what was selected when a preset was handed over: it may wait before it is asked */
  const handedScopes = useRef(new WeakMap<object, ReturnType<typeof holdSelection>>())
  /** the selection of the preset being asked now */
  const presetScope = useRef<ReturnType<typeof holdSelection> | null>(null)
  const uniworkNotice = useUniworkNotice(window.desktop, props.filePath)
  /** drops what the window still holds for the chat being left */
  const dropHanded = useRef<() => void>(() => {})
  const session = useMindSession({
    // installed skills are the desktop's; the web frame has none to offer
    skills: isWebFrame() ? null : window.desktop,
    host: props.host,
    editor: portRef.current,
    lang,
    notice: uniworkNotice,
    onLeaveChat: () => dropHanded.current(),
    box: {
      empty: () => attachmentsRef.current.length === 0,
      // a preset's scope is that of the moment it is asked for, whenever it goes out
      preset: () => {
        const { label, held } = presetScope.current ?? holdSelection()
        return {
          ...(label ? { label } : {}),
          apply: () => {
            heldRef.current = held
            askedFilesRef.current = []
            stagedRef.current = []
          },
          restore: () => {},
        }
      },
      take: () => {
        const files = attachmentsRef.current
        if (!selectionLabel(false) && files.length === 0) return null
        const { label, held } = holdSelection()
        setAttachments([])
        attachmentsRef.current = []
        return {
          ...(label ? { label } : {}),
          ...(files.length > 0 ? { files: files.map((f) => f.name) } : {}),
          apply: () => {
            heldRef.current = held
            askedFilesRef.current = [...files]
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
      window.desktop,
      true,
      mindRunStop(
        () => stopRef.current(),
        () => decidePartial(false),
      ),
    )
    return () => reportMindRun(window.desktop, false)
  }, [session.joined])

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
    askedFilesRef.current = []
  }, [session.conversationId, session.stream.resets])

  // the page is locked while a turn writes; the editors beside it (header, dialogs) are not
  const port = portRef.current
  useEffect(() => {
    if (!running) return
    const onWrite = (e: Event) => {
      if (!asideRef.current?.contains(e.target as Node)) port.touched()
    }
    const events = ['beforeinput', 'input', 'change', 'paste', 'drop'] as const
    for (const name of events) document.addEventListener(name, onWrite, true)
    return () => {
      for (const name of events) document.removeEventListener(name, onWrite, true)
    }
  }, [running, port])

  // a preset of the ribbon, the start screen or the context menu: once each
  const dropHandedQuestions = useHandedQuestion({
    question: props.preset,
    store: props.handed,
    notice: uniworkNotice,
    ready: props.presetReady ?? true,
    delayMs: (first) => first.delayMs,
    arrived: () => {
      if (props.preset) handedScopes.current.set(props.preset, holdSelection())
    },
    take: (preset, { mayRun }) => {
      const scope = handedScopes.current.get(preset)
      const lost = !!scope?.held.id && !keptAiScope(editor, scope.held.id)
      // one handed over for another file or person, or whose passage is gone, only goes into the
      // box, below what stands there
      if (!preset.autoRun || !mayRun || lost) {
        compose(belowDraft(session.value, preset.text))
        return
      }
      presetScope.current = scope ?? null
      request(preset.text)
      presetScope.current = null
    },
  })
  dropHanded.current = () => dropHandedQuestions()

  // a Save of the person's accepts the AI marker, as with the earlier panel; an autosave does not
  useEffect(() => {
    const onSave = (e: Event) => {
      if ((e as CustomEvent<{ auto?: boolean } | null>).detail?.auto === false) {
        clearAiMarks(live.current.editor)
      }
    }
    window.addEventListener('ai-docs-commit-tables', onSave)
    return () => window.removeEventListener('ai-docs-commit-tables', onSave)
  }, [])

  const trackForced = protection === 'trackedChanges'
  const trackShown = aiTracksChanges(trackChanges, protection)
  /** a picture may go in: not view-only, and no protection that forbids one */
  const mayInsert = () => {
    const now = live.current
    const protection = now.protection ?? 'none'
    return !now.readOnly && (protection === 'none' || protection === 'trackedChanges')
  }
  const toggleTrackChanges = () => {
    if (trackForced) return
    const next = !trackChanges
    setTrackChanges(next)
    localStorage.setItem(TRACK_CHANGES_KEY, next ? '1' : '0')
    // switching off keeps nothing pending: accept whatever is still highlighted
    if (!next) {
      applyRevisionsBy(editor, AI_REVISION_AUTHOR, 'accept')
      clearAiMarks(editor)
    }
  }

  /** Mind takes no picture with a question: one is refused with the reason */
  const addFiles = (result: AttachmentAddResult | null) => {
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
  const pickFiles = async () => addFiles(await window.desktop.pickAttachments())
  const takeFiles = async (files: File[]) => {
    const paths = files.map((f) => window.desktop.getPathForFile(f)).filter(Boolean)
    if (paths.length > 0) addFiles(await window.desktop.addAttachmentPaths(paths))
    // a pasted bitmap has no path, and is a picture
    if (paths.length < files.length) say(t('aiMindNoPictures'))
  }

  // while nobody can say whom a question is for, or the chat is not here, the edits stay marked:
  // a question that waits could be asked in another chat than the one it was sent in
  const holdsEdits = session.phase !== 'ready' || uniworkNotice.disclosure.waiting
  const sendEdits = () => {
    if (holdsEdits) return
    const entries = liveItems(resolveQueue(editor, editQueue))
    if (entries.length === 0) {
      live.current.onQueueClear?.()
      return
    }
    const how = request(buildQueueInstruction(entries))
    // words left in the box are not asked yet: their passages stay marked
    if (how !== 'composer') live.current.onQueueConsume?.(editQueue.map((item) => item.qid))
  }

  const asideRef = useRef<HTMLElement>(null)
  const { resizing, startResize } = usePanelWidth(open, asideRef)
  // under 900 px the dock overlays the document: modal dialog, composer focus, Esc, focus return
  useOverlayDock({
    rootRef: asideRef,
    open: open && !dockHidden,
    onClose: () => props.onCollapse?.(),
    label: t('aiPanelTitle'),
  })

  if (!open) {
    // a collapsed panel has no box in the page: it says that it holds something unsent
    const held = session.value.trim() !== '' || session.queue.queued.length > 0
    if (props.hideRail) return held ? <span data-ai-held="" hidden /> : null
    return (
      <button
        className="ai-rail"
        data-tip={t('appExpandAiPanel')}
        aria-label={t('appExpandAiPanel')}
        data-ai-held={held ? '' : undefined}
        onClick={props.onExpand}
      >
        <UniAiMark size={22} />
        <span className="ai-rail-text">{t('appExpandAiPanel')}</span>
      </button>
    )
  }

  const scope = selectionLabel(selectionOnly)
  const starters: readonly StringKey[] = readOnly
    ? props.docEmpty
      ? []
      : READ_ONLY_STARTER_PROMPTS
    : props.docEmpty
      ? DRAFT_STARTER_PROMPTS
      : EDIT_STARTER_PROMPTS

  return (
    <aside
      ref={asideRef}
      style={{ width: '100%' }}
      dir={lang === 'ar' || lang === 'he' ? 'rtl' : undefined}
      className={`ai-panel${resizing ? ' ai-panel-resizing' : ''}`}
    >
      <div
        className="ai-panel-resizer"
        onPointerDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('aiPanelTitle')}
      />
      <MindPanel
        session={session}
        documentName={props.documentName}
        modelBridge={MODEL_BRIDGE}
        editsDirectly={!readOnly}
        headerExtra={
          <>
            <AiPanelSideButton
              lang={lang}
              onMove={(side) => window.desktop.setAiPanelPrefs({ side })}
            />
            {props.onCollapse && (
              <button
                className="ai-header-btn ai-panel-collapse"
                onClick={props.onCollapse}
                data-tip={t('aiCollapseTitle')}
                aria-label={t('aiCollapseTitle')}
              >
                <IconSidebarCollapse size={16} />
              </button>
            )}
          </>
        }
        chips={
          scope || attachments.length > 0 ? (
            <>
              {scope && (
                <div className="ai-scope-row">
                  <span className="ai-scope-hint">
                    {scope}
                    <button
                      type="button"
                      className="ai-scope-clear"
                      onClick={() => editor.commands.setTextSelection(editor.state.selection.to)}
                      data-tip={t('aiScopeClearTitle')}
                      aria-label={t('aiScopeClearTitle')}
                    >
                      ×
                    </button>
                  </span>
                  <button
                    type="button"
                    className={`mind-pill ai-track-btn ai-scope-only-btn${selectionOnly ? ' on' : ''}`}
                    onClick={() => setSelectionOnly((v) => !v)}
                    aria-pressed={selectionOnly}
                    data-tip={`${t(selectionOnly ? 'aiScopeOnlyOnTitle' : 'aiScopeOnlyOffTitle')} · ${t('aiScopeOnlyLimit')}`}
                  >
                    <span className="ai-track-dot" aria-hidden />
                    <span className="ai-track-label">{t('aiScopeOnly')}</span>
                  </button>
                </div>
              )}
              {attachments.length > 0 && (
                <div className="ai-attachments">
                  {attachments.map((a) => (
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
                        className="ai-attachment-thumb-remove"
                        onClick={() =>
                          setAttachments((now) => now.filter((x) => x.path !== a.path))
                        }
                        data-tip={t('aiRemoveAttachmentTitle')}
                        aria-label={t('aiRemoveAttachmentTitle')}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </>
          ) : undefined
        }
        control={
          readOnly ? undefined : (
            <TrackPill
              on={trackShown}
              forced={trackForced}
              onToggle={toggleTrackChanges}
              mark={<MindTrackGlyph />}
            />
          )
        }
        onAddFile={() => void pickFiles()}
        onPasteFiles={(files) => void takeFiles(files)}
        onDropFiles={(files) => void takeFiles(files)}
        mindMapCard={(tree) => (
          <MindMapCard
            t={t}
            wheelZoom="always"
            tree={tree}
            onAsk={(label) =>
              compose(belowDraft(session.value, t('aiMindMapAskPrompt', { label })))
            }
            onJumpBlock={(index) => navigateToBlock(live.current.editor, index)}
            // a turn holds the page: nothing is put in while one runs
            onInsert={
              mayInsert() && session.stream.state.status !== 'streaming' && !session.joined
                ? (svg, size) =>
                    void insertMindMapPicture(
                      live.current.editor,
                      svg,
                      size,
                      t('aiMindMapTitle'),
                      () =>
                        aiTrackFor(
                          trackRef.current,
                          live.current.protection ?? 'none',
                          AI_REVISION_AUTHOR,
                        ),
                      mayInsert,
                    )
                : undefined
            }
          />
        )}
        below={
          <>
            {notice && <div className="ai-attach-notice">{notice}</div>}
            {writing !== null && partial === null && (
              <p className="ai-result-meta" role="status">
                {t('aiWritingDocument', { blocks: writing })}
              </p>
            )}
            {partial !== null && <PartialDraftCard blocks={partial} onDecide={decidePartial} />}
            {paused && (
              <div className="ai-edits-paused" role="status">
                {t('aiEditsPaused')}
              </div>
            )}
            <EditQueueCard
              items={editQueue}
              editor={editor}
              busy={session.queueing || holdsEdits}
              onEditInstruction={(qid, text) => props.onQueueEditInstruction?.(qid, text)}
              onRemove={(qid) => props.onQueueRemove?.(qid)}
              onDiscardAll={() => props.onQueueClear?.()}
              onSend={sendEdits}
              onFocus={(qid) => props.onQueueFocus?.(qid)}
            />
          </>
        }
        asking={
          clarify ? (
            <ClarifyCard
              t={t}
              questions={clarify}
              onSubmit={(answers) => settleClarify({ answers })}
              onSkip={() => settleClarify({ answers: '', cancelled: true })}
            />
          ) : undefined
        }
        starters={
          <div className="ai-starter-list">
            {starters.map((key) => (
              <button key={key} className="ai-starter" onClick={() => compose(t(key))}>
                {t(key)}
              </button>
            ))}
          </div>
        }
      />
    </aside>
  )
}
