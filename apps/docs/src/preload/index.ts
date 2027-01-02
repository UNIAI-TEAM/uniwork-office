import { MEASUREMENT_UNIT_CHANNELS } from '@genoffice/ui/measurement'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { VIEW_IMAGE_CHANNEL, type MarkdownImage, type PdfInternalLink } from '../shared/ipc'
import type {
  AiStreamRequest,
  DesktopApi,
  MenuCommand,
  PrintJobOptions,
  PrintPaper,
  MergeOutputRequest,
} from '../shared/ipc'
import type { ProjectApi } from '@genoffice/project-store'
import { installAiRunBridge } from '@genoffice/electron-utils/ai-run-bridge'
import { installUniworkAiFlagBridge } from '@genoffice/electron-utils/uniwork-ai-flag-bridge'
import { installUniworkAskUniDocBridge } from '@genoffice/ai-provider/askuni'
import { installUniworkCloudStatusBridge } from '@genoffice/electron-utils/uniwork-cloud-status-bridge'
import { installUniworkCommentsBridge } from '@genoffice/electron-utils/comments-bridge'
import { installDropOpenBridge } from '@genoffice/electron-utils/drop-open'

// Keep subscriptions private to this preload: callers choose a named API, never a channel.
function listen<T extends unknown[]>(
  channel: string,
  listener: (event: IpcRendererEvent, ...values: T) => void,
) {
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

function onValue<T>(channel: string, handler: (value: T) => void) {
  return listen(channel, (_event, value: T) => handler(value))
}

function onSignal(channel: string, handler: () => void) {
  return listen(channel, () => handler())
}

// A native Save can arrive after navigation but before React subscribes. Only
// remember Save, once, for this renderer's initial document.
let earlySave = false
const stopEarlySave = listen('menu:command', (_event, command: MenuCommand) => {
  if (command === 'save') earlySave = true
})

const api: DesktopApi = {
  getLanguage: () => ipcRenderer.invoke('app:get-language'),
  getSystemLocale: () => ipcRenderer.invoke('docs:system-locale'),
  getCommentAuthor: (path) => ipcRenderer.invoke('docs:comment-author', path),
  onCommentAuthorChanged: (handler) => onSignal('uniwork:comment-author-changed', handler),
  onLanguageChanged: (handler) => onValue('app:language-changed', handler),
  getTheme: () => ipcRenderer.invoke('app:get-theme'),
  onThemeChanged: (handler) => onValue('app:theme-changed', handler),
  getDocumentTheme: async () => {
    const result: unknown = await ipcRenderer.invoke('app:get-document-theme')
    return result === 'dark' || result === 'light' ? result : 'follow'
  },
  onDocumentThemeChanged: (handler) => onValue('app:document-theme-changed', handler),
  getMeasurementUnit: () => ipcRenderer.invoke(MEASUREMENT_UNIT_CHANNELS.get),
  setMeasurementUnit: (unit, onlyIfUnset) =>
    ipcRenderer.invoke(MEASUREMENT_UNIT_CHANNELS.set, unit, onlyIfUnset),
  onMeasurementUnitChanged: (handler) => onValue(MEASUREMENT_UNIT_CHANNELS.changed, handler),
  getAutoSaveDefault: () => ipcRenderer.invoke('app:get-auto-save-default'),
  onAutoSaveDefaultChanged: (handler) => onValue('app:auto-save-default-changed', handler),
  getAuthorName: () => ipcRenderer.invoke('app:get-author-name'),
  onAuthorNameChanged: (handler) => {
    const listener = (_event: IpcRendererEvent, name: unknown) => {
      if (typeof name === 'string') handler(name)
    }
    return listen('app:author-name-changed', listener)
  },
  getAiPanelPrefs: () => ipcRenderer.invoke('app:get-ai-panel-prefs'),
  setAiPanelPrefs: (patch) => ipcRenderer.invoke('app:set-ai-panel-prefs', patch),
  onAiPanelPrefsChanged: (handler) => onValue('app:ai-panel-prefs-changed', handler),
  onChromePressed: (handler) => onSignal('app:chrome-pressed', handler),
  zoteroCommand: (command) => ipcRenderer.invoke('zotero:command', command),
  zoteroSearch: (query) => ipcRenderer.invoke('zotero:local-search', query),
  zoteroCollections: () => ipcRenderer.invoke('zotero:local-collections'),
  zoteroCollectionItems: (collectionKey, query, start) =>
    ipcRenderer.invoke('zotero:local-collection-items', collectionKey, query, start ?? 0),
  zoteroCiteData: (keys, style) => ipcRenderer.invoke('zotero:local-cite-data', keys, style),
  onZoteroRequest: (handler) => onValue('zotero:request', handler),
  respondToZotero: (response) => ipcRenderer.send('zotero:response', response),
  openDocx: () => ipcRenderer.invoke('docs:open'),
  pickWordImport: (kind: 'combine' | 'theme') => ipcRenderer.invoke('docs:pick-word-import', kind),
  listThemes: () => ipcRenderer.invoke('docs:list-themes'),
  loadTheme: (name: string) => ipcRenderer.invoke('docs:load-theme', name),
  saveTheme: (
    name: string,
    xml: string,
    sourcePath: string | null,
    resources?: import('@genoffice/docx-engine').ThemeResource[],
  ) => ipcRenderer.invoke('docs:save-theme', name, xml, sourcePath, resources),
  listTemplates: () => ipcRenderer.invoke('docs:list-templates'),
  openTemplate: (name?: string) => ipcRenderer.invoke('docs:open-template', name),
  openTemplateDecrypt: (password: string) =>
    ipcRenderer.invoke('docs:open-template-decrypt', password),
  saveTemplate: (
    name: string,
    data: ArrayBuffer,
    sourcePath?: string | null,
    preview?: import('../shared/ipc').TemplatePreviewRect | null,
    printedPreview?: ArrayBuffer | null,
  ) => ipcRenderer.invoke('docs:save-template', name, data, sourcePath, preview, printedPreview),
  openDocxPath: (path: string) => ipcRenderer.invoke('docs:open-path', path),
  confirmDocumentReplace: () => ipcRenderer.invoke('docs:confirm-document-replace'),
  convertAltChunkHtml: (html: string) => ipcRenderer.invoke('docs:altchunk-html-to-docx', html),
  openDocxDecrypt: (path: string, password: string) =>
    ipcRenderer.invoke('docs:open-decrypt', path, password),
  setDocPassword: (filePath: string | null, password: string | null) =>
    ipcRenderer.invoke('docs:set-password', filePath, password),
  docPasswordIntentRevision: async () => {
    const revision: unknown = await ipcRenderer.invoke('docs:password-intent-revision')
    return typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0
      ? revision
      : 0
  },
  discardDocPasswordIntents: (throughRevision: number) =>
    ipcRenderer.invoke('docs:discard-password-intents', throughRevision),
  consumePendingOpenDocx: () => ipcRenderer.invoke('docs:consume-pending-open'),
  consumeNewBlankDoc: () => ipcRenderer.invoke('docs:consume-new-blank'),
  consumeAiDocContent: () => ipcRenderer.invoke('docs:consume-ai-doc-content'),
  consumeAiPreset: () => ipcRenderer.invoke('docs:consume-ai-preset'),
  // the shell no longer pushes presets into a running editor (My AI is gone); only a web host does
  onAiPreset: () => () => {},
  consumeHeadlessExport: () => ipcRenderer.invoke('docs:consume-headless-export'),
  headlessExportDone: (result: { ok: boolean; error?: string }) =>
    ipcRenderer.send('docs:headless-export-done', result),
  createDocument: (request) => ipcRenderer.invoke('docs:create-document', request),
  onOpenDocx: (handler) => onValue('docs:opened', handler),
  onRenamedDocx: (handler) => onValue('docs:renamed', handler),
  saveDocx: (path: string, data: ArrayBuffer, auto?: boolean) =>
    ipcRenderer.invoke('docs:save', path, data, auto === true),
  writeRecoveryCopy: (path: string, data: ArrayBuffer) =>
    ipcRenderer.invoke('docs:write-recovery', path, data),
  uniworkState: (path: string) => ipcRenderer.invoke('docs:uniwork-state', path),
  onUniworkStateChanged: (cb) => {
    const listener = (_event: IpcRendererEvent, payload: unknown) => {
      if (
        payload &&
        typeof payload === 'object' &&
        'path' in payload &&
        typeof payload.path === 'string'
      ) {
        cb(payload.path)
      }
    }
    return listen('uniwork:doc-state-changed', listener)
  },
  uniworkReadOnlySave: (path?: string) => ipcRenderer.invoke('docs:uniwork-read-only-save', path),
  onTeardown: (handler) => onSignal('docs:teardown', handler),
  respellKick: () => ipcRenderer.invoke('docs:respell-kick'),
  spellDiag: (line: string) => ipcRenderer.send('docs:spell-diag', line),
  armContextMenu: () => ipcRenderer.send('docs:context-menu-arm'),
  claimContextMenu: (seq: number) => {
    ipcRenderer.sendSync('docs:context-menu-claim', seq)
  },
  onContextMenuRequest: (handler) => onValue('docs:context-menu', handler),
  spellAddWord: (word: string) => ipcRenderer.invoke('docs:spell-add-word', word),
  spellIgnoreWord: (word: string) => ipcRenderer.invoke('docs:spell-ignore-word', word),
  spellReplace: (word: string) => ipcRenderer.invoke('docs:spell-replace', word),
  spellLanguages: () => ipcRenderer.invoke('docs:spell-languages'),
  spellSetLanguages: (langs: string[]) => ipcRenderer.invoke('docs:spell-set-languages', langs),
  saveDocxAs: (defaultName: string, data: ArrayBuffer, sourcePath?: string | null) =>
    ipcRenderer.invoke('docs:save-as', defaultName, data, sourcePath ?? null),
  saveDocxNew: (defaultName: string, data: ArrayBuffer) =>
    ipcRenderer.invoke('docs:save-new', defaultName, data),
  saveDocxTo: (path: string, data: ArrayBuffer, overwrite: boolean, sourcePath: string | null) =>
    ipcRenderer.invoke('docs:save-to', path, data, overwrite === true, sourcePath),
  onMcpCommand: (handler) => onValue('docs:mcp-command', handler),
  reportMcpResult: (result) => ipcRenderer.send('docs:mcp-result', result),
  signalMcpReady: () => ipcRenderer.send('docs:mcp-ready'),
  signalTabReady: () => ipcRenderer.send('app:tab-ready'),
  getRecentFiles: () => ipcRenderer.invoke('docs:recent'),
  pickImage: () => ipcRenderer.invoke('docs:pick-image'),
  pickDocx: () => ipcRenderer.invoke('docs:pick-docx'),
  openResultTab: (data: Uint8Array) => ipcRenderer.invoke('docs:open-result-tab', data),
  pickLinkFile: (pictures) => ipcRenderer.invoke('docs:pick-link-file', pictures === true),
  readLinkSource: (source, kind) => ipcRenderer.invoke('docs:read-link-source', source, kind),
  openLinkSource: (source) => ipcRenderer.invoke('docs:open-link-source', source),
  pickMergeDataSource: () => ipcRenderer.invoke('docs:merge-data-source'),
  writeMergeOutput: (request: MergeOutputRequest) =>
    ipcRenderer.invoke('docs:merge-output', request),
  fontMetrics: (family: string) => ipcRenderer.invoke('docs:font-metrics', family),
  fontAliases: (names: readonly string[]) => ipcRenderer.invoke('docs:font-aliases', names),
  print: (scale?: number, job?: PrintJobOptions, paper?: PrintPaper) =>
    ipcRenderer.invoke('docs:print', scale, job, paper),
  printPreferences: (deviceName?: string) =>
    ipcRenderer.invoke('docs:print-preferences', deviceName),
  listPrinters: () => ipcRenderer.invoke('docs:printers'),
  exportPdf: (
    defaultName: string,
    pageWidthTwips: number,
    pageHeightTwips: number,
    outPath?: string,
    scale?: number,
    links?: PdfInternalLink[],
  ) =>
    ipcRenderer.invoke(
      'docs:export-pdf',
      defaultName,
      pageWidthTwips,
      pageHeightTwips,
      outPath,
      scale,
      links,
    ),
  exportHtml: (defaultName: string, html: string, outPath?: string) =>
    ipcRenderer.invoke('docs:export-html', defaultName, html, outPath),
  exportMarkdown: (
    defaultName: string,
    markdown: string,
    images: MarkdownImage[],
    outPath?: string,
  ) => ipcRenderer.invoke('docs:export-markdown', defaultName, markdown, images, outPath),
  printPdfBuffer: (pageWidthTwips: number, pageHeightTwips: number, scale?: number) =>
    ipcRenderer.invoke('docs:print-pdf-buffer', pageWidthTwips, pageHeightTwips, scale),
  collectPrintGarbage: () => ipcRenderer.invoke('docs:collect-print-garbage'),
  captureWindow: () => ipcRenderer.invoke('docs:capture-window'),
  saveMergedPdf: (
    defaultName: string,
    base64Parts: string[],
    outPath?: string,
    links?: PdfInternalLink[],
  ) => ipcRenderer.invoke('docs:save-merged-pdf', defaultName, base64Parts, outPath, links),
  pickExportImagesTarget: () => ipcRenderer.invoke('docs:pick-export-images-target'),
  takeExportPdf: (pdfPath: string) => ipcRenderer.invoke('docs:take-export-pdf', pdfPath),
  writeExportImage: (dir: string, fileName: string, pngBase64: string) =>
    ipcRenderer.invoke('docs:write-export-image', dir, fileName, pngBase64),
  saveImageAs: (src: string) => ipcRenderer.invoke('docs:save-image-as', src),
  onViewImage: (handler) => onValue(VIEW_IMAGE_CHANNEL, handler),
  getAiSettings: () => ipcRenderer.invoke('ai:get-settings'),
  setAiSettings: (settings) => ipcRenderer.invoke('ai:set-settings', settings),
  onAiSettingsChanged: (handler) => onSignal('ai:settings-changed', handler),
  skillsList: () => ipcRenderer.invoke('ai:skills-list'),
  skillText: (name: string) => ipcRenderer.invoke('ai:skill-text', name),
  openSkillsSettings: () => ipcRenderer.invoke('ai:open-skills-settings'),
  openAiModelSettings: () => ipcRenderer.invoke('ai:open-model-settings'),
  aiStream: (request: AiStreamRequest) => ipcRenderer.invoke('ai:stream', request),
  aiStreamCancel: (requestId: string) => ipcRenderer.invoke('ai:stream-cancel', requestId),
  aiGskStatus: (withEmail?: boolean) => ipcRenderer.invoke('ai:gsk-status', withEmail),
  webSearch: (query: string, maxResults?: number) =>
    ipcRenderer.invoke('ai:web-search', query, maxResults),
  imageSearch: (query: string, maxResults?: number) =>
    ipcRenderer.invoke('ai:image-search', query, maxResults),
  analyzeMedia: (op: { mediaUrls: string[]; requirements: string }) =>
    ipcRenderer.invoke('docs:analyze-media', op),
  fetchImage: (url: string) => ipcRenderer.invoke('ai:fetch-image', url),
  aiGenerateImage: (op: { prompt: string; aspectRatio?: string }) =>
    ipcRenderer.invoke('docs:ai-generate-image', op),
  pickAttachments: () => ipcRenderer.invoke('files:pick'),
  addAttachmentPaths: (paths: string[]) => ipcRenderer.invoke('files:add', paths),
  addPastedImage: (data: ArrayBuffer, ext: string) =>
    ipcRenderer.invoke('files:add-pasted-image', data, ext),
  copyImageToClipboard: (dataUrl: string, metaJson?: string) =>
    ipcRenderer.invoke('docs:copy-image-to-clipboard', dataUrl, metaJson),
  readAttachment: (path: string, offset: number, maxChars: number) =>
    ipcRenderer.invoke('files:read', path, offset, maxChars),
  readAttachmentImage: (path: string) => ipcRenderer.invoke('files:read-image', path),
  kbList: () => ipcRenderer.invoke('kb:list'),
  kbSearch: (query: { q: string; limit?: number }) => ipcRenderer.invoke('kb:search', query),
  kbRead: (path: string, offset: number) => ipcRenderer.invoke('kb:read', { path, offset }),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  openNewTab: (openPath?: string | null) => ipcRenderer.invoke('win:new', openPath ?? null),
  openSourcePath: (path: string) => ipcRenderer.invoke('home:open-path', path),
  listDocsTabs: () => ipcRenderer.invoke('win:list'),
  arrangeAllWindows: () => ipcRenderer.invoke('win:arrange-all'),
  gatherWindows: () => ipcRenderer.invoke('win:gather'),
  detachedWindowCount: () => ipcRenderer.invoke('win:detached-count'),
  onDetachedWindowsChanged: (handler) => onValue('win:detached-changed', handler),
  focusDocsTab: (id: string) => ipcRenderer.invoke('win:focus', id),
  onAiStream: (handler) => onValue('ai:stream-chunk', handler),
  onMenuCommand: (handler: (command: MenuCommand, payload?: string) => void) => {
    const listener = (_event: IpcRendererEvent, command: MenuCommand, payload?: string) =>
      handler(command, payload)
    const off = listen('menu:command', listener)
    stopEarlySave()
    if (earlySave) {
      earlySave = false
      handler('save')
    }
    return off
  },
  onCloseCheck: (handler) => onSignal('docs:close-check', handler),
  reportHistoryNames: (names: { undo: string | null; redo: string | null }) =>
    ipcRenderer.send('docs:history-names', { undo: names?.undo, redo: names?.redo }),
  reportViewMenuState: (state: { aiSidebar: boolean; darkCanvas: boolean }) =>
    ipcRenderer.send('docs:view-menu-state', {
      aiSidebar: state?.aiSidebar === true,
      darkCanvas: state?.darkCanvas === true,
    }),
  reportCloseCheck: (state: { dirty: boolean; autoSave: boolean; filePath?: string | null }) =>
    ipcRenderer.send('docs:close-check-result', {
      dirty: state?.dirty === true,
      autoSave: state?.autoSave === true,
      filePath: typeof state?.filePath === 'string' ? state.filePath : null,
    }),
  onCloseSaveRequest: (handler) => onSignal('docs:close-save-request', handler),
  reportCloseSaveResult: (ok: boolean) => ipcRenderer.send('docs:close-save-result', ok === true),
}

const projectApi: ProjectApi = {
  resolveChat: (args) => ipcRenderer.invoke('project:resolveChat', args),
  appendChat: (args) => ipcRenderer.invoke('project:appendChat', args),
  loadChat: (args) => ipcRenderer.invoke('project:loadChat', args),
  rebindChat: (args) => ipcRenderer.invoke('project:rebindChat', args),
}

/**
 * Model file naming: the transport half of `suggestFileName`.
 *
 * Inlined rather than imported — a preload entry must stay a single-file bundle,
 * or the sandbox drops every global it exposed. The `ai:` channel is registered
 * app-wide by the shell rather than by this app, the same arrangement the
 * `project:*` bridge below already depends on.
 *
 * `content` crosses this bridge verbatim and the main process cannot see what
 * this editor withheld, so what the caller hands over is exactly what the model
 * sees. A caller that passed raw document text would undo its own redactions.
 *
 * The global is `aiNamingApi`, not `aiOffice`: `aiOffice` is the shell's home
 * API, and a partial one in an editor window would shadow it there.
 */
const aiNamingApi = {
  suggestFileName: (input: { content: string }) =>
    ipcRenderer.invoke('ai:suggest-file-name', input),
}

contextBridge.exposeInMainWorld('desktop', api)
contextBridge.exposeInMainWorld('aiNamingApi', aiNamingApi)
contextBridge.exposeInMainWorld('projectApi', projectApi)

// open documents dragged from the OS onto this tab as a new shell tab
installDropOpenBridge()

// window.uniworkAiRun.reportAiRun: the shell learns when an AI turn runs here
installUniworkCommentsBridge()
installAiRunBridge()
// window.uniworkAiFlag: whether the shell offers UniWork AI (this renderer's availability flag mirrors it)
installUniworkAiFlagBridge()
installUniworkCloudStatusBridge()
// window.uniworkAskUniDoc: Ask UNI about the open document (main derives the document from this tab)
installUniworkAskUniDocBridge({ contextBridge, ipcRenderer })
