import {
  MindPlusGlyph,
  AiWorkGroup,
  ClarifyCard,
  AiSkillChips,
  useAttachmentPreviews,
  useSkillAttachments,
  SkillAttachmentDraft,
  SkillAttachmentMenu,
  type PreparedSkillMessage,
} from '@genoffice/ui'
import {
  aiUniworkText,
  isUniworkRefusalErrorKey,
  aiPanelWidthAtPointer,
  AiPanelSideButton,
  AiSaveDraftCard,
  AiModelPicker,
  useAiModelNeedHint,
  type AiModelPickerBridge,
  UniAiMark,
  composerNoteFor,
  useOverlayDock,
} from '@genoffice/ui'
import {
  AI_PANEL_WIDTH_DEFAULT,
  clampAiPanelWidth,
  formatAttachmentSize,
  AttachmentCardIcon,
  fileImageIcon,
  loadAiPanelWidth,
  saveAiPanelWidth,
} from '@genoffice/ui'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import '@genoffice/ui/ai-uniwork-composer.css'
import type { PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react'
import {
  AgentLoop,
  droppedCallsOfNotes,
  endsQuietly,
  getEntryResultChipView,
  isTurnEnded,
  noticePatch,
  panelLiveAnnouncement as computePanelLiveAnnouncement,
  singleShortcutHint,
  type PanelNote,
  composeSkills,
  runHistoryEvents,
  type RunHistoryGroup,
} from '@genoffice/agent-core'
import type { AgentImage } from '@genoffice/agent-core'
import type { AiSettings } from '@genoffice/ai-provider'
import type {
  UniworkCloudStatusBridge,
  UniworkCloudStatusSnapshot,
} from '@genoffice/electron-utils/uniwork-cloud-status'
import { cap, platform } from '../capabilities'
import { ATTACHMENT_IMAGE_EXTS } from '../../shared/ipc'
import type { AttachmentAddResult, AttachmentMeta } from '../../shared/ipc'

function readUniworkCloudStatus(): UniworkCloudStatusBridge | undefined {
  return (window as Window & { uniworkCloudStatus?: UniworkCloudStatusBridge }).uniworkCloudStatus
}
import {
  AiComposer,
  AiErrorAction,
  AiQueueStrip,
  AI_QUEUE_LABELS,
  AiScopeQuote,
  AiTypingIndicator,
  AiUsageChip,
  addTokenUsage,
  Markdown,
  uniworkErrorForEntry,
  useChatRunQueue,
  clearSentText,
  withoutSentFiles,
  useUniworkNotice,
  belowDraft,
  useHandedQuestion,
  type HandedQuestions,
  type UniworkPermit,
  UniworkDisclosureShort,
  useUniworkSendGate,
  type AiScopeQuoteData,
  type AiTokenUsageView,
} from '@genoffice/ui'
import { aiLangDirective, t as tGlobal, useI18n } from '../i18n/locale'
import { workedStepsLabel } from './worked-steps'
import { createDocumentSkill } from './html-skill'
import { createFilesSkill } from './files-skill'
import { createIntentSkill, type PageIntent } from './intent'
import {
  buildPageWriterRequest,
  streamPage,
  type PageWriteResult,
  type PageWriteSpec,
} from './page-writer'
import {
  buildBriefWriterRequest,
  streamBrief,
  type BriefPlanSpec,
  type BriefPlanResult,
} from './brief-writer'
import type { BriefDecision, ClarifyQuestion, HtmlDocAccess } from './tools'
import type { Brief } from '../document/brief'
import { isDocEmpty } from '../document/blank'
import { BriefCard } from '../components/BriefCard'
import { createSearchSkill } from './search-skill'
import { pastedBase64Image } from './base64-paste'
import { createElectronTransport } from './transport'
import { DOC_NAV_SCHEME, parseDocNavHref } from './doc-nav'
import { EditQueueCard } from './EditQueueCard'
import { sendFence } from './edit-fence'
import {
  buildQueueInstruction,
  buildQueueSummary,
  liveItems,
  resolveQueue,
  type EditQueueItem,
} from './edit-queue'
import { buildProjection } from './redact'

const readAttachmentPreview = (path: string) => window.htmlApi.readAttachmentImage(path)

/** [chip label, composer prefill]: blank page → design something new; page with content → rework it */
const GENERATE_STARTERS = [
  ['aiStarterLanding', 'aiStarterLandingPrompt'],
  ['aiStarterReport', 'aiStarterReportPrompt'],
  ['aiStarterPoster', 'aiStarterPosterPrompt'],
  ['aiStarterWorkspace', 'aiStarterWorkspacePrompt'],
] as const
const WRITE_STARTERS = [
  ['aiStarterArticle', 'aiStarterArticlePrompt'],
  ['aiStarterAnnouncement', 'aiStarterAnnouncementPrompt'],
  ['aiStarterGuide', 'aiStarterGuidePrompt'],
] as const
const EDIT_STARTERS = [
  ['aiStarterExtractBrief', 'aiStarterExtractBriefPrompt'],
  ['aiStarterRecolor', 'aiStarterRecolorPrompt'],
  ['aiStarterUnify', 'aiStarterUnifyPrompt'],
] as const

/** clipboard bitmap MIME → attachment extension (matches ATTACHMENT_IMAGE_EXTS) */
const PASTE_MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}
const MAX_IMAGES_PER_MESSAGE = 20

/** composer chips (removable) and the read-only echo on a sent message share one renderer */
function AttachmentList({
  atts,
  previews,
  onRemove,
  removeLabel,
}: {
  atts: AttachmentMeta[]
  previews: Record<string, string>
  onRemove?: (path: string) => void
  removeLabel?: string
}) {
  const remove = (path: string) =>
    onRemove && (
      <button
        type="button"
        className="ai-attachment-thumb-remove"
        onClick={() => onRemove(path)}
        data-tip={removeLabel}
        aria-label={removeLabel}
      >
        <svg width="16" height="16" viewBox="0 0 32 32" aria-hidden>
          <path
            d="M24 9.4L22.6 8L16 14.6L9.4 8L8 9.4l6.6 6.6L8 22.6L9.4 24l6.6-6.6l6.6 6.6l1.4-1.4l-6.6-6.6L24 9.4z"
            fill="currentColor"
          />
        </svg>
      </button>
    )
  return (
    <>
      {atts.map((a) =>
        ATTACHMENT_IMAGE_EXTS.has(a.ext) ? (
          <span key={a.path} className="ai-attachment-thumb" title={a.name}>
            {previews[a.path] ? (
              <img src={previews[a.path]} alt={a.name} />
            ) : (
              <span className="ai-attachment-thumb-pending" aria-hidden>
                <img src={fileImageIcon} alt="" />
              </span>
            )}
            {remove(a.path)}
          </span>
        ) : (
          <span key={a.path} className="ai-attachment-card" title={a.path}>
            <span className="ai-attachment-card-icon">
              <AttachmentCardIcon ext={a.ext} />
            </span>
            <span className="ai-attachment-card-meta">
              <span className="ai-attachment-card-name">{a.name}</span>
              <span className="ai-attachment-card-size">{formatAttachmentSize(a.sizeBytes)}</span>
            </span>
            {remove(a.path)}
          </span>
        ),
      )}
    </>
  )
}

const PANEL_WIDTH_KEY = 'html-ai-panel-width'
const MAX_SNAPSHOTS = 20
const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024
const MIN_SNAPSHOTS = 3
const TOOL_OUTPUT_MAX_CHARS = 2000

function trimSnapshots<T extends { doc: { text: string } }>(next: T[]): T[] {
  const capped = next.slice(-MAX_SNAPSHOTS)
  let totalBytes = 0
  for (let i = capped.length - 1; i >= 0; i--) {
    totalBytes += capped[i].doc.text.length * 2
    if (totalBytes > MAX_SNAPSHOT_BYTES && capped.length - i > MIN_SNAPSHOTS) {
      return capped.slice(i + 1)
    }
  }
  return capped
}

interface ToolActivity {
  name: string
  summary: string
  /** still executing: rendered as a spinner chip, replaced in place when the tool finishes */
  running?: boolean
  isError?: boolean
  output?: string
}

interface ChatEntry {
  skills?: string[]
  role: 'user' | 'assistant'
  text: string
  streaming?: boolean
  isError?: boolean
  /** the S9 key the transport chose for this UniWork AI error; absent for any other failure */
  errorKey?: string
  /** UniWork AI: the transport is waiting out a Retry-After; the run goes on, Stop is the only action */
  waitLine?: string | undefined
  /** UniWork AI: restarted conversation / provider boundary / dropped call, shown above the answer */
  notes?: PanelNote[] | undefined
  /** the run failed and this user message was rolled back out of the model context */
  undelivered?: boolean
  /** instruction actually sent when it differs from the bubble text (sid-pinned Ask AI / queue batch); retries resend this */
  instruction?: string
  /** the bubble was a queue batch: retry must hide the live selection again */
  queueRun?: boolean
  /** attachments consumed from the composer by this message (echoed read-only; retries resend them) */
  attachments?: AttachmentMeta[]
  tools?: ToolActivity[]
  /** the element this user message targeted, frozen at send */
  scope?: AiScopeQuoteData
  /** the sids this element-scoped turn may edit; a retry resends them */
  fenceSids?: number[]
  stopped?: boolean | undefined
  /** the turn streamed real text before it ended (a stop filler is not text) */
  streamedText?: boolean | undefined
  mutated?: boolean | undefined
  /** tokens the provider billed for this reply, summed across its turns (absent when unreported) */
  usage?: AiTokenUsageView
}

/** the whole source text: one string is the exact rollback unit */
export interface DocSnapshot {
  text: string
}

interface Snapshot {
  label: string
  time: string
  doc: DocSnapshot
}

/**
 * Preset instruction (ribbon / Ask AI "send now" / the job a web host handed over); each new one is
 * sent once (unless autoRun is false)
 */
export interface AiPreset {
  text: string
  nonce: number
  autoRun?: boolean
  /** a web host's job: it runs only while the panel is on UniWork AI (read when it would run) */
  uniworkOnly?: boolean
  /** what the chat bubble shows when the instruction itself carries protocol text */
  displayText?: string
  scope?: AiScopeQuoteData
  /** element-scoped send: the sids the run may edit (enforced by the tools) */
  fenceSids?: number[]
}

/** Prefill the composer without sending (Ask AI about the selected element) */
export interface AiDraft {
  text: string
  nonce: number
}

export interface HtmlAiDeps {
  /** live document access for the skill's tools */
  access: HtmlDocAccess
  getSnapshot(): DocSnapshot
  restoreSnapshot(snapshot: DocSnapshot): void
  /**
   * fired when a run finishes. Returns the file name to offer saving under when the run changed a
   * never-saved page (the panel then asks, nothing is written), or null when no offer applies.
   */
  onRunDone(mutated: boolean): string | null
  /** the user chose Save on the offer card: run the first-save flow with this name */
  onSaveOffer(name: string): void
  clearHighlights(): void
  /**
   * the editor's undo group: the panel opens it when a run starts and closes it when the run ends,
   * so every edit of the run is ONE undo step (absent: each edit is its own step, as before)
   */
  runHistory?: RunHistoryGroup
  /** [label](htmlnav://sid/N) citation clicked */
  navigateTo(sid: number): void
  /** the user confirmed a brief on the card; the app pins it into the next generated document */
  onBriefConfirmed(brief: Brief): void
  /** page the AI is still writing (null when done): mirrored over the preview */
  previewDraft(html: string | null): void
}

/** how often the streaming draft is pushed into the preview mirror */
const DRAFT_PREVIEW_MS = 400

/** the model chip's "Details" (one function: the picker keys an effect on its identity) */
const openDesktopModelSettings = () => window.htmlApi.openAiModelSettings().catch(() => {})

const MODEL_BRIDGE: AiModelPickerBridge = {
  getSettings: () => window.htmlApi.getAiSettings(),
  onSettingsChanged: (handler) => window.htmlApi.onAiSettingsChanged(handler),
  // the chip's "Details" opens the desktop account settings; a web frame has none to open
  get openModelSettings() {
    return platform() === 'web' ? undefined : openDesktopModelSettings
  },
}

export const AiPanel = memo(function AiPanel({
  deps,
  filePath,
  preset,
  handed,
  restoreHistory = true,
  draft,
  editQueue,
  onQueueEditInstruction,
  onQueueRemove,
  onQueueClear,
  onQueueFocus,
  onQueueConsume,
  readOnly = false,
  onCollapse,
  open = true,
  dockHidden = false,
  onExpand,
}: {
  deps: HtmlAiDeps
  filePath: string | null
  preset?: AiPreset | null
  /** App's line of handed-over questions; this panel only says when each is run */
  handed?: { current: HandedQuestions<AiPreset> }
  draft?: AiDraft | null
  /** false after an account change: the saved transcript of the file is the first account's */
  restoreHistory?: boolean
  editQueue: EditQueueItem[]
  onQueueEditInstruction: (qid: string, instruction: string) => void
  onQueueRemove: (qid: string) => void
  onQueueClear: () => void
  onQueueFocus: (qid: string) => void
  onQueueConsume: (qids: string[]) => void
  /** a view-only UniWork document: the assistant reads and answers, it never edits */
  readOnly?: boolean
  onCollapse: () => void
  /** false while the dock is collapsed (the panel stays mounted, hidden) */
  open?: boolean
  /** the dock is hidden by the frame (presenting): it is not an active dialog, whatever `open` says */
  dockHidden?: boolean
  /** expand the dock: a send refused while collapsed opens it so the reason can be shown */
  onExpand?: () => void
}): ReactElement {
  const { lang, t } = useI18n()
  // a picked UniWork AI that is not offered (or any provider still missing a model) keeps every
  // send entry closed - presets, retry, continue and queue runs included - the hint says why
  const needModelHint = useAiModelNeedHint()
  // the UniWork disclosure gate of every send entry: the composer feeds it, the queue pump asks it
  // silently, and presets, retry and continue refuse through the send entry (announce + focus)
  const uniworkGate = useUniworkSendGate()
  const [chat, setChat] = useState<ChatEntry[]>([])
  const chatEmptyRef = useRef(true)
  chatEmptyRef.current = chat.length === 0
  const [prompt, setPrompt] = useState('')
  const skillAttachments = useSkillAttachments({
    api: () => window.htmlApi,
    enabled: platform() !== 'web',
    scopeKey: filePath,
    canSend: () =>
      !runBusy &&
      needModelHint === null &&
      !!loopRef.current &&
      !loopRef.current.busy &&
      !uniworkGate.refuse(),
    permit: () => uniworkGate.permit(),
  })
  const runSkillsRef = useRef<PreparedSkillMessage | null>(null)
  const [runBusy, setBusy] = useState(false)
  const busy = runBusy || skillAttachments.preparing
  /** messages queued while a reply runs; the pump re-runs them through send on settle */
  const msgQueue = useChatRunQueue<AttachmentMeta[]>({
    busy,
    gate: uniworkGate,
    submit: (text, atts) => {
      const loop = loopRef.current
      if (needModelHint !== null || !loop || loop.busy) return false
      // held until the user acknowledges the UniWork disclosure, as Send is
      if (uniworkGate.isBlocked()) return false
      return send(text, text, false, atts, undefined)
    },
  })
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  /** questionnaire / brief cards docked in the composer slot while a tool waits for the user */
  const [activeClarify, setActiveClarify] = useState<ClarifyQuestion[] | null>(null)
  const clarifyResolverRef = useRef<((r: { answers: string; cancelled?: boolean }) => void) | null>(
    null,
  )
  const [activeBrief, setActiveBrief] = useState<Brief | null>(null)
  const briefResolverRef = useRef<((d: BriefDecision) => void) | null>(null)
  /** the page writer stopped early: keep-or-discard card for what arrived */
  const [activePartial, setActivePartial] = useState<{ lines: number } | null>(null)
  const partialResolverRef = useRef<((keep: boolean) => void) | null>(null)
  /** answered receipts rendered after the user message they belong to (view-only, not chat data) */
  const [receipts, setReceipts] = useState<
    Array<{ afterIdx: number; qa?: Array<{ q: string; a: string }>; brief?: Brief }>
  >([])
  const chatRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const stickToBottomRef = useRef(true)
  const [intent, setIntent] = useState<PageIntent>('design')
  const intentRef = useRef(intent)
  intentRef.current = intent
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([])
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  const sendSeqRef = useRef(0)
  /** the permission of the send being prepared */
  const preparingRef = useRef<(() => UniworkPermit) | null>(null)
  const [attachNotice, setAttachNotice] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const attachmentPreviews = useAttachmentPreviews({
    attachments,
    chat,
    imageExtensions: ATTACHMENT_IMAGE_EXTS,
    readImage: readAttachmentPreview,
  })
  /** files of the turns that started: the files skill keeps reading them in follow-up turns */
  const sentAttachmentsRef = useRef<AttachmentMeta[]>([])
  const showAttachNotice = (lines: string[]) => {
    if (lines.length === 0) return
    setAttachNotice(lines.join('; '))
    window.setTimeout(() => setAttachNotice(null), 5000)
  }
  const mergeAttachments = (result: AttachmentAddResult | null) => {
    if (!result) return
    if (result.accepted.length > 0) {
      setAttachments((prev) => {
        const seen = new Set(prev.map((a) => a.path))
        return [...prev, ...result.accepted.filter((a) => !seen.has(a.path))]
      })
    }
    showAttachNotice(result.rejected)
  }
  const pickAttachments = async () => mergeAttachments(await window.htmlApi.pickAttachments())
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.htmlApi.getPathForFile(f))
      .filter(Boolean)
    if (paths.length > 0) mergeAttachments(await window.htmlApi.addAttachmentPaths(paths))
  }
  /** pasted files with a local path go through the regular route; pure bitmaps (screenshots) hit a temp file first */
  const onPasteFiles = async (files: File[]) => {
    const paths: string[] = []
    for (const f of files) {
      const path = window.htmlApi.getPathForFile(f)
      if (path) {
        paths.push(path)
        continue
      }
      const ext = PASTE_MIME_EXT[f.type] ?? f.name.split('.').pop()?.toLowerCase() ?? 'bin'
      mergeAttachments(await window.htmlApi.addPastedImage(await f.arrayBuffer(), ext))
    }
    if (paths.length > 0) mergeAttachments(await window.htmlApi.addAttachmentPaths(paths))
  }
  /** a pasted base64 image (data: URL or a bare base64 dump) becomes a real attachment, not chat text */
  const onPasteText = (text: string): boolean => {
    const img = pastedBase64Image(text)
    if (!img) return false
    void window.htmlApi
      .addPastedImage(img.bytes.buffer as ArrayBuffer, img.ext)
      .then(mergeAttachments)
    return true
  }
  const removeAttachment = (path: string) =>
    setAttachments((prev) => prev.filter((a) => a.path !== path))
  /** image attachments ride along as multimodal input (≤5MB each, capped per message) */
  const collectImages = async (atts: AttachmentMeta[]): Promise<AgentImage[]> => {
    const imageAtts = atts.filter((a) => ATTACHMENT_IMAGE_EXTS.has(a.ext))
    const images: AgentImage[] = []
    const failures: string[] = []
    for (const att of imageAtts.slice(0, MAX_IMAGES_PER_MESSAGE)) {
      const result = await window.htmlApi.readAttachmentImage(att.path)
      if (result.ok && result.base64 && result.mime) {
        images.push({ base64: result.base64, mime: result.mime })
      } else {
        failures.push(result.error ?? t('aiImageReadFail', { name: att.name }))
      }
    }
    if (imageAtts.length > MAX_IMAGES_PER_MESSAGE) {
      failures.push(t('aiTooManyImages', { max: MAX_IMAGES_PER_MESSAGE }))
    }
    showAttachNotice(failures)
    return images
  }
  /** apply_ops `attachment://` references: land in the document's assets/ like a manually placed picture, or inline when that is not possible */
  const resolveAttachmentSrc = async (
    ref: string,
  ): Promise<{ ok: true; src: string } | { ok: false; error: string }> => {
    const name = ref.trim()
    const atts = sentAttachmentsRef.current
    const att =
      atts.find((a) => a.name === name) ??
      atts.find((a) => a.name.toLowerCase() === name.toLowerCase())
    if (!att) {
      const names = atts.map((a) => a.name).join(', ') || '(none)'
      return { ok: false, error: `no attachment named "${name}"; attached files: ${names}` }
    }
    if (!ATTACHMENT_IMAGE_EXTS.has(att.ext)) {
      return {
        ok: false,
        error: `${att.name} is not an image attachment (png/jpg/gif/webp); ask the user to attach the image file itself`,
      }
    }
    const img = await window.htmlApi.readAttachmentImage(att.path)
    if (!img.ok || !img.base64 || !img.mime) {
      return { ok: false, error: img.error ?? `could not read ${att.name}` }
    }
    // saveImage keeps webp out (assets must stay DOCX-exportable) and returns null for an unsaved document
    const ext = att.ext === 'jpeg' ? 'jpg' : att.ext
    const rel = ext === 'webp' ? null : await window.htmlApi.saveImage({ base64: img.base64, ext })
    return { ok: true, src: rel ?? `data:${img.mime};base64,${img.base64}` }
  }
  // preferred = the user's chosen width (the only value persisted); panelWidth =
  // what fits the current window. Deriving the display width from the preference
  // means a transiently small window never permanently shrinks the panel.
  const preferredWidthRef = useRef(loadAiPanelWidth(PANEL_WIDTH_KEY) ?? AI_PANEL_WIDTH_DEFAULT)
  const [panelWidth, setPanelWidth] = useState(() => clampAiPanelWidth(preferredWidthRef.current))
  const [resizing, setResizing] = useState(false)
  const asideRef = useRef<HTMLElement>(null)
  // under 900 px the dock overlays the document: modal dialog, composer focus, Esc, focus return
  useOverlayDock({
    rootRef: asideRef,
    open: open && !dockHidden,
    onClose: onCollapse,
    label: 'Mind',
  })
  const mountedRef = useRef(true)

  useEffect(() => {
    const dock = asideRef.current?.closest('.ai-dock') as HTMLElement | null
    dock?.style.setProperty('--ai-panel-width', `${panelWidth}px`)
  }, [panelWidth])

  const settingsRef = useRef<AiSettings | null>(null)
  const langRef = useRef(lang)
  langRef.current = lang
  const depsRef = useRef(deps)
  depsRef.current = deps
  const filePathRef = useRef(filePath)
  /** instruction of the in-flight run, labels its rollback snapshot */
  const runInstructionRef = useRef('')
  /** a queue batch names its own targets: the live selection is hidden from the model while it runs */
  const queueRunRef = useRef(false)
  /** whether the last started run was a queue batch (survives onDone/onError for the header retry) */
  const lastQueueRunRef = useRef(false)
  /** what the user saw for that instruction (queue submissions show a summary) */
  const runDisplayRef = useRef('')
  /** the scope quote of the last send, carried over by the header retry */
  const lastScopeRef = useRef<AiScopeQuoteData | undefined>(undefined)
  /** sids the current turn may edit (Ask AI on an element, queue run); null = the whole page */
  const fenceRef = useRef<readonly number[] | null>(null)
  /** files of a turn whose start failed: Retry sends them; Mind reads those of a started one anyway */
  const unsentFilesRef = useRef<AttachmentMeta[] | undefined>(undefined)
  const runMutatedRef = useRef(false)
  /** the ask-before-saving card of the last run; at most one, gone on the next send / New chat */
  const [saveOffer, setSaveOffer] = useState<{ name: string } | null>(null)
  /** tool activity of the whole run, for transcript persistence */
  const runToolsRef = useRef<ToolActivity[]>([])
  /** tokens billed so far in the in-flight run (summed across turns) */
  const runUsageRef = useRef<AiTokenUsageView | undefined>(undefined)
  /** tokens billed across the panel's session (the composer chip) */
  const [sessionUsage, setSessionUsage] = useState<AiTokenUsageView | undefined>(undefined)
  const chatIdsRef = useRef<{ projectId: string; chatId: string } | null>(null)
  /** messages sent before resolveChat returned, flushed once the chat id is known */
  const pendingPersistRef = useRef<
    Array<{
      role: 'user' | 'assistant'
      text: string
      tools?: ToolActivity[]
      attachments?: AttachmentMeta[]
      scope?: AiScopeQuoteData
      signed: ReturnType<typeof uniworkGate.conversation.sign>
    }>
  >([])

  const patchLast = (patch: Partial<ChatEntry> | ((last: ChatEntry) => Partial<ChatEntry>)) => {
    setChat((prev) => {
      const next = [...prev]
      const last = next[next.length - 1]
      if (!last || last.role !== 'assistant') return prev
      next[next.length - 1] = { ...last, ...(typeof patch === 'function' ? patch(last) : patch) }
      return next
    })
  }

  const persistMessage = (
    role: 'user' | 'assistant',
    text: string,
    tools?: ToolActivity[],
    attachments?: AttachmentMeta[],
    scope?: AiScopeQuoteData,
    signed = uniworkGate.conversation.sign(role),
  ) => {
    const ids = chatIdsRef.current
    if (!window.projectApi) return
    if (!ids) {
      pendingPersistRef.current.push({ role, text, tools, attachments, scope, signed })
      return
    }
    void window.projectApi
      .appendChat({
        projectId: ids.projectId,
        chatId: ids.chatId,
        role,
        text,
        ...(tools && tools.length > 0 ? { tools } : {}),
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
        ...(scope ? { scope } : {}),
        ...signed,
      })
      .catch(() => {
        /* persistence failures are silent */
      })
  }

  // The loop is built once; every mutable value goes through a ref getter
  const transportRef = useRef<ReturnType<typeof createElectronTransport> | null>(null)
  if (!transportRef.current) {
    transportRef.current = createElectronTransport(() => settingsRef.current!)
  }

  /**
   * Whole-page generation: one tool-less request whose reply is the HTML, streamed
   * into the preview mirror as it arrives. A stream that stops early leaves the user
   * a keep-or-discard choice; a stream that produced nothing is retried once.
   */
  const runPageWriter = async (
    spec: PageWriteSpec,
    signal?: AbortSignal,
  ): Promise<PageWriteResult> => {
    const { system, user, writer } = buildPageWriterRequest(spec, aiLangDirective(langRef.current))
    let draft = ''
    let timer: number | null = null
    let closed = false
    const flush = () => {
      timer = null
      if (closed) return
      depsRef.current.previewDraft(draft)
      const lines = draft.split('\n').length
      patchLast((last) => ({
        tools: last.tools?.map((tl) =>
          tl.running ? { ...tl, summary: tGlobal('aiWritingPage', { lines }) } : tl,
        ),
      }))
    }
    const attempt = () =>
      streamPage({
        transport: transportRef.current!,
        system,
        user,
        signal,
        writer,
        onProgress: (html) => {
          if (closed) return
          draft = html
          if (timer === null) timer = window.setTimeout(flush, DRAFT_PREVIEW_MS)
        },
      })
    let outcome = await attempt()
    if (outcome.status === 'empty' && !signal?.aborted) outcome = await attempt()
    // nothing may touch the mirror after this point, or the overlay would outlive the landed page
    closed = true
    if (timer !== null) window.clearTimeout(timer)
    timer = null
    const done = () => depsRef.current.previewDraft(null)
    if (outcome.status === 'complete') {
      done()
      return { ok: true, html: outcome.html }
    }
    if (outcome.status === 'empty') {
      done()
      return { ok: false, error: outcome.error }
    }
    // the draft stays visible while the user decides what to do with it
    depsRef.current.previewDraft(outcome.html)
    const keep = await new Promise<boolean>((resolve) => {
      partialResolverRef.current = resolve
      setActivePartial({ lines: outcome.html.split('\n').length })
    })
    done()
    return keep
      ? { ok: true, html: outcome.html, truncated: true }
      : {
          ok: false,
          error: `${outcome.reason}${outcome.error ? `: ${outcome.error}` : ''}; the user discarded the partial page`,
        }
  }
  const runPageWriterRef = useRef(runPageWriter)
  runPageWriterRef.current = runPageWriter

  /** Brief drafting: one tool-less request over the conversation transcript; an empty reply is retried once. */
  const runBriefWriter = async (
    spec: BriefPlanSpec,
    signal?: AbortSignal,
  ): Promise<BriefPlanResult> => {
    const { system, user, writer } = buildBriefWriterRequest(
      spec,
      loopRef.current?.messages ?? [],
      aiLangDirective(langRef.current),
    )
    patchLast((last) => ({
      tools: last.tools?.map((tl) =>
        tl.running ? { ...tl, summary: tGlobal('aiDraftingBrief') } : tl,
      ),
    }))
    const attempt = () =>
      streamBrief({ transport: transportRef.current!, system, user, signal, writer })
    let result = await attempt()
    if (!result.ok && !signal?.aborted) result = await attempt()
    return result
  }
  const runBriefWriterRef = useRef(runBriefWriter)
  runBriefWriterRef.current = runBriefWriter

  const imageStatus = useRef<UniworkCloudStatusSnapshot | null>(null)
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly
  const loopRef = useRef<AgentLoop<DocSnapshot> | null>(null)
  if (!loopRef.current) {
    loopRef.current = new AgentLoop<DocSnapshot>({
      transport: transportRef.current,
      skill: composeSkills('html+search', '', [
        createDocumentSkill(
          {
            getText: () => depsRef.current.access.getText(),
            getVersion: () => depsRef.current.access.getVersion(),
            getMap: () => depsRef.current.access.getMap(),
            getLastManualVersion: () => depsRef.current.access.getLastManualVersion(),
            getFilePath: () => depsRef.current.access.getFilePath(),
            getSelectedSid: () =>
              queueRunRef.current ? null : depsRef.current.access.getSelectedSid(),
            applyOps: (ops, label) => depsRef.current.access.applyOps(ops, label),
            replaceAll: (html, label) => depsRef.current.access.replaceAll(html, label),
            askClarification: (questions) =>
              new Promise((resolve) => {
                clarifyResolverRef.current = resolve
                setActiveClarify(questions)
              }),
            confirmBrief: (brief) =>
              new Promise((resolve) => {
                briefResolverRef.current = resolve
                setActiveBrief(brief)
              }),
            writePage: (spec, signal) => runPageWriterRef.current(spec, signal),
            planBrief: (spec, signal) => runBriefWriterRef.current(spec, signal),
            getInstruction: () => runInstructionRef.current,
            resolveAttachmentSrc: (ref) => resolveAttachmentSrc(ref),
            listAttachmentNames: () => sentAttachmentsRef.current.map((a) => a.name),
            getEditFence: () => fenceRef.current,
          },
          () => readOnlyRef.current,
          (tool) => {
            const search = tool === 'search_images'
            if (
              settingsRef.current?.gskToolsEnabled === false ||
              !cap(search ? 'imageSearch' : 'imageGeneration')
            )
              return false
            if (platform() === 'web') return true
            const status = imageStatus.current
            return (
              status?.state === 'ready' &&
              status.signedIn &&
              status.enabled &&
              status.imageTools?.[search ? 'search' : 'generate'] === true
            )
          },
        ),
        createSearchSkill(),
        createFilesSkill(() => sentAttachmentsRef.current),
        createIntentSkill(
          () => intentRef.current,
          () => isDocEmpty(depsRef.current.access.getText()),
        ),
      ]),
      captureSnapshot: () => depsRef.current.getSnapshot(),
      systemSuffix: () => aiLangDirective(langRef.current),
      events: {
        // every edit of a run is ONE undo step of the source editor (the group closes at run end)
        ...runHistoryEvents({
          get activeRunId() {
            return depsRef.current.runHistory?.activeRunId ?? null
          },
          begin: (runId) => depsRef.current.runHistory?.begin(runId),
          end: (runId, mutated) => depsRef.current.runHistory?.end(runId, mutated),
        } satisfies RunHistoryGroup),
        onText: (text) => patchLast({ text, waitLine: undefined }),
        // transport notices (UniWork AI); langRef: the loop is created once, `lang` would go stale
        onNotice: (notice) => {
          // the question was not sent: it goes back into the composer for the user to send again
          if (notice.kind === 'conversation-restarted') {
            runSkillsRef.current?.restore()
            setPrompt((current) => current || runDisplayRef.current)
          }
          patchLast(
            (last) =>
              noticePatch(
                last,
                notice,
                (key, params) => aiUniworkText(langRef.current, key, params),
                'HTML',
              ) ?? {},
          )
        },
        onToolStart: (call) => {
          // Live "running" chip: replaced in place by onToolExecuted
          patchLast((last) => ({
            tools: [
              ...(last.tools ?? []),
              { name: call.name, summary: call.name.replace(/[_-]+/g, ' '), running: true },
            ],
          }))
        },
        onToolExecuted: ({ call, execution, snapshotBefore }) => {
          if (execution.mutated) runMutatedRef.current = true
          if (snapshotBefore !== undefined) {
            const label = runInstructionRef.current.slice(0, 40)
            const time = new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })
            setSnapshots((prev) => trimSnapshots([...prev, { label, time, doc: snapshotBefore }]))
          }
          const activity: ToolActivity = {
            name: call.name,
            summary: execution.summary,
            isError: execution.isError,
            output: execution.output?.slice(0, TOOL_OUTPUT_MAX_CHARS),
          }
          runToolsRef.current.push(activity)
          patchLast((last) => {
            // Swap out the running placeholder pushed by onToolStart (parse-fail calls have none)
            const tools = [...(last.tools ?? [])]
            if (tools.at(-1)?.running) tools.pop()
            return { tools: [...tools, activity] }
          })
        },
        onTurnEnd: () => {
          patchLast({ streaming: false, waitLine: undefined })
          setChat((prev) => [...prev, { role: 'assistant', text: '', streaming: true }])
        },
        onUsage: (usage) => {
          runUsageRef.current = addTokenUsage(runUsageRef.current, usage)
          setSessionUsage((prev) => addTokenUsage(prev, usage))
          patchLast({ usage: runUsageRef.current })
        },
        onDone: ({ text, cancelled, turnLimit, truncated }) => {
          const base = turnLimit
            ? [text, tGlobal('aiTurnLimit')].filter(Boolean).join('\n\n')
            : text || (cancelled ? tGlobal('aiStopped') : '')
          // A reasoning model can spend the entire output budget on thinking and close the
          // turn with finish_reason=length and no prose at all — the bare "(no reply)" read
          // as the assistant ignoring the user. Name the truncation, as docs already does.
          const final = truncated
            ? [base, tGlobal('aiTruncatedNote')].filter(Boolean).join('\n\n')
            : base
          patchLast((last) => ({
            streaming: false,
            stopped: cancelled,
            streamedText: Boolean(text?.trim()),
            mutated: runMutatedRef.current,
            waitLine: undefined,
            // a restarted conversation or UniWork AI being off ends the turn on purpose: the note is the whole reply
            text:
              final ||
              (last.tools?.length || endsQuietly(last.notes) ? last.text : tGlobal('aiNoReply')),
            // A stop mid-tool can leave a running placeholder behind — drop it
            tools: last.tools?.filter((tl) => !tl.running),
          }))
          persistMessage('assistant', final, runToolsRef.current)
          // the AI wash stays past the run (G6-09); the next run or a user Save clears it
          // an offer only for an unsaved page the run changed: one card, replacing any older one
          const offer = depsRef.current.onRunDone(runMutatedRef.current)
          setSaveOffer(typeof offer === 'string' ? { name: offer } : null)
          queueRunRef.current = false
          setBusy(false)
        },
        onError: (error, errorKey) => {
          // once a tool ran the message was delivered; a later turn failing is not a send failure
          // a refused question (too long, rejected) is no send failure to retry as is: it goes back
          // into the composer to be shortened or fixed, as the message says
          const refused = isUniworkRefusalErrorKey(errorKey)
          if (refused) {
            runSkillsRef.current?.restore()
            setPrompt((current) => current || runDisplayRef.current)
          }
          const undelivered = runToolsRef.current.length === 0 && !refused
          setChat((prev) => {
            const next = [...prev]
            for (let i = undelivered ? next.length - 1 : -1; i >= 0; i--) {
              const entry = next[i]!
              if (entry.role === 'user') {
                next[i] = { ...entry, undelivered: true }
                break
              }
            }
            const last = next.at(-1)
            if (last?.role === 'assistant') {
              next[next.length - 1] = {
                ...last,
                streaming: false,
                waitLine: undefined,
                text: error,
                errorKey,
                isError: true,
                tools: last.tools?.filter((tl) => !tl.running),
              }
            }
            return next
          })
          queueRunRef.current = false
          setBusy(false)
        },
      },
    })
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clarifyResolverRef.current?.({ answers: '', cancelled: true })
      briefResolverRef.current?.({ kind: 'cancelled' })
      partialResolverRef.current?.(false)
      loopRef.current?.cancel()
      depsRef.current.clearHighlights()
    }
  }, [])

  // ── chat-history persistence: bind to the file, restore prior transcript ──
  useEffect(() => {
    const api = window.projectApi
    if (!api) return
    const tempChatId = `unsaved-${Date.now()}`
    void api
      .resolveChat({ filePath: filePathRef.current ?? null, tempChatId })
      .then((ids) => {
        chatIdsRef.current = ids
        for (const msg of pendingPersistRef.current.splice(0)) {
          persistMessage(msg.role, msg.text, msg.tools, msg.attachments, msg.scope, msg.signed)
        }
        return restoreHistory
          ? api.loadChat({ projectId: ids.projectId, chatId: ids.chatId, limit: 200 })
          : []
      })
      .then((msgs) => {
        if (msgs.length === 0) return
        // the user may have sent a message while history was loading — never
        // replace a live transcript (and don't clobber the loop context)
        const applied = chatEmptyRef.current
        // stored metadata only: the chips render name/size, a still-readable image gets its thumbnail
        const restoredAtts = (m: (typeof msgs)[number]): AttachmentMeta[] | undefined =>
          m.attachments
            ?.filter((a) => a.path)
            .map((a) => ({
              name: a.name,
              path: a.path ?? '',
              ext: a.ext ?? '',
              sizeBytes: a.sizeBytes ?? 0,
            }))
        setChat((prev) => {
          if (prev.length > 0) return prev
          return msgs.map((m) => ({
            role: m.role,
            text: m.text,
            tools: m.tools?.map((tool) => ({
              name: tool.name,
              summary: tool.summary,
              isError: tool.isError,
              output: tool.output ? tool.output.slice(0, TOOL_OUTPUT_MAX_CHARS) : undefined,
            })),
            attachments: restoredAtts(m),
            ...(m.scope ? { scope: m.scope } : {}),
          }))
        })
        if (applied && !loopRef.current?.busy) {
          const own = uniworkGate.conversation.restored(msgs)
          loopRef.current?.restore(own.map((m) => ({ role: m.role, text: m.text })))
          // follow-up turns can keep reading the files of the questions that were answered; one
          // without an answer may never have run
          rememberFiles(
            own.flatMap((m, i) =>
              own[i + 1]?.role === 'assistant' ? (restoredAtts(m) ?? []) : [],
            ),
          )
        }
      })
      .catch(() => {
        /* history load failures are silent */
      })
    // once per mount: another account remounts the panel with a new key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // answered receipts belong to the document they were given for: drop them when another
  // one opens (an untitled document getting its first path is the same document)
  useEffect(() => {
    const previous = filePathRef.current
    if (previous && previous !== filePath) setReceipts([])
  }, [filePath])

  /** after an untitled document's first save, bind the unsaved-* history to the real path */
  useEffect(() => {
    filePathRef.current = filePath
    const ids = chatIdsRef.current
    if (!window.projectApi || !ids || !filePath || !ids.chatId.startsWith('unsaved-')) return
    void window.projectApi
      .rebindChat({ projectId: ids.projectId, tempChatId: ids.chatId, newFilePath: filePath })
      .then((r) => {
        if (r?.chatId) chatIdsRef.current = r
      })
      .catch(() => {
        /* silent */
      })
  }, [filePath])

  useEffect(() => {
    if (stickToBottomRef.current) {
      chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight })
    }
  }, [chat, busy])

  const onChatScroll = (): void => {
    const el = chatRef.current
    if (!el) return
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }

  const rememberFiles = (files: AttachmentMeta[]) => {
    const seen = new Set(sentAttachmentsRef.current.map((a) => a.path))
    for (const a of files) {
      if (seen.has(a.path)) continue
      seen.add(a.path)
      sentAttachmentsRef.current.push(a)
    }
  }

  /** what goes with a conversation; the last `keep` entries stay */
  const leaveConversation = (keep: number) => {
    loopRef.current?.reset()
    setChat((prev) => prev.slice(prev.length - keep))
    setReceipts([])
    sentAttachmentsRef.current = []
  }
  /** a question stays on screen with its reply; the first one for another organization does so alone */
  const beginConversation = () =>
    uniworkGate.conversation.begin(() => {
      dropHandedQuestions(true)
      leaveConversation(2)
    })

  interface Turn {
    readonly instruction: string
    readonly display: string
    readonly files: AttachmentMeta[]
    readonly queueRun: boolean
    readonly scope: AiScopeQuoteData | undefined
    readonly fence: readonly number[] | null
  }
  /** what Retry sends: a turn that started, or whose start failed */
  const keepForRetry = (turn: Turn, unsent?: AttachmentMeta[]) => {
    runInstructionRef.current = turn.instruction
    runDisplayRef.current = turn.display
    lastQueueRunRef.current = turn.queueRun
    lastScopeRef.current = turn.scope
    fenceRef.current = turn.fence
    unsentFilesRef.current = unsent
  }
  /**
   * A turn starts, here and nowhere else: right before loop.run, after the last comparison. What
   * Mind may read and what Retry sends belong to turns that started.
   */
  const startTurn = (turn: Turn) => {
    preparingRef.current = null
    beginConversation()
    keepForRetry(turn)
    queueRunRef.current = turn.queueRun
    rememberFiles(turn.files)
  }

  /** false when nothing was started (empty text or a run already active) */
  const send = (
    text: string,
    displayText?: string,
    queueRun = false,
    attachmentsOverride?: AttachmentMeta[],
    scope?: AiScopeQuoteData,
    fenceSids: readonly number[] | null = null,
    prepared?: PreparedSkillMessage,
    /** the files the box held at Send, from a send from the box alone: nothing else may clear its
     * text or take its files */
    boxFiles?: AttachmentMeta[],
  ): boolean => {
    if (skillAttachments.isPreparing()) return false
    const instruction = text.trim()
    const loop = loopRef.current
    if (needModelHint !== null || !instruction || !loop || loop.busy) return false
    // presets, retry and continue refuse like Send until the UniWork disclosure is acknowledged
    if (uniworkGate.refuse()) return false
    const permit = prepared?.permit ?? uniworkGate.permit()
    // a send from the box consumes the composer attachments: echoed on the bubble, images multimodal, files via the skill
    const sentAtts = attachmentsOverride ?? boxFiles ?? []
    if (sentAtts.length > 0 && !attachmentsOverride) setAttachments(withoutSentFiles(sentAtts))
    runSkillsRef.current = prepared ?? null
    stickToBottomRef.current = true
    const fence = sendFence(fenceSids)
    const turn: Turn = {
      instruction,
      display: displayText ?? instruction,
      files: sentAtts,
      queueRun,
      scope,
      fence,
    }
    runMutatedRef.current = false
    // a new run starts its own wash: the previous run's marks go
    depsRef.current.clearHighlights()
    setSaveOffer(null)
    runToolsRef.current = []
    runUsageRef.current = undefined
    setChat((prev) => [
      ...prev,
      {
        role: 'user',
        text: displayText ?? instruction,
        ...(prepared ? { skills: prepared.names } : {}),
        instruction: displayText ? instruction : undefined,
        queueRun: queueRun || undefined,
        attachments: sentAtts.length > 0 ? sentAtts : undefined,
        scope,
        fenceSids: fence ? [...fence] : undefined,
      },
      { role: 'assistant', text: '', streaming: true },
    ])
    if (boxFiles) setPrompt(clearSentText(instruction))
    setBusy(true)
    // persist what the user saw — a restored transcript must not surface the
    // internal batch protocol text behind a queue submission
    persistMessage('user', displayText ?? instruction, undefined, sentAtts, scope)
    // Stop / New chat during the pre-run reads (settings, image bytes) bump the sequence; a stale send never starts the loop
    const seq = ++sendSeqRef.current
    preparingRef.current = permit
    const giveBack = () => {
      prepared?.restore()
      // an element ask goes back as the user phrased it, never its protocol text
      const words = fence ? (displayText ?? instruction) : instruction
      setPrompt((draft) => belowDraft(draft, words))
      if (sentAtts.length > 0)
        setAttachments((prev) => [
          ...prev,
          ...sentAtts.filter((a) => !prev.some((p) => p.path === a.path)),
        ])
    }
    void (async () => {
      try {
        const s = await window.htmlApi.getAiSettings()
        settingsRef.current = s
        const images = sentAtts.length > 0 ? await collectImages(sentAtts) : []
        if (
          !mountedRef.current ||
          seq !== sendSeqRef.current ||
          (prepared && !prepared.isCurrent())
        )
          return
        // the organization or the file changed since Send: no run, and the words go back
        const given = permit()
        if (given !== 'same') {
          preparingRef.current = null
          setChat((prev) => prev.slice(0, -2))
          setBusy(false)
          if (given === 'stranger') return
          giveBack()
          return
        }
        startTurn(turn)
        await loop.run(prepared?.instruction ?? instruction, images.length > 0 ? images : undefined)
      } catch (err) {
        // a send cancelled during its pre-run reads must not paint its error onto a later turn's bubble
        if (
          !mountedRef.current ||
          seq !== sendSeqRef.current ||
          (prepared && !prepared.isCurrent())
        )
          return
        preparingRef.current = null
        if (permit() === 'same') beginConversation()
        keepForRetry(turn, sentAtts)
        giveBack()
        patchLast({
          streaming: false,
          text: err instanceof Error ? err.message : String(err),
          isError: true,
        })
        queueRunRef.current = false
        setBusy(false)
      }
    })()
    return true
  }

  /** one run for the whole queue; every item is consumed up front, failures go through retry */
  const sendQueue = (): void => {
    const access = depsRef.current.access
    const entries = liveItems(
      resolveQueue(buildProjection(access.getText(), access.getMap()), access.getMap(), editQueue),
    )
    if (entries.length === 0) {
      onQueueClear()
      return
    }
    const started = send(
      buildQueueInstruction(entries),
      buildQueueSummary(t('aiQueueSubmitted', { count: entries.length }), entries),
      true,
      undefined,
      undefined,
      entries.map((entry) => entry.target.sid),
    )
    // consume only once the run is under way; a failed run keeps its retry via the bubble's instruction
    if (started) onQueueConsume(editQueue.map((item) => item.qid))
  }

  /** finish pending cards as skipped so no promise is left dangling */
  const dismissCards = (): void => {
    clarifyResolverRef.current?.({ answers: '', cancelled: true })
    clarifyResolverRef.current = null
    setActiveClarify(null)
    briefResolverRef.current?.({ kind: 'cancelled' })
    briefResolverRef.current = null
    setActiveBrief(null)
    decidePartial(false)
  }

  const decidePartial = (keep: boolean): void => {
    partialResolverRef.current?.(keep)
    partialResolverRef.current = null
    setActivePartial(null)
  }

  /** pre-run send in flight (reads before loop.run): cancelling it drops the empty reply and marks the message undelivered */
  const cancelPendingSend = (): void => {
    sendSeqRef.current++
    // its question stays on screen, with a Retry
    if (preparingRef.current?.() === 'same') beginConversation()
    preparingRef.current = null
    setChat((prev) => {
      const last = prev.at(-1)
      if (!last || last.role !== 'assistant' || !last.streaming || last.text) return prev
      const rest = prev.slice(0, -1)
      const user = rest.at(-1)
      if (user?.role === 'user') rest[rest.length - 1] = { ...user, undelivered: true }
      return rest
    })
    queueRunRef.current = false
    setBusy(false)
  }

  /** Enter while a reply runs: the draft joins the queue above the composer */
  const enqueueDraft = () => {
    // the draft a send is still preparing is on its way already
    if (skillAttachments.isPreparing()) return
    const text = prompt.trim()
    if (!text) return
    // the queued message owns the composer attachments; pump time passes them as an override
    const atts = attachmentsRef.current
    if (atts.length > 0) setAttachments([])
    msgQueue.enqueue(text, atts)
    setPrompt('')
  }

  const stop = (): void => {
    skillAttachments.cancel()
    msgQueue.hold()
    dismissCards()
    const loop = loopRef.current
    if (loop?.busy) loop.cancel()
    else cancelPendingSend()
    inputRef.current?.focus()
  }

  const retry = (): void => {
    send(
      runInstructionRef.current,
      runDisplayRef.current,
      lastQueueRunRef.current,
      unsentFilesRef.current,
      lastScopeRef.current,
      fenceRef.current,
    )
  }

  /** [label](htmlnav://sid/N) links in replies select that element */
  const docNav = {
    scheme: DOC_NAV_SCHEME,
    onNavigate: (href: string) => {
      const sid = parseDocNavHref(href)
      if (sid !== null) depsRef.current.navigateTo(sid)
    },
  }

  const draftNonceRef = useRef(0)
  useEffect(() => {
    if (!draft || draft.nonce === draftNonceRef.current) return
    draftNonceRef.current = draft.nonce
    setPrompt(draft.text)
    inputRef.current?.focus()
  }, [draft])

  const notice = useUniworkNotice<UniworkCloudStatusSnapshot>(window.htmlApi, filePath)
  const cloudSnapshot = notice.status
  imageStatus.current = cloudSnapshot

  // ribbon presets auto-send; while a run is active they land in the composer instead
  const dropHandedQuestions = useHandedQuestion({
    question: preset,
    store: handed,
    notice,
    take: (preset, { held, mayRun }) => {
      // a preset that does not run waits in the composer, word for word (below a draft if it was
      // held): an element ask as the user phrased it (never its protocol text). It takes focus
      // there unless a refusal moved it to the UniWork AI disclosure (acknowledge first)
      const kept = preset.fenceSids ? (preset.displayText ?? preset.text) : preset.text
      const toComposer = (refused: boolean) => {
        setPrompt((draft) => (held ? belowDraft(draft, kept) : kept))
        if (!(refused && uniworkGate.isBlocked())) inputRef.current?.focus()
      }
      // the text goes out word for word (a host job is recognised by it, UNI-2264). One that cannot
      // run now (busy, no model yet, the UniWork AI disclosure not acknowledged) waits in the
      // composer; `busy` covers a run still reading before its loop starts
      if (preset.autoRun === false) toComposer(false)
      else if (
        !mayRun ||
        (held && busy) ||
        !send(preset.text, preset.displayText, false, undefined, preset.scope, preset.fenceSids)
      )
        toComposer(true)
    },
  })

  const copyMessage = (text: string, idx: number): void => {
    void navigator.clipboard.writeText(text)
    setCopiedIdx(idx)
    window.setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1200)
  }

  const rollback = (snapshot: Snapshot): void => {
    if (busy) return
    depsRef.current.restoreSnapshot(snapshot.doc)
    setSnapshots((prev) => prev.filter((s) => s !== snapshot))
  }

  // Re-derive the display width on window resize (max is 60% of the window);
  // growing the window back restores the preferred width
  useEffect(() => {
    const onResize = (): void => setPanelWidth(clampAiPanelWidth(preferredWidthRef.current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const resizeCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => resizeCleanupRef.current?.(), [])

  /** Drag the inner panel edge to resize from the selected window side. */
  const startResize = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const resizer = e.currentTarget
    setResizing(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (ev: PointerEvent): void => {
      const w = clampAiPanelWidth(aiPanelWidthAtPointer(ev.clientX))
      preferredWidthRef.current = w
      setPanelWidth(w)
    }
    let done = false
    const cleanup = (): void => {
      if (done) return
      done = true
      resizeCleanupRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', cleanup)
      window.removeEventListener('pointercancel', cleanup)
      resizer.removeEventListener('lostpointercapture', cleanup)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setResizing(false)
      saveAiPanelWidth(PANEL_WIDTH_KEY, preferredWidthRef.current)
    }
    resizeCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', cleanup)
    window.addEventListener('pointercancel', cleanup)
    resizer.addEventListener('lostpointercapture', cleanup)
    resizer.setPointerCapture(e.pointerId)
  }

  useEffect(() => {
    let cancelled = false
    const sync = () => {
      void window.htmlApi
        ?.getAiSettings?.()
        .then((s) => {
          if (cancelled) return
          settingsRef.current = s
        })
        .catch(() => {})
    }
    sync()
    const off = window.htmlApi?.onAiSettingsChanged?.(sync)
    return () => {
      cancelled = true
      off?.()
    }
  }, [])

  const [composerAnnouncement, setComposerAnnouncement] = useState('')
  const composerNoteState = composerNoteFor({
    uniworkSelected: true,
    cloudState: cloudSnapshot?.state ?? null,
    signedOut: cloudSnapshot ? !cloudSnapshot.signedIn : undefined,
  })
  // the disclosure gate must not depend on the composer being mounted (collapsed rail): the panel
  // reads the same ack key itself, so a ribbon action that fires while collapsed is refused too
  uniworkGate.setPanelBlocked(notice.blocked, notice.subject)
  /** what is on screen may be sent again */
  const canRetry = !busy && !uniworkGate.conversation.elsewhere()
  // a refusal while collapsed expands the panel; once open it announces and focuses the disclosure
  uniworkGate.setPanelOpen(open, onExpand)
  useEffect(() => {
    if (open) uniworkGate.flushPendingRefusal()
  }, [open, uniworkGate])

  // The composer rerenders on each keystroke; only the page source changes its blank state.
  const starterSource = chat.length === 0 ? deps.access.getText() : null
  const docEmpty = useMemo(
    () => starterSource !== null && isDocEmpty(starterSource),
    [starterSource],
  )

  const lastEntry = chat.at(-1)
  const panelLiveAnnouncement =
    chat.length > 0 || busy
      ? computePanelLiveAnnouncement({
          entries: chat,
          busy,
          translate: (key, vars) => aiUniworkText(lang, key, vars),
          lastEntryChipInput:
            lastEntry && lastEntry.role === 'assistant'
              ? {
                  mutated: Boolean(lastEntry.mutated),
                  stopped: Boolean(lastEntry.stopped),
                  hasStreamedText: lastEntry.streamedText ?? Boolean(lastEntry.text?.trim()),
                  clarifyAsked: receipts.some((r) => Boolean(r.qa)),
                  droppedToolCalls: droppedCallsOfNotes(lastEntry.notes),
                  toolExecutions: lastEntry.tools,
                  isError: Boolean(lastEntry.isError),
                  error: lastEntry.isError
                    ? uniworkErrorForEntry(lastEntry.errorKey, lastEntry.text)
                    : null,
                }
              : null,
        })
      : composerAnnouncement

  const newChat = () => {
    dropHandedQuestions()
    msgQueue.clear()
    preparingRef.current = null
    stop()
    uniworkGate.conversation.forget()
    leaveConversation(0)
    setBusy(false)
    setSaveOffer(null)
    skillAttachments.clear()
    setAttachments([])
    setAttachNotice(null)
  }

  const liveText = panelLiveAnnouncement
  return (
    <aside
      ref={asideRef}
      className={`copilot${resizing ? ' ai-panel-resizing' : ''}${dragOver ? ' ai-panel-dragover' : ''}`}
      style={{ width: '100%' }}
      dir={lang === 'ar' || lang === 'he' ? 'rtl' : undefined}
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
      onDrop={(e) => void onDrop(e)}
    >
      <div
        className="ai-panel-resizer"
        onPointerDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label="Mind"
      />
      <header className="ai-panel-header">
        <span className="ai-panel-title">
          <UniAiMark size={22} />
          Mind
        </span>
        <div className="ai-panel-header-actions">
          <AiPanelSideButton
            lang={lang}
            onMove={(side) => window.htmlApi.setAiPanelPrefs({ side })}
          />
          {chat.length > 0 && (
            <button
              className="ai-header-btn"
              onClick={newChat}
              data-tip={t('aiNewChat')}
              aria-label={t('aiNewChat')}
            >
              <IconNewChat />
            </button>
          )}
          <button
            className="ai-header-btn ai-panel-collapse"
            onClick={onCollapse}
            data-tip={t('aiCollapsePanel')}
            aria-label={t('aiCollapsePanel')}
          >
            <IconCollapse />
          </button>
        </div>
      </header>

      <div className="ai-sr-status" aria-live="polite" aria-atomic="true">
        {liveText}
      </div>
      <div
        className="ai-chat"
        ref={chatRef}
        aria-busy={busy ? 'true' : undefined}
        onScroll={onChatScroll}
      >
        {chat.length === 0 && (
          <div className="ai-chat-empty">
            <div className="ai-chat-empty-title">
              {t(
                docEmpty
                  ? intent === 'write'
                    ? 'aiEmptyWriteTitle'
                    : 'aiEmptyTitle'
                  : 'aiEmptyDocTitle',
              )}
            </div>
            <div className="ai-chat-empty-body">
              {t(
                docEmpty
                  ? intent === 'write'
                    ? 'aiEmptyWriteBody'
                    : 'aiEmptyBody'
                  : 'aiEmptyDocBody',
              )}
            </div>
            <div className="ai-starter-list">
              {(docEmpty
                ? intent === 'write'
                  ? WRITE_STARTERS
                  : GENERATE_STARTERS
                : EDIT_STARTERS
              ).map(([label, promptKey]) => (
                <button
                  key={label}
                  className="ai-starter"
                  onClick={() => {
                    setPrompt(t(promptKey))
                    inputRef.current?.focus()
                  }}
                >
                  {t(label)}
                </button>
              ))}
            </div>
          </div>
        )}
        {chat.map((entry, i) => {
          if (entry.role === 'user') {
            // a UniWork error turn carries its own labelled S9 action (Retry only where the table allows
            // it), so the "not sent" bubble adds no Retry of its own; failures of other providers keep it
            const next = chat[i + 1]
            const uniworkErrorFollows =
              next?.role === 'assistant' && Boolean(next.isError) && next.errorKey !== undefined
            const own = receipts.filter((r) => r.afterIdx === i)
            return (
              <div key={i} className="ai-msg ai-msg-user">
                <AiSkillChips lang={lang} names={entry.skills ?? []} />
                {entry.scope && <AiScopeQuote scope={entry.scope} />}
                {entry.attachments && entry.attachments.length > 0 && (
                  <div className="ai-msg-attachments">
                    <AttachmentList atts={entry.attachments} previews={attachmentPreviews} />
                  </div>
                )}
                <span dir="auto">{entry.text}</span>
                {own.map((r, k) =>
                  r.qa ? (
                    <div key={`ca${k}`} className="ai-clarify-answered">
                      {r.qa.map((pair, m) => (
                        <div key={m} className="ai-clarify-answered-row">
                          <div className="ai-clarify-answered-q">{pair.q}</div>
                          <div className="ai-clarify-answered-a">{pair.a}</div>
                        </div>
                      ))}
                    </div>
                  ) : r.brief ? (
                    <div key={`br${k}`} className="brief-receipt">
                      <b>{t('briefTitle')}</b> ·{' '}
                      {t('briefReceipt', { hook: r.brief.core_hook, n: r.brief.sections.length })}
                    </div>
                  ) : null,
                )}
                {entry.undelivered && (
                  <div className="ai-msg-undelivered">
                    {t('aiUndelivered')}
                    {canRetry && !uniworkErrorFollows && (
                      <button
                        className="ai-retry-btn"
                        onClick={() =>
                          send(
                            entry.instruction ?? entry.text,
                            entry.text,
                            entry.queueRun,
                            entry.attachments ?? [],
                            entry.scope,
                            entry.fenceSids,
                          )
                        }
                      >
                        {t('aiRetry')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          }
          const hasTools = (entry.tools?.length ?? 0) > 0
          if (
            !entry.text &&
            !entry.streaming &&
            !hasTools &&
            !entry.notes?.length &&
            !entry.stopped &&
            !entry.mutated
          )
            return null
          const isLast = i === chat.length - 1
          // Action row appears once per completed reply: on the turn's final segment only
          // (mid-turn segments have a following assistant entry; the live turn ends when !busy)
          const turnEnded = isTurnEnded(chat, i, busy)
          const showToolbar = !entry.streaming && turnEnded && !!entry.text && !entry.isError
          const chipView = getEntryResultChipView(
            chat,
            i,
            busy,
            (key, vars) => aiUniworkText(lang, key, vars),
            {
              mutated: Boolean(entry.mutated),
              stopped: Boolean(entry.stopped),
              hasStreamedText: entry.streamedText ?? Boolean(entry.text?.trim()),
              clarifyAsked: receipts.some((r) => Boolean(r.qa)),
              droppedToolCalls: droppedCallsOfNotes(entry.notes),
              toolExecutions: entry.tools,
              isError: Boolean(entry.isError),
              error: entry.isError ? uniworkErrorForEntry(entry.errorKey, entry.text) : null,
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
              className={`ai-msg ai-msg-assistant${entry.isError ? ' ai-msg-error' : ''}${entry.streaming ? ' ai-msg-streaming' : ''}`}
            >
              {Boolean(entry.notes?.length || entry.waitLine) && (
                <div className="ai-msg-live">
                  {entry.notes?.map((note, k) => (
                    <div key={`un${k}`} className="ai-msg-notice">
                      {note.text}
                    </div>
                  ))}
                  {entry.waitLine && <div className="ai-msg-notice">{entry.waitLine}</div>}
                </div>
              )}
              {!entry.text && entry.streaming ? (
                <span className="ai-typing-row">
                  <AiTypingIndicator label={hasTools ? t('aiWorking') : t('aiThinking')} />
                </span>
              ) : (
                (bodyText || chip) && (
                  <div className="ai-msg-answer" dir="auto">
                    {(bodyText || chipLead) && (
                      <Markdown text={bodyText ?? ''} nav={docNav} lead={chipLead} />
                    )}
                  </div>
                )
              )}
              {chip?.chip === 'edited' && (
                <div className="ai-result-actions">
                  <button
                    type="button"
                    className="ai-result-view-changes"
                    onClick={() => {
                      const firstSid = depsRef.current.access.getMap().elements[0]?.sid ?? 1
                      depsRef.current.navigateTo(firstSid)
                    }}
                  >
                    {aiUniworkText(lang, 'aiResultViewChanges')}
                  </button>
                  <span className="ai-result-edited-hint">
                    {singleShortcutHint(aiUniworkText(lang, 'aiResultEditedHint'))}
                  </span>
                </div>
              )}
              <AiErrorAction
                chip={chip}
                lang={lang}
                waiting={Boolean(entry.waitLine)}
                onRetry={isLast && canRetry && runInstructionRef.current ? retry : undefined}
                onSignIn={() => void readUniworkCloudStatus()?.signIn?.()}
                onAskAgain={isLast && !busy ? () => inputRef.current?.focus() : undefined}
              />
              {stoppedText && (
                <div className="ai-run-stopped" dir="auto">
                  {stoppedText}
                </div>
              )}
              {hasTools && <ToolChipList tools={entry.tools!} />}
              {entry.usage && (
                <div className="ai-message-usage">
                  <AiUsageChip usage={entry.usage} lang={lang} />
                </div>
              )}
              {showToolbar && (
                <div className="ai-msg-toolbar">
                  <button
                    className="ai-msg-tool-btn"
                    onClick={() => copyMessage(entry.text, i)}
                    aria-label={t('aiCopyReplyTitle')}
                    data-tip={t('aiCopyReplyTitle')}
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
                  {isLast && canRetry && runInstructionRef.current && (
                    <button
                      className="ai-msg-tool-btn"
                      onClick={retry}
                      aria-label={t('aiRegenerateTitle')}
                      data-tip={t('aiRegenerateTitle')}
                    >
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        <path d="M 12.68 6.65 a 4.86 4.86 0 0 0 -9 -1.08 M 3.32 9.35 a 4.86 4.86 0 0 0 9 1.08" />
                        <path d="M 12.95 3.05 v 2.7 h -2.7 M 3.05 12.95 v -2.7 h 2.7" />
                      </svg>
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
        {saveOffer && !busy && (
          <AiSaveDraftCard
            lang={lang}
            name={saveOffer.name}
            onSave={() => {
              const { name } = saveOffer
              setSaveOffer(null)
              depsRef.current.onSaveOffer(name)
            }}
            onLater={() => setSaveOffer(null)}
          />
        )}
      </div>

      {snapshots.length > 0 && (
        <div className="ai-versions">
          <div className="ai-versions-title">
            <IconClock />
            {t('aiSnapshotsTitle')}
          </div>
          {snapshots.map((s, i) => (
            <div key={i} className="ai-version-row">
              <span className="ai-version-label" data-tip={s.label}>
                <span className="ai-version-time">{s.time}</span>
                {s.label}
              </span>
              <button className="ai-version-rollback" disabled={busy} onClick={() => rollback(s)}>
                {t('aiRollback')}
              </button>
            </div>
          ))}
        </div>
      )}

      {activeClarify && (
        <div className="ai-composer">
          <ClarifyCard
            t={t}
            questions={activeClarify}
            onSubmit={(answers, qa) => {
              const idx = chat.map((c) => c.role).lastIndexOf('user')
              clarifyResolverRef.current?.({ answers })
              clarifyResolverRef.current = null
              setActiveClarify(null)
              setReceipts((prev) => [...prev, { afterIdx: idx, qa }])
            }}
            onSkip={() => {
              clarifyResolverRef.current?.({ answers: '', cancelled: true })
              clarifyResolverRef.current = null
              setActiveClarify(null)
            }}
          />
          <UniworkDisclosureShort {...notice.disclosure} lang={lang} />
        </div>
      )}
      {activeBrief && !activeClarify && (
        <div className="ai-composer">
          <BriefCard
            key={activeBrief.core_hook + activeBrief.sections.length}
            brief={activeBrief}
            onDecide={(decision) => {
              const idx = chat.map((c) => c.role).lastIndexOf('user')
              if (decision.kind === 'confirmed') {
                depsRef.current.onBriefConfirmed(decision.brief)
                setReceipts((prev) => [...prev, { afterIdx: idx, brief: decision.brief }])
              }
              briefResolverRef.current?.(decision)
              briefResolverRef.current = null
              setActiveBrief(null)
            }}
          />
          <UniworkDisclosureShort {...notice.disclosure} lang={lang} />
        </div>
      )}
      {activePartial && !activeClarify && !activeBrief && (
        <div className="ai-composer">
          <div className="brief-card ai-partial-card" role="group" aria-label={t('aiPartialTitle')}>
            <div className="ai-partial-title">{t('aiPartialTitle')}</div>
            <div className="ai-partial-body">
              {t('aiPartialBody', { lines: activePartial.lines })}
            </div>
            <div className="brief-actions">
              <button type="button" className="brief-btn" onClick={() => decidePartial(false)}>
                {t('aiPartialDiscard')}
              </button>
              <button
                type="button"
                className="brief-btn primary"
                onClick={() => decidePartial(true)}
              >
                {t('aiPartialAdopt')}
              </button>
            </div>
          </div>
          <UniworkDisclosureShort {...notice.disclosure} lang={lang} />
        </div>
      )}
      <div
        className="ai-composer"
        style={activeClarify || activeBrief || activePartial ? { display: 'none' } : undefined}
      >
        {chat.length === 0 && docEmpty && !readOnly && (
          <div className="ai-intent-bar">
            <div className="ai-intent-label">{t('aiIntentLabel')}</div>
            <div className="ai-intent-cards" role="radiogroup" aria-label={t('aiIntentLabel')}>
              {(
                [
                  ['design', 'aiIntentDesign', 'aiIntentDesignDesc'],
                  ['write', 'aiIntentWrite', 'aiIntentWriteDesc'],
                ] as const
              ).map(([kind, title, desc]) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={intent === kind}
                  className={`ai-intent-card${intent === kind ? ' selected' : ''}`}
                  data-tip={t(desc)}
                  onClick={() => {
                    setIntent(kind)
                    inputRef.current?.focus()
                  }}
                >
                  <span className="ai-intent-card-icon" aria-hidden>
                    {kind === 'design' ? (
                      <svg width="16" height="16" viewBox="0 0 20 20" fill="none">
                        <rect x="2.5" y="2.5" width="15" height="15" rx="2.5" />
                        <path d="M2.5 7.5h15M7.5 7.5v10" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 20 20" fill="none">
                        <path d="M4 15.5h12M4 4.5h12M4 8.2h12M4 11.8h8" />
                      </svg>
                    )}
                  </span>
                  <span className="ai-intent-card-title">{t(title)}</span>
                  {intent === kind && (
                    <span className="ai-intent-card-check" aria-hidden>
                      <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                        <path d="M2 5.2l2.2 2.2L8 3" />
                      </svg>
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
        {!readOnly && editQueue.length > 0 && (
          <EditQueueCard
            items={editQueue}
            text={deps.access.getText()}
            map={deps.access.getMap()}
            busy={busy}
            onEditInstruction={onQueueEditInstruction}
            onRemove={onQueueRemove}
            onDiscardAll={onQueueClear}
            onFocus={onQueueFocus}
            onSend={sendQueue}
          />
        )}
        {attachments.length > 0 && (
          <div className="ai-attachments">
            <AttachmentList
              atts={attachments}
              previews={attachmentPreviews}
              onRemove={removeAttachment}
              removeLabel={t('aiRemoveAttachmentTitle')}
            />
          </div>
        )}
        {attachNotice && <div className="ai-attach-notice">{attachNotice}</div>}
        <SkillAttachmentDraft state={skillAttachments} lang={lang} />
        <AiComposer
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
          onQueue={enqueueDraft}
          queuePlaceholder={AI_QUEUE_LABELS[lang].queuePlaceholder}
          value={prompt}
          busy={busy}
          placeholder={t('aiComposerPlaceholder')}
          hintIdle={t('aiHintIdle')}
          hintBusy={t('aiHintBusy')}
          sendLabel={t('aiSend')}
          stopLabel={t('aiStop')}
          iconOnly
          textareaRef={inputRef}
          onChange={setPrompt}
          onSend={() => {
            // the files of this message are those the box holds now, not when the skills are ready
            const files = attachmentsRef.current
            skillAttachments.send(prompt.trim(), (prepared) =>
              send(prompt, undefined, false, undefined, undefined, null, prepared, files),
            )
          }}
          onStop={stop}
          onPasteFiles={(files) => void onPasteFiles(files)}
          onPasteText={onPasteText}
          lang={lang}
          viewOnly={readOnly ? true : undefined}
          uniwork={{
            lang,
            note: composerNoteState,
            onSignIn: () => void readUniworkCloudStatus()?.signIn?.(),
            onAnnounce: setComposerAnnouncement,
            onSendBlockedChange: uniworkGate.onSendBlockedChange,
            registerBlockedHandler: uniworkGate.registerBlockedHandler,
            disclosure: notice.disclosure,
          }}
          plus={
            <>
              {skillAttachments.enabled ? (
                <SkillAttachmentMenu
                  state={skillAttachments}
                  lang={lang}
                  onAddFile={() => void pickAttachments()}
                />
              ) : (
                <button
                  type="button"
                  className="mind-icon-btn ai-attach-btn"
                  onClick={() => void pickAttachments()}
                  data-tip={t('aiAttachTitle')}
                  aria-label={t('aiAttachTitle')}
                >
                  <MindPlusGlyph />
                </button>
              )}
            </>
          }
          tools={<>{sessionUsage && <AiUsageChip usage={sessionUsage} session lang={lang} />}</>}
          picker={
            <>
              <AiModelPicker bridge={MODEL_BRIDGE} lang={lang} />
            </>
          }
        />
      </div>
    </aside>
  )
})

/** Tool activity group (docs parity): auto-opens while tools run, auto-collapses into
 *  "Worked · N steps" when they finish; a manual toggle always wins */
function ToolChipList({ tools }: { tools: ToolActivity[] }) {
  const { lang, t: tr } = useI18n()
  return (
    <AiWorkGroup
      tools={tools}
      label={(running, n) => (running ? tr('aiGroupWorking') : workedStepsLabel(tr, lang, n))}
    />
  )
}

function Svg({ children }: { children: ReactNode }): ReactElement {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      aria-hidden
    >
      {children}
    </svg>
  )
}

function IconNewChat(): ReactElement {
  return (
    <Svg>
      <path
        d="M13.5 7.2v-3A1.7 1.7 0 0 0 11.8 2.5H4.2a1.7 1.7 0 0 0-1.7 1.7v6.1a1.7 1.7 0 0 0 1.7 1.7h1.1v2l2.6-2h1.3"
        strokeLinejoin="round"
      />
      <path d="M12.2 9.4v4M10.2 11.4h4" />
    </Svg>
  )
}

function IconCollapse(): ReactElement {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      aria-hidden
    >
      <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
      <path d="M5.5 2.5v11" />
      <path d="M12.5 8H8.1M9.8 5.9 7.7 8l2.1 2.1" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  )
}

function IconClock(): ReactElement {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      aria-hidden
    >
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.8V8l2.2 1.6" />
    </svg>
  )
}
