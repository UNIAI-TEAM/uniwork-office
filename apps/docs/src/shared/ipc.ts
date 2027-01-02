import type { PictureFileMime } from './picture-files'

export interface OpenFileResult {
  /** A template creates a pathless document; the source must never become its save target. */
  template?: boolean
  path: string
  name: string
  /** one-shot URL serving the docx bytes (fetch it exactly once) */
  dataUrl: string
  /** sha256 of the original file; original archived under this hash */
  hash: string
  /** the on-disk file is password protected (opened via decrypt; saves re-encrypt) */
  encrypted?: boolean
  /** a document the app made (a comparison result): nothing holds it until it is saved */
  unsaved?: boolean
  /** content came from a newer crash-recovery copy and still needs an explicit save */
  recovered?: boolean
  /**
   * The file is a converted copy of a legacy .doc (a temp .docx): the first Save is a
   * Save As, suggested at this path next to the original. Absent for every ordinary document.
   */
  suggestSaveAs?: string
}

/** Password-protected (ECMA-376 encrypted) docx: the renderer prompts for the
 *  open password and retries via openDocxDecrypt. */
export interface OpenFileNeedsPassword {
  template?: boolean
  needsPassword: true
  path: string
  name: string
}

export type OpenDocxResult = OpenFileResult | OpenFileNeedsPassword | null

export interface TemplateEntry {
  name: string
  thumbnail?: string
}

export interface TemplatePreviewRect {
  x: number
  y: number
  width: number
  height: number
}

export type PickDocxResult =
  { name: string; path: string; dataUrl: string } | { needsPassword: true } | null
/** a local file picked as a hyperlink target: its file: URL and its name */
export type PickLinkFileResult = { url: string; name: string; path: string } | null

/** the source of a link read again: a document's bytes or a picture's, or why it could not be read */
export type LinkSourceResult =
  | { ok: true; kind: 'document'; name: string; dataUrl: string }
  | {
      ok: true
      kind: 'picture'
      name: string
      base64: string
      mime: PictureFileMime
    }
  | { ok: false; reason: 'missing' | 'tooLarge' | 'unsupported' | 'password' | 'failed' }

/** result of an openDocxDecrypt attempt; wrong-password keeps the prompt open */
export type DecryptOpenResult =
  | { ok: true; result: OpenFileResult }
  | { ok: false; reason: 'wrong-password' | 'unsupported' | 'error'; error?: string }

export interface PickImageResult {
  /** raw image bytes, base64 encoded */
  base64: string
  /** null: the picked file is no picture (its bytes are not read) */
  mime: PictureFileMime | null
  name: string
}

// ---- mail merge (genoffice#2097) ----

/** a recipient list read from a local .xlsx or .csv */
export interface MergeDataSource {
  /** absolute path of the file the records came from */
  path: string
  /** the file's name, for the UI */
  name: string
  /** the column names, in file order */
  fields: string[]
  /** one entry per record */
  records: Record<string, string>[]
}

/** the answer to a data-source pick: null when the user canceled the dialog */
export type MergeDataSourceResponse =
  { ok: true; source: MergeDataSource } | { ok: false; error: string } | null

/** one merged document, ready to be written */
export interface MergeOutputFile {
  /** the file name, without a folder */
  name: string
  /** the .docx bytes */
  data: ArrayBuffer
}

/** where the merged documents go: one file for all records, one per record, a
 * label sheet, or one envelope per record */
export type MergeOutputMode = 'single' | 'perRecord' | 'labels' | 'envelopes'

export interface MergeOutputRequest {
  mode: MergeOutputMode
  files: MergeOutputFile[]
}

export interface MergeOutputResponse {
  ok: boolean
  /** the file that was written (single mode) */
  path?: string
  /** the folder the files went into (per-record mode) */
  folder?: string
  /** how many documents were written */
  count?: number
  /** the user closed the dialog without choosing */
  canceled?: boolean
  error?: string
}

// ---- AI provider settings/config/streaming: canonical types live in @genoffice/ai-provider ----

import type {
  AiSettings,
  AiStreamChunk,
  AiStreamRequest,
  GenSparkAccountStatus,
} from '@genoffice/ai-provider'
import type { HeadlessExportTarget } from '@genoffice/electron-utils/headless-export'
import type { FaceVerticalMetrics } from '@genoffice/font-metrics'
import type { AiPanelPrefs } from '@genoffice/ui'
import type { SaveAsExportFormat } from './save-as-format'

export type { FaceVerticalMetrics }

export type {
  AiProviderId,
  AiSettings,
  AiStreamChunk,
  AiStreamRequest,
  GenSparkAccountStatus,
} from '@genoffice/ai-provider'

// ---- agent protocol: canonical types live in @genoffice/agent-core ----

export type {
  AgentMessage,
  AgentToolCall,
  AgentToolDef,
  AgentToolResult,
} from '@genoffice/agent-core'

// ---- PDF export ----

/**
 * In-document link to stamp into an exported PDF as a GoTo annotation. All
 * coordinates are fractions of the page box (top-left origin) so the main
 * process can scale them to whatever page size Chromium produced.
 */
export interface PdfInternalLink {
  page: number
  x: number
  y: number
  w: number
  h: number
  toPage: number
  toY: number
}

// ---- Markdown export ----

export interface MarkdownImage {
  /** file name inside the media folder */
  name: string
  /** data: URL or lazy docx-media URL the main process resolves */
  src: string
}

/**
 * Folder token the Markdown references pictures under; the writer swaps it
 * for the real `<file>_files` folder once the save path is known. User text
 * can never spell it: `_` is escaped on the way out.
 */
export const MARKDOWN_MEDIA_DIR_TOKEN = '__genoffice_media__'

// ---- chat attachments (local files fed to the agent via tools) ----

/** Image attachment extensions: no text extraction; read as base64 on send and passed to the model as a multimodal image with the user message */
export const ATTACHMENT_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp'])

export interface AttachmentMeta {
  /** absolute local path; the file never leaves the machine */
  path: string
  name: string
  /** lowercased extension without the dot */
  ext: string
  sizeBytes: number
}

export interface AttachmentAddResult {
  accepted: AttachmentMeta[]
  /** per-file rejection messages (too large / unsupported type / unreadable) */
  rejected: string[]
}

export interface AttachmentReadResult {
  ok: boolean
  error?: string
  name?: string
  /** total characters of the extracted text */
  totalChars?: number
  /** requested slice */
  text?: string
  offset?: number
}

/** an image attachment read as raw bytes for multimodal input (files:read-image) */
export interface AttachmentImageResult {
  ok: boolean
  /** raw base64 (no data: URL prefix) */
  base64?: string
  mime?: string
  error?: string
}

/** an open docs tab, for View → Switch Tab */
export interface DocsTabInfo {
  id: string
  title: string
  focused: boolean
}

/** commands dispatched from the native application menu to the renderer */
export type MenuCommand =
  | 'new'
  | 'open'
  | 'open-path'
  | 'save'
  /** the shell's own flush of a converted document for the UniWork first save: write in place, no dialog */
  | 'save-in-place'
  | 'save-as'
  | 'undo'
  | 'redo'
  | 'paste-match-style'
  | 'paste-match-style-hidden'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-100'
  | 'zoom-set'
  | 'zoom-page-width'
  | 'zoom-whole-page'
  | 'zoom-multi-page'
  | 'toggle-ai'
  | 'toggle-dark'
  | 'insert-table'
  | 'insert-image'
  | 'insert-page-break'
  | 'insert-link'
  | 'insert-equation'
  | 'insert-comment'
  | 'font-dialog'
  | 'text-effects-dialog'
  | 'paragraph-dialog'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'align-justify'
  | 'page-setup'
  | 'find'
  | 'replace'
  | 'goto'
  | 'print'
  | 'export-pdf'
  | 'edit-links'
  | 'export-html'
  | 'export-markdown'
  | 'export-images'
  | 'word-count'
  | 'autocorrect-options'
  | 'preferences'
  | 'table-insert-cells'
  | 'table-insert-rows-above'
  | 'table-insert-rows-below'
  | 'table-insert-cols-left'
  | 'table-insert-cols-right'
  | 'table-delete-table'
  | 'table-delete-columns'
  | 'table-delete-rows'
  | 'table-delete-cells'
  | 'table-select-table'
  | 'table-select-column'
  | 'table-select-row'
  | 'table-select-cell'
  | 'table-merge-cells'
  | 'table-split-cells'
  | 'table-split-table'
  | 'table-autofit-contents'
  | 'table-autofit-window'
  | 'table-autofit-fixed'
  | 'table-distribute-rows'
  | 'table-distribute-columns'
  | 'table-repeat-header'
  | 'table-gridlines'
  | 'table-properties'
  | 'ai-proofread'
  | 'shortcuts'

export type UiTheme = 'light' | 'dark' | 'system'

/**
 * Document page theme preference (genoffice#1811): what the canvas/paper does relative
 * to the UI theme. 'follow' keeps the previous single-theme behavior.
 */
export type DocTheme = 'follow' | 'light' | 'dark'

/** shell-wide AutoSave default; updatedAt is 0 until the user has ever set it */
export interface AutoSaveDefault {
  on: boolean
  updatedAt: number
}

/** target file type of the AI create_document tool */
export type CreateDocumentType = 'docx' | 'pdf' | 'md' | 'html'

export interface CreateDocumentRequest {
  type: CreateDocumentType
  /** file name stem (sanitized main-side) */
  title: string
  /** docx/pdf: restricted HTML; md: Markdown source; html: a complete HTML document */
  content: string
}

export interface CreateDocumentResult {
  ok: boolean
  /** the created file, when it is written directly (pdf/md); docx opens as a new tab that saves itself */
  path?: string
  error?: string
}

/** AI-authored content queued for a docs tab spawned by create_document */
export interface AiDocContent {
  title: string
  html: string
}

/** One-shot AI panel preset queued when opening a docs tab from Home / Teacher mode */
export interface AiPresetPayload {
  text: string
  /** default true — send immediately once the panel mounts */
  autoRun?: boolean
  displayText?: string
}

export type ZoteroCommand =
  'addEditCitation' | 'addEditBibliography' | 'refresh' | 'setDocPrefs' | 'removeCodes'

export type ZoteroCommandErrorCode =
  'connection-refused' | 'unsupported-command' | 'operation-failed'

export interface ZoteroCommandResult {
  ok: boolean
  errorCode?: ZoteroCommandErrorCode
  error?: string
}

/** a regular item of the Zotero library, as Quick Cite and the library pane list it */
export interface ZoteroLocalItem {
  key: string
  /** the user library's id: the item's URI is http://zotero.org/users/<id>/items/<key> */
  libraryId: number
  title: string
  /** Zotero's own creator summary ("Smith", "Smith and Lee", "Smith et al.") */
  creators: string
  year: string
  itemType: string
}

export interface ZoteroLocalCollection {
  key: string
  name: string
  parent: string | null
}

/** one item's CSL-JSON and its citation formatted by Zotero in the requested style */
export interface ZoteroLocalCiteData {
  key: string
  libraryId: number
  itemData: Record<string, unknown>
  citation: string
}

/** off: the local API setting is disabled; unreachable: Zotero is not running */
/** items per page of a local API listing (the Web API's own maximum) */
export const ZOTERO_LOCAL_PAGE = 100

/** a page of a listing, with how many items the whole listing holds */
export interface ZoteroLocalItemPage {
  items: ZoteroLocalItem[]
  total: number
}

export type ZoteroLocalErrorCode = 'off' | 'unreachable' | 'bad-response' | 'bad-request'

export type ZoteroLocalResult<T> =
  { ok: true; value: T } | { ok: false; errorCode: ZoteroLocalErrorCode; error: string }

export interface ZoteroRendererRequest {
  requestId: string
  command: string
  args: unknown[]
}

export interface ZoteroRendererResponse {
  requestId: string
  ok: boolean
  result?: unknown
  error?: string
}

/** Size in twips of the first selected preview sheet, used for the whole
 * native print job. Omit to use the default paper. */
export interface PrintPaper {
  widthTwips: number
  heightTwips: number
}

/** exportPdf / saveMergedPdf outcome */
export interface PdfExportResult {
  ok: boolean
  path?: string
  error?: string
  /** web: no PDF file was written, the browser print dialog ran instead (ok = it closed) */
  printDialog?: boolean
}

/**
 * Per-platform UI capabilities. The Electron preload does not set this (every
 * entry is on); the web bridge sets it once at install (web/docs/bridge/hide.ts).
 * Renderer code reads it only through `renderer/capabilities.ts`: an absent key
 * means "available", so only an explicit `false` hides an entry.
 */
export interface DesktopCapabilities {
  platform?: 'desktop' | 'web'
  /** References > Zotero group (local Zotero connector) */
  zotero?: boolean
  /** Edit > Links: reading, opening and changing the files links name (local files) */
  linkSources?: boolean
  /** a document made here can open in a tab of its own (Compare into a new document) */
  resultTabs?: boolean
  /** open-password fields of the Protect dialog (main-process crypto) */
  docPassword?: boolean
  /** Mailings tab: merge a local data source into the document (local file dialog + folder writes) */
  mailMerge?: boolean
  /** View > New Tab / Switch Tabs (shell tab strip) */
  tabs?: boolean
  /** local-disk persistence: the quick-access AutoSave toggle and the 30 s crash-recovery copy */
  autoSaveToDisk?: boolean
  /** every AI entry: panel, ribbon actions, ask popover, context-menu actions */
  ai?: boolean
  /** web only: the AI dock is the document's Mind; granted by the host beside `ai` */
  mindDocument?: boolean
  /** AI tool web_search */
  webSearch?: boolean
  /** AI tool image_search */
  imageSearch?: boolean
  /** AI tool generate_image */
  imageGeneration?: boolean
  /** AI tool create_document (opens a new tab) */
  createDocument?: boolean
  /** AI panel "Buy plan" button */
  billing?: boolean
  /** File > Open / Ctrl+O (web: only when the host grants its document picker, `filePick`) */
  open?: boolean
  /** recent-files lookups (web: only when the host grants `recents`) */
  recents?: boolean
  /** web only (A7): the "Open in app" action of the "use the app" messages; granted by the host while
   *  its own launch action is available */
  desktopOpen?: boolean
  /** File > Save / Ctrl+S / QAT Save (web: only when the host grants `save` and not in `readOnly` profile) */
  save?: boolean
  /** File > Save As / Ctrl+Shift+S (web: only when the host grants `saveAs` and not in `readOnly` profile) */
  saveAs?: boolean
  /** File > Save as a copy (web only): only when the host grants `saveCopy`, `save` is withheld, and
   *  the profile is not `readOnly` — the one write a locked-out tab has. Hidden everywhere else. */
  saveCopy?: boolean
  /** File > Print / Ctrl+P (web: only when the host grants `print`) */
  print?: boolean
  /** File > Export as PDF (web: only when the host grants `exportPdf`) */
  exportPdf?: boolean
  /** File > Export as HTML (web: only when the host grants `exportHtml` and not in `readOnly` profile) */
  exportHtml?: boolean
  /** Convert > Markdown (desktop only: writes a file next to the document through the save dialog) */
  exportMarkdown?: boolean
  /** Convert > Images (desktop only: PDF raster into a picked folder) */
  exportImages?: boolean
  /** web only: the host set the `readOnly` profile; hides the document's own comments panel (a view-only
   *  user without the profile keeps it) */
  readOnlyProfile?: boolean
  /** web only: the frame draws its quick-access Save and the status-bar save label; false when the
   *  host page draws them (`init.chrome.save`, UNI-2918). Ctrl/Cmd+S and File > Save stay. */
  saveChrome?: boolean
}

/**
 * MCP bridge: an editor command pushed from the shell main process into a docs
 * tab so an external agent drives the *visible* editor instead of writing a file
 * behind it. `insert_content` / `replace_blocks` / `apply_ops` / `insert_picture` /
 * `read_document` / `read_blocks` reuse the built-in agent's tool executors;
 * `save_document` writes the live document to an explicit path.
 */
export type McpEditorCommand =
  | 'insert_content'
  | 'replace_blocks'
  | 'apply_ops'
  | 'insert_picture'
  | 'read_document'
  | 'read_blocks'
  | 'save_document'

export interface McpCommandMessage {
  requestId: string
  command: McpEditorCommand
  payload: unknown
}

export interface McpCommandResult {
  requestId: string
  ok: boolean
  result?: unknown
  error?: string
}

export interface McpSaveResult {
  ok: boolean
  path?: string
  error?: string
  passwordIntentPending?: boolean
  dataUrl?: string
}

/** Chromium's misspelling data for a claimed body right-click (`seq` = the claim it answers) */
export interface ContextMenuRequest {
  seq: number
  misspelledWord: string
  suggestions: string[]
}

export interface SpellLanguages {
  active: string[]
  /** empty on macOS: the OS checker picks the language itself */
  available: string[]
}

export type PrintDuplex = 'simplex' | 'longEdge' | 'shortEdge'

/** job options from the in-app print dialog; deviceName null = system dialog, '' = OS default printer */
export interface PrintJobOptions {
  deviceName: string | null
  copies?: number
  collate?: boolean
  duplex?: PrintDuplex
}

export interface PrinterInfo {
  name: string
  displayName: string
}

/** the longest display payload a copied picture hands the clipboard bridge (a drawing's XML rides in it) */
export const MAX_COPY_IMAGE_META_CHARS = 256 * 1024

export interface DesktopApi {
  /** platform capability flags; absent on desktop (see DesktopCapabilities) */
  capabilities?: DesktopCapabilities
  /** Web frame only (A7): ask the host to run its "Open in the UniWork Office app" flow. Resolves
   *  `unavailable` when the host cannot (no `desktopOpen` grant, old host; it already showed its own
   *  alert), so callers show nothing more. `feature` is an opaque diagnostics tag. Absent on desktop */
  openInApp?(feature?: string): Promise<{ outcome: 'launched' | 'installer' | 'unavailable' }>
  /** current UI language (persisted by the shell in app-settings.json) */
  getLanguage(): Promise<'zh' | 'en' | 'ja' | 'ko' | 'fr' | 'de' | 'es' | 'th' | 'id' | 'ru' | 'ar'>
  /** OS regional-settings locale (BCP 47); Word derives the new-document paper size from it */
  getSystemLocale(): Promise<string>
  /**
   * G8-02: author written into new comments of the document at `path` — the
   * signed-in UniWork display name for a bound document, else the neutral
   * constant "User". Never the OS account name.
   */
  getCommentAuthor(path: string | null): Promise<string>
  /**
   * G8-02: the shell's ping when the signed-in display name changes (sign-in,
   * sign-out, session expiry); the renderer re-asks getCommentAuthor. Absent
   * outside the shell, where the author never changes.
   */
  onCommentAuthorChanged?(handler: () => void): () => void
  /** language switched from the shell home page */
  onLanguageChanged(
    handler: (
      lang: 'zh' | 'en' | 'ja' | 'ko' | 'fr' | 'de' | 'es' | 'th' | 'id' | 'ru' | 'ar',
    ) => void,
  ): () => void
  /** current UI theme preference (persisted by the shell in app-settings.json) */
  getTheme(): Promise<UiTheme>
  /** theme switched from the shell home page */
  onThemeChanged(handler: (theme: UiTheme) => void): () => void
  /** current document page theme preference (genoffice#1811, persisted by the shell in app-settings.json) */
  getDocumentTheme(): Promise<DocTheme>
  /** document page theme switched from the shell home page */
  onDocumentThemeChanged(handler: (theme: DocTheme) => void): () => void
  /** app-wide measurement unit (Settings ▸ General); the raw shell answer, validated by units.ts */
  getMeasurementUnit?(): Promise<unknown>
  /** pick the app-wide unit (null = follow the system region) */
  setMeasurementUnit?(
    unit: import('@genoffice/ui/measurement').MeasurementUnit | null,
    onlyIfUnset?: boolean,
  ): Promise<unknown>
  onMeasurementUnitChanged?(handler: (state: unknown) => void): () => void
  /** shell-wide AutoSave default (see useAutoSavePref) */
  getAutoSaveDefault(): Promise<AutoSaveDefault>
  onAutoSaveDefaultChanged(handler: (value: AutoSaveDefault) => void): () => void
  /** author of comments and tracked changes (Settings → General, falling back to the OS account) */
  getAuthorName(): Promise<string>
  onAuthorNameChanged(handler: (name: string) => void): () => void
  /** AI panel text size + chat-input spellcheck (Settings → General in the shell) */
  getAiPanelPrefs(): Promise<AiPanelPrefs>
  setAiPanelPrefs(patch: Partial<AiPanelPrefs>): Promise<AiPanelPrefs>
  onAiPanelPrefsChanged(handler: (prefs: AiPanelPrefs) => void): () => void
  /** press on the shell chrome (tab strip is a sibling WebContentsView whose
   *  clicks produce no DOM event here) — dismiss open popovers */
  onChromePressed(handler: () => void): () => void
  /** invoke Zotero's word-processor integration and service its document callbacks */
  zoteroCommand(command: ZoteroCommand): Promise<ZoteroCommandResult>
  onZoteroRequest(handler: (request: ZoteroRendererRequest) => void): () => void
  /** Zotero's local API (read-only, 127.0.0.1): Quick Cite and the library pane */
  zoteroSearch(query: string): Promise<ZoteroLocalResult<ZoteroLocalItem[]>>
  zoteroCollections(): Promise<ZoteroLocalResult<ZoteroLocalCollection[]>>
  /** one page of a collection's items (the whole library for null), from `start` */
  zoteroCollectionItems(
    collectionKey: string | null,
    query: string,
    start?: number,
  ): Promise<ZoteroLocalResult<ZoteroLocalItemPage>>
  zoteroCiteData(keys: string[], style: string): Promise<ZoteroLocalResult<ZoteroLocalCiteData[]>>
  respondToZotero(response: ZoteroRendererResponse): void
  openDocx(): Promise<OpenDocxResult>
  pickWordImport?(kind: 'combine' | 'theme'): Promise<{
    name: string
    data?: ArrayBuffer
    xml?: string | null
    resources?: import('@genoffice/docx-engine').ThemeResource[]
    error?: string
  } | null>
  listThemes?(): Promise<Array<{ name: string }>>
  loadTheme?(name: string): Promise<{
    name: string
    xml?: string
    resources?: import('@genoffice/docx-engine').ThemeResource[]
    error?: string
  } | null>
  saveTheme?(
    name: string,
    xml: string,
    sourcePath: string | null,
    resources?: import('@genoffice/docx-engine').ThemeResource[],
  ): Promise<{ ok: boolean; path?: string; error?: string }>
  listTemplates?(): Promise<TemplateEntry[]>
  openTemplate?(name?: string): Promise<OpenDocxResult>
  openTemplateDecrypt?(password: string): Promise<DecryptOpenResult>
  saveTemplate?(
    defaultName: string,
    data: ArrayBuffer,
    sourcePath?: string | null,
    preview?: TemplatePreviewRect | null,
    printedPreview?: ArrayBuffer | null,
  ): Promise<{ ok: boolean; path?: string; error?: string }>
  openDocxPath(path: string): Promise<OpenDocxResult>
  confirmDocumentReplace(): Promise<boolean>
  /** decrypt-and-open a password-protected docx (path from a needsPassword result) */
  openDocxDecrypt(path: string, password: string): Promise<DecryptOpenResult>
  /** w:altChunk HTML rendered through html2docx in a hidden window; null when conversion fails */
  convertAltChunkHtml(html: string): Promise<Uint8Array | null>
  /** Review > Protect: set (or clear with null) the desired next-save password;
   *  filePath null = document not saved yet, applied on its first successful save */
  setDocPassword(filePath: string | null, password: string | null): Promise<{ ok: boolean }>
  /** snapshot the current intent sequence before replacement cleanup is queued */
  docPasswordIntentRevision(): Promise<number>
  /** discard prior-document intents through a captured revision */
  discardDocPasswordIntents(throughRevision: number): Promise<{ ok: boolean }>
  /** mark the renderer ready and consume a file passed by Finder/Explorer at launch */
  consumePendingOpenDocx(): Promise<OpenDocxResult>
  /** Web frame only (UNI-1865): the renderer reports that the opened document finished
   *  mounting, so the passive lag detector's settle stamp starts at first paint, not at the
   *  api.open result. Absent on desktop. */
  noteDocumentMounted?(): void
  /** returns true when this tab was created via "New Document" and should start blank */
  consumeNewBlankDoc(): Promise<boolean>
  /** AI-authored content queued for this tab by create_document; one-shot, null when none */
  consumeAiDocContent(): Promise<AiDocContent | null>
  /** one-shot Teacher / Home AI preset for this tab */
  consumeAiPreset(): Promise<AiPresetPayload | null>
  onAiPreset(handler: (preset: AiPresetPayload) => void): () => void
  /** Headless export mode: the path and format this hidden renderer must export, null in normal use */
  consumeHeadlessExport(): Promise<HeadlessExportTarget | null>
  /** Headless export mode: report the export outcome so the main process can quit */
  headlessExportDone(result: { ok: boolean; error?: string }): void
  /** AI create_document: build a new standalone file and open it in a new tab */
  createDocument(request: CreateDocumentRequest): Promise<CreateDocumentResult>
  /** receive documents opened from Finder/Explorer while the app is running */
  onOpenDocx(handler: (result: Exclude<OpenDocxResult, null>) => void): () => void
  /** File was renamed externally (renamed in the shell Home list) — pushes old and new paths; renderer syncs its save path and title bar */
  onRenamedDocx(handler: (paths: { oldPath: string; newPath: string }) => void): () => void
  /** auto=true marks an autosave: an externally modified file then fails with
   *  reason 'external-modified' instead of prompting (manual saves get an
   *  Overwrite/Cancel dialog in the main process) */
  saveDocx(
    path: string,
    data: ArrayBuffer,
    auto?: boolean,
  ): Promise<{
    ok: boolean
    error?: string
    /** uniwork-read-only: a view-only UniWork document is never written;
     *  uniwork-bound: autosave never writes a UniWork document (explicit Save only);
     *  cancelled: the host declined the save to run its own dialog (web frame) */
    reason?: 'external-modified' | 'uniwork-read-only' | 'uniwork-bound' | 'cancelled'
    /** a newer password choice arrived after this save's snapshot */
    passwordIntentPending?: boolean
    /** one-shot URL of the saved document in full when an encrypted save absorbed
     *  lazily served pictures: the renderer reparses from it and leaves lazy mode */
    dataUrl?: string
  }>
  /** crash-recovery copy of a dirty document, stored under userData */
  writeRecoveryCopy(path: string, data: ArrayBuffer): Promise<{ ok: boolean }>
  /** UniWork seam: whether this document is a UniWork working copy (bound: file
   *  autosave off) and whether the user may only view it (absent on the web bridge,
   *  which the renderer treats as unbound) */
  uniworkState(path: string): Promise<{ bound: boolean; readOnly: boolean }>
  /** EL-1(b) fix6: pushed (`{ path }`) when `isReadOnly(path)` or `isBound(path)` may have changed */
  onUniworkStateChanged?(cb: (path: string) => void): () => void
  /** EL-1(b) fix6: explicit Save on a read-only bound document asks main to explain */
  uniworkReadOnlySave?(path?: string): Promise<void>
  /** web bridge only (absent on desktop): the renderer registers a serializer of the
   *  live document so a server-side PDF export includes unsaved edits; returns an unregister */
  provideDocBytes?(provider: () => Promise<ArrayBuffer | null>): () => void
  /** tab closed but webContents kept alive (shell freeze workaround) — stop background timers */
  onTeardown(handler: () => void): () => void
  /** one trusted space keystroke into this webContents — the only thing that
   *  makes Blink respell existing text after the spellcheck attribute turns
   *  back on (r168); the caller pauses the PM DOM observer and removes the
   *  space again by script */
  respellKick(): Promise<void>
  /** append one line to userData/spell-diag.log (size-capped) — field
   *  spellcheck failures are intermittent and platform-bound, so the
   *  toggle/kick lifecycle keeps a trace support can ask users for */
  spellDiag(line: string): void
  /** opt this renderer into claiming right-clicks: claimed clicks get no native menu */
  armContextMenu(): void
  /** synchronous, from the DOM contextmenu handler: the React menu answers this
   *  right-click, so Blink's request for it must not pop the native menu */
  claimContextMenu(seq: number): void
  /** Chromium's misspelling data for a claimed click */
  onContextMenuRequest(handler: (request: ContextMenuRequest) => void): () => void
  spellAddWord(word: string): Promise<boolean>
  /** Word's Ignore All: skipped while this document is open, forgotten when it closes */
  spellIgnoreWord(word: string): Promise<boolean>
  /** Blink-side replacement of the misspelled word under the last right-click */
  spellReplace(word: string): Promise<void>
  spellLanguages(): Promise<SpellLanguages>
  spellSetLanguages(langs: string[]): Promise<SpellLanguages>
  /** sourcePath: the document's current path — Save As uses its desired next-save
   *  password and commits that state to the chosen path only after success */
  saveDocxAs(
    defaultName: string,
    data: ArrayBuffer,
    sourcePath?: string | null,
  ): Promise<{
    ok: boolean
    path?: string
    error?: string
    /** the dialog picked another format: nothing was written, export to `path` instead */
    exportAs?: SaveAsExportFormat
    passwordIntentPending?: boolean
    dataUrl?: string
  }>
  /** first save of a new document: silently writes into the default folder, no dialog */
  saveDocxNew(
    defaultName: string,
    data: ArrayBuffer,
  ): Promise<{
    ok: boolean
    path?: string
    error?: string
    passwordIntentPending?: boolean
    dataUrl?: string
  }>
  /** web bridge only (UNI-1920, RFSH-5): File > Save as a copy on a locked-out tab — the host stores
   *  the live document bytes as a NEW document ("<name> (copy)" title) without re-pointing the open
   *  one. `reason: 'cancelled'` = the host's own flow was dismissed; other failures carry `error`. */
  saveDocxCopy?(): Promise<
    { ok: true; title: string } | { ok: false; error?: string; reason?: 'cancelled' }
  >
  /** MCP-driven output: write the current document to an explicit absolute path
   *  with no dialog; refuses to replace an existing file unless overwrite is true.
   *  `sourcePath` is the open document's own path (null = never saved): its password applies */
  saveDocxTo(
    path: string,
    data: ArrayBuffer,
    overwrite: boolean,
    sourcePath: string | null,
  ): Promise<McpSaveResult>
  /** MCP bridge: receive an editor command pushed by the shell main process */
  onMcpCommand(handler: (message: McpCommandMessage) => void): () => void
  /** MCP bridge: report a command's outcome back to the shell main process */
  reportMcpResult(result: McpCommandResult): void
  /** MCP bridge: announce that this tab's editor is ready for commands */
  signalMcpReady(): void
  /** tell the shell this view is ready to be shown (issue #3457) */
  signalTabReady?(): void
  getRecentFiles(): Promise<string[]>
  pickImage(): Promise<PickImageResult | null>
  /** a Word document picked for its content (a link's new source); it is not opened */
  pickDocx(): Promise<PickDocxResult>
  /** show a document made here (a comparison result) in a new tab, untitled and unsaved */
  openResultTab(data: Uint8Array): Promise<void>
  /** a local file picked as a link's target; `pictures` narrows the dialog to pictures */
  pickLinkFile(pictures?: boolean): Promise<PickLinkFileResult>
  /** Edit > Links: the file a link names, read again when the user asks for it */
  readLinkSource(source: string, kind: 'document' | 'picture'): Promise<LinkSourceResult>
  /** opens the file a link names, or shows it in its folder */
  openLinkSource(source: string): Promise<boolean>
  /** Mailings tab: pick a local .xlsx or .csv and read it as a recipient list */
  pickMergeDataSource(): Promise<MergeDataSourceResponse>
  /** Mailings tab: write the merged documents (one file, or one per record) */
  writeMergeOutput(request: MergeOutputRequest): Promise<MergeOutputResponse>
  /** vertical metrics of an installed family (exact name match), null when missing */
  fontMetrics(family: string): Promise<FaceVerticalMetrics | null>
  /** the other spellings of the installed faces behind these names: a localized
   *  (CJK) family name yields the English spelling the browser resolves.
   *  Only the names that have an alias are answered (genoffice#2449). */
  fontAliases(names: readonly string[]): Promise<Record<string, readonly string[]>>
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
  /** print the current window; ok=false without error = canceled.
   *  scale: print scale inverting the preview's print zoom (print-zoom.ts).
   *  job: printer/copies/duplex from the in-app dialog; a named printer ('' = OS
   *  default) prints silently, null or omitted opens the system dialog.
   *  paper: the document's own page size in twips (the preview's first sheet),
   *  used by the CUPS print route to size printToPDF's pages */
  /** noPrinter: the machine has no printer, so nothing was sent (offer Save as PDF instead) */
  print(
    scale?: number,
    job?: PrintJobOptions,
    paper?: PrintPaper,
  ): Promise<{ ok: boolean; error?: string; noPrinter?: boolean }>
  /** installed printers for the in-app print dialog */
  listPrinters(): Promise<PrinterInfo[]>
  /** open the OS printing preferences for a printer (Windows only) */
  printPreferences?(deviceName?: string): Promise<{ ok: boolean; error?: string }>
  /** render the document to PDF and ask where to save; size in twips.
   *  outPath is only honored when a previous export dialog chose that exact path */
  exportPdf(
    defaultName: string,
    pageWidthTwips: number,
    pageHeightTwips: number,
    outPath?: string,
    scale?: number,
    links?: PdfInternalLink[],
  ): Promise<PdfExportResult>
  exportHtml(
    defaultName: string,
    html: string,
    outPath?: string,
  ): Promise<{ ok: boolean; path?: string; error?: string }>
  exportMarkdown(
    defaultName: string,
    markdown: string,
    images: MarkdownImage[],
    outPath?: string,
  ): Promise<{ ok: boolean; path?: string; error?: string; imagesDropped?: number }>
  /** Mixed paper-size export: produce a set of PDF bytes (base64) at given sizes per the current print layout */
  printPdfBuffer(
    pageWidthTwips: number,
    pageHeightTwips: number,
    scale?: number,
  ): Promise<{ ok: boolean; base64?: string; error?: string }>
  /** Collect the style and layout garbage print jobs leave in this renderer; desktop only */
  collectPrintGarbage?(): Promise<void>
  /** What the window shows now, as a JPEG data URL; null when it cannot be taken. Desktop only */
  captureWindow?(): Promise<string | null>
  /** Merge grouped PDF fragments in order and write to disk (missing outPath opens
   *  the save dialog; a given outPath must come from a previous export dialog) */
  saveMergedPdf(
    defaultName: string,
    base64Parts: string[],
    outPath?: string,
    links?: PdfInternalLink[],
  ): Promise<PdfExportResult>
  /** Export as images: the folder picker plus a pre-authorized temp PDF path the
   *  regular PDF export writes to silently (no reveal, no open) */
  pickExportImagesTarget(): Promise<{ dir: string; pdfPath: string } | null>
  /** Read back and delete the temp PDF written for an image export */
  takeExportPdf(pdfPath: string): Promise<{ ok: boolean; base64?: string; error?: string }>
  /** Write one page PNG into the folder chosen by pickExportImagesTarget */
  writeExportImage(
    dir: string,
    fileName: string,
    pngBase64: string,
  ): Promise<{ ok: boolean; path?: string; error?: string }>
  /** Save a picture the renderer displays (data URL) through a Save dialog */
  saveImageAs(src: string): Promise<{ ok: boolean; path?: string; error?: string }>
  /** Native context menu "View Image" on a chrome surface such as the AI panel */
  onViewImage(handler: (src: string) => void): () => void
  /** web only: the document's Mind for the file at `path`; resolves null where this frame keeps
   *  the earlier panel for it */
  mindHost?(path: string | null): Promise<unknown>
  /** web only: which file `path` is, whatever it is named now */
  mindKey?(path: string): string | null
  /** web only: a Mind turn is at the document; `stop` ends it (the new-version bar asks) */
  mindRun?(running: boolean, stop?: () => void): void
  /** start a streaming AI call; deltas arrive via onAiStream with the same requestId */
  aiStream(request: AiStreamRequest): Promise<void>
  aiStreamCancel(requestId: string): Promise<void>
  /** UniWork cloud account status (internal gsk name); loggedIn = signed in to UniWork + plan includes cloud AI */
  aiGskStatus(withEmail?: boolean): Promise<GenSparkAccountStatus>
  webSearch(
    query: string,
    maxResults?: number,
  ): Promise<{
    results: Array<{ title: string; url: string; snippet: string }>
    answer?: string
    method: string
    /** failure reason when method === 'error' */
    error?: string
  }>
  imageSearch(
    query: string,
    maxResults?: number,
  ): Promise<{
    images: Array<{
      title: string
      imageUrl: string
      sourceUrl: string
      source: string
      width?: number
      height?: number
    }>
    method: string
    /** failure reason when method === 'error' */
    error?: string
  }>
  /** media understanding (image/audio/video) via the configured media provider; returns analysis text */
  analyzeMedia(op: {
    mediaUrls: string[]
    requirements: string
  }): Promise<{ text?: string; error?: string }>
  fetchImage(url: string): Promise<{ base64: string; mime: string } | null>
  /** AI image generation via the configured media provider */
  aiGenerateImage(op: {
    prompt: string
    aspectRatio?: string
  }): Promise<{ url?: string; error?: string }>
  /** file picker for chat attachments (multi-select) */
  pickAttachments(): Promise<AttachmentAddResult | null>
  /** validate dropped paths and return attachment metadata */
  addAttachmentPaths(paths: string[]): Promise<AttachmentAddResult>
  /** persist a pasted clipboard image (no local path) to a temp file and add it as an attachment */
  addPastedImage(data: ArrayBuffer, ext: string): Promise<AttachmentAddResult>
  /** copy an embedded picture to the OS clipboard as a real bitmap + <img>
   *  html (r136: copying an image exported only the protected placeholder) */
  copyImageToClipboard(dataUrl: string, metaJson?: string): Promise<boolean>
  /** read a slice of the extracted text of an attachment */
  readAttachment(path: string, offset: number, maxChars: number): Promise<AttachmentReadResult>
  /** read an image attachment as base64 for multimodal input (≤5MB) */
  readAttachmentImage(path: string): Promise<AttachmentImageResult>
  /** the reader's starred files as the AI's knowledge base */
  kbList(): Promise<
    Array<{
      path: string
      folder: string
      folderPath: string
      name: string
      ext: string
      sizeBytes: number
    }>
  >
  /** full-text search over the starred set; q capped like the home search box */
  kbSearch(query: {
    q: string
    limit?: number
  }): Promise<Array<{ path: string; name: string; ext: string; folder: string; snippet: string }>>
  /** one page of a starred file's parsed text (path must be in kbList) */
  kbRead(
    path: string,
    offset: number,
  ): Promise<{ text: string; totalChars: number; offset: number }>

  /** absolute path of a File dropped onto the window (Electron webUtils) */
  getPathForFile(file: File): string
  /** View → New Tab: open another docs tab, optionally loading the same document */
  openNewTab(openPath?: string | null): Promise<void>
  /** open any shell-routed document path (an AI answer's filenav citation) */
  openSourcePath(path: string): Promise<void>
  /** all open docs tabs, for View → Switch Tab */
  listDocsTabs(): Promise<DocsTabInfo[]>
  arrangeAllWindows?(): Promise<void>
  /** detached Docs windows return to the tab strip */
  gatherWindows?(): Promise<void>
  /** how many Docs windows stand outside the tab strip, now and whenever it changes */
  detachedWindowCount?(): Promise<number>
  onDetachedWindowsChanged?(handler: (count: number) => void): () => void
  focusDocsTab(id: string): Promise<void>
  /** subscribe to AI stream chunks; returns unsubscribe */
  onAiStream(handler: (chunk: AiStreamChunk) => void): () => void
  /** subscribe to native menu commands; returns unsubscribe */
  onMenuCommand(handler: (command: MenuCommand, payload?: string) => void): () => void
  /** Close guard: main process queries pre-close state (dirty flag + autosave switch; if autosave is on, save silently without a dialog) */
  onCloseCheck(handler: () => void): () => void
  reportCloseCheck(state: { dirty: boolean; autoSave: boolean; filePath?: string | null }): void
  /** Close guard chose "Save": main process asks the renderer to run the full save flow */
  onCloseSaveRequest(handler: () => void): () => void
  reportCloseSaveResult(ok: boolean): void
  /** name the steps the native Edit menu's Undo and Redo would take */
  reportHistoryNames?(names: { undo: string | null; redo: string | null }): void
  /** keep the native View menu's checkbox items in sync with renderer state */
  reportViewMenuState(state: { aiSidebar: boolean; darkCanvas: boolean }): void
  /** web frame only (SIZE-F1): notify the host that the document was refused on open */
  reportOpenRefused?(info: {
    path?: string | null
    reason: 'too_large_to_open' | 'too_complex' | 'engine_out_of_memory'
    bytes?: number
    measure?: {
      kind: 'worksheet_xml_bytes' | 'paragraphs' | 'characters' | 'zip_parts' | 'cells'
      value: number
      limit?: number
    }
    message?: string
  }): void
}

/** mirrors VIEW_IMAGE_CHANNEL in @genoffice/electron-utils (kept literal so the preload stays free of main-only deps) */
export const VIEW_IMAGE_CHANNEL = 'genoffice:view-image'
