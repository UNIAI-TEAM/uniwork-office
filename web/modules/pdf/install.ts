/**
 * Web bridge entry for the PDF frame (GO-B4 / UNI-1014).
 *
 * Loaded by ./index.html BEFORE the renderer entry (apps/pdf/src/renderer/main.tsx) so the
 * renderer finds window.pdfApi / window.projectApi. The generic part (protocol client with
 * `module: 'pdf'`, host theme/locale, window.open guard, capability object, safe no-op Proxy) is
 * web/docs/bridge/module-bridge.ts; the file API is ./webapi.ts over an in-frame working copy and
 * the save core of apps/pdf/src/main (./core.ts) with the web seams (./core-env-web.ts).
 *
 * Capabilities (renderer: apps/pdf/src/renderer/capabilities.ts `cap()`):
 * | key                          | web                                                                 |
 * |------------------------------|---------------------------------------------------------------------|
 * | edit                         | host grant `save`; absent = view-only (edit UI disabled, no save)   |
 * | insertPages                  | host grant `filePick` (import / replace / merge pick a PDF there)   |
 * | pdfTextEdit, pdfImageEdit,   | on; turned off when pdfium cannot be compiled in this frame (the    |
 * |   pdfAnnotDelete             |   module CSP carries 'wasm-unsafe-eval' for it)                     |
 * | savedSignatures              | on, encrypted per-user store (./signatures.ts)                      |
 * | certSign                     | off (certificate signing reads the file on disk and writes a signed  |
 * |                              |   copy next to it: node:crypto + pdf-lib, desktop only)              |
 * | pdfCompare                   | off (Compare reads both files main-side from disk with pdfium: desktop |
 * |                              |   only; the web stubs answer not-available)                          |
 * | pdfReduceSize                | off (Reduce file size reads the file on disk and writes a shrunk |
 * |                              |   copy through the OS save dialog: desktop only; the web stub    |
 * |                              |   answers not-available)                                         |
 * | redaction                    | off (the desktop redacts into a working copy file next to the PDF); |
 * |                              |   the Redact entry stays with the 'use the app' message             |
 * | printLayouts                 | off (paper, booklet, poster, N-up and Save as PDF are laid out      |
 * |                              |   main-side: desktop only; the web prints the pages as they are)   |
 * | saveStatus, viewOnlyChip     | off, from MODULE_WEB_CAPABILITIES (the host header owns the save    |
 * |                              |   state, one host banner owns "view only")                          |
 * | ai, autoSave(ToDisk), auto-  | off (AI stays desktop-only; no autosave on the web, CONTRACT C10;   |
 * |   Rename, convertOffice, ocr,|   the rest need the desktop shell or an OS engine). Convert to      |
 * |                              |   Office and the OCR notice stay visible and say "use the app"      |
 * | desktopOpen                  | host grant `desktopOpen` (module-bridge.ts); the "Open in app"      |
 * |                              |   action of those messages (pdfApi.openInApp -> app.open)          |
 * | mindDocument                 | off until the host grants it with UniWork AI: the panel is then the |
 * |                              |   document's Mind (modules/shared/ai/mind-client.ts)                |
 * |   webSearch, imageSearch,    |                                                                     |
 * |   imageGeneration, create-   |                                                                     |
 * |   Document, billing          |                                                                     |
 */
import type { Capabilities } from '../../docs/protocol/types'
import { pdfMindGrant, pdfMindMembers } from './mind'
import { capEnabled } from '../../docs/bridge/capability-object'
import { hostGrants } from '../../docs/bridge/hide'
import { MODULE_WEB_CAPABILITIES, installModuleBridge } from '../../docs/bridge/module-bridge'
import { fontUrls, hbSubsetWasmUrl, pdfiumWasmUrl } from './assets'
import { loadPdfCore } from './core'
import { installWebPdfEnv, type WebPdfEnv } from './core-env-web'
import { createPdfWebApi } from './webapi'

export const PDF_WEB_CAPABILITIES: Readonly<Record<string, unknown>> = Object.freeze({
  ...MODULE_WEB_CAPABILITIES,
  edit: false,
  save: false,
  saveAs: false,
  print: false,
  exportPdf: false,
  exportHtml: false,
  insertPages: false,
  pdfTextEdit: true,
  pdfImageEdit: true,
  pdfAnnotDelete: true,
  savedSignatures: true,
  // certificate signing reads the file on disk and writes a signed copy next to it (desktop only)
  certSign: false,
  // Compare reads both documents' text main-side from files on disk (desktop only)
  pdfCompare: false,
  // Reduce file size reads the file on disk and writes a shrunk copy (desktop only)
  pdfReduceSize: false,
  // Attachments panel file dialogs (Add / Export) use main-side OS dialogs (desktop only)
  pdfAttachmentsWrite: false,
  // redaction writes a working copy next to the file (desktop only)
  redaction: false,
  // sheet layouts (booklet, poster, N-up, paper) are drawn main-side (desktop only)
  printLayouts: false,
  autoRename: false,
  convertOffice: false,
  ocr: false,
  webSearch: false,
  imageSearch: false,
  imageGeneration: false,
  // the earlier AI panel until the host grants the document Mind
  mindDocument: false,
  createDocument: false,
  billing: false,
})

export function pdfGrants(granted: Capabilities | undefined): Record<string, unknown> {
  const edit = granted?.save === true
  return {
    ...hostGrants(granted),
    edit,
    save: edit,
    saveAs: granted?.saveAs === true,
    print: granted?.print === true,
    exportPdf: granted?.exportPdf === true,
    exportHtml: granted?.exportHtml === true,
    insertPages: granted?.filePick === true,
    mindDocument: pdfMindGrant(granted),
  }
}

let web: Promise<WebPdfEnv> | null = null
function webEnv(): Promise<WebPdfEnv> {
  web ??= installWebPdfEnv({ pdfiumWasmUrl, hbSubsetWasmUrl, fontUrls })
  return web
}

// lets the renderer's stylesheet tell the web frame from the desktop window (dialog primary colour)
document.documentElement.dataset.webFrame = 'pdf'

export const bridge = installModuleBridge({
  module: 'pdf',
  // no frame comments yet: the page panel serves Comments + Discussion until the in-frame comments land
  frameComments: false,
  // what this bundle supports; effective = this ∩ the host grant
  frameCapabilities: {
    save: true,
    saveAs: true,
    print: true,
    exportPdf: true,
    filePick: true,
    // the pdf renderer has the Mind panel
    mindDocument: true,
  },
  capabilities: { defaults: PDF_WEB_CAPABILITIES, grants: pdfGrants, on: ['pdfApi'] },
  globals: {
    pdfApi: (ctx) => {
      const web = createPdfWebApi(ctx.client, {
        capabilities: ctx.capabilities,
        core: async () => {
          await webEnv()
          return loadPdfCore()
        },
        ensureFonts: async () => (await webEnv()).ensureFonts(),
      })
      return { ...web.api, ...pdfMindMembers(ctx.client, web.versionId) }
    },
  },
})

// pdfium-backed entries stay on only when this frame can compile pdfium (CSP + asset); checked
// once the viewer may edit, off the critical path
void bridge.client
  .whenInitialized()
  .then(async () => {
    if (!capEnabled(bridge.capabilities, 'edit')) return
    try {
      await (await webEnv()).ensurePdfium()
    } catch (err) {
      console.warn(
        '[pdf-web] pdfium is unavailable; text/image edit and annotation delete are off:',
        err,
      )
      Object.assign(bridge.capabilities, {
        pdfTextEdit: false,
        pdfImageEdit: false,
        pdfAnnotDelete: false,
      })
    }
  })
  .catch(() => {})
