import {
  AiWorkGroup,
  ClarifyCard,
  AiSkillChips,
  useSkillAttachments,
  SkillAttachmentDraft,
  SkillAttachmentMenu,
  type PreparedSkillMessage,
} from '@genoffice/ui'
import '@genoffice/ui/ai-uniwork-composer.css'
import {
  aiUniworkText,
  composerNoteFor,
  isUniworkRefusalErrorKey,
  aiPanelWidthAtPointer,
  AiPanelSideButton,
  AiSaveDraftCard,
  AiModelPicker,
  useCloudSignedIn,
  useAiModelNeedHint,
  type AiModelPickerBridge,
  UniAiMark,
  useOverlayDock,
} from '@genoffice/ui'
import {
  AI_PANEL_WIDTH_DEFAULT,
  clampAiPanelWidth,
  loadAiPanelWidth,
  saveAiPanelWidth,
} from '@genoffice/ui'
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactElement } from 'react'
import {
  AgentLoop,
  createImageUrlRegistry,
  droppedCallsOfNotes,
  endsQuietly,
  getEntryResultChipView,
  noticePatch,
  panelLiveAnnouncement as computePanelLiveAnnouncement,
  runHistoryEvents,
  singleShortcutHint,
  type PanelNote,
  type RunHistoryGroup,
} from '@genoffice/agent-core'
import { imageGenerationAvailable, type AiSettings } from '@genoffice/ai-provider/browser'
import type {
  UniworkCloudStatusBridge,
  UniworkCloudStatusSnapshot,
} from '@genoffice/electron-utils/uniwork-cloud-status'
import {
  AiComposer,
  AiErrorAction,
  AiQueueStrip,
  AI_QUEUE_LABELS,
  AiScopeQuote,
  AiTypingIndicator,
  AiUsageChip,
  addTokenUsage,
  uniworkErrorForEntry,
  useChatRunQueue,
  clearSentText,
  useSendLeftBehind,
  useUniworkNotice,
  type PendingSend,
  belowDraft,
  useHandedQuestion,
  type HandedQuestions,
  UniworkDisclosureShort,
  useUniworkSendGate,
  storedScopeQuote,
  type AiScopeQuoteData,
  type AiTokenUsageView,
} from '@genoffice/ui'
import { cap, platform } from '../capabilities'
import { aiLangDirective, t as tGlobal, useI18n } from '../i18n/locale'
import { Markdown } from '@genoffice/ui'
import { createPdfSkill } from './pdf-skill'
import { createElectronTransport } from './transport'
import { useClarify } from './use-clarify'
import { PDF_NAV_SCHEME, parsePdfNavHref } from './pdf-nav'
import type { FileOpConfirm, PdfAiDeps, PdfAppDeps } from './tools'
import { RunUndoAction } from './RunUndoAction'
import { workedStepsLabel } from './worked-steps-label'
import { pagesLabel, selectionKey, selectionPages } from './selection-scope'

function readUniworkCloudStatus(): UniworkCloudStatusBridge | undefined {
  return (window as Window & { uniworkCloudStatus?: UniworkCloudStatusBridge }).uniworkCloudStatus
}

// Word-parity count (same as docs/markdown): Asian chars one by one + non-Asian words
const ASIAN_RE =
  /[ᄀ-ᇿ⺀-⿟、-\u303f぀-ヿ㄀-ㄯ㄰-㆏㇀-ㇿ㐀-䶿一-鿿가-힯豈-﫿！-｠￠-￦]|[\uD840-\uD87F][\uDC00-\uDFFF]/g
const NON_ASIAN_WORD_RE = /[A-Za-z0-9À-ɏ]+(?:['-][A-Za-z0-9À-ɏ]+)*/g

/** the selection holds something to send: words, or a dragged region */
const holdsScope = (sel: ReturnType<PdfAppDeps['selection']>): boolean =>
  !!sel && (sel.text.trim().length > 0 || !!sel.region)

function countWords(text: string): number {
  return (text.match(ASIAN_RE) ?? []).length + (text.match(NON_ASIAN_WORD_RE) ?? []).length
}

const PANEL_WIDTH_KEY = 'pdf-ai-panel-width'

interface ToolActivity {
  name: string
  summary: string
  isError?: boolean
  output?: string
}

interface ChatEntry {
  skills?: string[]
  role: 'user' | 'assistant'
  text: string
  /** a user bubble whose words (`text`) differ from what was sent: the sent text, for Retry */
  instruction?: string
  streaming?: boolean
  isError?: boolean
  /** the S9 key the transport chose for this UniWork AI error; absent for any other failure */
  errorKey?: string
  /** the user stopped the turn before it finished */
  stopped?: boolean | undefined
  /** the turn streamed real text before it ended (a stop filler is not text) */
  streamedText?: boolean | undefined
  /** at least one tool mutated the document in this turn */
  mutated?: boolean | undefined
  /** the loop run that changed the document: the id its undo step is addressed by */
  runId?: string | undefined
  /** UniWork AI: the transport is waiting out a Retry-After; the run goes on, Stop is the only action */
  waitLine?: string | undefined
  /** UniWork AI: restarted conversation / provider boundary / dropped call, shown above the answer */
  notes?: PanelNote[] | undefined
  /** the run failed and this user message was rolled back out of the model context */
  undelivered?: boolean
  tools?: ToolActivity[]
  /** the passage this user message targeted, frozen at send */
  scope?: AiScopeQuoteData
  /** tokens the provider billed for this reply, summed across its turns (absent when unreported) */
  usage?: AiTokenUsageView
}

/** longest selection excerpt echoed on a user bubble */
const SCOPE_TEXT_MAX = 200

type Phase = 'thinking' | 'replying' | 'working'

interface PendingConfirm {
  req: FileOpConfirm
  settle: (ok: boolean) => void
}

/** the model chip's "Details" (one function: the picker keys an effect on its identity) */
const openDesktopModelSettings = () =>
  (window.pdfApi?.openAiModelSettings?.() ?? Promise.resolve()).catch(() => {})

const MODEL_BRIDGE: AiModelPickerBridge = {
  getSettings: () => window.pdfApi?.getAiSettings?.() ?? Promise.resolve({} as AiSettings),
  onSettingsChanged: (handler) => window.pdfApi?.onAiSettingsChanged?.(handler) ?? (() => {}),
  // the chip's "Details" opens the desktop account settings; a web frame has none to open
  get openModelSettings() {
    return platform() === 'web' ? undefined : openDesktopModelSettings
  },
}

export function AiPanel({
  api,
  filePath,
  onCollapse,
  preset,
  handed,
  onRunDone,
  onSaveOffer,
  onClearSelection,
  open = true,
  onExpand,
  readOnly = false,
  restoreHistory = true,
}: {
  /** false after an account change: the saved transcript of the file is the first account's */
  restoreHistory?: boolean
  api: PdfAppDeps
  /** Absolute path of the open PDF (chat history is keyed to it) */
  filePath?: string
  onCollapse: () => void
  /**
   * Ribbon AI buttons and the web host's job push a one-shot prompt; a new nonce triggers an
   * auto-run (unless autoRun is false). displayText is the bubble when it differs from the sent text
   */
  preset?: {
    text: string
    nonce: number
    autoRun?: boolean
    displayText?: string
    /** a web host's job: it runs only while the panel is on UniWork AI (read when it would run) */
    uniworkOnly?: boolean
  } | null
  /** App's line of handed-over questions; this panel only says when each is run */
  handed?: {
    current: HandedQuestions<{
      text: string
      nonce: number
      autoRun?: boolean
      displayText?: string
      uniworkOnly?: boolean
    }>
  }
  /**
   * Fired when a run that mutated the document finishes. Resolves to the file name to offer saving
   * under when the document is a blank the user has not named (the panel then asks, nothing is
   * saved), or null when no offer applies.
   */
  onRunDone?: () => Promise<string | null> | string | null
  /** The user chose Save on the offer card: save the document (the shell then names the blank) */
  onSaveOffer?: (name: string) => void
  /** The × on the scope chip: drop the cached selection so runs target the whole document */
  onClearSelection?: () => void
  /** false keeps the instance mounted (chat state) but skips panel render work */
  open?: boolean
  /** expand the dock: a send refused while collapsed opens it so the reason can be shown */
  onExpand?: () => void
  /** a view-only document: the assistant reads and answers, it never edits */
  readOnly?: boolean
}): ReactElement | null {
  const { lang, t } = useI18n()
  // a picked UniWork AI that is not offered (or any provider still missing a model) keeps every
  // send entry closed - presets, retry, continue and queue runs included - the hint says why
  const needModelHint = useAiModelNeedHint()
  // the UniWork disclosure gate of every send entry: the composer feeds it, the queue pump asks it
  // silently, and presets, retry and continue refuse through the send entry (announce + focus)
  const uniworkGate = useUniworkSendGate()
  const [chat, setChat] = useState<ChatEntry[]>([])
  const [prompt, setPrompt] = useState('')
  /** the question of the running turn: a restarted conversation puts it back in the composer */
  const runQuestionRef = useRef('')
  const skillAttachments = useSkillAttachments({
    api: () => window.pdfApi,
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
  const msgQueue = useChatRunQueue<{ scope: AiScopeQuoteData | null }>({
    busy,
    gate: uniworkGate,
    submit: (text, meta) => {
      const loop = loopRef.current
      if (needModelHint !== null || !loop || loop.busy) return false
      // held until the user acknowledges the UniWork disclosure, as Send is
      if (uniworkGate.isBlocked()) return false
      if (scopeLost(meta.scope)) {
        // held, not retried: the next text selected for another reason is not what it was about
        msgQueue.hold()
        showScopeGone()
        return false
      }
      return send(text, meta.scope)
    },
  })
  const [phase, setPhase] = useState<Phase>('thinking')
  /** the scope chip's expandable preview of the selected text */
  const [scopePreviewOpen, setScopePreviewOpen] = useState(false)
  const chatRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const stickToBottomRef = useRef(true)

  // ── Chat-history persistence (r142): same shared store Docs/Sheets use ──
  const chatIdsRef = useRef<{ projectId: string; chatId: string } | null>(null)
  /** current turn's streamed text; completed turns collect into runTextsRef */
  const segTextRef = useRef('')
  /** whole-run accumulation: one stored assistant message per run (consecutive
      assistant rows would break restore() on strict-alternation providers) */
  const runTextsRef = useRef<string[]>([])
  const runToolsRef = useRef<ToolActivity[]>([])
  /** tokens billed so far in the in-flight run (summed across turns) */
  const runUsageRef = useRef<AiTokenUsageView | undefined>(undefined)
  /** tokens billed across the panel's session (the composer chip) */
  const [sessionUsage, setSessionUsage] = useState<AiTokenUsageView | undefined>(undefined)
  const chatStore = () =>
    (
      window as Window & {
        projectApi?: {
          resolveChat(args: {
            filePath: string | null
            tempChatId?: string
          }): Promise<{ projectId: string; chatId: string }>
          appendChat(args: {
            projectId: string
            chatId: string
            role: 'user' | 'assistant'
            text: string
            tools?: Array<{ name: string; summary: string; isError?: boolean; output?: string }>
            scope?: AiScopeQuoteData
            askedFor?: { account: string; org: string }
          }): Promise<void>
          loadChat(args: { projectId: string; chatId: string; limit?: number }): Promise<
            Array<{
              role: 'user' | 'assistant'
              text: string
              tools?: Array<{ name: string; summary: string; isError?: boolean; output?: string }>
              scope?: AiScopeQuoteData
              askedFor?: { account: string; org: string }
            }>
          >
          rebindChat(args: {
            projectId: string
            tempChatId: string
            newFilePath: string
          }): Promise<{ projectId: string; chatId: string } | null>
        }
      }
    ).projectApi
  const persistMessage = (
    role: 'user' | 'assistant',
    text: string,
    tools?: ToolActivity[],
    scope?: AiScopeQuoteData,
  ): void => {
    const ids = chatIdsRef.current
    const store = chatStore()
    if (!ids || !store || (!text && !tools?.length)) return
    void store
      .appendChat({
        projectId: ids.projectId,
        chatId: ids.chatId,
        role,
        text,
        ...(tools && tools.length > 0
          ? {
              tools: tools.map((tool) => ({
                name: tool.name,
                summary: tool.summary,
                isError: tool.isError,
                output: tool.output,
              })),
            }
          : {}),
        ...(scope ? { scope: storedScopeQuote(scope) } : {}),
        ...uniworkGate.conversation.sign(role),
      })
      .catch(() => {
        /* silent */
      })
  }
  /** persist the whole run as ONE assistant message (docs parity: restore()
      feeds these back verbatim, and providers require user/assistant
      alternation; cancelled runs persist nothing — the unanswered user
      message is filtered out by restore()) */
  const persistRun = (): void => {
    const texts = [...runTextsRef.current, segTextRef.current].filter(Boolean)
    const tools = runToolsRef.current
    segTextRef.current = ''
    runTextsRef.current = []
    runToolsRef.current = []
    if (texts.length > 0 || tools.length > 0) {
      persistMessage('assistant', texts.join('\n\n'), tools)
    }
  }
  useEffect(() => {
    const store = chatStore()
    if (!store) return
    const tempChatId = `unsaved-${Date.now()}`
    void store
      .resolveChat({ filePath: filePath || null, tempChatId })
      .then((ids) => {
        chatIdsRef.current = ids
        return restoreHistory
          ? store.loadChat({ projectId: ids.projectId, chatId: ids.chatId, limit: 200 })
          : []
      })
      .then((msgs) => {
        if (msgs.length === 0) return
        // restored messages go in front, so receipts keyed by chat index would re-attach to them
        clarify.clearReceipts()
        setChat((prev) => [
          ...msgs.map((m) => ({
            role: m.role,
            text: m.text,
            tools: m.tools?.map((tool) => ({
              name: tool.name,
              summary: tool.summary,
              isError: tool.isError,
              output: tool.output,
            })),
            ...(m.scope ? { scope: m.scope } : {}),
          })),
          ...prev,
        ])
        // follow-ups after reopening continue the previous conversation
        loopRef.current?.restore(
          uniworkGate.conversation.restored(msgs).map((m) => ({ role: m.role, text: m.text })),
        )
      })
      .catch(() => {
        /* history load failures are silent */
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only, like Docs
  }, [])
  /** blank/generated PDFs get a path on first save: bind the unsaved-* history to it */
  useEffect(() => {
    const ids = chatIdsRef.current
    const store = chatStore()
    if (!store || !ids || !filePath || !ids.chatId.startsWith('unsaved-')) return
    void store
      .rebindChat({ projectId: ids.projectId, tempChatId: ids.chatId, newFilePath: filePath })
      .then((rebound) => {
        if (rebound?.chatId) chatIdsRef.current = rebound
      })
      .catch(() => {
        /* silent */
      })
  }, [filePath])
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
    open,
    onClose: onCollapse,
    label: 'Mind',
  })

  // The .ai-dock wrapper owns the animated width (docs-style 180ms slide);
  // it tracks the resizable panel width through this variable, set one level up (.app-main) so the
  // toasts, which sit beside the dock, can centre on the document area instead of the window
  useEffect(() => {
    const main = asideRef.current?.closest('.app-main') as HTMLElement | null
    main?.style.setProperty('--ai-panel-width', `${panelWidth}px`)
  }, [panelWidth])
  const settingsRef = useRef<AiSettings | null>(null)

  /** UniWork cloud sign-in state (signed in + entitled, from the shell main status) for the media tool gates */
  const { loggedInRef: gskLoggedInRef } = useCloudSignedIn(() => window.pdfApi?.gskStatus(), open)
  const langRef = useRef(lang)
  langRef.current = lang
  const apiRef = useRef(api)
  /** "Selection only" (#3161): off by default; a send with a selection then carries only that selection */
  const [selectionOnly, setSelectionOnly] = useState(false)
  const selectionOnlyRef = useRef(selectionOnly)
  selectionOnlyRef.current = selectionOnly
  /** the run about to start is limited to the selection; read by the skill as its context is built */
  const scopedRunRef = useRef(false)
  /** a "Selection only" message was not sent: its selection is gone */
  const [scopeGone, setScopeGone] = useState(false)
  /** the run about to start carries the region's picture */
  const pictureSentRef = useRef(false)
  apiRef.current = api
  const onRunDoneRef = useRef(onRunDone)
  onRunDoneRef.current = onRunDone
  const onSaveOfferRef = useRef(onSaveOffer)
  onSaveOfferRef.current = onSaveOffer
  /** the ask-before-saving card of the last run; at most one, gone on the next send / New chat */
  const [saveOffer, setSaveOffer] = useState<{ name: string } | null>(null)
  /** bumped by every send and every run end: a late answer for an older run is dropped */
  const offerEpochRef = useRef(0)
  /** Any tool in the current run reported mutated: true */
  const runMutatedRef = useRef(false)
  /** id of the run in flight (or the last one): the answer that changed the document keeps it */
  const runIdRef = useRef<string | null>(null)

  /** Confirmation card for irreversible file operations; one at a time, a second request is refused */
  const [fileOpConfirm, setFileOpConfirm] = useState<FileOpConfirm | null>(null)
  const confirmRef = useRef<PendingConfirm | null>(null)
  const requestFileOpConfirm = (req: FileOpConfirm, signal?: AbortSignal): Promise<boolean> =>
    new Promise((resolve) => {
      if (confirmRef.current || signal?.aborted) {
        resolve(false)
        return
      }
      const pending: PendingConfirm = {
        req,
        settle: (ok) => {
          if (confirmRef.current !== pending) return
          confirmRef.current = null
          setFileOpConfirm(null)
          resolve(ok)
        },
      }
      confirmRef.current = pending
      setFileOpConfirm(req)
      signal?.addEventListener('abort', () => pending.settle(false), { once: true })
    })
  /** ask_clarification card: the run waits on it; answered receipts stay under their user message */
  const clarify = useClarify()
  const { dismiss } = clarify
  // another document or the panel going away answers a pending card with "no"
  useEffect(
    () => () => {
      confirmRef.current?.settle(false)
      dismiss()
    },
    [filePath, dismiss],
  )
  // answered receipts belong to the document they were given for: drop them when another
  // one opens (an untitled document getting its first path is the same document)
  const receiptPathRef = useRef(filePath)
  const { clearReceipts } = clarify
  useEffect(() => {
    const previous = receiptPathRef.current
    receiptPathRef.current = filePath
    if (previous && previous !== filePath) clearReceipts()
  }, [filePath, clearReceipts])

  const patchLast = (patch: Partial<ChatEntry> | ((last: ChatEntry) => Partial<ChatEntry>)) => {
    setChat((prev) => {
      const next = [...prev]
      const last = next[next.length - 1]
      if (!last || last.role !== 'assistant') return prev
      next[next.length - 1] = { ...last, ...(typeof patch === 'function' ? patch(last) : patch) }
      return next
    })
  }

  // The loop is built once; every mutable value goes through a ref getter
  const loopRef = useRef<AgentLoop | null>(null)
  if (!loopRef.current) {
    const deps: PdfAiDeps = {
      doc: () => apiRef.current.doc(),
      fileName: () => apiRef.current.fileName(),
      pageCount: () => apiRef.current.pageCount(),
      currentPage: () => apiRef.current.currentPage(),
      readOnly: () => apiRef.current.readOnly(),
      // G8-15: a bound document keeps its comments on the server; the AI only drafts (invariant 7)
      serverComments: () => apiRef.current.serverComments?.() ?? false,
      draftServerComment: (idx, at, text) =>
        apiRef.current.draftServerComment?.(idx, at, text) ?? false,
      uniworkBound: () => apiRef.current.uniworkBound?.() ?? false,
      // every turn runs on UniWork AI
      uniworkAi: () => true,
      // an image URL the AI inserts must come from this run's image_search / generate_image
      imageUrls: createImageUrlRegistry({ enforce: () => true }),
      capability: (key) => cap(key),
      ocrText: (idx) => apiRef.current.ocrText(idx),
      selection: () => apiRef.current.selection(),
      selectionOnly: () => scopedRunRef.current,
      regionPictureSent: () => pictureSentRef.current,
      regionImage: () => apiRef.current.regionImage?.() ?? null,
      pendingSummary: () => apiRef.current.pendingSummary(),
      outline: () => apiRef.current.outline(),
      searchIndex: () => apiRef.current.searchIndex(),
      redactionCount: () => apiRef.current.redactionCount(),
      addRedactions: (marks) => apiRef.current.addRedactions(marks),
      isDeleted: (i) => apiRef.current.isDeleted(i),
      gotoPage: (p) => apiRef.current.gotoPage(p),
      addMarkup: (type, idx, rects, color) => apiRef.current.addMarkup(type, idx, rects, color),
      annotationSummary: () => apiRef.current.annotationSummary(),
      createDocument: (request) => apiRef.current.createDocument(request),
      confirmFileOp: requestFileOpConfirm,
      askClarification: (questions, signal) => clarify.ask(questions, signal),
      insertBlankPage: (afterVis) => apiRef.current.insertBlankPage(afterVis),
      setPageSize: (w, h) => apiRef.current.setPageSize(w, h),
      cropPages: (vis, rect) => apiRef.current.cropPages(vis, rect),
      replacePages: (vis) => apiRef.current.replacePages(vis),
      extractPages: (vis) => apiRef.current.extractPages(vis),
      splitPdf: (n) => apiRef.current.splitPdf(n),
      splitPages: (n) => apiRef.current.splitPages(n),
      mergePages: (n, direction, separator) => apiRef.current.mergePages(n, direction, separator),
      stamps: () => apiRef.current.stamps(),
      setStamps: (cfg) => apiRef.current.setStamps(cfg),
      annotationsOn: (idx) => apiRef.current.annotationsOn(idx),
      addNote: (idx, at, contents, color) => apiRef.current.addNote(idx, at, contents, color),
      findNoteRoot: (idx, key) => apiRef.current.findNoteRoot(idx, key),
      replyToThread: (idx, root, contents) => apiRef.current.replyToThread(idx, root, contents),
      editNote: (idx, item, contents) => apiRef.current.editNote(idx, item, contents),
      deleteMarkups: (idx, keys) => apiRef.current.deleteMarkups(idx, keys),
      deleteNoteThread: (idx, root) => apiRef.current.deleteNoteThread(idx, root),
      editText: (input) => apiRef.current.editText(input),
      moveTextBlock: (idx, block, d) => apiRef.current.moveTextBlock(idx, block, d),
      insertText: (input) => apiRef.current.insertText(input),
      addFormMark: (idx, kind, rect) => apiRef.current.addFormMark(idx, kind, rect),
      formWidgets: (idx) => apiRef.current.formWidgets(idx),
      pageBoxes: (idx) => apiRef.current.pageBoxes(idx),
      textInserts: () => apiRef.current.textInserts(),
      updateTextInsert: (id, edit) => apiRef.current.updateTextInsert(id, edit),
      moveTextInsert: (id, origin) => apiRef.current.moveTextInsert(id, origin),
      deleteTextInsert: (id) => apiRef.current.deleteTextInsert(id),
      editFonts: () => apiRef.current.editFonts(),
      formEdits: () => apiRef.current.formEdits(),
      applyOps: (ops, opts) => apiRef.current.applyOps(ops, opts),
      metadata: () => apiRef.current.metadata(),
      pageOrder: () => apiRef.current.pageOrder(),
      pageGeom: (idx) => apiRef.current.pageGeom(idx),
      listImages: () => apiRef.current.listImages(),
      isImageClaimed: (ref) => apiRef.current.isImageClaimed(ref),
      insertImage: (idx, png, rect, layer) => apiRef.current.insertImage(idx, png, rect, layer),
      transformImage: (ref, rect, layer, quarterTurns) =>
        apiRef.current.transformImage(ref, rect, layer, quarterTurns),
      replaceImage: (ref, png) => apiRef.current.replaceImage(ref, png),
      bakeImage: (ref, op, signal) => apiRef.current.bakeImage(ref, op, signal),
      deleteImage: (ref) => apiRef.current.deleteImage(ref),
      searchImages: (query, max) => apiRef.current.searchImages(query, max),
      generateImage: (op) => apiRef.current.generateImage(op),
      imageGenAvailable: () =>
        cap('imageGeneration') &&
        imageGenerationAvailable(settingsRef.current, gskLoggedInRef.current),
      fetchImage: (url) => apiRef.current.fetchImage(url),
    }
    loopRef.current = new AgentLoop({
      transport: createElectronTransport(() => settingsRef.current!),
      skill: createPdfSkill(deps),
      systemSuffix: () => aiLangDirective(langRef.current),
      events: {
        // every change of a run is ONE undo step of the document (the app closes the group at run end)
        ...runHistoryEvents({
          get activeRunId() {
            return apiRef.current.runHistory?.activeRunId ?? null
          },
          begin: (runId) => {
            runIdRef.current = runId
            apiRef.current.runHistory?.begin(runId)
          },
          end: (runId, mutated) => apiRef.current.runHistory?.end(runId, mutated),
        } satisfies RunHistoryGroup),
        onText: (text) => {
          setPhase('replying')
          segTextRef.current = text
          patchLast({ text, waitLine: undefined })
        },
        // transport notices (UniWork AI); langRef: the loop is created once, `lang` would go stale
        onNotice: (notice) => {
          // the question was not sent: it goes back into the composer for the user to send again
          if (notice.kind === 'conversation-restarted') {
            runSkillsRef.current?.restore()
            setPrompt((current) => current || runQuestionRef.current)
          }
          patchLast(
            (last) =>
              noticePatch(
                last,
                notice,
                (key, params) => aiUniworkText(langRef.current, key, params),
                'PDF',
              ) ?? {},
          )
        },
        onToolExecuted: ({ call, execution }) => {
          setPhase('working')
          if (execution.mutated) runMutatedRef.current = true
          runToolsRef.current.push({
            name: call.name,
            summary: execution.summary,
            isError: execution.isError,
            output: execution.output?.slice(0, 2000),
          })
          patchLast((last) => ({
            tools: [
              ...(last.tools ?? []),
              {
                name: call.name,
                summary: execution.summary,
                isError: execution.isError,
                output: execution.output?.slice(0, 2000),
              },
            ],
          }))
        },
        onTurnEnd: () => {
          setPhase('thinking')
          runTextsRef.current.push(segTextRef.current)
          segTextRef.current = ''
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
          // finish_reason=length with no prose (a reasoning model that spent the whole
          // output budget thinking) must say so instead of showing the bare "(no reply)",
          // which reads like the assistant ignored the user — same handling as docs
          const final = truncated
            ? [base, tGlobal('aiTruncatedNote')].filter(Boolean).join('\n\n')
            : base
          if (cancelled) {
            segTextRef.current = ''
            runTextsRef.current = []
            runToolsRef.current = []
          } else {
            segTextRef.current = final || segTextRef.current
            persistRun()
          }
          const mutatedThisRun = runMutatedRef.current
          patchLast((last) => ({
            streaming: false,
            stopped: cancelled,
            streamedText: Boolean(text?.trim()),
            mutated: mutatedThisRun,
            ...(mutatedThisRun && runIdRef.current ? { runId: runIdRef.current } : {}),
            waitLine: undefined,
            // a restarted conversation or UniWork AI being off ends the turn on purpose: the note is the whole reply
            text:
              final ||
              (last.tools?.length || endsQuietly(last.notes) ? last.text : tGlobal('aiNoReply')),
          }))
          setBusy(false)
          if (runMutatedRef.current) {
            runMutatedRef.current = false
            const epoch = ++offerEpochRef.current
            void Promise.resolve(onRunDoneRef.current?.())
              .then((offer) => {
                if (epoch === offerEpochRef.current)
                  setSaveOffer(typeof offer === 'string' ? { name: offer } : null)
              })
              .catch(() => {})
          }
        },
        onError: (error, errorKey) => {
          // a refused question (too long, rejected) is no send failure to retry as is: it goes back
          // into the composer to be shortened or fixed, as the message says
          const refused = isUniworkRefusalErrorKey(errorKey)
          if (refused) {
            runSkillsRef.current?.restore()
            setPrompt((current) => current || runQuestionRef.current)
          }
          setChat((prev) => {
            const next = [...prev]
            // the loop rolled this run's user message out of the model context — surface that
            for (let i = next.length - 1; i >= 0; i--) {
              const entry = next[i]!
              if (entry.role === 'user') {
                // a refused question is not a send failure: no "not sent" pill
                next[i] = refused ? entry : { ...entry, undelivered: true }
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
              }
            }
            return next
          })
          setBusy(false)
        },
      },
    })
  }

  useEffect(() => {
    if (stickToBottomRef.current) {
      chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight })
    }
  }, [chat, busy, fileOpConfirm, clarify.active])

  const onChatScroll = (): void => {
    const el = chatRef.current
    if (!el) return
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }

  /** "Selection only" was on, and what is selected now is not what the message was about */
  const scopeLost = (scope: AiScopeQuoteData | null | undefined): boolean => {
    if (!scope?.only) return false
    const sel = apiRef.current.selection()
    return !sel || !holdsScope(sel) || selectionKey(sel) !== scope.keep
  }
  const showScopeGone = (): void => {
    setScopeGone(true)
    window.setTimeout(() => setScopeGone(false), 5000)
  }

  /** the send being prepared: no other one starts until it starts or ends without a run */
  const sendRef = useRef<PendingSend | null>(null)

  /** what goes with a conversation; the last `keep` entries stay */
  const leaveConversation = (keep: number): void => {
    loopRef.current?.reset()
    clarify.clearReceipts()
    setChat((prev) => prev.slice(prev.length - keep))
  }
  /** a question stays on screen with its reply; the first one for another organization does so alone */
  const beginConversation = (): void =>
    uniworkGate.conversation.begin(() => {
      dropHandedQuestions(true)
      leaveConversation(2)
    })
  /** a question of the conversation on screen from here on, and saved as one */
  const joinConversation = (instruction: string, scope: AiScopeQuoteData | undefined): void => {
    beginConversation()
    persistMessage('user', instruction, undefined, scope)
  }
  /** A turn starts, here and nowhere else: right before loop.run, after the last comparison. */
  const startTurn = (instruction: string, scope: AiScopeQuoteData | undefined): void => {
    sendRef.current = null
    joinConversation(instruction, scope)
    runQuestionRef.current = instruction
  }

  /**
   * retryScope: null = a retry that had no scope; undefined = capture the live selection.
   * displayText: the bubble's words when they differ from the sent text
   */
  const send = (
    text: string,
    retryScope?: AiScopeQuoteData | null,
    displayText?: string,
    prepared?: PreparedSkillMessage,
    /** true only for a send from the box: nothing else may clear its text */
    fromBox = false,
  ): boolean => {
    if (skillAttachments.isPreparing()) return false
    const instruction = text.trim()
    const loop = loopRef.current
    if (needModelHint !== null || !instruction || !loop || loop.busy || sendRef.current)
      return false
    // presets, retry and continue refuse like Send until the UniWork disclosure is acknowledged
    if (uniworkGate.refuse()) return false
    const permit = prepared?.permit ?? uniworkGate.permit()
    const scope = retryScope !== undefined ? (retryScope ?? undefined) : selectionScopeQuote()
    // a retried "Selection only" message whose selection is gone must not go out with the whole
    // document instead
    if (scopeLost(scope)) {
      showScopeGone()
      return false
    }
    runSkillsRef.current = prepared ?? null
    stickToBottomRef.current = true
    offerEpochRef.current++
    setSaveOffer(null)
    segTextRef.current = ''
    runTextsRef.current = []
    runToolsRef.current = []
    runUsageRef.current = undefined
    const shown = displayText?.trim() || instruction
    setChat((prev) => [
      ...prev,
      {
        role: 'user',
        text: shown,
        ...(prepared ? { skills: prepared.names } : {}),
        ...(shown !== instruction ? { instruction } : {}),
        ...(scope ? { scope } : {}),
      },
      { role: 'assistant', text: '', streaming: true },
    ])
    if (fromBox) setPrompt(clearSentText(instruction))
    setBusy(true)
    setPhase('thinking')
    runMutatedRef.current = false
    /** every way it ends without a run, New chat and the panel's end apart: stopped, or `failure` */
    const end = (failure?: string): void => {
      sendRef.current = null
      setBusy(false)
      const given = permit()
      if (given !== 'same') {
        // for another organization or file than the conversation on screen: nothing of it stays
        setChat((prev) => prev.slice(0, -2))
        if (given === 'stranger') return
      } else {
        // the question stays on screen, with the reason it did not run
        joinConversation(instruction, scope)
        patchLast({
          streaming: false,
          ...(failure !== undefined ? { text: failure, isError: true } : {}),
        })
      }
      prepared?.restore()
      setPrompt((draft) => belowDraft(draft, instruction))
    }
    const sending: PendingSend = { end, permit, keep: () => joinConversation(instruction, scope) }
    sendRef.current = sending
    // stopped, a new chat, or the panel went (another account): asked after every await
    const gone = (): boolean => !mountedRef.current || sendRef.current !== sending
    void (async () => {
      try {
        // a region still being read: its words or its picture must be there before the run
        await apiRef.current.selectionReady?.()
        if (gone()) return
        const s = await window.pdfApi?.getAiSettings?.()
        if (s) settingsRef.current = s
        if (gone()) return
        // read in the same tick the skill builds its context, from the same selection
        const sel = apiRef.current.selection()
        if (scopeLost(scope)) {
          end(t('aiScopeOnlyGone'))
          return
        }
        // the organization or the file changed since Send: no run
        if (permit() !== 'same') {
          end()
          return
        }
        scopedRunRef.current = scope?.only === true
        // a region with no text goes as a picture
        const picture = sel?.region ? (apiRef.current.regionImage?.() ?? null) : null
        pictureSentRef.current = picture !== null
        startTurn(instruction, scope)
        await loop.run(
          prepared?.instruction ?? instruction,
          picture !== null ? [{ base64: picture, mime: 'image/png' }] : undefined,
          scope?.only ? { isolated: true } : undefined,
        )
      } catch (err) {
        if (!gone()) end(err instanceof Error ? err.message : String(err))
      }
    })()
    return true
  }

  const stop = (): void => {
    sendRef.current?.end()
    skillAttachments.cancel()
    if (!loopRef.current?.busy) setBusy(false)
    msgQueue.hold()
    loopRef.current?.cancel()
    inputRef.current?.focus()
  }

  /** Enter while a reply runs: the draft joins the queue above the composer */
  const enqueueDraft = () => {
    // the draft a send is still preparing is on its way already
    if (skillAttachments.isPreparing()) return
    const text = prompt.trim()
    if (!text) return
    // "Selection only" belongs to the message, whatever the pill says when its turn comes
    msgQueue.enqueue(text, { scope: selectionOnly ? (selectionScopeQuote() ?? null) : null })
    setPrompt('')
  }

  const notice = useUniworkNotice<UniworkCloudStatusSnapshot>(window.pdfApi, filePath, open)
  useSendLeftBehind(sendRef, uniworkGate, notice)
  const cloudSnapshot = notice.status

  // One-click AI actions from the ribbon / Ask popover; while a run is active the
  // preset lands in the composer instead of being dropped silently (markdown parity)
  const dropHandedQuestions = useHandedQuestion({
    question: preset,
    store: handed,
    notice,
    take: (preset, { held, mayRun }) => {
      // a preset that does not run waits in the composer, word for word (below a draft if it was
      // held), and takes focus there unless a refusal moved it to the UniWork AI disclosure
      // (acknowledge first)
      const toComposer = (refused: boolean) => {
        setPrompt((draft) => (held || refused ? belowDraft(draft, preset.text) : preset.text))
        if (!(refused && uniworkGate.isBlocked())) inputRef.current?.focus()
      }
      // the text goes out word for word (a host job is recognised by it, UNI-2264). One that cannot
      // run now (busy, no model yet, the UniWork AI disclosure not acknowledged) waits in the
      // composer; `busy` covers a run still reading before its loop starts
      if (preset.autoRun === false) toComposer(false)
      else if (!mayRun || (held && busy) || !send(preset.text, undefined, preset.displayText))
        toComposer(true)
    },
  })

  // Re-derive the display width on window resize (max is 60% of the window);
  // growing the window back restores the preferred width
  useEffect(() => {
    const onResize = (): void => setPanelWidth(clampAiPanelWidth(preferredWidthRef.current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const resizeCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => resizeCleanupRef.current?.(), [])

  useEffect(() => {
    let alive = true
    const sync = () => {
      void window.pdfApi
        ?.getAiSettings?.()
        ?.then((s) => {
          if (!alive) return
          settingsRef.current = s
        })
        .catch(() => {})
    }
    sync()
    const off = window.pdfApi?.onAiSettingsChanged?.(sync)
    window.addEventListener('focus', sync)
    return () => {
      alive = false
      off?.()
      window.removeEventListener('focus', sync)
    }
  }, [open])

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
                  clarifyAsked: clarify.receipts.length > 0,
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
    // lostpointercapture also fires if the resizer is unmounted mid-drag (panel collapse)
    resizer.addEventListener('lostpointercapture', cleanup)
    resizer.setPointerCapture(e.pointerId)
  }

  const typingLabel =
    phase === 'replying' ? t('aiReplying') : phase === 'working' ? t('aiWorking') : t('aiThinking')

  // scope chip data, read per render (App re-renders on every selection change)
  const scopeSel = open ? api.selection() : null
  const hasScopeSelection = holdsScope(scopeSel)

  /** the chip's words: a text selection's page and size, or the region's page */
  const scopeLabel = (sel: NonNullable<ReturnType<PdfAppDeps['selection']>>): string => {
    const page = pagesLabel(selectionPages(sel))
    if (sel.region)
      return t('aiRegionChip', { page }) + (sel.region.picture ? t('aiRegionPicture') : '')
    return t('aiScopeSelection', { page, words: countWords(sel.text) })
  }

  const selectionScopeQuote = (): AiScopeQuoteData | undefined => {
    const sel = api.selection()
    const text = sel?.text.replace(/\s+/g, ' ').trim() ?? ''
    if (!sel || (!text && !sel.region)) return undefined
    const only = selectionOnlyRef.current
    return {
      label:
        only && !sel.region ? t('aiScopeOnlyQuote', { words: countWords(text) }) : scopeLabel(sel),
      ...(only ? { only, keep: selectionKey(sel) } : {}),
      ...(text
        ? { text: text.length > SCOPE_TEXT_MAX ? `${text.slice(0, SCOPE_TEXT_MAX)}…` : text }
        : {}),
    }
  }

  // the selection can vanish without the × (click-away, another file): close the preview too
  useEffect(() => {
    if (!hasScopeSelection) setScopePreviewOpen(false)
  }, [hasScopeSelection])

  /** [p.N](pdfnav://page/N) links in replies scroll the reading view to that page */
  const pdfNav = {
    scheme: PDF_NAV_SCHEME,
    onNavigate: (href: string) => {
      const page = parsePdfNavHref(href)
      if (page !== null) apiRef.current.gotoPage(page)
    },
  }

  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clarify.dismiss()
      loopRef.current?.cancel()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount only
  }, [])

  const newChat = () => {
    dropHandedQuestions()
    sendRef.current = null
    stop()
    uniworkGate.conversation.forget()
    leaveConversation(0)
    clarify.dismiss()
    msgQueue.clear()
    setBusy(false)
    offerEpochRef.current++
    setSaveOffer(null)
    skillAttachments.clear()
  }

  // Collapsed: rail is owned by App; keep this instance mounted for chat state
  // but skip building the heavy panel tree on every App re-render.
  // a collapsed panel has no box in the page: it says that it holds something unsent (never what),
  // so the shell does not put the tab to sleep over it
  if (!open) {
    const held =
      prompt.trim() !== '' || msgQueue.queued.length > 0 || skillAttachments.selected.length > 0
    return held ? <span data-ai-held="" hidden /> : null
  }

  const liveText = panelLiveAnnouncement
  return (
    <aside
      ref={asideRef}
      className={`copilot${resizing ? ' ai-panel-resizing' : ''}`}
      style={{ width: '100%' }}
      dir={lang === 'ar' || lang === 'he' ? 'rtl' : undefined}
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
            onMove={(side) => window.pdfApi?.setAiPanelPrefs?.({ side })}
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
            <div className="ai-chat-empty-title">{t('aiEmptyTitle')}</div>
            <div className="ai-chat-empty-body">{t('aiEmptyBody')}</div>
            <div className="ai-quick-actions">
              <button
                className="ai-quick-btn"
                onClick={() =>
                  send(t(hasScopeSelection ? 'aiQuickSummarySelPrompt' : 'aiQuickSummaryPrompt'))
                }
              >
                {t('aiQuickSummary')}
              </button>
              <button
                className="ai-quick-btn"
                onClick={() =>
                  send(
                    t(hasScopeSelection ? 'aiQuickKeyPointsSelPrompt' : 'aiQuickKeyPointsPrompt'),
                  )
                }
              >
                {t('aiQuickKeyPoints')}
              </button>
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
            return (
              <div key={i} className="ai-msg ai-msg-user">
                <AiSkillChips lang={lang} names={entry.skills ?? []} />
                {entry.scope && <AiScopeQuote scope={entry.scope} />}
                <span dir="auto">{entry.text}</span>
                {clarify.receipts
                  .filter((r) => r.afterIdx === i)
                  .map((r, k) => (
                    <div key={`ca${k}`} className="ai-clarify-answered">
                      {r.qa.map((pair, m) => (
                        <div key={m} className="ai-clarify-answered-row">
                          <div className="ai-clarify-answered-q">{pair.q}</div>
                          <div className="ai-clarify-answered-a">{pair.a}</div>
                        </div>
                      ))}
                    </div>
                  ))}
                {entry.undelivered && (
                  <div className="ai-msg-undelivered">
                    {t('aiUndelivered')}
                    {canRetry && !uniworkErrorFollows && (
                      <button
                        className="ai-retry-btn"
                        onClick={() =>
                          send(entry.instruction ?? entry.text, entry.scope ?? null, entry.text)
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
          // a streaming bubble stays mounted while empty: its live region must exist before a
          // notice arrives, or a screen reader may not announce the note
          if (
            !entry.text &&
            !hasTools &&
            !entry.notes?.length &&
            !entry.waitLine &&
            !entry.streaming &&
            !entry.stopped &&
            !entry.mutated
          )
            return null
          const chipView = getEntryResultChipView(
            chat,
            i,
            busy,
            (key, vars) => aiUniworkText(lang, key, vars),
            {
              mutated: Boolean(entry.mutated),
              stopped: Boolean(entry.stopped),
              hasStreamedText: entry.streamedText ?? Boolean(entry.text?.trim()),
              clarifyAsked: clarify.receipts.length > 0,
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
          // Retry resends the question this reply answered, like the "not sent" retry above
          const asked = chat
            .slice(0, i)
            .reverse()
            .find((e) => e.role === 'user')
          const isLast = i === chat.length - 1
          return (
            <div
              key={i}
              className={`ai-msg ai-msg-assistant${entry.isError ? ' ai-msg-error' : ''}`}
            >
              <div className="ai-msg-live">
                {entry.notes?.map((note, k) => (
                  <div key={`un${k}`} className="ai-msg-notice">
                    {note.text}
                  </div>
                ))}
                {entry.waitLine && <div className="ai-msg-notice">{entry.waitLine}</div>}
              </div>
              {hasTools && <ToolChipList tools={entry.tools!} />}
              {entry.usage && (
                <div className="ai-message-usage">
                  <AiUsageChip usage={entry.usage} lang={lang} />
                </div>
              )}
              {(bodyText || chip) && (
                <div className="ai-msg-answer" dir="auto">
                  {(bodyText || chipLead) && (
                    <Markdown text={bodyText ?? ''} nav={pdfNav} lead={chipLead} />
                  )}
                  {chip?.chip === 'edited' && (
                    <div className="ai-result-actions">
                      <button
                        type="button"
                        className="ai-result-view-changes"
                        onClick={() => apiRef.current.gotoPage(apiRef.current.currentPage())}
                      >
                        {aiUniworkText(lang, 'aiResultViewChanges')}
                      </button>
                      <span className="ai-result-edited-hint">
                        {singleShortcutHint(aiUniworkText(lang, 'aiResultEditedHint'))}
                      </span>
                    </div>
                  )}
                </div>
              )}
              {entry.runId && !entry.isError && (
                <RunUndoAction
                  runId={entry.runId}
                  state={apiRef.current.runUndoState?.(entry.runId) ?? 'none'}
                  busy={busy}
                  onUndo={() => apiRef.current.undoRun?.(entry.runId!)}
                />
              )}
              <AiErrorAction
                chip={chip}
                lang={lang}
                waiting={Boolean(entry.waitLine)}
                onRetry={
                  isLast && canRetry && asked
                    ? () => send(asked.instruction ?? asked.text, asked.scope ?? null, asked.text)
                    : undefined
                }
                onSignIn={() => void readUniworkCloudStatus()?.signIn?.()}
                onAskAgain={isLast && !busy ? () => inputRef.current?.focus() : undefined}
              />
              {stoppedText && (
                <div className="ai-run-stopped" dir="auto">
                  {stoppedText}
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
              onSaveOfferRef.current?.(name)
            }}
            onLater={() => setSaveOffer(null)}
          />
        )}
        {fileOpConfirm && (
          <div className="ai-confirm-card" role="group" aria-label={t('aiFileOpConfirmTitle')}>
            <div className="ai-confirm-title">{t('aiFileOpConfirmTitle')}</div>
            <div className="ai-confirm-summary">{fileOpConfirm.summary}</div>
            {fileOpConfirm.detail && (
              <div className="ai-confirm-detail">{fileOpConfirm.detail}</div>
            )}
            <div className="ai-confirm-warning">{t('aiFileOpConfirmWarning')}</div>
            <div className="ai-confirm-actions">
              <button
                type="button"
                className="pdf-modal-btn"
                onClick={() => confirmRef.current?.settle(false)}
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                className="pdf-modal-btn primary"
                onClick={() => confirmRef.current?.settle(true)}
              >
                {t('aiFileOpConfirm')}
              </button>
            </div>
          </div>
        )}
        {/* In-progress state: a standalone three-dot row at the end of the stream, kept until done */}
        {busy && <AiTypingIndicator label={typingLabel} />}
      </div>

      {clarify.active && (
        <div className="ai-composer">
          <ClarifyCard
            t={t}
            questions={clarify.active}
            onSubmit={(answers, qa) =>
              clarify.submit(answers, qa, chat.map((c) => c.role).lastIndexOf('user'))
            }
            onSkip={clarify.skip}
          />
          <UniworkDisclosureShort {...notice.disclosure} lang={lang} />
        </div>
      )}
      <div className="ai-composer" style={clarify.active ? { display: 'none' } : undefined}>
        <SkillAttachmentDraft state={skillAttachments} lang={lang} />
        <AiComposer
          textareaRef={inputRef}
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
          header={
            <>
              {scopeGone && (
                <div className="ai-attach-notice" role="status">
                  {t('aiScopeOnlyGone')}
                </div>
              )}
              {hasScopeSelection && (
                <div className="ai-scope-row">
                  <span className="ai-scope-hint">
                    <button
                      className="ai-scope-label"
                      onClick={() => setScopePreviewOpen((v) => !v)}
                      aria-expanded={scopePreviewOpen}
                      data-tip={t('aiScopeSelectionTip')}
                    >
                      {scopeLabel(scopeSel!)}
                    </button>
                    <button
                      className="ai-scope-clear"
                      onClick={() => {
                        setScopePreviewOpen(false)
                        onClearSelection?.()
                      }}
                      data-tip={t('aiScopeClearTitle')}
                      aria-label={t('aiScopeClearTitle')}
                    >
                      <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden>
                        <path
                          d="M4 4l8 8M12 4l-8 8"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                        />
                      </svg>
                    </button>
                  </span>
                  <button
                    type="button"
                    className={`ai-scope-only-btn${selectionOnly ? ' on' : ''}`}
                    onClick={() => setSelectionOnly((v) => !v)}
                    aria-pressed={selectionOnly}
                    data-tip={`${t(selectionOnly ? 'aiScopeOnlyOnTitle' : 'aiScopeOnlyOffTitle')} · ${t('aiScopeOnlyLimit')}`}
                  >
                    <span className="ai-scope-only-dot" aria-hidden />
                    <span>{t('aiScopeOnly')}</span>
                  </button>
                  {scopePreviewOpen && scopeSel!.text.trim() && (
                    <div className="ai-scope-preview">
                      {scopeSel!.text.length > 400
                        ? `${scopeSel!.text.slice(0, 400)}…`
                        : scopeSel!.text}
                    </div>
                  )}
                </div>
              )}
            </>
          }
          placeholder={t('aiComposerPlaceholder')}
          hintIdle={t('aiHintIdle')}
          hintBusy={t('aiHintBusy')}
          sendLabel={t('aiSend')}
          stopLabel={t('aiStop')}
          iconOnly
          plus={
            <>
              <SkillAttachmentMenu state={skillAttachments} lang={lang} />
            </>
          }
          tools={<>{sessionUsage && <AiUsageChip usage={sessionUsage} session lang={lang} />}</>}
          picker={
            <>
              <AiModelPicker bridge={MODEL_BRIDGE} lang={lang} />
            </>
          }
          onChange={setPrompt}
          onSend={() =>
            skillAttachments.send(prompt.trim(), (prepared) =>
              send(prompt, undefined, undefined, prepared, true),
            )
          }
          onStop={stop}
        />
      </div>
    </aside>
  )
}

/** Tool activity group: a single quiet summary row
 *  that auto-opens while tools run, auto-collapses into "Worked · N steps" when they finish,
 *  and a manual toggle that always wins. Rows inside are step rows with 1px connectors. */
function ToolChipList({ tools }: { tools: ToolActivity[] }) {
  const { t: tr } = useI18n()
  return <AiWorkGroup tools={tools} label={(_running, n) => workedStepsLabel(tr, n)} />
}

function Svg({ children }: { children: React.ReactNode }): ReactElement {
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

/* Same glyph as the sheets IconCollapse (16×16 viewBox, 1.2/1.3 stroke), rendered at 15px */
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
      {/* Mirrored: the AI panel docks on the LEFT, so the divider and arrow point left */}
      <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
      <path d="M5.5 2.5v11" />
      <path d="M12.5 8H8.1M9.8 5.9 7.7 8l2.1 2.1" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  )
}
