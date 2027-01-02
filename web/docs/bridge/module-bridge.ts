/**
 * Bridge installer for the non-Docs genoffice modules (GO-B4/B5/B6, UNI-1014/1015/1016).
 *
 * Each web/modules/<module>/install.ts calls `installModuleBridge()` from its index.html BEFORE
 * the app's renderer entry, so the renderer finds its preload globals (window.pdfApi,
 * window.markdownApi, window.htmlApi, window.slidesApi + window.desktop, window.desktopApi)
 * and window.projectApi in place. It reuses the Docs bridge's generic pieces:
 *   ./frame-boot          protocol client (same origin, `module` in `ready`) + host theme/locale
 *   ./browser             theme/language (host-authoritative), print/download helpers, and
 *                         (on import) the window.open guard: http(s) only, no opener
 *   ./capability-object   one mutable capability object, host grants assigned on `init`
 *   ./safe-api            safe no-op Proxy: a member nobody implements never throws
 *   ./project-memory      in-memory projectApi (AI-only)
 *   modules/shared/ai     the web AI bridge (CONTRACT C16): every global with AI members gets them
 *                         from it while the host grants `uniworkAi`; without the grant they stay
 *                         the module's own "unavailable" stubs and every AI key stays false
 *
 * Every global starts with the shared members (`sharedMembers`: getTheme, onThemeChanged,
 * getLanguage, onLanguageChanged, and the autosave preference pinned off, CONTRACT C10) and then
 * the module's own members (later wins). The module workers replace the scaffold's members with real file APIs over the
 * protocol (`ctx.client.request('api.open', ...)`).
 */
import type { Capabilities, HostChromePart, OfficeModule } from '../protocol/types'
import browser from './browser'
import { createCapabilityObject } from './capability-object'
import { onFrameModal } from '../../modules/shared/frame-dialog'
import { applyPagesOnly } from '../../modules/shared/pages-only'
import { rememberRemoteVersion } from '../../modules/shared/conflict-dialog'
import { bindHostAppearance, createFrameClient, frameVersionFromDocument } from './frame-boot'
import type { FramePort } from './frame-port'
import { hostGrants } from './hide'
import { frameAiRun } from '../../modules/shared/ai-run'
import { projectApi } from './project-memory'
import { mergeModules, safeApi, type BridgeObject } from './safe-api'
import {
  AI_FRAME_CAPABILITIES,
  aiHostGrants,
  createWebAi,
  withWebAi,
} from '../../modules/shared/ai/web-ai'
import { FRAME_COMMENTS, frameCommentsClaim } from '../../modules/shared/discussion/claim'
import { mountFrameDiscussion, type DiscussionPort } from '../../modules/shared/discussion/mount'
import { installEscapeForwarder, isReadOnlyProfile } from './escape-forwarder'

export { installEscapeForwarder, isReadOnlyProfile }

/** what the installer hands each global's factory */
export interface ModuleBridgeContext {
  module: OfficeModule
  client: ModuleBridgePort
  /** the shared capability object (also set as `<capabilitiesOn>.capabilities`) */
  capabilities: Record<string, unknown>
}

/** the slice of the protocol client the module bridges use (structural, so tests can mock it) */
export type ModuleBridgePort = Pick<
  FramePort,
  | 'whenInitialized'
  | 'request'
  | 'handleOpen'
  | 'handleSave'
  | 'handleSaveAs'
  | 'handlePrint'
  | 'handleCloseCheck'
  | 'onFileRenamed'
  | 'onTheme'
  | 'onLanguage'
  | 'setDirty'
  | 'setTitle'
  | 'setModal'
  | 'onRemoteVersion'
  | 'onBlocked'
  | 'reportSaved'
  | 'reportAiRun'
  | 'reportMindOpened'
  | 'reportMindBusy'
  | 'reportMindMoved'
  | 'onMindPlace'
  | 'reportOpenRefused'
  | 'reportError'
  | 'getToken'
  | 'refreshToken'
  | 'handleDownload'
  | 'handleAiStart'
  | 'reportSizeWarning'
  | 'reportSaveBlocked'
  | 'reportLagDetected'
  | 'reportCloseRequested'
>

export interface ModuleBridgeSpec {
  module: Exclude<OfficeModule, 'docs'>
  /** what this frame build supports (sent in `ready`; effective = frame ∩ host grant) */
  frameCapabilities: Capabilities
  /**
   * the frame Discussion panel (S13) + the `comments` claim in `ready` (lane G8-11 D4): on only when
   * the frame covers every comments surface of the format (invariant 8). Default: FRAME_COMMENTS.
   */
  frameComments?: boolean
  /**
   * G8-13: what the frame Discussion panel does with a reveal it does not own. A module whose editor
   * serves anchored comments (S12) passes 'silent': the editor shows its own S15 line on a miss.
   * Default 'notice'.
   */
  discussionRevealMissing?: 'notice' | 'silent'
  /** window global name -> its members (merged over the appearance members) */
  globals: Record<string, (ctx: ModuleBridgeContext) => BridgeObject>
  /**
   * web capability defaults (desktop-only entries off) + how host grants turn entries on.
   * Default: MODULE_WEB_CAPABILITIES, grants as Docs (`open` <- filePick, `recents` <- recents).
   */
  capabilities?: {
    defaults: Readonly<Record<string, unknown>>
    grants?: (granted: Capabilities | undefined) => Record<string, unknown>
    /** which globals get `.capabilities` (default: every global) */
    on?: readonly string[]
  }
  /** test seam: an existing port instead of a new same-origin protocol client */
  client?: ModuleBridgePort
  /** test seam: where the globals go (default: window) */
  target?: Record<string, unknown>
}

export interface InstalledModuleBridge {
  client: ModuleBridgePort
  capabilities: Record<string, unknown>
  globals: Record<string, BridgeObject>
}

/**
 * What every module starts with on the web: AI hidden until the host grants `uniworkAi` (as Docs), File > Open / recents until
 * granted, and no autosave of any kind (CONTRACT C10: explicit user save only; the renderers'
 * autosave toggles, timers and crash-recovery copies are hidden behind these keys).
 */
export const MODULE_WEB_CAPABILITIES: Readonly<Record<string, unknown>> = Object.freeze({
  ai: false,
  // the host's own "Open in desktop app" action (A7): on only with the `desktopOpen` grant
  desktopOpen: false,
  open: false,
  recents: false,
  autoSave: false,
  autoSaveToDisk: false,
  // one announcement per state: the host header owns the save state (Unsaved / Saving / Saved /
  // Save could not be confirmed) and one host banner owns "view only", so the renderers hide their
  // own labels for both (ribbon-row status, status-bar chip, toast duplicates of the save state)
  saveStatus: false,
  viewOnlyChip: false,
})

/**
 * What every frame (Docs and the five modules) claims in `ready` on top of its own keys; each is
 * effective only with the host grant:
 *   - the web AI keys (CONTRACT C16; `uniworkAi` is the UniWork AI adapter's, effective with the host grant),
 *   - `desktopOpen`: the host's "Open in desktop app" flow for `app.open` (A7),
 *   - `download`: the host downloads the open bytes for `api.download` (X-02),
 *   - `sizeUi`: the host renders size warnings and save-blocked modals (SIZE-F1),
 *   - `aiStart`: the host hands a job to the AI panel (`ai.start`, UNI-2264); claimed exactly when
 *     `uniworkAi` is, since the job runs only on UniWork AI.
 */
export const FRAME_BASE_CAPABILITIES: Capabilities = Object.freeze({
  ...AI_FRAME_CAPABILITIES,
  desktopOpen: true,
  download: true,
  sizeUi: true,
  aiStart: AI_FRAME_CAPABILITIES.uniworkAi === true,
})

/** NO_AUTO_SAVE_DEFAULT of @genoffice/ui auto-save-pref.ts: autosave off, never set */
const NO_AUTO_SAVE = Object.freeze({ on: false, updatedAt: 0 })

/**
 * Members every module global starts with: what the renderers call at boot (main.tsx: theme and
 * language, host-authoritative) and the shared autosave preference, pinned off on the web (C10).
 */
export function sharedMembers(): BridgeObject {
  return {
    getTheme: browser.getTheme,
    onThemeChanged: browser.onThemeChanged,
    getLanguage: browser.getLanguage,
    onLanguageChanged: browser.onLanguageChanged,
    getAutoSaveDefault: async () => ({ ...NO_AUTO_SAVE }),
    onAutoSaveDefaultChanged: () => () => {},
  }
}

/**
 * the frames that draw a quick-access Save and a save label (`saveChrome`) the host can take over,
 * and that have a page-only view (`pages`, UNI-2923)
 */
const SAVE_CHROME_MODULES: readonly OfficeModule[] = ['docs', 'sheets', 'slides']

/**
 * `ready.hostChrome` (UNI-2918): `discussion` where the frame mounts its Discussion panel (its
 * comments switch), `save` where it draws save chrome the host can draw instead, `pages` where it
 * can show the document's pages alone (UNI-2923).
 */
export function frameHostChrome(module: OfficeModule, frameComments: boolean): HostChromePart[] {
  return [
    ...(frameComments ? (['discussion'] as const) : []),
    ...(SAVE_CHROME_MODULES.includes(module) ? (['save', 'pages'] as const) : []),
  ]
}

/** what a module frame claims in `ready`: the base keys, its own, and `comments` when its switch is on */
export function moduleFrameCapabilities(
  spec: Pick<ModuleBridgeSpec, 'module' | 'frameCapabilities' | 'frameComments'>,
): Capabilities {
  const on = spec.frameComments ?? FRAME_COMMENTS[spec.module]
  return { ...FRAME_BASE_CAPABILITIES, ...spec.frameCapabilities, ...frameCommentsClaim(on) }
}

export function installModuleBridge(spec: ModuleBridgeSpec): InstalledModuleBridge {
  const client: ModuleBridgePort =
    spec.client ??
    createFrameClient({
      module: spec.module,
      capabilities: moduleFrameCapabilities(spec),
      frameVersion: frameVersionFromDocument(),
      hostChrome: frameHostChrome(spec.module, spec.frameComments ?? FRAME_COMMENTS[spec.module]),
    })
  const grants = spec.capabilities?.grants ?? hostGrants
  const capabilities = createCapabilityObject<Record<string, unknown>>(
    { platform: 'web', ...(spec.capabilities?.defaults ?? MODULE_WEB_CAPABILITIES) },
    client,
    (granted) => ({
      ...aiHostGrants(granted),
      ...grants(granted),
      // every module frame can ask the host for its "Open in desktop app" flow (A7); the module's own
      // grants function does not have to know about it
      desktopOpen: granted?.desktopOpen === true,
    }),
  )
  bindHostAppearance(client)
  applyPagesOnly(client)
  // the frame's dialogs (save conflict, draft prompt…) tell the host so it inerts its own page and
  // holds its save watchdog; the conflict table learns who saved a revision from doc.remoteVersion
  onFrameModal((open) => client.setModal?.(open))
  client.onRemoteVersion?.(rememberRemoteVersion)
  // the AI turns of this frame: the host hears `aiRun`, the new-version bar waits for idle
  frameAiRun.bind((payload) => client.reportAiRun?.(payload))
  const ai = createWebAi({ port: client, capabilities, aiRun: frameAiRun, module: spec.module })
  client.handleAiStart?.((job) => ai.startHandoff(job))

  const ctx: ModuleBridgeContext = { module: spec.module, client, capabilities }
  const target = spec.target ?? (window as unknown as Record<string, unknown>)
  const capsOn = spec.capabilities?.on ?? Object.keys(spec.globals)
  const globals: Record<string, BridgeObject> = {}
  for (const [name, factory] of Object.entries(spec.globals)) {
    const merged = mergeModules([sharedMembers(), factory(ctx)])
    const api = 'aiStream' in merged || 'getAiSettings' in merged ? withWebAi(merged, ai) : merged
    if (capsOn.includes(name)) api.capabilities = capabilities
    globals[name] = safeApi(api)
    target[name] = globals[name]
  }
  if (!('projectApi' in spec.globals)) target.projectApi = projectApi
  target.__officeWebModule = spec.module
  if (typeof (target as unknown as Window).addEventListener === 'function') {
    installEscapeForwarder(target as unknown as Window, (reason) =>
      client.reportCloseRequested?.(reason),
    )
  }
  // the Discussion panel: mounted once the session is known, only for a bound, signed-in document
  if (spec.frameComments ?? FRAME_COMMENTS[spec.module]) {
    void mountFrameDiscussion(
      client as ModuleBridgePort & DiscussionPort,
      spec.discussionRevealMissing ? { revealMissing: spec.discussionRevealMissing } : {},
    )
  }
  return { client, capabilities, globals }
}
