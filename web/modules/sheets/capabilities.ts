/**
 * The Sheets frame's capability object (UNI-1016): web defaults + how host grants switch entries on.
 * Read by the renderer through apps/sheets/src/renderer/capabilities.ts `cap()`; key list and
 * what each hides: that file's header and docs/web-modules/sheets-sidecar.md section 7.3.
 */
import type { Capabilities } from '../../docs/protocol/types'
import { MODULE_WEB_CAPABILITIES } from '../../docs/bridge/module-bridge'
import { aiHostGrants } from '../shared/ai/web-ai'
import type { SheetsCapability } from '../../../apps/sheets/src/renderer/capabilities'
import type { SheetsEngineTransport } from './engine/transport'

export type SheetsCapabilities = Record<SheetsCapability, boolean> & { platform: 'web' }

/** `saveChrome` has no default: unset reads as on, and only the host's init.chrome turns it off */
export function sheetsWebCapabilities(
  transport: Pick<SheetsEngineTransport, 'kind' | 'features'>,
): Readonly<Omit<SheetsCapabilities, 'platform' | 'saveChrome'>> {
  return Object.freeze({
    ...(MODULE_WEB_CAPABILITIES as Record<
      'ai' | 'open' | 'recents' | 'autoSave' | 'viewOnlyChip',
      boolean
    >),
    // one announcement per state: the status bar says it once, the ribbon row does not repeat it
    // and the AI run states stay in the AI panel
    statusEcho: false,
    // AI family: off until the host grants it (sheetsHostGrants, CONTRACT C16); the cloud tools also
    // need the server's tool switch (modules/shared/ai/web-ai.ts applyCloud)
    webSearch: false,
    imageSearch: false,
    imageGeneration: false,
    // the earlier AI panel until the host grants the document Mind
    mindDocument: false,
    // the AI members that write local files / rename a desktop file stay hidden whatever the host
    // grants: the bridge answers them with typed "unavailable" results (bridge.ts)
    createDocument: false,
    autoRename: false,
    // chat attachments need a web attachment store this frame does not have (the attach button
    // would do nothing)
    attachments: false,
    billing: false,
    // desktop-only inputs and stores
    screenshot: false,
    // the renderer's 30 s recovery tick feeds web draft recovery (C18: encrypted IndexedDB copy,
    // never a save); the desktop recovery dialog stays unused (bridge.ts onRecoveryPrompt)
    recoveryCopy: true,
    // granted by the host on `init` (see sheetsHostGrants)
    save: false,
    saveAs: false,
    print: false,
    exportPdf: false,
    exportHtml: false,
    // browser download
    exportCsv: true,
    // the browser prints a whole job in one dialog; nothing joins parts
    splitExport: false,
    // the engine (GO-D3 = C, CONTRACT C11)
    xlsxEngine: transport.kind !== 'unavailable',
    xlsImport: transport.kind !== 'unavailable' && transport.features.xlsImport,
    pivotRefresh: transport.kind !== 'unavailable' && transport.features.pivotRefresh,
    // hidden on the web whatever the engine supports (C11)
    recalcFallback: false,
    mergeWorkbooks: false,
    // the open password lives in the Electron main (officecrypto-tool); the web engine reports
    // encrypted workbooks as unopenable, so Review > Change Password never applies
    workbookPassword: false,
  })
}

/** effective (frame ∩ host) protocol capabilities -> the renderer keys they turn on */
export function sheetsHostGrants(
  granted: Capabilities | undefined,
): Pick<
  SheetsCapabilities,
  | 'open'
  | 'recents'
  | 'save'
  | 'saveAs'
  | 'print'
  | 'exportPdf'
  | 'exportHtml'
  | 'ai'
  | 'webSearch'
  | 'imageSearch'
  | 'imageGeneration'
  | 'mindDocument'
> & { uniworkAi: boolean } {
  const ai = aiHostGrants(granted)
  return {
    // `ai` family: the shared web AI bridge's mapping (the Grant formula: `ai` opens with the
    // UniWork AI grant, the only AI); each cloud tool needs the UniWork AI grant too
    ai: ai.ai!,
    uniworkAi: ai.uniworkAi!,
    webSearch: ai.webSearch!,
    imageSearch: ai.imageSearch!,
    imageGeneration: ai.imageGeneration!,
    // the panel opens with `ai`; this says which panel it is
    mindDocument: ai.ai === true && granted?.mindDocument === true,
    open: granted?.filePick === true,
    recents: granted?.recents === true,
    save: granted?.save === true,
    saveAs: granted?.saveAs === true,
    print: granted?.print === true,
    exportPdf: granted?.exportPdf === true,
    exportHtml: granted?.exportHtml === true,
  }
}
