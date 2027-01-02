/**
 * window.markdownApi on the web (GO-B4 M-1/M-2, UNI-1014): the MarkdownApi preload contract
 * (apps/markdown/src/shared/ipc.ts) over the frame protocol. File members come from the shared
 * text-module bridge (../shared/text-webapi.ts: open/save/conflict/view-only/print/assets); this
 * file maps the Markdown-specific ones:
 *   - exportDocx: the renderer builds the .docx itself (docxExport.ts) -> browser download;
 *     "export and open in Docs" (mode 'openInDocs') is hidden on the web (cap `openInDocs`),
 *   - exportPdf: the renderer's self-contained print HTML -> browser print dialog (no server route,
 *     lane decision 5),
 *   - AI / web search / image search / image generation: stubs, the UI is hidden (cap `ai` & co.).
 * Theme, language and the autosave preference come from module-bridge `sharedMembers()`.
 */
import type { MarkdownApi } from '../../../apps/markdown/src/shared/ipc'
import aiStubs from '../../docs/bridge/ai'
import { safeFileName } from '../../docs/bridge/browser'
import type { ModuleBridgeContext } from '../../docs/bridge/module-bridge'
import { frameAiRun } from '../shared/ai-run'
import { frameMindHost } from '../shared/ai/mind-client'
import { createTextWebApi, idFromPath, type TextWebApiOptions } from '../shared/text-webapi'
import { isMissingImageUrl, missingImageUrl, unresolveMissingImage } from './missing-image'

/** keys the Markdown renderer hides on the web besides the shared text-module ones */
export const MARKDOWN_WEB_CAPABILITIES = Object.freeze({
  // the .docx is built in the renderer and downloaded; opening it in Docs needs a desktop shell
  openInDocs: false,
  // pasted pictures go to the document's assets through the host, never to a third-party image host
  imageHost: false,
  // AI insert_image downloads through the desktop main process; fetchImage is a stub here
  aiImageFetch: false,
  // the paper theme persists in the desktop's image-host config file (markdown:get/set-theme);
  // a picker that cannot remember the choice after a reload is a dead control
  mdTheme: false,
  // the note vault (backlinks, graph, tags, `[[` suggester, create-note, block ids, embed paste)
  // reads a notes folder; a frame holds one document and no file tree
  wikiVault: false,
})

/**
 * "Save Image As" on the web: an <a download> of the displayed source (a navigation, not a
 * fetch: the frame CSP keeps connect-src to 'self', and blob:/data: URLs are display-only).
 */
function saveImageLink(src: string): void {
  const last = src.split(/[?#]/)[0]!.split('/').pop() || ''
  let name = last
  try {
    name = decodeURIComponent(last)
  } catch {
    // keep the raw segment
  }
  const a = document.createElement('a')
  a.href = src
  a.download = safeFileName(name, 'image')
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export function createMarkdownWebApi(ctx: ModuleBridgeContext, opts: TextWebApiOptions = {}) {
  const web = createTextWebApi(
    ctx.client,
    {
      module: 'markdown',
      ext: '.md',
      extPattern: /\.(md|markdown|mdown|mkd)$/i,
      // a stored *.txt opens here in plain mode (UNI-1905, UN-02): a save never renames or
      // retypes it to .md, and Save As defaults to the opened file's extension
      keepExtPattern: /\.txt$/i,
      mimeType: 'text/markdown',
    },
    { capabilities: ctx.capabilities, ...opts },
  )
  const mindHost = frameMindHost(ctx.client)
  const api = {
    // the document's Mind, where the host grants it (`mindDocument`); it is the Mind of the
    // document the frame was opened for, not of one saved as inside it
    mindHost: async (path: string | null) =>
      path !== null && idFromPath(path) === (await ctx.client.whenInitialized()).documentId
        ? mindHost()
        : null,
    mindKey: idFromPath,
    mindRun: (running: boolean, stop?: () => void) => {
      if (running) frameAiRun.begin('mind', stop)
      else frameAiRun.end('mind')
    },
    consumePending: web.consumePending,
    consumeRecovered: web.consumeRecovered,
    noteDocumentMounted: web.noteDocumentMounted,
    provideText: web.provideText,
    consumeHeadlessExport: web.consumeHeadlessExport,
    headlessExportDone: web.headlessExportDone,
    readFile: web.readFile,
    save: web.save,
    // the frame is the UniWork document: no desktop working-copy state, view-only comes from the host grant
    uniworkState: async () => ({ bound: false, readOnly: web.isViewOnly() }),
    setDirty: web.setDirty,
    onSaveRequest: web.onSaveRequest,
    sendSaveRequestAck: web.sendSaveRequestAck,
    onCloseSaveRequest: web.onCloseSaveRequest,
    sendCloseSaveResult: web.sendCloseSaveResult,
    onFileRenamed: web.onFileRenamed,
    pickImage: web.pickImage,
    saveImage: web.saveImage,
    readImage: web.readImage,
    onExportRequest: web.onExportRequest,
    onPrintRequest: web.onPrintRequest,
    exportPdf: web.exportPdf,
    async exportDocx(request: Parameters<MarkdownApi['exportDocx']>[0]) {
      if (request?.mode === 'openInDocs') {
        return { ok: false as const, error: 'opening in Docs is not available on the web' }
      }
      if (!web.canSaveAs()) {
        return { ok: false as const, error: 'unsupported' }
      }
      if (typeof request?.base64 !== 'string' || !request.base64) {
        return { ok: false as const, error: 'empty document' }
      }
      return web.exportDocxBytes(request.suggestedName, web.decodeBase64(request.base64))
    },
    // MCP read-text is a desktop shell feature
    onReadTextRequest: () => () => {},
    sendReadTextResult: () => {},
    // the browser keeps the source view's wrap choice; storage a frame may not use is no error
    getSourceWrap: async () => {
      try {
        return localStorage.getItem('mdapp.sourceWrap') === '1'
      } catch {
        return false
      }
    },
    setSourceWrap: async (wrap: boolean) => {
      try {
        localStorage.setItem('mdapp.sourceWrap', wrap ? '1' : '0')
      } catch {
        // the choice then lasts as long as the page
      }
      return wrap
    },
    getImageHost: async () => ({ config: null, usable: false, storage: 'none' as const }),
    setImageHost: async () => ({ ok: false as const, reason: 'invalid' as const }),
    uploadImage: async () => ({ ok: false, error: 'image hosts are not available on the web' }),
    saveImageAs: async (src: string) => {
      saveImageLink(src)
      return { ok: true }
    },
    // the desktop's "view image" comes from the main-process context menu
    onViewImage: () => () => {},
    // PNG export is a desktop menu export (a folder of files); the web exports PDF via print
    prepareImageExport: async () => ({
      ok: false as const,
      error: 'image export is not available on the web',
    }),
    writeExportImage: async () => ({
      ok: false,
      error: 'image export is not available on the web',
    }),
    finishImageExport: async () => ({
      ok: false as const,
      error: 'image export is not available on the web',
    }),
    // the page follows the UI theme (no separate document theme setting on the web)
    getDocumentTheme: async () => 'follow' as const,
    onDocumentThemeChanged: () => () => {},
    getAiSettings: aiStubs.getAiSettings,
    setAiSettings: async () => {},
    onAiSettingsChanged: () => () => {},
    openAiModelSettings: async () => {},
    setAiPanelPrefs: aiStubs.getAiPanelPrefs,
    getAiPanelPrefs: aiStubs.getAiPanelPrefs,
    onAiPanelPrefsChanged: () => () => {},
    onChromePressed: () => () => {},
    aiGskStatus: aiStubs.aiGskStatus,
    aiStream: aiStubs.aiStream,
    aiStreamCancel: aiStubs.aiStreamCancel,
    onAiStream: aiStubs.onAiStream,
    webSearch: aiStubs.webSearch,
    imageSearch: aiStubs.imageSearch,
    fetchImage: aiStubs.fetchImage,
    aiGenerateImage: aiStubs.aiGenerateImage,
  } satisfies Omit<
    MarkdownApi,
    | 'getLanguage'
    | 'onLanguageChanged'
    | 'getTheme'
    | 'onThemeChanged'
    | 'getAutoSaveDefault'
    | 'onAutoSaveDefaultChanged'
    // desktop-only setting (mdTheme capability off): hidden, never called on the web
    | 'getMarkdownTheme'
    | 'setMarkdownTheme'
    | 'getMarkdownPageSize'
    | 'setMarkdownPageSize'
    // wiki links resolve against the file tree and open a note through the shell; a frame
    // holds one document and has neither. The renderer already tolerates the absence: the
    // bridge answers the resolver call with undefined, which leaves the links undecorated,
    // and the fragment take is typeof-guarded, so nothing throws.
    | 'resolveWikiLinks'
    | 'rememberWikiFragment'
    | 'takeWikiFragment'
    | 'openSourcePath'
    // the note vault (cap 'wikiVault' off): backlinks, graph, tags, the `[[` suggester and
    // create-note all read or write a notes folder. The frame's safe no-op api would answer
    // them with undefined, so the renderer installs none of their UI or plugins on the web.
    | 'wikiBacklinks'
    | 'wikiGraph'
    | 'wikiTags'
    | 'listWikiNotes'
    | 'createWikiNote'
    // desktop file-system polling watcher: a web frame has no local file on disk (save conflicts
    // go through the shared text-module server conflict dialog instead)
    | 'onFileChangedOnDisk'
    | 'ackFileChangedOnDisk'
    // desktop skills are stored in userData/skills; a web frame has no local skills folder
    | 'openSkillsSettings'
    | 'skillsList'
    | 'skillText'
  >
  return Object.assign(api, {
    // web-only (renderer: editor/localImage.ts): relative pictures through OpenPayload.assets
    // a picture the host has no copy of shows a labelled placeholder, not a broken-image icon
    // `missingNote` is the renderer's localised "why it is not shown" sentence, drawn into the placeholder
    resolveAssetUrl: (src: string, missingNote?: string): string | null =>
      web.resolveAssetUrl(src) ?? missingImageUrl(src, missingNote),
    isMissingAsset: (url: string): boolean => isMissingImageUrl(url),
    onAssetsChanged: web.onAssetsChanged,
    unresolveAssetUrl: (url: string): string | null =>
      web.unresolveAssetUrl(url) ?? unresolveMissingImage(url),
  })
}
