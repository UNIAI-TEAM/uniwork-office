import {
  AiWorkGroup,
  AiSkillChips,
  ClarifyCard,
  useAttachmentPreviews,
  useSkillAttachments,
  SkillAttachmentDraft,
  SkillAttachmentMenu,
  type PreparedSkillMessage,
} from '@genoffice/ui'
import {
  aiUniworkText,
  isUniworkRefusalErrorKey,
  AiPanelSideButton,
  AiModelPicker,
  useCloudSignedIn,
  type AiModelPickerBridge,
  UniAiMark,
  composerNoteFor,
  useSendLeftBehind,
  useTimedNotice,
  useUniworkNotice,
  type PendingSend,
  belowDraft,
  useHandedQuestion,
  useUniworkSendGate,
  type UniworkPermit,
  type HandedQuestions,
  UniworkDisclosureShort,
  useOverlayDock,
} from '@genoffice/ui'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import '@genoffice/ui/ai-uniwork-composer.css'
import {
  AgentLoop,
  composeSkills,
  createImageUrlRegistry,
  droppedCallsOfNotes,
  endsQuietly,
  getEntryResultChipView,
  isTurnEnded,
  noticePatch,
  panelLiveAnnouncement as computePanelLiveAnnouncement,
  singleShortcutHint,
  uniworkErrorLineText,
  type AgentImage,
  type PanelNote,
  type ToolDisplay,
} from '@genoffice/agent-core'
import type {
  UniworkCloudStatusBridge,
  UniworkCloudStatusSnapshot,
} from '@genoffice/electron-utils/uniwork-cloud-status'

function readUniworkCloudStatus(): UniworkCloudStatusBridge | undefined {
  return (window as Window & { uniworkCloudStatus?: UniworkCloudStatusBridge }).uniworkCloudStatus
}
import type { RenderSlide } from '@genoffice/pptx-render'
import { platform } from '../capabilities'
import type { AiSettings, AttachmentAddResult, AttachmentMeta } from '../../shared/ipc'
import { ATTACHMENT_IMAGE_EXTS } from '../../shared/ipc'
import {
  AttachmentCardIcon,
  fileImageIcon,
  formatAttachmentSize,
  SentAttachments,
  truncateCardName,
} from '@genoffice/ui'
import {
  createSlidesSkill,
  newSkillState,
  type DeckAccess,
  type SkillState,
  type ClarifyQuestion,
  type DeckProgressEvent,
} from './slides-skill'
import { EditQueueCard } from './EditQueueCard'
import { applyDeckProgress, type DeckProgressSnapshot } from './deck-progress-view'
import { createDeckAccess } from './deck-access'
import { DeckProgressCard } from './DeckProgressCard'
import { usePanelResize } from './use-panel-resize'
import {
  buildPageInstruction,
  groupByPage,
  resolveQueue,
  type EditQueueItem,
  SKIP_REASON_KEY,
} from './edit-queue'
import { createFilesSkill } from './files-skill'
import {
  DECK_TEMPLATES,
  buildGalleryGenerateMessages,
  deckTemplateDesc,
  deckTemplateLabel,
} from './deck-templates'
import { createElectronTransport } from './transport'
import { isQcEnabled, mergeQcPages, qcSlidePage, QC_MAX_PAGES } from './slide-qc'
import { useI18n, t as tGlobal, aiLangDirective, getLang, type TFunc } from '../i18n/locale'
import {
  AiErrorAction,
  AiComposer,
  AiQueueStrip,
  MindPlusGlyph,
  AI_QUEUE_LABELS,
  AiScopeQuote,
  AiUsageChip,
  Markdown,
  useAiModelNeedHint,
  addTokenUsage,
  uniworkErrorForEntry,
  useChatRunQueue,
  clearSentText,
  withoutSentFiles,
  type AiScopeQuoteData,
  type AiTokenUsageView,
} from '@genoffice/ui'
import { IconNewChat, IconSidebarCollapseLeft } from '../components/icons'
import { cap } from '../capabilities'

const readAttachmentPreview = (path: string) => window.desktop.readAttachmentImage(path)

interface ToolActivity {
  name: string
  summary: string
  /** still executing: rendered as a spinner chip, replaced in place when the tool finishes */
  running?: boolean
  isError?: boolean
  /** Full tool output (truncated to 2000 chars) */
  output?: string
  /**
   * Side-channel display data: structured UI data filled by tools, not in LLM context.
   * Takes priority over name-based inference.
   */
  display?: ToolDisplay
}

/** Max stored chars of tool output (UI-side truncation, doesn't affect what the LLM receives) */
const TOOL_OUTPUT_MAX_CHARS = 2000

/** Clipboard bitmap MIME → attachment extension (matches ATTACHMENT_IMAGE_EXTS) */
const PASTE_MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/** Cap on tool args/output persisted to the transcript (the store layer has another 16k truncation fallback) */
const PERSIST_TOOL_FIELD_MAX = 16_000

/** Tool args → JSON string (truncated; returns undefined on serialization failure, doesn't block persistence) */
function safeJsonInput(input: unknown): string | undefined {
  try {
    const s = JSON.stringify(input)
    return s && s !== '{}' ? s.slice(0, PERSIST_TOOL_FIELD_MAX) : undefined
  } catch {
    return undefined
  }
}

interface ChatEntry {
  skills?: string[]
  role: 'user' | 'assistant'
  text: string
  error?: string
  /** the S9 key the transport chose for `error` (UniWork AI); absent for any other failure */
  errorKey?: string
  streaming?: boolean
  tools?: ToolActivity[]
  /** Generation progress card (only one per turn, replaced in real time) */
  deckProgress?: DeckProgressSnapshot
  /** Main-process rollback point for this turn's deck edits — rendered as an inline roll-back action */
  snapshotId?: number
  /** attachments consumed from the composer by this user message (read-only echo chips) */
  attachments?: AttachmentMeta[]
  /** the selection this user message targeted, frozen at send */
  scope?: AiScopeQuoteData
  /** UniWork AI: the transport is waiting out a Retry-After; the run goes on, Stop is the only action */
  waitLine?: string | undefined
  /** UniWork AI: restarted conversation / provider boundary / dropped call, shown above the answer */
  notes?: PanelNote[] | undefined
  stopped?: boolean | undefined
  /** the turn streamed real text before it ended (a stop filler is not text) */
  streamedText?: boolean | undefined
  /** tokens the provider billed for this reply, summed across its turns (absent when unreported) */
  usage?: AiTokenUsageView
}

/** Empty deck → generation starters; deck with content → polish starters */
const starterPrompts = (t: TFunc, deckEmpty: boolean): string[] =>
  deckEmpty
    ? [t('aiStarterGenReport'), t('aiStarterGenLaunch'), t('aiStarterGenTraining')]
    : [t('aiStarterPolishTitle'), t('aiStarterTighten'), t('aiStarterProofread')]

export interface AiPanelProps {
  slides: RenderSlide[]
  current: number
  selectedIds: string[]
  /** no slide carries real content yet — the empty-state copy offers generation instead of polish */
  deckEmpty?: boolean
  applySlide: (slideIndex: number, updated: RenderSlide) => void
  applyDeck: (slides: RenderSlide[], goTo?: number) => void
  fitWidthPx: number
  settings: AiSettings
  /** Preset instruction pushed from the ribbon/start screen; sent immediately when autoRun. When displayText exists the chat bubble shows only it while the full text still goes to the model.
      attachments are local files added in the start-screen input, taking effect with the first message. */
  preset?: {
    text: string
    nonce: number
    autoRun?: boolean
    displayText?: string
    attachments?: AttachmentMeta[]
    scope?: AiScopeQuoteData
    /** a web host's job: it runs only while the panel is on UniWork AI (read when it would run) */
    uniworkOnly?: boolean
    /** the start's question lets the panel open first */
    delayMs?: number
  } | null
  /** App's line of handed-over questions; this panel only says when each is run */
  handed?: { current: HandedQuestions<NonNullable<AiPanelProps['preset']>> }
  /** false while the window still loads its deck */
  presetReady?: boolean
  /** false shows only the collapsed rail; the component stays mounted so panel state survives */
  open?: boolean
  /** the dock is hidden by the frame (slideshow / presenter view): it is not an active dialog, whatever `open` says */
  dockHidden?: boolean
  /** a view without the panel is shown: what waits in the queue does not start unseen */
  viewAway?: boolean
  /** expand from the collapsed rail */
  onExpand?: () => void
  onCollapse?: () => void
  /** Visible rollback action; uses the same main-process history as Cmd/Ctrl+Z. */
  onUndo?: () => void
  /** Callback to update the path after AI generation lands on disk (title bar sync) */
  onPathChange?: (path: string) => void
  /** Flush pending editor state (e.g. the speaker-notes draft) right before an AI run edits the deck, so a stale draft cannot overwrite what the run writes */
  onBeforeRun?: () => Promise<void> | void
  /** Generation progress callback (for the canvas top progress bar) */
  onDeckProgress?: (event: DeckProgressEvent | null) => void
  /** Absolute path of the currently open file (for chat history persistence) */
  currentFilePath?: string | null
  /** Pending element-scoped edits; owned by App, which also holds selection/navigation */
  /** false after an account change: the saved transcript of the file is the first account's */
  restoreHistory?: boolean
  editQueue?: EditQueueItem[]
  onQueueEditInstruction?: (key: string, instruction: string) => void
  onQueueRemove?: (key: string) => void
  onQueueClear?: () => void
  /** Jump to the item's page and select its elements */
  onQueueFocus?: (key: string) => void
  /** Drop the items a submission finished with (successful and unrunnable alike) */
  onQueueConsume?: (keys: string[]) => void
  /** view-only UniWork deck: the agent only gets read-only tools, edit-only composer affordances are gone */
  readOnly?: boolean
}

/** Some locales already end the label with an ellipsis — normalize to exactly one. */
function withEllipsis(label: string): string {
  return `${label.replace(/(?:…|\.{3})+$/u, '')}…`
}

/** Two-phase waiting→thinking indicator (mirrors AiTypingIndicator in packages/ui):
 *  grow/shrink blue dots first, then after ~1.2s only the shimmering "Thinking…" text — never both at once. */
function AiTypingIndicator({ label }: { readonly label: string }) {
  const [elapsed, setElapsed] = useState(0)
  const [showLabel, setShowLabel] = useState(false)

  useEffect(() => {
    const phase = setTimeout(() => setShowLabel(true), 1200)
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000)
    return () => {
      clearTimeout(phase)
      clearInterval(timer)
    }
  }, [])

  return (
    <span className="ai-typing" aria-label={label}>
      {showLabel ? (
        <span className="ai-typing-label">
          {withEllipsis(label)}
          {elapsed >= 3 && (
            <span className="ai-typing-elapsed" aria-hidden>{` · ${elapsed}s`}</span>
          )}
        </span>
      ) : (
        <span className="ai-typing-dots" aria-hidden>
          <span className="ai-typing-dot-slot">
            <span className="ai-typing-dot-grow" />
          </span>
          <span className="ai-typing-dot-slot">
            <span className="ai-typing-dot-shrink" />
          </span>
        </span>
      )}
    </span>
  )
}

// A persisted width used to be restored here; drop the stale key so old
// (possibly bug-shrunken) values never come back
localStorage.removeItem('slides-ai-panel-width')

/** the model chip's "Details" (one function: the picker keys an effect on its identity) */
const openDesktopModelSettings = () => window.slidesApi.openAiModelSettings().catch(() => {})

export const MODEL_BRIDGE: AiModelPickerBridge = {
  getSettings: () => window.slidesApi.getAiSettings(),
  onSettingsChanged: (handler) => window.slidesApi.onAiSettingsChanged(handler),
  // the chip's "Details" opens the desktop account settings; a web frame has none to open
  get openModelSettings() {
    return platform() === 'web' ? undefined : openDesktopModelSettings
  },
}

export function AiPanel({
  slides,
  current,
  selectedIds,
  deckEmpty,
  applySlide,
  applyDeck,
  fitWidthPx,
  settings,
  preset,
  handed,
  presetReady,
  open = true,
  dockHidden = false,
  viewAway = false,
  onExpand,
  onCollapse,
  onPathChange,
  onBeforeRun,
  onDeckProgress,
  currentFilePath,
  restoreHistory = true,
  editQueue,
  onQueueEditInstruction,
  onQueueRemove,
  onQueueClear,
  onQueueFocus,
  onQueueConsume,
  readOnly = false,
}: AiPanelProps) {
  const { t, lang } = useI18n()
  // Panel chrome follows the UI language; message text follows its own content (dir=auto below)
  const isRtl = lang === 'ar' || lang === 'he'
  const [input, setInput] = useState('')
  /** Built-in gallery template selected on an empty deck (cleared after a successful send). */
  const [galleryTemplateId, setGalleryTemplateId] = useState<string | null>(null)
  // UniWork AI not offered here: send stays off and the hint says why, as in AiComposer
  const needModelHint = useAiModelNeedHint()
  // read by a queue submission between its pages, after the click's own render
  const needModelHintRef = useRef(needModelHint)
  needModelHintRef.current = needModelHint
  // the panel's own composer gates Send on the UniWork disclosure and on a UniWork composer note
  // (both set below, once the ack hook has run). Every send entry honours the same gate: the queue
  // pump reads the flag silently, and runWith (presets, retry, continue, start screen) refuses
  // through the function, which announces and focuses the disclosure as Send does
  const uniworkSendBlockedRef = useRef(false)
  const refuseUniworkSendRef = useRef<() => boolean>(() => false)
  /** only its permit: what Send was pressed for, asked again as a run starts */
  const permitGate = useUniworkSendGate()
  const skillAttachments = useSkillAttachments({
    api: () => window.slidesApi,
    enabled: platform() !== 'web',
    scopeKey: currentFilePath,
    canSend: () =>
      !runBusy &&
      needModelHint === null &&
      !!loopRef.current &&
      !loopRef.current.busy &&
      !refuseUniworkSendRef.current(),
    permit: () => permitGate.permit(),
  })
  const runSkillsRef = useRef<PreparedSkillMessage | null>(null)
  const [runBusy, setBusy] = useState(false)
  const busy = runBusy || skillAttachments.preparing
  /** messages queued while a reply runs; the pump re-runs them through runWith on settle */
  const msgQueue = useChatRunQueue<{
    attachments: AttachmentMeta[]
    scope: AiScopeQuoteData | undefined
  }>({
    busy,
    gate: permitGate,
    submit: (text, meta) => {
      // the QC pass edits the deck with busy=false: refuse and let the pump retry
      if (viewAway || needModelHint !== null || sendTaken()) return false
      if (uniworkSendBlockedRef.current) return false
      const loop = loopRef.current
      if (!loop || loop.busy) return false
      return runWith(text, text, { attachments: meta.attachments, scope: meta.scope })
    },
  })
  const [chat, setChat] = useState<ChatEntry[]>([])
  /** Past conversation restored from JSONL (read-only transcript, not fed to the model) */
  const [historicChat, setHistoricChat] = useState<ChatEntry[]>([])
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([])
  const [attachNotice, setAttachNotice] = useTimedNotice()
  const attachmentPreviews = useAttachmentPreviews({
    attachments,
    chat,
    history: historicChat,
    imageExtensions: ATTACHMENT_IMAGE_EXTS,
    readImage: readAttachmentPreview,
  })
  /** Attachments consumed by earlier sends this session: sending clears the composer, but the
      files skill must keep reading them mid-run and in follow-up turns. Deduped by path
      against the live composer list. */
  const sentAttachmentsRef = useRef<AttachmentMeta[]>([])
  /** paints the strip's scrollbar thumb while the user scrolls it (cleared 800ms after the last event) */
  const attachScrollFadeRef = useRef(0)
  const onAttachmentsScroll = (e: React.UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget
    el.classList.add('is-scrolling')
    window.clearTimeout(attachScrollFadeRef.current)
    attachScrollFadeRef.current = window.setTimeout(() => el.classList.remove('is-scrolling'), 800)
  }
  const [dragOver, setDragOver] = useState(false)
  const asideRef = useRef<HTMLElement>(null)
  // under 900 px the dock overlays the document: modal dialog, composer focus, Esc, focus return
  useOverlayDock({
    rootRef: asideRef,
    open: open && !dockHidden,
    onClose: () => onCollapse?.(),
    label: t('aiPanelTitle'),
  })

  const { resizing, startResize } = usePanelResize(open, asideRef)

  /* Answered clarify receipts (answered-state card): view-only record, not chat data */
  const [clarifyAnswers, setClarifyAnswers] = useState<
    Array<{ afterIdx: number; qa: Array<{ q: string; a: string }> }>
  >([])
  const logRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  /** Stop following once the user scrolls up; re-attach when near the bottom */
  const stickToBottomRef = useRef(true)
  /** Current chat's projectId/chatId, set after resolve succeeds */
  const chatRefIds = useRef<{ projectId: string; chatId: string } | null>(null)

  // The loop instance survives across renders; closures read refs for the latest state
  const slidesRef = useRef(slides)
  slidesRef.current = slides
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly
  const currentRef = useRef(current)
  currentRef.current = current
  const selectedRef = useRef(selectedIds)
  selectedRef.current = selectedIds
  const applySlideRef = useRef(applySlide)
  applySlideRef.current = applySlide
  const applyDeckRef = useRef(applyDeck)
  applyDeckRef.current = applyDeck
  const onBeforeRunRef = useRef(onBeforeRun)
  onBeforeRunRef.current = onBeforeRun
  const onPathChangeRef = useRef(onPathChange)
  onPathChangeRef.current = onPathChange
  const onDeckProgressRef = useRef(onDeckProgress)
  onDeckProgressRef.current = onDeckProgress
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  /** gsk login state for the cloud-tools gate (refreshed on mount and window focus) */
  const { loggedInRef: gskLoggedInRef } = useCloudSignedIn(
    () => window.slidesApi?.aiGskStatus(),
    open,
  )
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  /** attachments of the last turn that started — retry resends the same set */
  const lastAttachmentsRef = useRef<AttachmentMeta[]>([])
  /** the scope quote of the last turn that started, so a retry reuses it instead of re-reading the live selection */
  const lastScopeRef = useRef<AiScopeQuoteData | undefined>(undefined)
  // Paths of text attachments already read via read_attachment — generate_deck refuses to run
  // while any current text attachment is still unread
  const readAttachmentPathsRef = useRef<Set<string>>(new Set())

  const instructionRef = useRef('')
  const lastInstructionRef = useRef('')
  /** Paired with lastInstructionRef: keeps the bubble showing only the user's request on retries */
  const lastDisplayTextRef = useRef<string | undefined>(undefined)
  /** Mirror of the last turn's (the final reply's turn) tool activity — used when persisting the assistant message,
      avoiding side effects inside the setState updater (StrictMode double-invokes updaters, duplicating history writes) */
  const lastTurnToolsRef = useRef<ToolActivity[]>([])
  /** Tool activity of the whole run (with args/output, accumulated across turns) — for full transcript persistence */
  const runToolsRef = useRef<
    Array<{ name: string; summary: string; isError?: boolean; input?: string; output?: string }>
  >([])
  /** Last streamed text of the current turn: the only copy left when a run dies before onDone */
  const streamedTextRef = useRef('')
  /** tokens billed so far in the in-flight run (summed across turns) */
  const runUsageRef = useRef<AiTokenUsageView | undefined>(undefined)
  /** tokens billed across the panel's session (the composer chip) */
  const [sessionUsage, setSessionUsage] = useState<AiTokenUsageView | undefined>(undefined)

  // ── Chat history persistence ──────────────────────────────────────────────
  /** Resolve chatId and load history on first mount (AiPanel resets by key; no need to watch currentFilePath changes) */
  useEffect(() => {
    const api = (window as Window & { projectApi?: typeof window.projectApi }).projectApi
    if (!api) return
    const tempChatId = `unsaved-${Date.now()}`
    void api
      .resolveChat({ filePath: currentFilePath ?? null, tempChatId })
      .then((ids) => {
        chatRefIds.current = ids
        return restoreHistory
          ? api.loadChat({ projectId: ids.projectId, chatId: ids.chatId, limit: 200 })
          : []
      })
      .then((msgs) => {
        if (msgs.length === 0) return
        setHistoricChat(
          msgs.map((m) => ({
            role: m.role,
            text: m.text,
            tools: m.tools?.map((t) => ({
              name: t.name,
              summary: t.summary,
              isError: t.isError,
              output: t.output ? t.output.slice(0, TOOL_OUTPUT_MAX_CHARS) : undefined,
            })),
            // stored metadata only: no thumbnail read for history, the chips render name/size
            attachments: m.attachments
              ?.filter((a) => a.path)
              .map((a) => ({
                name: a.name,
                path: a.path ?? '',
                ext: a.ext ?? '',
                sizeBytes: a.sizeBytes ?? 0,
              })),
            ...(m.scope ? { scope: m.scope } : {}),
          })),
        )
        // Restore model context: follow-ups after reopening a file continue the earlier conversation (only when the loop is idle with no history)
        loopRef.current?.restore(
          permitGate.conversation.restored(msgs).map((m) => ({ role: m.role, text: m.text })),
        )
      })
      .catch(() => {
        /* History load failures are silent */
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** After an unsaved draft lands and gets a real path, bind the unsaved-* history to that file (recoverable by path on reopen) */
  useEffect(() => {
    const ids = chatRefIds.current
    const api = (window as Window & { projectApi?: typeof window.projectApi }).projectApi
    if (!api || !ids || !currentFilePath || !ids.chatId.startsWith('unsaved-')) return
    void api
      .rebindChat({
        projectId: ids.projectId,
        tempChatId: ids.chatId,
        newFilePath: currentFilePath,
      })
      .then((r) => {
        if (r?.chatId) chatRefIds.current = r
      })
      .catch(() => {
        /* Silent */
      })
  }, [currentFilePath])

  /** Persist one message (fails silently). tools include args/output (truncated by the store layer); attachments store metadata only. */
  const persistMessage = (
    role: 'user' | 'assistant',
    text: string,
    tools?: Array<{
      name: string
      summary: string
      isError?: boolean
      input?: string
      output?: string
    }>,
    attachments?: AttachmentMeta[],
    scope?: AiScopeQuoteData,
  ) => {
    const ids = chatRefIds.current
    const api = (window as Window & { projectApi?: typeof window.projectApi }).projectApi
    if (!ids || !api) return
    void api
      .appendChat({
        projectId: ids.projectId,
        chatId: ids.chatId,
        role,
        text,
        ...(tools && tools.length > 0 ? { tools } : {}),
        ...(attachments && attachments.length > 0
          ? {
              attachments: attachments.map((a) => ({
                name: a.name,
                path: a.path,
                ext: a.ext,
                sizeBytes: a.sizeBytes,
              })),
            }
          : {}),
        ...(scope ? { scope } : {}),
        ...permitGate.conversation.sign(role),
      })
      .catch(() => {
        /* Silent */
      })
  }

  /**
   * Record a run that ended without a usable reply. Deliberately not the chat
   * history: agent-core rolls a failed turn out of the model context, so storing
   * it there would feed it straight back on the next reopen.
   */
  const logRunFailure = (kind: 'error' | 'stopped', error?: string) => {
    void window.slidesApi
      .aiLogRunFailure({
        kind,
        instruction: instructionRef.current,
        streamed: streamedTextRef.current,
        ...(error ? { error } : {}),
        ...(runToolsRef.current.length > 0
          ? { tools: runToolsRef.current.map((tl) => tl.name) }
          : {}),
        ...(runStartedAtRef.current > 0
          ? { durationMs: Date.now() - runStartedAtRef.current }
          : {}),
      })
      .catch(() => {
        /* Diagnostics are best-effort */
      })
  }

  // Resolved when the user submits/cancels; the AI takes the answer and continues.
  const [activeClarify, setActiveClarify] = useState<ClarifyQuestion[] | null>(null)
  const clarifyResolverRef = useRef<((r: { answers: string; cancelled?: boolean }) => void) | null>(
    null,
  )

  /** Synchronous re-entry guard between runWith trigger and loop.run (see the comment inside runWith) */
  const runStartingRef = useRef(false)
  /**
   * Resolves the in-flight queue page run: AgentLoop reports completion through
   * events rather than a promise, so onDone/onError hand the outcome back here.
   */
  const queueRunResolverRef = useRef<((ok: boolean) => void) | null>(null)
  /** Pages landed by this run's generation calls, pending the post-generation layout QC pass */
  const qcPagesRef = useRef<number[]>([])
  const qcAbortRef = useRef<AbortController | null>(null)
  const qcRunningRef = useRef(false)
  /** Latest runQcPass closure; the loop's onDone (built once) calls through this ref */
  const runQcPassRef = useRef<() => Promise<void>>(() => Promise.resolve())
  /** the permission of the run going on: the check of the pages it makes asks the same one */
  const runPermitRef = useRef<() => UniworkPermit>(() => 'same')
  /** DeckAccess reused by the QC pass (same executors as the main loop's slides skill) */
  const accessRef = useRef<DeckAccess | null>(null)
  /** Wall-clock start of the current run, drives the elapsed badge */
  const runStartedAtRef = useRef(0)
  /**
   * The conversation on screen: a new one is a new object, which holds what the tools remember of
   * it. What a turn starts (pages, history batch, layout check, queue page) keeps the one it was
   * started in, and compares after every wait, before it writes.
   */
  const conversationRef = useRef<SkillState>(newSkillState())
  /** the conversation the open history batch is for; null while none is open */
  const historyBatchRef = useRef<SkillState | null>(null)
  /** pages on their way into the deck: a batch closes after them, and the next one opens after it */
  const deckWritesRef = useRef(new Set<Promise<unknown>>())
  const batchClosedRef = useRef<Promise<unknown>>(Promise.resolve())
  /** the conversation whose turn has ended and whose batch still closes: it gets its Undo first */
  const closingRef = useRef<SkillState | null>(null)
  /** a send is being prepared, or the turn before it is not over yet: no other one starts */
  const sendTaken = () =>
    runStartingRef.current || qcRunningRef.current || closingRef.current === conversationRef.current
  /** counts Stop: one that comes while the batch of a turn closes ends what would follow the turn */
  const stopsRef = useRef(0)
  const inputEditedSinceRunRef = useRef(false)
  /** This run's rollback batch — carried onto the QC entry when a QC pass
      follows (mid-turn segments never show the action toolbar) */
  const runSnapshotIdRef = useRef<number | null>(null)

  const patchLastAssistant = (
    patch: Partial<ChatEntry> | ((last: ChatEntry) => Partial<ChatEntry>),
  ) => {
    setChat((prev) => {
      const next = [...prev]
      const last = next[next.length - 1]
      if (!last || last.role !== 'assistant') return prev
      next[next.length - 1] = { ...last, ...(typeof patch === 'function' ? patch(last) : patch) }
      return next
    })
  }

  /** Update the last assistant message's progress card in real time (no spam; the same card updates in place). */
  const patchProgressInLastAssistant = (
    updater: (prev: DeckProgressSnapshot) => DeckProgressSnapshot,
  ) => {
    setChat((prev) => {
      const next = [...prev]
      const last = next[next.length - 1]
      if (!last || last.role !== 'assistant') return prev
      next[next.length - 1] = { ...last, deckProgress: updater(last.deckProgress ?? {}) }
      return next
    })
  }

  const openHistoryBatch = async () => {
    await batchClosedRef.current
    return window.slidesApi.beginHistoryBatch()
  }
  const finishHistoryBatch = async () => {
    const conversation = historyBatchRef.current
    if (!conversation) return
    historyBatchRef.current = null
    const end = () => window.slidesApi.endHistoryBatch()
    const writes = [...deckWritesRef.current]
    // with nothing to wait for it ends at once: the window may be going
    const closed = writes.length > 0 ? Promise.allSettled(writes).then(end) : end()
    batchClosedRef.current = closed.catch(() => undefined)
    closingRef.current = conversation
    const id = await closed.finally(() => {
      if (closingRef.current === conversation) closingRef.current = null
    })
    if (typeof id !== 'number' || conversationRef.current !== conversation) return
    runSnapshotIdRef.current = id
    patchLastAssistant({ snapshotId: id })
  }

  const rollback = async (snapshotId: number) => {
    const restored = await window.slidesApi.aiSnapshotRestore(snapshotId)
    if (!restored) {
      // Evicted from the main-process snapshot ring — retire the dead action
      setChat((prev) =>
        prev.map((e) => (e.snapshotId === snapshotId ? { ...e, snapshotId: undefined } : e)),
      )
      return
    }
    applyDeckRef.current(restored, Math.min(currentRef.current, restored.length - 1))
    // The deck rewound to before this batch, so this and every later rollback
    // point now describe discarded futures (ids are monotonic across batches)
    setChat((prev) =>
      prev.map((e) =>
        e.snapshotId != null && e.snapshotId >= snapshotId ? { ...e, snapshotId: undefined } : e,
      ),
    )
  }

  const loopRef = useRef<AgentLoop | null>(null)
  if (!loopRef.current) {
    // the chat loop's transport: under UniWork AI a generator runs in the run of its session
    const chatTransport = createElectronTransport(() => settingsRef.current)
    /** a page that is written although its turn ended is still waited for, and part of its undo */
    const intoDeck = <T,>(write: Promise<T>): Promise<T> => {
      const settled = write.finally(() => deckWritesRef.current.delete(settled))
      deckWritesRef.current.add(settled)
      return settled
    }
    const access = createDeckAccess({
      fitWidthPx,
      sessionId: chatTransport.sessionId,
      settings: () => settingsRef.current,
      signedIn: () => gskLoggedInRef.current,
      readOnly: () => readOnlyRef.current,
      slides: () => slidesRef.current,
      current: () => currentRef.current,
      // A queue run names its targets explicitly; whatever is selected on the
      // canvas right now is unrelated and would only compete with them
      selectedIds: () => (queueRunResolverRef.current ? [] : selectedRef.current),
      applySlide: (i, updated) => applySlideRef.current(i, updated),
      applyDeck: (all, goTo) => applyDeckRef.current(all, goTo),
      pathChanged: (path) => onPathChangeRef.current?.(path),
      intoDeck,
      landing: () => {
        const conversation = conversationRef.current
        return (mode, landed) => {
          if (conversationRef.current === conversation)
            qcPagesRef.current = mergeQcPages(qcPagesRef.current, mode, landed)
        }
      },
      askClarification: (questions) =>
        new Promise((resolve) => {
          clarifyResolverRef.current = resolve
          setActiveClarify(questions)
        }),
      // the canvas top progress bar, and the progress card in the chat stream (replaced in
      // place, no new message)
      progress: (event) => {
        onDeckProgressRef.current?.(event)
        patchProgressInLastAssistant((prev) => applyDeckProgress(prev, event))
      },
      imageUrls: createImageUrlRegistry({
        enforce: () => true,
        attachments: () =>
          lastAttachmentsRef.current
            .filter((a) => ATTACHMENT_IMAGE_EXTS.has(a.ext))
            .map((a) => a.path),
      }),
      chatFiles: () => sentAttachmentsRef.current,
      readPaths: () => readAttachmentPathsRef.current,
    })
    accessRef.current = access
    loopRef.current = new AgentLoop({
      transport: chatTransport,
      systemSuffix: aiLangDirective,
      skill: composeSkills('slides+files', '', [
        createSlidesSkill(access, () => conversationRef.current),
        createFilesSkill(
          () => sentAttachmentsRef.current,
          (path) => readAttachmentPathsRef.current.add(path),
        ),
      ]),
      events: {
        onText: (text) => {
          streamedTextRef.current = text
          patchLastAssistant({ text, waitLine: undefined })
        },
        // module-level getLang: the loop is created once, the component's lang would go stale
        onNotice: (notice) => {
          // the question was not sent: it goes back into the composer for the user to send again
          if (notice.kind === 'conversation-restarted') {
            runSkillsRef.current?.restore()
            giveBackWords((current, words) => current || words)
          }
          patchLastAssistant(
            (last) =>
              noticePatch(
                last,
                notice,
                (key, params) => aiUniworkText(getLang(), key, params),
                'Slides',
              ) ?? {},
          )
        },
        onToolStart: (call) => {
          // Live "running" chip: replaced in place by onToolExecuted
          const activity: ToolActivity = {
            name: call.name,
            summary: call.name.replace(/[_-]+/g, ' '),
            running: true,
          }
          patchLastAssistant((last) => ({ tools: [...(last.tools ?? []), activity] }))
        },
        onToolExecuted: ({ call, execution }) => {
          const activity: ToolActivity = {
            name: call.name,
            summary: execution.summary,
            isError: execution.isError,
            output: execution.output ? execution.output.slice(0, TOOL_OUTPUT_MAX_CHARS) : undefined,
            // Side channel: display comes from tools, not into LLM context, UI only
            display: execution.display,
          }
          lastTurnToolsRef.current.push(activity)
          if (!execution.display) {
            runToolsRef.current.push({
              name: call.name,
              summary: execution.summary,
              isError: execution.isError,
              input: safeJsonInput(call.input),
              output: execution.output
                ? execution.output.slice(0, PERSIST_TOOL_FIELD_MAX)
                : undefined,
            })
          }
          patchLastAssistant((last) => {
            // Swap out the running placeholder pushed by onToolStart (parse-fail calls have none)
            const tools = [...(last.tools ?? [])]
            if (tools.at(-1)?.running) tools.pop()
            return { tools: [...tools, activity] }
          })
        },
        onTurnEnd: () => {
          lastTurnToolsRef.current = []
          patchLastAssistant({ streaming: false, waitLine: undefined })
          setChat((prev) => [...prev, { role: 'assistant', text: '', streaming: true }])
        },
        onUsage: (usage) => {
          runUsageRef.current = addTokenUsage(runUsageRef.current, usage)
          setSessionUsage((prev) => addTokenUsage(prev, usage))
          patchLastAssistant({ usage: runUsageRef.current })
        },
        onDone: ({ text, cancelled, turnLimit, truncated }) => {
          const baseText = turnLimit
            ? [text, tGlobal('aiTurnLimit')].filter(Boolean).join('\n\n')
            : text || (cancelled ? tGlobal('aiStoppedNote') : '')
          const finalText = truncated
            ? [baseText, tGlobal('aiTruncatedNote')].filter(Boolean).join('\n\n')
            : baseText
          const ranTools = runToolsRef.current.length > 0
          setChat((prev) => {
            const next = [...prev]
            const last = next.at(-1)
            if (!last || last.role !== 'assistant') return prev
            // Tool-heavy runs often end with an empty closing turn. Earlier
            // bubbles already show the executed work — drop the empty trailing
            // bubble instead of mislabeling the whole run as "no content".
            if (
              !finalText &&
              !last.text &&
              !last.tools?.length &&
              !last.notes?.length &&
              ranTools
            ) {
              next.pop()
              return next
            }
            next[next.length - 1] = {
              ...last,
              streaming: false,
              stopped: cancelled,
              streamedText: Boolean(text?.trim()),
              waitLine: undefined,
              // a restarted conversation or UniWork AI being off ends the turn on purpose: the note is the whole reply
              text:
                finalText ||
                (last.tools?.length || endsQuietly(last.notes)
                  ? last.text
                  : tGlobal('aiNoResponse')),
              // A stop mid-tool can leave a running placeholder behind — drop it
              tools: last.tools?.filter((tl) => !tl.running),
            }
            return next
          })
          const resolveQueueRun = queueRunResolverRef.current
          queueRunResolverRef.current = null
          const conversation = conversationRef.current
          const stops = stopsRef.current
          void finishHistoryBatch().finally(() => {
            // After the batch closes, so the next queued page opens a fresh one
            resolveQueueRun?.(!cancelled)
            if (conversationRef.current !== conversation) return
            setBusy(false)
            // Post-generation layout QC: only after a completed run that landed generated pages
            if (cancelled || stopsRef.current !== stops) qcPagesRef.current = []
            else if (qcPagesRef.current.length > 0) void runQcPassRef.current()
          })
          // Persist the assistant message (deckProgress not stored; tools store the whole run's full activity) —
          // side effects outside the updater (StrictMode double-invokes updaters, duplicating history writes)
          if (!cancelled && (finalText || runToolsRef.current.length > 0)) {
            persistMessage('assistant', finalText, runToolsRef.current)
          }
          // A stop with nothing streamed is just the user changing their mind; a stop
          // over half-written output is the case worth keeping (runaway repetition)
          if (cancelled && streamedTextRef.current) logRunFailure('stopped')
        },
        onError: (error, errorKey) => {
          logRunFailure('error', error)
          qcPagesRef.current = []
          // a refused question (too long, rejected) was not answered: it goes back into the composer
          // to be shortened or fixed, as the message says
          if (isUniworkRefusalErrorKey(errorKey)) {
            runSkillsRef.current?.restore()
            giveBackWords((current, words) => current || words)
          }
          setChat((prev) => {
            const next = [...prev]
            const last = next.at(-1)
            if (last?.role === 'assistant') {
              next[next.length - 1] = {
                ...last,
                streaming: false,
                errorKey,
                waitLine: undefined,
                error,
                tools: last.tools?.filter((tl) => !tl.running),
              }
            }
            return next
          })
          const resolveQueueRun = queueRunResolverRef.current
          queueRunResolverRef.current = null
          const conversation = conversationRef.current
          void finishHistoryBatch().finally(() => {
            resolveQueueRun?.(false)
            if (conversationRef.current === conversation) setBusy(false)
          })
        },
      },
    })
  }

  /** what goes with a conversation; the last `keep` entries stay */
  const leaveConversation = (keep: number) => {
    loopRef.current?.reset()
    setChat((prev) => prev.slice(prev.length - keep))
    // Same as docs (#195): the restored transcript is painted above the live
    // turn, so it must clear too — otherwise the old conversation survives.
    setHistoricChat([])
    // Answered clarifications are transcript too: they render under their
    // original message index, so stale entries would re-attach to unrelated
    // new messages after an index collision.
    setClarifyAnswers([])
    sentAttachmentsRef.current = []
    readAttachmentPathsRef.current.clear()
    conversationRef.current = newSkillState()
  }

  interface Turn {
    readonly instruction: string
    /** saves the question, once it is one of the conversation on screen */
    readonly save: () => void
    readonly displayText?: string | undefined
    readonly files: AttachmentMeta[]
    readonly scope?: AiScopeQuoteData | undefined
    /** what the box held for it: a gallery send holds the topic, not the instruction */
    readonly box: { readonly words: string; readonly template: string | null }
  }
  /** a question stays on screen with its reply; the first one for another organization does so alone */
  const beginConversation = () =>
    permitGate.conversation.begin(() => {
      dropHandedQuestions(true)
      leaveConversation(2)
    })
  /** what Retry sends: a turn that started, or whose start failed */
  const keepForRetry = (turn: Turn) => {
    lastAttachmentsRef.current = turn.files
    lastScopeRef.current = turn.scope
    instructionRef.current = turn.instruction
    lastInstructionRef.current = turn.instruction
    lastDisplayTextRef.current = turn.displayText
    sentWordsRef.current = turn.box
  }
  /**
   * A turn starts, here and nowhere else: right before loop.run, after the last comparison. What
   * Mind may read and what Retry sends belong to turns that started.
   */
  const startTurn = (turn: Turn, permit: () => UniworkPermit) => {
    sendRef.current = null
    runPermitRef.current = permit
    beginConversation()
    // its batch was opened while the conversation before it was still on screen
    if (historyBatchRef.current) historyBatchRef.current = conversationRef.current
    turn.save()
    keepForRetry(turn)
    const seen = new Set(sentAttachmentsRef.current.map((a) => a.path))
    sentAttachmentsRef.current = [
      ...sentAttachmentsRef.current,
      ...turn.files.filter((a) => !seen.has(a.path)),
    ]
  }

  const notice = useUniworkNotice<UniworkCloudStatusSnapshot>(window.slidesApi, currentFilePath)
  const cloudSnapshot = notice.status

  const dropHandedQuestions = useHandedQuestion({
    question: preset,
    store: handed,
    notice,
    ready: presetReady,
    delayMs: (first) => first.delayMs,
    take: (preset, { held, mayRun }) => {
      // Files from the start screen leave with the preset; the box keeps its own.
      const files = preset.attachments?.length ? preset.attachments : undefined
      // a preset that does not run waits in the composer, word for word (below a draft if it was
      // held) and with its files; the composer takes focus once the chat pane shows, unless a
      // refusal moved it to the UniWork AI disclosure (acknowledge first)
      const toComposer = (refused: boolean) => {
        if (files) {
          const seen = new Set(attachmentsRef.current.map((a) => a.path))
          const merged = [...attachmentsRef.current, ...files.filter((a) => !seen.has(a.path))]
          attachmentsRef.current = merged
          setAttachments(merged)
        }
        setInput((draft) => (held || refused ? belowDraft(draft, preset.text) : preset.text))
        if (!(refused && uniworkSendBlockedRef.current)) inputRef.current?.focus()
      }
      // the text goes out word for word (a host job is recognised by it, UNI-2264). One that cannot
      // run now (busy, no model yet, the UniWork AI disclosure not acknowledged) waits in the
      // composer
      if (preset.autoRun !== true) toComposer(false)
      else if (
        !mayRun ||
        !runWith(preset.text, preset.displayText, { scope: preset.scope, attachments: files })
      )
        toComposer(true)
    },
  })

  // `open` dep: re-expanding lands on messages streamed while collapsed
  useEffect(() => {
    const el = logRef.current
    // the empty state (intro and examples) reads from its top; only a conversation sticks to the bottom
    if (el?.querySelector('.ai-chat-empty')) el.scrollTo({ top: 0 })
    else if (stickToBottomRef.current) el?.scrollTo({ top: el.scrollHeight })
  }, [chat, open])

  const onLogScroll = () => {
    const el = logRef.current
    if (!el) return
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }

  const run = () => {
    const topic = input.trim()
    if (!topic || needModelHint !== null) return
    // the files of this message are those the box holds now, not when the skills are ready
    const boxFiles = attachmentsRef.current
    if (deckEmpty && galleryTemplateId) {
      const msgs = buildGalleryGenerateMessages(galleryTemplateId, topic, lang)
      if (msgs) {
        skillAttachments.send(msgs.instruction, (prepared) => {
          const sent = runWith(msgs.instruction, msgs.displayText, {
            prepared,
            boxFiles,
            gallery: { topic, template: galleryTemplateId },
          })
          if (sent) setGalleryTemplateId(null)
          return sent
        })
        return
      }
    }
    skillAttachments.send(topic, (prepared) => runWith(topic, undefined, { prepared, boxFiles }))
  }

  /** Enter while a reply runs: the draft joins the queue above the composer */
  const enqueueDraft = () => {
    // the draft a send is still preparing is on its way already
    if (skillAttachments.isPreparing()) return
    const text = input.trim()
    if (!text) return
    // snapshot + consume the composer attachments exactly like a send does
    const attachments = attachmentsRef.current
    if (attachments.length > 0) {
      setAttachments([])
      attachmentsRef.current = []
    }
    const scope =
      selectedRef.current.length > 0
        ? {
            label: `${t('aiScopeSlide', { n: current + 1 })} · ${t('aiScopeSelection', { count: selectedRef.current.length })}`,
          }
        : undefined
    msgQueue.enqueue(text, { attachments, scope })
    setInput('')
  }

  /** Image attachments read as base64, sent multimodally with this user message (≤5MB per image, max 20; isomorphic to docs) */
  const MAX_IMAGES_PER_MESSAGE = 20
  const collectImageAttachments = async (atts: AttachmentMeta[]): Promise<AgentImage[]> => {
    const imageAtts = atts.filter((a) => ATTACHMENT_IMAGE_EXTS.has(a.ext))
    const images: AgentImage[] = []
    const failures: string[] = []
    for (const att of imageAtts.slice(0, MAX_IMAGES_PER_MESSAGE)) {
      try {
        const result = await window.desktop.readAttachmentImage(att.path)
        if (result.ok && result.base64 && result.mime) {
          images.push({ base64: result.base64, mime: result.mime })
        } else {
          failures.push(result.error ?? t('aiReadFailed', { name: att.name }))
        }
      } catch {
        failures.push(t('aiReadFailed', { name: att.name }))
      }
    }
    if (imageAtts.length > MAX_IMAGES_PER_MESSAGE) {
      failures.push(t('aiTooManyImages', { max: MAX_IMAGES_PER_MESSAGE }))
    }
    if (failures.length > 0) {
      setAttachNotice(failures.join(';'))
    }
    return images
  }

  /** what the box held for the last turn that started */
  const sentWordsRef = useRef<Turn['box']>({ words: '', template: null })
  /** the send being prepared, which Stop ends; New chat forgets it */
  const sendRef = useRef<PendingSend | null>(null)
  useSendLeftBehind(sendRef, permitGate, notice)
  /** a question was not answered: its words, and the template they were for, go back */
  const giveBackWords = (
    into: (draft: string, words: string) => string,
    { words, template } = sentWordsRef.current,
  ) => {
    setInput((draft) => into(draft, words))
    if (template) setGalleryTemplateId((chosen) => chosen ?? template)
  }

  const runWith = (
    instruction: string,
    displayText?: string,
    opts?: {
      attachments?: AttachmentMeta[]
      scope?: AiScopeQuoteData
      /** resend of the last message: quote what it quoted */
      retry?: boolean
      prepared?: PreparedSkillMessage
      /** the files the box held at Send, from a send from the box alone: nothing else may clear its
       * text or take its files */
      boxFiles?: AttachmentMeta[]
      /** a gallery send: what was typed, and for which template */
      gallery?: { topic: string; template: string }
    },
  ): boolean => {
    if (skillAttachments.isPreparing()) return false
    // starters and retry too: nothing runs until a model is chosen (the hint beside Send says so)
    if (needModelHint !== null) return false
    // ... nor until the UniWork disclosure is acknowledged and the composer note is clear
    if (refuseUniworkSendRef.current()) return false
    const loop = loopRef.current
    // runStartingRef: loop.run is called only after attachments are read asynchronously, during which loop.busy is still false,
    // so duplicate triggers must be blocked synchronously (e.g. StrictMode double-running the preset autoRun effect),
    // otherwise two sets of bubbles get pushed and the earlier assistant placeholder stays at "thinking" forever.
    // qcRunningRef: the post-generation QC pass edits the deck outside the main loop — no concurrent runs
    if (!instruction || !loop || loop.busy || sendTaken()) return false
    runSkillsRef.current = opts?.prepared ?? null
    runStartingRef.current = true
    // a retry is of the same words
    const box = opts?.retry
      ? sentWordsRef.current
      : {
          words: opts?.gallery?.topic ?? instruction,
          template: opts?.gallery?.template ?? null,
        }
    const inBox = box.words
    if (opts?.boxFiles) setInput(clearSentText(inBox))
    // A send from the box consumes the composer attachments: they ride along (echoed on the
    // bubble, images multimodal, files via the files skill) and the composer clears.
    const sentAtts = opts?.attachments ?? opts?.boxFiles ?? []
    if (!opts?.attachments && sentAtts.length > 0) {
      // the ref is read before the next render; the state takes a function, so that a file
      // landing and not yet drawn is not written over
      attachmentsRef.current = withoutSentFiles(sentAtts)(attachmentsRef.current)
      setAttachments(withoutSentFiles(sentAtts))
    }
    // words typed and not sent stay "edited": Ctrl+Z in the box must keep undoing them
    const typedSince = !!inputRef.current && clearSentText(inBox)(inputRef.current.value) !== ''
    const permit = opts?.prepared?.permit ?? permitGate.permit()
    if ((opts?.boxFiles && !typedSince) || !input) inputEditedSinceRunRef.current = false
    lastTurnToolsRef.current = []
    runToolsRef.current = []
    streamedTextRef.current = ''
    runSnapshotIdRef.current = null
    runUsageRef.current = undefined
    stickToBottomRef.current = true
    // Internal orchestration prompts (like generate_deck step notes) skip the chat bubble and go only to the model
    const shown = displayText ?? instruction
    // a composer send with elements selected is scoped to them; Send now hands its frozen targets over explicitly
    const scope = opts?.retry
      ? lastScopeRef.current
      : (opts?.scope ??
        (displayText === undefined && selectedRef.current.length > 0
          ? {
              label: `${t('aiScopeSlide', { n: current + 1 })} · ${t('aiScopeSelection', { count: selectedRef.current.length })}`,
            }
          : undefined))
    setChat((prev) => [
      // Fallback: clear leftover streaming flags on history entries, avoiding orphan "thinking" placeholders
      ...prev.map((e) => (e.role === 'assistant' && e.streaming ? { ...e, streaming: false } : e)),
      {
        role: 'user',
        text: shown,
        ...(opts?.prepared ? { skills: opts.prepared.names } : {}),
        ...(sentAtts.length > 0 ? { attachments: sentAtts } : {}),
        ...(scope ? { scope } : {}),
      },
      { role: 'assistant', text: '', streaming: true },
    ])
    runStartedAtRef.current = Date.now()
    setBusy(true)
    const turn: Turn = {
      instruction,
      // display text + attachment metadata; loop.restore rebuilds model context on file reopen
      save: () => persistMessage('user', shown, undefined, sentAtts, scope),
      displayText,
      files: sentAtts,
      scope,
      box,
    }
    const giveBack = () => {
      opts?.prepared?.restore()
      giveBackWords(belowDraft, box)
      if (sentAtts.length > 0)
        setAttachments((prev) => [
          ...prev,
          ...sentAtts.filter((a) => !prev.some((p) => p.path === a.path)),
        ])
    }
    /** every way it ends without a run, New chat and the panel's end apart: stopped, or `failure` */
    const end = (failure?: string) => {
      sendRef.current = null
      const given = permit()
      if (given === 'same' && failure !== undefined) {
        // the question stays on screen with the reason it did not run, and a Retry
        beginConversation()
        turn.save()
        keepForRetry(turn)
        patchLastAssistant({ error: failure, streaming: false })
      } else setChat((prev) => prev.slice(0, -2))
      if (given !== 'stranger') giveBack()
    }
    const send: PendingSend = {
      end,
      permit,
      keep: () => {
        beginConversation()
        turn.save()
      },
    }
    sendRef.current = send
    // stopped, a new chat, or the panel went (another account): asked after every await
    const gone = () => !mountedRef.current || sendRef.current !== send
    const conversation = conversationRef.current
    void collectImageAttachments(sentAtts)
      .then(async (images) => {
        if (gone()) {
          runStartingRef.current = false
          setBusy(false)
          return
        }
        await onBeforeRunRef.current?.()
        if (gone()) {
          runStartingRef.current = false
          setBusy(false)
          return
        }
        if (await openHistoryBatch()) historyBatchRef.current = conversation
        if (gone()) {
          await finishHistoryBatch()
          runStartingRef.current = false
          setBusy(false)
          return
        }
        // the organization or the file changed since Send: no run
        if (permit() !== 'same') {
          end()
          await finishHistoryBatch()
          runStartingRef.current = false
          setBusy(false)
          return
        }
        // Keep the starting guard through every awaited preparation stage.
        runStartingRef.current = false
        startTurn(turn, permit)
        loop.run(opts?.prepared?.instruction ?? instruction, images)
      })
      .catch(async (err) => {
        if (!gone()) end(err instanceof Error ? err.message : String(err))
        await finishHistoryBatch().catch(() => undefined)
        runStartingRef.current = false
        setBusy(false)
      })
    return true
  }

  // as Send asks: a model, the UniWork disclosure and no composer note
  const queueRefused = () => needModelHintRef.current !== null || refuseUniworkSendRef.current()

  /**
   * One page of a queue submission — runWith's bookkeeping minus the composer and the user bubble.
   * `save` comes with the first one: until it starts, the bubble of the submission goes with it.
   */
  const runQueuePage = (instruction: string, permit: () => UniworkPermit, save?: () => void) =>
    new Promise<boolean>((resolve) => {
      const loop = loopRef.current
      if (!loop || loop.busy || sendTaken() || queueRefused()) {
        resolve(false)
        return
      }
      runStartingRef.current = true
      /** stopped, changed or failed: the page stays in its queue, which is where it is sent again */
      const end = () => {
        sendRef.current = null
        setChat((prev) => prev.slice(0, save ? -2 : -1))
      }
      // no `keep`: a panel that goes finds the page in its queue again
      const send: PendingSend = { end, permit }
      sendRef.current = send
      const gone = () => !mountedRef.current || sendRef.current !== send
      const conversation = conversationRef.current
      lastTurnToolsRef.current = []
      runToolsRef.current = []
      streamedTextRef.current = ''
      runSnapshotIdRef.current = null
      runUsageRef.current = undefined
      stickToBottomRef.current = true
      setChat((prev) => [
        ...prev.map((e) =>
          e.role === 'assistant' && e.streaming ? { ...e, streaming: false } : e,
        ),
        { role: 'assistant', text: '', streaming: true },
      ])
      runStartedAtRef.current = Date.now()
      setBusy(true)
      queueRunResolverRef.current = resolve
      void Promise.resolve(onBeforeRunRef.current?.())
        .then(() => !gone() && openHistoryBatch())
        .then(async (ok) => {
          if (ok) historyBatchRef.current = conversation
          if (gone()) {
            queueRunResolverRef.current = null
            await finishHistoryBatch()
            runStartingRef.current = false
            resolve(false)
            return
          }
          // changed since the page was sent: no run, and it stays in the queue
          if (permit() !== 'same') {
            end()
            queueRunResolverRef.current = null
            await finishHistoryBatch()
            runStartingRef.current = false
            setBusy(false)
            resolve(false)
            return
          }
          runStartingRef.current = false
          startTurn(
            {
              instruction,
              save: save ?? (() => {}),
              files: [],
              box: { words: instruction, template: null },
            },
            permit,
          )
          loop.run(instruction)
        })
        .catch(async () => {
          if (!gone()) end()
          queueRunResolverRef.current = null
          await finishHistoryBatch().catch(() => undefined)
          runStartingRef.current = false
          setBusy(false)
          resolve(false)
        })
    })

  /**
   * Submit the whole queue. Anchors are resolved now, not when they were
   * queued, so deletions and page moves in between are absorbed here. Each page
   * is its own run (and its own undo batch): the agent keeps a workable turn
   * budget per page, and a failure leaves the untouched pages queued.
   */
  const sendEditQueue = async () => {
    const items = editQueue ?? []
    const loop = loopRef.current
    if (items.length === 0 || !loop || loop.busy || sendTaken()) return
    // refused: nothing is posted and nothing leaves the queue
    if (queueRefused()) return
    // one permission for the whole submission: a later page goes where the first one was sent
    const permit = permitGate.permit()
    const resolved = resolveQueue(slidesRef.current, items)
    const groups = groupByPage(resolved)
    const skipped = resolved.filter((r) => !r.ok)
    const skippedLines = skipped.map(
      (r) =>
        `${t('aiScopeSlide', { n: r.item.slideIndex + 1 })} · ${r.item.instruction} — ${t(
          SKIP_REASON_KEY[r.reason],
        )}`,
    )
    // nothing to run: nothing is posted, and the entries stay for the person to change or remove
    if (groups.length === 0) {
      setAttachNotice(skippedLines.join(';'))
      return
    }
    const runnableCount = resolved.length - skipped.length

    const lines = [
      t('aiQueueSubmitted', { count: runnableCount }),
      ...groups.flatMap((g) =>
        g.entries.map(
          (e) => `${t('aiScopeSlide', { n: g.slideIndex + 1 })} · ${e.item.instruction}`,
        ),
      ),
      ...skippedLines,
    ]
    const shown = lines.join('\n')
    stickToBottomRef.current = true
    setChat((prev) => [
      ...prev.map((e) => (e.role === 'assistant' && e.streaming ? { ...e, streaming: false } : e)),
      { role: 'user', text: shown },
    ])
    // Unrunnable entries leave the queue with the first page that starts: re-resolving them would
    // fail the same way, and the transcript already explains why
    const dropSkipped = () => {
      if (skipped.length > 0) onQueueConsume?.(skipped.map((r) => r.item.key))
    }
    let conversation = conversationRef.current
    const save = () => {
      // the first page may have begun a new one
      conversation = conversationRef.current
      persistMessage('user', shown)
      dropSkipped()
    }
    const stops = stopsRef.current
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i]!
      const ok = await runQueuePage(
        buildPageInstruction(group, groups.length, i + 1),
        permit,
        i === 0 ? save : undefined,
      )
      // stopped, failed or left for a new chat: what is still queued stays for a retry
      if (!ok || conversationRef.current !== conversation) break
      // this page is done, also when Stop came while its batch closed; the next one does not start
      onQueueConsume?.(group.entries.map((e) => e.item.key))
      if (stopsRef.current !== stops) break
    }
  }

  /**
   * Post-generation layout QC: each page landed by this run gets one focused pass in a fresh
   * AgentLoop with the inventory and the deterministic geometry evidence (UniWork AI takes no
   * screenshot in these turns). Each page's edits sit in their own history batch; if the
   * deterministic audit says the page got worse, that batch is rolled back. Progress streams
   * into one assistant chat entry.
   */
  const runQcPass = async () => {
    if (!mountedRef.current) return
    const pages = qcPagesRef.current
    qcPagesRef.current = []
    const access = accessRef.current
    const permit = runPermitRef.current
    if (pages.length === 0 || !access || qcRunningRef.current || !isQcEnabled()) return
    // the organization or the file of the run that made the pages: no loop for another one
    if (permit() !== 'same') return
    qcRunningRef.current = true
    const conversation = conversationRef.current
    const controller = new AbortController()
    qcAbortRef.current = controller
    const capped = pages.slice(0, QC_MAX_PAGES)
    const transport = createElectronTransport(() => settingsRef.current)
    const header = tGlobal('aiQcStart', { count: capped.length })
    const lines: string[] = []
    const renderEntry = () => [header, ...lines].join('\n')
    setBusy(true)
    stickToBottomRef.current = true
    // The QC entry demotes the run's reply to a mid-turn segment, whose action
    // toolbar never shows — carry its rollback point onto this entry instead
    // (settled in the finally below; runSnapshotIdRef keeps the id meanwhile)
    setChat((prev) => [
      ...prev.map((e, i) =>
        i === prev.length - 1 && e.snapshotId != null ? { ...e, snapshotId: undefined } : e,
      ),
      { role: 'assistant', text: header, streaming: true },
    ])
    // First kept QC batch — the run's own batch takes precedence (it is earlier,
    // so restoring it rewinds past the QC edits too)
    let qcSnapshotId: number | null = null
    try {
      for (const page of capped) {
        if (permit() !== 'same') controller.abort()
        if (controller.signal.aborted) break
        const batchOpened = await openHistoryBatch()
        // changed, stopped, or the panel went meanwhile
        if (permit() !== 'same' || !mountedRef.current || controller.signal.aborted) {
          if (batchOpened) await window.slidesApi.endHistoryBatch()
          controller.abort()
          break
        }
        const result = await qcSlidePage({
          access,
          transport,
          pageIndex: page,
          systemSuffix: aiLangDirective,
          signal: controller.signal,
        })
        const batchId = batchOpened ? await window.slidesApi.endHistoryBatch() : null
        if (controller.signal.aborted) break
        if (result.error) {
          // QC is optional polish. Keep provider/network details in diagnostics instead of
          // exposing a noisy raw API error in the completed generation transcript.
          console.warn(`[slides-qc] page ${page + 1} skipped:`, result.error)
          lines.push(tGlobal('aiQcPageSkipped', { n: page + 1 }))
        } else if (result.edited && result.postIssues > result.preIssues) {
          // The fix made the deterministic audit worse — undo this page's batch
          if (typeof batchId === 'number') {
            const restored = await window.slidesApi.aiSnapshotRestore(batchId)
            if (restored)
              applyDeckRef.current(restored, Math.min(currentRef.current, restored.length - 1))
            if (conversationRef.current !== conversation) break
          }
          lines.push(tGlobal('aiQcPageReverted', { n: page + 1 }))
        } else if (result.edited) {
          const summary =
            result.reply && result.reply.toUpperCase() !== 'OK'
              ? result.reply
              : tGlobal('aiQcPageFixedDefault')
          lines.push(tGlobal('aiQcPageFixed', { n: page + 1, summary }))
          if (typeof batchId === 'number' && qcSnapshotId == null) qcSnapshotId = batchId
        } else {
          lines.push(tGlobal('aiQcPageOk', { n: page + 1 }))
        }
        patchLastAssistant({ text: renderEntry() })
      }
      if (pages.length > capped.length) {
        lines.push(tGlobal('aiQcCapped', { count: pages.length - capped.length }))
      }
      if (controller.signal.aborted) lines.push(tGlobal('aiQcStopped'))
    } finally {
      qcRunningRef.current = false
      qcAbortRef.current = null
      // New chat ended it: that conversation has nothing of these pages
      if (conversationRef.current === conversation) {
        const finalText = renderEntry()
        patchLastAssistant({
          streaming: false,
          text: finalText,
          snapshotId: runSnapshotIdRef.current ?? qcSnapshotId ?? undefined,
        })
        persistMessage('assistant', finalText)
        setBusy(false)
      }
    }
  }
  runQcPassRef.current = runQcPass

  /** Finish pending survey cards as "skipped" (called on stop/new conversation, avoiding leftover cards and orphan promises) */
  const dismissClarify = () => {
    clarifyResolverRef.current?.({ answers: '', cancelled: true })
    clarifyResolverRef.current = null
    setActiveClarify(null)
  }

  const cancel = () => {
    sendRef.current?.end()
    skillAttachments.cancel()
    stopsRef.current++
    // while the batch of a turn closes, the end of it does this
    if (!loopRef.current?.busy && closingRef.current !== conversationRef.current) setBusy(false)
    msgQueue.hold()
    dismissClarify()
    qcAbortRef.current?.abort()
    loopRef.current?.cancel()
    inputRef.current?.focus()
  }

  // the panel goes (another account, another deck): what it started stops with it
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clarifyResolverRef.current?.({ answers: '', cancelled: true })
      clarifyResolverRef.current = null
      qcAbortRef.current?.abort()
      loopRef.current?.cancel()
      queueRunResolverRef.current?.(false)
      queueRunResolverRef.current = null
      void finishHistoryBatch()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount only
  }, [])

  const retry = () =>
    runWith(lastInstructionRef.current, lastDisplayTextRef.current, {
      attachments: lastAttachmentsRef.current,
      retry: true,
    })

  const newChat = () => {
    sendRef.current = null
    // the loop is reset without a word: what waited for its answer ends here, and the page of a
    // queue that was going on stays queued
    queueRunResolverRef.current?.(false)
    queueRunResolverRef.current = null
    qcPagesRef.current = []
    void finishHistoryBatch()
    dropHandedQuestions()
    skillAttachments.clear()
    msgQueue.clear()
    dismissClarify()
    qcAbortRef.current?.abort()
    permitGate.conversation.forget()
    leaveConversation(0)
    setBusy(false)
    setAttachments([])
    setAttachNotice(null)
    sentWordsRef.current = { words: '', template: null }
    inputRef.current?.focus()
  }

  const copyMessage = (text: string, idx: number) => {
    void navigator.clipboard.writeText(text)
    setCopiedIdx(idx)
    window.setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1200)
  }

  const mergeAttachments = (result: AttachmentAddResult | null) => {
    if (!result) return
    if (result.accepted.length > 0) {
      setAttachments((prev) => {
        const seen = new Set(prev.map((a) => a.path))
        return [...prev, ...result.accepted.filter((a) => !seen.has(a.path))]
      })
    }
    if (result.rejected.length > 0) {
      setAttachNotice(result.rejected.join(';'))
    }
  }

  const pickAttachments = async () => mergeAttachments(await window.desktop.pickAttachments())

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.desktop.getPathForFile(f))
      .filter(Boolean)
    if (paths.length > 0) mergeAttachments(await window.desktop.addAttachmentPaths(paths))
  }

  /** Files pasted into the input box: those with local paths go the regular attachment route; pure bitmaps like screenshots land in a temp file first */
  const onPasteFiles = async (files: File[]) => {
    const paths: string[] = []
    for (const f of files) {
      const p = window.desktop.getPathForFile(f)
      if (p) {
        paths.push(p)
        continue
      }
      const ext = PASTE_MIME_EXT[f.type] ?? f.name.split('.').pop()?.toLowerCase() ?? 'bin'
      mergeAttachments(await window.desktop.addPastedImage(await f.arrayBuffer(), ext))
    }
    if (paths.length > 0) mergeAttachments(await window.desktop.addAttachmentPaths(paths))
  }

  const removeAttachment = (path: string) =>
    setAttachments((prev) => prev.filter((a) => a.path !== path))

  const [composerAnnouncement, setComposerAnnouncement] = useState('')
  const [refusalAnnouncement, setRefusalAnnouncement] = useState('')
  const pendingRefusalRef = useRef(false)
  const disclosureRegionRef = useRef<HTMLElement | null>(null)
  const composerNoteState = composerNoteFor({
    uniworkSelected: true,
    cloudState: cloudSnapshot?.state ?? null,
    signedOut: cloudSnapshot ? !cloudSnapshot.signedIn : undefined,
  })
  uniworkSendBlockedRef.current = notice.blocked || composerNoteState !== null
  permitGate.setPanelBlocked(notice.blocked, notice.subject)
  /** the last turn on screen may be sent again */
  const canRetry = !busy && !permitGate.conversation.elsewhere()
  refuseUniworkSendRef.current = () => {
    if (!uniworkSendBlockedRef.current) return false
    // a composer note alone only keeps Send off (as in the composer); the disclosure also speaks
    if (notice.needsAck) {
      if (!open) {
        // collapsed to the rail: nothing to speak to or focus yet, so expand and replay once open
        pendingRefusalRef.current = true
        onExpand?.()
        return true
      }
      setComposerAnnouncement(aiUniworkText(lang, 'aiUniworkSendNeedsAck'))
      disclosureRegionRef.current?.focus()
    }
    return true
  }
  // a refusal that arrived while collapsed: speak it through the one panel live region (it wins
  // over the run transcript until the disclosure is acknowledged) and focus the disclosure now
  // that it is mounted
  useEffect(() => {
    if (!pendingRefusalRef.current || !open) return
    pendingRefusalRef.current = false
    if (!notice.needsAck) return
    disclosureRegionRef.current?.focus()
    setRefusalAnnouncement(aiUniworkText(lang, 'aiUniworkSendNeedsAck'))
  }, [open, notice.needsAck, lang])
  useEffect(() => {
    if (!notice.needsAck) setRefusalAnnouncement('')
  }, [notice.needsAck])

  // Restored entries are read-only. Draft keystrokes should not reparse their Markdown or
  // rebuild their tool and attachment views. The live conversation is rendered separately.
  const historicRows = useMemo(
    () =>
      open
        ? historicChat.map((entry, i) => (
            <div key={`h${i}`} className={`ai-msg ai-msg-${entry.role} ai-msg-historic`}>
              {entry.role === 'user' && <AiSkillChips lang={lang} names={entry.skills ?? []} />}
              {entry.role === 'user' && entry.scope && <AiScopeQuote scope={entry.scope} />}
              {entry.role === 'user' && entry.attachments && entry.attachments.length > 0 && (
                <SentAttachments atts={entry.attachments} previews={attachmentPreviews} />
              )}
              {entry.tools && entry.tools.length > 0 && <ToolChipList tools={entry.tools} />}
              {entry.text && (
                <div dir="auto">
                  <Markdown text={entry.text} />
                </div>
              )}
            </div>
          ))
        : null,
    [historicChat, attachmentPreviews, lang, open],
  )

  // collapsed: rail only — after all hooks, so the instance and its state survive
  if (!open) {
    // a collapsed panel has no box in the page: it says that it holds something unsent (never what),
    // so the shell does not put the tab to sleep over it
    const held =
      input.trim() !== '' ||
      attachments.length > 0 ||
      msgQueue.queued.length > 0 ||
      skillAttachments.selected.length > 0
    return (
      <button
        className="ai-rail"
        data-ai-held={held ? '' : undefined}
        data-tip={t('appAiRailExpand')}
        aria-label={t('appAiRailExpand')}
        onClick={onExpand}
      >
        <UniAiMark size={22} />
      </button>
    )
  }

  const lastEntry = chat[chat.length - 1]
  const panelLiveAnnouncement =
    chat.length > 0 || busy
      ? computePanelLiveAnnouncement({
          entries: chat,
          busy,
          translate: (key, vars) => aiUniworkText(lang, key, vars),
          lastEntryChipInput:
            lastEntry && lastEntry.role === 'assistant'
              ? {
                  mutated: lastEntry.snapshotId != null,
                  stopped: Boolean(lastEntry.stopped),
                  hasStreamedText: lastEntry.streamedText ?? Boolean(lastEntry.text?.trim()),
                  clarifyAsked: clarifyAnswers.some((c) => c.afterIdx === chat.length - 1),
                  droppedToolCalls: droppedCallsOfNotes(lastEntry.notes),
                  toolExecutions: lastEntry.tools,
                  error: uniworkErrorForEntry(lastEntry.errorKey, lastEntry.error),
                }
              : null,
        })
      : composerAnnouncement

  const liveText = refusalAnnouncement || panelLiveAnnouncement
  return (
    <aside
      ref={asideRef}
      style={{ width: '100%' }}
      className={`ai-panel${dragOver ? ' ai-panel-dragover' : ''}${resizing ? ' ai-panel-resizing' : ''}`}
      dir={isRtl ? 'rtl' : undefined}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.stopPropagation()
          setDragOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
      }}
      onDrop={onDrop}
    >
      <div
        className="ai-panel-resizer"
        onPointerDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('aiPanelTitle')}
      />
      <div className="ai-panel-header">
        <span className="ai-panel-title">
          <UniAiMark size={22} />
          {t('aiPanelTitle')}
        </span>
        <div className="ai-panel-header-actions">
          <AiPanelSideButton
            lang={lang}
            onMove={(side) => window.slidesApi.setAiPanelPrefs({ side })}
          />
          {(chat.length > 0 || historicChat.length > 0) && (
            <button
              className="ai-header-btn"
              onClick={newChat}
              data-tip={t('aiNewChat')}
              aria-label={t('aiNewChat')}
            >
              <IconNewChat size={15} />
            </button>
          )}
          {onCollapse && (
            <button
              className="ai-header-btn ai-panel-collapse"
              onClick={onCollapse}
              data-tip={t('aiCollapsePanel')}
              aria-label={t('aiCollapsePanel')}
            >
              <IconSidebarCollapseLeft size={15} />
            </button>
          )}
        </div>
      </div>

      {/* Single panel-level polite live region: announces transport notices while running and the finished answer once when it ends */}
      <div className="ai-sr-status" aria-live="polite" aria-atomic="true">
        {liveText}
      </div>

      <div
        ref={logRef}
        className="ai-chat"
        aria-busy={busy ? 'true' : undefined}
        onScroll={onLogScroll}
      >
        {/* Past conversation (read-only transcript, not fed to the model), displayed continuously with the current turn */}
        {historicChat.length > 0 && (
          <>
            {historicRows}
            <div className="ai-history-sep">{t('aiHistorySep')}</div>
          </>
        )}
        {chat.length === 0 && historicChat.length === 0 && (
          <div className="ai-chat-empty">
            <div className="ai-chat-empty-title">
              {t(deckEmpty ? 'aiEmptyGenTitle' : 'aiEmptyTitle')}
            </div>
            <div className="ai-chat-empty-body">
              {t(deckEmpty ? 'aiEmptyGenBody1' : 'aiEmptyBody1')}
              <br />
              {t(deckEmpty ? 'aiEmptyGenBody2' : 'aiEmptyBody2')}
            </div>
            {deckEmpty && !readOnly ? (
              <div className="ai-tpl-gallery" role="list" aria-label={t('aiTplGalleryTitle')}>
                <div className="ai-tpl-gallery-head">{t('aiTplGalleryTitle')}</div>
                <div className="ai-tpl-gallery-hint">{t('aiTplGalleryHint')}</div>
                <div className="ai-tpl-gallery-grid">
                  {DECK_TEMPLATES.map((tpl) => {
                    const selected = galleryTemplateId === tpl.id
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        role="listitem"
                        className={`ai-tpl-card${selected ? ' is-selected' : ''}`}
                        data-tpl={tpl.id}
                        aria-pressed={selected}
                        onClick={() => {
                          setGalleryTemplateId(selected ? null : tpl.id)
                          inputRef.current?.focus()
                        }}
                      >
                        <span className="ai-tpl-card-accent" aria-hidden="true" />
                        <span className="ai-tpl-card-name">{deckTemplateLabel(tpl, lang)}</span>
                        <span className="ai-tpl-card-desc">{deckTemplateDesc(tpl, lang)}</span>
                        <span className="ai-tpl-card-meta">
                          {t('aiTplPages', { n: tpl.approxPages })}
                        </span>
                      </button>
                    )
                  })}
                </div>
                {galleryTemplateId ? (
                  <div className="ai-tpl-gallery-cta">{t('aiTplTopicHint')}</div>
                ) : null}
              </div>
            ) : null}
            {/* the starters all edit or generate slides: a view-only deck offers none */}
            <div className="ai-starter-list">
              {(readOnly ? [] : starterPrompts(t, deckEmpty ?? false)).map((p) => (
                <button
                  key={p}
                  className="ai-starter"
                  onClick={() => {
                    setGalleryTemplateId(null)
                    setInput(p)
                    inputRef.current?.focus()
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}
        {chat.map((entry, i) => {
          if (
            entry.role === 'assistant' &&
            !entry.text &&
            !entry.streaming &&
            !entry.error &&
            !entry.notes?.length &&
            !entry.tools?.length &&
            !entry.stopped &&
            entry.snapshotId == null
          ) {
            return null
          }
          const isLast = i === chat.length - 1
          // Action row appears once per completed reply: on the turn's final segment only
          // (mid-turn segments have a following assistant entry; the live turn ends when !busy)
          const turnEnded = isTurnEnded(chat, i, busy)
          const showToolbar =
            entry.role === 'assistant' &&
            !entry.streaming &&
            turnEnded &&
            // edits-only turns have no text but still carry the rollback point
            (!!(entry.text || entry.error) || entry.snapshotId != null)
          const chipView = getEntryResultChipView(
            chat,
            i,
            busy,
            (key, vars) => aiUniworkText(lang, key, vars),
            {
              mutated: entry.snapshotId != null,
              stopped: Boolean(entry.stopped),
              hasStreamedText: entry.streamedText ?? Boolean(entry.text?.trim()),
              clarifyAsked: clarifyAnswers.some((c) => c.afterIdx === i),
              droppedToolCalls: droppedCallsOfNotes(entry.notes),
              toolExecutions: entry.tools,
              error: uniworkErrorForEntry(entry.errorKey, entry.error),
            },
          )
          const chip = chipView?.chip ?? null
          const chipLabel = chipView?.labelText ?? null
          const stoppedText = chipView?.stoppedText ?? null
          // a stop before the first token leaves only the stop filler as body: the stopped line replaces it
          const bodyText =
            stoppedText && entry.stopped && entry.streamedText === false ? '' : entry.text
          // the chip is the first word of the answer paragraph, in the same node as the text
          const chipLead =
            chip && chipLabel ? (
              <>
                <span className="ai-result-chip" data-chip={chip.chip} data-tone={chip.tone}>
                  {chipLabel}
                </span>
                {bodyText ? <span className="ai-result-chip-sep">: </span> : null}
              </>
            ) : undefined
          return (
            <div
              key={i}
              className={`ai-msg ai-msg-${entry.role}${entry.role === 'assistant' && entry.streaming ? ' ai-msg-streaming' : ''}`}
            >
              {entry.role === 'user' && <AiSkillChips lang={lang} names={entry.skills ?? []} />}
              {entry.role === 'user' && entry.scope && <AiScopeQuote scope={entry.scope} />}
              {entry.role === 'user' && entry.attachments && entry.attachments.length > 0 && (
                <SentAttachments atts={entry.attachments} previews={attachmentPreviews} />
              )}
              {entry.role === 'assistant' && Boolean(entry.notes?.length || entry.waitLine) && (
                <div className="ai-msg-live">
                  {entry.notes?.map((note, k) => (
                    <div key={`un${k}`} className="ai-msg-notice">
                      {note.text}
                    </div>
                  ))}
                  {entry.waitLine && <div className="ai-msg-notice">{entry.waitLine}</div>}
                </div>
              )}
              {entry.role === 'assistant' && !entry.text && entry.streaming ? (
                <span className="ai-typing-row">
                  <AiTypingIndicator
                    label={entry.tools?.length ? t('aiContinuing') : t('aiThinking')}
                  />
                </span>
              ) : entry.role === 'assistant' ? (
                <div className="ai-msg-answer" dir="auto">
                  {(bodyText || chipLead) && <Markdown text={bodyText || ''} lead={chipLead} />}
                </div>
              ) : (
                <span dir="auto">{entry.text}</span>
              )}
              {stoppedText && (
                <div className="ai-run-stopped" dir="auto">
                  {stoppedText}
                </div>
              )}
              {chip?.chip === 'edited' && (
                <div className="ai-result-actions">
                  <button
                    type="button"
                    className="ai-result-view-changes"
                    onClick={() => applyDeckRef.current(slidesRef.current, currentRef.current)}
                  >
                    {aiUniworkText(lang, 'aiResultViewChanges')}
                  </button>
                  <span className="ai-result-edited-hint">
                    {singleShortcutHint(aiUniworkText(lang, 'aiResultEditedHint'))}
                  </span>
                </div>
              )}
              {entry.tools && entry.tools.length > 0 && <ToolChipList tools={entry.tools} />}
              {entry.role === 'assistant' && entry.usage && (
                <div className="ai-message-usage">
                  <AiUsageChip usage={entry.usage} lang={lang} />
                </div>
              )}
              {entry.error && (
                <div className="ai-msg-error">
                  {cap('errorLabel')
                    ? uniworkErrorLineText(chip, entry.error, (error) => t('aiMsgError', { error }))
                    : entry.error}
                </div>
              )}
              {entry.error && (
                <AiErrorAction
                  chip={chip}
                  lang={lang}
                  waiting={Boolean(entry.waitLine)}
                  onRetry={isLast && canRetry && lastInstructionRef.current ? retry : undefined}
                  onSignIn={() => void readUniworkCloudStatus()?.signIn?.()}
                  onAskAgain={isLast && !busy ? () => inputRef.current?.focus() : undefined}
                />
              )}
              {entry.deckProgress && <DeckProgressCard progress={entry.deckProgress} />}
              {showToolbar && (
                <div className="ai-msg-toolbar">
                  {entry.text && (
                    <button
                      className="ai-msg-tool-btn"
                      onClick={() => copyMessage(entry.text, i)}
                      aria-label={t('aiCopyReply')}
                      data-tip={t('aiCopyReply')}
                    >
                      {copiedIdx === i ? (
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      ) : (
                        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                          <path
                            d="M14.6113 5.34253C16.0608 5.3428 17.2363 6.518 17.2363 7.96753V15.5066C17.2361 16.956 16.0607 18.1313 14.6113 18.1316H7.07227C5.62267 18.1316 4.44751 16.9561 4.44727 15.5066V7.96753C4.44732 6.51783 5.62255 5.34253 7.07227 5.34253H14.6113ZM7.07227 6.59253C6.31291 6.59253 5.69732 7.20819 5.69727 7.96753V15.5066C5.69751 16.2658 6.31302 16.8816 7.07227 16.8816H14.6113C15.3703 16.8813 15.9861 16.2656 15.9863 15.5066V7.96753C15.9863 7.20835 15.3705 6.5928 14.6113 6.59253H7.07227ZM10.0176 2.8689C10.3626 2.86905 10.6426 3.14882 10.6426 3.4939C10.6425 3.83888 10.3626 4.11874 10.0176 4.1189H4.59961C3.84022 4.1189 3.22461 4.73451 3.22461 5.4939V11.324C3.22433 11.6689 2.94461 11.949 2.59961 11.949C2.25461 11.949 1.97489 11.6689 1.97461 11.324V5.4939C1.97461 4.04415 3.14987 2.8689 4.59961 2.8689H10.0176Z"
                            fill="currentColor"
                          />
                        </svg>
                      )}
                    </button>
                  )}
                  {isLast &&
                    canRetry &&
                    lastInstructionRef.current &&
                    !isUniworkRefusalErrorKey(entry.errorKey) &&
                    // the labelled "Thử lại" under the error line is the retry of an error turn
                    chip?.errorLine?.action !== 'retry' && (
                      <button
                        className="ai-msg-tool-btn"
                        onClick={retry}
                        aria-label={t('aiRegenerate')}
                        data-tip={t('aiRegenerate')}
                      >
                        {/* 24-canvas glyph at 18px (near-full-bleed paths, sized for optical
                          parity with the copy icon): stroke 1.5 paints 1.125px (1:16) */}
                        <svg
                          style={{ width: 18, height: 18 }}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden
                        >
                          <path d="M3.68881 9.85339C4.1791 8.0054 5.28205 6.30704 6.9459 5.09101C10.8046 2.27085 16.2188 3.11279 19.0389 6.97147C19.7242 7.90904 20.1932 8.93842 20.4553 10.0001" />
                          <path d="M2.00452 8.46411L2.87229 10.7059C2.96814 10.9535 3.24658 11.0765 3.4942 10.9807L5.73594 10.1129" />
                          <path d="M20.3308 14.4908C19.8405 16.3388 18.7376 18.0372 17.0738 19.2532C13.215 22.0734 7.80083 21.2314 4.98071 17.3728C4.22167 16.3342 3.72792 15.183 3.48686 13.9999" />
                          <path d="M22.0151 15.8801L21.1474 13.6384C21.0515 13.3908 20.7731 13.2677 20.5255 13.3636L18.2837 14.2314" />
                        </svg>
                      </button>
                    )}
                  {entry.snapshotId != null && (
                    <>
                      {/* hairline between reply actions (icons) and the document action (icon+label);
                          CSS shows it only when an icon button actually precedes it */}
                      <span className="ai-rollback-sep" aria-hidden />
                      <RollbackButton
                        disabled={busy}
                        onClick={() => void rollback(entry.snapshotId!)}
                      />
                    </>
                  )}
                </div>
              )}
              {clarifyAnswers
                .filter((c) => c.afterIdx === i)
                .map((c, k) => (
                  <div key={`ca${k}`} className="ai-clarify-answered">
                    {c.qa.map((pair, m) => (
                      <div key={m} className="ai-clarify-answered-row">
                        <div className="ai-clarify-answered-q">{pair.q}</div>
                        <div className="ai-clarify-answered-a">{pair.a}</div>
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          )
        })}
        {activeClarify && (
          <div className="ai-clarify-chip">
            <span className="ai-clarify-chip-eyebrow">{t('aiClarifyTitle')}</span>
            <span className="ai-clarify-chip-arrow" aria-hidden>
              ↓
            </span>
          </div>
        )}
      </div>

      {activeClarify ? (
        /* Docked in the composer slot with the composer's own outer spacing */
        <div className="ai-composer">
          <ClarifyCard
            t={t}
            questions={activeClarify}
            onSubmit={(answers, qa) => {
              clarifyResolverRef.current?.({ answers })
              clarifyResolverRef.current = null
              setActiveClarify(null)
              setClarifyAnswers((prev) => [...prev, { afterIdx: chat.length - 1, qa }])
            }}
            onSkip={() => {
              clarifyResolverRef.current?.({ answers: '', cancelled: true })
              clarifyResolverRef.current = null
              setActiveClarify(null)
            }}
          />
          <UniworkDisclosureShort {...notice.disclosure} lang={lang} />
        </div>
      ) : (
        <div className="ai-composer">
          {!readOnly && editQueue && editQueue.length > 0 && (
            <EditQueueCard
              items={editQueue}
              slides={slides}
              busy={busy}
              onEditInstruction={(key, instruction) => onQueueEditInstruction?.(key, instruction)}
              onRemove={(key) => onQueueRemove?.(key)}
              onDiscardAll={() => onQueueClear?.()}
              onFocus={(key) => onQueueFocus?.(key)}
              onSend={() => void sendEditQueue()}
            />
          )}
          {attachNotice && <div className="ai-attach-notice">{attachNotice}</div>}
          <SkillAttachmentDraft state={skillAttachments} lang={lang} />
          <AiComposer
            lang={lang}
            iconOnly
            value={input}
            busy={busy}
            textareaRef={inputRef}
            inputProps={{
              'data-slides-ai-input': 'true',
              'data-deck-undo-ready': !busy && !inputEditedSinceRunRef.current ? 'true' : 'false',
            }}
            placeholder={t(
              !readOnly && deckEmpty && galleryTemplateId
                ? 'aiTplTopicPlaceholder'
                : !readOnly && deckEmpty
                  ? 'aiInputPlaceholderGen'
                  : 'aiInputPlaceholder',
            )}
            queuePlaceholder={AI_QUEUE_LABELS[lang].queuePlaceholder}
            sendLabel={t('aiSend')}
            stopLabel={t('aiStop')}
            screenTip={needModelHint ?? t('aiSend')}
            stopTip={t('aiStopGeneration')}
            onChange={(next) => {
              inputEditedSinceRunRef.current = true
              setInput(next)
            }}
            onSend={run}
            onQueue={enqueueDraft}
            onStop={cancel}
            onPasteFiles={(files) => void onPasteFiles(files)}
            queueStrip={
              <AiQueueStrip
                items={msgQueue.queued}
                labels={AI_QUEUE_LABELS[lang]}
                onUpdate={msgQueue.update}
                onRemove={msgQueue.remove}
                onClear={msgQueue.clear}
                held={msgQueue.held}
                onTogglePause={msgQueue.togglePaused}
                onMove={msgQueue.move}
                onEditing={msgQueue.setEditing}
              />
            }
            header={
              attachments.length > 0 && (
                <div className="ai-attachments" onScroll={onAttachmentsScroll}>
                  {attachments.map((a) =>
                    ATTACHMENT_IMAGE_EXTS.has(a.ext) ? (
                      <span key={a.path} className="ai-attachment-thumb" data-tip={a.path}>
                        {attachmentPreviews[a.path] ? (
                          <img src={attachmentPreviews[a.path]} alt={a.name} />
                        ) : (
                          <span className="ai-attachment-thumb-pending" aria-hidden>
                            <img src={fileImageIcon} alt="" />
                          </span>
                        )}
                        <button
                          className="ai-attachment-thumb-remove"
                          onClick={() => removeAttachment(a.path)}
                          data-tip={t('aiRemoveAttachment')}
                          aria-label={t('aiRemoveAttachment')}
                        >
                          <svg width="16" height="16" viewBox="0 0 32 32" aria-hidden>
                            <path
                              d="M24 9.4L22.6 8L16 14.6L9.4 8L8 9.4l6.6 6.6L8 22.6L9.4 24l6.6-6.6l6.6 6.6l1.4-1.4l-6.6-6.6L24 9.4z"
                              fill="currentColor"
                              stroke="currentColor"
                              strokeWidth="0.25"
                            />
                          </svg>
                        </button>
                      </span>
                    ) : (
                      <span key={a.path} className="ai-attachment-card" data-tip={a.path}>
                        <span className="ai-attachment-card-icon">
                          <AttachmentCardIcon ext={a.ext} />
                        </span>
                        <span className="ai-attachment-card-meta">
                          <span className="ai-attachment-card-name">
                            {truncateCardName(a.name)}
                          </span>
                          <span className="ai-attachment-card-size">
                            {formatAttachmentSize(a.sizeBytes)}
                          </span>
                        </span>
                        <button
                          className="ai-attachment-thumb-remove"
                          onClick={() => removeAttachment(a.path)}
                          data-tip={t('aiRemoveAttachment')}
                          aria-label={t('aiRemoveAttachment')}
                        >
                          <svg width="16" height="16" viewBox="0 0 32 32" aria-hidden>
                            <path
                              d="M24 9.4L22.6 8L16 14.6L9.4 8L8 9.4l6.6 6.6L8 22.6L9.4 24l6.6-6.6l6.6 6.6l1.4-1.4l-6.6-6.6L24 9.4z"
                              fill="currentColor"
                              stroke="currentColor"
                              strokeWidth="0.25"
                            />
                          </svg>
                        </button>
                      </span>
                    ),
                  )}
                </div>
              )
            }
            plus={
              skillAttachments.enabled ? (
                <SkillAttachmentMenu
                  state={skillAttachments}
                  lang={lang}
                  onAddFile={() => void pickAttachments()}
                />
              ) : (
                <button
                  className="mind-icon-btn ai-attach-btn"
                  onClick={pickAttachments}
                  data-tip={t('aiAttachTitle')}
                  aria-label={t('aiAttachTitle')}
                >
                  <MindPlusGlyph />
                </button>
              )
            }
            tools={sessionUsage && <AiUsageChip usage={sessionUsage} session lang={lang} />}
            picker={<AiModelPicker bridge={MODEL_BRIDGE} lang={lang} />}
            viewOnly={readOnly || undefined}
            uniwork={{
              lang,
              note: composerNoteState,
              noteKeepsSendFocusable: true,
              onSignIn: () => void readUniworkCloudStatus()?.signIn?.(),
              onAnnounce: setComposerAnnouncement,
              disclosure: { ...notice.disclosure, regionRef: disclosureRegionRef },
            }}
          />
        </div>
      )}
    </aside>
  )
}

/** Image URL regex: starts with http(s), extension is a common image format */
const IMAGE_URL_RE = /https?:\/\/[^\s"'<>]+\.(?:jpg|jpeg|png|webp|gif|bmp|svg)(?:\?[^\s"'<>]*)?/gi

/** URL regex (inline link detection) */
const URL_RE = /https?:\/\/[^\s"'<>]+/g

/** Extract the list of image URLs from tool output */
function extractImageUrls(text: string): string[] {
  return Array.from(new Set(Array.from(text.matchAll(IMAGE_URL_RE), (m) => m[0])))
}

/** Open external links (Electron renderer: window.open target=_blank, Electron routes external links to the system browser) */
function openExternal(url: string) {
  window.open(url, '_blank', 'noreferrer')
}

/** Split text into plain-text and link fragments by URL */
function renderLineWithLinks(line: string, keyPrefix: string): React.ReactNode {
  const parts: React.ReactNode[] = []
  let last = 0
  const re = new RegExp(URL_RE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) parts.push(line.slice(last, m.index))
    const url = m[0]
    parts.push(
      <a
        key={`${keyPrefix}-${m.index}`}
        href={url}
        className="ai-tool-output-link"
        onClick={(e) => {
          e.preventDefault()
          openExternal(url)
        }}
      >
        {url}
      </a>,
    )
    last = m.index + url.length
  }
  if (last < line.length) parts.push(line.slice(last))
  return parts
}

/** Tool output panel: prefer display side-channel data, falling back to name-based inference + output text */
function ToolOutputPanel({
  name,
  output,
  display,
}: {
  name: string
  output: string
  display?: ToolDisplay
}) {
  // ── Preferred: structured display data filled by the tool ──
  if (display?.kind === 'images' && display.items && display.items.length > 0) {
    return (
      <div className="ai-tool-output ai-tool-output-images">
        {display.items.map((item, i) => (
          <ImageThumb key={i} url={item.url} title={item.title} />
        ))}
      </div>
    )
  }

  if (display?.kind === 'links' && display.items && display.items.length > 0) {
    return (
      <div className="ai-tool-output ai-tool-output-links">
        {display.items.map((item, i) => (
          <div key={i} className="ai-tool-output-link-row">
            <a
              className="ai-tool-output-link"
              href={item.url}
              onClick={(e) => {
                e.preventDefault()
                openExternal(item.url)
              }}
              data-tip={item.url}
            >
              {item.title || item.url}
            </a>
          </div>
        ))}
      </div>
    )
  }

  if (display?.kind === 'text' && display.text) {
    return <div className="ai-tool-output ai-tool-output-pre">{display.text}</div>
  }

  // ── Fallback: name-based inference (backward compatible, used when display is missing) ──
  const isImageSearch = /image_search|搜图|image.*search/i.test(name)
  const isWebSearch = /web_search|search_web|网页.*搜索|搜索|browse/i.test(name)

  if (isImageSearch) {
    const urls = extractImageUrls(output)
    if (urls.length > 0) {
      return (
        <div className="ai-tool-output ai-tool-output-images">
          {urls.map((url, i) => (
            <ImageThumb key={i} url={url} />
          ))}
        </div>
      )
    }
  }

  if (isWebSearch) {
    const lines = output.split('\n')
    return (
      <div className="ai-tool-output ai-tool-output-text">
        {lines.map((line, i) => (
          <div key={i} className="ai-tool-output-line">
            {renderLineWithLinks(line, String(i))}
          </div>
        ))}
      </div>
    )
  }

  // Default: pre-wrap plain text
  return <div className="ai-tool-output ai-tool-output-pre">{output}</div>
}

/** Single thumbnail: broken images auto-hide */
function ImageThumb({ url, title }: { url: string; title?: string }) {
  const [hidden, setHidden] = useState(false)
  if (hidden) return null
  return (
    <button
      className="ai-tool-output-img-btn"
      onClick={() => openExternal(url)}
      data-tip={title ?? url}
    >
      <img src={url} alt={title ?? ''} loading="lazy" onError={() => setHidden(true)} />
    </button>
  )
}

/** Quiet roll-back action in the message toolbar: restores the deck to before the run's edits */
function RollbackButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const { t: tr } = useI18n()
  return (
    <button type="button" className="ai-rollback-btn" disabled={disabled} onClick={onClick}>
      {/* 24-canvas glyph at 18px (optical parity with the toolbar icons): stroke 1.5 paints 1.125px (1:16) */}
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M5.91026 4L2.5 7.14791L5.91026 10.8205" />
        <path d="M3.96154 7.41028H15.1636C18.5169 7.41028 21.3646 10.1484 21.4953 13.5C21.6334 17.0416 18.707 20.0769 15.1636 20.0769H6.88384" />
      </svg>
      {tr('aiRollback')}
    </button>
  )
}

/** Tool activity group: a single quiet summary row
 *  that auto-opens while tools run, auto-collapses into "Worked · N steps" when they finish,
 *  and a manual toggle that always wins. Rows inside are step rows with 1px connectors. */
function ToolChipList({ tools }: { tools: ToolActivity[] }) {
  const { t: tr } = useI18n()
  return (
    <AiWorkGroup
      tools={tools}
      label={(running, n) => (running ? tr('aiGroupWorking') : tr('aiWorkedSteps', { n }))}
      hasExtraDetail={(tool) =>
        !!(tool.display?.items?.length || (tool.display?.kind === 'text' && tool.display.text))
      }
      renderDetail={(tool) => (
        <ToolOutputPanel name={tool.name} output={tool.output ?? ''} display={tool.display} />
      )}
    />
  )
}
