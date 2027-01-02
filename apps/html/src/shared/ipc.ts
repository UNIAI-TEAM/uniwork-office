import type { NativeSaveRequest } from '@genoffice/electron-utils/text-save-requests'
import type { AiPanelPrefs } from '@genoffice/ui'
import type { HeadlessExportTarget } from '@genoffice/electron-utils/headless-export'
import type { Lang } from '@genoffice/i18n'
import type { PreviewGuard } from './web-block'
import type {
  AiSettings,
  AiStreamChunk,
  AiStreamRequest,
  GenSparkAccountStatus,
} from '@genoffice/ai-provider'

export const HTML_CHANNELS = {
  consumePending: 'html:consume-pending',
  previewUpdate: 'html:preview-update',
  previewInfo: 'html:preview-info',
  presentFullScreen: 'html:present-fullscreen',
  presentNewTab: 'html:present-new-tab',
  readFile: 'html:read-file',
  save: 'html:save',
  uniworkState: 'html:uniwork-state',
  uniworkReadOnlySave: 'html:uniwork-read-only-save',
  saveRequest: 'html:save-request',
  saveRequestAck: 'html:save-request-ack',
  readTextRequest: 'html:read-text-request',
  readTextResult: 'html:read-text-result',
  dirtyChanged: 'html:dirty-changed',
  closeSaveRequest: 'html:close-save-request',
  closeSaveResult: 'html:close-save-result',
  fileRenamed: 'html:file-renamed',
  fileChangedOnDisk: 'html:file-changed-on-disk',
  ackFileChangedOnDisk: 'html:ack-file-changed-on-disk',
  provisionalTitle: 'html:provisional-title',
  pickImage: 'html:pick-image',
  saveImage: 'html:save-image',
  readImage: 'html:read-image',
  fetchImage: 'html:fetch-image',
  exportRequest: 'html:export-request',
  exportDocx: 'html:export-docx',
  exportPdf: 'html:export-pdf',
  exportHtml: 'html:export-html',
  consumeHeadlessExport: 'html:consume-headless-export',
  headlessExportDone: 'html:headless-export-done',
  printRequest: 'html:print-request',
  printHtml: 'html:print-html',
  aiGenerateImage: 'html:ai-generate-image',
  filesPick: 'html:files-pick',
  filesAdd: 'html:files-add',
  filesAddPastedImage: 'html:files-add-pasted-image',
  filesRead: 'html:files-read',
  filesReadImage: 'html:files-read-image',
  getLanguage: 'app:get-language',
  languageChanged: 'app:language-changed',
  getTheme: 'app:get-theme',
  themeChanged: 'app:theme-changed',
  getAutoSaveDefault: 'app:get-auto-save-default',
  autoSaveDefaultChanged: 'app:auto-save-default-changed',
  getAiPanelPrefs: 'app:get-ai-panel-prefs',
  aiPanelPrefsChanged: 'app:ai-panel-prefs-changed',
} as const

export type UiTheme = 'light' | 'dark' | 'system'

/** shell-wide AutoSave default; updatedAt is 0 until the user has ever set it */
export interface AutoSaveDefault {
  on: boolean
  updatedAt: number
}

// ---- chat attachments (local files fed to the agent via tools) ----

/** image attachments skip text extraction: read as base64 on send and passed to the model with the user message */
export const ATTACHMENT_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp'])

export interface AttachmentMeta {
  path: string
  name: string
  ext: string
  sizeBytes: number
}

export interface AttachmentAddResult {
  accepted: AttachmentMeta[]
  /** per-file reasons, already localized */
  rejected: string[]
}

export interface AttachmentReadResult {
  ok: boolean
  name?: string
  totalChars?: number
  offset?: number
  text?: string
  error?: string
}

export interface AttachmentImageResult {
  ok: boolean
  base64?: string
  mime?: string
  error?: string
}

export type SaveMode = 'save' | 'saveAs'

export interface UniworkViewState {
  bound: boolean
  readOnly: boolean
  /**
   * The shell locked this copy (revoked, deleted, or a source view): nothing is saved, exported
   * or printed from it. With readOnly it also means the preview must not run the page's scripts.
   */
  locked?: boolean
}

export interface SaveHtmlRequest {
  nativeSaveId?: number
  /** full document text (frontmatter included) */
  text: string
  /** Authored image paths in document order; the main process validates every path. */
  imageSources: string[]
  mode: SaveMode
  /** 'auto' = the AutoSave timer/blur save; absent = an explicit user save */
  origin?: 'user' | 'auto'
  /**
   * File name an untitled document's Save dialog starts with (the name the AI
   * panel offered after a run); wins over `defaultName`. The dialog always
   * opens; nothing is written before the user confirms. Ignored when the
   * document already has a path.
   */
  suggestedName?: string
  /** Default file name offered by the save dialog of an untitled document */
  defaultName?: string
  /** The reader explicitly chose to replace the externally changed local file. */
  overwrite?: boolean
}

export type SaveHtmlResult =
  | {
      ok: true
      path: string
      /** Save As may relocate local images into the new document's assets directory. */
      imageRewrites?: Array<{ from: string; to: string }>
    }
  | { ok: true; canceled: true }
  | { ok: false; error: string; conflict?: true }

/** AI channels are app-wide shared ipcMain handlers (shell registers via docs-main registerAiIpc); pass-through only */
export const AI_CHANNELS = {
  getSettings: 'ai:get-settings',
  setSettings: 'ai:set-settings',
  settingsChanged: 'ai:settings-changed',
  openModelSettings: 'ai:open-model-settings',
  gskStatus: 'ai:gsk-status',
  stream: 'ai:stream',
  streamChunk: 'ai:stream-chunk',
  streamCancel: 'ai:stream-cancel',
  webSearch: 'ai:web-search',
  imageSearch: 'ai:image-search',
} as const

export interface WebSearchResult {
  answer?: string
  results: Array<{ title: string; url: string; snippet: string }>
  method: string
  /** failure reason when method === 'error' */
  error?: string
}

export interface ImageSearchResult {
  images: Array<{ title?: string; imageUrl: string; width?: number; height?: number }>
  method: string
  /** failure reason when method === 'error' */
  error?: string
}

export type ExportFormat = 'pdf' | 'docx' | 'html'

/** Word export: html2docx renders the document in a hidden window and writes native OOXML; the result opens in Docs */
export interface ExportDocxRequest {
  /** the document text */
  html: string
  /** file name (no extension) suggested in the dialog */
  suggestedName: string
  /** headless export mode only: write here instead of opening the save dialog */
  outPath?: string
  /** the file is blocked from the web: the export loads the page under this guard */
  guard?: PreviewGuard
}

export interface ExportPdfRequest {
  /** self-contained print HTML */
  html: string
  suggestedName: string
  /** headless export mode only: write here instead of opening the save dialog */
  outPath?: string
  /** the file is blocked from the web: the export loads the page under this guard */
  guard?: PreviewGuard
}

/** Single-file HTML export: local image references inlined as data URLs; opens without the assets/ folder */
export interface ExportHtmlRequest {
  /** the document text */
  html: string
  suggestedName: string
  /** headless export mode only: write here instead of opening the save dialog */
  outPath?: string
}

export type ExportResult =
  | { ok: true; path: string; skipped?: string[] }
  | { ok: true; canceled: true }
  | { ok: false; error: string }

/** Shell menu Print: the renderer hands over the document text, main opens the system dialog */
export interface PrintHtmlRequest {
  /** the document text */
  html: string
  /** the file is blocked from the web: the printed page loads under this guard */
  guard?: PreviewGuard
}

/** A cancelled job is the user closing the system dialog: an outcome, not a failure,
 * so it must stay silent. Mirrors the `canceled` variant ExportResult already uses. */
export type PrintResult = { ok: true } | { ok: true; canceled: true } | { ok: false; error: string }

export interface ImageData {
  base64: string
  /** the desktop reads PNG/JPEG/GIF; the web frame also serves WebP and SVG pictures (UNI-1232 A1) */
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'image/svg+xml'
}

/** API exposed by preload to the renderer (window.htmlApi) */
export interface HtmlApi {
  /** Take the md path pending for this view (queued at tab creation); null = new untitled document */
  consumePending(): Promise<string | null>
  /** Web frame only (UNI-1865): the renderer reports that the opened document finished
   *  mounting, so the passive lag detector's settle stamp starts at first paint. Absent
   *  on desktop. */
  noteDocumentMounted?(): void
  /** Headless export mode: the path and format this hidden renderer must export, null in normal use */
  consumeHeadlessExport(): Promise<HeadlessExportTarget | null>
  /** Headless export mode: report the export outcome so the main process can quit */
  headlessExportDone(result: { ok: boolean; error?: string }): void
  /** Read the file as UTF-8 text. Only paths granted to this view are allowed */
  readFile(path: string): Promise<string>
  /**
   * Web bridge only (draft recovery): the server text a restored draft replaced, read once right
   * after the initial load; null = not a restored draft. The renderer opens the document dirty.
   */
  consumeRecovered?(): string | null
  /**
   * Web bridge only (draft recovery): register how to read the text a save would write now,
   * without saving (null = not ready). Returns the unregister function.
   */
  provideText?(provider: () => string | null): () => void
  /**
   * Push the current buffer so html-preview:// serves it to the preview iframe. `guard`: the
   * text is a copy guarded from the web (./web-block.ts); absent, it is not
   */
  updatePreview(text: string, guard?: PreviewGuard): void
  /** The html-preview:// URL bound to this view (a present tab gets its owner's URL and guard) */
  getPreviewInfo(): Promise<{ url: string; guarded?: boolean }>
  /** Present → Fullscreen: cover the screen in one main-side call (tab-strip bleed, macOS simpleFullScreen) */
  setPresentFullScreen(on: boolean): Promise<void>
  /** Present → New tab: a chrome-free tab (shell) or window (standalone) showing this view's preview */
  presentInNewTab(title: string): Promise<boolean>
  /**
   * Write the document text. With a granted file path the write is atomic
   * (tmp + rename); untitled documents and mode 'saveAs' go through a main-process
   * save dialog first. The resolved path is granted to the view and returned.
   */
  save(request: SaveHtmlRequest): Promise<SaveHtmlResult>
  /** Whether this view's document is a UniWork copy (AutoSave off) and whether it is view only; absent where the renderer runs without the desktop shell (browser harness), then a plain local file */
  uniworkState?(): Promise<UniworkViewState>
  /** EL-1(b) fix6: pushed (`{ path }`) when `isReadOnly(path)` or `isBound(path)` may have changed */
  onUniworkStateChanged?(cb: (path: string) => void): () => void
  /** EL-1(b) fix6: explicit Save on a read-only bound HTML document asks main to explain */
  uniworkReadOnlySave?(path?: string): Promise<void>
  /** Mirror unsaved-changes state to the main process; drives the save prompt before closing a tab/window */
  setDirty(dirty: boolean): void
  /** Shell menu Save / Save As → renderer serializes and calls save() with the given mode */
  onSaveRequest(handler: (mode: SaveMode, request?: NativeSaveRequest) => void): () => void
  /** Resolves a menu-save waiter when doSave exits without ever invoking save() (busy/loading) */
  sendSaveRequestAck(ok: boolean): void
  /**
   * Main process asks for the live document source — the MCP read of an open
   * document, unsaved edits included; reply through sendReadTextResult.
   */
  onReadTextRequest(handler: () => void): () => void
  sendReadTextResult(result: { text: string } | { error: string }): void
  /** Main process picked "Save" in the close prompt → renderer saves and replies via sendCloseSaveResult */
  onCloseSaveRequest(handler: (request?: NativeSaveRequest) => void): () => void
  sendCloseSaveResult(ok: boolean): void
  /** The file was renamed on disk (Home list rename) — renderer syncs its display path */
  onFileRenamed(handler: (newPath: string) => void): () => void
  /** Desktop local files only; web/UniWork-managed copies keep their host lifecycle. */
  onFileChangedOnDisk?(handler: (path: string) => void): () => void
  ackFileChangedOnDisk?(): void
  /** Name an untitled document's tab before its first save (derived from the user's first AI request) */
  setProvisionalTitle(title: string): void
  /**
   * Pick an image file and copy it into `assets/` next to the open document;
   * returns the relative path to author into the html, or null when the
   * document is untitled or the picker was canceled.
   */
  pickImage(): Promise<string | null>
  /**
   * Persist pasted/dropped image bytes into `assets/` next to the open
   * document; returns the relative path to author, or null when untitled.
   */
  saveImage(data: { base64: string; ext: string }): Promise<string | null>
  /**
   * Read an image referenced by the document for DOCX embedding. Only paths
   * inside the document's directory are allowed; anything else returns null.
   */
  readImage(src: string): Promise<ImageData | null>
  /** file picker for chat attachments (multi-select) */
  pickAttachments(): Promise<AttachmentAddResult | null>
  /** validate dropped paths and return attachment metadata */
  addAttachmentPaths(paths: string[]): Promise<AttachmentAddResult>
  /** persist a pasted clipboard image (no local path) to a temp file and add it as an attachment */
  addPastedImage(data: ArrayBuffer, ext: string): Promise<AttachmentAddResult>
  /** read a slice of the extracted text of an attachment */
  readAttachment(path: string, offset: number, maxChars: number): Promise<AttachmentReadResult>
  /** read an image attachment as base64 for multimodal input */
  readAttachmentImage(path: string): Promise<AttachmentImageResult>
  /** local path of a dropped / pasted File, '' when it has none */
  getPathForFile(file: File): string
  /** Shell menu export → renderer serializes and calls exportDocx/exportPdf */
  onExportRequest(handler: (format: ExportFormat) => void): () => void
  /** Shell menu Print → renderer builds the print HTML and opens the system print dialog */
  onPrintRequest(handler: () => void): () => void
  exportDocx(request: ExportDocxRequest): Promise<ExportResult>
  exportPdf(request: ExportPdfRequest): Promise<ExportResult>
  exportHtml(request: ExportHtmlRequest): Promise<ExportResult>
  /** Shell menu Print → main renders the document and opens the system print dialog */
  printHtml(request: PrintHtmlRequest): Promise<PrintResult>
  getLanguage(): Promise<Lang>
  onLanguageChanged(handler: (lang: Lang) => void): () => void
  getTheme(): Promise<UiTheme>
  onThemeChanged(handler: (theme: UiTheme) => void): () => void
  getAutoSaveDefault(): Promise<AutoSaveDefault>
  onAutoSaveDefaultChanged(handler: (value: AutoSaveDefault) => void): () => void
  /** AI panel text size + chat-input spellcheck (Settings → General in the shell) */
  getAiPanelPrefs(): Promise<AiPanelPrefs>
  setAiPanelPrefs(patch: Partial<AiPanelPrefs>): Promise<AiPanelPrefs>
  onAiPanelPrefsChanged(handler: (prefs: AiPanelPrefs) => void): () => void
  /** press on the shell chrome (tab strip is a sibling WebContentsView whose
   *  clicks produce no DOM event here) — dismiss open popovers */
  onChromePressed(handler: () => void): () => void
  /**
   * Web frame only (the web AI bridge; absent on the desktop): the job the host handed over
   * (`ai.start`, UNI-2264). The one that arrived while nothing listened, once; then each as it comes
   */
  consumeAiPreset?(): Promise<{ text: string; autoRun?: boolean; displayText?: string } | null>
  onAiPreset?(
    handler: (preset: { text: string; autoRun?: boolean; displayText?: string }) => void,
  ): () => void
  /**
   * The document's Mind (UNI-3062), where the host has it: a `MindDocumentHost`, or null for a
   * file it does not serve. A host without these keeps the earlier AI panel
   */
  mindHost?(path: string): Promise<unknown>
  /** what stays the same of a file through a rename */
  mindKey?(path: string): string | null
  /** a Mind turn is writing, and how the host stops it */
  mindRun?(running: boolean, stop?: () => void): void
  getAiSettings(): Promise<AiSettings>
  setAiSettings(settings: AiSettings): Promise<void>
  /** ai-settings.json was rewritten by any renderer; re-read it */
  onAiSettingsChanged(handler: () => void): () => void
  /** shell only: switch to Home and open Settings › Account, UniWork AI sign-in (rejects in standalone) */
  openAiModelSettings(): Promise<void>
  /** Desktop shell only: guarded catalog of explicitly installed skills. */
  skillsList?(): Promise<{ name: string; description: string; relevant: boolean }[]>
  skillText?(name: string): Promise<string>
  openSkillsSettings?(): Promise<void>
  /** UniWork cloud sign-in state (shell-registered ai:gsk-status; loggedIn = signed in + entitled) */
  aiGskStatus(): Promise<GenSparkAccountStatus>
  aiStream(request: AiStreamRequest): Promise<void>
  aiStreamCancel(requestId: string): Promise<void>
  onAiStream(handler: (chunk: AiStreamChunk) => void): () => void
  /** Main-process web search (UniWork cloud tool via the shared ai:web-search handler) */
  webSearch(query: string, maxResults?: number): Promise<WebSearchResult>
  /** Main-process image search (shared ai:image-search handler) */
  imageSearch(query: string, maxResults?: number): Promise<ImageSearchResult>
  /** Download an image URL in the main process (CORS-free, scheme/target validated) */
  fetchImage(url: string): Promise<ImageData | null>
  /**
   * Web frame only (absent on desktop): the static preview copy of the document (no scripts,
   * handlers or remote loads), now and after every updatePreview; returns the unsubscribe.
   */
  onStaticPreview?(handler: (html: string) => void): () => void
  /**
   * Web frame only (absent on desktop): hand the latest preview copy to the preview document
   * that just loaded in `target` (web/modules/html/public/preview.html, opaque origin) together
   * with a MessagePort, the inspector's only channel. Messages arrive unvalidated in `onMessage`
   * (the caller parses them); `onFailed` = the preview document never answered (a host serving it
   * without its own policy), the caller falls back to the static preview.
   */
  connectPreview?(
    target: Window,
    handlers: { onMessage: (data: unknown) => void; onFailed: () => void },
  ): { post(msg: unknown): void; close(): void }
  /** Web frame only: the asset map changed (fresh URLs, a picture became missing): rebuild the preview */
  onAssetsChanged?(listener: () => void): () => void
  /**
   * Web frame only (absent on desktop): the host's "Open in desktop app" flow, for the use-the-app
   * messages. Resolves to the host's outcome; `unavailable` = the host already showed its own alert.
   */
  openInDesktopApp?(feature?: string): Promise<'launched' | 'installer' | 'unavailable'>
  /** AI image generation via the configured media provider (html-owned channel) */
  aiGenerateImage(op: { prompt: string; aspectRatio?: string }): Promise<{
    url?: string
    error?: string
  }>
}
