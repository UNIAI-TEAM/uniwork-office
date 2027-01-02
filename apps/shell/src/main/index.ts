import './stdio-guard'
import { notePageOf, noteRenamed, openNativeNote, type NoteHost } from './uninote/view'
import { blankLeaving, workedOnShown } from './uniwork-docs/blank-leaving'
import { createHomeRequests } from './home-requests'
import { createInstallOnQuit } from './install-on-quit'
import { execSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { readFile as readFileAsync, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import {
  BrowserWindow,
  Menu,
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  powerMonitor,
  screen,
  session,
  shell,
  webContents,
} from 'electron'
import type { MenuItemConstructorOptions, NativeImage, WebContents } from 'electron'
import { atomicCopyFile, atomicWriteFile } from './atomic-write'
import { openTrash } from './trash'
import { tabStripOverlay } from './title-bar-overlay'
import { shellWindowBackground } from './window-background'
import { legalDocPath, openLegalDoc, type LegalDocEnv } from './legal-docs'
import { isDraftPreviewPath } from './uniwork-sync/sync-center'
import { applyUiScaleTo, applyUiScaleToAll, onUiScaleChanged, readUiScale } from './ui-scale'
import { uiScaleMenuItems, withViewMenu } from './ui-scale-menu'
import {
  devToolsAccelerator,
  editMenuAccelerators,
  fileMenuAccelerators,
  fullScreenAccelerator,
  interfaceScaleAccelerators,
  interfaceScaleAliasAccelerators,
  matchShellKey,
  shortcutPlatform,
} from './shell-shortcuts'
import menuDocxIcon1x from './assets/menu-docx.png?asset'
import menuDocxIcon2x from './assets/menu-docx@2x.png?asset'
import menuXlsxIcon1x from './assets/menu-xlsx.png?asset'
import menuXlsxIcon2x from './assets/menu-xlsx@2x.png?asset'
import menuPptxIcon1x from './assets/menu-pptx.png?asset'
import menuPptxIcon2x from './assets/menu-pptx@2x.png?asset'
import menuPdfIcon1x from './assets/menu-pdf.png?asset'
import menuPdfIcon2x from './assets/menu-pdf@2x.png?asset'
import menuMdIcon1x from './assets/menu-md.png?asset'
import menuMdIcon2x from './assets/menu-md@2x.png?asset'
import menuHtmlIcon1x from './assets/menu-html.png?asset'
import menuHtmlIcon2x from './assets/menu-html@2x.png?asset'
import menuHomeIcon1x from './assets/menu-home.png?asset'
import menuHomeIcon2x from './assets/menu-home@2x.png?asset'
import { createI18n, htmlLang, isLang, normalizeLang, setUiLang, type Lang } from '@genoffice/i18n'
import {
  EXCLUDED_FOLDERS_KEY,
  isUnderExcludedFolder,
  normalizeExcludedFolders,
  readExcludedFolders,
  DEFAULT_SAVE_DIR_KEY,
  DROP_OPEN_CHANNEL,
  USER_FILE_PATHS_SEEN_CHANNEL,
  canReadAttachment,
  rememberUserFiles,
  seenFilePaths,
  appMenuLabels,
  appMenuTemplate,
  contextMenuLabels,
  convertedDocumentFor,
  forgetConvertedDocument,
  editMenuTemplate,
  installContextMenu,
  installNavigationGuard,
  isUsableSaveDir,
  peekDefaultSaveDir,
  HEADLESS_EXIT,
  formatHeadlessEnvelope,
  headlessExitCode,
  parseHeadlessExportArgv,
  setHeadlessMode,
  type HeadlessArgvParse,
  showOpenDialogWithMemory,
  showSaveDialogWithMemory,
  tileWindows,
  windowMenuTemplate,
  aboutMenuItem,
  checkUpdatesMenuItem,
  setSettingsInvoker,
  setUpdateCheckInvoker,
  settingsMenuItem,
  toggleDevToolsItem,
  installRendererProtocol,
  uniquePathIn,
  isHiddenExport,
  isHiddenExportPath,
} from '@genoffice/electron-utils'
import {
  readAppSettings,
  writeAppSetting,
  writeAppSettings,
  writeAppSettingThen,
} from './app-settings'
import { OPEN_DOCUMENTS_FILE, clearOpenDocuments, publishOpenDocuments } from './open-documents'
import {
  LAST_SESSION_DOCUMENTS_KEY,
  LAST_SESSION_ATTEMPTS_KEY,
  RESTORE_LAST_SESSION_KEY,
  createLastSessionFilterDeps,
  createSessionSnapshotRecorder,
  beginLastSessionRestore,
  releaseLastSessionAfterLoad,
  openLaunchSequence,
  restoreLastSessionEnabled,
  type LastSessionFilterDeps,
} from './last-session'
import { startControlServer, type ControlServer } from './control-server'
import { controlHandler } from './control-handlers'
import { cliLinkStatus, healCliLinks, installCliLinkOnRequest, recordCliLauncher } from './cli-link'
import { createDefaultAppService, execFileRunner } from './default-app'
import { registerIntegrationsIpc } from './integrations-ipc'
import { registerUserSkillsIpc } from './user-skills-ipc'
import { handleDroppedFiles } from './dropped-files'
import {
  handleOfficeLaunchUrl,
  liveBridgeSessionForPath,
  persistUniWorkApiOriginFromEnv,
  saveActivePathToUniWork,
} from './office-bridge-host'
import {
  bindAuthCallbackEvents,
  configureUniworkAccount,
  createAuthCallbackRouter,
  registerAccountIpc,
  routeAuthCallbackUrl,
  setUniworkAiFlagListener,
  startUniworkAccount,
  trackUniworkActivity,
  startUniworkAiChat,
  startUniworkCloud,
  stopUniworkAccount,
  onUniworkAccountStatus,
  uniworkAccountDisplayName,
  uniworkSessionIdentity,
  authorizedRequest,
  uniworkAccount,
  uniworkCloud,
  uniworkDeploymentProfile,
} from './uniwork-auth'
import {
  applySpellcheckDictionaryDownloadGate,
  configureStartupHostResolver,
  createUniworkDocs,
  type UniworkDocsHandle,
} from './uniwork-docs/wiring'
import { watchEditorLoads } from './uniwork-docs/editor-load-hook'
import { createFolderUploadWiring } from './uniwork-docs/folder-upload/wire'
import { DEFAULT_DOCUMENT_LIMITS } from './uniwork-docs/limits'
import { offlineTabMenuItem, unpinTabDocument } from './uniwork-sync/offline-library/menu'
import type { OfflineLibraryApi } from './uniwork-sync/offline-library/api'
import { registerUniworkWork } from './uniwork-work/wiring'
import { registerUniworkDrive } from './uniwork-drive/wiring'
import { NEVER_READ_CAPABILITIES } from './uniwork-sync/capability/cache'
import { refuseLockedOpenPath } from './uniwork-docs/service'
import {
  COMMENT_AUTHOR_CHANGED_CHANNEL,
  UNIWORK_DOC_STATE_CHANGED_CHANNEL,
  createCommentAuthorResolver,
  installUniworkModuleSeams,
  watchCommentAuthorChanges,
} from './uniwork-docs/modules'
import { createModuleSaveRequester } from './uniwork-docs/module-save'
import { createSourceSaveHint } from './uniwork-docs/source-view'
import { saveTabToUniWork } from './uniwork-docs/first-save-open'
import { mergeEditorStates, startEditorStatePoll } from './uniwork-docs/editor-state-poll'
import { createActiveDocRefresh } from './uniwork-docs/active-doc-refresh'
import { withViewVersionTitle } from './uniwork-docs/view-title'
import { IPC_CHANNELS as SHEETS_IPC_CHANNELS } from '../../../sheets/src/shared/ipc-channels'
import { isAgentIntentUrl, parseAgentIntentUrl } from './agent-intent-host'
import { extractLaunchUrlFromArgv, isOfficeAppUrl, parseOfficeAppUrl } from '@uniwork/office-bridge'
import { OFFICE_APP_KINDS } from '@uniwork/office-bridge-contracts'
import {
  createAgentIntent,
  resolveAgentIntentFromText,
  type AgentIntent,
} from '@uniwork/practice-core'
import { ProjectStore } from '@genoffice/project-store'
import { collectLaunchPaths } from './launch-paths'

import {
  buildDocsMenu,
  configureDocsRuntime,
  docsFileRenamed,
  forgetDocsDiskState,
  readRecentFiles,
  readStarredFiles,
  readStarredGroupMap,
  readStarredGroups,
  recordRecentFile as recordRecentFileRaw,
  removeRecentFiles,
  removeStarredFiles,
  addStarredFiles,
  replaceRecentFile,
  registerAiIpc,
  registerProjectIpc,
  setStarredGroup,
  toggleStarredFile,
  registerDocsIpc,
  exportDocsHeadless,
  setDocsExtraFileMenuItems,
  setDocsMenuGate,
  notifyDocsDetachedCount,
  setDocsShellHooks,
  createAiDocument,
  projectFilePaths,
  projectFileRenamed,
  projectForgetFiles,
  setDocsHostWindowHook,
  setDocsShellWindow,
  setDocsFileSavedHook,
  setDocsFileOpenedHook,
  setDocsLegacyOpenHook,
  setSessionPathResolver,
  setUniworkAiHost,
  defaultSaveDir,
  authorizeMcpDocWrite,
  recoveryCopyMtime as docsRecoveryCopyMtime,
} from '../../../docs/src/main/docs-main'
import { blankXlsxBuffer } from '@genoffice/xlsx-gateway/gateway/csv-import-xlsx'
import { blankPdfBuffer } from '../../../pdf/src/main/blank-pdf'
import { mergePdfBytes, splitPdfBytes } from '../../../pdf/src/main/save-pdf'
import {
  applyMcpSettings,
  clearMcpLogs,
  configureMcpRuntime,
  getMcpRecentLogs,
  mcpLogFilePath,
  mcpStatus,
  revealMcpLogFile,
  startMcpFromSettings,
  stopMcpSync,
  type McpSettings,
} from './mcp/app-mcp'
import { createCliRunner } from './mcp/cli-runner'
import { DEFAULT_MCP_PORT } from './mcp/mcp-server'
import { createDocsControl, installDocsBridge } from './mcp/docs-bridge'
import { createSlidesControl } from './mcp/slides-bridge'
import { createSheetsControl, installSheetsBridge } from './mcp/sheets-bridge'
import { createOpenDocumentsControl, createOpenTargetResolver } from './mcp/open-documents-bridge'
import {
  configureSheetsRuntime,
  exportSheetsPdfHeadless,
  hasActiveQueuedWorkbook,
  installSheetsMenu,
  markSheetsShuttingDown,
  resolveSheetsSessionPath,
  discardSheetsRecovery,
  markSheetsUnsavedNew,
  markSheetsUntitledPath,
  pendingUnsavedNewRecoveries,
  unmarkSheetsUnsavedNew,
  sheetsSuggestedPathTaken,
  authorizeMcpSheetWrite,
  sendSheetsMenuAction,
  sheetsFileRenamed,
  setSheetsActivateTabHook,
  setSheetsCloseTabHook,
  setSheetsExtraFileMenuItems,
  setSheetsHostWindowHook,
  setSheetsShellWindow,
  setSheetsLegacyOpenHook,
  setSheetsWorkbookOpenedHook,
  setSheetsWorkbookSavedAsHook,
  startSheetsCaptureServer,
  stopSheetsSidecar,
  recoveryCopyMtime as sheetsRecoveryCopyMtime,
} from '../../../sheets/src/main/sheets-main'
import { setDelimitedImportLimit } from '../../../sheets/src/main/csv-import-limit'
import {
  configureSlidesRuntime,
  discardSlidesRecovery,
  exportSlidesPdfHeadless,
  installSlidesMenu,
  isSlidesAudienceWebContents,
  noteSlidesRewrite,
  forgetSlidesRecentFile,
  readSlidesRecentFiles,
  replaceSlidesRecentFile,
  setSlidesCloseTabHook,
  setSlidesExtraFileMenuItems,
  setSlidesFileMovedHook,
  setSlidesOpenedHook,
  setSlidesSavedAsHook,
  setSlidesLegacyOpenHook,
  setSlidesHostWindowHook,
  setSlidesShellWindow,
  setSlidesShowBleed,
  slidesFileRenamed,
  recoveryCopyMtime as slidesRecoveryCopyMtime,
} from '../../../slides/src/main/slides-main'
import {
  configurePdfRuntime,
  flushPdfSave,
  markPdfUntitledPath,
  pdfFileRenamed,
  pdfIsDirty,
  requestPdfSaveAs,
  sendPdfPrintRequest,
  setPdfRenamedHook,
  setPdfRedactionSavedHook,
  setPdfSaveAsInFlight,
  setPdfSaveAsRequestedHook,
  pdfCarriesOldVersions,
} from '../../../pdf/src/main/pdf-main'
import { PDF_CHANNELS, type PdfConvertFormat } from '../../../pdf/src/shared/ipc'
import { pdfTextExportStrings } from '../../../pdf/src/renderer/i18n/strings-text-export'
import { exportPdfDocxAsText, pdfConvertTarget } from './pdf-convert/text-export'
import {
  cancelActivePdfConvert,
  formatPdfConvertErrorDetail,
  killAllPdfConvertJobs,
  runPdfConvertExportFlow,
} from './pdf-convert/convert-host'
import { convertPdfFileToDocxLocalWithPrompt } from './pdf2docx-local'
import { convertPdfFileToPptxLocalWithPrompt } from './pdf2pptx-local'
import { convertPdfFileToXlsxLocalWithPrompt } from './pdf2xlsx-local'
import {
  closePdfPasswordDialog,
  pdfPasswordWindowContents,
  promptPdfPassword,
  registerPdfPasswordIpc,
} from './pdf-password-dialog'
import { holdUpdateWindow, registerUpdateIpc, updateWindowContents } from './update-window'
import {
  configureMarkdownRuntime,
  exportMarkdownPdfHeadless,
  markdownDiscardPendingAssets,
  markdownFileRenamed,
  markdownReadText,
  markdownSaveToPath,
  requestMarkdownSave,
  sendMarkdownExportRequest,
  sendMarkdownPrintRequest,
  setMarkdownDocxExportedHook,
  setMarkdownFileSavedHook,
} from '../../../markdown/src/main/markdown-main'
import {
  configureHtmlRuntime,
  exportHtmlHeadless,
  htmlDiscardPendingAssets,
  htmlFileRenamed,
  htmlReadText,
  htmlSaveToPath,
  registerPrivilegedSchemes,
  requestHtmlSave,
  sendHtmlExportRequest,
  sendHtmlPrintRequest,
  setHtmlDocxExportPrepareHook,
  setHtmlDocxExportedHook,
  setHtmlFileSavedHook,
  setHtmlPresentHooks,
  setHtmlProvisionalTitleHook,
} from '../../../html/src/main/html-main'
import type {
  AutoSaveDefault,
  FolderListing,
  FolderRoot,
  MoveConflictPolicy,
  MoveResult,
  NewFileOpts,
  RecentEntry,
  RecentPage,
  RenameResult,
  DocTheme,
  UiTheme,
  FileSearchPage,
  FileSearchQuery,
} from '../shared/home-api'
import { CSV_IMPORT_LIMIT_CHOICES_MB, HOME_CHANNELS } from '../shared/home-api'
import { UNIWORK_DOC_CHANNELS } from '../shared/home-api'
import { OPEN_DIALOG_EXTENSIONS, extensionsForFilter } from '../shared/open-extensions'
import { isAllowedWbKey, type WbKvMap } from './workbench-db'
import { ACTIVE_WORKSPACE_STORE_KEY } from './uniwork-askuni/service'
import { WorkbenchAccounts, loadWorkbenchSnapshot } from './workbench-accounts'
import { exportWorkbenchBackup, importWorkbenchBackup } from './workbench-backup'
import { csvImportLimitMb } from './csv-import-limit'
import {
  normalizeAiPanelPrefs,
  sameAiPanelPrefs,
  type AiPanelPrefs,
} from '@genoffice/ui/ai-panel-prefs'
import {
  MEASUREMENT_UNIT_CHANNELS,
  defaultMeasurementUnit,
  isMeasurementUnit,
  measurementUnitForRegion,
  type MeasurementUnitState,
} from '@genoffice/ui/measurement'
import type { TabKind } from '../shared/tabs-api'
import { TABS_CHANNELS } from '../shared/tabs-api'
import { showErrorDialog } from './error-dialog'
import { flushPdfForExport } from './pdf-flush'
import { startRendererWatchdog } from './renderer-watchdog'
import { handleRendererGone, isUnexpectedGone, reopenPathFor } from './renderer-gone'
import { createTaskLimitProbe, TASK_LIMIT_SAMPLE_MS } from './task-limit'
import {
  capStatPaths,
  enrichWithUniwork,
  pageRecentPaths,
  pageStarredPaths,
  type RecentUniworkLookup,
  statPathEntriesAsync,
} from './recent-files'
import { isMoveSource, isUserVisibleFile, type FileTargetSources } from './file-targets'
import {
  DOCX_RE,
  HTML_RE,
  PDF_RE,
  PPTX_RE,
  TEXT_RE,
  XLSX_RE,
  editorMayOpenPath,
  renameStaysInApp,
} from './app-routing'
import { isSameFile, pdfSaveAsTarget, isValidRawRenameName } from './rename-validation'
import { version as libreOfficeVersion } from '../../build/libreoffice-manifest.json'
import {
  convertLegacyFile,
  type ConvertLegacyOptions,
  disposeLegacyConverter,
  killAllActiveLegacyConversions,
  localImportFormatForPath,
} from './legacy-converter'
import {
  createCloudLegacyConverter,
  createLegacyOpener,
  createWorkerOdfFallbackEngine,
  convertOdsWithSidecar,
  legacyProgressDetailKey,
} from './legacy-open'
import { createLegacyImportPrefs, registerLegacyImportSettings } from './legacy-import-prefs'
import { createLegacyProgress } from './legacy-progress'
import type { CloudLegacyConvertInput } from './uniwork-docs/legacy-cloud-open'
import { tLegacyOpen } from './legacy-open-strings'
import {
  FolderWatcher,
  createFolder,
  describeRoot,
  isInsideRoot,
  pathsUnder,
  listFolder,
  movePathsInto,
  rebasePath,
  renameFolder,
  uniqueNameIn,
  type FolderErrors,
} from './folder-tree'
import { PendingProjects, type PendingProject, type PendingProjectKind } from './pending-project'
import { createBlankTxtFile } from './new-txt-file'
import {
  FOLDER_ROOTS_KEY,
  describeExtraRoot,
  readExtraRoots,
  withExtraRoot,
  withoutExtraRoot,
} from './folder-roots'
import extractWorkerPath from './file-index/extract-worker?modulePath'
import { FileIndexer } from './file-index/indexer'
import { FileIndexStore } from './file-index/store'
import { runHeadlessExport, type HeadlessExporters } from './headless-export'
import { isVersionRequest } from './version-flag'
import { clearAiRun, isAiRunning, registerAiRunIpc } from './ai-run-registry'
import { broadcastUniworkAiFlag, registerUniworkAiFlagIpc } from './uniwork-ai-flag'
import { canonicalPath, TabManager } from './tab-manager'
import {
  tabMenuTemplate,
  type TabMenuActions,
  type TabMenuStringKey,
  isProgramFile,
} from './tab-menu'
import { tTabMenu } from './tab-menu-strings'
import { createTabHoverCard, type TabHoverCard } from './tab-hover-card'
import { parseCollapsedIds, tabListGroups, type TabListEntry } from './tab-list-menu'
import { tabStripHeight } from '../shared/tab-drag-geometry'
import { parseHoverCardRequest } from '../shared/tab-hover-card'
import { tabFolderLabels } from '../shared/tab-names'
import { runTabDocumentAction, type TabDocumentAction } from './tab-document-actions'
import { duplicateDocumentFile } from './tab-duplicate'
import { closeTabsInOrder, createRecentlyClosedTracker } from './tab-lifecycle'
import { createIpcSenderGuard, trustedUrlRules } from './ipc-sender-guard'
import { reloadPathTarget } from './reload-view'
import { listDeskDrafts } from './desk-drafts'
import { runDeskTool } from './desk-tools'
import {
  installShellWindowBoundsPersistence,
  readShellWindowState,
  restoreWindowsNormalSize,
  SHELL_WINDOW_DEFAULT_HEIGHT,
  SHELL_WINDOW_DEFAULT_WIDTH,
  SHELL_WINDOW_MIN_HEIGHT,
  SHELL_WINDOW_MIN_WIDTH,
} from './window-bounds'
import { installShellCloseGuard } from './window-close-guard'
import { scrubFileSearchSetting } from './app-settings-scrub'
import { aiPanelPrefsFromSettings, aiPanelPrefsToSettings } from './app-settings-ai-panel'
import { openShellSettingsView } from './settings-view'
import {
  beginEditLockWillQuit,
  finishEditLockWillQuit,
  quitAgainAfterWillQuit,
} from './uniwork-docs/edit-lock-quit'
import {
  activateDetached,
  closeDetachedByPath,
  closeDetachedByPathNow,
  confirmCloseDetachedByPath,
  closeDetachedViewNow,
  closeDetachedWithoutPrompt,
  createDetachedEditorWindow,
  describeDetached,
  detachedFilePaths,
  detachedOpenDocuments,
  detachedEditorStates,
  detachedRenameFile,
  detachedSetFileFor,
  detachedWebContentsFor,
  detachedRetitleFile,
  detachedDocKeys,
  detachedFilePathFor,
  detachedShownBy,
  captureDetachedQuitPaths,
  setDetachedTitleDecorator,
  detachedSetTitleFor,
  focusDetachedByDocKey,
  detachedWindowsOf,
  holdDocking,
  releaseDetachedOf,
  detachedWindowForWebContents,
  dockBandFor,
  dragTornWindow,
  endTornDrag,
  findDetachedTabByPath,
  focusDetachedByPath,
  focusedDetachedKind,
  focusedDetachedTab,
  isDetachedEditorWindow,
  isDetachedTabId,
  isDetachedWebContents,
  isTearingOff,
  setDetachedChangedListener,
  setDetachedClosedListener,
  setDetachedQuitVetoedListener,
  setDockHost,
  takeTornTab,
} from './detached-windows'
import {
  applyUpdateChannel,
  backgroundCheckSupported,
  checkForUpdatesNow,
  getPinnedUpdateChannel,
  initAutoUpdater,
} from './updater'
import { isUpdateChannel, type UpdateChannel } from '../shared/update-api'

/**
 * UniWork Office unified shell: ONE Electron app, ONE BrowserWindow, hosting the
 * docs and sheets modules as WebContentsView tabs behind a WPS-style tab
 * strip. The shell owns the lifecycle — single-instance lock, file-
 * association routing by extension, and per-active-tab menu switching.
 * Renderers load from each module's build output (apps/docs/out,
 * apps/sheets/out), so build those before running the shell.
 */

// ANY unpacked run (`npm run shell`, `npm run dev`, `npx electron .`) must not
// share the installed app's userData or single-instance lock — otherwise a dev
// run silently quits and forwards its argv to the running installed UniWork Office.
// GENOFFICE_USER_DATA: test drivers point this at a scratch dir so an
// automated instance can run alongside the dev instance (separate lock).
if (!app.isPackaged) {
  // A development build is a differently signed binary under the installed app's
  // name, so both would share one keychain item and macOS would ask for the
  // password. Dev and test runs use Chromium's mock keychain instead; what they
  // encrypt with safeStorage the installed app cannot read, and the other way round.
  if (process.platform === 'darwin') app.commandLine.appendSwitch('use-mock-keychain')
  if (process.env.GENOFFICE_USER_DATA) {
    app.setPath('userData', process.env.GENOFFICE_USER_DATA)
  } else {
    // The dev profile used to live in "UniWork Office Dev"; the space breaks
    // unquoted shell expansions, rsync targets and .desktop Exec= lines, and
    // XDG config entries are single tokens (#1817). "UniWork-Office-Dev" keeps
    // the UniWork product name of the packaged profile. The old directory
    // moves once — it sits on the same volume as appData, so the rename is
    // atomic, and a concurrent dev instance keeps its open file handles.
    const appData = app.getPath('appData')
    const devDir = join(appData, 'UniWork-Office-Dev')
    const oldDevDir = join(appData, 'UniWork Office Dev')
    if (existsSync(oldDevDir) && !existsSync(devDir)) {
      try {
        renameSync(oldDevDir, devDir)
      } catch {
        // another dev instance is mid-migration or holds the directory:
        // continuing with a fresh profile beats failing the launch
      }
    }
    app.setPath('userData', devDir)
  }
}

/**
 * `--headless-export <file> --to <format> --out <path> [--json]`: one document, no
 * window, one stdout line, then exit. Parsed at module scope so the dock icon
 * is gone before the app can bounce it and so every editor module sees the
 * headless flag before it registers anything.
 */
const headlessArgv = parseHeadlessExportArgv(process.argv)
if (headlessArgv.kind !== 'none') {
  setHeadlessMode(true)
  app.dock?.hide()
}

// `--version`: print and exit before anything else starts (no window, no instance lock)
if (isVersionRequest(process.argv)) {
  try {
    writeSync(
      1,
      `${app.getVersion()}
`,
    )
  } catch {
    // a closed stdout must not turn --version into a launch
  }
  process.exit(0)
}

// The product rename from "AI Office" to UniWork Office changed the userData path; migrate old user data once
if (app.isPackaged) {
  const oldDir = join(app.getPath('appData'), 'AI Office')
  const newDir = app.getPath('userData')
  const newEmpty = !existsSync(newDir) || readdirSync(newDir).length === 0
  if (newEmpty && existsSync(oldDir)) cpSync(oldDir, newDir, { recursive: true })
}

// module build outputs: packaged builds carry them as extraResources
// (resources/modules/*, resources/native/*); dev/unpacked resolves them
// relative to apps/shell in the monorepo layout.
const SIDECAR_EXE = process.platform === 'win32' ? 'xlsx-sidecar.exe' : 'xlsx-sidecar'
const APPS_ROOT = join(app.getAppPath(), '..')
const DOCS_OUT = app.isPackaged
  ? join(process.resourcesPath, 'modules', 'docs')
  : join(APPS_ROOT, 'docs', 'out')
const SHEETS_OUT = app.isPackaged
  ? join(process.resourcesPath, 'modules', 'sheets')
  : join(APPS_ROOT, 'sheets', 'out')
const SLIDES_OUT = app.isPackaged
  ? join(process.resourcesPath, 'modules', 'slides')
  : join(APPS_ROOT, 'slides', 'out')
const PDF_OUT = app.isPackaged
  ? join(process.resourcesPath, 'modules', 'pdf')
  : join(APPS_ROOT, 'pdf', 'out')
const MARKDOWN_OUT = app.isPackaged
  ? join(process.resourcesPath, 'modules', 'markdown')
  : join(APPS_ROOT, 'markdown', 'out')
const HTML_OUT = app.isPackaged
  ? join(process.resourcesPath, 'modules', 'html')
  : join(APPS_ROOT, 'html', 'out')
const SIDECAR_BIN = app.isPackaged
  ? join(process.resourcesPath, 'native', SIDECAR_EXE)
  : join(APPS_ROOT, 'sheets', 'native', 'xlsx-engine', 'target', 'release', SIDECAR_EXE)

configureDocsRuntime({
  preloadPath: join(DOCS_OUT, 'preload', 'index.js'),
  rendererUrl: process.env.DOCS_RENDERER_URL,
  rendererFile: join(DOCS_OUT, 'renderer', 'index.html'),
})
configureSheetsRuntime({
  preloadPath: join(SHEETS_OUT, 'preload', 'index.js'),
  rendererUrl: process.env.SHEETS_RENDERER_URL,
  rendererFile: join(SHEETS_OUT, 'renderer', 'index.html'),
  sidecarPath: SIDECAR_BIN,
  openGeneratedPath: (path) => openGeneratedDocument(path),
  // The sheets AI's create_document (docx/pdf/md) funnels into the docs-owned
  // creation flow, like the pdf app below.
  createDocument: createAiDocument,
})
configureSlidesRuntime({
  preloadPath: join(SLIDES_OUT, 'preload', 'index.js'),
  rendererDevUrl: process.env.SLIDES_RENDERER_URL,
  rendererFilePath: join(SLIDES_OUT, 'renderer', 'index.html'),
  openGeneratedPath: (path) => openGeneratedDocument(path),
})
configurePdfRuntime({
  preloadPath: join(PDF_OUT, 'preload', 'index.js'),
  rendererUrl: process.env.PDF_RENDERER_URL,
  rendererFile: join(PDF_OUT, 'renderer', 'index.html'),
  openGeneratedPath: (path) => openGeneratedDocument(path),
  createDocument: createAiDocument,
})
configureMarkdownRuntime({
  preloadPath: join(MARKDOWN_OUT, 'preload', 'index.js'),
  rendererUrl: process.env.MARKDOWN_RENDERER_URL,
  rendererFile: join(MARKDOWN_OUT, 'renderer', 'index.html'),
  openGeneratedPath: (path) => openGeneratedDocument(path),
})
configureHtmlRuntime({
  preloadPath: join(HTML_OUT, 'preload', 'index.js'),
  rendererUrl: process.env.HTML_RENDERER_URL,
  rendererFile: join(HTML_OUT, 'renderer', 'index.html'),
  openGeneratedPath: (path) => openGeneratedDocument(path),
})
// privileged-scheme registration is only legal before app ready
registerPrivilegedSchemes()

// ---- UI language ----
// Persisted in userData/app-settings.json so the editor modules can read the
// same file when they pick up i18n later. GENOFFICE_LANG overrides for tests.

const APP_SETTINGS_PATH = () => join(app.getPath('userData'), 'app-settings.json')
const OPEN_DOCUMENTS_PATH = () => join(app.getPath('userData'), OPEN_DOCUMENTS_FILE)
/** only the instance holding the single-instance lock may write or remove the registry */
let ownsOpenDocumentsRegistry = false
const publishOpenDocumentsIfOwner = (paths: readonly string[]) => {
  if (ownsOpenDocumentsRegistry) publishOpenDocuments(OPEN_DOCUMENTS_PATH(), paths)
}

/** every open file: the shell's tabs plus the detached editor windows */
function publishAllOpenDocuments(): void {
  publishOpenDocumentsIfOwner([...(tabManager?.openFilePaths() ?? []), ...detachedFilePaths()])
}
setDetachedChangedListener(() => {
  publishAllOpenDocuments()
  notifyDocsDetachedCount(detachedWindowsOf('docs').length)
})

let uiLang: Lang | null = null

function currentLang(): Lang {
  if (uiLang) return uiLang
  if (process.env.GENOFFICE_LANG) {
    uiLang = normalizeLang(process.env.GENOFFICE_LANG)
    setUiLang(uiLang)
    return uiLang
  }
  const saved = readAppSettings(APP_SETTINGS_PATH()).language
  if (isLang(saved)) uiLang = saved
  uiLang ??= normalizeLang(app.getLocale())
  setUiLang(uiLang)
  return uiLang
}

function persistLang(lang: Lang): void {
  // write first: app-settings.json can be unwritable, and a language committed to
  // memory before the write survives only until the next launch
  writeAppSettingThen(APP_SETTINGS_PATH(), 'language', lang, (persisted) => {
    uiLang = persisted
    setUiLang(persisted)
  })
}

let cachedUpdateChannel: UpdateChannel | null = null

function currentUpdateChannel(): UpdateChannel {
  if (cachedUpdateChannel) return cachedUpdateChannel
  const saved = readAppSettings(APP_SETTINGS_PATH()).updateChannel
  cachedUpdateChannel = isUpdateChannel(saved) ? saved : 'stable'
  return cachedUpdateChannel
}

let cachedAutoUpdateCheck: boolean | null = null

function autoUpdateCheckEnabled(): boolean {
  cachedAutoUpdateCheck ??= readAppSettings(APP_SETTINGS_PATH()).autoUpdateCheck !== false
  return cachedAutoUpdateCheck
}

let cachedTheme: UiTheme | null = null

function currentTheme(): UiTheme {
  if (cachedTheme) return cachedTheme
  const saved = readAppSettings(APP_SETTINGS_PATH()).theme
  cachedTheme = saved === 'light' || saved === 'dark' ? saved : 'system'
  return cachedTheme
}

let cachedDocTheme: DocTheme | null = null

function currentDocTheme(): DocTheme {
  if (cachedDocTheme) return cachedDocTheme
  const saved = readAppSettings(APP_SETTINGS_PATH()).documentTheme
  cachedDocTheme = saved === 'light' || saved === 'dark' ? saved : 'follow'
  return cachedDocTheme
}

/**
 * The ceiling a delimited import (a .csv/.tsv opened as a workbook) may reach,
 * in MB. The editors take it through setDelimitedImportLimit, so the value the
 * user picks applies to the next file they open.
 */
function currentCsvImportLimitMb(): number {
  return csvImportLimitMb(readAppSettings(APP_SETTINGS_PATH()))
}

/** "Stay on Home when opening a document" (#2990); off unless turned on */
let cachedStayOnHome: boolean | undefined
function stayOnHomeEnabled(): boolean {
  return (cachedStayOnHome ??= readAppSettings(APP_SETTINGS_PATH()).stayOnHomeWhenOpening === true)
}

let cachedTabSleep: boolean | undefined
function tabSleepEnabled(): boolean {
  return (cachedTabSleep ??= readAppSettings(APP_SETTINGS_PATH()).tabSleepEnabled !== false)
}

let cachedAutoSaveDefault: AutoSaveDefault | null = null

function currentAutoSaveDefault(): AutoSaveDefault {
  if (cachedAutoSaveDefault) return cachedAutoSaveDefault
  const saved = readAppSettings(APP_SETTINGS_PATH())
  const updatedAt = saved.autoSaveDefaultUpdatedAt
  cachedAutoSaveDefault = {
    on: saved.autoSaveDefault === true,
    updatedAt: typeof updatedAt === 'number' && updatedAt > 0 ? updatedAt : 0,
  }
  return cachedAutoSaveDefault
}

/** MCP server settings (persisted in userData/app-settings.json; default off). */
function currentMcpSettings(): McpSettings {
  const saved = readAppSettings(APP_SETTINGS_PATH())
  const port = saved.mcpPort
  return {
    enabled: saved.mcpEnabled === true,
    port:
      typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65536
        ? port
        : DEFAULT_MCP_PORT,
    background: saved.mcpBackground === true,
    logging: saved.mcpLogging === true,
  }
}

let cachedAiPanelPrefs: AiPanelPrefs | null = null
function currentAiPanelPrefs(): AiPanelPrefs {
  if (cachedAiPanelPrefs) return cachedAiPanelPrefs
  const saved = readAppSettings(APP_SETTINGS_PATH())
  cachedAiPanelPrefs = aiPanelPrefsFromSettings(saved)
  return cachedAiPanelPrefs
}

// ---- first-run onboarding ----

const tMain = createI18n({
  zh: {
    dlgAddFolderRoot: '添加文件夹到首页',
    watchdogTitle: '文档占用资源过高',
    watchdogBody:
      '“{title}” 已持续数分钟占用大量内存或 CPU（内存 {memory} MB，CPU {cpu}%）。可以继续等待，或关闭这个文档（有未保存的改动会先询问是否保存）。诊断信息已记录。', // public-hygiene: allow
    watchdogWait: '继续等待',
    watchdogClose: '关闭文档',
    watchdogIgnore: '本次不再提醒',
    watchdogSharedTitle: '多个文档占用资源过高',
    watchdogSharedBody:
      '此窗口中的 {count} 个文档共用同一个渲染进程，已持续数分钟占用大量内存或 CPU（合计内存 {memory} MB，CPU {cpu}%）。可以继续等待，或关闭其中任意一个（有未保存的改动会先询问是否保存）。诊断信息已记录。', // public-hygiene: allow
    watchdogCloseNamed: '关闭“{title}”',
    rendererGoneTitle: '文档意外停止',
    rendererGoneBody:
      '“{title}” 意外关闭（{reason}）。很大的文档可能需要比这台电脑剩余更多的内存。', // public-hygiene: allow
    rendererGoneTaskLimit:
      '“{title}” 意外关闭（{reason}）。系统拒绝为 UniWork Office 启动新线程，因为已达到任务数上限 {limit}。这个上限由系统或启动 UniWork Office 的程序设置（cgroup pids.max / systemd TasksMax），并不是内存不足。在调高上限或关闭其他文档之前，重新打开还会失败。诊断信息已记录。', // public-hygiene: allow
    rendererGoneRetry: '可以重新打开再试，或关闭它。',
    rendererGoneRecorded: '诊断信息已记录。',
    rendererGoneReopen: '重新打开',
    errFolderRootUnusable: '无法读取所选文件夹',
    menuFile: '文件',
    menuSectionNew: '新建',
    menuOpenInNewWindow: '在新窗口中打开',
    uwOfflinePin: '设为可离线使用',
    uwOfflineUnpin: '移除离线副本',
    uwOfflineUnpinConfirm: '下载的副本将从这台电脑上删除。草稿和排队中的保存会保留。',
    uwOfflineUnpinShort: '取消固定',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: '未命名表格',
    untitledDoc: '未命名文档',
    untitledDeck: '未命名演示文稿',
    untitledMarkdown: '未命名 Markdown',
    untitledHtml: '未命名 HTML',
    untitledPdf: '未命名 PDF',
    untitledTxt: '未命名文本',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: '纯文本',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: '导出为 PDF…',
    menuExportImages: '导出为图片…',
    menuExportHtml: '导出为单文件 HTML…',
    menuOpenInDocs: '转换为 Docs 文档并打开',
    menuPrint: '打印…',
    menuOpen: '打开…',
    menuSave: '保存',
    menuSaveAs: '另存为…',
    menuClose: '关闭',
    menuEdit: '编辑',
    menuView: '视图',
    menuUiZoomIn: '界面放大',
    menuUiZoomOut: '界面缩小',
    menuUiZoomReset: '界面缩放重置为 100%',
    menuWindow: '窗口',
    menuHome: '首页',
    backToHome: '返回首页',
    saveToUniWork: '保存到 UniWork',
    uwOpening: '正在从 UniWork 打开…',
    uwSaving: '正在保存到 UniWork…',
    uwSavedVersion: '已保存为 v{version}',
    uwSaveFailed: '保存到 UniWork 失败',
    uwVersionConflict: '已有更新版本。本地文件已保留。',
    uwAccessDenied: '访问权限已移除。本地文件已保留。',
    uwSessionExpired: 'UniWork 会话已过期。',
    uwUnsupported: 'UniWork 无法打开此文件类型。',
    dlgOpenTitle: '打开文件',
    filterSupported: '支持的文件',
    filterWord: 'Word 文档',
    filterExcel: 'Excel 工作簿',
    filterPpt: 'PowerPoint 演示文稿',
    filterMarkdown: '文本文件 (Markdown, TXT, JSON)',
    filterHtml: 'HTML 文档',
    filterPdf: 'PDF 文档',
    errBadArgs: '参数无效',
    errBadName: '文件名不合法',
    errBadExtension: '这个扩展名不受支持，改了文件就打不开了',
    errMissing: '文件不存在',
    errExists: '同名文件已存在',
    errRenameFailed: '重命名失败',
    errPdfSaveAsFailed: '另存为 PDF 失败',
    menuTabsNotShown: '未显示的标签',
    errNewTabFailed: '新建文档失败',
    errDuplicateFailed: '复制文件失败',
    errUnsupportedExt: '暂不支持 .{ext} 类型',
    copySuffix: '副本',
    menuHelp: '帮助',
    thirdPartyNotices: '第三方软件声明',
    menuExportDocx: '导出为 Word…',
    btnCancel: '取消',
    pdfDocxFailedMsg: '导出为 Word 失败',
    pdfDocxBusyMsg: '正在转换中，请等待当前导出完成。',
    menuExportPptx: '导出为 PPT…',
    pdfPptxFailedMsg: '导出为 PPT 失败',
    pdfPptxBusyMsg: '正在转换中，请等待当前导出完成。',
    pdfPptxLocalScannedDetail: '本地转换已按图片保真导出各页，幻灯片中的文字不可编辑。',
    menuExportXlsx: '导出为 Excel…',
    pdfXlsxFailedMsg: '导出为 Excel 失败',
    pdfXlsxBusyMsg: '正在转换中，请等待当前导出完成。',
    pdfXlsxLocalScannedDetail: '扫描页无法转换为单元格，对应工作表中已写入提示行。',
    pdfXlsxLocalSkippedMsg: '部分页面未转换为单元格',
    pdfXlsxLocalSkippedDetail: '第 {pages} 页无法转换为单元格，对应工作表中已写入提示行。',
    pdfDocxLocalScannedMsg: '检测到扫描件',
    pdfDocxLocalScannedDetail: '本地转换已按图片保真导出各页，未能识别出可编辑的文本。',
    pdfDocxLocalDegradedMsg: '部分页面已按图片导出',
    pdfDocxLocalDegradedDetail: '第 {pages} 页版面无法可靠重建，已按整页图片保真导出。',
    pdfDocxLocalOcrMsg: '扫描页已转换为可编辑文本',
    pdfDocxLocalOcrDetail:
      '第 {pages} 页为扫描件，已通过本地 OCR 识别为可编辑文字，建议校对识别结果。',
    pdfDocxLocalEncryptedDetail: '此 PDF 已加密，未提供正确的密码，无法转换。',
    pdfDocxLocalUnsupportedEncDetail: '该文件使用证书加密或不支持的加密方式，无法转换。',
    pdfPwdTitle: '输入密码',
    pdfPwdPrompt: '此 PDF 已加密，请输入打开密码：',
    pdfPwdRetryPrompt: '密码不正确，请重试。',
    pdfPwdOk: '确定',
    pdfPwdVerifying: '正在验证密码…',
    pdfPwdLabel: '密码',
    pdfPwdPlaceholder: '输入打开密码',
    pdfPwdShow: '显示密码',
    pdfPwdHide: '隐藏密码',
    pdfDocxLocalCorruptDetail: '文件已损坏或不是有效的 PDF，无法转换。',
    pdfDocxLocalCrashedDetail: '转换进程意外停止，请重试。',
    dlgPickSaveDir: '选择默认保存位置',
    errSaveDirUnusable: '所选文件夹不可写，无法用作默认保存位置',
    uwSourceViewSaveHint: '此文件仅供查看 — 更改不会被保存。',
    uwSourceViewCopyHint: '如需副本，请在文档列表中使用“下载”。',
  },
  en: {
    dlgAddFolderRoot: 'Add Folder to Home',
    watchdogTitle: 'Document is using too many resources',
    watchdogBody:
      '"{title}" has been using a lot of memory or CPU for several minutes ({memory} MB, {cpu}% CPU). You can keep waiting, or close the document (you will be asked to save unsaved changes first). Diagnostics have been recorded.',
    watchdogWait: 'Keep Waiting',
    watchdogClose: 'Close Document',
    watchdogIgnore: "Don't Remind Again",
    watchdogSharedTitle: 'Documents are using too many resources',
    watchdogSharedBody:
      'The {count} documents in this window share one renderer, which has been using a lot of memory or CPU for several minutes ({memory} MB, {cpu}% CPU in total). You can keep waiting, or close any one of them (you will be asked to save unsaved changes first). Diagnostics have been recorded.',
    watchdogCloseNamed: 'Close “{title}”',
    rendererGoneTitle: 'A document stopped unexpectedly',
    rendererGoneBody:
      '“{title}” closed unexpectedly ({reason}). A very large document can need more memory than this computer has free.',
    rendererGoneTaskLimit:
      '“{title}” closed unexpectedly ({reason}). The system refused to start new threads for UniWork Office because a task limit of {limit} was reached. This limit is set on the system or by the program that launched UniWork Office (cgroup pids.max / systemd TasksMax); the computer is not short of memory. Reopening will fail again until the limit is raised or other documents are closed. Diagnostics have been recorded.',
    rendererGoneRetry: 'Reopen it to try again, or close it.',
    rendererGoneRecorded: 'Diagnostics have been recorded.',
    rendererGoneReopen: 'Reopen',
    errFolderRootUnusable: 'The selected folder cannot be read',
    menuFile: 'File',
    menuSectionNew: 'New',
    menuView: 'View',
    menuUiZoomIn: 'Interface Zoom In',
    menuUiZoomOut: 'Interface Zoom Out',
    menuUiZoomReset: 'Reset Interface Zoom',
    menuOpenInNewWindow: 'Open in New Window',
    uwOfflinePin: 'Make available offline',
    uwOfflineUnpin: 'Remove offline copy',
    uwOfflineUnpinConfirm:
      'The downloaded copy will be removed from this computer. Drafts and queued saves are kept.',
    uwOfflineUnpinShort: 'Unpin',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Untitled Spreadsheet',
    untitledDoc: 'Untitled Document',
    untitledDeck: 'Untitled Presentation',
    untitledMarkdown: 'Untitled Markdown',
    untitledHtml: 'Untitled HTML',
    untitledPdf: 'Untitled PDF',
    untitledTxt: 'Untitled text',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Plain text',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Export as PDF…',
    menuExportImages: 'Export as Images…',
    menuExportHtml: 'Export as Single-File HTML…',
    menuOpenInDocs: 'Convert and Open in Docs',
    menuPrint: 'Print…',
    menuOpen: 'Open…',
    menuSave: 'Save',
    menuSaveAs: 'Save As…',
    menuClose: 'Close',
    menuEdit: 'Edit',
    menuWindow: 'Window',
    menuHome: 'Home',
    backToHome: 'Back to Home',
    saveToUniWork: 'Save to UniWork',
    uwOpening: 'Opening from UniWork…',
    uwSaving: 'Saving to UniWork…',
    uwSavedVersion: 'Saved as v{version}',
    uwSaveFailed: 'Save to UniWork failed',
    uwVersionConflict: 'A newer version exists. Your local file was kept.',
    uwAccessDenied: 'Access to this Work Product was removed. Your local file was kept.',
    uwSessionExpired: 'The UniWork session expired.',
    uwUnsupported: 'This file type cannot be opened from UniWork.',
    dlgOpenTitle: 'Open File',
    filterSupported: 'Supported Files',
    filterWord: 'Word Documents',
    filterExcel: 'Excel Workbooks',
    filterPpt: 'PowerPoint Presentations',
    filterMarkdown: 'Text Files (Markdown, TXT, JSON)',
    filterHtml: 'HTML Documents',
    filterPdf: 'PDF Documents',
    errBadArgs: 'Invalid arguments',
    errBadName: 'Invalid file name',
    errBadExtension: 'That extension is not supported, and the file would no longer open',
    errMissing: 'File not found',
    errExists: 'A file with that name already exists',
    errRenameFailed: 'Rename failed',
    errPdfSaveAsFailed: 'Could not save the PDF copy',
    menuTabsNotShown: 'Tabs not shown',
    errNewTabFailed: 'Could not create the new document',
    errDuplicateFailed: 'Could not duplicate the file',
    errUnsupportedExt: '.{ext} files are not supported',
    copySuffix: 'copy',
    menuHelp: 'Help',
    thirdPartyNotices: 'Third-Party Notices',
    menuExportDocx: 'Export as Word…',
    btnCancel: 'Cancel',
    pdfDocxFailedMsg: 'Export as Word failed',
    pdfDocxBusyMsg: 'A Word export is already in progress. Please wait for it to finish.',
    menuExportPptx: 'Export as PowerPoint…',
    pdfPptxFailedMsg: 'Export as PowerPoint failed',
    pdfPptxBusyMsg: 'An export is already in progress. Please wait for it to finish.',
    pdfPptxLocalScannedDetail:
      'Each page was exported as a full-page image; the text on the slides is not editable.',
    menuExportXlsx: 'Export as Excel…',
    pdfXlsxFailedMsg: 'Export as Excel failed',
    pdfXlsxBusyMsg: 'An export is already in progress. Please wait for it to finish.',
    pdfXlsxLocalScannedDetail:
      "Scanned pages cannot be converted to cells; each page's worksheet carries a notice row instead.",
    pdfXlsxLocalSkippedMsg: 'Some pages were not converted to cells',
    pdfXlsxLocalSkippedDetail:
      'Pages {pages} could not be converted to cells; their worksheets carry a notice row instead.',
    pdfDocxLocalScannedMsg: 'Scanned document detected',
    pdfDocxLocalScannedDetail:
      'The pages were exported as images to preserve their appearance; no editable text could be recognized.',
    pdfDocxLocalDegradedMsg: 'Some pages were exported as images',
    pdfDocxLocalDegradedDetail:
      'Page(s) {pages} could not be reliably reconstructed and were exported as full-page images.',
    pdfDocxLocalOcrMsg: 'Scanned pages converted to editable text',
    pdfDocxLocalOcrDetail:
      'Page(s) {pages} were scans; their text was recovered with on-device OCR. Please proofread the result.',
    pdfDocxLocalEncryptedDetail:
      'This PDF is encrypted and could not be opened without the correct password.',
    pdfDocxLocalUnsupportedEncDetail:
      'This PDF uses certificate-based or otherwise unsupported encryption and cannot be converted.',
    pdfPwdTitle: 'Enter Password',
    pdfPwdPrompt: 'This PDF is encrypted. Enter the password to open it:',
    pdfPwdRetryPrompt: 'Incorrect password. Please try again.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Verifying password…',
    pdfPwdLabel: 'Password',
    pdfPwdPlaceholder: 'Enter the open password',
    pdfPwdShow: 'Show password',
    pdfPwdHide: 'Hide password',
    pdfDocxLocalCorruptDetail: 'The file is damaged or not a valid PDF and cannot be converted.',
    pdfDocxLocalCrashedDetail: 'The conversion process stopped unexpectedly. Please try again.',
    dlgPickSaveDir: 'Choose Default Save Location',
    errSaveDirUnusable:
      'The selected folder is not writable and cannot be used as the default save location',
    uwSourceViewSaveHint: "This file is view only — changes aren't saved.",
    uwSourceViewCopyHint: 'To get a copy, use Download in the Documents list.',
  },
  hu: {
    dlgAddFolderRoot: 'Mappa hozzáadása a kezdőképernyőhöz',
    watchdogTitle: 'A dokumentum túl sok erőforrást használ',
    watchdogBody:
      'A(z) „{title}” már több perce jelentős memória- vagy CPU-használatot mutat ({memory} MB, {cpu}% CPU). Várhatsz tovább, vagy bezárhatod a dokumentumot (a bezárás előtt megkérdezzük az elmentetlen módosítások mentését). A diagnosztikai adatok rögzítésre kerültek.',
    watchdogWait: 'Várakozás folytatása',
    watchdogClose: 'Dokumentum bezárása',
    watchdogIgnore: 'Ne emlékeztessen többé',
    watchdogSharedTitle: 'A dokumentumok túl sok erőforrást használnak',
    watchdogSharedBody:
      'Az ablakban lévő {count} dokumentum ugyanazt a renderelőt használja, amely már több perce jelentős memória- vagy CPU-használatot mutat (összesen {memory} MB, {cpu}% CPU). Várhatsz tovább, vagy bezárhatod bármelyiket (a bezárás előtt megkérdezzük az elmentetlen módosítások mentését). A diagnosztikai adatok rögzítésre kerültek.',
    watchdogCloseNamed: '„{title}” bezárása',
    rendererGoneTitle: 'Egy dokumentum váratlanul leállt',
    rendererGoneBody:
      '„{title}” váratlanul bezárult ({reason}). Egy nagyon nagy dokumentumnak több memória kellhet, mint amennyi ezen a gépen szabad.',
    rendererGoneTaskLimit:
      '„{title}” váratlanul bezárult ({reason}). A rendszer nem engedett új szálakat indítani a UniWork Office számára, mert elérte a {limit} feladatos korlátot. Ezt a korlátot a rendszer vagy a UniWork Office-t indító program állítja be (cgroup pids.max / systemd TasksMax); a gépen nem a memória fogyott el. Az újranyitás mindaddig sikertelen lesz, amíg a korlátot meg nem emelik, vagy más dokumentumokat be nem zárnak. A diagnosztikai adatok rögzítve.',
    rendererGoneRetry: 'Nyissa meg újra, vagy zárja be.',
    rendererGoneRecorded: 'A diagnosztikai adatok rögzítve.',
    rendererGoneReopen: 'Újranyitás',
    errFolderRootUnusable: 'A kijelölt mappa nem olvasható',
    menuFile: 'Fájl',
    menuSectionNew: 'Új',
    menuView: 'Nézet',
    menuUiZoomIn: 'Felület nagyítása',
    menuUiZoomOut: 'Felület kicsinyítése',
    menuUiZoomReset: 'Felületi nagyítás visszaállítása',
    menuOpenInNewWindow: 'Megnyitás új ablakban',
    uwOfflinePin: 'Elérhetővé tétel offline használatra',
    uwOfflineUnpin: 'Offline példány eltávolítása',
    uwOfflineUnpinConfirm:
      'A letöltött példány törlődik erről a gépről. A piszkozatok és a mentésre váró módosítások megmaradnak.',
    uwOfflineUnpinShort: 'Rögzítés feloldása',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Névtelen táblázat',
    untitledDoc: 'Névtelen dokumentum',
    untitledDeck: 'Névtelen bemutató',
    untitledMarkdown: 'Névtelen Markdown',
    untitledHtml: 'Névtelen HTML',
    untitledPdf: 'Névtelen PDF',
    untitledTxt: 'Névtelen szöveg',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Egyszerű szöveg',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Exportálás PDF-ként…',
    menuExportImages: 'Exportálás képként…',
    menuExportHtml: 'Exportálás egyetlen HTML-fájlként…',
    menuOpenInDocs: 'Átalakítás és megnyitás a Docsban',
    menuPrint: 'Nyomtatás…',
    menuOpen: 'Megnyitás…',
    menuSave: 'Mentés',
    menuSaveAs: 'Mentés másként…',
    menuClose: 'Bezárás',
    menuEdit: 'Szerkesztés',
    menuWindow: 'Ablak',
    menuHome: 'Kezdőképernyő',
    backToHome: 'Vissza a kezdőképernyőre',
    saveToUniWork: 'Mentés a UniWorkbe',
    uwOpening: 'Megnyitás a UniWorkből…',
    uwSaving: 'Mentés a UniWorkbe…',
    uwSavedVersion: 'Mentve: v{version}',
    uwSaveFailed: 'Nem sikerült a UniWorkbe menteni',
    uwVersionConflict: 'Újabb verzió érhető el. A helyi fájl megmaradt.',
    uwAccessDenied: 'A munkadokumentumhoz való hozzáférése megszűnt. A helyi fájl megmaradt.',
    uwSessionExpired: 'A UniWork-munkamenet lejárt.',
    uwUnsupported: 'Ez a fájltípus nem nyitható meg a UniWorkből.',
    dlgOpenTitle: 'Fájl megnyitása',
    filterSupported: 'Támogatott fájlok',
    filterWord: 'Word-dokumentumok',
    filterExcel: 'Excel-munkafüzetek',
    filterPpt: 'PowerPoint-bemutatók',
    filterMarkdown: 'Szöveges fájlok (Markdown, TXT, JSON)',
    filterHtml: 'HTML-dokumentumok',
    filterPdf: 'PDF-dokumentumok',
    errBadArgs: 'Érvénytelen argumentumok',
    errBadName: 'Érvénytelen fájlnév',
    errBadExtension: 'Ez a kiterjesztés nem támogatott, és a fájl a továbbiakban nem nyílna meg',
    errMissing: 'A fájl nem található',
    errExists: 'Már létezik ilyen nevű fájl',
    errRenameFailed: 'Az átnevezés nem sikerült',
    errPdfSaveAsFailed: 'Nem sikerült menteni a PDF-másolatot',
    menuTabsNotShown: 'Nem látható lapok',
    errNewTabFailed: 'Nem sikerült létrehozni az új dokumentumot',
    errDuplicateFailed: 'Nem sikerült másolatot készíteni a fájlról',
    errUnsupportedExt: 'A .{ext} kiterjesztésű fájlok nem támogatottak',
    copySuffix: 'másolat',
    menuHelp: 'Súgó',
    thirdPartyNotices: 'Harmadik felek közleményei',
    menuExportDocx: 'Exportálás Word formátumba…',
    btnCancel: 'Mégse',
    pdfDocxFailedMsg: 'Nem sikerült az exportálás Word formátumba',
    pdfDocxBusyMsg: 'Már folyamatban van egy Word-exportálás. Várj, amíg befejeződik.',
    menuExportPptx: 'Exportálás PowerPoint formátumba…',
    pdfPptxFailedMsg: 'Nem sikerült az exportálás PowerPoint formátumba',
    pdfPptxBusyMsg: 'Már folyamatban van egy exportálás. Várj, amíg befejeződik.',
    pdfPptxLocalScannedDetail:
      'Minden oldal teljes oldalas képként lett exportálva; a diákon lévő szöveg nem szerkeszthető.',
    menuExportXlsx: 'Exportálás Excel formátumba…',
    pdfXlsxFailedMsg: 'Nem sikerült az exportálás Excel formátumba',
    pdfXlsxBusyMsg: 'Már folyamatban van egy exportálás. Várj, amíg befejeződik.',
    pdfXlsxLocalScannedDetail:
      'A beolvasott oldalak nem alakíthatók cellákká; helyettük minden oldal munkalapján egy figyelmeztető sor szerepel.',
    pdfXlsxLocalSkippedMsg: 'Néhány oldalt nem sikerült cellákká alakítani',
    pdfXlsxLocalSkippedDetail:
      'Ezeket az oldalakat nem sikerült cellákká alakítani: {pages}; helyettük a munkalapjaikon egy figyelmeztető sor szerepel.',
    pdfDocxLocalScannedMsg: 'Beolvasott dokumentum észlelve',
    pdfDocxLocalScannedDetail:
      'Az oldalakat a megjelenésük megőrzése érdekében képként exportáltuk; szerkeszthető szöveg nem volt felismerhető.',
    pdfDocxLocalDegradedMsg: 'Néhány oldal képként lett exportálva',
    pdfDocxLocalDegradedDetail:
      'Ezeket az oldalakat nem sikerült megbízhatóan rekonstruálni: {pages}; teljes oldalas képként lettek exportálva.',
    pdfDocxLocalOcrMsg: 'Beolvasott oldalak szerkeszthető szöveggé alakítva',
    pdfDocxLocalOcrDetail:
      'Ezek az oldalak beolvasottak voltak: {pages}; a szövegüket az eszközön végzett OCR-rel sikerült helyreállítani. Ellenőrizd az eredményt.',
    pdfDocxLocalEncryptedDetail:
      'Ez a PDF titkosított, és a helyes jelszó nélkül nem nyitható meg.',
    pdfDocxLocalUnsupportedEncDetail:
      'Ez a PDF tanúsítványalapú vagy más módon nem támogatott titkosítást használ, ezért nem alakítható át.',
    pdfPwdTitle: 'Jelszó megadása',
    pdfPwdPrompt: 'Ez a PDF titkosított. A megnyitáshoz add meg a jelszót:',
    pdfPwdRetryPrompt: 'Hibás jelszó. Próbáld újra.',
    pdfPwdOk: 'Rendben',
    pdfPwdVerifying: 'Jelszó ellenőrzése…',
    pdfPwdLabel: 'Jelszó',
    pdfPwdPlaceholder: 'Add meg a megnyitási jelszót',
    pdfPwdShow: 'Jelszó megjelenítése',
    pdfPwdHide: 'Jelszó elrejtése',
    pdfDocxLocalCorruptDetail: 'A fájl sérült, vagy nem érvényes PDF, ezért nem alakítható át.',
    pdfDocxLocalCrashedDetail: 'Az átalakítás váratlanul leállt. Próbálja újra.',
    dlgPickSaveDir: 'Alapértelmezett mentési hely kiválasztása',
    errSaveDirUnusable:
      'A kiválasztott mappa nem írható, ezért nem használható alapértelmezett mentési helyként',
    uwSourceViewSaveHint: 'Ez a fájl csak olvasható. A módosítások nem lesznek mentve.',
    uwSourceViewCopyHint:
      'Másolat készítéséhez válassza a Letöltés lehetőséget a dokumentumlistában.',
  },
  vi: {
    dlgAddFolderRoot: 'Thêm thư mục vào Trang chủ',
    watchdogTitle: 'Tài liệu đang dùng quá nhiều tài nguyên',
    watchdogBody:
      '"{title}" đã dùng nhiều bộ nhớ hoặc CPU trong vài phút ({memory} MB, {cpu}% CPU). Bạn có thể tiếp tục chờ hoặc đóng tài liệu này (sẽ hỏi lưu các thay đổi chưa lưu trước). Thông tin chẩn đoán đã được ghi lại.',
    watchdogWait: 'Tiếp tục chờ',
    watchdogClose: 'Đóng tài liệu',
    watchdogIgnore: 'Không nhắc lại nữa',
    watchdogSharedTitle: 'Nhiều tài liệu đang dùng quá nhiều tài nguyên',
    watchdogSharedBody:
      '{count} tài liệu trong cửa sổ này chạy chung một tiến trình, và tiến trình đó đã dùng nhiều bộ nhớ hoặc CPU trong vài phút (tổng {memory} MB, {cpu}% CPU). Bạn có thể tiếp tục chờ hoặc đóng bất kỳ tài liệu nào trong số đó (sẽ hỏi lưu các thay đổi chưa lưu trước). Thông tin chẩn đoán đã được ghi lại.',
    watchdogCloseNamed: 'Đóng "{title}"',
    rendererGoneTitle: 'Tài liệu đã dừng đột ngột',
    rendererGoneBody:
      '“{title}” đã đóng đột ngột ({reason}). Một tài liệu rất lớn có thể cần nhiều bộ nhớ hơn mức máy tính này còn trống.',
    rendererGoneTaskLimit:
      '“{title}” đã đóng đột ngột ({reason}). Hệ thống từ chối khởi tạo luồng mới cho UniWork Office vì đã chạm giới hạn {limit} tác vụ. Giới hạn này do hệ thống hoặc chương trình khởi chạy UniWork Office đặt ra (cgroup pids.max / systemd TasksMax); máy tính không thiếu bộ nhớ. Mở lại sẽ tiếp tục thất bại cho đến khi nâng giới hạn hoặc đóng các tài liệu khác. Thông tin chẩn đoán đã được ghi lại.',
    rendererGoneRetry: 'Hãy mở lại để thử lần nữa hoặc đóng nó.',
    rendererGoneRecorded: 'Thông tin chẩn đoán đã được ghi lại.',
    rendererGoneReopen: 'Mở lại',
    errFolderRootUnusable: 'Không thể đọc thư mục đã chọn',
    menuFile: 'Tệp',
    menuSectionNew: 'Mới',
    menuOpenInNewWindow: 'Mở trong cửa sổ mới',
    uwOfflinePin: 'Lưu để dùng offline',
    uwOfflineUnpin: 'Bỏ dùng offline',
    uwOfflineUnpinConfirm:
      'Bản tải về sẽ được xóa khỏi máy này. Nháp và lần lưu đang chờ được giữ lại.',
    uwOfflineUnpinShort: 'Bỏ ghim',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Bảng tính chưa có tiêu đề',
    untitledDoc: 'Tài liệu chưa có tiêu đề',
    untitledDeck: 'Bản trình bày chưa có tiêu đề',
    untitledMarkdown: 'Markdown chưa có tiêu đề',
    untitledHtml: 'HTML chưa có tiêu đề',
    untitledPdf: 'PDF chưa có tiêu đề',
    untitledTxt: 'Văn bản chưa có tiêu đề',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Văn bản thuần',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Xuất dưới dạng PDF…',
    menuExportImages: 'Xuất dưới dạng hình ảnh…',
    menuExportHtml: 'Xuất dưới dạng HTML một tệp…',
    menuOpenInDocs: 'Chuyển đổi và mở trong Docs',
    menuPrint: 'In…',
    menuOpen: 'Mở…',
    menuSave: 'Lưu',
    menuSaveAs: 'Lưu dưới dạng…',
    menuClose: 'Đóng',
    menuEdit: 'Chỉnh sửa',
    menuView: 'Hiển thị',
    menuUiZoomIn: 'Phóng to giao diện',
    menuUiZoomOut: 'Thu nhỏ giao diện',
    menuUiZoomReset: 'Đặt lại mức phóng giao diện về 100%',
    menuWindow: 'Cửa sổ',
    menuHome: 'Trang chủ',
    backToHome: 'Quay lại Trang chủ',
    dlgOpenTitle: 'Mở tệp',
    filterSupported: 'Các tệp được hỗ trợ',
    filterWord: 'Tài liệu Word',
    filterExcel: 'Sổ làm việc Excel',
    filterPpt: 'Bản trình bày PowerPoint',
    filterMarkdown: 'Tệp văn bản (Markdown, TXT, JSON)',
    filterHtml: 'Tài liệu HTML',
    filterPdf: 'Tài liệu PDF',
    errBadArgs: 'Đối số không hợp lệ',
    errBadName: 'Tên tệp không hợp lệ',
    errBadExtension: 'Phần mở rộng đó không được hỗ trợ và tệp sẽ không còn mở được',
    errMissing: 'Không tìm thấy tệp',
    errExists: 'Một tệp có tên đó đã tồn tại',
    errRenameFailed: 'Đổi tên thất bại',
    errPdfSaveAsFailed: 'Không thể lưu bản sao PDF',
    menuTabsNotShown: 'Tab chưa hiển thị',
    errNewTabFailed: 'Không thể tạo tài liệu mới',
    errDuplicateFailed: 'Không thể nhân bản tệp',
    errUnsupportedExt: 'Tệp .{ext} không được hỗ trợ',
    copySuffix: 'bản sao',
    menuHelp: 'Trợ giúp',
    thirdPartyNotices: 'Thông báo của bên thứ ba',
    menuExportDocx: 'Xuất dưới dạng Word…',
    btnCancel: 'Hủy',
    pdfDocxFailedMsg: 'Xuất dưới dạng Word thất bại',
    pdfDocxBusyMsg: 'Một tác vụ xuất Word đang được tiến hành. Vui lòng đợi tác vụ hoàn tất.',
    menuExportPptx: 'Xuất dưới dạng PowerPoint…',
    pdfPptxFailedMsg: 'Xuất dưới dạng PowerPoint thất bại',
    pdfPptxBusyMsg: 'Một tác vụ xuất đang được tiến hành. Vui lòng đợi tác vụ hoàn tất.',
    pdfPptxLocalScannedDetail:
      'Mỗi trang đã được xuất dưới dạng hình ảnh toàn trang; văn bản trên các trang trình bày không thể chỉnh sửa.',
    menuExportXlsx: 'Xuất dưới dạng Excel…',
    pdfXlsxFailedMsg: 'Xuất dưới dạng Excel thất bại',
    pdfXlsxBusyMsg: 'Một tác vụ xuất đang được tiến hành. Vui lòng đợi tác vụ hoàn tất.',
    pdfXlsxLocalScannedDetail:
      'Các trang quét không thể chuyển đổi thành các ô; thay vào đó, trang tính của mỗi trang có một hàng thông báo.',
    pdfXlsxLocalSkippedMsg: 'Một số trang không được chuyển đổi thành ô',
    pdfXlsxLocalSkippedDetail:
      'Các trang {pages} không thể chuyển đổi thành ô; thay vào đó bảng tính của chúng có một hàng thông báo.',
    pdfDocxLocalScannedMsg: 'Phát hiện tài liệu quét',
    pdfDocxLocalScannedDetail:
      'Các trang được xuất dưới dạng hình ảnh để bảo toàn giao diện; không nhận dạng được văn bản có thể chỉnh sửa.',
    pdfDocxLocalDegradedMsg: 'Một số trang được xuất dưới dạng hình ảnh',
    pdfDocxLocalDegradedDetail:
      '(Các) trang {pages} không thể tái cấu trúc đáng tin cậy và đã được xuất dưới dạng hình ảnh toàn trang.',
    pdfDocxLocalOcrMsg: 'Các trang quét đã được chuyển đổi thành văn bản có thể chỉnh sửa',
    pdfDocxLocalOcrDetail:
      '(Các) trang {pages} là bản quét; văn bản của chúng đã được phục hồi bằng OCR trên thiết bị. Vui lòng kiểm tra lại kết quả.',
    pdfDocxLocalEncryptedDetail:
      'Tệp PDF này đã được mã hóa và không thể mở nếu không có mật khẩu chính xác.',
    pdfDocxLocalUnsupportedEncDetail:
      'Tệp PDF này sử dụng mã hóa dựa trên chứng thư số hoặc mã hóa không được hỗ trợ khác và không thể chuyển đổi.',
    pdfPwdTitle: 'Nhập mật khẩu',
    pdfPwdPrompt: 'Tệp PDF này đã được mã hóa. Nhập mật khẩu để mở:',
    pdfPwdRetryPrompt: 'Mật khẩu không chính xác. Vui lòng thử lại.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Đang xác minh mật khẩu…',
    pdfPwdLabel: 'Mật khẩu',
    pdfPwdPlaceholder: 'Nhập mật khẩu để mở',
    pdfPwdShow: 'Hiện mật khẩu',
    pdfPwdHide: 'Ẩn mật khẩu',
    pdfDocxLocalCorruptDetail:
      'Tệp bị hỏng hoặc không phải là tệp PDF hợp lệ và không thể chuyển đổi.',
    pdfDocxLocalCrashedDetail: 'Quá trình chuyển đổi đã dừng đột ngột. Vui lòng thử lại.',
    dlgPickSaveDir: 'Chọn vị trí lưu mặc định',
    errSaveDirUnusable: 'Thư mục đã chọn không thể ghi và không thể dùng làm vị trí lưu mặc định',
    saveToUniWork: 'Lưu vào UniWork',
    uwOpening: 'Đang mở từ UniWork…',
    uwSaving: 'Đang lưu vào UniWork…',
    uwSavedVersion: 'Đã lưu thành v{version}',
    uwSaveFailed: 'Lưu vào UniWork thất bại',
    uwVersionConflict: 'Đã có phiên bản mới hơn. Tệp trên máy của bạn được giữ lại.',
    uwAccessDenied: 'Quyền truy cập Work Product này đã bị gỡ. Tệp trên máy của bạn được giữ lại.',
    uwSessionExpired: 'Phiên UniWork đã hết hạn.',
    uwUnsupported: 'Không thể mở loại tệp này từ UniWork.',
    uwSourceViewSaveHint: 'Tệp này chỉ để xem — thay đổi không được lưu.',
    uwSourceViewCopyHint: 'Muốn có bản sao, dùng Tải xuống ở danh sách Tài liệu.',
  },
  ja: {
    dlgAddFolderRoot: 'フォルダーをホームに追加',
    watchdogTitle: 'ドキュメントのリソース使用量が過大です',
    watchdogBody:
      '「{title}」が数分間にわたり大量のメモリまたは CPU を使用しています（メモリ {memory} MB、CPU {cpu}%）。そのまま待つか、このドキュメントを閉じることができます（未保存の変更がある場合は保存を確認します）。診断情報を記録しました。',
    watchdogWait: '待つ',
    watchdogClose: 'ドキュメントを閉じる',
    watchdogIgnore: '今回は再通知しない',
    watchdogSharedTitle: '複数のドキュメントのリソース使用量が過大です',
    watchdogSharedBody:
      'このウィンドウの {count} 個のドキュメントが同じレンダラーを共有しており、数分間にわたり大量のメモリまたは CPU を使用しています（合計メモリ {memory} MB、CPU {cpu}%）。そのまま待つか、いずれかを閉じることができます（未保存の変更がある場合は保存を確認します）。診断情報を記録しました。',
    watchdogCloseNamed: '「{title}」を閉じる',
    rendererGoneTitle: 'ドキュメントが予期せず停止しました',
    rendererGoneBody:
      '「{title}」が予期せず閉じました（{reason}）。非常に大きなドキュメントは、このコンピューターの空きメモリより多くを必要とする場合があります。',
    rendererGoneTaskLimit:
      '「{title}」が予期せず閉じました（{reason}）。タスク数の上限 {limit} に達したため、システムが UniWork Office の新しいスレッドの開始を拒否しました。この上限はシステムまたは UniWork Office を起動したプログラムが設定したもので（cgroup pids.max / systemd TasksMax）、メモリ不足ではありません。上限を引き上げるか他のドキュメントを閉じるまで、開き直しても再び失敗します。診断情報を記録しました。',
    rendererGoneRetry: 'もう一度開くか、閉じてください。',
    rendererGoneRecorded: '診断情報を記録しました。',
    rendererGoneReopen: 'もう一度開く',
    errFolderRootUnusable: '選択したフォルダーを読み取れません',
    menuFile: 'ファイル',
    menuSectionNew: '新規作成',
    menuOpenInNewWindow: '新しいウィンドウで開く',
    uwOfflinePin: 'オフラインで使用可能にする',
    uwOfflineUnpin: 'オフラインコピーを削除',
    uwOfflineUnpinConfirm:
      'ダウンロードしたコピーはこのコンピューターから削除されます。下書きと保存待ちは保持されます。',
    uwOfflineUnpinShort: '固定を解除',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: '無題のスプレッドシート',
    untitledDoc: '無題のドキュメント',
    untitledDeck: '無題のプレゼンテーション',
    untitledMarkdown: '無題の Markdown',
    untitledHtml: '無題の HTML',
    untitledPdf: '無題の PDF',
    untitledTxt: '無題のテキスト',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'プレーンテキスト',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'PDF として書き出す…',
    menuExportImages: '画像としてエクスポート…',
    menuExportHtml: '単一ファイル HTML として書き出す…',
    menuOpenInDocs: 'Docs 文書に変換して開く',
    menuPrint: '印刷…',
    menuOpen: '開く…',
    menuSave: '保存',
    menuSaveAs: '名前を付けて保存…',
    menuClose: '閉じる',
    menuEdit: '編集',
    menuView: '表示',
    menuUiZoomIn: 'UI を拡大',
    menuUiZoomOut: 'UI を縮小',
    menuUiZoomReset: 'UI の拡大率を 100% にリセット',
    menuWindow: 'ウィンドウ',
    menuHome: 'ホーム',
    backToHome: 'ホームに戻る',
    saveToUniWork: 'UniWork に保存',
    uwOpening: 'UniWork から開いています…',
    uwSaving: 'UniWork に保存しています…',
    uwSavedVersion: 'v{version} として保存しました',
    uwSaveFailed: 'UniWork への保存に失敗しました',
    uwVersionConflict: '新しいバージョンがあります。ローカルファイルは保持されます。',
    uwAccessDenied: 'アクセス権が削除されました。ローカルファイルは保持されます。',
    uwSessionExpired: 'UniWork セッションの有効期限が切れました。',
    uwUnsupported: 'このファイル種類は UniWork から開けません。',
    dlgOpenTitle: 'ファイルを開く',
    filterSupported: '対応ファイル',
    filterWord: 'Word 文書',
    filterExcel: 'Excel ブック',
    filterPpt: 'PowerPoint プレゼンテーション',
    filterMarkdown: 'テキストファイル (Markdown, TXT, JSON)',
    filterHtml: 'HTML ドキュメント',
    filterPdf: 'PDF ドキュメント',
    errBadArgs: '引数が無効です',
    errBadName: 'ファイル名が無効です',
    errBadExtension: 'その拡張子はサポートされていないため、ファイルを開けなくなります',
    errMissing: 'ファイルが見つかりません',
    errExists: '同名のファイルが既に存在します',
    errRenameFailed: '名前の変更に失敗しました',
    errPdfSaveAsFailed: 'PDF のコピーを保存できませんでした',
    menuTabsNotShown: '表示されていないタブ',
    errNewTabFailed: '新規ドキュメントを作成できませんでした',
    errDuplicateFailed: 'ファイルを複製できませんでした',
    errUnsupportedExt: '.{ext} 形式には対応していません',
    copySuffix: 'コピー',
    menuHelp: 'ヘルプ',
    thirdPartyNotices: 'サードパーティソフトウェアに関する通知',
    menuExportDocx: 'Word として書き出す…',
    btnCancel: 'キャンセル',
    pdfDocxFailedMsg: 'Word への書き出しに失敗しました',
    pdfDocxBusyMsg: 'Word への書き出しが進行中です。完了までお待ちください。',
    menuExportPptx: 'PowerPoint として書き出す…',
    pdfPptxFailedMsg: 'PowerPoint への書き出しに失敗しました',
    pdfPptxBusyMsg: '変換が進行中です。現在の書き出しが完了するまでお待ちください。',
    pdfPptxLocalScannedDetail:
      '各ページは画像として書き出されたため、スライド内のテキストは編集できません。',
    menuExportXlsx: 'Excel として書き出す…',
    pdfXlsxFailedMsg: 'Excel への書き出しに失敗しました',
    pdfXlsxBusyMsg: '変換が進行中です。現在の書き出しが完了するまでお待ちください。',
    pdfXlsxLocalScannedDetail:
      'スキャンされたページはセルに変換できないため、各ページのワークシートに通知行を書き込みました。',
    pdfXlsxLocalSkippedMsg: '一部のページはセルに変換されませんでした',
    pdfXlsxLocalSkippedDetail:
      'ページ {pages} はセルに変換できなかったため、対応するワークシートに通知行を書き込みました。',
    pdfDocxLocalScannedMsg: 'スキャン文書を検出しました',
    pdfDocxLocalScannedDetail:
      '見た目を保つため各ページを画像として書き出しました。編集可能なテキストは認識できませんでした。',
    pdfDocxLocalDegradedMsg: '一部のページを画像として書き出しました',
    pdfDocxLocalDegradedDetail:
      'ページ {pages} はレイアウトを正確に再構築できなかったため、ページ全体を画像として書き出しました。',
    pdfDocxLocalOcrMsg: 'スキャンページを編集可能なテキストに変換しました',
    pdfDocxLocalOcrDetail:
      'ページ {pages} はスキャン画像のため、ローカル OCR でテキストを復元しました。内容の確認をおすすめします。',
    pdfDocxLocalEncryptedDetail:
      'このPDFは暗号化されており、正しいパスワードがないため変換できませんでした。',
    pdfDocxLocalUnsupportedEncDetail:
      'このPDFは証明書ベースまたは未対応の暗号化方式を使用しているため、変換できません。',
    pdfPwdTitle: 'パスワードを入力',
    pdfPwdPrompt: 'このPDFは暗号化されています。開くためのパスワードを入力してください：',
    pdfPwdRetryPrompt: 'パスワードが正しくありません。もう一度お試しください。',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'パスワードを確認しています…',
    pdfPwdLabel: 'パスワード',
    pdfPwdPlaceholder: '開くパスワードを入力',
    pdfPwdShow: 'パスワードを表示',
    pdfPwdHide: 'パスワードを非表示',
    pdfDocxLocalCorruptDetail: 'ファイルが破損しているか有効なPDFではないため、変換できません。',
    pdfDocxLocalCrashedDetail: '変換プロセスが予期せず停止しました。もう一度お試しください。',
    dlgPickSaveDir: '既定の保存先を選択',
    errSaveDirUnusable:
      '選択したフォルダーは書き込みできないため、既定の保存先として使用できません',
    uwSourceViewSaveHint: 'このファイルは閲覧専用です — 変更は保存されません。',
    uwSourceViewCopyHint:
      'コピーが必要な場合は、ドキュメント一覧の「ダウンロード」を使ってください。',
  },
  ko: {
    dlgAddFolderRoot: '홈에 폴더 추가',
    watchdogTitle: '문서가 리소스를 과도하게 사용하고 있습니다',
    watchdogBody:
      '"{title}"이(가) 몇 분 동안 많은 메모리 또는 CPU를 사용하고 있습니다(메모리 {memory} MB, CPU {cpu}%). 계속 기다리거나 이 문서를 닫을 수 있습니다(저장되지 않은 변경 사항이 있으면 먼저 저장 여부를 묻습니다). 진단 정보가 기록되었습니다.',
    watchdogWait: '계속 기다리기',
    watchdogClose: '문서 닫기',
    watchdogIgnore: '다시 알리지 않음',
    watchdogSharedTitle: '여러 문서가 리소스를 과도하게 사용하고 있습니다',
    watchdogSharedBody:
      '이 창의 문서 {count}개가 하나의 렌더러를 공유하며 몇 분 동안 많은 메모리 또는 CPU를 사용하고 있습니다(총 메모리 {memory} MB, CPU {cpu}%). 계속 기다리거나 원하는 문서를 닫을 수 있습니다(저장되지 않은 변경 사항이 있으면 먼저 저장 여부를 묻습니다). 진단 정보가 기록되었습니다.',
    watchdogCloseNamed: '"{title}" 닫기',
    rendererGoneTitle: '문서가 예기치 않게 중지됨',
    rendererGoneBody:
      '“{title}” 문서가 예기치 않게 닫혔습니다({reason}). 매우 큰 문서는 이 컴퓨터의 여유 메모리보다 많은 메모리가 필요할 수 있습니다.',
    rendererGoneTaskLimit:
      '“{title}” 문서가 예기치 않게 닫혔습니다({reason}). 작업 수 제한 {limit}에 도달하여 시스템이 UniWork Office의 새 스레드 시작을 거부했습니다. 이 제한은 시스템 또는 UniWork Office를 실행한 프로그램이 설정한 것이며(cgroup pids.max / systemd TasksMax), 메모리가 부족한 것이 아닙니다. 제한을 높이거나 다른 문서를 닫기 전에는 다시 열어도 또 실패합니다. 진단 정보가 기록되었습니다.',
    rendererGoneRetry: '다시 열어 시도하거나 닫으세요.',
    rendererGoneRecorded: '진단 정보가 기록되었습니다.',
    rendererGoneReopen: '다시 열기',
    errFolderRootUnusable: '선택한 폴더를 읽을 수 없습니다',
    menuFile: '파일',
    menuSectionNew: '새로 만들기',
    menuOpenInNewWindow: '새 창에서 열기',
    uwOfflinePin: '오프라인으로 사용 가능하게 설정',
    uwOfflineUnpin: '오프라인 사본 제거',
    uwOfflineUnpinConfirm:
      '다운로드한 사본이 이 컴퓨터에서 제거됩니다. 초안과 대기 중인 저장은 보관됩니다.',
    uwOfflineUnpinShort: '고정 해제',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: '제목 없는 스프레드시트',
    untitledDoc: '제목 없는 문서',
    untitledDeck: '제목 없는 프레젠테이션',
    untitledMarkdown: '제목 없는 Markdown',
    untitledHtml: '제목 없는 HTML',
    untitledPdf: '제목 없는 PDF',
    untitledTxt: '제목 없는 텍스트',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: '일반 텍스트',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'PDF로 내보내기…',
    menuExportImages: '이미지로 내보내기…',
    menuExportHtml: '단일 파일 HTML로 내보내기…',
    menuOpenInDocs: 'Docs 문서로 변환하여 열기',
    menuPrint: '인쇄…',
    menuOpen: '열기…',
    menuSave: '저장',
    menuSaveAs: '다른 이름으로 저장…',
    menuClose: '닫기',
    menuEdit: '편집',
    menuView: '보기',
    menuUiZoomIn: 'UI 확대',
    menuUiZoomOut: 'UI 축소',
    menuUiZoomReset: 'UI 배율을 100%로 다시 설정',
    menuWindow: '창',
    menuHome: '홈',
    backToHome: '홈으로 돌아가기',
    saveToUniWork: 'UniWork에 저장',
    uwOpening: 'UniWork에서 여는 중…',
    uwSaving: 'UniWork에 저장하는 중…',
    uwSavedVersion: 'v{version}(으)로 저장됨',
    uwSaveFailed: 'UniWork 저장 실패',
    uwVersionConflict: '더 최신 버전이 있습니다. 로컬 파일은 유지됩니다.',
    uwAccessDenied: '접근 권한이 제거되었습니다. 로컬 파일은 유지됩니다.',
    uwSessionExpired: 'UniWork 세션이 만료되었습니다.',
    uwUnsupported: '이 파일 형식은 UniWork에서 열 수 없습니다.',
    dlgOpenTitle: '파일 열기',
    filterSupported: '지원되는 파일',
    filterWord: 'Word 문서',
    filterExcel: 'Excel 통합 문서',
    filterPpt: 'PowerPoint 프레젠테이션',
    filterMarkdown: '텍스트 파일 (Markdown, TXT, JSON)',
    filterHtml: 'HTML 문서',
    filterPdf: 'PDF 문서',
    errBadArgs: '잘못된 인수입니다',
    errBadName: '파일 이름이 잘못되었습니다',
    errBadExtension: '지원하지 않는 확장자이며 파일을 열 수 없게 됩니다',
    errMissing: '파일을 찾을 수 없습니다',
    errExists: '같은 이름의 파일이 이미 있습니다',
    errRenameFailed: '이름 바꾸기에 실패했습니다',
    errPdfSaveAsFailed: 'PDF 복사본을 저장할 수 없습니다',
    menuTabsNotShown: '표시되지 않은 탭',
    errNewTabFailed: '새 문서를 만들지 못했습니다',
    errDuplicateFailed: '파일을 복제할 수 없습니다',
    errUnsupportedExt: '.{ext} 형식은 지원되지 않습니다',
    copySuffix: '복사본',
    menuHelp: '도움말',
    thirdPartyNotices: '타사 소프트웨어 고지',
    menuExportDocx: 'Word로 내보내기…',
    btnCancel: '취소',
    pdfDocxFailedMsg: 'Word로 내보내기 실패',
    pdfDocxBusyMsg: 'Word 내보내기가 이미 진행 중입니다. 완료될 때까지 기다려 주세요.',
    menuExportPptx: 'PowerPoint로 내보내기…',
    pdfPptxFailedMsg: 'PowerPoint 내보내기 실패',
    pdfPptxBusyMsg: '변환이 진행 중입니다. 현재 내보내기가 완료될 때까지 기다려 주세요.',
    pdfPptxLocalScannedDetail:
      '각 페이지가 이미지로 내보내져 슬라이드의 텍스트를 편집할 수 없습니다.',
    menuExportXlsx: 'Excel로 내보내기…',
    pdfXlsxFailedMsg: 'Excel 내보내기 실패',
    pdfXlsxBusyMsg: '변환이 진행 중입니다. 현재 내보내기가 완료될 때까지 기다려 주세요.',
    pdfXlsxLocalScannedDetail:
      '스캔된 페이지는 셀로 변환할 수 없어 각 페이지의 워크시트에 알림 행을 기록했습니다.',
    pdfXlsxLocalSkippedMsg: '일부 페이지가 셀로 변환되지 않았습니다',
    pdfXlsxLocalSkippedDetail:
      '{pages} 페이지는 셀로 변환할 수 없어 해당 워크시트에 알림 행을 기록했습니다.',
    pdfDocxLocalScannedMsg: '스캔 문서가 감지되었습니다',
    pdfDocxLocalScannedDetail:
      '모양을 유지하기 위해 각 페이지를 이미지로 내보냈습니다. 편집 가능한 텍스트를 인식할 수 없었습니다.',
    pdfDocxLocalDegradedMsg: '일부 페이지가 이미지로 내보내졌습니다',
    pdfDocxLocalDegradedDetail:
      '{pages}쪽은 레이아웃을 안정적으로 재구성할 수 없어 전체 페이지 이미지로 내보냈습니다.',
    pdfDocxLocalOcrMsg: '스캔 페이지를 편집 가능한 텍스트로 변환했습니다',
    pdfDocxLocalOcrDetail:
      '{pages}페이지는 스캔 이미지로, 로컬 OCR로 텍스트를 복원했습니다. 결과를 검토해 주세요.',
    pdfDocxLocalEncryptedDetail:
      '이 PDF는 암호화되어 있으며 올바른 비밀번호가 없어 변환할 수 없습니다.',
    pdfDocxLocalUnsupportedEncDetail:
      '이 PDF는 인증서 기반이거나 지원되지 않는 암호화 방식을 사용하므로 변환할 수 없습니다.',
    pdfPwdTitle: '비밀번호 입력',
    pdfPwdPrompt: '이 PDF는 암호화되어 있습니다. 열기 위한 비밀번호를 입력하세요:',
    pdfPwdRetryPrompt: '비밀번호가 올바르지 않습니다. 다시 시도하세요.',
    pdfPwdOk: '확인',
    pdfPwdVerifying: '비밀번호 확인 중…',
    pdfPwdLabel: '암호',
    pdfPwdPlaceholder: '열기 암호 입력',
    pdfPwdShow: '암호 표시',
    pdfPwdHide: '암호 숨기기',
    pdfDocxLocalCorruptDetail: '파일이 손상되었거나 유효한 PDF가 아니어서 변환할 수 없습니다.',
    pdfDocxLocalCrashedDetail: '변환 프로세스가 예기치 않게 중지되었습니다. 다시 시도해 주세요.',
    dlgPickSaveDir: '기본 저장 위치 선택',
    errSaveDirUnusable: '선택한 폴더에 쓸 수 없어 기본 저장 위치로 사용할 수 없습니다',
    uwSourceViewSaveHint: '이 파일은 보기 전용입니다 — 변경 내용은 저장되지 않습니다.',
    uwSourceViewCopyHint: '사본이 필요하면 문서 목록에서 다운로드를 사용하세요.',
  },
  fr: {
    dlgAddFolderRoot: "Ajouter un dossier à l'accueil",
    watchdogTitle: 'Le document consomme trop de ressources',
    watchdogBody:
      '« {title} » utilise beaucoup de mémoire ou de processeur depuis plusieurs minutes ({memory} Mo, {cpu} % CPU). Vous pouvez continuer à attendre ou fermer ce document (il vous sera d’abord demandé d’enregistrer les modifications non sauvegardées). Les diagnostics ont été enregistrés.',
    watchdogWait: 'Continuer d’attendre',
    watchdogClose: 'Fermer le document',
    watchdogIgnore: 'Ne plus rappeler',
    watchdogSharedTitle: 'Les documents consomment trop de ressources',
    watchdogSharedBody:
      'Les {count} documents de cette fenêtre partagent un même moteur de rendu, qui utilise beaucoup de mémoire ou de processeur depuis plusieurs minutes ({memory} Mo, {cpu} % CPU au total). Vous pouvez continuer à attendre ou fermer l’un d’eux (il vous sera d’abord demandé d’enregistrer les modifications non sauvegardées). Les diagnostics ont été enregistrés.',
    watchdogCloseNamed: 'Fermer « {title} »',
    rendererGoneTitle: 'Un document s’est arrêté de façon inattendue',
    rendererGoneBody:
      '« {title} » s’est fermé de façon inattendue ({reason}). Un très gros document peut demander plus de mémoire que cet ordinateur n’en a de libre.',
    rendererGoneTaskLimit:
      '« {title} » s’est fermé de façon inattendue ({reason}). Le système a refusé de démarrer de nouveaux threads pour UniWork Office, car la limite de {limit} tâches a été atteinte. Cette limite est fixée par le système ou par le programme qui a lancé UniWork Office (cgroup pids.max / systemd TasksMax) ; l’ordinateur ne manque pas de mémoire. La réouverture échouera de nouveau tant que la limite n’aura pas été relevée ou que d’autres documents n’auront pas été fermés. Les diagnostics ont été enregistrés.',
    rendererGoneRetry: 'Rouvrez-le pour réessayer, ou fermez-le.',
    rendererGoneRecorded: 'Les diagnostics ont été enregistrés.',
    rendererGoneReopen: 'Rouvrir',
    errFolderRootUnusable: 'Le dossier sélectionné ne peut pas être lu',
    menuFile: 'Fichier',
    menuSectionNew: 'Nouveau',
    menuOpenInNewWindow: 'Ouvrir dans une nouvelle fenêtre',
    uwOfflinePin: 'Rendre disponible hors ligne',
    uwOfflineUnpin: 'Supprimer la copie hors ligne',
    uwOfflineUnpinConfirm:
      'La copie téléchargée sera supprimée de cet ordinateur. Les brouillons et enregistrements en attente sont conservés.',
    uwOfflineUnpinShort: 'Désépingler',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Feuille de calcul sans titre',
    untitledDoc: 'Document sans titre',
    untitledDeck: 'Présentation sans titre',
    untitledMarkdown: 'Markdown sans titre',
    untitledHtml: 'HTML sans titre',
    untitledPdf: 'PDF sans titre',
    untitledTxt: 'Texte sans titre',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Texte brut',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Exporter en PDF…',
    menuExportImages: 'Exporter en images…',
    menuExportHtml: 'Exporter en HTML (fichier unique)…',
    menuOpenInDocs: 'Convertir et ouvrir dans Docs',
    menuPrint: 'Imprimer…',
    menuOpen: 'Ouvrir…',
    menuSave: 'Enregistrer',
    menuSaveAs: 'Enregistrer sous…',
    menuClose: 'Fermer',
    menuEdit: 'Édition',
    menuView: 'Affichage',
    menuUiZoomIn: "Agrandir l'interface",
    menuUiZoomOut: "Réduire l'interface",
    menuUiZoomReset: "Réinitialiser le zoom de l'interface à 100%",
    menuWindow: 'Fenêtre',
    menuHome: 'Accueil',
    backToHome: "Retour à l'accueil",
    saveToUniWork: 'Enregistrer dans UniWork',
    uwOpening: 'Ouverture depuis UniWork…',
    uwSaving: 'Enregistrement dans UniWork…',
    uwSavedVersion: 'Enregistré en v{version}',
    uwSaveFailed: 'Échec de l’enregistrement UniWork',
    uwVersionConflict: 'Une version plus récente existe. Le fichier local a été conservé.',
    uwAccessDenied: 'Accès retiré. Le fichier local a été conservé.',
    uwSessionExpired: 'La session UniWork a expiré.',
    uwUnsupported: 'Ce type de fichier ne peut pas être ouvert depuis UniWork.',
    dlgOpenTitle: 'Ouvrir un fichier',
    filterSupported: 'Fichiers pris en charge',
    filterWord: 'Documents Word',
    filterExcel: 'Classeurs Excel',
    filterPpt: 'Présentations PowerPoint',
    filterMarkdown: 'Fichiers texte (Markdown, TXT, JSON)',
    filterHtml: 'Documents HTML',
    filterPdf: 'Documents PDF',
    errBadArgs: 'Arguments non valides',
    errBadName: 'Nom de fichier non valide',
    errBadExtension: 'Cette extension n’est pas prise en charge et le fichier ne s’ouvrirait plus',
    errMissing: 'Fichier introuvable',
    errExists: 'Un fichier du même nom existe déjà',
    errRenameFailed: 'Échec du renommage',
    errPdfSaveAsFailed: 'Impossible d’enregistrer la copie du PDF',
    menuTabsNotShown: 'Onglets non affichés',
    errNewTabFailed: 'Impossible de créer le nouveau document',
    errDuplicateFailed: 'Impossible de dupliquer le fichier',
    errUnsupportedExt: 'les fichiers .{ext} ne sont pas pris en charge',
    copySuffix: 'copie',
    menuHelp: 'Aide',
    thirdPartyNotices: 'Mentions relatives aux logiciels tiers',
    menuExportDocx: 'Exporter en Word…',
    btnCancel: 'Annuler',
    pdfDocxFailedMsg: "Échec de l'export en Word",
    pdfDocxBusyMsg: "Un export en Word est déjà en cours. Veuillez attendre qu'il se termine.",
    menuExportPptx: 'Exporter en PowerPoint…',
    pdfPptxFailedMsg: "Échec de l'exportation en PowerPoint",
    pdfPptxBusyMsg: "Une exportation est déjà en cours. Veuillez attendre qu'elle se termine.",
    pdfPptxLocalScannedDetail:
      "Chaque page a été exportée sous forme d'image ; le texte des diapositives n'est pas modifiable.",
    menuExportXlsx: 'Exporter en Excel…',
    pdfXlsxFailedMsg: "Échec de l'exportation en Excel",
    pdfXlsxBusyMsg: "Une exportation est déjà en cours. Veuillez attendre qu'elle se termine.",
    pdfXlsxLocalScannedDetail:
      "Les pages numérisées ne peuvent pas être converties en cellules ; la feuille de chaque page contient une ligne d'avertissement.",
    pdfXlsxLocalSkippedMsg: "Certaines pages n'ont pas été converties en cellules",
    pdfXlsxLocalSkippedDetail:
      "Les pages {pages} n'ont pas pu être converties en cellules ; leurs feuilles contiennent une ligne d'avertissement.",
    pdfDocxLocalScannedMsg: 'Document numérisé détecté',
    pdfDocxLocalScannedDetail:
      "Les pages ont été exportées sous forme d'images pour préserver leur apparence ; aucun texte modifiable n'a pu être reconnu.",
    pdfDocxLocalDegradedMsg: 'Certaines pages ont été exportées en images',
    pdfDocxLocalDegradedDetail:
      "Les pages {pages} n'ont pas pu être reconstruites de manière fiable et ont été exportées en images pleine page.",
    pdfDocxLocalOcrMsg: 'Pages numérisées converties en texte modifiable',
    pdfDocxLocalOcrDetail:
      'Les pages {pages} étaient des numérisations ; leur texte a été restitué par OCR local. Veuillez relire le résultat.',
    pdfDocxLocalEncryptedDetail:
      "Ce PDF est chiffré et n'a pas pu être ouvert sans le mot de passe correct.",
    pdfDocxLocalUnsupportedEncDetail:
      'Ce PDF utilise un chiffrement par certificat ou un chiffrement non pris en charge et ne peut pas être converti.',
    pdfPwdTitle: 'Saisir le mot de passe',
    pdfPwdPrompt: "Ce PDF est chiffré. Saisissez le mot de passe pour l'ouvrir :",
    pdfPwdRetryPrompt: 'Mot de passe incorrect. Veuillez réessayer.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Vérification du mot de passe…',
    pdfPwdLabel: 'Mot de passe',
    pdfPwdPlaceholder: 'Saisissez le mot de passe d’ouverture',
    pdfPwdShow: 'Afficher le mot de passe',
    pdfPwdHide: 'Masquer le mot de passe',
    pdfDocxLocalCorruptDetail:
      "Le fichier est endommagé ou n'est pas un PDF valide et ne peut pas être converti.",
    pdfDocxLocalCrashedDetail:
      "Le processus de conversion s'est arrêté de manière inattendue. Veuillez réessayer.",
    dlgPickSaveDir: "Choisir l'emplacement d'enregistrement par défaut",
    errSaveDirUnusable:
      "Le dossier sélectionné n'est pas accessible en écriture et ne peut pas servir d'emplacement d'enregistrement par défaut",
    uwSourceViewSaveHint:
      'Ce fichier est en lecture seule — les modifications ne sont pas enregistrées.',
    uwSourceViewCopyHint:
      'Pour en obtenir une copie, utilisez Télécharger dans la liste des documents.',
  },
  de: {
    dlgAddFolderRoot: 'Ordner zur Startseite hinzufügen',
    watchdogTitle: 'Dokument beansprucht zu viele Ressourcen',
    watchdogBody:
      '„{title}“ belegt seit mehreren Minuten viel Arbeitsspeicher oder CPU ({memory} MB, {cpu} % CPU). Sie können weiter warten oder das Dokument schließen (bei ungespeicherten Änderungen werden Sie zuerst zum Speichern gefragt). Diagnosedaten wurden aufgezeichnet.',
    watchdogWait: 'Weiter warten',
    watchdogClose: 'Dokument schließen',
    watchdogIgnore: 'Nicht mehr erinnern',
    watchdogSharedTitle: 'Dokumente beanspruchen zu viele Ressourcen',
    watchdogSharedBody:
      'Die {count} Dokumente in diesem Fenster teilen sich einen Renderer, der seit mehreren Minuten viel Arbeitsspeicher oder CPU belegt ({memory} MB, {cpu} % CPU insgesamt). Sie können weiter warten oder eines davon schließen (bei ungespeicherten Änderungen werden Sie zuerst zum Speichern gefragt). Diagnosedaten wurden aufgezeichnet.',
    watchdogCloseNamed: '„{title}“ schließen',
    rendererGoneTitle: 'Ein Dokument wurde unerwartet beendet',
    rendererGoneBody:
      '„{title}“ wurde unerwartet geschlossen ({reason}). Ein sehr großes Dokument kann mehr Speicher brauchen, als dieser Computer frei hat.',
    rendererGoneTaskLimit:
      '„{title}“ wurde unerwartet geschlossen ({reason}). Das System hat UniWork Office keine neuen Threads mehr starten lassen, weil das Limit von {limit} Tasks erreicht war. Dieses Limit wird vom System oder von dem Programm gesetzt, das UniWork Office gestartet hat (cgroup pids.max / systemd TasksMax); dem Computer fehlt kein Speicher. Erneutes Öffnen schlägt wieder fehl, bis das Limit angehoben wird oder andere Dokumente geschlossen werden. Diagnosedaten wurden gespeichert.',
    rendererGoneRetry: 'Öffnen Sie es erneut oder schließen Sie es.',
    rendererGoneRecorded: 'Diagnosedaten wurden gespeichert.',
    rendererGoneReopen: 'Erneut öffnen',
    errFolderRootUnusable: 'Der ausgewählte Ordner kann nicht gelesen werden',
    menuFile: 'Datei',
    menuSectionNew: 'Neu',
    menuOpenInNewWindow: 'In neuem Fenster öffnen',
    uwOfflinePin: 'Offline verfügbar machen',
    uwOfflineUnpin: 'Offlinekopie entfernen',
    uwOfflineUnpinConfirm:
      'Die heruntergeladene Kopie wird von diesem Computer entfernt. Entwürfe und eingereihte Speicherstände bleiben erhalten.',
    uwOfflineUnpinShort: 'Lösen',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Unbenannte Tabelle',
    untitledDoc: 'Unbenanntes Dokument',
    untitledDeck: 'Unbenannte Präsentation',
    untitledMarkdown: 'Unbenanntes Markdown',
    untitledHtml: 'Unbenanntes HTML',
    untitledPdf: 'Unbenanntes PDF',
    untitledTxt: 'Unbenannter Text',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Reiner Text',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Als PDF exportieren…',
    menuExportImages: 'Als Bilder exportieren…',
    menuExportHtml: 'Als Einzeldatei-HTML exportieren…',
    menuOpenInDocs: 'In Docs umwandeln und öffnen',
    menuPrint: 'Drucken…',
    menuOpen: 'Öffnen…',
    menuSave: 'Speichern',
    menuSaveAs: 'Speichern unter…',
    menuClose: 'Schließen',
    menuEdit: 'Bearbeiten',
    menuView: 'Ansicht',
    menuUiZoomIn: 'Oberfläche vergrößern',
    menuUiZoomOut: 'Oberfläche verkleinern',
    menuUiZoomReset: 'Zoom der Oberfläche auf 100% zurücksetzen',
    menuWindow: 'Fenster',
    menuHome: 'Startseite',
    backToHome: 'Zurück zur Startseite',
    saveToUniWork: 'In UniWork speichern',
    uwOpening: 'Wird von UniWork geöffnet…',
    uwSaving: 'Wird in UniWork gespeichert…',
    uwSavedVersion: 'Gespeichert als v{version}',
    uwSaveFailed: 'Speichern in UniWork fehlgeschlagen',
    uwVersionConflict: 'Eine neuere Version existiert. Die lokale Datei wurde behalten.',
    uwAccessDenied: 'Zugriff entzogen. Die lokale Datei wurde behalten.',
    uwSessionExpired: 'Die UniWork-Sitzung ist abgelaufen.',
    uwUnsupported: 'Dieser Dateityp kann nicht aus UniWork geöffnet werden.',
    dlgOpenTitle: 'Datei öffnen',
    filterSupported: 'Unterstützte Dateien',
    filterWord: 'Word-Dokumente',
    filterExcel: 'Excel-Arbeitsmappen',
    filterPpt: 'PowerPoint-Präsentationen',
    filterMarkdown: 'Textdateien (Markdown, TXT, JSON)',
    filterHtml: 'HTML-Dokumente',
    filterPdf: 'PDF-Dokumente',
    errBadArgs: 'Ungültige Argumente',
    errBadName: 'Ungültiger Dateiname',
    errBadExtension:
      'Diese Erweiterung wird nicht unterstützt, die Datei ließe sich nicht mehr öffnen',
    errMissing: 'Datei nicht gefunden',
    errExists: 'Eine Datei mit diesem Namen existiert bereits',
    errRenameFailed: 'Umbenennen fehlgeschlagen',
    errPdfSaveAsFailed: 'Die PDF-Kopie konnte nicht gespeichert werden',
    menuTabsNotShown: 'Nicht angezeigte Tabs',
    errNewTabFailed: 'Neues Dokument konnte nicht erstellt werden',
    errDuplicateFailed: 'Datei konnte nicht dupliziert werden',
    errUnsupportedExt: '.{ext}-Dateien werden nicht unterstützt',
    copySuffix: 'Kopie',
    menuHelp: 'Hilfe',
    thirdPartyNotices: 'Hinweise zu Drittanbietersoftware',
    menuExportDocx: 'Als Word exportieren…',
    btnCancel: 'Abbrechen',
    pdfDocxFailedMsg: 'Word-Export fehlgeschlagen',
    pdfDocxBusyMsg: 'Ein Word-Export läuft bereits. Bitte warten Sie, bis er abgeschlossen ist.',
    menuExportPptx: 'Als PowerPoint exportieren…',
    pdfPptxFailedMsg: 'Export als PowerPoint fehlgeschlagen',
    pdfPptxBusyMsg: 'Ein Export läuft bereits. Bitte warten Sie, bis er abgeschlossen ist.',
    pdfPptxLocalScannedDetail:
      'Jede Seite wurde als Bild exportiert; der Text auf den Folien ist nicht bearbeitbar.',
    menuExportXlsx: 'Als Excel exportieren…',
    pdfXlsxFailedMsg: 'Export als Excel fehlgeschlagen',
    pdfXlsxBusyMsg: 'Ein Export läuft bereits. Bitte warten Sie, bis er abgeschlossen ist.',
    pdfXlsxLocalScannedDetail:
      'Gescannte Seiten können nicht in Zellen umgewandelt werden; das Arbeitsblatt jeder Seite enthält stattdessen eine Hinweiszeile.',
    pdfXlsxLocalSkippedMsg: 'Einige Seiten wurden nicht in Zellen umgewandelt',
    pdfXlsxLocalSkippedDetail:
      'Die Seiten {pages} konnten nicht in Zellen umgewandelt werden; ihre Arbeitsblätter enthalten stattdessen eine Hinweiszeile.',
    pdfDocxLocalScannedMsg: 'Gescanntes Dokument erkannt',
    pdfDocxLocalScannedDetail:
      'Die Seiten wurden als Bilder exportiert, um ihr Aussehen zu erhalten. Es konnte kein bearbeitbarer Text erkannt werden.',
    pdfDocxLocalDegradedMsg: 'Einige Seiten wurden als Bilder exportiert',
    pdfDocxLocalDegradedDetail:
      'Seite(n) {pages} konnten nicht zuverlässig rekonstruiert werden und wurden als ganzseitige Bilder exportiert.',
    pdfDocxLocalOcrMsg: 'Gescannte Seiten in bearbeitbaren Text umgewandelt',
    pdfDocxLocalOcrDetail:
      'Seite(n) {pages} waren Scans; der Text wurde per lokaler OCR wiederhergestellt. Bitte prüfen Sie das Ergebnis.',
    pdfDocxLocalEncryptedDetail:
      'Diese PDF ist verschlüsselt und konnte ohne das richtige Passwort nicht geöffnet werden.',
    pdfDocxLocalUnsupportedEncDetail:
      'Diese PDF verwendet eine zertifikatsbasierte oder nicht unterstützte Verschlüsselung und kann nicht konvertiert werden.',
    pdfPwdTitle: 'Passwort eingeben',
    pdfPwdPrompt: 'Diese PDF ist verschlüsselt. Geben Sie das Passwort zum Öffnen ein:',
    pdfPwdRetryPrompt: 'Falsches Passwort. Bitte versuchen Sie es erneut.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Passwort wird überprüft…',
    pdfPwdLabel: 'Passwort',
    pdfPwdPlaceholder: 'Passwort zum Öffnen eingeben',
    pdfPwdShow: 'Passwort anzeigen',
    pdfPwdHide: 'Passwort ausblenden',
    pdfDocxLocalCorruptDetail:
      'Die Datei ist beschädigt oder keine gültige PDF und kann nicht konvertiert werden.',
    pdfDocxLocalCrashedDetail:
      'Der Konvertierungsprozess wurde unerwartet beendet. Bitte versuchen Sie es erneut.',
    dlgPickSaveDir: 'Standard-Speicherort auswählen',
    errSaveDirUnusable:
      'Der ausgewählte Ordner ist nicht beschreibbar und kann nicht als Standard-Speicherort verwendet werden',
    uwSourceViewSaveHint: 'Diese Datei ist nur zur Ansicht — Änderungen werden nicht gespeichert.',
    uwSourceViewCopyHint: 'Für eine Kopie nutzen Sie „Herunterladen“ in der Dokumentenliste.',
  },
  es: {
    dlgAddFolderRoot: 'Añadir carpeta al inicio',
    watchdogTitle: 'El documento consume demasiados recursos',
    watchdogBody:
      '«{title}» lleva varios minutos usando mucha memoria o CPU ({memory} MB, {cpu} % de CPU). Puedes seguir esperando o cerrar el documento (antes se te pedirá guardar los cambios sin guardar). Se ha registrado el diagnóstico.',
    watchdogWait: 'Seguir esperando',
    watchdogClose: 'Cerrar documento',
    watchdogIgnore: 'No recordar de nuevo',
    watchdogSharedTitle: 'Los documentos consumen demasiados recursos',
    watchdogSharedBody:
      'Los {count} documentos de esta ventana comparten un mismo renderizador, que lleva varios minutos usando mucha memoria o CPU ({memory} MB, {cpu} % de CPU en total). Puedes seguir esperando o cerrar cualquiera de ellos (antes se te pedirá guardar los cambios sin guardar). Se ha registrado el diagnóstico.',
    watchdogCloseNamed: 'Cerrar «{title}»',
    rendererGoneTitle: 'Un documento se detuvo inesperadamente',
    rendererGoneBody:
      '«{title}» se cerró inesperadamente ({reason}). Un documento muy grande puede necesitar más memoria de la que este equipo tiene libre.',
    rendererGoneTaskLimit:
      '«{title}» se cerró inesperadamente ({reason}). El sistema se negó a iniciar nuevos hilos para UniWork Office porque se alcanzó el límite de {limit} tareas. Este límite lo fija el sistema o el programa que inició UniWork Office (cgroup pids.max / systemd TasksMax); al equipo no le falta memoria. Volver a abrirlo fallará de nuevo hasta que se suba el límite o se cierren otros documentos. Se registraron los diagnósticos.',
    rendererGoneRetry: 'Vuelve a abrirlo para intentarlo de nuevo o ciérralo.',
    rendererGoneRecorded: 'Se registraron los diagnósticos.',
    rendererGoneReopen: 'Volver a abrir',
    errFolderRootUnusable: 'No se puede leer la carpeta seleccionada',
    menuFile: 'Archivo',
    menuSectionNew: 'Nuevo',
    menuOpenInNewWindow: 'Abrir en una ventana nueva',
    uwOfflinePin: 'Hacer disponible sin conexión',
    uwOfflineUnpin: 'Quitar copia sin conexión',
    uwOfflineUnpinConfirm:
      'La copia descargada se eliminará de este equipo. Los borradores y guardados en cola se conservan.',
    uwOfflineUnpinShort: 'Desanclar',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Hoja de cálculo sin título',
    untitledDoc: 'Documento sin título',
    untitledDeck: 'Presentación sin título',
    untitledMarkdown: 'Markdown sin título',
    untitledHtml: 'HTML sin título',
    untitledPdf: 'PDF sin título',
    untitledTxt: 'Texto sin título',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Texto sin formato',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Exportar como PDF…',
    menuExportImages: 'Exportar como imágenes…',
    menuExportHtml: 'Exportar como HTML de archivo único…',
    menuOpenInDocs: 'Convertir y abrir en Docs',
    menuPrint: 'Imprimir…',
    menuOpen: 'Abrir…',
    menuSave: 'Guardar',
    menuSaveAs: 'Guardar como…',
    menuClose: 'Cerrar',
    menuEdit: 'Edición',
    menuView: 'Ver',
    menuUiZoomIn: 'Agrandar la interfaz',
    menuUiZoomOut: 'Reducir la interfaz',
    menuUiZoomReset: 'Restablecer el zoom de la interfaz al 100%',
    menuWindow: 'Ventana',
    menuHome: 'Inicio',
    backToHome: 'Volver al inicio',
    saveToUniWork: 'Guardar en UniWork',
    uwOpening: 'Abriendo desde UniWork…',
    uwSaving: 'Guardando en UniWork…',
    uwSavedVersion: 'Guardado como v{version}',
    uwSaveFailed: 'Error al guardar en UniWork',
    uwVersionConflict: 'Existe una versión más reciente. Se conservó el archivo local.',
    uwAccessDenied: 'Se quitó el acceso. Se conservó el archivo local.',
    uwSessionExpired: 'La sesión de UniWork caducó.',
    uwUnsupported: 'Este tipo de archivo no se puede abrir desde UniWork.',
    dlgOpenTitle: 'Abrir archivo',
    filterSupported: 'Archivos compatibles',
    filterWord: 'Documentos de Word',
    filterExcel: 'Libros de Excel',
    filterPpt: 'Presentaciones de PowerPoint',
    filterMarkdown: 'Archivos de texto (Markdown, TXT, JSON)',
    filterHtml: 'Documentos HTML',
    filterPdf: 'Documentos PDF',
    errBadArgs: 'Argumentos no válidos',
    errBadName: 'Nombre de archivo no válido',
    errBadExtension: 'Esa extensión no es compatible y el archivo dejaría de abrirse',
    errMissing: 'Archivo no encontrado',
    errExists: 'Ya existe un archivo con ese nombre',
    errRenameFailed: 'No se pudo cambiar el nombre',
    errPdfSaveAsFailed: 'No se pudo guardar la copia del PDF',
    menuTabsNotShown: 'Pestañas sin mostrar',
    errNewTabFailed: 'No se pudo crear el nuevo documento',
    errDuplicateFailed: 'No se pudo duplicar el archivo',
    errUnsupportedExt: 'los archivos .{ext} no son compatibles',
    copySuffix: 'copia',
    menuHelp: 'Ayuda',
    thirdPartyNotices: 'Avisos de software de terceros',
    menuExportDocx: 'Exportar como Word…',
    btnCancel: 'Cancelar',
    pdfDocxFailedMsg: 'Error al exportar como Word',
    pdfDocxBusyMsg: 'Ya hay una exportación a Word en curso. Espera a que termine.',
    menuExportPptx: 'Exportar como PowerPoint…',
    pdfPptxFailedMsg: 'Error al exportar como PowerPoint',
    pdfPptxBusyMsg: 'Ya hay una exportación en curso. Espere a que termine.',
    pdfPptxLocalScannedDetail:
      'Cada página se exportó como imagen; el texto de las diapositivas no es editable.',
    menuExportXlsx: 'Exportar como Excel…',
    pdfXlsxFailedMsg: 'Error al exportar como Excel',
    pdfXlsxBusyMsg: 'Ya hay una exportación en curso. Espere a que termine.',
    pdfXlsxLocalScannedDetail:
      'Las páginas escaneadas no se pueden convertir en celdas; la hoja de cada página incluye una fila de aviso.',
    pdfXlsxLocalSkippedMsg: 'Algunas páginas no se convirtieron en celdas',
    pdfXlsxLocalSkippedDetail:
      'Las páginas {pages} no se pudieron convertir en celdas; sus hojas incluyen una fila de aviso.',
    pdfDocxLocalScannedMsg: 'Documento escaneado detectado',
    pdfDocxLocalScannedDetail:
      'Las páginas se exportaron como imágenes para conservar su aspecto. No se pudo reconocer texto editable.',
    pdfDocxLocalDegradedMsg: 'Algunas páginas se exportaron como imágenes',
    pdfDocxLocalDegradedDetail:
      'Las páginas {pages} no se pudieron reconstruir de forma fiable y se exportaron como imágenes de página completa.',
    pdfDocxLocalOcrMsg: 'Páginas escaneadas convertidas en texto editable',
    pdfDocxLocalOcrDetail:
      'Las páginas {pages} eran escaneos; su texto se recuperó con OCR local. Revise el resultado.',
    pdfDocxLocalEncryptedDetail:
      'Este PDF está cifrado y no se pudo abrir sin la contraseña correcta.',
    pdfDocxLocalUnsupportedEncDetail:
      'Este PDF usa cifrado basado en certificados u otro cifrado no compatible y no se puede convertir.',
    pdfPwdTitle: 'Introducir contraseña',
    pdfPwdPrompt: 'Este PDF está cifrado. Introduzca la contraseña para abrirlo:',
    pdfPwdRetryPrompt: 'Contraseña incorrecta. Inténtelo de nuevo.',
    pdfPwdOk: 'Aceptar',
    pdfPwdVerifying: 'Verificando la contraseña…',
    pdfPwdLabel: 'Contraseña',
    pdfPwdPlaceholder: 'Escriba la contraseña de apertura',
    pdfPwdShow: 'Mostrar contraseña',
    pdfPwdHide: 'Ocultar contraseña',
    pdfDocxLocalCorruptDetail:
      'El archivo está dañado o no es un PDF válido y no se puede convertir.',
    pdfDocxLocalCrashedDetail:
      'El proceso de conversión se detuvo inesperadamente. Inténtelo de nuevo.',
    dlgPickSaveDir: 'Elegir ubicación de guardado predeterminada',
    errSaveDirUnusable:
      'La carpeta seleccionada no admite escritura y no puede usarse como ubicación de guardado predeterminada',
    uwSourceViewSaveHint: 'Este archivo es de solo lectura — los cambios no se guardan.',
    uwSourceViewCopyHint: 'Para obtener una copia, usa Descargar en la lista de documentos.',
  },
  th: {
    dlgAddFolderRoot: 'เพิ่มโฟลเดอร์ไปยังหน้าแรก',
    watchdogTitle: 'เอกสารใช้ทรัพยากรมากเกินไป',
    watchdogBody:
      '"{title}" ใช้หน่วยความจำหรือ CPU จำนวนมากติดต่อกันหลายนาที (หน่วยความจำ {memory} MB, CPU {cpu}%) คุณสามารถรอต่อไปหรือปิดเอกสารนี้ได้ (หากมีการเปลี่ยนแปลงที่ยังไม่บันทึกจะถามให้บันทึกก่อน) บันทึกข้อมูลวินิจฉัยแล้ว',
    watchdogWait: 'รอต่อไป',
    watchdogClose: 'ปิดเอกสาร',
    watchdogIgnore: 'ไม่ต้องเตือนอีก',
    watchdogSharedTitle: 'เอกสารหลายฉบับใช้ทรัพยากรมากเกินไป',
    watchdogSharedBody:
      'เอกสาร {count} ฉบับในหน้าต่างนี้ใช้ตัวเรนเดอร์เดียวกัน ซึ่งใช้หน่วยความจำหรือ CPU จำนวนมากติดต่อกันหลายนาที (รวมหน่วยความจำ {memory} MB, CPU {cpu}%) คุณสามารถรอต่อไปหรือปิดฉบับใดฉบับหนึ่งได้ (หากมีการเปลี่ยนแปลงที่ยังไม่บันทึกจะถามให้บันทึกก่อน) บันทึกข้อมูลวินิจฉัยแล้ว',
    watchdogCloseNamed: 'ปิด "{title}"',
    rendererGoneTitle: 'เอกสารหยุดทำงานโดยไม่คาดคิด',
    rendererGoneBody:
      '“{title}” ปิดลงโดยไม่คาดคิด ({reason}) เอกสารที่ใหญ่มากอาจต้องใช้หน่วยความจำมากกว่าที่คอมพิวเตอร์เครื่องนี้มีว่าง',
    rendererGoneTaskLimit:
      '“{title}” ปิดลงโดยไม่คาดคิด ({reason}) ระบบปฏิเสธการเริ่มเธรดใหม่ให้ UniWork Office เพราะถึงขีดจำกัดจำนวนงาน {limit} แล้ว ขีดจำกัดนี้กำหนดโดยระบบหรือโปรแกรมที่เปิด UniWork Office (cgroup pids.max / systemd TasksMax) ไม่ใช่เพราะหน่วยความจำไม่พอ การเปิดใหม่จะล้มเหลวอีกจนกว่าจะเพิ่มขีดจำกัดหรือปิดเอกสารอื่น บันทึกข้อมูลวินิจฉัยไว้แล้ว',
    rendererGoneRetry: 'เปิดใหม่เพื่อลองอีกครั้ง หรือปิดเอกสาร',
    rendererGoneRecorded: 'บันทึกข้อมูลวินิจฉัยไว้แล้ว',
    rendererGoneReopen: 'เปิดใหม่',
    errFolderRootUnusable: 'ไม่สามารถอ่านโฟลเดอร์ที่เลือกได้',
    menuFile: 'ไฟล์',
    menuSectionNew: 'สร้างใหม่',
    menuOpenInNewWindow: 'เปิดในหน้าต่างใหม่',
    uwOfflinePin: 'ทำให้ใช้ได้แบบออฟไลน์',
    uwOfflineUnpin: 'ลบสำเนาออฟไลน์',
    uwOfflineUnpinConfirm:
      'สำเนาที่ดาวน์โหลดจะถูกลบออกจากคอมพิวเตอร์เครื่องนี้ แบบร่างและการบันทึกในคิวจะเก็บไว้',
    uwOfflineUnpinShort: 'เลิกปักหมุด',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'สเปรดชีตไม่มีชื่อ',
    untitledDoc: 'เอกสารไม่มีชื่อ',
    untitledDeck: 'งานนำเสนอไม่มีชื่อ',
    untitledMarkdown: 'Markdown ไม่มีชื่อ',
    untitledHtml: 'HTML ไม่มีชื่อ',
    untitledPdf: 'PDF ไม่มีชื่อ',
    untitledTxt: 'ข้อความไม่มีชื่อ',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'ข้อความธรรมดา',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'ส่งออกเป็น PDF…',
    menuExportImages: 'ส่งออกเป็นรูปภาพ…',
    menuExportHtml: 'ส่งออกเป็น HTML ไฟล์เดียว…',
    menuOpenInDocs: 'แปลงและเปิดใน Docs',
    menuPrint: 'พิมพ์…',
    menuOpen: 'เปิด…',
    menuSave: 'บันทึก',
    menuSaveAs: 'บันทึกเป็น…',
    menuClose: 'ปิด',
    menuEdit: 'แก้ไข',
    menuView: 'มุมมอง',
    menuUiZoomIn: 'ขยายส่วนติดต่อผู้ใช้',
    menuUiZoomOut: 'ย่อส่วนติดต่อผู้ใช้',
    menuUiZoomReset: 'รีเซ็ตสเกลส่วนติดต่อผู้ใช้เป็น 100%',
    menuWindow: 'หน้าต่าง',
    menuHome: 'หน้าแรก',
    backToHome: 'กลับไปหน้าแรก',
    saveToUniWork: 'บันทึกไปยัง UniWork',
    uwOpening: 'กำลังเปิดจาก UniWork…',
    uwSaving: 'กำลังบันทึกไปยัง UniWork…',
    uwSavedVersion: 'บันทึกเป็น v{version}',
    uwSaveFailed: 'บันทึกไปยัง UniWork ไม่สำเร็จ',
    uwVersionConflict: 'มีรุ่นที่ใหม่กว่า ไฟล์ในเครื่องถูกเก็บไว้',
    uwAccessDenied: 'สิทธิ์ถูกถอน ไฟล์ในเครื่องถูกเก็บไว้',
    uwSessionExpired: 'เซสชัน UniWork หมดอายุ',
    uwUnsupported: 'ไม่สามารถเปิดชนิดไฟล์นี้จาก UniWork',
    dlgOpenTitle: 'เปิดไฟล์',
    filterSupported: 'ไฟล์ที่รองรับ',
    filterWord: 'เอกสาร Word',
    filterExcel: 'เวิร์กบุ๊ก Excel',
    filterPpt: 'งานนำเสนอ PowerPoint',
    filterMarkdown: 'ไฟล์ข้อความ (Markdown, TXT, JSON)',
    filterHtml: 'เอกสาร HTML',
    filterPdf: 'เอกสาร PDF',
    errBadArgs: 'อาร์กิวเมนต์ไม่ถูกต้อง',
    errBadName: 'ชื่อไฟล์ไม่ถูกต้อง',
    errBadExtension: 'ไม่รองรับส่วนขยายนี้ ไฟล์จะเปิดไม่ได้',
    errMissing: 'ไม่พบไฟล์',
    errExists: 'มีไฟล์ชื่อเดียวกันอยู่แล้ว',
    errRenameFailed: 'เปลี่ยนชื่อไม่สำเร็จ',
    errPdfSaveAsFailed: 'บันทึกสำเนา PDF ไม่สำเร็จ',
    menuTabsNotShown: 'แท็บที่ไม่แสดง',
    errNewTabFailed: 'สร้างเอกสารใหม่ไม่สำเร็จ',
    errDuplicateFailed: 'ไม่สามารถทำสำเนาไฟล์ได้',
    errUnsupportedExt: 'ไม่รองรับไฟล์ .{ext}',
    copySuffix: 'สำเนา',
    menuHelp: 'วิธีใช้',
    thirdPartyNotices: 'ประกาศเกี่ยวกับซอฟต์แวร์ของบุคคลที่สาม',
    menuExportDocx: 'ส่งออกเป็น Word…',
    btnCancel: 'ยกเลิก',
    pdfDocxFailedMsg: 'ส่งออกเป็น Word ไม่สำเร็จ',
    pdfDocxBusyMsg: 'กำลังส่งออกเป็น Word อยู่ โปรดรอให้เสร็จสิ้นก่อน',
    menuExportPptx: 'ส่งออกเป็น PowerPoint…',
    pdfPptxFailedMsg: 'การส่งออกเป็น PowerPoint ล้มเหลว',
    pdfPptxBusyMsg: 'กำลังแปลงอยู่ โปรดรอให้การส่งออกปัจจุบันเสร็จสิ้น',
    pdfPptxLocalScannedDetail: 'แต่ละหน้าถูกส่งออกเป็นรูปภาพ ข้อความในสไลด์จึงแก้ไขไม่ได้',
    menuExportXlsx: 'ส่งออกเป็น Excel…',
    pdfXlsxFailedMsg: 'การส่งออกเป็น Excel ล้มเหลว',
    pdfXlsxBusyMsg: 'กำลังแปลงอยู่ โปรดรอให้การส่งออกปัจจุบันเสร็จสิ้น',
    pdfXlsxLocalScannedDetail:
      'หน้าที่สแกนไม่สามารถแปลงเป็นเซลล์ได้ เวิร์กชีตของแต่ละหน้าจึงมีแถวแจ้งเตือนแทน',
    pdfXlsxLocalSkippedMsg: 'บางหน้าไม่ได้ถูกแปลงเป็นเซลล์',
    pdfXlsxLocalSkippedDetail:
      'หน้า {pages} ไม่สามารถแปลงเป็นเซลล์ได้ เวิร์กชีตของหน้าดังกล่าวมีแถวแจ้งเตือนแทน',
    pdfDocxLocalScannedMsg: 'ตรวจพบเอกสารสแกน',
    pdfDocxLocalScannedDetail:
      'ส่งออกแต่ละหน้าเป็นรูปภาพเพื่อคงรูปลักษณ์เดิม ไม่สามารถจดจำข้อความที่แก้ไขได้',
    pdfDocxLocalDegradedMsg: 'บางหน้าถูกส่งออกเป็นรูปภาพ',
    pdfDocxLocalDegradedDetail:
      'หน้า {pages} ไม่สามารถสร้างเลย์เอาต์ใหม่ได้อย่างน่าเชื่อถือ จึงส่งออกเป็นรูปภาพทั้งหน้า',
    pdfDocxLocalOcrMsg: 'แปลงหน้าสแกนเป็นข้อความที่แก้ไขได้แล้ว',
    pdfDocxLocalOcrDetail:
      'หน้า {pages} เป็นภาพสแกน ระบบกู้คืนข้อความด้วย OCR ในเครื่องแล้ว โปรดตรวจทานผลลัพธ์',
    pdfDocxLocalEncryptedDetail: 'PDF นี้ถูกเข้ารหัสและไม่สามารถเปิดได้โดยไม่มีรหัสผ่านที่ถูกต้อง',
    pdfDocxLocalUnsupportedEncDetail:
      'PDF นี้ใช้การเข้ารหัสแบบใบรับรองหรือการเข้ารหัสที่ไม่รองรับ จึงไม่สามารถแปลงได้',
    pdfPwdTitle: 'ป้อนรหัสผ่าน',
    pdfPwdPrompt: 'PDF นี้ถูกเข้ารหัส โปรดป้อนรหัสผ่านเพื่อเปิด:',
    pdfPwdRetryPrompt: 'รหัสผ่านไม่ถูกต้อง โปรดลองอีกครั้ง',
    pdfPwdOk: 'ตกลง',
    pdfPwdVerifying: 'กำลังตรวจสอบรหัสผ่าน…',
    pdfPwdLabel: 'รหัสผ่าน',
    pdfPwdPlaceholder: 'ป้อนรหัสผ่านเพื่อเปิด',
    pdfPwdShow: 'แสดงรหัสผ่าน',
    pdfPwdHide: 'ซ่อนรหัสผ่าน',
    pdfDocxLocalCorruptDetail: 'ไฟล์เสียหายหรือไม่ใช่ PDF ที่ถูกต้อง จึงไม่สามารถแปลงได้',
    pdfDocxLocalCrashedDetail: 'กระบวนการแปลงไฟล์หยุดทำงานโดยไม่คาดคิด โปรดลองอีกครั้ง',
    dlgPickSaveDir: 'เลือกตำแหน่งบันทึกเริ่มต้น',
    errSaveDirUnusable: 'โฟลเดอร์ที่เลือกไม่สามารถเขียนได้ จึงใช้เป็นตำแหน่งบันทึกเริ่มต้นไม่ได้',
    uwSourceViewSaveHint: 'ไฟล์นี้ดูได้อย่างเดียว — การเปลี่ยนแปลงจะไม่ถูกบันทึก',
    uwSourceViewCopyHint: 'หากต้องการสำเนา ให้ใช้ดาวน์โหลดในรายการเอกสาร',
  },
  id: {
    dlgAddFolderRoot: 'Tambahkan Folder ke Beranda',
    watchdogTitle: 'Dokumen menggunakan terlalu banyak sumber daya',
    watchdogBody:
      '"{title}" telah menggunakan banyak memori atau CPU selama beberapa menit ({memory} MB, CPU {cpu}%). Anda dapat terus menunggu atau menutup dokumen ini (perubahan yang belum disimpan akan ditanyakan lebih dulu). Diagnostik telah dicatat.',
    watchdogWait: 'Terus Menunggu',
    watchdogClose: 'Tutup Dokumen',
    watchdogIgnore: 'Jangan ingatkan lagi',
    watchdogSharedTitle: 'Beberapa dokumen menggunakan terlalu banyak sumber daya',
    watchdogSharedBody:
      '{count} dokumen di jendela ini berbagi satu perender, yang telah menggunakan banyak memori atau CPU selama beberapa menit (total {memory} MB, CPU {cpu}%). Anda dapat terus menunggu atau menutup salah satunya (perubahan yang belum disimpan akan ditanyakan lebih dulu). Diagnostik telah dicatat.',
    watchdogCloseNamed: 'Tutup "{title}"',
    rendererGoneTitle: 'Dokumen berhenti tiba-tiba',
    rendererGoneBody:
      '“{title}” tertutup tiba-tiba ({reason}). Dokumen yang sangat besar bisa membutuhkan memori lebih banyak daripada yang masih kosong di komputer ini.',
    rendererGoneTaskLimit:
      '“{title}” tertutup tiba-tiba ({reason}). Sistem menolak memulai thread baru untuk UniWork Office karena batas {limit} tugas sudah tercapai. Batas ini ditetapkan oleh sistem atau oleh program yang menjalankan UniWork Office (cgroup pids.max / systemd TasksMax); komputer tidak kekurangan memori. Membuka ulang akan gagal lagi sampai batas dinaikkan atau dokumen lain ditutup. Diagnostik sudah dicatat.',
    rendererGoneRetry: 'Buka ulang untuk mencoba lagi, atau tutup.',
    rendererGoneRecorded: 'Diagnostik sudah dicatat.',
    rendererGoneReopen: 'Buka Ulang',
    errFolderRootUnusable: 'Folder yang dipilih tidak dapat dibaca',
    menuFile: 'File',
    menuSectionNew: 'Baru',
    menuOpenInNewWindow: 'Buka di Jendela Baru',
    uwOfflinePin: 'Sediakan offline',
    uwOfflineUnpin: 'Hapus salinan offline',
    uwOfflineUnpinConfirm:
      'Salinan yang diunduh akan dihapus dari komputer ini. Draf dan penyimpanan dalam antrean tetap disimpan.',
    uwOfflineUnpinShort: 'Lepas sematan',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Spreadsheet tanpa judul',
    untitledDoc: 'Dokumen tanpa judul',
    untitledDeck: 'Presentasi tanpa judul',
    untitledMarkdown: 'Markdown tanpa judul',
    untitledHtml: 'HTML tanpa judul',
    untitledPdf: 'PDF tanpa judul',
    untitledTxt: 'Teks tanpa judul',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Teks biasa',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Ekspor sebagai PDF…',
    menuExportImages: 'Ekspor sebagai gambar…',
    menuExportHtml: 'Ekspor sebagai HTML satu file…',
    menuOpenInDocs: 'Konversi dan buka di Docs',
    menuPrint: 'Cetak…',
    menuOpen: 'Buka…',
    menuSave: 'Simpan',
    menuSaveAs: 'Simpan Sebagai…',
    menuClose: 'Tutup',
    menuEdit: 'Edit',
    menuView: 'Tampilan',
    menuUiZoomIn: 'Perbesar Antarmuka',
    menuUiZoomOut: 'Perkecil Antarmuka',
    menuUiZoomReset: 'Atur Ulang Skala Antarmuka ke 100%',
    menuWindow: 'Jendela',
    menuHome: 'Beranda',
    backToHome: 'Kembali ke Beranda',
    saveToUniWork: 'Simpan ke UniWork',
    uwOpening: 'Membuka dari UniWork…',
    uwSaving: 'Menyimpan ke UniWork…',
    uwSavedVersion: 'Disimpan sebagai v{version}',
    uwSaveFailed: 'Gagal menyimpan ke UniWork',
    uwVersionConflict: 'Ada versi lebih baru. File lokal tetap ada.',
    uwAccessDenied: 'Akses dicabut. File lokal tetap ada.',
    uwSessionExpired: 'Sesi UniWork kedaluwarsa.',
    uwUnsupported: 'Jenis file ini tidak dapat dibuka dari UniWork.',
    dlgOpenTitle: 'Buka File',
    filterSupported: 'File yang Didukung',
    filterWord: 'Dokumen Word',
    filterExcel: 'Buku Kerja Excel',
    filterPpt: 'Presentasi PowerPoint',
    filterMarkdown: 'File teks (Markdown, TXT, JSON)',
    filterHtml: 'Dokumen HTML',
    filterPdf: 'Dokumen PDF',
    errBadArgs: 'Argumen tidak valid',
    errBadName: 'Nama file tidak valid',
    errBadExtension: 'Ekstensi itu tidak didukung dan berkas tidak akan bisa dibuka',
    errMissing: 'File tidak ditemukan',
    errExists: 'File dengan nama tersebut sudah ada',
    errRenameFailed: 'Gagal mengganti nama',
    errPdfSaveAsFailed: 'Gagal menyimpan salinan PDF',
    menuTabsNotShown: 'Tab yang tidak ditampilkan',
    errNewTabFailed: 'Gagal membuat dokumen baru',
    errDuplicateFailed: 'Tidak dapat menduplikasi berkas',
    errUnsupportedExt: 'file .{ext} tidak didukung',
    copySuffix: 'salinan',
    menuHelp: 'Bantuan',
    thirdPartyNotices: 'Pemberitahuan Perangkat Lunak Pihak Ketiga',
    menuExportDocx: 'Ekspor sebagai Word…',
    btnCancel: 'Batal',
    pdfDocxFailedMsg: 'Gagal mengekspor sebagai Word',
    pdfDocxBusyMsg: 'Ekspor ke Word sedang berlangsung. Harap tunggu hingga selesai.',
    menuExportPptx: 'Ekspor sebagai PowerPoint…',
    pdfPptxFailedMsg: 'Gagal mengekspor sebagai PowerPoint',
    pdfPptxBusyMsg: 'Ekspor sedang berlangsung. Harap tunggu hingga selesai.',
    pdfPptxLocalScannedDetail:
      'Setiap halaman diekspor sebagai gambar; teks pada slide tidak dapat diedit.',
    menuExportXlsx: 'Ekspor sebagai Excel…',
    pdfXlsxFailedMsg: 'Gagal mengekspor sebagai Excel',
    pdfXlsxBusyMsg: 'Ekspor sedang berlangsung. Harap tunggu hingga selesai.',
    pdfXlsxLocalScannedDetail:
      'Halaman hasil pindaian tidak dapat diubah menjadi sel; lembar kerja setiap halaman berisi baris pemberitahuan.',
    pdfXlsxLocalSkippedMsg: 'Beberapa halaman tidak diubah menjadi sel',
    pdfXlsxLocalSkippedDetail:
      'Halaman {pages} tidak dapat diubah menjadi sel; lembar kerjanya berisi baris pemberitahuan.',
    pdfDocxLocalScannedMsg: 'Dokumen hasil pindaian terdeteksi',
    pdfDocxLocalScannedDetail:
      'Halaman diekspor sebagai gambar untuk mempertahankan tampilannya. Tidak ada teks yang dapat diedit yang berhasil dikenali.',
    pdfDocxLocalDegradedMsg: 'Beberapa halaman diekspor sebagai gambar',
    pdfDocxLocalDegradedDetail:
      'Halaman {pages} tidak dapat direkonstruksi dengan andal dan diekspor sebagai gambar satu halaman penuh.',
    pdfDocxLocalOcrMsg: 'Halaman pindaian diubah menjadi teks yang dapat diedit',
    pdfDocxLocalOcrDetail:
      'Halaman {pages} adalah hasil pindaian; teksnya dipulihkan dengan OCR lokal. Harap periksa hasilnya.',
    pdfDocxLocalEncryptedDetail:
      'PDF ini terenkripsi dan tidak dapat dibuka tanpa kata sandi yang benar.',
    pdfDocxLocalUnsupportedEncDetail:
      'PDF ini menggunakan enkripsi berbasis sertifikat atau enkripsi yang tidak didukung dan tidak dapat dikonversi.',
    pdfPwdTitle: 'Masukkan Kata Sandi',
    pdfPwdPrompt: 'PDF ini terenkripsi. Masukkan kata sandi untuk membukanya:',
    pdfPwdRetryPrompt: 'Kata sandi salah. Silakan coba lagi.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Memverifikasi kata sandi…',
    pdfPwdLabel: 'Kata sandi',
    pdfPwdPlaceholder: 'Masukkan kata sandi buka',
    pdfPwdShow: 'Tampilkan kata sandi',
    pdfPwdHide: 'Sembunyikan kata sandi',
    pdfDocxLocalCorruptDetail:
      'File rusak atau bukan PDF yang valid sehingga tidak dapat dikonversi.',
    pdfDocxLocalCrashedDetail: 'Proses konversi berhenti secara tidak terduga. Silakan coba lagi.',
    dlgPickSaveDir: 'Pilih Lokasi Penyimpanan Default',
    errSaveDirUnusable:
      'Folder yang dipilih tidak dapat ditulis dan tidak bisa digunakan sebagai lokasi penyimpanan default',
    uwSourceViewSaveHint: 'File ini hanya untuk dilihat — perubahan tidak disimpan.',
    uwSourceViewCopyHint: 'Untuk mendapatkan salinan, gunakan Unduh di daftar Dokumen.',
  },
  ru: {
    dlgAddFolderRoot: 'Добавить папку на главную',
    watchdogTitle: 'Документ потребляет слишком много ресурсов',
    watchdogBody:
      '«{title}» уже несколько минут использует много памяти или процессора ({memory} МБ, {cpu}% CPU). Можно подождать ещё или закрыть документ (при несохранённых изменениях сначала будет предложено сохранить). Диагностика записана.',
    watchdogWait: 'Подождать',
    watchdogClose: 'Закрыть документ',
    watchdogIgnore: 'Больше не напоминать',
    watchdogSharedTitle: 'Документы потребляют слишком много ресурсов',
    watchdogSharedBody:
      '{count} документов в этом окне используют общий процесс рендеринга, который уже несколько минут потребляет много памяти или процессора (всего {memory} МБ, {cpu}% CPU). Можно подождать ещё или закрыть любой из них (при несохранённых изменениях сначала будет предложено сохранить). Диагностика записана.',
    watchdogCloseNamed: 'Закрыть «{title}»',
    rendererGoneTitle: 'Документ неожиданно остановлен',
    rendererGoneBody:
      '«{title}» неожиданно закрылся ({reason}). Очень большому документу может требоваться больше памяти, чем свободно на этом компьютере.',
    rendererGoneTaskLimit:
      '«{title}» неожиданно закрылся ({reason}). Система отказалась запускать новые потоки для UniWork Office, потому что достигнут лимит в {limit} задач. Этот лимит задан системой или программой, запустившей UniWork Office (cgroup pids.max / systemd TasksMax); памяти на компьютере достаточно. Повторное открытие снова завершится ошибкой, пока лимит не будет увеличен или не будут закрыты другие документы. Диагностика записана.',
    rendererGoneRetry: 'Откройте его снова или закройте.',
    rendererGoneRecorded: 'Диагностика записана.',
    rendererGoneReopen: 'Открыть снова',
    errFolderRootUnusable: 'Не удалось прочитать выбранную папку',
    menuFile: 'Файл',
    menuSectionNew: 'Создать',
    menuOpenInNewWindow: 'Открыть в новом окне',
    uwOfflinePin: 'Сделать доступным офлайн',
    uwOfflineUnpin: 'Удалить офлайн-копию',
    uwOfflineUnpinConfirm:
      'Загруженная копия будет удалена с этого компьютера. Черновики и сохранения в очереди останутся.',
    uwOfflineUnpinShort: 'Открепить',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Таблица без названия',
    untitledDoc: 'Документ без названия',
    untitledDeck: 'Презентация без названия',
    untitledMarkdown: 'Markdown без названия',
    untitledHtml: 'HTML без названия',
    untitledPdf: 'PDF без названия',
    untitledTxt: 'Текст без названия',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Обычный текст',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Экспортировать в PDF…',
    menuExportImages: 'Экспорт в изображения…',
    menuExportHtml: 'Экспортировать в один файл HTML…',
    menuOpenInDocs: 'Преобразовать и открыть в Docs',
    menuPrint: 'Печать…',
    menuOpen: 'Открыть…',
    menuSave: 'Сохранить',
    menuSaveAs: 'Сохранить как…',
    menuClose: 'Закрыть',
    menuEdit: 'Правка',
    menuView: 'Вид',
    menuUiZoomIn: 'Увеличить интерфейс',
    menuUiZoomOut: 'Уменьшить интерфейс',
    menuUiZoomReset: 'Сбросить масштаб интерфейса к 100%',
    menuWindow: 'Окно',
    menuHome: 'Главная',
    backToHome: 'Вернуться на главную',
    saveToUniWork: 'Сохранить в UniWork',
    uwOpening: 'Открытие из UniWork…',
    uwSaving: 'Сохранение в UniWork…',
    uwSavedVersion: 'Сохранено как v{version}',
    uwSaveFailed: 'Не удалось сохранить в UniWork',
    uwVersionConflict: 'Есть более новая версия. Локальный файл сохранён.',
    uwAccessDenied: 'Доступ отозван. Локальный файл сохранён.',
    uwSessionExpired: 'Сеанс UniWork истёк.',
    uwUnsupported: 'Этот тип файла нельзя открыть из UniWork.',
    dlgOpenTitle: 'Открытие файла',
    filterSupported: 'Поддерживаемые файлы',
    filterWord: 'Документы Word',
    filterExcel: 'Книги Excel',
    filterPpt: 'Презентации PowerPoint',
    filterMarkdown: 'Текстовые файлы (Markdown, TXT, JSON)',
    filterHtml: 'Документы HTML',
    filterPdf: 'Документы PDF',
    errBadArgs: 'Недопустимые аргументы',
    errBadName: 'Недопустимое имя файла',
    errBadExtension: 'Это расширение не поддерживается, и файл больше не откроется',
    errMissing: 'Файл не найден',
    errExists: 'Файл с таким именем уже существует',
    errRenameFailed: 'Не удалось переименовать',
    errPdfSaveAsFailed: 'Не удалось сохранить копию PDF',
    menuTabsNotShown: 'Не показанные вкладки',
    errNewTabFailed: 'Не удалось создать новый документ',
    errDuplicateFailed: 'Не удалось создать копию файла',
    errUnsupportedExt: 'файлы .{ext} не поддерживаются',
    copySuffix: 'копия',
    menuHelp: 'Справка',
    thirdPartyNotices: 'Уведомления о стороннем ПО',
    menuExportDocx: 'Экспортировать в Word…',
    btnCancel: 'Отмена',
    pdfDocxFailedMsg: 'Не удалось экспортировать в Word',
    pdfDocxBusyMsg: 'Экспорт в Word уже выполняется. Дождитесь его завершения.',
    menuExportPptx: 'Экспортировать в PowerPoint…',
    pdfPptxFailedMsg: 'Не удалось экспортировать в PowerPoint',
    pdfPptxBusyMsg: 'Экспорт уже выполняется. Дождитесь его завершения.',
    pdfPptxLocalScannedDetail:
      'Каждая страница экспортирована как изображение; текст на слайдах нельзя редактировать.',
    menuExportXlsx: 'Экспортировать в Excel…',
    pdfXlsxFailedMsg: 'Не удалось экспортировать в Excel',
    pdfXlsxBusyMsg: 'Экспорт уже выполняется. Дождитесь его завершения.',
    pdfXlsxLocalScannedDetail:
      'Отсканированные страницы нельзя преобразовать в ячейки; на листе каждой страницы добавлена строка с уведомлением.',
    pdfXlsxLocalSkippedMsg: 'Некоторые страницы не были преобразованы в ячейки',
    pdfXlsxLocalSkippedDetail:
      'Страницы {pages} не удалось преобразовать в ячейки; на их листах добавлена строка с уведомлением.',
    pdfDocxLocalScannedMsg: 'Обнаружен отсканированный документ',
    pdfDocxLocalScannedDetail:
      'Страницы экспортированы как изображения, чтобы сохранить их вид. Редактируемый текст распознать не удалось.',
    pdfDocxLocalDegradedMsg: 'Некоторые страницы экспортированы как изображения',
    pdfDocxLocalDegradedDetail:
      'Страницы {pages} не удалось надёжно реконструировать; они экспортированы как полностраничные изображения.',
    pdfDocxLocalOcrMsg: 'Отсканированные страницы преобразованы в редактируемый текст',
    pdfDocxLocalOcrDetail:
      'Страницы {pages} были сканами; текст восстановлен локальным OCR. Проверьте результат.',
    pdfDocxLocalEncryptedDetail:
      'Этот PDF зашифрован, и его не удалось открыть без правильного пароля.',
    pdfDocxLocalUnsupportedEncDetail:
      'Этот PDF использует шифрование на основе сертификата или другое неподдерживаемое шифрование и не может быть преобразован.',
    pdfPwdTitle: 'Введите пароль',
    pdfPwdPrompt: 'Этот PDF зашифрован. Введите пароль, чтобы открыть его:',
    pdfPwdRetryPrompt: 'Неверный пароль. Попробуйте ещё раз.',
    pdfPwdOk: 'ОК',
    pdfPwdVerifying: 'Проверка пароля…',
    pdfPwdLabel: 'Пароль',
    pdfPwdPlaceholder: 'Введите пароль для открытия',
    pdfPwdShow: 'Показать пароль',
    pdfPwdHide: 'Скрыть пароль',
    pdfDocxLocalCorruptDetail:
      'Файл повреждён или не является корректным PDF, преобразование невозможно.',
    pdfDocxLocalCrashedDetail: 'Процесс преобразования неожиданно остановился. Попробуйте ещё раз.',
    dlgPickSaveDir: 'Выбрать папку сохранения по умолчанию',
    errSaveDirUnusable:
      'Выбранная папка недоступна для записи и не может использоваться как папка сохранения по умолчанию',
    uwSourceViewSaveHint: 'Этот файл только для просмотра — изменения не сохраняются.',
    uwSourceViewCopyHint: 'Чтобы получить копию, нажмите «Скачать» в списке документов.',
  },
  ar: {
    dlgAddFolderRoot: 'إضافة مجلد إلى الصفحة الرئيسية',
    watchdogTitle: 'المستند يستهلك موارد كثيرة جدًا',
    watchdogBody:
      'يستهلك "{title}" قدرًا كبيرًا من الذاكرة أو المعالج منذ عدة دقائق (الذاكرة {memory} م.ب، المعالج {cpu}%). يمكنك مواصلة الانتظار أو إغلاق هذا المستند (سيُطلب حفظ التغييرات غير المحفوظة أولًا). تم تسجيل بيانات التشخيص.',
    watchdogWait: 'مواصلة الانتظار',
    watchdogClose: 'إغلاق المستند',
    watchdogIgnore: 'عدم التذكير مجددًا',
    watchdogSharedTitle: 'المستندات تستهلك موارد كثيرة جدًا',
    watchdogSharedBody:
      'تتشارك {count} مستندات في هذه النافذة في محرك عرض واحد، يستهلك قدرًا كبيرًا من الذاكرة أو المعالج منذ عدة دقائق (الإجمالي {memory} م.ب، المعالج {cpu}%). يمكنك مواصلة الانتظار أو إغلاق أي منها (سيُطلب حفظ التغييرات غير المحفوظة أولًا). تم تسجيل بيانات التشخيص.',
    watchdogCloseNamed: 'إغلاق "{title}"',
    rendererGoneTitle: 'توقف مستند بشكل غير متوقع',
    rendererGoneBody:
      'أُغلق «{title}» بشكل غير متوقع ({reason}). قد يحتاج المستند الكبير جدًا إلى ذاكرة أكثر مما هو متاح على هذا الكمبيوتر.',
    rendererGoneTaskLimit:
      'أُغلق «{title}» بشكل غير متوقع ({reason}). رفض النظام بدء خيوط جديدة لـ UniWork Office لأن حد المهام البالغ {limit} قد بُلغ. هذا الحد يضبطه النظام أو البرنامج الذي شغّل UniWork Office (cgroup pids.max / systemd TasksMax)، وليس السبب نقصًا في الذاكرة. ستفشل إعادة الفتح مجددًا إلى أن يُرفع الحد أو تُغلق مستندات أخرى. تم تسجيل معلومات التشخيص.',
    rendererGoneRetry: 'أعد فتحه للمحاولة مجددًا أو أغلقه.',
    rendererGoneRecorded: 'تم تسجيل معلومات التشخيص.',
    rendererGoneReopen: 'إعادة الفتح',
    errFolderRootUnusable: 'لا يمكن قراءة المجلد المحدد',
    menuFile: 'ملف',
    menuSectionNew: 'جديد',
    menuOpenInNewWindow: 'فتح في نافذة جديدة',
    uwOfflinePin: 'إتاحة دون اتصال',
    uwOfflineUnpin: 'إزالة النسخة دون اتصال',
    uwOfflineUnpinConfirm:
      'ستُزال النسخة المنزّلة من هذا الكمبيوتر. يتم الاحتفاظ بالمسودات وعمليات الحفظ في قائمة الانتظار.',
    uwOfflineUnpinShort: 'إلغاء التثبيت',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'جدول بيانات بلا عنوان',
    untitledDoc: 'مستند بدون عنوان',
    untitledDeck: 'عرض تقديمي بدون عنوان',
    untitledMarkdown: 'Markdown بدون عنوان',
    untitledHtml: 'HTML بدون عنوان',
    untitledPdf: 'PDF بدون عنوان',
    untitledTxt: 'نص بدون عنوان',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'نص عادي',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'تصدير بتنسيق PDF…',
    menuExportImages: 'تصدير كصور…',
    menuExportHtml: 'تصدير كملف HTML واحد…',
    menuOpenInDocs: 'التحويل والفتح في Docs',
    menuPrint: 'طباعة…',
    menuOpen: 'فتح…',
    menuSave: 'حفظ',
    menuSaveAs: 'حفظ باسم…',
    menuClose: 'إغلاق',
    menuEdit: 'تحرير',
    menuView: 'عرض',
    menuUiZoomIn: 'تكبير واجهة المستخدم',
    menuUiZoomOut: 'تصغير واجهة المستخدم',
    menuUiZoomReset: 'إعادة تعيين مقياس الواجهة إلى 100%',
    menuWindow: 'نافذة',
    menuHome: 'الصفحة الرئيسية',
    backToHome: 'العودة إلى الصفحة الرئيسية',
    saveToUniWork: 'حفظ إلى UniWork',
    uwOpening: 'جارٍ الفتح من UniWork…',
    uwSaving: 'جارٍ الحفظ إلى UniWork…',
    uwSavedVersion: 'تم الحفظ كـ v{version}',
    uwSaveFailed: 'فشل الحفظ إلى UniWork',
    uwVersionConflict: 'يوجد إصدار أحدث. تم الاحتفاظ بالملف المحلي.',
    uwAccessDenied: 'تم سحب الوصول. تم الاحتفاظ بالملف المحلي.',
    uwSessionExpired: 'انتهت جلسة UniWork.',
    uwUnsupported: 'لا يمكن فتح هذا النوع من UniWork.',
    dlgOpenTitle: 'فتح ملف',
    filterSupported: 'الملفات المدعومة',
    filterWord: 'مستندات Word',
    filterExcel: 'مصنفات Excel',
    filterPpt: 'عروض PowerPoint التقديمية',
    filterMarkdown: 'ملفات نصية (Markdown, TXT, JSON)',
    filterHtml: 'مستندات HTML',
    filterPdf: 'مستندات PDF',
    errBadArgs: 'وسيطات غير صالحة',
    errBadName: 'اسم ملف غير صالح',
    errBadExtension: 'هذه الامتداد غير مدعوم وسيصبح الملف غير قابل للفتح',
    errMissing: 'الملف غير موجود',
    errExists: 'يوجد ملف بالاسم نفسه بالفعل',
    errRenameFailed: 'فشلت إعادة التسمية',
    errPdfSaveAsFailed: 'تعذّر حفظ نسخة PDF',
    menuTabsNotShown: 'علامات التبويب غير المعروضة',
    errNewTabFailed: 'تعذّر إنشاء المستند الجديد',
    errDuplicateFailed: 'تعذر تكرار الملف',
    errUnsupportedExt: 'ملفات .{ext} غير مدعومة',
    copySuffix: 'نسخة',
    menuHelp: 'تعليمات',
    thirdPartyNotices: 'إشعارات برامج الجهات الخارجية',
    menuExportDocx: 'تصدير كملف Word…',
    btnCancel: 'إلغاء',
    pdfDocxFailedMsg: 'فشل التصدير كملف Word',
    pdfDocxBusyMsg: 'يجري حاليًا تصدير إلى Word. يُرجى الانتظار حتى يكتمل.',
    menuExportPptx: 'تصدير كملف PowerPoint…',
    pdfPptxFailedMsg: 'فشل التصدير كملف PowerPoint',
    pdfPptxBusyMsg: 'هناك عملية تصدير قيد التنفيذ. يرجى الانتظار حتى تكتمل.',
    pdfPptxLocalScannedDetail: 'تم تصدير كل صفحة كصورة؛ النص في الشرائح غير قابل للتحرير.',
    menuExportXlsx: 'تصدير كملف Excel…',
    pdfXlsxFailedMsg: 'فشل التصدير كملف Excel',
    pdfXlsxBusyMsg: 'هناك عملية تصدير قيد التنفيذ. يرجى الانتظار حتى تكتمل.',
    pdfXlsxLocalScannedDetail:
      'لا يمكن تحويل الصفحات الممسوحة ضوئيًا إلى خلايا؛ تحتوي ورقة كل صفحة على صف تنبيه بدلاً من ذلك.',
    pdfXlsxLocalSkippedMsg: 'لم يتم تحويل بعض الصفحات إلى خلايا',
    pdfXlsxLocalSkippedDetail:
      'تعذر تحويل الصفحات {pages} إلى خلايا؛ تحتوي أوراقها على صف تنبيه بدلاً من ذلك.',
    pdfDocxLocalScannedMsg: 'تم اكتشاف مستند ممسوح ضوئيًا',
    pdfDocxLocalScannedDetail:
      'تم تصدير الصفحات كصور للحفاظ على مظهرها. لم يتم التعرف على أي نص قابل للتحرير.',
    pdfDocxLocalDegradedMsg: 'تم تصدير بعض الصفحات كصور',
    pdfDocxLocalDegradedDetail:
      'تعذّرت إعادة بناء الصفحات {pages} بشكل موثوق، وتم تصديرها كصور لكامل الصفحة.',
    pdfDocxLocalOcrMsg: 'تم تحويل الصفحات الممسوحة ضوئيًا إلى نص قابل للتحرير',
    pdfDocxLocalOcrDetail:
      'الصفحات {pages} كانت صورًا ممسوحة؛ تم استرداد النص عبر OCR المحلي. يُرجى مراجعة النتيجة.',
    pdfDocxLocalEncryptedDetail: 'هذا الملف PDF مشفّر وتعذّر فتحه دون كلمة المرور الصحيحة.',
    pdfDocxLocalUnsupportedEncDetail:
      'يستخدم ملف PDF هذا تشفيرًا قائمًا على الشهادات أو تشفيرًا غير مدعوم ولا يمكن تحويله.',
    pdfPwdTitle: 'إدخال كلمة المرور',
    pdfPwdPrompt: 'هذا الملف PDF مشفّر. أدخل كلمة المرور لفتحه:',
    pdfPwdRetryPrompt: 'كلمة المرور غير صحيحة. حاول مرة أخرى.',
    pdfPwdOk: 'موافق',
    pdfPwdVerifying: 'جارٍ التحقق من كلمة المرور…',
    pdfPwdLabel: 'كلمة المرور',
    pdfPwdPlaceholder: 'أدخل كلمة مرور الفتح',
    pdfPwdShow: 'إظهار كلمة المرور',
    pdfPwdHide: 'إخفاء كلمة المرور',
    pdfDocxLocalCorruptDetail: 'الملف تالف أو ليس ملف PDF صالحًا ولا يمكن تحويله.',
    pdfDocxLocalCrashedDetail: 'توقفت عملية التحويل بشكل غير متوقع. يُرجى المحاولة مرة أخرى.',
    dlgPickSaveDir: 'اختيار موقع الحفظ الافتراضي',
    errSaveDirUnusable: 'المجلد المحدد غير قابل للكتابة ولا يمكن استخدامه كموقع حفظ افتراضي',
    uwSourceViewSaveHint: 'هذا الملف للعرض فقط — لا يتم حفظ التغييرات.',
    uwSourceViewCopyHint: 'للحصول على نسخة، استخدم «تنزيل» في قائمة المستندات.',
  },
  pt: {
    dlgAddFolderRoot: 'Adicionar pasta à página inicial',
    watchdogTitle: 'O documento está consumindo muitos recursos',
    watchdogBody:
      '"{title}" está usando muita memória ou CPU há vários minutos ({memory} MB, {cpu}% de CPU). Você pode aguardar ou fechar o documento (será solicitado que salve as alterações pendentes primeiro). O diagnóstico foi registrado.',
    watchdogWait: 'Continuar aguardando',
    watchdogClose: 'Fechar documento',
    watchdogIgnore: 'Não lembrar novamente',
    watchdogSharedTitle: 'Os documentos estão consumindo muitos recursos',
    watchdogSharedBody:
      'Os {count} documentos nesta janela compartilham um único renderizador, que está usando muita memória ou CPU há vários minutos ({memory} MB, {cpu}% de CPU no total). Você pode aguardar ou fechar qualquer um deles (será solicitado que salve as alterações pendentes primeiro). O diagnóstico foi registrado.',
    watchdogCloseNamed: 'Fechar "{title}"',
    rendererGoneTitle: 'Um documento parou inesperadamente',
    rendererGoneBody:
      '“{title}” fechou inesperadamente ({reason}). Um documento muito grande pode precisar de mais memória do que este computador tem livre.',
    rendererGoneTaskLimit:
      '“{title}” fechou inesperadamente ({reason}). O sistema se recusou a iniciar novas threads para o UniWork Office porque o limite de {limit} tarefas foi atingido. Esse limite é definido pelo sistema ou pelo programa que iniciou o UniWork Office (cgroup pids.max / systemd TasksMax); não falta memória no computador. Reabrir vai falhar de novo até que o limite seja aumentado ou outros documentos sejam fechados. Os diagnósticos foram registrados.',
    rendererGoneRetry: 'Reabra-o para tentar de novo ou feche-o.',
    rendererGoneRecorded: 'Os diagnósticos foram registrados.',
    rendererGoneReopen: 'Reabrir',
    errFolderRootUnusable: 'Não é possível ler a pasta selecionada',
    menuFile: 'Arquivo',
    menuSectionNew: 'Novo',
    menuOpenInNewWindow: 'Abrir em nova janela',
    uwOfflinePin: 'Disponibilizar offline',
    uwOfflineUnpin: 'Remover cópia offline',
    uwOfflineUnpinConfirm:
      'A cópia baixada será removida deste computador. Rascunhos e salvamentos na fila são mantidos.',
    uwOfflineUnpinShort: 'Desafixar',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Planilha sem título',
    untitledDoc: 'Documento sem título',
    untitledDeck: 'Apresentação sem título',
    untitledMarkdown: 'Markdown sem título',
    untitledHtml: 'HTML sem título',
    untitledPdf: 'PDF sem título',
    untitledTxt: 'Texto sem título',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Texto simples',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Exportar como PDF…',
    menuExportImages: 'Exportar como imagens…',
    menuExportHtml: 'Exportar como HTML de arquivo único…',
    menuOpenInDocs: 'Converter e abrir no Docs',
    menuPrint: 'Imprimir…',
    menuOpen: 'Abrir…',
    menuSave: 'Salvar',
    menuSaveAs: 'Salvar Como…',
    menuClose: 'Fechar',
    menuEdit: 'Editar',
    menuView: 'Visualização',
    menuUiZoomIn: 'Aumentar a interface',
    menuUiZoomOut: 'Diminuir a interface',
    menuUiZoomReset: 'Redefinir a escala da interface para 100%',
    menuWindow: 'Janela',
    menuHome: 'Início',
    backToHome: 'Voltar ao início',
    saveToUniWork: 'Salvar no UniWork',
    uwOpening: 'Abrindo do UniWork…',
    uwSaving: 'Salvando no UniWork…',
    uwSavedVersion: 'Salvo como v{version}',
    uwSaveFailed: 'Falha ao salvar no UniWork',
    uwVersionConflict: 'Existe uma versão mais nova. O arquivo local foi mantido.',
    uwAccessDenied: 'Acesso removido. O arquivo local foi mantido.',
    uwSessionExpired: 'A sessão do UniWork expirou.',
    uwUnsupported: 'Este tipo de arquivo não pode ser aberto pelo UniWork.',
    dlgOpenTitle: 'Abrir arquivo',
    filterSupported: 'Arquivos compatíveis',
    filterWord: 'Documentos do Word',
    filterExcel: 'Pastas de trabalho do Excel',
    filterPpt: 'Apresentações do PowerPoint',
    filterMarkdown: 'Arquivos de texto (Markdown, TXT, JSON)',
    filterHtml: 'Documentos HTML',
    filterPdf: 'Documentos PDF',
    errBadArgs: 'Argumentos inválidos',
    errBadName: 'Nome de arquivo inválido',
    errBadExtension: 'Essa extensão não é suportada e o arquivo deixaria de abrir',
    errMissing: 'Arquivo não encontrado',
    errExists: 'Já existe um arquivo com esse nome',
    errRenameFailed: 'Falha ao renomear',
    errPdfSaveAsFailed: 'Falha ao salvar a cópia do PDF',
    menuTabsNotShown: 'Abas não exibidas',
    errNewTabFailed: 'Falha ao criar o novo documento',
    errDuplicateFailed: 'Não foi possível duplicar o arquivo',
    errUnsupportedExt: 'arquivos .{ext} não são suportados',
    copySuffix: 'cópia',
    menuHelp: 'Ajuda',
    thirdPartyNotices: 'Avisos de software de terceiros',
    menuExportDocx: 'Exportar como Word…',
    btnCancel: 'Cancelar',
    pdfDocxFailedMsg: 'Falha ao exportar como Word',
    pdfDocxBusyMsg: 'Já há uma exportação para Word em andamento. Aguarde a conclusão.',
    menuExportPptx: 'Exportar como PowerPoint…',
    pdfPptxFailedMsg: 'Falha ao exportar como PowerPoint',
    pdfPptxBusyMsg: 'Já há uma exportação em andamento. Aguarde a conclusão.',
    pdfPptxLocalScannedDetail:
      'Cada página foi exportada como imagem; o texto dos slides não é editável.',
    menuExportXlsx: 'Exportar como Excel…',
    pdfXlsxFailedMsg: 'Falha ao exportar como Excel',
    pdfXlsxBusyMsg: 'Já há uma exportação em andamento. Aguarde a conclusão.',
    pdfXlsxLocalScannedDetail:
      'Páginas digitalizadas não podem ser convertidas em células; a planilha de cada página contém uma linha de aviso.',
    pdfXlsxLocalSkippedMsg: 'Algumas páginas não foram convertidas em células',
    pdfXlsxLocalSkippedDetail:
      'As páginas {pages} não puderam ser convertidas em células; suas planilhas contêm uma linha de aviso.',
    pdfDocxLocalScannedMsg: 'Documento digitalizado detectado',
    pdfDocxLocalScannedDetail:
      'As páginas foram exportadas como imagens para preservar a aparência. Não foi possível reconhecer texto editável.',
    pdfDocxLocalDegradedMsg: 'Algumas páginas foram exportadas como imagens',
    pdfDocxLocalDegradedDetail:
      'As páginas {pages} não puderam ser reconstruídas de forma confiável e foram exportadas como imagens de página inteira.',
    pdfDocxLocalOcrMsg: 'Páginas digitalizadas convertidas em texto editável',
    pdfDocxLocalOcrDetail:
      'As páginas {pages} eram digitalizações; o texto foi recuperado com OCR local. Revise o resultado.',
    pdfDocxLocalEncryptedDetail:
      'Este PDF está criptografado e não pôde ser aberto sem a senha correta.',
    pdfDocxLocalUnsupportedEncDetail:
      'Este PDF usa criptografia baseada em certificado ou outra criptografia sem suporte e não pode ser convertido.',
    pdfPwdTitle: 'Digitar senha',
    pdfPwdPrompt: 'Este PDF está criptografado. Digite a senha para abri-lo:',
    pdfPwdRetryPrompt: 'Senha incorreta. Tente novamente.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Verificando a senha…',
    pdfPwdLabel: 'Senha',
    pdfPwdPlaceholder: 'Digite a senha de abertura',
    pdfPwdShow: 'Mostrar senha',
    pdfPwdHide: 'Ocultar senha',
    pdfDocxLocalCorruptDetail:
      'O arquivo está danificado ou não é um PDF válido e não pode ser convertido.',
    pdfDocxLocalCrashedDetail: 'O processo de conversão parou inesperadamente. Tente novamente.',
    dlgPickSaveDir: 'Escolher local de salvamento padrão',
    errSaveDirUnusable:
      'A pasta selecionada não permite gravação e não pode ser usada como local de salvamento padrão',
    uwSourceViewSaveHint: 'Este arquivo é somente leitura — as alterações não são salvas.',
    uwSourceViewCopyHint: 'Para obter uma cópia, use Baixar na lista de documentos.',
  },
  it: {
    dlgAddFolderRoot: 'Aggiungi cartella alla Home',
    watchdogTitle: 'Il documento sta usando troppe risorse',
    watchdogBody:
      '"{title}" sta usando molta memoria o CPU da diversi minuti ({memory} MB, {cpu}% CPU). Puoi continuare ad attendere o chiudere il documento (ti verrà chiesto prima di salvare le modifiche non salvate). La diagnostica è stata registrata.',
    watchdogWait: 'Continua ad attendere',
    watchdogClose: 'Chiudi documento',
    watchdogIgnore: 'Non ricordare più',
    watchdogSharedTitle: 'I documenti stanno usando troppe risorse',
    watchdogSharedBody:
      'I {count} documenti in questa finestra condividono un unico renderer, che sta usando molta memoria o CPU da diversi minuti ({memory} MB, {cpu}% CPU in totale). Puoi continuare ad attendere o chiudere uno di essi (ti verrà chiesto prima di salvare le modifiche non salvate). La diagnostica è stata registrata.',
    watchdogCloseNamed: 'Chiudi "{title}"',
    rendererGoneTitle: 'Un documento si è interrotto inaspettatamente',
    rendererGoneBody:
      '«{title}» si è chiuso inaspettatamente ({reason}). Un documento molto grande può richiedere più memoria di quella libera su questo computer.',
    rendererGoneTaskLimit:
      '«{title}» si è chiuso inaspettatamente ({reason}). Il sistema ha rifiutato di avviare nuovi thread per UniWork Office perché è stato raggiunto il limite di {limit} attività. Questo limite è impostato dal sistema o dal programma che ha avviato UniWork Office (cgroup pids.max / systemd TasksMax); al computer non manca memoria. La riapertura fallirà di nuovo finché il limite non viene alzato o non vengono chiusi altri documenti. La diagnostica è stata registrata.',
    rendererGoneRetry: 'Riaprilo per riprovare oppure chiudilo.',
    rendererGoneRecorded: 'La diagnostica è stata registrata.',
    rendererGoneReopen: 'Riapri',
    errFolderRootUnusable: 'Impossibile leggere la cartella selezionata',
    menuFile: 'File',
    menuSectionNew: 'Nuovo',
    menuOpenInNewWindow: 'Apri in una nuova finestra',
    uwOfflinePin: 'Rendi disponibile offline',
    uwOfflineUnpin: 'Rimuovi copia offline',
    uwOfflineUnpinConfirm:
      'La copia scaricata verrà rimossa da questo computer. Bozze e salvataggi in coda vengono conservati.',
    uwOfflineUnpinShort: 'Sblocca',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Foglio di calcolo senza titolo',
    untitledDoc: 'Documento senza titolo',
    untitledDeck: 'Presentazione senza titolo',
    untitledMarkdown: 'Markdown senza titolo',
    untitledHtml: 'HTML senza titolo',
    untitledPdf: 'PDF senza titolo',
    untitledTxt: 'Testo senza titolo',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Testo normale',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Esporta come PDF…',
    menuExportImages: 'Esporta come immagini…',
    menuExportHtml: 'Esporta come HTML a file singolo…',
    menuOpenInDocs: 'Converti e apri in Docs',
    menuPrint: 'Stampa…',
    menuOpen: 'Apri…',
    menuSave: 'Salva',
    menuSaveAs: 'Salva con nome…',
    menuClose: 'Chiudi',
    menuEdit: 'Modifica',
    menuView: 'Vista',
    menuUiZoomIn: 'Ingrandisci interfaccia',
    menuUiZoomOut: 'Riduci interfaccia',
    menuUiZoomReset: "Reimposta la scala dell'interfaccia al 100%",
    menuWindow: 'Finestra',
    menuHome: 'Home',
    backToHome: 'Torna alla Home',
    saveToUniWork: 'Salva su UniWork',
    uwOpening: 'Apertura da UniWork…',
    uwSaving: 'Salvataggio su UniWork…',
    uwSavedVersion: 'Salvato come v{version}',
    uwSaveFailed: 'Salvataggio su UniWork non riuscito',
    uwVersionConflict: 'Esiste una versione più recente. Il file locale è stato conservato.',
    uwAccessDenied: 'Accesso revocato. Il file locale è stato conservato.',
    uwSessionExpired: 'La sessione UniWork è scaduta.',
    uwUnsupported: 'Questo tipo di file non può essere aperto da UniWork.',
    dlgOpenTitle: 'Apri file',
    filterSupported: 'File supportati',
    filterWord: 'Documenti Word',
    filterExcel: 'Cartelle di lavoro Excel',
    filterPpt: 'Presentazioni PowerPoint',
    filterMarkdown: 'File di testo (Markdown, TXT, JSON)',
    filterHtml: 'Documenti HTML',
    filterPdf: 'Documenti PDF',
    errBadArgs: 'Argomenti non validi',
    errBadName: 'Nome file non valido',
    errBadExtension: 'Questa estensione non è supportata e il file non si aprirebbe più',
    errMissing: 'File non trovato',
    errExists: 'Esiste già un file con questo nome',
    errRenameFailed: 'Impossibile rinominare',
    errPdfSaveAsFailed: 'Impossibile salvare la copia del PDF',
    menuTabsNotShown: 'Schede non visibili',
    errNewTabFailed: 'Impossibile creare il nuovo documento',
    errDuplicateFailed: 'Impossibile duplicare il file',
    errUnsupportedExt: 'i file .{ext} non sono supportati',
    copySuffix: 'copia',
    menuHelp: 'Aiuto',
    thirdPartyNotices: 'Note sul software di terze parti',
    menuExportDocx: 'Esporta come Word…',
    btnCancel: 'Annulla',
    pdfDocxFailedMsg: 'Esportazione in Word non riuscita',
    pdfDocxBusyMsg: "Un'esportazione in Word è già in corso. Attendi il completamento.",
    menuExportPptx: 'Esporta come PowerPoint…',
    pdfPptxFailedMsg: 'Esportazione come PowerPoint non riuscita',
    pdfPptxBusyMsg: "Un'esportazione è già in corso. Attendere che finisca.",
    pdfPptxLocalScannedDetail:
      'Ogni pagina è stata esportata come immagine; il testo delle diapositive non è modificabile.',
    menuExportXlsx: 'Esporta come Excel…',
    pdfXlsxFailedMsg: 'Esportazione come Excel non riuscita',
    pdfXlsxBusyMsg: "Un'esportazione è già in corso. Attendere che finisca.",
    pdfXlsxLocalScannedDetail:
      'Le pagine scansionate non possono essere convertite in celle; il foglio di ogni pagina contiene una riga di avviso.',
    pdfXlsxLocalSkippedMsg: 'Alcune pagine non sono state convertite in celle',
    pdfXlsxLocalSkippedDetail:
      'Le pagine {pages} non hanno potuto essere convertite in celle; i loro fogli contengono una riga di avviso.',
    pdfDocxLocalScannedMsg: 'Rilevato documento scansionato',
    pdfDocxLocalScannedDetail:
      "Le pagine sono state esportate come immagini per preservarne l'aspetto. Non è stato possibile riconoscere testo modificabile.",
    pdfDocxLocalDegradedMsg: 'Alcune pagine sono state esportate come immagini',
    pdfDocxLocalDegradedDetail:
      'Non è stato possibile ricostruire in modo affidabile le pagine {pages}; sono state esportate come immagini a pagina intera.',
    pdfDocxLocalOcrMsg: 'Pagine scansionate convertite in testo modificabile',
    pdfDocxLocalOcrDetail:
      'Le pagine {pages} erano scansioni; il testo è stato recuperato con OCR locale. Si consiglia di rileggere il risultato.',
    pdfDocxLocalEncryptedDetail:
      'Questo PDF è crittografato e non è stato possibile aprirlo senza la password corretta.',
    pdfDocxLocalUnsupportedEncDetail:
      'Questo PDF usa una crittografia basata su certificati o comunque non supportata e non può essere convertito.',
    pdfPwdTitle: 'Inserisci password',
    pdfPwdPrompt: 'Questo PDF è crittografato. Inserisci la password per aprirlo:',
    pdfPwdRetryPrompt: 'Password errata. Riprova.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Verifica della password…',
    pdfPwdLabel: 'Password',
    pdfPwdPlaceholder: 'Inserisci la password di apertura',
    pdfPwdShow: 'Mostra password',
    pdfPwdHide: 'Nascondi password',
    pdfDocxLocalCorruptDetail:
      'Il file è danneggiato o non è un PDF valido e non può essere convertito.',
    pdfDocxLocalCrashedDetail:
      'Il processo di conversione si è interrotto in modo imprevisto. Riprova.',
    dlgPickSaveDir: 'Scegli la posizione di salvataggio predefinita',
    errSaveDirUnusable:
      'La cartella selezionata non è scrivibile e non può essere usata come posizione di salvataggio predefinita',
    uwSourceViewSaveHint: 'Questo file è in sola lettura — le modifiche non vengono salvate.',
    uwSourceViewCopyHint: 'Per averne una copia, usa Scarica nell’elenco dei documenti.',
  },
  pl: {
    dlgAddFolderRoot: 'Dodaj folder do strony głównej',
    watchdogTitle: 'Dokument zużywa zbyt dużo zasobów',
    watchdogBody:
      '„{title}” od kilku minut zużywa dużo pamięci lub procesora ({memory} MB, {cpu}% CPU). Możesz dalej czekać albo zamknąć dokument (najpierw pojawi się pytanie o zapisanie niezapisanych zmian). Dane diagnostyczne zostały zapisane.',
    watchdogWait: 'Czekaj dalej',
    watchdogClose: 'Zamknij dokument',
    watchdogIgnore: 'Nie przypominaj ponownie',
    watchdogSharedTitle: 'Dokumenty zużywają zbyt dużo zasobów',
    watchdogSharedBody:
      'Dokumenty w tym oknie ({count}) współdzielą jeden proces renderowania, który od kilku minut zużywa dużo pamięci lub procesora (łącznie {memory} MB, {cpu}% CPU). Możesz dalej czekać albo zamknąć dowolny z nich (najpierw pojawi się pytanie o zapisanie niezapisanych zmian). Dane diagnostyczne zostały zapisane.',
    watchdogCloseNamed: 'Zamknij „{title}”',
    rendererGoneTitle: 'Dokument nieoczekiwanie przestał działać',
    rendererGoneBody:
      '„{title}” zamknął się nieoczekiwanie ({reason}). Bardzo duży dokument może potrzebować więcej pamięci, niż ten komputer ma wolnej.',
    rendererGoneTaskLimit:
      '„{title}” zamknął się nieoczekiwanie ({reason}). System odmówił uruchomienia nowych wątków dla UniWork Office, ponieważ osiągnięto limit {limit} zadań. Ten limit ustawia system albo program, który uruchomił UniWork Office (cgroup pids.max / systemd TasksMax); komputerowi nie brakuje pamięci. Ponowne otwarcie znów się nie powiedzie, dopóki limit nie zostanie podniesiony lub inne dokumenty nie zostaną zamknięte. Diagnostyka została zapisana.',
    rendererGoneRetry: 'Otwórz go ponownie albo zamknij.',
    rendererGoneRecorded: 'Diagnostyka została zapisana.',
    rendererGoneReopen: 'Otwórz ponownie',
    errFolderRootUnusable: 'Nie można odczytać wybranego folderu',
    menuFile: 'Plik',
    menuSectionNew: 'Nowy',
    menuOpenInNewWindow: 'Otwórz w nowym oknie',
    uwOfflinePin: 'Udostępnij offline',
    uwOfflineUnpin: 'Usuń kopię offline',
    uwOfflineUnpinConfirm:
      'Pobrana kopia zostanie usunięta z tego komputera. Szkice i zapisy w kolejce zostaną zachowane.',
    uwOfflineUnpinShort: 'Odepnij',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Arkusz bez tytułu',
    untitledDoc: 'Dokument bez tytułu',
    untitledDeck: 'Prezentacja bez tytułu',
    untitledMarkdown: 'Markdown bez tytułu',
    untitledHtml: 'HTML bez tytułu',
    untitledPdf: 'PDF bez tytułu',
    untitledTxt: 'Tekst bez tytułu',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Zwykły tekst',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Eksportuj jako PDF…',
    menuExportImages: 'Eksportuj jako obrazy…',
    menuExportHtml: 'Eksportuj jako pojedynczy plik HTML…',
    menuOpenInDocs: 'Konwertuj i otwórz w Docs',
    menuPrint: 'Drukuj…',
    menuOpen: 'Otwórz…',
    menuSave: 'Zapisz',
    menuSaveAs: 'Zapisz jako…',
    menuClose: 'Zamknij',
    menuEdit: 'Edycja',
    menuView: 'Widok',
    menuUiZoomIn: 'Powiększ interfejs',
    menuUiZoomOut: 'Pomniejsz interfejs',
    menuUiZoomReset: 'Resetuj skalę interfejsu do 100%',
    menuWindow: 'Okno',
    menuHome: 'Strona główna',
    backToHome: 'Wróć do strony głównej',
    saveToUniWork: 'Zapisz w UniWork',
    uwOpening: 'Otwieranie z UniWork…',
    uwSaving: 'Zapisywanie w UniWork…',
    uwSavedVersion: 'Zapisano jako v{version}',
    uwSaveFailed: 'Nie udało się zapisać w UniWork',
    uwVersionConflict: 'Istnieje nowsza wersja. Plik lokalny zachowano.',
    uwAccessDenied: 'Odebrano dostęp. Plik lokalny zachowano.',
    uwSessionExpired: 'Sesja UniWork wygasła.',
    uwUnsupported: 'Tego typu pliku nie można otworzyć z UniWork.',
    dlgOpenTitle: 'Otwieranie pliku',
    filterSupported: 'Obsługiwane pliki',
    filterWord: 'Dokumenty programu Word',
    filterExcel: 'Skoroszyty programu Excel',
    filterPpt: 'Prezentacje programu PowerPoint',
    filterMarkdown: 'Pliki tekstowe (Markdown, TXT, JSON)',
    filterHtml: 'Dokumenty HTML',
    filterPdf: 'Dokumenty PDF',
    errBadArgs: 'Nieprawidłowe argumenty',
    errBadName: 'Nieprawidłowa nazwa pliku',
    errBadExtension: 'To rozszerzenie nie jest obsługiwane i plik przestałby się otwierać',
    errMissing: 'Nie znaleziono pliku',
    errExists: 'Plik o tej nazwie już istnieje',
    errRenameFailed: 'Nie udało się zmienić nazwy',
    errPdfSaveAsFailed: 'Nie udało się zapisać kopii PDF',
    menuTabsNotShown: 'Niewidoczne karty',
    errNewTabFailed: 'Nie udało się utworzyć nowego dokumentu',
    errDuplicateFailed: 'Nie udało się zduplikować pliku',
    errUnsupportedExt: 'pliki .{ext} nie są obsługiwane',
    copySuffix: 'kopia',
    menuHelp: 'Pomoc',
    thirdPartyNotices: 'Informacje o oprogramowaniu innych firm',
    menuExportDocx: 'Eksportuj jako Word…',
    btnCancel: 'Anuluj',
    pdfDocxFailedMsg: 'Eksport do formatu Word nie powiódł się',
    pdfDocxBusyMsg: 'Eksport do formatu Word już trwa. Poczekaj na jego zakończenie.',
    menuExportPptx: 'Eksportuj jako PowerPoint…',
    pdfPptxFailedMsg: 'Eksport jako PowerPoint nie powiódł się',
    pdfPptxBusyMsg: 'Eksport już trwa. Poczekaj na jego zakończenie.',
    pdfPptxLocalScannedDetail:
      'Każda strona została wyeksportowana jako obraz; tekst na slajdach nie jest edytowalny.',
    menuExportXlsx: 'Eksportuj jako Excel…',
    pdfXlsxFailedMsg: 'Eksport jako Excel nie powiódł się',
    pdfXlsxBusyMsg: 'Eksport już trwa. Poczekaj na jego zakończenie.',
    pdfXlsxLocalScannedDetail:
      'Zeskanowanych stron nie można przekształcić w komórki; arkusz każdej strony zawiera wiersz z informacją.',
    pdfXlsxLocalSkippedMsg: 'Niektóre strony nie zostały przekształcone w komórki',
    pdfXlsxLocalSkippedDetail:
      'Stron {pages} nie udało się przekształcić w komórki; ich arkusze zawierają wiersz z informacją.',
    pdfDocxLocalScannedMsg: 'Wykryto zeskanowany dokument',
    pdfDocxLocalScannedDetail:
      'Strony zostały wyeksportowane jako obrazy, aby zachować ich wygląd. Nie udało się rozpoznać edytowalnego tekstu.',
    pdfDocxLocalDegradedMsg: 'Niektóre strony wyeksportowano jako obrazy',
    pdfDocxLocalDegradedDetail:
      'Stron {pages} nie udało się wiarygodnie odtworzyć; wyeksportowano je jako obrazy całych stron.',
    pdfDocxLocalOcrMsg: 'Zeskanowane strony przekonwertowano na edytowalny tekst',
    pdfDocxLocalOcrDetail:
      'Strony {pages} były skanami; tekst odzyskano lokalnym OCR. Sprawdź wynik.',
    pdfDocxLocalEncryptedDetail:
      'Ten PDF jest zaszyfrowany i nie można go otworzyć bez prawidłowego hasła.',
    pdfDocxLocalUnsupportedEncDetail:
      'Ten PDF używa szyfrowania opartego na certyfikatach lub innego nieobsługiwanego szyfrowania i nie można go przekonwertować.',
    pdfPwdTitle: 'Wprowadź hasło',
    pdfPwdPrompt: 'Ten PDF jest zaszyfrowany. Wprowadź hasło, aby go otworzyć:',
    pdfPwdRetryPrompt: 'Nieprawidłowe hasło. Spróbuj ponownie.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Weryfikowanie hasła…',
    pdfPwdLabel: 'Hasło',
    pdfPwdPlaceholder: 'Wprowadź hasło otwarcia',
    pdfPwdShow: 'Pokaż hasło',
    pdfPwdHide: 'Ukryj hasło',
    pdfDocxLocalCorruptDetail:
      'Plik jest uszkodzony lub nie jest prawidłowym plikiem PDF i nie można go przekonwertować.',
    pdfDocxLocalCrashedDetail:
      'Proces konwersji został nieoczekiwanie zatrzymany. Spróbuj ponownie.',
    dlgPickSaveDir: 'Wybierz domyślną lokalizację zapisu',
    errSaveDirUnusable:
      'Wybrany folder nie pozwala na zapis i nie może być domyślną lokalizacją zapisu',
    uwSourceViewSaveHint: 'Ten plik jest tylko do podglądu — zmiany nie są zapisywane.',
    uwSourceViewCopyHint: 'Aby mieć kopię, użyj opcji Pobierz na liście dokumentów.',
  },
  cs: {
    dlgAddFolderRoot: 'Přidat složku na domovskou stránku',
    watchdogTitle: 'Dokument spotřebovává příliš mnoho prostředků',
    watchdogBody:
      '„{title}“ už několik minut využívá hodně paměti nebo procesoru ({memory} MB, {cpu} % CPU). Můžete dál čekat, nebo dokument zavřít (u neuložených změn se nejdřív zeptáme na uložení). Diagnostika byla zaznamenána.',
    watchdogWait: 'Dál čekat',
    watchdogClose: 'Zavřít dokument',
    watchdogIgnore: 'Znovu nepřipomínat',
    watchdogSharedTitle: 'Dokumenty spotřebovávají příliš mnoho prostředků',
    watchdogSharedBody:
      'Dokumenty v tomto okně ({count}) sdílejí jeden renderer, který už několik minut využívá hodně paměti nebo procesoru (celkem {memory} MB, {cpu} % CPU). Můžete dál čekat, nebo zavřít kterýkoli z nich (u neuložených změn se nejdřív zeptáme na uložení). Diagnostika byla zaznamenána.',
    watchdogCloseNamed: 'Zavřít „{title}“',
    rendererGoneTitle: 'Dokument se neočekávaně zastavil',
    rendererGoneBody:
      '„{title}“ se neočekávaně zavřel ({reason}). Velmi velký dokument může potřebovat víc paměti, než má tento počítač volné.',
    rendererGoneTaskLimit:
      '„{title}“ se neočekávaně zavřel ({reason}). Systém odmítl spustit nová vlákna pro UniWork Office, protože byl dosažen limit {limit} úloh. Tento limit nastavuje systém nebo program, který UniWork Office spustil (cgroup pids.max / systemd TasksMax); počítači nechybí paměť. Opětovné otevření znovu selže, dokud se limit nezvýší nebo se nezavřou jiné dokumenty. Diagnostika byla zaznamenána.',
    rendererGoneRetry: 'Otevřete ho znovu, nebo ho zavřete.',
    rendererGoneRecorded: 'Diagnostika byla zaznamenána.',
    rendererGoneReopen: 'Otevřít znovu',
    errFolderRootUnusable: 'Vybranou složku nelze načíst',
    menuFile: 'Soubor',
    menuSectionNew: 'Nový',
    menuOpenInNewWindow: 'Otevřít v novém okně',
    uwOfflinePin: 'Zpřístupnit offline',
    uwOfflineUnpin: 'Odebrat offline kopii',
    uwOfflineUnpinConfirm:
      'Stažená kopie bude z tohoto počítače odstraněna. Koncepty a uložení ve frontě zůstanou.',
    uwOfflineUnpinShort: 'Odepnout',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Sešit bez názvu',
    untitledDoc: 'Dokument bez názvu',
    untitledDeck: 'Prezentace bez názvu',
    untitledMarkdown: 'Markdown bez názvu',
    untitledHtml: 'HTML bez názvu',
    untitledPdf: 'PDF bez názvu',
    untitledTxt: 'Text bez názvu',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Prostý text',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Exportovat jako PDF…',
    menuExportImages: 'Exportovat jako obrázky…',
    menuExportHtml: 'Exportovat jako samostatné HTML…',
    menuOpenInDocs: 'Převést a otevřít v Docs',
    menuPrint: 'Tisk…',
    menuOpen: 'Otevřít…',
    menuSave: 'Uložit',
    menuSaveAs: 'Uložit jako…',
    menuClose: 'Zavřít',
    menuEdit: 'Úpravy',
    menuView: 'Zobrazení',
    menuUiZoomIn: 'Zvětšit rozhraní',
    menuUiZoomOut: 'Zmenšit rozhraní',
    menuUiZoomReset: 'Obnovit měřítko rozhraní na 100%',
    menuWindow: 'Okno',
    menuHome: 'Domů',
    backToHome: 'Zpět na domovskou stránku',
    saveToUniWork: 'Uložit do UniWork',
    uwOpening: 'Otevírání z UniWork…',
    uwSaving: 'Ukládání do UniWork…',
    uwSavedVersion: 'Uloženo jako v{version}',
    uwSaveFailed: 'Uložení do UniWork selhalo',
    uwVersionConflict: 'Existuje novější verze. Místní soubor byl zachován.',
    uwAccessDenied: 'Přístup byl odebrán. Místní soubor byl zachován.',
    uwSessionExpired: 'Relace UniWork vypršela.',
    uwUnsupported: 'Tento typ souboru nelze z UniWork otevřít.',
    dlgOpenTitle: 'Otevřít soubor',
    filterSupported: 'Podporované soubory',
    filterWord: 'Dokumenty Word',
    filterExcel: 'Sešity Excel',
    filterPpt: 'Prezentace PowerPoint',
    filterMarkdown: 'Textové soubory (Markdown, TXT, JSON)',
    filterHtml: 'Dokumenty HTML',
    filterPdf: 'Dokumenty PDF',
    errBadArgs: 'Neplatné argumenty',
    errBadName: 'Neplatný název souboru',
    errBadExtension: 'Toto rozšíření není podporováno a soubor by se neotevíral',
    errMissing: 'Soubor nebyl nalezen',
    errExists: 'Soubor s tímto názvem už existuje',
    errRenameFailed: 'Přejmenování se nezdařilo',
    errPdfSaveAsFailed: 'Kopii PDF se nepodařilo uložit',
    menuTabsNotShown: 'Nezobrazené karty',
    errNewTabFailed: 'Nový dokument se nepodařilo vytvořit',
    errDuplicateFailed: 'Soubor se nepodařilo duplikovat',
    errUnsupportedExt: 'Soubory .{ext} nejsou podporovány',
    copySuffix: 'kopie',
    menuHelp: 'Nápověda',
    thirdPartyNotices: 'Informace o softwaru třetích stran',
    menuExportDocx: 'Exportovat jako Word…',
    btnCancel: 'Zrušit',
    pdfDocxFailedMsg: 'Export do Wordu se nezdařil',
    pdfDocxBusyMsg: 'Export do Wordu už probíhá. Počkejte, až se dokončí.',
    menuExportPptx: 'Exportovat jako PowerPoint…',
    pdfPptxFailedMsg: 'Export do PowerPointu se nezdařil',
    pdfPptxBusyMsg: 'Export už probíhá. Počkejte, až se dokončí.',
    pdfPptxLocalScannedDetail:
      'Každá stránka byla exportována jako celostránkový obrázek; text na snímcích nelze upravovat.',
    menuExportXlsx: 'Exportovat jako Excel…',
    pdfXlsxFailedMsg: 'Export do Excelu se nezdařil',
    pdfXlsxBusyMsg: 'Export už probíhá. Počkejte, až se dokončí.',
    pdfXlsxLocalScannedDetail:
      'Naskenované stránky nelze převést na buňky; list každé stránky místo toho obsahuje řádek s upozorněním.',
    pdfXlsxLocalSkippedMsg: 'Některé stránky nebyly převedeny na buňky',
    pdfXlsxLocalSkippedDetail:
      'Stránky {pages} nebylo možné převést na buňky; jejich listy místo toho obsahují řádek s upozorněním.',
    pdfDocxLocalScannedMsg: 'Zjištěn naskenovaný dokument',
    pdfDocxLocalScannedDetail:
      'Stránky byly exportovány jako obrázky, aby se zachoval jejich vzhled; nepodařilo se rozpoznat žádný upravitelný text.',
    pdfDocxLocalDegradedMsg: 'Některé stránky byly exportovány jako obrázky',
    pdfDocxLocalDegradedDetail:
      'Stránky {pages} nebylo možné spolehlivě rekonstruovat a byly exportovány jako celostránkové obrázky.',
    pdfDocxLocalOcrMsg: 'Naskenované stránky převedeny na upravitelný text',
    pdfDocxLocalOcrDetail:
      'Stránky {pages} byly skeny; jejich text byl obnoven pomocí OCR v zařízení. Výsledek si prosím zkontrolujte.',
    pdfDocxLocalEncryptedDetail: 'Toto PDF je šifrované a bez správného hesla ho nelze otevřít.',
    pdfDocxLocalUnsupportedEncDetail:
      'Toto PDF používá šifrování založené na certifikátu nebo jiné nepodporované šifrování a nelze ho převést.',
    pdfPwdTitle: 'Zadejte heslo',
    pdfPwdPrompt: 'Toto PDF je šifrované. Pro otevření zadejte heslo:',
    pdfPwdRetryPrompt: 'Nesprávné heslo. Zkuste to znovu.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Ověřování hesla…',
    pdfPwdLabel: 'Heslo',
    pdfPwdPlaceholder: 'Zadejte heslo pro otevření',
    pdfPwdShow: 'Zobrazit heslo',
    pdfPwdHide: 'Skrýt heslo',
    pdfDocxLocalCorruptDetail: 'Soubor je poškozený nebo není platným PDF a nelze ho převést.',
    pdfDocxLocalCrashedDetail: 'Proces převodu se neočekávaně zastavil. Zkuste to prosím znovu.',
    dlgPickSaveDir: 'Zvolte výchozí umístění pro ukládání',
    errSaveDirUnusable:
      'Do vybrané složky nelze zapisovat a nelze ji použít jako výchozí umístění pro ukládání',
    uwSourceViewSaveHint: 'Tento soubor je pouze pro čtení — změny se neukládají.',
    uwSourceViewCopyHint: 'Kopii získáte pomocí Stáhnout v seznamu dokumentů.',
  },
  nl: {
    dlgAddFolderRoot: 'Map toevoegen aan startpagina',
    watchdogTitle: 'Document gebruikt te veel systeembronnen',
    watchdogBody:
      '"{title}" gebruikt al enkele minuten veel geheugen of CPU ({memory} MB, {cpu}% CPU). U kunt blijven wachten of het document sluiten (bij niet-opgeslagen wijzigingen wordt eerst gevraagd of u wilt opslaan). Diagnostische gegevens zijn vastgelegd.',
    watchdogWait: 'Blijven wachten',
    watchdogClose: 'Document sluiten',
    watchdogIgnore: 'Niet opnieuw herinneren',
    watchdogSharedTitle: 'Documenten gebruiken te veel systeembronnen',
    watchdogSharedBody:
      'De {count} documenten in dit venster delen één renderer, die al enkele minuten veel geheugen of CPU gebruikt (samen {memory} MB, {cpu}% CPU). U kunt blijven wachten of een van de documenten sluiten (bij niet-opgeslagen wijzigingen wordt eerst gevraagd of u wilt opslaan). Diagnostische gegevens zijn vastgelegd.',
    watchdogCloseNamed: '"{title}" sluiten',
    rendererGoneTitle: 'Een document is onverwacht gestopt',
    rendererGoneBody:
      '‘{title}’ is onverwacht gesloten ({reason}). Een heel groot document kan meer geheugen nodig hebben dan deze computer vrij heeft.',
    rendererGoneTaskLimit:
      '‘{title}’ is onverwacht gesloten ({reason}). Het systeem weigerde nieuwe threads voor UniWork Office te starten omdat de limiet van {limit} taken was bereikt. Deze limiet is ingesteld door het systeem of door het programma dat UniWork Office heeft gestart (cgroup pids.max / systemd TasksMax); de computer heeft geen geheugentekort. Opnieuw openen mislukt weer totdat de limiet is verhoogd of andere documenten zijn gesloten. De diagnose is vastgelegd.',
    rendererGoneRetry: 'Open het opnieuw of sluit het.',
    rendererGoneRecorded: 'De diagnose is vastgelegd.',
    rendererGoneReopen: 'Opnieuw openen',
    errFolderRootUnusable: 'De geselecteerde map kan niet worden gelezen',
    menuFile: 'Bestand',
    menuSectionNew: 'Nieuw',
    menuOpenInNewWindow: 'Openen in nieuw venster',
    uwOfflinePin: 'Offline beschikbaar maken',
    uwOfflineUnpin: 'Offlinekopie verwijderen',
    uwOfflineUnpinConfirm:
      'De gedownloade kopie wordt van deze computer verwijderd. Concepten en opslagen in de wachtrij blijven bewaard.',
    uwOfflineUnpinShort: 'Losmaken',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Naamloze spreadsheet',
    untitledDoc: 'Naamloos document',
    untitledDeck: 'Naamloze presentatie',
    untitledMarkdown: 'Naamloos Markdown',
    untitledHtml: 'Naamloos HTML',
    untitledPdf: 'Naamloze PDF',
    untitledTxt: 'Naamloze tekst',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Platte tekst',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Exporteren als PDF…',
    menuExportImages: 'Exporteren als afbeeldingen…',
    menuExportHtml: 'Exporteren als één HTML-bestand…',
    menuOpenInDocs: 'Converteren en openen in Docs',
    menuPrint: 'Afdrukken…',
    menuOpen: 'Openen…',
    menuSave: 'Opslaan',
    menuSaveAs: 'Opslaan als…',
    menuClose: 'Sluiten',
    menuEdit: 'Bewerken',
    menuView: 'Weergave',
    menuUiZoomIn: 'Interface vergroten',
    menuUiZoomOut: 'Interface verkleinen',
    menuUiZoomReset: 'Interfaceschaal herstellen naar 100%',
    menuWindow: 'Venster',
    menuHome: 'Start',
    backToHome: 'Terug naar start',
    saveToUniWork: 'Opslaan in UniWork',
    uwOpening: 'Openen vanuit UniWork…',
    uwSaving: 'Opslaan in UniWork…',
    uwSavedVersion: 'Opgeslagen als v{version}',
    uwSaveFailed: 'Opslaan in UniWork mislukt',
    uwVersionConflict: 'Er is een nieuwere versie. Het lokale bestand is bewaard.',
    uwAccessDenied: 'Toegang ingetrokken. Het lokale bestand is bewaard.',
    uwSessionExpired: 'De UniWork-sessie is verlopen.',
    uwUnsupported: 'Dit bestandstype kan niet vanuit UniWork worden geopend.',
    dlgOpenTitle: 'Bestand openen',
    filterSupported: 'Ondersteunde bestanden',
    filterWord: 'Word-documenten',
    filterExcel: 'Excel-werkmappen',
    filterPpt: 'PowerPoint-presentaties',
    filterMarkdown: 'Tekstbestanden (Markdown, TXT, JSON)',
    filterHtml: 'HTML-documenten',
    filterPdf: 'PDF-documenten',
    errBadArgs: 'Ongeldige argumenten',
    errBadName: 'Ongeldige bestandsnaam',
    errBadExtension: 'Die extensie wordt niet ondersteund en het bestand zou niet meer openen',
    errMissing: 'Bestand niet gevonden',
    errExists: 'Er bestaat al een bestand met die naam',
    errRenameFailed: 'Naam wijzigen mislukt',
    errPdfSaveAsFailed: 'PDF-kopie kon niet worden opgeslagen',
    menuTabsNotShown: 'Niet-zichtbare tabbladen',
    errNewTabFailed: 'Kan het nieuwe document niet maken',
    errDuplicateFailed: 'Kan het bestand niet dupliceren',
    errUnsupportedExt: '.{ext}-bestanden worden niet ondersteund',
    copySuffix: 'kopie',
    menuHelp: 'Help',
    thirdPartyNotices: 'Kennisgevingen over software van derden',
    menuExportDocx: 'Exporteren als Word…',
    btnCancel: 'Annuleren',
    pdfDocxFailedMsg: 'Exporteren als Word mislukt',
    pdfDocxBusyMsg: 'Er is al een Word-export bezig. Wacht tot deze is voltooid.',
    menuExportPptx: 'Exporteren als PowerPoint…',
    pdfPptxFailedMsg: 'Exporteren als PowerPoint mislukt',
    pdfPptxBusyMsg: 'Er is al een export bezig. Wacht tot deze is voltooid.',
    pdfPptxLocalScannedDetail:
      'Elke pagina is als afbeelding geëxporteerd; de tekst op de dia’s is niet bewerkbaar.',
    menuExportXlsx: 'Exporteren als Excel…',
    pdfXlsxFailedMsg: 'Exporteren als Excel mislukt',
    pdfXlsxBusyMsg: 'Er is al een export bezig. Wacht tot deze is voltooid.',
    pdfXlsxLocalScannedDetail:
      "Gescande pagina's kunnen niet naar cellen worden omgezet; het werkblad van elke pagina bevat een meldingsrij.",
    pdfXlsxLocalSkippedMsg: "Sommige pagina's zijn niet naar cellen omgezet",
    pdfXlsxLocalSkippedDetail:
      "Pagina's {pages} konden niet naar cellen worden omgezet; hun werkbladen bevatten een meldingsrij.",
    pdfDocxLocalScannedMsg: 'Gescand document gedetecteerd',
    pdfDocxLocalScannedDetail:
      "De pagina's zijn als afbeeldingen geëxporteerd om hun uiterlijk te behouden. Er kon geen bewerkbare tekst worden herkend.",
    pdfDocxLocalDegradedMsg: "Sommige pagina's zijn als afbeeldingen geëxporteerd",
    pdfDocxLocalDegradedDetail:
      "Pagina's {pages} konden niet betrouwbaar worden gereconstrueerd en zijn als paginagrote afbeeldingen geëxporteerd.",
    pdfDocxLocalOcrMsg: 'Gescande pagina’s omgezet naar bewerkbare tekst',
    pdfDocxLocalOcrDetail:
      'Pagina(’s) {pages} waren scans; de tekst is hersteld met lokale OCR. Controleer het resultaat.',
    pdfDocxLocalEncryptedDetail:
      'Deze PDF is versleuteld en kon niet worden geopend zonder het juiste wachtwoord.',
    pdfDocxLocalUnsupportedEncDetail:
      'Deze PDF gebruikt certificaatgebaseerde of anderszins niet-ondersteunde versleuteling en kan niet worden geconverteerd.',
    pdfPwdTitle: 'Wachtwoord invoeren',
    pdfPwdPrompt: 'Deze PDF is versleuteld. Voer het wachtwoord in om te openen:',
    pdfPwdRetryPrompt: 'Onjuist wachtwoord. Probeer het opnieuw.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Wachtwoord controleren…',
    pdfPwdLabel: 'Wachtwoord',
    pdfPwdPlaceholder: 'Voer het openingswachtwoord in',
    pdfPwdShow: 'Wachtwoord tonen',
    pdfPwdHide: 'Wachtwoord verbergen',
    pdfDocxLocalCorruptDetail:
      'Het bestand is beschadigd of geen geldige PDF en kan niet worden geconverteerd.',
    pdfDocxLocalCrashedDetail: 'Het conversieproces is onverwacht gestopt. Probeer het opnieuw.',
    dlgPickSaveDir: 'Standaard opslaglocatie kiezen',
    errSaveDirUnusable:
      'De geselecteerde map is niet beschrijfbaar en kan niet als standaard opslaglocatie worden gebruikt',
    uwSourceViewSaveHint:
      'Dit bestand is alleen om te bekijken — wijzigingen worden niet opgeslagen.',
    uwSourceViewCopyHint: 'Gebruik Downloaden in de documentenlijst om een kopie te krijgen.',
  },
  ms: {
    dlgAddFolderRoot: 'Tambah Folder ke Laman Utama',
    watchdogTitle: 'Dokumen menggunakan terlalu banyak sumber',
    watchdogBody:
      '"{title}" telah menggunakan banyak memori atau CPU selama beberapa minit ({memory} MB, CPU {cpu}%). Anda boleh terus menunggu atau menutup dokumen ini (perubahan yang belum disimpan akan ditanya dahulu). Diagnostik telah direkodkan.',
    watchdogWait: 'Terus Menunggu',
    watchdogClose: 'Tutup Dokumen',
    watchdogIgnore: 'Jangan ingatkan lagi',
    watchdogSharedTitle: 'Dokumen menggunakan terlalu banyak sumber',
    watchdogSharedBody:
      '{count} dokumen dalam tetingkap ini berkongsi satu penyampai, yang telah menggunakan banyak memori atau CPU selama beberapa minit (jumlah {memory} MB, CPU {cpu}%). Anda boleh terus menunggu atau menutup mana-mana satu daripadanya (perubahan yang belum disimpan akan ditanya dahulu). Diagnostik telah direkodkan.',
    watchdogCloseNamed: 'Tutup "{title}"',
    rendererGoneTitle: 'Dokumen berhenti tanpa diduga',
    rendererGoneBody:
      '“{title}” tertutup tanpa diduga ({reason}). Dokumen yang sangat besar mungkin memerlukan lebih banyak memori daripada yang kosong pada komputer ini.',
    rendererGoneTaskLimit:
      '“{title}” tertutup tanpa diduga ({reason}). Sistem enggan memulakan bebenang baharu untuk UniWork Office kerana had {limit} tugas telah dicapai. Had ini ditetapkan oleh sistem atau oleh atur cara yang melancarkan UniWork Office (cgroup pids.max / systemd TasksMax); komputer tidak kekurangan memori. Membuka semula akan gagal lagi sehingga had dinaikkan atau dokumen lain ditutup. Diagnostik telah direkodkan.',
    rendererGoneRetry: 'Buka semula untuk mencuba lagi, atau tutupnya.',
    rendererGoneRecorded: 'Diagnostik telah direkodkan.',
    rendererGoneReopen: 'Buka Semula',
    errFolderRootUnusable: 'Folder yang dipilih tidak dapat dibaca',
    menuFile: 'Fail',
    menuSectionNew: 'Baharu',
    menuOpenInNewWindow: 'Buka dalam Tetingkap Baharu',
    uwOfflinePin: 'Jadikan tersedia luar talian',
    uwOfflineUnpin: 'Alih keluar salinan luar talian',
    uwOfflineUnpinConfirm:
      'Salinan yang dimuat turun akan dialih keluar dari komputer ini. Draf dan simpanan dalam baris gilir disimpan.',
    uwOfflineUnpinShort: 'Nyahsemat',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'Hamparan tanpa tajuk',
    untitledDoc: 'Dokumen tanpa tajuk',
    untitledDeck: 'Persembahan tanpa tajuk',
    untitledMarkdown: 'Markdown tanpa tajuk',
    untitledHtml: 'HTML tanpa tajuk',
    untitledPdf: 'PDF tanpa tajuk',
    untitledTxt: 'Teks tanpa tajuk',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'Teks biasa',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'Eksport sebagai PDF…',
    menuExportImages: 'Eksport sebagai imej…',
    menuExportHtml: 'Eksport sebagai HTML fail tunggal…',
    menuOpenInDocs: 'Tukar dan buka dalam Docs',
    menuPrint: 'Cetak…',
    menuOpen: 'Buka…',
    menuSave: 'Simpan',
    menuSaveAs: 'Simpan Sebagai…',
    menuClose: 'Tutup',
    menuEdit: 'Edit',
    menuView: 'Paparan',
    menuUiZoomIn: 'Besarkan Antara Muka',
    menuUiZoomOut: 'Kecilkan Antara Muka',
    menuUiZoomReset: 'Set semula Skala Antara Muka kepada 100%',
    menuWindow: 'Tetingkap',
    menuHome: 'Laman Utama',
    backToHome: 'Kembali ke Laman Utama',
    saveToUniWork: 'Simpan ke UniWork',
    uwOpening: 'Membuka dari UniWork…',
    uwSaving: 'Menyimpan ke UniWork…',
    uwSavedVersion: 'Disimpan sebagai v{version}',
    uwSaveFailed: 'Gagal menyimpan ke UniWork',
    uwVersionConflict: 'Terdapat versi lebih baharu. Fail setempat dikekalkan.',
    uwAccessDenied: 'Akses dibuang. Fail setempat dikekalkan.',
    uwSessionExpired: 'Sesi UniWork telah tamat.',
    uwUnsupported: 'Jenis fail ini tidak boleh dibuka dari UniWork.',
    dlgOpenTitle: 'Buka Fail',
    filterSupported: 'Fail yang Disokong',
    filterWord: 'Dokumen Word',
    filterExcel: 'Buku Kerja Excel',
    filterPpt: 'Persembahan PowerPoint',
    filterMarkdown: 'Fail teks (Markdown, TXT, JSON)',
    filterHtml: 'Dokumen HTML',
    filterPdf: 'Dokumen PDF',
    errBadArgs: 'Argumen tidak sah',
    errBadName: 'Nama fail tidak sah',
    errBadExtension: 'Sambungan itu tidak disokong dan fail tidak akan dibuka',
    errMissing: 'Fail tidak ditemui',
    errExists: 'Fail dengan nama yang sama sudah wujud',
    errRenameFailed: 'Gagal menamakan semula',
    errPdfSaveAsFailed: 'Gagal menyimpan salinan PDF',
    menuTabsNotShown: 'Tab yang tidak dipaparkan',
    errNewTabFailed: 'Gagal mencipta dokumen baharu',
    errDuplicateFailed: 'Tidak dapat menduplikasi fail',
    errUnsupportedExt: 'fail .{ext} tidak disokong',
    copySuffix: 'salinan',
    menuHelp: 'Bantuan',
    thirdPartyNotices: 'Notis Perisian Pihak Ketiga',
    menuExportDocx: 'Eksport sebagai Word…',
    btnCancel: 'Batal',
    pdfDocxFailedMsg: 'Gagal mengeksport sebagai Word',
    pdfDocxBusyMsg: 'Eksport ke Word sedang dijalankan. Sila tunggu sehingga selesai.',
    menuExportPptx: 'Eksport sebagai PowerPoint…',
    pdfPptxFailedMsg: 'Eksport sebagai PowerPoint gagal',
    pdfPptxBusyMsg: 'Eksport sedang berjalan. Sila tunggu sehingga selesai.',
    pdfPptxLocalScannedDetail:
      'Setiap halaman dieksport sebagai imej; teks pada slaid tidak boleh diedit.',
    menuExportXlsx: 'Eksport sebagai Excel…',
    pdfXlsxFailedMsg: 'Eksport sebagai Excel gagal',
    pdfXlsxBusyMsg: 'Eksport sedang berjalan. Sila tunggu sehingga selesai.',
    pdfXlsxLocalScannedDetail:
      'Halaman imbasan tidak boleh ditukar kepada sel; helaian setiap halaman mengandungi baris makluman.',
    pdfXlsxLocalSkippedMsg: 'Sesetengah halaman tidak ditukar kepada sel',
    pdfXlsxLocalSkippedDetail:
      'Halaman {pages} tidak dapat ditukar kepada sel; helaiannya mengandungi baris makluman.',
    pdfDocxLocalScannedMsg: 'Dokumen imbasan dikesan',
    pdfDocxLocalScannedDetail:
      'Halaman dieksport sebagai imej untuk mengekalkan rupanya. Tiada teks boleh edit yang dapat dikenali.',
    pdfDocxLocalDegradedMsg: 'Sesetengah halaman dieksport sebagai imej',
    pdfDocxLocalDegradedDetail:
      'Halaman {pages} tidak dapat dibina semula dengan pasti dan telah dieksport sebagai imej halaman penuh.',
    pdfDocxLocalOcrMsg: 'Halaman imbasan ditukar kepada teks boleh edit',
    pdfDocxLocalOcrDetail:
      'Halaman {pages} ialah imbasan; teksnya dipulihkan dengan OCR setempat. Sila semak hasilnya.',
    pdfDocxLocalEncryptedDetail:
      'PDF ini disulitkan dan tidak dapat dibuka tanpa kata laluan yang betul.',
    pdfDocxLocalUnsupportedEncDetail:
      'PDF ini menggunakan penyulitan berasaskan sijil atau penyulitan yang tidak disokong dan tidak boleh ditukar.',
    pdfPwdTitle: 'Masukkan Kata Laluan',
    pdfPwdPrompt: 'PDF ini disulitkan. Masukkan kata laluan untuk membukanya:',
    pdfPwdRetryPrompt: 'Kata laluan salah. Sila cuba lagi.',
    pdfPwdOk: 'OK',
    pdfPwdVerifying: 'Mengesahkan kata laluan…',
    pdfPwdLabel: 'Kata laluan',
    pdfPwdPlaceholder: 'Masukkan kata laluan buka',
    pdfPwdShow: 'Tunjukkan kata laluan',
    pdfPwdHide: 'Sembunyikan kata laluan',
    pdfDocxLocalCorruptDetail: 'Fail rosak atau bukan PDF yang sah dan tidak dapat ditukar.',
    pdfDocxLocalCrashedDetail: 'Proses penukaran terhenti secara tidak dijangka. Sila cuba lagi.',
    dlgPickSaveDir: 'Pilih Lokasi Simpanan Lalai',
    errSaveDirUnusable:
      'Folder yang dipilih tidak boleh ditulis dan tidak dapat digunakan sebagai lokasi simpanan lalai',
    uwSourceViewSaveHint: 'Fail ini untuk paparan sahaja — perubahan tidak disimpan.',
    uwSourceViewCopyHint: 'Untuk mendapatkan salinan, gunakan Muat turun dalam senarai Dokumen.',
  },
  he: {
    dlgAddFolderRoot: 'הוספת תיקייה לדף הבית',
    watchdogTitle: 'המסמך צורך יותר מדי משאבים',
    watchdogBody:
      '"{title}" משתמש בהרבה זיכרון או מעבד כבר כמה דקות (זיכרון {memory} MB, מעבד {cpu}%). אפשר להמשיך לחכות או לסגור את המסמך (אם יש שינויים שלא נשמרו, תתבקשו לשמור קודם). נתוני האבחון נרשמו.',
    watchdogWait: 'להמשיך לחכות',
    watchdogClose: 'סגירת המסמך',
    watchdogIgnore: 'לא להזכיר שוב',
    watchdogSharedTitle: 'מסמכים צורכים יותר מדי משאבים',
    watchdogSharedBody:
      '{count} המסמכים בחלון הזה חולקים אותו מרנדר, שמשתמש בהרבה זיכרון או מעבד כבר כמה דקות (בסך הכול {memory} MB, מעבד {cpu}%). אפשר להמשיך לחכות או לסגור כל אחד מהם (אם יש שינויים שלא נשמרו, תתבקשו לשמור קודם). נתוני האבחון נרשמו.',
    watchdogCloseNamed: 'סגירת "{title}"',
    rendererGoneTitle: 'מסמך נעצר באופן בלתי צפוי',
    rendererGoneBody:
      '‏„{title}” נסגר באופן בלתי צפוי ({reason}). מסמך גדול מאוד עשוי לדרוש יותר זיכרון ממה שפנוי במחשב זה.',
    rendererGoneTaskLimit:
      '‏„{title}” נסגר באופן בלתי צפוי ({reason}). המערכת סירבה להפעיל תהליכונים חדשים עבור UniWork Office מפני שהושגה מגבלת המשימות של {limit}. את המגבלה הזו קובעת המערכת או התוכנית שהפעילה את UniWork Office (cgroup pids.max / systemd TasksMax); לא חסר זיכרון במחשב. פתיחה מחדש תיכשל שוב עד שהמגבלה תועלה או שמסמכים אחרים ייסגרו. פרטי האבחון נרשמו.',
    rendererGoneRetry: 'פתחו אותו מחדש כדי לנסות שוב, או סגרו אותו.',
    rendererGoneRecorded: 'פרטי האבחון נרשמו.',
    rendererGoneReopen: 'פתיחה מחדש',
    errFolderRootUnusable: 'לא ניתן לקרוא את התיקייה שנבחרה',
    menuFile: 'קובץ',
    menuSectionNew: 'חדש',
    menuOpenInNewWindow: 'פתח בחלון חדש',
    uwOfflinePin: 'הפיכה לזמין במצב לא מקוון',
    uwOfflineUnpin: 'הסרת העותק הלא מקוון',
    uwOfflineUnpinConfirm: 'העותק שהורד יוסר מהמחשב הזה. טיוטות ושמירות בתור נשמרות.',
    uwOfflineUnpinShort: 'ביטול הצמדה',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'גיליון אלקטרוני ללא שם',
    untitledDoc: 'מסמך ללא שם',
    untitledDeck: 'מצגת ללא שם',
    untitledMarkdown: 'Markdown ללא שם',
    untitledHtml: 'HTML ללא שם',
    untitledPdf: 'PDF ללא שם',
    untitledTxt: 'טקסט ללא שם',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'טקסט פשוט',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'ייצוא כ-PDF…',
    menuExportImages: 'ייצוא כתמונות…',
    menuExportHtml: 'ייצוא כ-HTML בקובץ יחיד…',
    menuOpenInDocs: 'המרה ופתיחה ב-Docs',
    menuPrint: 'הדפסה…',
    menuOpen: 'פתיחה…',
    menuSave: 'שמירה',
    menuSaveAs: 'שמירה בשם…',
    menuClose: 'סגירה',
    menuEdit: 'עריכה',
    menuView: 'תצוגה',
    menuUiZoomIn: 'הגדלת ממשק',
    menuUiZoomOut: 'הקטנת ממשק',
    menuUiZoomReset: 'איפוס מקנה המידה של הממשק ל־100%',
    menuWindow: 'חלון',
    menuHome: 'דף הבית',
    backToHome: 'חזרה לדף הבית',
    saveToUniWork: 'שמירה ל-UniWork',
    uwOpening: 'פתיחה מ-UniWork…',
    uwSaving: 'שמירה ל-UniWork…',
    uwSavedVersion: 'נשמר כ-v{version}',
    uwSaveFailed: 'השמירה ל-UniWork נכשלה',
    uwVersionConflict: 'קיימת גרסה חדשה יותר. הקובץ המקומי נשמר.',
    uwAccessDenied: 'הגישה הוסרה. הקובץ המקומי נשמר.',
    uwSessionExpired: 'פג תוקף ההפעלה של UniWork.',
    uwUnsupported: 'לא ניתן לפתוח סוג קובץ זה מ-UniWork.',
    dlgOpenTitle: 'פתיחת קובץ',
    filterSupported: 'קבצים נתמכים',
    filterWord: 'מסמכי Word',
    filterExcel: 'חוברות עבודה של Excel',
    filterPpt: 'מצגות PowerPoint',
    filterMarkdown: 'קובצי טקסט (Markdown, TXT, JSON)',
    filterHtml: 'מסמכי HTML',
    filterPdf: 'מסמכי PDF',
    errBadArgs: 'ארגומנטים לא חוקיים',
    errBadName: 'שם קובץ לא חוקי',
    errBadExtension: 'הסיומת אינה נתמכת והקובץ לא ייפתח יותר',
    errMissing: 'הקובץ לא נמצא',
    errExists: 'כבר קיים קובץ באותו שם',
    errRenameFailed: 'שינוי השם נכשל',
    errPdfSaveAsFailed: 'לא ניתן לשמור את עותק ה-PDF',
    menuTabsNotShown: 'כרטיסיות שאינן מוצגות',
    errNewTabFailed: 'יצירת המסמך החדש נכשלה',
    errDuplicateFailed: 'לא ניתן לשכפל את הקובץ',
    errUnsupportedExt: 'קובצי .{ext} אינם נתמכים',
    copySuffix: 'עותק',
    menuHelp: 'עזרה',
    thirdPartyNotices: 'הודעות על תוכנות צד שלישי',
    menuExportDocx: 'ייצוא כ-Word…',
    btnCancel: 'ביטול',
    pdfDocxFailedMsg: 'הייצוא כ-Word נכשל',
    pdfDocxBusyMsg: 'ייצוא ל-Word כבר מתבצע. נא להמתין לסיומו.',
    menuExportPptx: 'ייצוא כ-PowerPoint…',
    pdfPptxFailedMsg: 'הייצוא כ-PowerPoint נכשל',
    pdfPptxBusyMsg: 'ייצוא כבר מתבצע. יש להמתין לסיומו.',
    pdfPptxLocalScannedDetail: 'כל עמוד יוצא כתמונה; הטקסט בשקופיות אינו ניתן לעריכה.',
    menuExportXlsx: 'ייצוא כ-Excel…',
    pdfXlsxFailedMsg: 'הייצוא כ-Excel נכשל',
    pdfXlsxBusyMsg: 'ייצוא כבר מתבצע. יש להמתין לסיומו.',
    pdfXlsxLocalScannedDetail:
      'עמודים סרוקים אינם ניתנים להמרה לתאים; בגיליון של כל עמוד נוספה שורת הודעה.',
    pdfXlsxLocalSkippedMsg: 'חלק מהעמודים לא הומרו לתאים',
    pdfXlsxLocalSkippedDetail:
      'לא ניתן היה להמיר את העמודים {pages} לתאים; בגיליונות שלהם נוספה שורת הודעה.',
    pdfDocxLocalScannedMsg: 'זוהה מסמך סרוק',
    pdfDocxLocalScannedDetail:
      'העמודים יוצאו כתמונות כדי לשמר את המראה. לא ניתן היה לזהות טקסט הניתן לעריכה.',
    pdfDocxLocalDegradedMsg: 'חלק מהעמודים יוצאו כתמונות',
    pdfDocxLocalDegradedDetail:
      'לא ניתן היה לשחזר באופן אמין את עמודים {pages}, והם יוצאו כתמונות של עמוד מלא.',
    pdfDocxLocalOcrMsg: 'עמודים סרוקים הומרו לטקסט הניתן לעריכה',
    pdfDocxLocalOcrDetail:
      'עמודים {pages} היו סריקות; הטקסט שוחזר באמצעות OCR מקומי. מומלץ להגיה את התוצאה.',
    pdfDocxLocalEncryptedDetail: 'קובץ PDF זה מוצפן ולא ניתן היה לפתוח אותו ללא הסיסמה הנכונה.',
    pdfDocxLocalUnsupportedEncDetail:
      'קובץ PDF זה משתמש בהצפנה מבוססת אישורים או בהצפנה שאינה נתמכת ולא ניתן להמירו.',
    pdfPwdTitle: 'הזנת סיסמה',
    pdfPwdPrompt: 'קובץ PDF זה מוצפן. הזינו את הסיסמה כדי לפתוח אותו:',
    pdfPwdRetryPrompt: 'סיסמה שגויה. נסו שוב.',
    pdfPwdOk: 'אישור',
    pdfPwdVerifying: 'מאמת את הסיסמה…',
    pdfPwdLabel: 'סיסמה',
    pdfPwdPlaceholder: 'הזינו את סיסמת הפתיחה',
    pdfPwdShow: 'הצג סיסמה',
    pdfPwdHide: 'הסתר סיסמה',
    pdfDocxLocalCorruptDetail: 'הקובץ פגום או שאינו PDF תקין ולא ניתן להמירו.',
    pdfDocxLocalCrashedDetail: 'תהליך ההמרה הופסק באופן בלתי צפוי. נסו שוב.',
    dlgPickSaveDir: 'בחירת מיקום שמירה כברירת מחדל',
    errSaveDirUnusable:
      'התיקייה שנבחרה אינה ניתנת לכתיבה ולא ניתן להשתמש בה כמיקום שמירה כברירת מחדל',
    uwSourceViewSaveHint: 'קובץ זה לצפייה בלבד — שינויים לא נשמרים.',
    uwSourceViewCopyHint: 'כדי לקבל עותק, השתמשו בהורדה ברשימת המסמכים.',
  },
  hi: {
    dlgAddFolderRoot: 'होम में फ़ोल्डर जोड़ें',
    watchdogTitle: 'दस्तावेज़ बहुत अधिक संसाधन ले रहा है',
    watchdogBody:
      '"{title}" कई मिनटों से बहुत अधिक मेमोरी या CPU इस्तेमाल कर रहा है (मेमोरी {memory} MB, CPU {cpu}%)। आप इंतज़ार जारी रख सकते हैं या यह दस्तावेज़ बंद कर सकते हैं (बिना सहेजे बदलाव होने पर पहले सहेजने के लिए पूछा जाएगा)। निदान जानकारी दर्ज कर ली गई है।',
    watchdogWait: 'इंतज़ार जारी रखें',
    watchdogClose: 'दस्तावेज़ बंद करें',
    watchdogIgnore: 'दोबारा याद न दिलाएँ',
    watchdogSharedTitle: 'कई दस्तावेज़ बहुत अधिक संसाधन ले रहे हैं',
    watchdogSharedBody:
      'इस विंडो के {count} दस्तावेज़ एक ही रेंडरर साझा करते हैं, जो कई मिनटों से बहुत अधिक मेमोरी या CPU इस्तेमाल कर रहा है (कुल मेमोरी {memory} MB, CPU {cpu}%)। आप इंतज़ार जारी रख सकते हैं या इनमें से कोई भी दस्तावेज़ बंद कर सकते हैं (बिना सहेजे बदलाव होने पर पहले सहेजने के लिए पूछा जाएगा)। निदान जानकारी दर्ज कर ली गई है।',
    watchdogCloseNamed: '"{title}" बंद करें',
    rendererGoneTitle: 'दस्तावेज़ अचानक रुक गया',
    rendererGoneBody:
      '“{title}” अचानक बंद हो गया ({reason})। बहुत बड़े दस्तावेज़ को इस कंप्यूटर में खाली मेमोरी से अधिक मेमोरी चाहिए हो सकती है।',
    rendererGoneTaskLimit:
      '“{title}” अचानक बंद हो गया ({reason})। सिस्टम ने UniWork Office के लिए नए थ्रेड शुरू करने से मना कर दिया, क्योंकि {limit} कार्यों की सीमा पूरी हो गई थी। यह सीमा सिस्टम या UniWork Office को शुरू करने वाले प्रोग्राम ने तय की है (cgroup pids.max / systemd TasksMax); कंप्यूटर में मेमोरी की कमी नहीं है। जब तक सीमा बढ़ाई नहीं जाती या दूसरे दस्तावेज़ बंद नहीं किए जाते, दोबारा खोलना फिर विफल होगा। निदान जानकारी दर्ज कर ली गई है।',
    rendererGoneRetry: 'फिर से कोशिश करने के लिए इसे दोबारा खोलें, या बंद करें।',
    rendererGoneRecorded: 'निदान जानकारी दर्ज कर ली गई है।',
    rendererGoneReopen: 'फिर से खोलें',
    errFolderRootUnusable: 'चयनित फ़ोल्डर पढ़ा नहीं जा सका',
    menuFile: 'फ़ाइल',
    menuSectionNew: 'नया',
    menuOpenInNewWindow: 'नई विंडो में खोलें',
    uwOfflinePin: 'ऑफ़लाइन उपलब्ध करें',
    uwOfflineUnpin: 'ऑफ़लाइन प्रति हटाएँ',
    uwOfflineUnpinConfirm:
      'डाउनलोड की गई प्रति इस कंप्यूटर से हटा दी जाएगी। ड्राफ़्ट और कतार की सहेजें रखी जाएँगी।',
    uwOfflineUnpinShort: 'अनपिन करें',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: 'शीर्षकहीन स्प्रेडशीट',
    untitledDoc: 'बिना शीर्षक दस्तावेज़',
    untitledDeck: 'बिना शीर्षक प्रस्तुति',
    untitledMarkdown: 'अनाम Markdown',
    untitledHtml: 'अनाम HTML',
    untitledPdf: 'अनाम PDF',
    untitledTxt: 'अनाम पाठ',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: 'सादा पाठ',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: 'PDF के रूप में निर्यात…',
    menuExportImages: 'छवियों के रूप में निर्यात…',
    menuExportHtml: 'एकल-फ़ाइल HTML के रूप में निर्यात…',
    menuOpenInDocs: 'Docs में बदलें और खोलें',
    menuPrint: 'प्रिंट करें…',
    menuOpen: 'खोलें…',
    menuSave: 'सहेजें',
    menuSaveAs: 'इस रूप में सहेजें…',
    menuClose: 'बंद करें',
    menuEdit: 'संपादन',
    menuView: 'व्यू',
    menuUiZoomIn: 'इंटरफ़ेस बड़ा करें',
    menuUiZoomOut: 'इंटरफ़ेस छोटा करें',
    menuUiZoomReset: 'इंटरफ़ेस स्केल को 100% पर रीसेट करें',
    menuWindow: 'विंडो',
    menuHome: 'होम',
    backToHome: 'होम पर वापस जाएँ',
    saveToUniWork: 'UniWork में सहेजें',
    uwOpening: 'UniWork से खोला जा रहा है…',
    uwSaving: 'UniWork में सहेजा जा रहा है…',
    uwSavedVersion: 'v{version} के रूप में सहेजा गया',
    uwSaveFailed: 'UniWork में सहेजना विफल',
    uwVersionConflict: 'एक नया संस्करण मौजूद है। स्थानीय फ़ाइल रखी गई।',
    uwAccessDenied: 'पहुँच हटा दी गई। स्थानीय फ़ाइल रखी गई।',
    uwSessionExpired: 'UniWork सत्र समाप्त हो गया।',
    uwUnsupported: 'इस फ़ाइल प्रकार को UniWork से नहीं खोला जा सकता।',
    dlgOpenTitle: 'फ़ाइल खोलें',
    filterSupported: 'समर्थित फ़ाइलें',
    filterWord: 'Word दस्तावेज़',
    filterExcel: 'Excel वर्कबुक',
    filterPpt: 'PowerPoint प्रस्तुतियाँ',
    filterMarkdown: 'पाठ फ़ाइलें (Markdown, TXT, JSON)',
    filterHtml: 'HTML दस्तावेज़',
    filterPdf: 'PDF दस्तावेज़',
    errBadArgs: 'अमान्य आर्ग्युमेंट',
    errBadName: 'अमान्य फ़ाइल नाम',
    errBadExtension: 'वह एक्सटेंशन समर्थित नहीं है और फ़ाइल फिर नहीं खुलेगी',
    errMissing: 'फ़ाइल नहीं मिली',
    errExists: 'इस नाम की फ़ाइल पहले से मौजूद है',
    errRenameFailed: 'नाम बदलने में विफल',
    errPdfSaveAsFailed: 'PDF की प्रति सहेजी नहीं जा सकी',
    menuTabsNotShown: 'जो टैब नहीं दिख रहे',
    errNewTabFailed: 'नया दस्तावेज़ बनाने में विफल',
    errDuplicateFailed: 'फ़ाइल की प्रतिलिपि नहीं बनाई जा सकी',
    errUnsupportedExt: '.{ext} फ़ाइलें समर्थित नहीं हैं',
    copySuffix: 'प्रतिलिपि',
    menuHelp: 'सहायता',
    thirdPartyNotices: 'तृतीय-पक्ष सॉफ़्टवेयर सूचनाएँ',
    menuExportDocx: 'Word के रूप में निर्यात करें…',
    btnCancel: 'रद्द करें',
    pdfDocxFailedMsg: 'Word के रूप में निर्यात विफल रहा',
    pdfDocxBusyMsg: 'Word के रूप में निर्यात पहले से चल रहा है। कृपया पूरा होने तक प्रतीक्षा करें।',
    menuExportPptx: 'PowerPoint के रूप में निर्यात करें…',
    pdfPptxFailedMsg: 'PowerPoint के रूप में निर्यात विफल रहा',
    pdfPptxBusyMsg: 'एक निर्यात पहले से चल रहा है। कृपया उसके पूरा होने की प्रतीक्षा करें।',
    pdfPptxLocalScannedDetail:
      'प्रत्येक पृष्ठ छवि के रूप में निर्यात किया गया; स्लाइड का टेक्स्ट संपादन योग्य नहीं है।',
    menuExportXlsx: 'Excel के रूप में निर्यात करें…',
    pdfXlsxFailedMsg: 'Excel के रूप में निर्यात विफल रहा',
    pdfXlsxBusyMsg: 'एक निर्यात पहले से चल रहा है। कृपया उसके पूरा होने की प्रतीक्षा करें।',
    pdfXlsxLocalScannedDetail:
      'स्कैन किए गए पेज सेल में परिवर्तित नहीं किए जा सकते; प्रत्येक पेज की वर्कशीट में एक सूचना पंक्ति जोड़ी गई है।',
    pdfXlsxLocalSkippedMsg: 'कुछ पेज सेल में परिवर्तित नहीं हुए',
    pdfXlsxLocalSkippedDetail:
      'पेज {pages} सेल में परिवर्तित नहीं किए जा सके; उनकी वर्कशीट में एक सूचना पंक्ति जोड़ी गई है।',
    pdfDocxLocalScannedMsg: 'स्कैन किया गया दस्तावेज़ मिला',
    pdfDocxLocalScannedDetail:
      'पृष्ठों का स्वरूप बनाए रखने के लिए उन्हें छवियों के रूप में निर्यात किया गया। संपादन योग्य टेक्स्ट को पहचाना नहीं जा सका।',
    pdfDocxLocalDegradedMsg: 'कुछ पृष्ठ छवियों के रूप में निर्यात किए गए',
    pdfDocxLocalDegradedDetail:
      'पृष्ठ {pages} का लेआउट विश्वसनीय रूप से पुनर्निर्मित नहीं हो सका, इसलिए उन्हें पूर्ण-पृष्ठ छवियों के रूप में निर्यात किया गया।',
    pdfDocxLocalOcrMsg: 'स्कैन किए गए पृष्ठ संपादन योग्य टेक्स्ट में बदले गए',
    pdfDocxLocalOcrDetail:
      'पृष्ठ {pages} स्कैन थे; स्थानीय OCR से टेक्स्ट पुनर्प्राप्त किया गया। कृपया परिणाम जाँचें।',
    pdfDocxLocalEncryptedDetail:
      'यह PDF एन्क्रिप्टेड है और सही पासवर्ड के बिना इसे खोला नहीं जा सका।',
    pdfDocxLocalUnsupportedEncDetail:
      'यह PDF प्रमाणपत्र-आधारित या असमर्थित एन्क्रिप्शन का उपयोग करता है और इसे परिवर्तित नहीं किया जा सकता।',
    pdfPwdTitle: 'पासवर्ड दर्ज करें',
    pdfPwdPrompt: 'यह PDF एन्क्रिप्टेड है। खोलने के लिए पासवर्ड दर्ज करें:',
    pdfPwdRetryPrompt: 'पासवर्ड गलत है। कृपया फिर से प्रयास करें।',
    pdfPwdOk: 'ठीक है',
    pdfPwdVerifying: 'पासवर्ड सत्यापित किया जा रहा है…',
    pdfPwdLabel: 'पासवर्ड',
    pdfPwdPlaceholder: 'खोलने का पासवर्ड दर्ज करें',
    pdfPwdShow: 'पासवर्ड दिखाएँ',
    pdfPwdHide: 'पासवर्ड छिपाएँ',
    pdfDocxLocalCorruptDetail:
      'फ़ाइल क्षतिग्रस्त है या मान्य PDF नहीं है, इसलिए रूपांतरण नहीं हो सकता।',
    pdfDocxLocalCrashedDetail:
      'रूपांतरण प्रक्रिया अप्रत्याशित रूप से रुक गई। कृपया फिर से प्रयास करें।',
    dlgPickSaveDir: 'डिफ़ॉल्ट सहेजने का स्थान चुनें',
    errSaveDirUnusable:
      'चयनित फ़ोल्डर में लिखा नहीं जा सकता, इसलिए इसे डिफ़ॉल्ट सहेजने के स्थान के रूप में उपयोग नहीं किया जा सकता',
    uwSourceViewSaveHint: 'यह फ़ाइल केवल देखने के लिए है — बदलाव सहेजे नहीं जाते।',
    uwSourceViewCopyHint: 'प्रति पाने के लिए दस्तावेज़ सूची में डाउनलोड का उपयोग करें।',
  },
  'zh-TW': {
    dlgAddFolderRoot: '將資料夾加入首頁',
    watchdogTitle: '文件佔用資源過高',
    watchdogBody:
      '「{title}」已持續數分鐘佔用大量記憶體或 CPU（記憶體 {memory} MB，CPU {cpu}%）。可以繼續等待，或關閉這個文件（有未儲存的變更會先詢問是否儲存）。診斷資訊已記錄。', // public-hygiene: allow
    watchdogWait: '繼續等待',
    watchdogClose: '關閉文件',
    watchdogIgnore: '本次不再提醒',
    watchdogSharedTitle: '多個文件佔用資源過高',
    watchdogSharedBody:
      '此視窗中的 {count} 個文件共用同一個渲染程序，已持續數分鐘佔用大量記憶體或 CPU（合計記憶體 {memory} MB，CPU {cpu}%）。可以繼續等待，或關閉其中任意一個（有未儲存的變更會先詢問是否儲存）。診斷資訊已記錄。', // public-hygiene: allow
    watchdogCloseNamed: '關閉「{title}」',
    rendererGoneTitle: '文件意外停止',
    rendererGoneBody:
      '「{title}」意外關閉（{reason}）。非常大的文件可能需要比這台電腦剩餘更多的記憶體。', // public-hygiene: allow
    rendererGoneTaskLimit:
      '「{title}」意外關閉（{reason}）。系統拒絕為 UniWork Office 啟動新的執行緒，因為已達到工作數上限 {limit}。這個上限由系統或啟動 UniWork Office 的程式設定（cgroup pids.max / systemd TasksMax），並不是記憶體不足。在調高上限或關閉其他文件之前，重新開啟仍會失敗。診斷資訊已記錄。', // public-hygiene: allow
    rendererGoneRetry: '可以重新開啟再試，或關閉它。',
    rendererGoneRecorded: '診斷資訊已記錄。',
    rendererGoneReopen: '重新開啟',
    errFolderRootUnusable: '無法讀取所選資料夾',
    menuFile: '檔案',
    menuSectionNew: '新增',
    menuOpenInNewWindow: '在新視窗中開啟',
    uwOfflinePin: '設為可離線使用',
    uwOfflineUnpin: '移除離線副本',
    uwOfflineUnpinConfirm: '下載的副本將從這台電腦上刪除。草稿和佇列中的儲存會保留。',
    uwOfflineUnpinShort: '取消釘選',
    menuNewDoc: 'AI Docs',
    menuNewSheet: 'AI Sheets',
    untitledSheet: '未命名試算表',
    untitledDoc: '未命名文件',
    untitledDeck: '未命名簡報',
    untitledMarkdown: '未命名 Markdown',
    untitledHtml: '未命名 HTML',
    untitledPdf: '未命名 PDF',
    untitledTxt: '未命名文字',
    menuNewSlide: 'AI Slides',
    menuNewMarkdown: 'AI Markdown',
    menuNewTxt: '純文字',
    menuNewHtml: 'AI HTML',
    menuNewPdf: 'AI PDF',
    menuExportPdf: '匯出為 PDF…',
    menuExportImages: '匯出為圖片…',
    menuExportHtml: '匯出為單檔 HTML…',
    menuOpenInDocs: '轉換為 Docs 文件並開啟',
    menuPrint: '列印…',
    menuOpen: '開啟…',
    menuSave: '儲存',
    menuSaveAs: '另存新檔…',
    menuClose: '關閉',
    menuEdit: '編輯',
    menuView: '檢視',
    menuUiZoomIn: '放大介面',
    menuUiZoomOut: '縮小介面',
    menuUiZoomReset: '將介面縮放重設為 100%',
    menuWindow: '視窗',
    menuHome: '首頁',
    backToHome: '返回首頁',
    saveToUniWork: '儲存到 UniWork',
    uwOpening: '正在從 UniWork 開啟…',
    uwSaving: '正在儲存到 UniWork…',
    uwSavedVersion: '已儲存為 v{version}',
    uwSaveFailed: '儲存到 UniWork 失敗',
    uwVersionConflict: '已有更新版本。本機檔案已保留。',
    uwAccessDenied: '存取權已移除。本機檔案已保留。',
    uwSessionExpired: 'UniWork 工作階段已過期。',
    uwUnsupported: '無法從 UniWork 開啟此檔案類型。',
    dlgOpenTitle: '開啟檔案',
    filterSupported: '支援的檔案',
    filterWord: 'Word 文件',
    filterExcel: 'Excel 活頁簿',
    filterPpt: 'PowerPoint 簡報',
    filterMarkdown: '文字檔 (Markdown, TXT, JSON)',
    filterHtml: 'HTML 文件',
    filterPdf: 'PDF 文件',
    errBadArgs: '參數無效',
    errBadName: '檔案名稱不合法',
    errBadExtension: '這個副檔名不受支援，改了檔案就打不開了',
    errMissing: '檔案不存在',
    errExists: '同名檔案已存在',
    errRenameFailed: '重新命名失敗',
    errPdfSaveAsFailed: '另存為 PDF 失敗',
    menuTabsNotShown: '未顯示的分頁',
    errNewTabFailed: '新建文件失敗',
    errDuplicateFailed: '複製檔案失敗',
    errUnsupportedExt: '暫不支援 .{ext} 類型',
    copySuffix: '副本',
    menuHelp: '說明',
    thirdPartyNotices: '第三方軟體聲明',
    menuExportDocx: '匯出為 Word…',
    btnCancel: '取消',
    pdfDocxFailedMsg: '匯出為 Word 失敗',
    pdfDocxBusyMsg: '正在轉換中，請等待目前的匯出完成。',
    menuExportPptx: '匯出為 PPT…',
    pdfPptxFailedMsg: '匯出為 PPT 失敗',
    pdfPptxBusyMsg: '正在轉換中，請等待目前匯出完成。',
    pdfPptxLocalScannedDetail: '本機轉換已將各頁以圖片保真匯出，簡報中的文字無法編輯。',
    menuExportXlsx: '匯出為 Excel…',
    pdfXlsxFailedMsg: '匯出為 Excel 失敗',
    pdfXlsxBusyMsg: '正在轉換中，請等待目前匯出完成。',
    pdfXlsxLocalScannedDetail: '掃描頁無法轉換為儲存格，對應工作表中已寫入提示列。',
    pdfXlsxLocalSkippedMsg: '部分頁面未轉換為儲存格',
    pdfXlsxLocalSkippedDetail: '第 {pages} 頁無法轉換為儲存格，對應工作表中已寫入提示列。',
    pdfDocxLocalScannedMsg: '偵測到掃描文件',
    pdfDocxLocalScannedDetail: '本機轉換已將各頁以圖片方式保真匯出，未能辨識出可編輯的文字。',
    pdfDocxLocalDegradedMsg: '部分頁面已以圖片匯出',
    pdfDocxLocalDegradedDetail: '第 {pages} 頁的版面無法可靠重建，已以整頁圖片保真匯出。',
    pdfDocxLocalOcrMsg: '掃描頁已轉換為可編輯文字',
    pdfDocxLocalOcrDetail:
      '第 {pages} 頁為掃描件，已透過本機 OCR 辨識為可編輯文字，建議校對辨識結果。',
    pdfDocxLocalEncryptedDetail: '此 PDF 已加密，未提供正確的密碼，無法轉換。',
    pdfDocxLocalUnsupportedEncDetail: '該檔案使用憑證加密或不支援的加密方式，無法轉換。',
    pdfPwdTitle: '輸入密碼',
    pdfPwdPrompt: '此 PDF 已加密，請輸入開啟密碼：',
    pdfPwdRetryPrompt: '密碼不正確，請重試。',
    pdfPwdOk: '確定',
    pdfPwdVerifying: '正在驗證密碼…',
    pdfPwdLabel: '密碼',
    pdfPwdPlaceholder: '輸入開啟密碼',
    pdfPwdShow: '顯示密碼',
    pdfPwdHide: '隱藏密碼',
    pdfDocxLocalCorruptDetail: '檔案已損壞或不是有效的 PDF，無法轉換。',
    pdfDocxLocalCrashedDetail: '轉換程序意外停止，請重試。',
    dlgPickSaveDir: '選擇預設儲存位置',
    errSaveDirUnusable: '所選資料夾無法寫入，無法作為預設儲存位置',
    uwSourceViewSaveHint: '此檔案僅供檢視 — 變更不會被儲存。',
    uwSourceViewCopyHint: '如需副本，請在文件清單中使用「下載」。',
  },
})

const tm = (key: Parameters<typeof tMain>[1], params?: Parameters<typeof tMain>[2]) =>
  tMain(currentLang(), key, params)
const translatePdfExport = createI18n(pdfTextExportStrings)
const tPdfExport = (
  key: Parameters<typeof translatePdfExport>[1],
  params?: Parameters<typeof translatePdfExport>[2],
) => translatePdfExport(currentLang(), key, params)
const tmTab = (key: TabMenuStringKey): string =>
  key === 'menuOpenInNewWindow' || key === 'menuClose' ? tm(key) : tTabMenu(currentLang(), key)

// ---- the shell window + its tab manager (recreated if the user closes it on macOS) ----

let shellWindow: BrowserWindow | null = null

/** My AI chats and workbench data, one bucket per UniWork account (workbench-accounts.ts) */
let workbenchAccountsStore: WorkbenchAccounts | null = null
function workbenchAccounts(): WorkbenchAccounts {
  workbenchAccountsStore ??= new WorkbenchAccounts({ userDataDir: app.getPath('userData') })
  return workbenchAccountsStore
}

/**
 * Points the workbench store at the live session's account and selected org
 * (none = the signed-out bucket). On a change (sign-in, sign-out, org switch)
 * the Home renderer drops everything it shows and reloads from the new bucket.
 */
function syncWorkbenchOwner(): void {
  const identity = uniworkSessionIdentity()
  const owner = identity
    ? {
        deploymentId: identity.deploymentId,
        accountId: identity.accountId,
        orgId: uniworkAccount().status().org?.id ?? '',
      }
    : null
  if (!workbenchAccounts().setOwner(owner)) return
  const wc = shellWindow && !shellWindow.isDestroyed() ? shellWindow.webContents : null
  if (wc && !wc.isDestroyed()) wc.send(HOME_CHANNELS.wbBucketChanged, workbenchAccounts().bucket())
}
let tabManager: TabManager | null = null
let tabHoverCard: TabHoverCard | null = null

/** the renderer bundle of the shell window (and the update / password windows): `loadFile` reads it from here */
const SHELL_RENDERER_DIR = join(__dirname, '../renderer')

/**
 * UNI-2073 / UNI-2082 / UNI-2096: the sender guard for every uniwork*, home:*, tabs:*, integrations:*,
 * update:* and pdf-password:* channel (plus the drop and model-settings channels). It is handed to
 * those registrars (registerHomeIpc included) in place of the raw `ipcMain`; the window and view
 * registries are read at call time because the handlers register before the shell window exists,
 * and the update / password windows are read lazily too (each open creates a new webContents).
 */
const ipcSenderGuard = createIpcSenderGuard({
  shellContents: () => (shellWindow && !shellWindow.isDestroyed() ? shellWindow.webContents : null),
  // tab views (Present views and the spare sheets view included), the view of a detached window
  // (detach and dock keep the webContents id) and the slides audience window. Not in the registry:
  // the html Present fallback window (html-main.ts presentNewTab when openTab returns false) and
  // the headless export windows; their calls are refused, by design (no comments panel there)
  isTrustedEditorContents: (id) =>
    tabManager?.hasWebContents(id) === true ||
    isDetachedWebContents(id) ||
    isSlidesAudienceWebContents(id),
  ownWindowContents: (name) =>
    name === 'update' ? updateWindowContents() : pdfPasswordWindowContents(),
  ...trustedUrlRules({ env: process.env, shellRendererDir: SHELL_RENDERER_DIR }),
})
const guardedIpc = ipcSenderGuard.guarded(ipcMain)
// the update window and the pdf password dialog register once at start: their handlers tolerate no window
registerUpdateIpc(guardedIpc)
registerPdfPasswordIpc(guardedIpc)

/**
 * When the user creates a file from a specific project view, the project waits
 * (per kind) until the new editor tab exists, is bound to that tab, and the
 * tab's first save moves the fresh file into the project. See pending-project.ts.
 */
const pendingProjects = new PendingProjects()

function rememberPendingProject(kind: PendingProjectKind, opts?: { projectId?: string }): void {
  pendingProjects.remember(kind, opts?.projectId)
}

function assignToProject(filePath: string, projectId: string): void {
  try {
    const store = new ProjectStore(app.getPath('userData'))
    store.ensureDefaultProject()
    store.resolveProjectForFile(filePath) // assign to default first (idempotent)
    store.moveFileToProject(filePath, projectId)
  } catch (err) {
    console.warn('[shell] applyPendingProject failed:', err)
  }
}

/** a file the tab just created: born after the click that asked for it (a file opened into the tab never qualifies) */
function isFreshSince(filePath: string, setAt: number): boolean {
  try {
    const stat = statSync(filePath)
    return (stat.birthtimeMs || stat.mtimeMs) >= setAt - 2000
  } catch {
    return false
  }
}

/**
 * After a tab's file first hits disk, if a project is bound to that tab (created
 * from a project view), move the new file into that project automatically.
 * Called from createShellWindow's opened/saved hooks.
 */
function applyPendingProject(wcId: number, filePath: string): void {
  // the unsaved-new workbook's temp backing file is not a user file yet; wait for its Save As
  if (filePath.includes('genoffice-imports')) return
  const pending = pendingProjects.takeForTab(wcId, filePath, (p) => isFreshSince(filePath, p.setAt))
  if (pending) assignToProject(filePath, pending.projectId)
}

type AiPresetInput = { text: string; autoRun?: boolean; displayText?: string }

/** home "new file" options: upstream's target folder plus the local project / AI preset extras */
type HomeNewOpts = NewFileOpts & {
  projectId?: string
  aiPreset?: AiPresetInput
  aiContent?: { title: string; html: string }
}

function normalizeAiPreset(
  preset?: AiPresetInput,
): { text: string; autoRun: boolean; displayText?: string } | undefined {
  if (!preset?.text) return undefined
  return {
    text: preset.text,
    autoRun: preset.autoRun !== false,
    ...(preset.displayText ? { displayText: preset.displayText } : {}),
  }
}

/**
 * New file from a folder view: the click remembers the folder per kind, the
 * new-tab code consumes it right away. Sheets / PDF write their blank file
 * straight into that folder; the editors that save untitled files themselves
 * (docs, slides, markdown, html) get the folder bound to the tab that was just
 * created, and the tab's first save moves the fresh file there.
 * key: 'doc' | 'sheet' | 'slide' | 'markdown' | 'html' | 'pdf'
 */
/**
 * The default save folder for read-only views (home tree, Settings label):
 * never creates <Documents>/UniWork Office, which only appears once a file is
 * saved into it. Writers keep using defaultSaveDir().
 */
function viewSaveDir(): string {
  return peekDefaultSaveDir(app)
}

/** folders the user added to the home tree beside the default save folder */
function extraFolderRoots(): string[] {
  return readExtraRoots(readAppSettings(APP_SETTINGS_PATH()), viewSaveDir())
}

function folderRootPaths(): string[] {
  return [viewSaveDir(), ...extraFolderRoots()]
}

function insideAnyRoot(path: string): boolean {
  return folderRootPaths().some((root) => isInsideRoot(root, path))
}

function isAnyRoot(path: string): boolean {
  const key = resolve(path)
  return folderRootPaths().some((root) => resolve(root) === key)
}

function excludedFolderPaths(): string[] {
  return readExcludedFolders(readAppSettings(APP_SETTINGS_PATH()))
}

function lastSessionFilterDeps(): LastSessionFilterDeps {
  return createLastSessionFilterDeps({
    userDataDir: app.getPath('userData'),
    extraRoots: extraFolderRoots(),
    // A new spreadsheet is in the import root until its first save. That file goes
    // with the tab, and the next launch offers the recovery copy instead.
    excludedFolders: [...excludedFolderPaths(), join(app.getPath('temp'), 'genoffice-imports')],
    inStore: (path) => uniworkDocs?.service.store.isInside(path) === true,
    inSourceViews: (path) => uniworkDocs?.service.sourceViews.has(path) === true,
  })
}

const sessionSnapshot = createSessionSnapshotRecorder({
  enabled: () => restoreLastSessionEnabled(readAppSettings(APP_SETTINGS_PATH())),
  filterDeps: lastSessionFilterDeps,
  write: (paths) => {
    try {
      writeAppSettings(APP_SETTINGS_PATH(), {
        [LAST_SESSION_DOCUMENTS_KEY]: paths,
      })
    } catch (err) {
      console.warn('[shell] could not save the session documents:', err)
    }
  },
})

const pendingNewFileDir = new Map<string, { dir: string; setAt: number }>()
/** folder bound to a freshly created editor tab, keyed by its webContents id; consumed by the first save */
const pendingDirByWc = new Map<number, { dir: string; setAt: number }>()
/** a pending folder only applies to a file created within this window after the click */
const PENDING_DIR_TTL_MS = 30 * 60 * 1000

function rememberPendingDir(kind: string, opts?: NewFileOpts): void {
  const dir = opts?.dir
  if (!dir || resolve(dir) === resolve(viewSaveDir()) || !insideAnyRoot(dir)) {
    pendingNewFileDir.delete(kind)
    return
  }
  pendingNewFileDir.set(kind, { dir, setAt: Date.now() })
}

/** the folder remembered for this kind, consumed; null when none, expired or gone */
function takePendingDir(kind: string): { dir: string; setAt: number } | null {
  const pending = pendingNewFileDir.get(kind)
  pendingNewFileDir.delete(kind)
  if (!pending) return null
  if (Date.now() - pending.setAt > PENDING_DIR_TTL_MS) return null
  return existsSync(pending.dir) ? pending : null
}

/** where a shell-created blank file (sheet, pdf) lands: the remembered folder, else the root */
function newFileDir(kind: string): string {
  return takePendingDir(kind)?.dir ?? defaultSaveDir()
}

/**
 * Hand the remembered folder and project of this kind to the tab `open` creates.
 * Both are taken before `open` runs, so a tab that fails to open does not leave
 * an entry behind to capture a later file of the same kind.
 */
function bindPendingDir(kind: PendingProjectKind, open: () => string | undefined): void {
  const pendingDir = takePendingDir(kind)
  const pendingProject = pendingProjects.take(kind)
  const tabId = open()
  const wc = tabId ? tabManager?.webContentsForTab(tabId) : undefined
  if (pendingDir && wc) {
    const wcId = wc.id
    pendingDirByWc.set(wcId, pendingDir)
    wc.once('destroyed', () => pendingDirByWc.delete(wcId))
  }
  bindPendingProject(pendingProject, tabId)
}

/** hand the project remembered for a new file to the tab that was just opened for it; a closed tab forgets it */
function bindPendingProject(pending: PendingProject | null, tabId: string | undefined): void {
  const wc = pending && tabId ? tabManager?.webContentsForTab(tabId) : undefined
  if (!wc) return
  const wcId = wc.id
  pendingProjects.bind(pending, wcId)
  wc.once('destroyed', () => pendingProjects.forgetTab(wcId))
}

/**
 * A tab's file first hit disk (silent first save, Save As, or an open): if a
 * folder is bound to that tab and the file is a fresh one in the root, move
 * it there. A pre-existing file opened in the tab never qualifies: its birth
 * time (or, where the filesystem reports none, its mtime) predates the click.
 */
function applyPendingDir(wcId: number, filePath: string): string {
  const pending = pendingDirByWc.get(wcId)
  if (!pending) return filePath
  if (Date.now() - pending.setAt > PENDING_DIR_TTL_MS) {
    pendingDirByWc.delete(wcId)
    return filePath
  }
  if (resolve(dirname(filePath)) !== resolve(defaultSaveDir())) return filePath
  try {
    const stat = statSync(filePath)
    const born = stat.birthtimeMs || stat.mtimeMs
    if (born < pending.setAt - 2000) return filePath
  } catch {
    return filePath
  }
  pendingDirByWc.delete(wcId)
  if (!existsSync(pending.dir)) return filePath
  // a clash with an existing name takes the "(2)" suffix rather than staying in the root
  const target = join(pending.dir, uniqueNameIn(pending.dir, basename(filePath)))
  try {
    renameSync(filePath, target)
  } catch (err) {
    console.warn('[shell] move new file into folder failed:', err)
    return filePath
  }
  afterFileMoved(filePath, target)
  return target
}

/**
 * Everything that keys on a file path follows a rename/move: recents, stars,
 * the AI chat history (project-store), the slides start-screen list and any
 * open tab (which re-grants the new path and refreshes its title).
 */
function afterFileMoved(oldPath: string, newPath: string): void {
  // a converted legacy copy renamed inside its staging dir is the same document under a new name
  // (the opener follows it); one that moved elsewhere (the UniWork store) has its real home now
  if (!legacyOpener.fileMoved(oldPath, newPath)) forgetConvertedDocument(oldPath)
  replaceRecentFile(oldPath, newPath)
  projectFileRenamed(oldPath, newPath)
  uniworkDocs?.mindFileMoved(oldPath, newPath)
  if (/\.pptx$/i.test(newPath)) void replaceSlidesRecentFile(oldPath, newPath)
  const affected = tabManager?.renameTabFile(oldPath, newPath) ?? []
  const detachedAffected = detachedRenameFile(oldPath, newPath)
  if (detachedAffected) affected.push(detachedAffected)
  notifyEditorsOfMove(affected, oldPath, newPath)
}

/** every module's own rename IPC for the views whose path moved */
function notifyEditorsOfMove(
  affected: Array<{ kind: TabKind; webContents: WebContents }>,
  oldPath: string,
  newPath: string,
): void {
  for (const t of affected) {
    if (t.kind === 'slides') slidesFileRenamed(t.webContents, oldPath, newPath)
    else if (t.kind === 'docs') docsFileRenamed(t.webContents, oldPath, newPath)
    else if (t.kind === 'sheets') sheetsFileRenamed(t.webContents, oldPath, newPath)
    else if (t.kind === 'markdown') markdownFileRenamed(t.webContents, oldPath, newPath)
    else if (t.kind === 'html') htmlFileRenamed(t.webContents, oldPath, newPath)
    else if (t.kind === 'pdf') pdfFileRenamed(t.webContents, oldPath, newPath)
  }
}

/**
 * S18: a document renamed on the server kept its file name because an editor
 * holds the working copy (a rename under an open handle is refused on Windows).
 * The title still has to reach the tab and the editor: re-title the open
 * tab/window by path and hand the view the module's own rename IPC with
 * `newPath === path`, the desktop equivalent of the X-02 `file.renamed` event.
 */
function afterTitleChanged(path: string, title: string): void {
  const affected = tabManager?.retitleTabFile(path, title) ?? []
  const detached = detachedRetitleFile(path, title)
  if (detached) affected.push(detached)
  notifyEditorsOfMove(affected, path, path)
}

function trackedFilesUnder(dir: string): string[] {
  return pathsUnder(dir, [
    ...readRecentFiles(),
    ...readStarredFiles(),
    ...projectFilePaths(),
    ...readSlidesRecentFiles(),
    ...(tabManager?.openFilePaths() ?? []),
    ...detachedFilePaths(),
  ])
}

function statMaybeFile(path: string): { isFile: () => boolean } | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

function fileTargetSources(): FileTargetSources {
  return {
    insideAnyRoot: (p) => insideAnyRoot(p),
    trackedPaths: [
      ...readRecentFiles(),
      ...readStarredFiles(),
      ...projectFilePaths(),
      ...readSlidesRecentFiles(),
      ...(tabManager?.openFilePaths() ?? []),
      ...detachedFilePaths(),
    ],
  }
}

/** a folder moved/renamed: re-key every tracked file that lived under it */
function afterFolderMoved(oldDir: string, newDir: string, filesBefore: readonly string[]): void {
  // every local file's Mind chat under the folder, not only the tracked files'
  uniworkDocs?.mindFileMoved(oldDir, newDir)
  for (const file of filesBefore) afterFileMoved(file, rebasePath(file, oldDir, newDir))
}

const folderWatchers = new Map<string, FolderWatcher>()

let fileIndexStore: FileIndexStore | null = null
let fileIndexer: FileIndexer | null = null

/** the search index lives in userData and follows the save folder plus recents/starred */
function ensureFileIndexer(): FileIndexer | null {
  if (fileIndexer) return fileIndexer
  try {
    fileIndexStore = new FileIndexStore(join(app.getPath('userData'), 'file-index.db'))
  } catch (e) {
    console.warn('[file-index] unavailable:', e instanceof Error ? e.message : e)
    return null
  }
  fileIndexer = new FileIndexer(fileIndexStore, extractWorkerPath, {
    roots: () => folderRootPaths().filter((root) => existsSync(root)),
    extraPaths: () => [...readRecentFiles(), ...readStarredFiles()],
    excludedFolders: excludedFolderPaths(),
  })
  return fileIndexer
}

/** one recursive watcher per tree root; follows the save-folder setting and the added folders */
function ensureFolderWatchers(): void {
  const excluded = excludedFolderPaths()
  const wanted = new Set(
    folderRootPaths().filter(
      (root) =>
        existsSync(root) && (excluded.length === 0 || !isUnderExcludedFolder(root, excluded)),
    ),
  )
  for (const [root, watcher] of folderWatchers) {
    if (wanted.has(root) && watcher.active) continue
    watcher.close()
    folderWatchers.delete(root)
  }
  for (const root of wanted) {
    if (folderWatchers.has(root)) continue
    const watcher = new FolderWatcher(root, (dirs) => {
      fileIndexer?.refresh()
      for (const wc of webContents.getAllWebContents()) {
        if (!wc.isDestroyed()) wc.send(HOME_CHANNELS.folderChanged, dirs)
      }
    })
    folderWatchers.set(root, watcher)
  }
}

function applyMenuFor(kind: TabKind): void {
  switch (kind) {
    case 'docs':
      buildDocsMenu()
      break
    case 'sheets':
      installSheetsMenu()
      break
    case 'slides':
      installSlidesMenu()
      break
    case 'pdf':
      buildPdfMenu()
      break
    case 'markdown':
      buildMarkdownMenu()
      break
    case 'html':
      buildHtmlMenu()
      break
    case 'note':
      buildHomeMenu({ page: true })
      break
    default:
      buildHomeMenu()
  }
  withViewMenu(kind, tm, APP_SETTINGS_PATH)
}

/** `{ accelerator }` when the shortcut table gives the item one, to spread into a menu item */
function acc(accelerator: string | undefined): { accelerator?: string } {
  return accelerator ? { accelerator } : {}
}

/** Full screen and, in a development build, Developer tools: the View items every
 *  shell-built menu carries (the same keys in every window, common-20 / common-21) */
function shellViewItems(): MenuItemConstructorOptions[] {
  const labels = appMenuLabels(currentLang())
  return [
    ...(app.isPackaged
      ? []
      : [toggleDevToolsItem(labels, devToolsAccelerator()), { type: 'separator' as const }]),
    { role: 'togglefullscreen', label: labels.fullscreen, ...acc(fullScreenAccelerator()) },
  ]
}

/** The Home menu's View menu: the interface-scale items (Home follows the scale). */
function viewMenuTemplate(): MenuItemConstructorOptions {
  return {
    label: tm('menuView'),
    submenu: [
      ...uiScaleMenuItems(
        tm,
        APP_SETTINGS_PATH,
        interfaceScaleAccelerators(),
        interfaceScaleAliasAccelerators(),
      ),
      { type: 'separator' },
      ...shellViewItems(),
    ],
  }
}

/** The View menu of the PDF, Markdown and HTML windows. No reload (a packaged build has none,
 *  common-22) and no zoom items: each module's renderer owns its zoom keys. */
function moduleViewMenuTemplate(): MenuItemConstructorOptions {
  return { label: appMenuLabels(currentLang()).view, submenu: shellViewItems() }
}

/// Interface scale (genoffice#1913). Read once at boot, then replaced by the View menu.
let currentUiScale = 1

/** Ctrl+W and Ctrl+F4 close a detached editor window before its page sees the key; the
 *  shell window's tabs take theirs in the tab manager. A slide show or a dialog keeps its own. */
function installDetachedCloseKey(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('before-input-event', (event, input) => {
      const key = matchShellKey(input, {
        platform: shortcutPlatform(),
        devTools: false,
        activeKind: 'home',
      })
      if (key?.command !== 'close-tab') return
      const owner = BrowserWindow.fromWebContents(contents)
      if (!owner || !isDetachedEditorWindow(owner)) return
      event.preventDefault()
      owner.close()
    })
  })
}

/**
 * Stamp the stored interface scale into every renderer — now, and for any
 * window created later.
 *
 * `web-contents-created` is the hook that covers all three window kinds at
 * once: the shell window, every tab's WebContentsView, and a detached editor
 * window. Each gets it on `did-finish-load`, because a stylesheet inserted
 * before the document exists is thrown away.
 */
function installUiScale(): void {
  currentUiScale = readUiScale(APP_SETTINGS_PATH())
  app.on('web-contents-created', (_event, contents) => {
    contents.on('did-finish-load', () => applyUiScaleTo(contents, currentUiScale))
  })
  applyUiScaleToAll(currentUiScale)
  // A scale change moves the tab strip, so the editor views below it have to
  // move too — and the Windows/Linux caption band is sized from it.
  onUiScaleChanged((scale) => {
    currentUiScale = scale
    tabManager?.layout()
    refreshTitleBarOverlay()
  })
}

/**
 * UNI-2510: a view showing a UniWork document that loads again (crash reload, a module's own
 * reload) is a new editor session for the web's `editor_session_id`. `web-contents-created` covers
 * tab views and detached windows; contents with no document path are ignored.
 */
function installEditorSessionReload(): void {
  app.on('web-contents-created', (_event, contents) => {
    watchEditorLoads(
      contents,
      (wcId) => tabManager?.describeWebContents(wcId)?.filePath ?? detachedFilePathFor(wcId),
      (path) => uniworkDocs?.service.noteEditorLoaded(path),
    )
  })
}

function refreshTitleBarOverlay(): void {
  if (process.platform === 'darwin' || !shellWindow || shellWindow.isDestroyed()) return
  shellWindow.setTitleBarOverlay(tabStripOverlay(nativeTheme.shouldUseDarkColors, currentUiScale))
}

/**
 * Window icon for runs that do not carry the packager icon: a dev run (`electron apps/shell`) on
 * Windows / Linux, and Linux window managers that read the window rather than the .desktop file.
 * Packaged Windows builds embed build/icon.ico in the exe and macOS takes the bundle's icns.
 */
function windowIconPath(): string | undefined {
  if (process.platform === 'darwin' || (app.isPackaged && process.platform === 'win32')) {
    return undefined
  }
  const icon = join(app.getAppPath(), 'build', 'icon.png')
  return existsSync(icon) ? icon : undefined
}

function createShellWindow(): void {
  const icon = windowIconPath()
  // Last session's geometry, when a display can still show it.
  // A saved position on an unplugged monitor falls back to the default
  // placement rather than opening where it cannot be grabbed.
  const restored = readShellWindowState(
    APP_SETTINGS_PATH(),
    screen.getAllDisplays().map((display) => display.workArea),
  )
  const win = new BrowserWindow({
    width: restored?.width ?? SHELL_WINDOW_DEFAULT_WIDTH,
    height: restored?.height ?? SHELL_WINDOW_DEFAULT_HEIGHT,
    // x/y only when a saved position survived validation; omitting them keeps
    // Electron's default placement on a first run
    ...(restored ? { x: restored.x, y: restored.y } : {}),
    minWidth: SHELL_WINDOW_MIN_WIDTH,
    minHeight: SHELL_WINDOW_MIN_HEIGHT,
    title: 'UniWork Office',
    ...(icon ? { icon } : {}),
    // Paint the theme's surface before the renderer's first frame so the window
    // does not flash white in dark mode. nativeTheme.themeSource is already set
    // from the saved theme in app.whenReady, before this window is created.
    // macOS uses vibrancy below, which must stay transparent.
    ...(process.platform === 'darwin'
      ? {}
      : { backgroundColor: shellWindowBackground(nativeTheme.shouldUseDarkColors) }),
    // vibrancy: editor modules punch translucent regions (e.g. the slides
    // thumbnail pane) through to the desktop
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, vibrancy: 'sidebar' as const }
      : {
          // the tab strip is the title bar, as on macOS; the application menu
          // stays registered for its accelerators and opens from the strip's
          // menu button (Alt still reveals the native bar where one exists)
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: tabStripOverlay(nativeTheme.shouldUseDarkColors, currentUiScale),
          autoHideMenuBar: true,
        }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  // the stored rectangle is the normal-state one, so a maximized session
  // reopens maximized instead of as a screen-sized ordinary window
  if (restored && process.platform === 'win32') restoreWindowsNormalSize(win, restored)
  if (restored?.maximized) win.maximize()
  shellWindow = win
  sessionSnapshot.onShellCreated()
  nativeTheme.on('updated', refreshTitleBarOverlay)
  win.once('closed', () => nativeTheme.off('updated', refreshTitleBarOverlay))
  // dragging the window by the tab strip's blank (draggable) area produces no
  // DOM event anywhere — will-move is the only signal to dismiss popovers
  win.on('will-move', () => broadcastChromePressed())
  // remember the window's position and size for the next launch
  installShellWindowBoundsPersistence(APP_SETTINGS_PATH(), win)
  // A detached editor window claims the process-global menu/active-editor targets
  // while focused; take them back when the shell window regains focus. Keyboard
  // focus must land back on the active tab's view too — regaining window focus
  // gives it to the chrome webContents, leaving typing dead in the document.
  win.on('focus', () => {
    tabManager?.refreshActiveTargets()
    tabManager?.focusActiveView()
    // S18: coming back to the app re-reads the open document, so a rename made
    // on the web shows without waiting for the feed
    activeDocRefresh.gainedFocus(tabManager?.activeFilePath())
  })

  const inUniworkStore = (path: string): boolean =>
    uniworkDocs?.service.store.isInside(path) === true
  const manager = new TabManager(
    win,
    () => {
      win.webContents.send(TABS_CHANNELS.changed, manager.list())
      publishOpenDocumentsIfOwner([...manager.openFilePaths(), ...detachedFilePaths()])
      // a converted legacy document's temp copy goes once no tab shows it (closed, or saved elsewhere)
      legacyOpener.sweep()
      // a UniWork copy written outside the save hook shows as dirty once its tab is active
      activeDocRefresh.tabsChanged(manager.activeFilePath())
    },
    applyMenuFor,
    // no extension: these tabs have no file on disk yet; the title becomes the
    // real filename (the localized untitled default + .docx etc.) once the first save lands
    (kind) =>
      kind === 'docs'
        ? tm('untitledDoc')
        : kind === 'slides'
          ? tm('untitledDeck')
          : kind === 'markdown'
            ? tm('untitledMarkdown')
            : kind === 'html'
              ? tm('untitledHtml')
              : tm('untitledSheet'),
    // the tab strip is interface chrome, so its height follows the scale
    () => currentUiScale,
    // F12 opens the developer tools in a development build only
    () => !app.isPackaged,
    // UNI-2033: a read-only copy of an older version says so in its title
    (filePath, title) => withViewVersionTitle(title, filePath, currentLang(), inUniworkStore),
    (path) => !isUniworkBoundPath(path) && existsSync(path),
  )
  win.once('closed', manager.startSleepSweeper(tabSleepEnabled))
  tabManager = manager
  const hoverCard = createTabHoverCard(win, () => tabStripHeight(currentUiScale))
  tabHoverCard = hoverCard
  win.once('closed', () => {
    if (tabHoverCard === hoverCard) tabHoverCard = null
  })
  setDetachedTitleDecorator((filePath, title) =>
    withViewVersionTitle(title, filePath, currentLang(), inUniworkStore),
  )
  manager.setClosedListener((closed) => {
    if (!isUniworkBoundPath(closed.filePath)) recentlyClosed.push(closed)
  })
  // UNI-3062 point 9: a document made blank from New and closed as it is goes away by itself.
  // Only a close by the user's own hand: never a quit, a sign-out or an update.
  manager.setLeavingListener(blankLeaving(() => uniworkDocs?.service))
  manager.setWorkListener((wc) => {
    const shown = manager.shownByView(wc.id) ?? detachedShownBy(wc.id)
    workedOnShown(() => uniworkDocs?.service, shown)
  })

  // Docking: a detached window dragged over this window's tab strip hands its
  // document back. The strip reports the insertion slot for each preview
  // (lastDockIndex); the slot is consumed by the dock that follows.
  setDockHost({
    band: () => dockBandFor(win, currentUiScale),
    preview: (x) => {
      if (!win.isDestroyed())
        win.webContents.send(TABS_CHANNELS.dockPreview, x === null ? null : { x })
    },
    dock: (tab) => {
      const index = lastDockIndex
      lastDockIndex = undefined
      if (!win.isDestroyed()) win.webContents.send(TABS_CHANNELS.dockPreview, null)
      manager.attachTab(tab, index)
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    },
  })

  // pushRecent-triggered docs menu rebuilds must not clobber the active tab's
  // menu; a focused detached docs window owns the menu just like an active tab
  setDocsMenuGate(
    () =>
      focusedDetachedKind() === 'docs' || manager.list().some((t) => t.active && t.kind === 'docs'),
  )

  setDocsShellWindow(win)
  setSheetsShellWindow(win)
  setDocsHostWindowHook((wc) => detachedWindowForWebContents(wc.id))
  setSheetsHostWindowHook((wc) => detachedWindowForWebContents(wc.id))
  // the cross-workbook range picker returns focus to the editing tab
  setSheetsActivateTabHook((wcId) => {
    const tabId = tabManager?.tabIdForWebContents(wcId)
    if (tabId !== undefined) tabManager?.activateTab(tabId)
  })
  setSlidesShellWindow(win)
  setSlidesHostWindowHook((wc) => detachedWindowForWebContents(wc.id))
  setSlidesShowBleed((wc, on) => manager.setContentBleed(wc, on))
  setHtmlPresentHooks({
    setBleed: (wc, on) => manager.setContentBleed(wc, on),
    hostWindow: (wc) => detachedWindowForWebContents(wc.id) ?? win,
    openTab: (owner, title) => {
      manager.openHtmlPresentTab(owner, title)
      return true
    },
    closeTab: (wc) => {
      const id = manager.tabIdForWebContents(wc.id)
      if (id) void manager.closeTab(id)
      return !!id
    },
  })
  // A detached docs/sheets window can outlive the shell window; its hooks must
  // then reach the live tab manager (recreating the shell), never this closure's.
  setDocsShellHooks({
    openTab: (openPath, options) => ensureTabManager().openDocsTab(openPath, options),
    openAiDocTab: (content) =>
      ensureTabManager().openDocsTab(undefined, { newBlank: true, aiContent: content }),
    listTabs: () =>
      (tabManager?.list() ?? [])
        .filter((t) => t.kind === 'docs')
        .map((t) => ({ id: t.id, title: t.title, focused: t.active })),
    arrangeAll: arrangeDocsWindows,
    gatherWindows: gatherDocsWindows,
    detachedWindowCount: () => detachedWindowsOf('docs').length,
    focusTab: (id) => tabManager?.activateTab(id),
    // ⌘W in a detached docs window closes that window (its own close guard runs)
    closeActiveTab: () => {
      const focused = BrowserWindow.getFocusedWindow()
      if (focused && focused !== win) focused.close()
      else tabManager?.closeActiveTab()
    },
    openGeneratedPath: (path) => openGeneratedDocument(path),
    openSettings: (section) => {
      if (!shellWindow || shellWindow.isDestroyed()) return
      shellWindow.show()
      shellWindow.focus()
      if (!shellWindow.webContents.isDestroyed()) {
        shellWindow.webContents.send(HOME_CHANNELS.openSettingsEvent, section)
      }
    },
  })
  setSheetsCloseTabHook(() => {
    const focused = BrowserWindow.getFocusedWindow()
    if (focused && focused !== win) focused.close()
    else tabManager?.closeActiveTab()
  })
  // ⌘W targets the focused window: in a detached slides editor window it closes
  // that window (running its own close guard), not the shell's active tab
  setSlidesCloseTabHook(() => {
    const focused = BrowserWindow.getFocusedWindow()
    if (focused && focused !== win) focused.close()
    else manager.closeActiveTab()
  })
  // When ⌘O opens a file inside a tab, sync the tab title/path (used for de-dup by path) and record it as recent.
  // The first save / save-as fires this too, so applyPendingDir also runs here.
  // Editor File > Open picked a legacy or OpenDocument file: route through the shell converter seam
  const openLegacyFromPicker = (path: string) => {
    if (!localImportFormatForPath(path)) return false
    routeDocumentPath(path)
    return true // the shell handled the choice, including a managed-file refusal
  }
  setDocsLegacyOpenHook(openLegacyFromPicker)
  setSheetsLegacyOpenHook(openLegacyFromPicker)
  setSlidesLegacyOpenHook(openLegacyFromPicker)
  // Save As, not an open: the Mind chat of a local file goes along
  setSheetsWorkbookSavedAsHook((wc, path) => uniworkDocs?.mindFileSavedAs(wc, path))
  setSlidesSavedAsHook((wc, path) => uniworkDocs?.mindFileSavedAs(wc, path))
  setSheetsWorkbookOpenedHook((wc, path) => {
    if (isHiddenExport(wc.id) || isHiddenExportPath(path)) return
    manager.setTabFileFor(wc.id, path)
    detachedSetFileFor(wc.id, path)
    recordRecentFile(path)
    applyPendingProject(wc.id, path)
  })
  setSlidesOpenedHook((wc, path) => {
    if (isHiddenExport(wc.id) || isHiddenExportPath(path)) return
    manager.setTabFileFor(wc.id, path)
    detachedSetFileFor(wc.id, path)
    recordRecentFile(path)
    applyPendingProject(wc.id, applyPendingDir(wc.id, path))
  })
  // File > Rename / Move inside a deck: recents, stars, project history and tabs follow
  setSlidesFileMovedHook(afterFileMoved)
  // docs' save-as / silent first save lands on a new path → sync the tab title too
  setDocsFileSavedHook((wc, path) => {
    uniworkDocs?.mindFileSavedAs(wc, path)
    manager.setTabFileFor(wc.id, path)
    detachedSetFileFor(wc.id, path)
    recordRecentFile(path)
    const moved = applyPendingDir(wc.id, path)
    applyPendingProject(wc.id, moved)
    return moved
  })
  // ⌘O / open-path inside a docs tab: sync the tab title immediately, same
  // contract as the sheets/slides opened hooks (a plain save to the original
  // path never renames the tab, so the open must — r115)
  setDocsFileOpenedHook((wcId, path) => {
    if (isHiddenExport(wcId) || isHiddenExportPath(path)) return
    manager.setTabFileFor(wcId, path)
    detachedSetFileFor(wcId, path)
    recordRecentFile(path)
    applyPendingProject(wcId, applyPendingDir(wcId, path))
  })
  // markdown untitled first save / Save As lands on a new path
  setMarkdownFileSavedHook((wc, path) => {
    uniworkDocs?.mindFileSavedAs(wc, path)
    manager.setTabFileFor(wc.id, path)
    detachedSetFileFor(wc.id, path)
    recordRecentFile(path)
    const moved = applyPendingDir(wc.id, path)
    applyPendingProject(wc.id, moved)
    return moved
  })
  setHtmlFileSavedHook((wc, path) => {
    uniworkDocs?.mindFileSavedAs(wc, path)
    manager.setTabFileFor(wc.id, path)
    detachedSetFileFor(wc.id, path)
    recordRecentFile(path)
    const moved = applyPendingDir(wc.id, path)
    applyPendingProject(wc.id, moved)
    return moved
  })
  setHtmlProvisionalTitleHook((wc, title) => {
    manager.setTabTitleFor(wc.id, title)
    detachedSetTitleFor(wc.id, title)
  })
  // A redacted copy becomes this tab's document; the source still exists.
  setPdfRedactionSavedHook((wc, path) => {
    manager.setTabFileFor(wc.id, path)
    detachedSetFileFor(wc.id, path)
    recordRecentFile(path)
    applyPendingProject(wc.id, applyPendingDir(wc.id, path))
  })
  // pdf content-derived auto-rename: the file moved on disk, follow it everywhere
  // the Save the reader pressed was refused by the file or its folder: the tab they are
  // looking at goes on to Save As. A tab left since then does not
  setPdfSaveAsRequestedHook((wc) => {
    const tab = activePdfTarget()
    if (tab?.webContents === wc) void savePdfAs(tab)
  })
  setPdfRenamedHook((wc, oldPath, newPath) => {
    manager.setTabFileFor(wc.id, newPath)
    detachedSetFileFor(wc.id, newPath)
    replaceRecentFile(oldPath, newPath)
    projectFileRenamed(oldPath, newPath)
    uniworkDocs?.mindFileMoved(oldPath, newPath)
  })
  // markdown "convert & open in Docs" → route the fresh .docx to a docs tab
  setMarkdownDocxExportedHook((path) => {
    openDocumentPath(path)
  })
  // Word export to a path already open in a docs tab: close that tab before the file is
  // written (its unsaved-changes prompt applies, and a later save of the stale document
  // could otherwise overwrite the export); a cancelled close aborts the export.
  setHtmlDocxExportPrepareHook(async (path) => {
    const stale = manager.findDocsTabByPath(path)
    if (!stale) return true
    const active = manager.list().find((t) => t.active)?.id
    await manager.closeTab(stale, { byShell: true })
    if (active && active !== stale) manager.activateTab(active)
    return !manager.findDocsTabByPath(path)
  })
  setHtmlDocxExportedHook((path) => {
    openDocumentPath(path)
  })

  // Closing the whole window walks every dirty sheets/pdf/slides/docs tab through
  // the same save/don't-save/cancel prompt; any cancel aborts the close. An
  // all-clean close is left untouched, so ⌘Q keeps quitting the app.
  installShellCloseGuard(win, manager, {
    inFlight: () => appQuitInFlight,
    clear: clearQuitInFlight,
    resume: () => app.quit(),
  })

  win.on('closed', () => {
    if (shellWindow === win) {
      shellWindow = null
      shellBeforeArrange = null
    }
    if (tabManager === manager) {
      const dropped = manager.openFilePaths()
      if (dropped.length > 0) void uniworkDocs?.service.notePathsDropped(dropped)
      // the close guard has already settled every unsaved tab, so the tabs left are the session
      finishRestore?.()
      sessionSnapshot.onShellClosed(dropped, detachedFilePaths())
      tabManager = null
      setDockHost(null)
      publishAllOpenDocuments()
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(SHELL_RENDERER_DIR, 'index.html'))
  }
}

// ---- routing: one dispatch function for every open path ----

function notifyUnsupportedFile(filePath: string): void {
  const ext = extname(filePath).slice(1).toLowerCase() || basename(filePath)
  showAppWarning(tm('errUnsupportedExt', { ext }))
}

/** shell-hosted warning box; focused when a shell window exists, standalone otherwise */
function showAppWarning(message: string): void {
  if (process.env.UNIWORK_BRIDGE_SILENT === '1') return
  const options = { type: 'warning' as const, message, buttons: [tm('pdfPwdOk')], noLink: true }
  void beginLegacyProgress.waitForIdle().then(() => {
    if (shellWindow && !shellWindow.isDestroyed()) {
      shellWindow.show()
      shellWindow.focus()
      void dialog.showMessageBox(shellWindow, options)
    } else {
      void dialog.showMessageBox(options)
    }
  })
}

function showAppInfo(message: string): void {
  if (process.env.UNIWORK_BRIDGE_SILENT === '1') return
  const options = { type: 'info' as const, message, buttons: [tm('pdfPwdOk')], noLink: true }
  void beginLegacyProgress.waitForIdle().then(() => {
    if (shellWindow && !shellWindow.isDestroyed()) {
      shellWindow.show()
      shellWindow.focus()
      void dialog.showMessageBox(shellWindow, options)
    } else {
      void dialog.showMessageBox(options)
    }
  })
}

function officeBridgeDeps() {
  return {
    userDataDir: app.getPath('userData'),
    settingsPath: APP_SETTINGS_PATH(),
    openDocumentPath,
    showWarning: showAppWarning,
    showInfo: showAppInfo,
    t: (key: Parameters<typeof tm>[0], params?: Record<string, string | number>) => tm(key, params),
  }
}

function broadcastAgentIntent(intent: AgentIntent): void {
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed()) wc.send(HOME_CHANNELS.agentIntentEvent, intent)
  }
}

function handleAgentIntentUrl(raw: string): boolean {
  const parsed = parseAgentIntentUrl(raw)
  if (!parsed.ok) {
    showAppWarning(tm('uwUnsupported'))
    return false
  }
  revealShellWindow()
  broadcastAgentIntent(parsed.intent)
  return true
}

/** `uniwork://office/app?kind=…` — open a new UniOffice editor tab (no file path in URL). */
function handleOfficeAppUrl(raw: string): boolean {
  const parsed = parseOfficeAppUrl(raw)
  if (!parsed.ok) {
    showAppWarning(tm('uwUnsupported'))
    return false
  }
  revealShellWindow()
  try {
    switch (parsed.kind) {
      case 'docs':
        tabManager?.openDocsTab(undefined, { newBlank: true })
        break
      case 'sheets':
        tabManager?.openSheetsTab(undefined, { newBlank: true })
        break
      case 'slides':
        tabManager?.openSlidesTab()
        break
      case 'markdown':
        tabManager?.openMarkdownTab()
        break
      case 'html':
        tabManager?.openHtmlTab()
        break
      case 'pdf':
        void newPdfTab()
        break
      default:
        showAppWarning(tm('uwUnsupported'))
        return false
    }
    return true
  } catch {
    showAppWarning(tm('uwUnsupported'))
    return false
  }
}

async function openUniWorkUrl(raw: string): Promise<boolean> {
  if (isOfficeAppUrl(raw)) {
    return handleOfficeAppUrl(raw)
  }
  // Compat: uniwork://agent/intent?tab=docs|sheets|… → open UniOffice editor tab
  if (isAgentIntentUrl(raw)) {
    try {
      const url = new URL(raw.trim())
      const tab = (url.searchParams.get('tab') || '').toLowerCase()
      if ((OFFICE_APP_KINDS as readonly string[]).includes(tab)) {
        return handleOfficeAppUrl(`uniwork://office/app?kind=${tab}`)
      }
    } catch {
      /* fall through to normal agent intent */
    }
    return handleAgentIntentUrl(raw)
  }
  revealShellWindow()
  return handleOfficeLaunchUrl(raw, officeBridgeDeps())
}

async function openOfficeBridgeUrl(raw: string): Promise<boolean> {
  return openUniWorkUrl(raw)
}

/**
 * The office-bridge session's own save path: the module flushes, then the
 * bridge host saves the path. Unchanged behaviour; the routing decision that
 * calls it lives in uniwork-docs/first-save-open (saveTabToUniWork, S01-R1-6).
 */
async function saveViaOfficeBridge(filePath: string): Promise<boolean> {
  const wc =
    tabManager?.activePdfTab()?.webContents ??
    tabManager?.activeMarkdownTab()?.webContents ??
    tabManager?.activeHtmlTab()?.webContents
  const active = tabManager?.list().find((t) => t.active)
  if (active?.kind === 'docs' || active?.kind === 'sheets' || active?.kind === 'slides') {
    const views = webContents.getAllWebContents()
    const editor = views.find((w) => {
      const url = w.getURL()
      return (
        (active.kind === 'docs' && url.includes('://docs/')) ||
        (active.kind === 'sheets' && url.includes('://sheets/')) ||
        (active.kind === 'slides' && url.includes('://slides/'))
      )
    })
    editor?.send('menu:command', 'save')
    await new Promise((r) => setTimeout(r, 400))
  } else if (wc) {
    wc.send('menu:command', 'save')
    await new Promise((r) => setTimeout(r, 400))
  }
  return saveActivePathToUniWork(filePath, officeBridgeDeps())
}

async function saveActiveTabToUniWork(): Promise<boolean> {
  return saveTabToUniWork({
    activeFilePath: () => tabManager?.activeFilePath(),
    isBound: (path) => uniworkDocs?.service.isBound(path) === true,
    requestModuleSave: (path) => requestUniworkModuleSave(path),
    liveBridgeSession: (path) => liveBridgeSessionForPath(path) !== undefined,
    shellContents: () =>
      shellWindow && !shellWindow.isDestroyed() ? shellWindow.webContents : null,
    warn: () => showAppWarning(tm('uwSaveFailed')),
    saveViaBridge: (path) => saveViaOfficeBridge(path),
  })
}

;(globalThis as { __uniworkSaveToOffice?: () => Promise<boolean> }).__uniworkSaveToOffice =
  saveActiveTabToUniWork

/**
 * Files dropped from the OS into any renderer arrive via installDropOpenBridge
 * and route through the normal File > Open pipeline; detached editor windows
 * can host the drop target, so the shell must reveal itself after opening.
 */
const droppedFilesDeps = (placement?: DocsDropPlacement) => ({
  openDocumentPath: (path: string) => openDocumentPath(path, false, true, placement),
  revealShellWindow,
  showWarning: showAppWarning,
  unsupportedMessage: (exts: string[]) => tm('errUnsupportedExt', { ext: exts.join(', ') }),
})

let uniworkDocs: UniworkDocsHandle | null = null
/** re-checks the active UniWork document on a tab switch and when the user comes back to it */
const activeDocRefresh = createActiveDocRefresh({
  noteActivePath: (path) => uniworkDocs?.service.noteActivePath(path),
  refreshPath: (path) => uniworkDocs?.service.refreshPath(path) ?? Promise.resolve(),
})

/** the tab or detached window showing a path (UniWork documents: Save, reload) */
function webContentsForPath(
  path: string,
): { tabId?: string; kind: TabKind; webContents: WebContents } | undefined {
  const tab = tabManager?.findTabByPath(path)
  if (tab) return { tabId: tab.id, kind: tab.kind, webContents: tab.webContents }
  const detached = findDetachedTabByPath(path)
  return detached ? { kind: detached.kind, webContents: detached.webContents } : undefined
}

/**
 * UNI-1993: the window that owns a path, for the "view only" hint: a tab belongs to
 * the shell window (its renderer shows the strip and the notices).
 */
function sourceViewHostForPath(path: string): WebContents | undefined {
  const owner = webContentsForPath(path)
  if (!owner || owner.tabId === undefined) return undefined
  return shellWindow && !shellWindow.isDestroyed() ? shellWindow.webContents : undefined
}

/** the detached editor window showing a path, if it is in one and not in a tab */
function sourceViewDetachedWindowForPath(path: string): BrowserWindow | undefined {
  const owner = webContentsForPath(path)
  if (!owner || owner.tabId !== undefined) return undefined
  return detachedWindowForWebContents(owner.webContents.id)
}

/**
 * G5-03a: the editor state of one path, read fresh from the live views — the
 * owner tab (with its present views folded in) and every detached window of the
 * path. The guarded clean reload compares it across its fetch, so this is never
 * served from the 1 s poll cache. `dirty` is null only when no view answered.
 */
async function editorStateOfPath(
  path: string,
): Promise<{ dirty: boolean | null; aiRunning: boolean; aiEpoch: number }> {
  const wanted = canonicalPath(path)
  const wantedPath = (p: string) => canonicalPath(p) === wanted
  const states = mergeEditorStates([
    ...((await tabManager?.editorDirtyStates(wantedPath)) ?? []),
    ...(await detachedEditorStates(wantedPath)),
  ])
  const merged = states[0]
  return merged
    ? { dirty: merged.dirty, aiRunning: merged.aiRunning, aiEpoch: merged.aiEpoch }
    : { dirty: null, aiRunning: false, aiEpoch: 0 }
}

/** each module's explicit Save, exactly what its File > Save runs */
const requestUniworkModuleSave = createModuleSaveRequester({
  targetForPath: webContentsForPath,
  // a converted legacy copy is flushed in place (its plain Save is a Save As); exact tab path only
  isConvertedPath: (path) => convertedDocumentFor(path) !== undefined,
  sheetsMenuChannel: SHEETS_IPC_CHANNELS.menuAction,
  requestMarkdownSave,
  requestHtmlSave,
  flushPdfSave,
})

/**
 * UNI-2052: the folder / several-files upload. Limits come from the docs
 * service's cache once it exists (until then the server counts as having no
 * folder uploads), the transport rides the signed-in session, and storage PUTs
 * go through Node's global `fetch` (a file-backed Blob goes out with a
 * Content-Length; Electron's `net.fetch` buffers or chunks a request body).
 */
const uniworkFolderUpload = createFolderUploadWiring({
  limits: () => uniworkDocs?.service.limitsCache.get() ?? DEFAULT_DOCUMENT_LIMITS,
  clientOptions: () => {
    const profile = uniworkDeploymentProfile()
    if (!profile) return null
    return {
      apiOrigin: profile.apiOrigin,
      authorized: (call) => authorizedRequest(call),
      isSignedIn: () => uniworkSessionIdentity() !== null,
    }
  },
  storageFetch: (input, init) => fetch(input, init),
})

function uniworkDocsWiring() {
  /** every path a tab or detached editor window shows */
  const openPaths = (): string[] => [...(tabManager?.openFilePaths() ?? []), ...detachedFilePaths()]
  return {
    shellWindow: () => (shellWindow && !shellWindow.isDestroyed() ? shellWindow : null),
    shellContents: () =>
      shellWindow && !shellWindow.isDestroyed() ? shellWindow.webContents : null,
    // UNI-2069: Ask UNI starts on the workspace the Home doclist picked (same bucket + key)
    activeWorkspaceId: () => {
      const accounts = workbenchAccounts()
      return accounts.dbFor(accounts.bucket())?.get(ACTIVE_WORKSPACE_STORE_KEY) || null
    },
    openPath: (path: string) => openDocumentPath(path),
    // G5-04g: a newer-store working copy is locked, never routed to a module
    refuseLockedPath: (path: string) => refuseLockedOpenPath(uniworkDocs?.service, path),
    // an editor covers Home, where the panel of a refused open is
    showHome: () => {
      revealShellWindow()
      tabManager?.openHomeTab()
    },
    isPathOpen: (path: string) => webContentsForPath(path) !== undefined,
    convertLegacy: (input: CloudLegacyConvertInput) => cloudLegacyConverter.convert(input),
    // the module's own Save (same path as the menu), which ends in the user-save hook
    requestModuleSave: requestUniworkModuleSave,
    // UWNM-BE-R4-1: the outside-change check of docs and slides; sheets keeps no such state
    noteShellRewrote: (path: string, bytes: Uint8Array) => {
      forgetDocsDiskState(path)
      noteSlidesRewrite(path, bytes)
    },
    reloadPath: (path: string) => {
      reloadPathTarget(webContentsForPath(path), path, (tabId) => tabManager?.reloadTab(tabId))
    },
    // G5-03a: the FRESH editor state of one path (never the 1 s poll cache),
    // summed over its tab (present views of it folded in) and detached windows.
    // The guarded clean reload reads it before and after its fetch.
    editorStateOf: (path: string) => editorStateOfPath(path),
    activePath: () => tabManager?.activeFilePath(),
    reveal: revealShellWindow,
    // EL-1(b) fix6 (VEL-2): broadcast lock/access read-only flips to every
    // editor webContents so open editors re-query uniwork-state in place.
    pushDocStateChanged: (path: string) => {
      for (const wc of webContents.getAllWebContents()) {
        if (!wc.isDestroyed()) wc.send(UNIWORK_DOC_STATE_CHANGED_CHANNEL, { path })
      }
    },
    // G8-08: the editor showing the path (its preload listens for the reveal)
    commentsTarget: (path: string) => webContentsForPath(path)?.webContents,
    // G8-08/R1-2: the path the invoking editor window shows, so its held
    // reveal is pulled for exactly that path and no other editor's
    // UNI-3062: Mind also works on a file that is not saved yet, which has no path
    editorViewFor: (sender: { id: number }) =>
      tabManager?.describeWebContents(sender.id) ?? describeDetached(sender.id),
    commentsPathFor: (sender: { id: number }) => {
      for (const path of openPaths()) {
        const target = webContentsForPath(path)
        if (target && !target.webContents.isDestroyed() && target.webContents.id === sender.id) {
          return path
        }
      }
      return undefined
    },
    // G8-11: the shell Discussion panel's bridge answers only the shell
    // window's own webContents, and only for the paths open as its tabs
    // (detached editor windows have no panel)
    discussionTabPaths: (sender: { id: number }) =>
      shellWindow && !shellWindow.isDestroyed() && shellWindow.webContents.id === sender.id
        ? (tabManager?.openFilePaths() ?? [])
        : null,
    discussionTarget: (path: string) =>
      shellWindow && !shellWindow.isDestroyed() && tabManager?.findTabByPath(path)
        ? shellWindow.webContents
        : null,
    setDiscussionPanel: (sender: { id: number }, panel: { open: boolean; width: number }) => {
      if (!shellWindow || shellWindow.isDestroyed() || shellWindow.webContents.id !== sender.id) {
        return
      }
      tabManager?.setDiscussionPanel(panel)
    },
    lang: () => currentLang(),
    defaultSaveDir: () => defaultSaveDir(),
    // ADVISOR D4 (a): the gate of the dev-only S6 fixture (unreachable packaged)
    isPackaged: app.isPackaged,
    openPaths,
    closePath: async (path: string) => {
      const tabsClosed = tabManager ? await tabManager.closeTabsShowing(path) : true
      return (await closeDetachedByPath(path)) && tabsClosed
    },
    confirmClosePath: async (path: string) =>
      (tabManager ? await tabManager.confirmCloseTabsShowing(path) : true) &&
      (await confirmCloseDetachedByPath(path)),
    closePathNow: (path: string) => {
      tabManager?.closeTabsShowingNow(path)
      closeDetachedByPathNow(path)
    },
    isPageOpen: (documentId: string) =>
      tabManager?.hasPage(documentId) === true ||
      detachedDocKeys().some((key) => notePageOf(key)?.documentId === documentId),
    forgetFile: (path: string) => {
      removeRecentFiles([path])
      removeStarredFiles([path])
      forgetSlidesRecentFile(path)
    },
    aiHistoryPaths: () => projectFilePaths(),
    forgetAiHistory: (paths: string[]) => projectForgetFiles(paths),
    // S18: a document renamed on the server renamed its working copy on disk;
    // the shell re-keys the tab, the recents/project entries and tells the
    // editor - exactly the path a Home-list rename takes (the desktop host's
    // equivalent of the X-02 `file.renamed` frame event)
    notifyPathRenamed: (oldPath: string, newPath: string) => afterFileMoved(oldPath, newPath),
    // the copy kept its name (an editor holds it): re-title the open tab/window
    // by path and tell the editor, without moving any file
    notifyTitleRenamed: (path: string, title: string) => afterTitleChanged(path, title),
    notifyDocumentRenamed: (documentId: string, title: string) => noteRenamed(documentId, title),
    isAiRunning: (path: string) => {
      const target = webContentsForPath(path)
      return !!target && !target.webContents.isDestroyed() && isAiRunning(target.webContents.id)
    },
    stopAiRun: (path: string) => {
      const target = webContentsForPath(path)
      if (!target || target.webContents.isDestroyed()) return
      clearAiRun(target.webContents.id)
    },
    folderUpload: {
      getLimits: () => uniworkFolderUpload.getLimits(),
      runner: uniworkFolderUpload.runner,
    },
  }
}

function registerDroppedFilesIpc(): void {
  guardedIpc.on(USER_FILE_PATHS_SEEN_CHANNEL, (event, raw: unknown) => {
    rememberUserFiles(event.sender, seenFilePaths(raw))
  })
  // a new Docs view reports ready, and only then replaces the view on screen (#3457)
  guardedIpc.on('app:tab-ready', (event) => tabManager?.revealReadyTab(event.sender.id))
  guardedIpc.on(DROP_OPEN_CHANNEL, (event, raw: unknown, afterTabId: unknown) => {
    // only the shell window's own tab strip names a tab to open behind
    const placement =
      event.sender === shellWindow?.webContents && typeof afterTabId === 'string'
        ? { afterTabId }
        : undefined
    handleDroppedFiles(raw, droppedFilesDeps(placement))
  })
  guardedIpc.on(UNIWORK_DOC_CHANNELS.homeReady, (event) => {
    if (event.sender === shellWindow?.webContents) homeRequests.ready(event.sender)
  })
}

/** the single router: extension decides which module owns the file; false = nothing opened */
function openDocumentPath(
  filePath: string,
  background = false,
  deferReveal = false,
  placement?: DocsDropPlacement,
): boolean {
  // UNI-3062: a blank document about to be moved to the trash stays once it is opened
  uniworkDocs?.service.openingPath(filePath)
  return routeDocumentPath(filePath, background, deferReveal, placement)
}

/**
 * Open a just-written export. Unlike File > Open, an already-open PDF tab is
 * reloaded from disk so a re-export to the same path shows the new bytes
 * instead of the previous in-memory document (which may also hold unsaved
 * annotations). In-memory edits on that tab are discarded — Save would
 * overwrite the file we just exported.
 */
function openGeneratedDocument(filePath: string): boolean {
  if (isHiddenExportPath(filePath)) return true
  if (tabManager && PDF_RE.test(filePath)) {
    const existing = tabManager.findPdfTabByPath(filePath)
    if (existing) {
      tabManager.reloadTab(existing)
      tabManager.activateTab(existing)
      return true
    }
  }
  return openDocumentPath(filePath)
}

/** G5-10: a read-only draft preview (a temp copy under userData) is not a recent file */
function recordRecentFile(filePath: string): void {
  if (isDraftPreviewPath(app.getPath('userData'), filePath)) return
  // a converted legacy copy's staging path is swept when its tab closes: the recents entry is
  // the original the user picked, and the real file once a Save As gives the copy a home
  if (convertedDocumentFor(filePath)) return
  recordRecentFileRaw(filePath)
}

/**
 * Progress for a legacy conversion: the taskbar/dock shows busy right away and,
 * when it takes longer than a blink, a box with Cancel (the file converts with
 * a bundled LibreOffice, a few seconds for a typical document).
 */
let legacyProgressParent: BrowserWindow | null = null
const beginLegacyProgress = createLegacyProgress({
  showMessageBox: (options) => {
    if (process.platform === 'linux') {
      if (legacyProgressParent && !legacyProgressParent.isDestroyed()) {
        legacyProgressParent.destroy()
      }
      legacyProgressParent = new BrowserWindow({
        show: false,
        width: 1,
        height: 1,
        frame: false,
        transparent: true,
        skipTaskbar: true,
        focusable: false,
      })
      return dialog.showMessageBox(legacyProgressParent, options)
    }
    const host = shellWindow && !shellWindow.isDestroyed() ? shellWindow : null
    return host ? dialog.showMessageBox(host, options) : dialog.showMessageBox(options)
  },
  closeBox: () => {
    if (legacyProgressParent) {
      const win = legacyProgressParent
      legacyProgressParent = null
      if (!win.isDestroyed()) win.destroy()
    }
  },
  setProgressBar: (value, options) => {
    const host = shellWindow && !shellWindow.isDestroyed() ? shellWindow : null
    if (!host) return
    if (options) {
      host.setProgressBar(value, options)
    } else {
      host.setProgressBar(value)
    }
  },
  t: (key, params) => tLegacyOpen(currentLang(), key, params),
  cancelLabel: () => tm('btnCancel'),
})

const importWorker = createWorkerOdfFallbackEngine()
function convertDesktopLegacyFile(path: string, options: ConvertLegacyOptions) {
  return convertLegacyFile(path, {
    ...options,
    loOptions: {
      isPackaged: app.isPackaged,
      devCacheRoot: join(app.getAppPath(), 'build', '.cache', `libreoffice-${libreOfficeVersion}`),
    },
  })
}
const legacyImportPrefs = createLegacyImportPrefs({
  settingsPath: APP_SETTINGS_PATH,
  showMessageBox: (options) =>
    shellWindow && !shellWindow.isDestroyed()
      ? dialog.showMessageBox(shellWindow, options)
      : dialog.showMessageBox(options),
  labels: (path) => ({
    message: basename(path),
    detail: tLegacyOpen(currentLang(), legacyProgressDetailKey(path)),
    convert: tLegacyOpen(currentLang(), 'legacyImportConvert'),
    cancel: tm('btnCancel'),
    skip: `${tLegacyOpen(currentLang(), 'legacyImportSkipConfirm')} (${extname(path).toLowerCase()})`,
  }),
})
const legacyOpener = createLegacyOpener({
  confirmImport: legacyImportPrefs.confirm,
  convert: convertDesktopLegacyFile,
  importRoot: () => join(app.getPath('temp'), 'genoffice-imports'),
  openConverted: (doc) => {
    if (!tabManager) throw new Error('the shell window is gone')
    if (
      refuseLockedOpenPath(uniworkDocs?.service, doc.originalPath) ||
      uniworkDocs?.service.isBound(doc.originalPath)
    )
      throw new Error('Original file is no longer available for local import.')
    if (doc.kind === 'sheets') {
      // the same unsaved-new workbook a "New spreadsheet" is: Save asks where to write it
      markSheetsUnsavedNew(doc.tempPath, doc.suggestSaveAs, doc.tempDir)
      try {
        tabManager.openSheetsTab(doc.tempPath)
      } catch (err) {
        unmarkSheetsUnsavedNew(doc.tempPath)
        throw err
      }
      startQueuedWorkbookNudge()
    } else if (doc.kind === 'docs') {
      tabManager.openDocsTab(doc.tempPath)
    } else {
      tabManager.openSlidesTab(doc.tempPath)
    }
  },
  activateConverted: (doc) => {
    const tab = tabManager?.findTabByPath(doc.tempPath)
    if (!tab) return focusDetachedByPath(doc.tempPath)
    tabManager?.activateTab(tab.id)
    return true
  },
  isPathOpen: (path) => webContentsForPath(path) !== undefined,
  openXlsValuesOnly: (path) => {
    if (!tabManager) return false
    recordRecentFile(path)
    const existing = tabManager.findSheetsTabByPath(path)
    if (existing) {
      tabManager.activateTab(existing)
    } else {
      tabManager.openSheetsTab(path)
      startQueuedWorkbookNudge()
    }
    return true
  },
  recordRecent: recordRecentFile,
  odfFallback: {
    ...importWorker,
    convertOdsToXlsx: (bytes, signal) => convertOdsWithSidecar(SIDECAR_BIN, bytes, signal),
  },
  beginProgress: beginLegacyProgress,
  notice: showAppWarning,
  t: (key, params) => tLegacyOpen(currentLang(), key, params),
})

/** UNI-2212: the same converter, progress box and typed notices for a cloud .doc/.xls/.ppt */
const cloudLegacyConverter = createCloudLegacyConverter({
  convert: convertDesktopLegacyFile,
  beginProgress: beginLegacyProgress,
  notice: showAppWarning,
  t: (key, params) => tLegacyOpen(currentLang(), key, params),
})

/** Tracks the last insertion anchor for one drop of one or more Docs files. */
interface DocsDropPlacement {
  afterTabId: string
}

function routeDocumentPath(
  filePath: string,
  /** add the tab without showing it; an already open one stays where it is (#2990) */
  background = false,
  /** keep the current view on screen until a new Docs view is ready (OS drops, #3457) */
  deferReveal = false,
  /** dropped on a Docs tab: new Docs tabs go behind it */
  placement?: DocsDropPlacement,
): boolean {
  // G5-04g: every open route (File > Open, recents, argv, drag, MCP, a module
  // asking for another file) passes through here, so a working copy whose folder
  // declares a store this build does not read is refused in one place: main
  // records the lock, pushes it to the shell renderer and opens nothing. The
  // decision itself lives in refuseLockedOpenPath, which is exercised at runtime.
  if (refuseLockedOpenPath(uniworkDocs?.service, filePath)) {
    if (!background) uniworkDocs?.service.openRefused()
    return false
  }
  if (!existsSync(filePath)) return false
  // a detached editor window already shows this file — focus it, never a second copy
  if (focusDetachedByPath(filePath)) return true
  if (!tabManager) return false
  // .doc / .xls / .ppt: converted in the background, then opened as an unsaved .docx / .xlsx / .pptx
  if (localImportFormatForPath(filePath)) {
    if (uniworkDocs?.service.isBound(filePath)) return false
    return legacyOpener.open(filePath)
  }
  if (DOCX_RE.test(filePath)) {
    recordRecentFile(filePath)
    const existing = tabManager.findDocsTabByPath(filePath)
    if (existing) {
      if (!background) tabManager.activateTab(existing)
    } else if (background) tabManager.addBackgroundTab('docs', filePath)
    else {
      const newTabId = tabManager.openDocsTab(filePath, {
        deferReveal,
        afterTabId: placement?.afterTabId,
      })
      // advance only for new tabs, so files already open keep their positions
      if (placement) placement.afterTabId = newTabId
    }
    return true
  }
  if (XLSX_RE.test(filePath)) {
    recordRecentFile(filePath)
    const existing = tabManager.findSheetsTabByPath(filePath)
    if (existing) {
      if (!background) tabManager.activateTab(existing)
    } else if (background) {
      tabManager.addBackgroundTab('sheets', filePath)
    } else {
      tabManager.openSheetsTab(filePath)
      startQueuedWorkbookNudge()
    }
    return true
  }
  if (PPTX_RE.test(filePath)) {
    recordRecentFile(filePath)
    const existing = tabManager.findSlidesTabByPath(filePath)
    if (existing) {
      if (!background) tabManager.activateTab(existing)
    } else if (background) {
      tabManager.addBackgroundTab('slides', filePath)
    } else {
      // For a new tab the path goes through the pending queue; the renderer consumes it after mounting
      tabManager.openSlidesTab(filePath)
    }
    return true
  }
  if (PDF_RE.test(filePath)) {
    recordRecentFile(filePath)
    const existing = tabManager.findPdfTabByPath(filePath)
    if (existing) {
      if (!background) tabManager.activateTab(existing)
    } else if (background) tabManager.addBackgroundTab('pdf', filePath)
    else tabManager.openPdfTab(filePath)
    return true
  }
  if (TEXT_RE.test(filePath)) {
    recordRecentFile(filePath)
    const existing = tabManager.findMarkdownTabByPath(filePath)
    if (existing) {
      if (!background) tabManager.activateTab(existing)
    } else if (background) tabManager.addBackgroundTab('markdown', filePath)
    else tabManager.openMarkdownTab(filePath)
    return true
  }
  if (HTML_RE.test(filePath)) {
    recordRecentFile(filePath)
    const existing = tabManager.findHtmlTabByPath(filePath)
    if (existing) {
      if (!background) tabManager.activateTab(existing)
    } else if (background) tabManager.addBackgroundTab('html', filePath)
    else tabManager.openHtmlTab(filePath)
    return true
  }
  notifyUnsupportedFile(filePath)
  return false
}

/**
 * "New spreadsheet" no longer drops a file in the default folder up front: the
 * blank workbook is created in a temp directory and its first Save goes through
 * Save As (the same path an .xls/.tsv import takes), so a new tab that is
 * closed without saving leaves nothing behind to delete by hand — the temp
 * directory is discarded with the session. The save pipeline still needs a real
 * file to edit, hence the backing workbook rather than the in-memory blank grid.
 * Falls back to a file in the default folder, then to the in-memory blank tab.
 */
async function newSheetTab(recoverAs?: string, opts?: { aiPreset?: AiPresetInput }): Promise<void> {
  const preset = normalizeAiPreset(opts?.aiPreset)
  // taken up front: the awaits below must not let a later click swap it
  const pendingProject = pendingProjects.take('sheet')
  // recoverAs: the would-be path of a new workbook whose recovery copy
  // survived a crash; the sheets module offers it under that name
  const dir = newFileDir('sheet')
  let suggestedPath = recoverAs ?? uniquePathIn(dir, `${tm('untitledSheet')}.xlsx`)
  // nothing is on disk yet, so two new tabs would otherwise be promised the same name
  for (let i = 2; !recoverAs && sheetsSuggestedPathTaken(suggestedPath); i++)
    suggestedPath = uniquePathIn(dir, `${tm('untitledSheet')} ${i}.xlsx`)
  try {
    // under the import root so the session-close cleanup removes it like an import copy
    const tempDir = join(app.getPath('temp'), 'genoffice-imports', randomUUID())
    mkdirSync(tempDir, { recursive: true })
    const backingPath = join(tempDir, basename(suggestedPath))
    // reserve the name before the first await so a second new tab picks another;
    // the first Save As starts from the name the file would have had
    markSheetsUnsavedNew(backingPath, suggestedPath, tempDir)
    try {
      await atomicWriteFile(backingPath, await blankXlsxBuffer())
    } catch (err) {
      unmarkSheetsUnsavedNew(backingPath)
      throw err
    }
    // eligible for content-derived auto-rename after the first AI generation
    markSheetsUntitledPath(backingPath)
    bindPendingProject(
      pendingProject,
      tabManager?.openSheetsTab(backingPath, preset ? { aiPreset: preset } : undefined),
    )
    startQueuedWorkbookNudge()
    // no recent-file entry yet: there is no user-visible file until it is saved
  } catch (err) {
    console.warn('[shell] temp workbook create failed, writing to the default folder:', err)
    try {
      await atomicWriteFile(suggestedPath, await blankXlsxBuffer())
      markSheetsUntitledPath(suggestedPath)
      // route directly (not via openDocumentPath): creating a sheet is not opening a file
      if (preset && tabManager) {
        bindPendingProject(
          pendingProject,
          tabManager.openSheetsTab(suggestedPath, { aiPreset: preset }),
        )
      } else if (routeDocumentPath(suggestedPath)) {
        // the generic router does not return the tab: look it up so the project stays bound
        bindPendingProject(pendingProject, tabManager?.findSheetsTabByPath(suggestedPath))
      }
    } catch (fallbackErr) {
      console.warn(
        '[shell] blank workbook create failed, opening in-memory blank tab:',
        fallbackErr,
      )
      try {
        tabManager?.openSheetsTab(undefined, { newBlank: true })
      } catch (finalErr) {
        surfaceNewTabError(finalErr)
      }
    }
  }
}

/**
 * A throw anywhere in the create-tab path (view creation, sidecar resolution,
 * renderer load) used to be swallowed by `void`-ed promises and ipc-invoke
 * rejections, so the click looked like a pure no-op — the exact "AI Sheets /
 * AI Slides do nothing" alpha report. Surface the failure instead.
 */
function surfaceNewTabError(err: unknown): void {
  console.error('[shell] new tab failed:', err)
  showErrorDialog(shellWindow, tm('errNewTabFailed'), err)
}

function newDocTab(): void {
  try {
    bindPendingDir('doc', () => tabManager?.openDocsTab(undefined, { newBlank: true }))
  } catch (err) {
    surfaceNewTabError(err)
  }
}

/** MCP: open a blank docs tab and return its webContents id, for the visible-editor bridge */
function openBlankDocsTabForMcp(): number {
  if (!tabManager) throw new Error('UniWork Office is not ready')
  const tabId = tabManager.openDocsTab(undefined, { newBlank: true })
  const view = tabManager.docsTabs().find((t) => t.id === tabId)
  if (!view) throw new Error('the new document tab could not be opened')
  return view.webContents.id
}

/**
 * MCP: open a blank sheets tab and return its webContents id, for the
 * visible-grid bridge. Like the app's own "new spreadsheet", a real blank
 * .xlsx is created up front (the save pipeline needs an on-disk workbook;
 * the fallback in-memory demo grid cannot save) — but the AI auto-rename
 * marking is skipped, the file name is the agent's business.
 */
async function openBlankSheetsTabForMcp(): Promise<number> {
  if (!tabManager) throw new Error('UniWork Office is not ready')
  const filePath = uniquePathIn(defaultSaveDir(), `${tm('untitledSheet')}.xlsx`)
  await atomicWriteFile(filePath, await blankXlsxBuffer())
  const tabId = tabManager.openSheetsTab(filePath)
  const view = tabManager.sheetsTabs().find((t) => t.id === tabId)
  if (!view) {
    // the tab never appeared, so nothing will ever consume this file
    try {
      rmSync(filePath)
    } catch (error) {
      console.warn('[mcp] could not remove the unused blank workbook:', error)
    }
    throw new Error('the new spreadsheet tab could not be opened')
  }
  const wcId = view.webContents.id
  mcpBlankSheetPaths.set(wcId, filePath)
  view.webContents.once('destroyed', () => mcpBlankSheetPaths.delete(wcId))
  // Same nudge the interactive path uses: the renderer subscribes to the open
  // action only after Univer mounts, so a single push can land in the void on a
  // cold start and leave the tab sitting on a blank in-memory workbook.
  startQueuedWorkbookNudge()
  return view.webContents.id
}

/** backing files of blank sheets tabs created by the MCP session tools */
const mcpBlankSheetPaths = new Map<number, string>()

/**
 * MCP: drop a blank sheets tab whose session never became ready, and delete the
 * empty workbook created for it. Without this a failed `create_session` leaves
 * an orphan tab plus an .xlsx in the default save folder that the user never
 * asked for — and nothing in the MCP surface can clean either one up.
 */
function abandonBlankSheetsTabForMcp(wcId: number): void {
  const manager = tabManager
  const filePath = mcpBlankSheetPaths.get(wcId)
  mcpBlankSheetPaths.delete(wcId)
  if (!manager) return
  // the grid may already be usable while the MCP bridge is not: keep anything the user typed
  if (manager.dirtySheetsTabs().some((t) => t.webContents.id === wcId)) return
  if (!abandonBlankTabForMcp(manager.sheetsTabs(), wcId)) return
  if (!filePath) return
  try {
    if (existsSync(filePath)) rmSync(filePath)
  } catch (error) {
    console.warn('[mcp] could not remove the unused blank workbook:', error)
  }
}

/**
 * MCP: close a tab whose session never became ready. Returns false when the
 * tab could not be closed (it is already gone, or the close failed).
 */
function abandonBlankTabForMcp(
  tabs: Array<{ id: string; webContents: WebContents }>,
  wcId: number,
): boolean {
  const tab = tabs.find((t) => t.webContents.id === wcId)
  if (!tab || !tabManager) return false
  try {
    return tabManager.closeTabWithoutPrompt(tab.id)
  } catch (error) {
    console.warn('[mcp] could not close the unused tab:', error)
    return false
  }
}

/** MCP: open a blank slides tab and return its webContents id, for the visible-deck bridge */
function openBlankSlidesTabForMcp(): number {
  if (!tabManager) throw new Error('UniWork Office is not ready')
  const tabId = tabManager.openSlidesTab()
  const view = tabManager.slidesTabs().find((t) => t.id === tabId)
  if (!view) throw new Error('the new presentation tab could not be opened')
  return view.webContents.id
}

function newSlideTab(): void {
  try {
    bindPendingDir('slide', () => tabManager?.openSlidesTab())
  } catch (err) {
    surfaceNewTabError(err)
  }
}

function newMarkdownTab(): void {
  try {
    bindPendingDir('markdown', () => tabManager?.openMarkdownTab())
  } catch (err) {
    surfaceNewTabError(err)
  }
}

/**
 * "New plain text" creates the blank .txt up front, like the blank PDF below: a .txt has no
 * untitled mode in the markdown module (its mode follows the file name), so the file exists
 * first and opens as plain source through the ordinary open route.
 */
function newTxtTab(): void {
  // taken first: a failed write below must not leave the project waiting for a later file
  const pendingProject = pendingProjects.take('txt')
  try {
    const filePath = createBlankTxtFile(newFileDir('txt'), tm('untitledTxt'))
    if (pendingProject) assignToProject(filePath, pendingProject.projectId)
    routeDocumentPath(filePath)
  } catch (err) {
    surfaceNewTabError(err)
  }
}

function newHtmlTab(): void {
  try {
    bindPendingDir('html', () => tabManager?.openHtmlTab())
  } catch (err) {
    surfaceNewTabError(err)
  }
}

/**
 * "New PDF" creates a blank single-page .pdf in the default folder up front and
 * opens it as a regular file tab — the PDF module has no in-memory blank mode
 * (openPdfTab requires a path), same pattern as the blank workbook above.
 */
async function newPdfTab(opts?: {
  aiPreset?: { text: string; autoRun?: boolean; displayText?: string }
}): Promise<void> {
  // taken first: a failed write below must not leave the project waiting for a later PDF
  const pendingProject = pendingProjects.take('pdf')
  try {
    const filePath = uniquePathIn(newFileDir('pdf'), `${tm('untitledPdf')}.pdf`)
    await atomicWriteFile(filePath, await blankPdfBuffer())
    // Opt the file into content-derived auto-naming on its first save
    markPdfUntitledPath(filePath)
    // PDF has no opened/saved shell hook — assign the pending project right here
    if (pendingProject) assignToProject(filePath, pendingProject.projectId)
    const preset = normalizeAiPreset(opts?.aiPreset)
    if (preset && tabManager) {
      tabManager.openPdfTab(filePath, { aiPreset: preset })
      return
    }
    // route directly (not via openDocumentPath), same as the blank workbook above
    routeDocumentPath(filePath)
  } catch (err) {
    surfaceNewTabError(err)
  }
}

/**
 * The sheets renderer subscribes to menu actions only after Univer finishes
 * mounting (seconds on cold start), so a single 'open' can fire into the
 * void. Re-send until the queued workbook is consumed; consumption clears the
 * queue entry main-side (sheets-main), which stops the loop. The nudge only
 * reaches the active tab, so it gates on that tab's own queue entry —
 * background tabs from a multi-select Open pull their path themselves via the
 * renderer's has-queued-workbook poll.
 */
let workbookNudgeTimer: ReturnType<typeof setInterval> | null = null

function startQueuedWorkbookNudge(): void {
  if (workbookNudgeTimer) clearInterval(workbookNudgeTimer)
  const startedAt = Date.now()
  sendSheetsMenuAction('open')
  workbookNudgeTimer = setInterval(() => {
    if (
      !hasActiveQueuedWorkbook() ||
      Date.now() - startedAt > 30_000 ||
      !tabManager?.findSheetsTab()
    ) {
      if (workbookNudgeTimer) clearInterval(workbookNudgeTimer)
      workbookNudgeTimer = null
      return
    }
    sendSheetsMenuAction('open')
  }, 700)
}

// ---- home IPC ----

function statEntries(paths: string[]): Promise<RecentEntry[]> {
  return statPathEntriesAsync(paths, new Set(readStarredFiles()))
}

/** recents, starred and search share one rule for UniWork working copies */
const uniworkRecentLookup: RecentUniworkLookup = (path) =>
  uniworkDocs ? uniworkDocs.service.recentSource(path) : null

function registerHomeIpc(): void {
  // UniWork account (desktop PKCE sign-in): the manager in ./uniwork-auth owns
  // tokens and state; the renderer only gets AccountStatus pushes.
  configureUniworkAccount({ settingsPath: APP_SETTINGS_PATH })
  // the decision-model file search is gone; drop the provider keys it left in app-settings.json
  try {
    scrubFileSearchSetting(APP_SETTINGS_PATH())
  } catch (err) {
    console.warn('[app-settings] could not drop the old file-search keys:', err)
  }
  registerAccountIpc(
    guardedIpc,
    () => (shellWindow && !shellWindow.isDestroyed() ? shellWindow.webContents : null),
    () => tabManager?.openHomeTab(),
  )
  // UniWork documents (open from UniWork, launch links, Save to UniWork); logic in ./uniwork-docs
  uniworkDocs = createUniworkDocs(guardedIpc, uniworkDocsWiring())
  guardedIpc.handle(UNIWORK_DOC_CHANNELS.openNote, async (_event, ref) => {
    try {
      const open = () => openNativeNote(ref, currentLang, noteHost())
      const documentId = String((ref as { documentId?: unknown } | null)?.documentId ?? '')
      // UNI-3062: a page being discarded is called off, or waited for, before it opens
      return await (uniworkDocs && documentId
        ? uniworkDocs.service.whileOpening(documentId, open)
        : open())
    } catch {
      return false
    }
  })
  powerMonitor.on('resume', () => uniworkDocs?.service.notePowerResume())
  app.on('browser-window-focus', () => uniworkDocs?.service.noteWindowFocus())
  // UniWork work data for the Workbench (home, tasks, calendar, profile); logic in ./uniwork-work
  registerUniworkWork(guardedIpc, {
    profile: () => uniworkDeploymentProfile(),
    identity: () => uniworkSessionIdentity(),
    org: () => uniworkAccount().status().org ?? null,
    authorized: (call) => authorizedRequest(call),
    openExternal: (url) => shell.openExternal(url),
  })
  // UniWork Google Drive references for the Documents home (UNI-2194); logic in ./uniwork-drive
  registerUniworkDrive(guardedIpc, {
    profile: () => uniworkDeploymentProfile(),
    identity: () => uniworkSessionIdentity(),
    org: () => uniworkAccount().status().org ?? null,
    authorized: (call) => authorizedRequest(call),
    openExternal: (url) => shell.openExternal(url),
    // the same workspace member lookup the shelved / trash rows use
    memberNames: (workspaceId) =>
      uniworkDocs ? uniworkDocs.service.memberNamesOf(workspaceId) : Promise.resolve(new Map()),
    capability: (orgId) =>
      uniworkDocs
        ? uniworkDocs.capabilityRead(orgId)
        : Promise.resolve({
            kind: 'ok',
            capabilities: { ...NEVER_READ_CAPABILITIES },
            source: 'default',
          }),
  })
  const uniworkService = uniworkDocs.service
  // G8-02: the single comment-author source. A bound document takes the
  // signed-in account's display name; local files and signed-out sessions take
  // the neutral constant — the OS account name is never an author.
  const sourceViewHint = createSourceSaveHint({
    hostForPath: sourceViewHostForPath,
    // a detached window has no renderer to show the band: say it in a native box on that window
    detached: {
      windowForPath: sourceViewDetachedWindowForPath,
      notify: (win, copy) =>
        dialog.showMessageBox(win, {
          type: 'info',
          message: tm('uwSourceViewSaveHint'),
          ...(copy ? { detail: tm('uwSourceViewCopyHint') } : {}),
        }),
    },
  })
  installUniworkModuleSeams(
    uniworkService,
    createCommentAuthorResolver({
      isBound: (path) => uniworkService.isBound(path),
      displayName: uniworkAccountDisplayName,
    }),
    // UNI-1993: a view-only source file reads as bound/read-only/locked to every editor;
    // an explicit Save on one only tells the window that owns it, and a refused Save As,
    // export or print says the same plus where to get a copy
    {
      registry: uniworkService.sourceViews,
      onSourceSave: (path) => sourceViewHint(path),
      onSourceLocked: (path) => sourceViewHint(path, true),
    },
    (orgId) =>
      uniworkAccount()
        .status()
        .orgs?.find((org) => org.id === orgId)?.name,
  )
  // the chip reads "Unsaved changes" while an editor holds edits not saved yet
  startEditorStatePoll({
    // tabs AND detached windows; a path open in both appears twice and the poll
    // merges it (dirty any, aiRunning any, aiEpoch sum)
    editorDirtyStates: async (wanted) => [
      ...((await tabManager?.editorDirtyStates(wanted)) ?? []),
      ...(await detachedEditorStates(wanted)),
    ],
    isBound: (path) => uniworkService.isBound(path),
    saveMark: () => uniworkService.saveMark(),
    noteEditorState: (path, state, mark) => uniworkService.noteEditorState(path, state, mark),
  })

  // G5-03a: the S6 bar's unscaled CSS-px height under the tab strip (TabManager
  // scales it by the interface scale); the shell renderer reports it for the
  // active tab only and resends on every tab switch (0 hides it)
  guardedIpc.handle(UNIWORK_DOC_CHANNELS.barInset, (event, heightPx: unknown) => {
    if (typeof heightPx !== 'number' || !Number.isFinite(heightPx)) return
    if (!shellWindow || shellWindow.isDestroyed()) return
    if (shellWindow.webContents.id !== event.sender.id) return
    tabManager?.setTopInset(heightPx)
  })

  // Reserved for the Hub result channel; the ack is not reported anywhere today.
  guardedIpc.handle(HOME_CHANNELS.agentIntentAck, () => undefined)

  guardedIpc.handle(HOME_CHANNELS.resolveAgentIntent, (_event, text: unknown) => {
    if (typeof text !== 'string') return null
    return resolveAgentIntentFromText(text, 'desktop')
  })

  guardedIpc.handle(HOME_CHANNELS.submitAgentIntent, (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') return false
    const body = raw as Partial<AgentIntent>
    if (!body.target || !body.action) return false
    try {
      const intent = createAgentIntent({
        intentId: typeof body.intentId === 'string' ? body.intentId : undefined,
        target: body.target as AgentIntent['target'],
        action: body.action as AgentIntent['action'],
        scope: (body.scope as AgentIntent['scope']) ?? 'local',
        source: (body.source as AgentIntent['source']) ?? 'dev',
        summary: typeof body.summary === 'string' ? body.summary : 'Agent intent',
        text: typeof body.text === 'string' ? body.text : undefined,
        fields: body.fields,
        requireConsent: body.requireConsent !== false,
      })
      broadcastAgentIntent(intent)
      return true
    } catch {
      return false
    }
  })

  guardedIpc.handle(HOME_CHANNELS.getAppVersion, (): string => app.getVersion())

  // Settings > About: the shipped legal files, opened locally (never a URL)
  guardedIpc.handle(HOME_CHANNELS.openLegalDoc, (_event, doc: unknown): Promise<boolean> =>
    openLegalDoc(doc, legalDocEnv(), { openPath: (path) => shell.openPath(path) }),
  )

  guardedIpc.handle(HOME_CHANNELS.recents, (_event, query: unknown): Promise<RecentPage> =>
    pageRecentPaths(readRecentFiles(), query, new Set(readStarredFiles()), uniworkRecentLookup),
  )

  guardedIpc.handle(HOME_CHANNELS.searchFiles, (_event, raw: unknown): FileSearchPage => {
    const query = (raw && typeof raw === 'object' ? raw : {}) as Partial<FileSearchQuery>
    const indexer = ensureFileIndexer()
    if (!indexer || !fileIndexStore) {
      return { hits: [], total: 0, index: { indexed: 0, pending: 0, scanning: false } }
    }
    // an open search box is the moment a stale index shows; rescan at most once a minute
    indexer.refreshIfStale(60_000)
    const q = typeof query.q === 'string' ? query.q.trim().slice(0, 200) : ''
    const filter = typeof query.ext === 'string' ? query.ext : ''
    const exts = filter && filter !== 'all' ? extensionsForFilter(filter) : undefined
    const offset = Number.isFinite(query.offset) ? Math.max(0, Math.floor(query.offset!)) : 0
    const limit = Number.isFinite(query.limit) ? Math.max(0, Math.floor(query.limit!)) : 50
    const starred = new Set(readStarredFiles())
    const result = q ? fileIndexStore.search(q, { exts, offset, limit }) : { hits: [], total: 0 }
    const hits = enrichWithUniwork(
      result.hits.map((h) => ({ ...h, starred: starred.has(h.path) })),
      uniworkRecentLookup,
    )
    return {
      hits,
      // another account's copies are dropped from the page, so the count follows
      total: Math.max(hits.length, result.total - (result.hits.length - hits.length)),
      index: indexer.progress(),
    }
  })

  // Starred files sort by mtime, which requires stat-ing them all first; they
  // are hand-picked and few, so this is fine. The Starred view's group pills
  // scope the whole query (totals included) through the group map.
  guardedIpc.handle(HOME_CHANNELS.starred, (_event, query: unknown): Promise<RecentPage> =>
    pageStarredPaths(readStarredFiles(), query, uniworkRecentLookup, readStarredGroupMap()),
  )

  guardedIpc.handle(HOME_CHANNELS.starredGroups, (): string[] => readStarredGroups())

  guardedIpc.handle(HOME_CHANNELS.setStarredGroup, (_event, paths: unknown, group: unknown) => {
    setStarredGroup(stringPaths(paths), typeof group === 'string' && group ? group : null)
  })

  guardedIpc.handle(HOME_CHANNELS.statPaths, (_event, paths: unknown): Promise<RecentEntry[]> =>
    statEntries(capStatPaths(stringPaths(paths))),
  )

  guardedIpc.handle(HOME_CHANNELS.toggleStar, (_event, path: unknown) => {
    if (typeof path === 'string' && isUserVisibleFile(path, fileTargetSources()))
      toggleStarredFile(path)
  })

  guardedIpc.handle(HOME_CHANNELS.openPath, (event, path: unknown) => {
    if (typeof path !== 'string' || !path || path.length > 4096) return 'refused'
    // an editor view (markdown wiki links) opens notes only; the shell keeps every document type
    if (!isAbsolute(path) || isUniworkBoundPath(path)) return 'refused'
    if (event.sender !== shellWindow?.webContents && !editorMayOpenPath(path)) return 'refused'
    const ownDoc =
      tabManager?.describeWebContents(event.sender.id)?.filePath ??
      detachedFilePathFor(event.sender.id)
    if (
      !isUserVisibleFile(path, fileTargetSources()) &&
      !canReadAttachment(event.sender, path, ownDoc, isUniworkBoundPath)
    )
      return 'refused'
    // "Stay on Home when opening a document" (#2990): a document opened from the
    // Home page while Home is on screen is added as a tab without switching to it
    const background =
      stayOnHomeEnabled() &&
      event.sender === shellWindow?.webContents &&
      tabManager?.homeIsActive() === true
    const opened = openDocumentPath(path, background)
    fileIndexer?.refresh()
    if (opened) return undefined
    // only a path the view may open is told apart as missing
    return existsSync(path) ? 'refused' : 'missing'
  })

  guardedIpc.handle(HOME_CHANNELS.wbLoadAll, () =>
    loadWorkbenchSnapshot(workbenchAccounts(), syncWorkbenchOwner),
  )

  // every call names the bucket it was loaded from; another account's bucket gets nothing
  guardedIpc.handle(HOME_CHANNELS.wbGetKey, (_event, key: unknown, bucket: unknown) => {
    try {
      if (typeof key !== 'string' || !isAllowedWbKey(key)) return null
      return workbenchAccounts().dbFor(bucket)?.get(key) ?? null
    } catch (err) {
      console.error('[workbench-db] getKey failed', err)
      return null
    }
  })

  guardedIpc.handle(
    HOME_CHANNELS.wbSetKey,
    (_event, key: unknown, value: unknown, bucket: unknown) => {
      try {
        if (typeof key !== 'string' || typeof value !== 'string' || !isAllowedWbKey(key)) return
        workbenchAccounts().dbFor(bucket)?.set(key, value)
      } catch (err) {
        console.error('[workbench-db] setKey failed', err)
      }
    },
  )

  guardedIpc.handle(HOME_CHANNELS.wbRemoveKey, (_event, key: unknown, bucket: unknown) => {
    try {
      if (typeof key !== 'string' || !isAllowedWbKey(key)) return
      workbenchAccounts().dbFor(bucket)?.remove(key)
    } catch (err) {
      console.error('[workbench-db] removeKey failed', err)
    }
  })

  guardedIpc.handle(HOME_CHANNELS.wbImportKeys, (_event, keys: unknown, bucket: unknown) => {
    try {
      if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return { imported: 0 }
      const db = workbenchAccounts().dbFor(bucket)
      if (!db) return { imported: 0 }
      return { imported: db.importKeys(keys as WbKvMap) }
    } catch (err) {
      console.error('[workbench-db] importKeys failed', err)
      return { imported: 0 }
    }
  })

  guardedIpc.handle(HOME_CHANNELS.wbLegacyDone, (_event, bucket: unknown) => {
    try {
      workbenchAccounts().markLegacyRendererDone(bucket)
    } catch (err) {
      console.error('[workbench-db] legacyDone failed', err)
    }
  })

  guardedIpc.handle(
    HOME_CHANNELS.wbExportBackup,
    async (event, media: unknown, bucket: unknown) => {
      try {
        const win = BrowserWindow.fromWebContents(event.sender)
        return await exportWorkbenchBackup(
          win,
          () => workbenchAccounts().dbFor(bucket),
          media && typeof media === 'object'
            ? (media as import('../shared/home-api').WorkbenchIdbMediaDump)
            : null,
        )
      } catch (err) {
        console.error('[workbench-db] exportBackup failed', err)
        return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )

  guardedIpc.handle(HOME_CHANNELS.wbImportBackup, async (event, bucket: unknown) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender)
      return await importWorkbenchBackup(win, () => workbenchAccounts().dbFor(bucket))
    } catch (err) {
      console.error('[workbench-db] importBackup failed', err)
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) }
    }
  })

  guardedIpc.handle(HOME_CHANNELS.browse, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? shellWindow
    if (!win) return
    const result = await showOpenDialogWithMemory(dialog, win, {
      title: tm('dlgOpenTitle'),
      filters: [
        { name: tm('filterSupported'), extensions: [...OPEN_DIALOG_EXTENSIONS] },
        { name: tm('filterWord'), extensions: [...extensionsForFilter('docx')] },
        {
          name: tm('filterExcel'),
          extensions: [...extensionsForFilter('xlsx')],
        },
        { name: tm('filterPpt'), extensions: [...extensionsForFilter('pptx')] },
        { name: tm('filterPdf'), extensions: ['pdf'] },
        { name: tm('filterMarkdown'), extensions: ['md', 'markdown', 'txt', 'json'] },
        { name: tm('filterHtml'), extensions: ['html', 'htm'] },
      ],
      properties: ['openFile', 'multiSelections'],
    })
    if (!result.canceled) {
      rememberUserFiles(event.sender, result.filePaths)
      for (const path of result.filePaths) openDocumentPath(path)
    }
  })

  guardedIpc.handle(HOME_CHANNELS.newDoc, (_event, opts?: HomeNewOpts) => {
    rememberPendingDir('doc', opts)
    rememberPendingProject('doc', opts)
    const preset = normalizeAiPreset(opts?.aiPreset)
    const aiContent = opts?.aiContent
    if (aiContent?.title && aiContent.html) {
      bindPendingDir('doc', () =>
        tabManager?.openDocsTab(undefined, {
          newBlank: true,
          aiContent: { title: aiContent.title, html: aiContent.html },
          ...(preset ? { aiPreset: preset } : {}),
        }),
      )
      return
    }
    if (preset) {
      bindPendingDir('doc', () =>
        tabManager?.openDocsTab(undefined, { newBlank: true, aiPreset: preset }),
      )
      return
    }
    newDocTab()
  })

  guardedIpc.handle(HOME_CHANNELS.newSheet, (_event, opts?: HomeNewOpts) => {
    rememberPendingDir('sheet', opts)
    rememberPendingProject('sheet', opts)
    void newSheetTab(undefined, { aiPreset: opts?.aiPreset })
  })

  guardedIpc.handle(HOME_CHANNELS.newSlide, (_event, opts?: HomeNewOpts) => {
    rememberPendingDir('slide', opts)
    rememberPendingProject('slide', opts)
    const preset = normalizeAiPreset(opts?.aiPreset)
    if (preset) {
      bindPendingDir('slide', () => tabManager?.openSlidesTab(undefined, { aiPreset: preset }))
      return
    }
    newSlideTab()
  })

  guardedIpc.handle(HOME_CHANNELS.newMarkdown, (_event, opts?: HomeNewOpts) => {
    rememberPendingDir('markdown', opts)
    rememberPendingProject('markdown', opts)
    newMarkdownTab()
  })

  guardedIpc.handle(HOME_CHANNELS.newTxt, (_event, opts?: HomeNewOpts) => {
    rememberPendingDir('txt', opts)
    rememberPendingProject('txt', opts)
    newTxtTab()
  })

  guardedIpc.handle(HOME_CHANNELS.newHtml, (_event, opts?: HomeNewOpts) => {
    rememberPendingDir('html', opts)
    rememberPendingProject('html', opts)
    newHtmlTab()
  })

  guardedIpc.handle(HOME_CHANNELS.newPdf, (_event, opts?: HomeNewOpts) => {
    rememberPendingDir('pdf', opts)
    rememberPendingProject('pdf', opts)
    void newPdfTab({ aiPreset: opts?.aiPreset })
  })

  guardedIpc.handle(HOME_CHANNELS.removeRecent, (_event, paths: unknown) => {
    const list = stringPaths(paths)
    removeRecentFiles(list)
    // an unavailable entry's star must go with it, or the Starred view keeps
    // a dead dimmed row the recents list no longer shows
    removeStarredFiles(list.filter((p) => !existsSync(p)))
  })

  // "Star all files in this folder" (#3167): the documents the folder's table
  // lists (its own files, not its subfolders'), so Ask AI can answer from them
  guardedIpc.handle(HOME_CHANNELS.starFolderFiles, (_event, dir: unknown): number => {
    if (!insideRoot(dir)) return 0
    return addStarredFiles(listFolder(dir, new Set()).files.map((file) => file.path))
  })

  // Bulk unstar from the Starred view: every row there is a favorite, so the
  // selection action is "unstar", not "remove from recents" — removeRecent
  // keeps existing files' stars on purpose, which made the Starred view's
  // bulk removal a no-op for anything still on disk
  guardedIpc.handle(HOME_CHANNELS.unstarPaths, (_event, paths: unknown) => {
    removeStarredFiles(stringPaths(paths))
  })

  guardedIpc.handle(HOME_CHANNELS.revealPath, (event, path: unknown) => {
    if (typeof path !== 'string' || !isAbsolute(path) || isUniworkBoundPath(path)) return
    if (
      (uniworkDocs?.mayRevealDownload(event.sender, path) ||
        isUserVisibleFile(path, fileTargetSources())) &&
      existsSync(path)
    )
      shell.showItemInFolder(path)
  })

  guardedIpc.handle(HOME_CHANNELS.listDrafts, () =>
    listDeskDrafts({
      openTabs: async () => [
        ...(tabManager ? await tabManager.openDocuments() : []),
        ...(await detachedOpenDocuments()),
      ],
      recents: readRecentFiles,
      probes: [
        { app: 'docs', ext: /\.docx$/i, mtime: docsRecoveryCopyMtime },
        { app: 'sheets', ext: /\.(xlsx|xlsm|xls|csv)$/i, mtime: sheetsRecoveryCopyMtime },
        { app: 'slides', ext: /\.pptx$/i, mtime: slidesRecoveryCopyMtime },
      ],
    }),
  )

  guardedIpc.handle(HOME_CHANNELS.runDeskTool, async (event, req: unknown) => {
    const host = BrowserWindow.fromWebContents(event.sender) ?? shellWindow
    if (!host) return { ok: false, error: 'failed' }
    return runDeskTool(req, {
      busy: () => deskToolRunning || exportingPdfDocx,
      setBusy: (on) => {
        deskToolRunning = on
      },
      progress: (on) => {
        if (!host.isDestroyed()) host.setProgressBar(on ? 2 : -1)
      },
      pickFiles: async ({ exportable, multi }) => {
        const office = [
          'docx',
          'xlsx',
          'xlsm',
          'xls',
          'csv',
          'tsv',
          'pptx',
          'md',
          'markdown',
          'html',
          'htm',
        ]
        const picked = await showOpenDialogWithMemory(dialog, host, {
          filters: exportable
            ? [{ name: tm('filterSupported'), extensions: office }]
            : [{ name: tm('filterPdf'), extensions: ['pdf'] }],
          properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
        })
        return picked.canceled ? [] : picked.filePaths
      },
      pickSavePath: async (defaultPath) => {
        const picked = await showSaveDialogWithMemory(dialog, host, {
          defaultPath,
          filters: [{ name: tm('filterPdf'), extensions: ['pdf'] }],
        })
        return picked.canceled || !picked.filePath ? null : picked.filePath
      },
      pickFolder: async (defaultPath) => {
        const picked = await showOpenDialogWithMemory(dialog, host, {
          defaultPath,
          properties: ['openDirectory', 'createDirectory'],
        })
        return picked.canceled ? null : (picked.filePaths[0] ?? null)
      },
      convertPdf: (kind, pdfPath) => convertPdfToOffice(kind, pdfPath, host),
      exportPdf: async (input, outPath) => {
        const outcome = await runHeadlessExport(
          { input, outPath, targetFormat: 'pdf', json: false },
          headlessExporters,
        )
        if (!outcome.ok) throw new Error(outcome.message)
      },
      mergePdf: mergePdfBytes,
      splitPdf: splitPdfBytes,
      isOpenInTab: (path) => !!tabManager?.findPdfTabByPath(path) || !!findDetachedTabByPath(path),
      isFile: (path) => existsSync(path) && statSync(path).isFile(),
      exists: existsSync,
      readFile: async (path) => new Uint8Array(await readFileAsync(path)),
      writeFile: (path, bytes) => atomicWriteFile(path, bytes),
      mkdir: async (path) => {
        mkdirSync(path, { recursive: true })
      },
      recordRecent: recordRecentFile,
    })
  })

  guardedIpc.handle(
    HOME_CHANNELS.renameFile,
    (_event, path: unknown, newName: unknown): RenameResult => {
      if (typeof path !== 'string' || typeof newName !== 'string')
        return { ok: false, error: tm('errBadArgs') }
      // UNI-1993: a view-only source is a temp copy; renamed, it would leave the
      // registry and read as a plain editable local file
      if (uniworkDocs?.service.sourceViews.has(path)) return { ok: false, error: tm('errBadArgs') }
      // Validate the raw name before trimming: trimming first would
      // silently turn "report " into "report" and make the
      // trailing-space gate in isValidFileName unreachable. Reject
      // with the localized gate instead of renaming to a different
      // name than requested.
      if (!isValidRawRenameName(newName)) return { ok: false, error: tm('errBadName') }
      if (!renameStaysInApp(path, newName.trim()))
        return { ok: false, error: tm('errBadExtension') }
      if (!isUserVisibleFile(path, fileTargetSources()))
        return { ok: false, error: tm('errBadArgs') }
      const name = newName.trim()
      if (!existsSync(path)) return { ok: false, error: tm('errMissing') }
      const target = join(dirname(path), name)
      if (target === path) return { ok: true, path }
      // A case-only rename (Report.pdf -> report.pdf) hits the source itself on
      // case-insensitive filesystems; only a genuinely different file blocks.
      if (existsSync(target) && !isSameFile(path, target)) {
        return { ok: false, error: tm('errExists') }
      }
      try {
        renameSync(path, target)
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : tm('errRenameFailed') }
      }
      afterFileMoved(path, target)
      return { ok: true, path: target }
    },
  )

  guardedIpc.handle(HOME_CHANNELS.duplicateFile, async (_event, path: unknown) => {
    if (typeof path !== 'string' || !existsSync(path)) return
    if (!isUserVisibleFile(path, fileTargetSources())) return
    await duplicateFile(path)
  })

  guardedIpc.handle(HOME_CHANNELS.deleteFiles, async (_event, paths: unknown) => {
    const targets = fileTargetSources()
    // a missing path still passes so the ghost recent/star entry gets cleaned up
    const list = stringPaths(paths).filter(
      (p) => isUserVisibleFile(p, targets) && statMaybeFile(p)?.isFile() !== false,
    )
    for (const p of list) {
      try {
        await shell.trashItem(p)
      } catch {
        // file already gone or trash unavailable; still drop it from the list
      }
    }
    removeRecentFiles(list)
    // the files were deliberately destroyed — stars must not survive as ghosts
    removeStarredFiles(list)
  })

  guardedIpc.handle(HOME_CHANNELS.openTrash, async () => {
    await openTrash()
  })

  guardedIpc.handle(HOME_CHANNELS.getLanguage, (): Lang => currentLang())

  guardedIpc.handle(HOME_CHANNELS.setLanguage, (_event, lang: unknown) => {
    if (!isLang(lang) || lang === currentLang()) return
    persistLang(lang)
    // an open conflict dialog keeps the old language: it closes as "Decide later"
    uniworkDocs?.service.closeConflictPrompt()
    // the switcher lives on the home page, so the home menu is the active one
    buildHomeMenu()
    installDockMenu()
    installBackToHomeItems()
    for (const wc of webContents.getAllWebContents()) wc.send('app:language-changed', lang)
  })

  guardedIpc.handle(HOME_CHANNELS.getUpdateChannel, (): UpdateChannel => currentUpdateChannel())

  guardedIpc.handle(HOME_CHANNELS.getPinnedUpdateChannel, (): string | null =>
    getPinnedUpdateChannel(),
  )

  guardedIpc.handle(HOME_CHANNELS.setUpdateChannel, (_event, channel: unknown) => {
    // a pinned build always follows its own channel; the choice is not stored
    if (getPinnedUpdateChannel() !== null) return
    if (!isUpdateChannel(channel) || channel === currentUpdateChannel()) return
    cachedUpdateChannel = channel
    writeAppSetting(APP_SETTINGS_PATH(), 'updateChannel', channel)
    applyUpdateChannel(channel)
  })

  guardedIpc.handle(HOME_CHANNELS.getAutoUpdateCheck, () => ({
    on: autoUpdateCheckEnabled(),
    supported: backgroundCheckSupported(),
  }))

  guardedIpc.handle(HOME_CHANNELS.setAutoUpdateCheck, (_event, on: unknown) => {
    if (typeof on !== 'boolean') return
    writeAppSetting(APP_SETTINGS_PATH(), 'autoUpdateCheck', on)
    cachedAutoUpdateCheck = on
  })

  guardedIpc.handle(
    HOME_CHANNELS.onboardingSeen,
    (): boolean => readAppSettings(APP_SETTINGS_PATH()).onboardingSeen === true,
  )

  guardedIpc.handle(HOME_CHANNELS.setOnboardingSeen, (): boolean => {
    try {
      writeAppSetting(APP_SETTINGS_PATH(), 'onboardingSeen', true)
      return true
    } catch {
      return false
    }
  })

  // the update card waits while the first-run guide is on screen
  guardedIpc.handle(HOME_CHANNELS.setOnboardingOnScreen, (_event, onScreen: unknown): void => {
    holdUpdateWindow(onScreen === true)
  })

  guardedIpc.handle(HOME_CHANNELS.getTheme, (): UiTheme => currentTheme())
  // editor tabs ask via the app-wide channel (symmetric with app:get-language)
  ipcMain.handle('app:get-theme', (): UiTheme => currentTheme())

  guardedIpc.handle(HOME_CHANNELS.setTheme, (_event, theme: unknown) => {
    if (theme !== 'light' && theme !== 'dark' && theme !== 'system') return
    if (theme === currentTheme()) return
    cachedTheme = theme
    writeAppSetting(APP_SETTINGS_PATH(), 'theme', theme)
    nativeTheme.themeSource = theme
    refreshTitleBarOverlay()
    for (const wc of webContents.getAllWebContents()) wc.send('app:theme-changed', theme)
  })

  guardedIpc.handle(HOME_CHANNELS.getDocumentTheme, (): DocTheme => currentDocTheme())
  // editor tabs ask via the app-wide channel (symmetric with app:get-theme)
  ipcMain.handle('app:get-document-theme', (): DocTheme => currentDocTheme())

  // measurement units (Settings ▸ General): one preference for every editor's
  // rulers and length fields; unset follows the system region (an English UI
  // in a metric country still gets centimeters)
  const measurementUnitState = (): MeasurementUnitState => {
    const saved = readAppSettings(APP_SETTINGS_PATH()).measurementUnit
    if (isMeasurementUnit(saved)) return { unit: saved, explicit: true }
    const unit =
      measurementUnitForRegion(app.getLocaleCountryCode()) ??
      defaultMeasurementUnit(app.getLocale() || 'en-US')
    return { unit, explicit: false }
  }
  ipcMain.handle(MEASUREMENT_UNIT_CHANNELS.get, (): MeasurementUnitState => measurementUnitState())
  guardedIpc.handle(
    MEASUREMENT_UNIT_CHANNELS.set,
    (_event, unit: unknown, onlyIfUnset?: unknown): MeasurementUnitState => {
      if (
        onlyIfUnset === true &&
        Object.hasOwn(readAppSettings(APP_SETTINGS_PATH()), 'measurementUnit')
      )
        return measurementUnitState()
      if (unit !== null && !isMeasurementUnit(unit)) return measurementUnitState()
      writeAppSetting(APP_SETTINGS_PATH(), 'measurementUnit', unit)
      const state = measurementUnitState()
      for (const wc of webContents.getAllWebContents()) {
        if (!wc.isDestroyed()) wc.send(MEASUREMENT_UNIT_CHANNELS.changed, state)
      }
      return state
    },
  )

  guardedIpc.handle(HOME_CHANNELS.setDocumentTheme, (_event, theme: unknown) => {
    if (theme !== 'light' && theme !== 'dark' && theme !== 'follow') return
    if (theme === currentDocTheme()) return
    cachedDocTheme = theme
    writeAppSetting(APP_SETTINGS_PATH(), 'documentTheme', theme)
    // the native theme is untouched — only the editors' canvas/paper follows this
    for (const wc of webContents.getAllWebContents()) wc.send('app:document-theme-changed', theme)
  })

  guardedIpc.handle(HOME_CHANNELS.getTabSleepEnabled, tabSleepEnabled)
  guardedIpc.handle(HOME_CHANNELS.setTabSleepEnabled, (_event, on: unknown) => {
    if (typeof on !== 'boolean') return
    writeAppSettings(APP_SETTINGS_PATH(), { tabSleepEnabled: on })
    cachedTabSleep = on
  })
  guardedIpc.handle(HOME_CHANNELS.getStayOnHome, stayOnHomeEnabled)
  guardedIpc.handle(HOME_CHANNELS.setStayOnHome, (_event, on: unknown) => {
    if (typeof on !== 'boolean') return
    writeAppSettings(APP_SETTINGS_PATH(), { stayOnHomeWhenOpening: on })
    cachedStayOnHome = on
  })

  guardedIpc.handle(HOME_CHANNELS.getAutoSaveDefault, (): AutoSaveDefault =>
    currentAutoSaveDefault(),
  )
  ipcMain.handle('app:get-auto-save-default', (): AutoSaveDefault => currentAutoSaveDefault())

  guardedIpc.handle(HOME_CHANNELS.setAutoSaveDefault, (_event, on: unknown) => {
    if (typeof on !== 'boolean') return
    if (on === currentAutoSaveDefault().on) return
    const next: AutoSaveDefault = { on, updatedAt: Date.now() }
    cachedAutoSaveDefault = next
    writeAppSettings(APP_SETTINGS_PATH(), {
      autoSaveDefault: next.on,
      autoSaveDefaultUpdatedAt: next.updatedAt,
    })
    for (const wc of webContents.getAllWebContents()) wc.send('app:auto-save-default-changed', next)
  })

  guardedIpc.handle(HOME_CHANNELS.getCsvImportLimit, (): number => currentCsvImportLimitMb())
  ipcMain.handle('app:get-csv-import-limit', (): number => currentCsvImportLimitMb())
  guardedIpc.handle(HOME_CHANNELS.setCsvImportLimit, (_event, mb: unknown) => {
    if (typeof mb !== 'number' || !Number.isInteger(mb)) return
    if (!CSV_IMPORT_LIMIT_CHOICES_MB.includes(mb as (typeof CSV_IMPORT_LIMIT_CHOICES_MB)[number])) {
      return
    }
    if (mb === currentCsvImportLimitMb()) return
    writeAppSettings(APP_SETTINGS_PATH(), { csvImportLimitMb: mb })
    setDelimitedImportLimit(mb * 1024 * 1024)
  })

  guardedIpc.handle(HOME_CHANNELS.getRestoreLastSession, () =>
    restoreLastSessionEnabled(readAppSettings(APP_SETTINGS_PATH())),
  )
  registerLegacyImportSettings(guardedIpc, legacyImportPrefs)
  guardedIpc.handle(HOME_CHANNELS.setRestoreLastSession, (_event, on: unknown) => {
    if (typeof on !== 'boolean') return
    if (!on) finishRestore?.()
    // turning it off forgets the stored paths instead of keeping them around
    writeAppSettings(APP_SETTINGS_PATH(), {
      [RESTORE_LAST_SESSION_KEY]: on,
      ...(on
        ? {}
        : { [LAST_SESSION_DOCUMENTS_KEY]: undefined, [LAST_SESSION_ATTEMPTS_KEY]: undefined }),
    })
  })

  guardedIpc.handle(HOME_CHANNELS.getExcludedFolders, () => excludedFolderPaths())
  guardedIpc.handle(HOME_CHANNELS.setExcludedFolders, (_event, paths: unknown) => {
    const next = normalizeExcludedFolders(Array.isArray(paths) ? paths : [])
    // the key carries the list; an empty exclusion clears it entirely
    writeAppSettings(APP_SETTINGS_PATH(), {
      ...(next.length > 0
        ? { [EXCLUDED_FOLDERS_KEY]: next }
        : { [EXCLUDED_FOLDERS_KEY]: undefined }),
    })
    // the surfaces re-read the list on their next pass; the watchers and the
    // search index re-decide now
    ensureFolderWatchers()
    fileIndexer?.setExcludedFolders(next)
    return next
  })
  guardedIpc.handle(HOME_CHANNELS.pickExcludedFolder, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? shellWindow
    if (!win) return null
    // no custom title: the OS's own localized "Select Folder" wording
    const result = await showOpenDialogWithMemory(dialog, win, {
      properties: ['openDirectory'],
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]!
  })

  guardedIpc.handle(HOME_CHANNELS.getMcpStatus, () => mcpStatus())

  guardedIpc.handle(HOME_CHANNELS.setMcpSettings, async (_event, patch: unknown) => {
    if (!patch || typeof patch !== 'object') return mcpStatus()
    const request = patch as {
      enabled?: unknown
      port?: unknown
      background?: unknown
      logging?: unknown
    }
    const current = currentMcpSettings()
    const enabled = typeof request.enabled === 'boolean' ? request.enabled : current.enabled
    const port =
      typeof request.port === 'number' &&
      Number.isInteger(request.port) &&
      request.port > 0 &&
      request.port < 65536
        ? request.port
        : current.port
    const background =
      typeof request.background === 'boolean' ? request.background : current.background
    const logging = typeof request.logging === 'boolean' ? request.logging : current.logging
    writeAppSettings(APP_SETTINGS_PATH(), {
      mcpEnabled: enabled,
      mcpPort: port,
      mcpBackground: background,
      mcpLogging: logging,
    })
    try {
      return await applyMcpSettings({ enabled, port, background, logging })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ...mcpStatus(), error: message }
    }
  })

  guardedIpc.handle(HOME_CHANNELS.getMcpLogs, () => getMcpRecentLogs())

  guardedIpc.handle(HOME_CHANNELS.clearMcpLogs, () => {
    clearMcpLogs()
  })

  guardedIpc.handle(HOME_CHANNELS.openMcpLogFile, () => {
    revealMcpLogFile()
    const logPath = mcpLogFilePath()
    if (logPath) shell.showItemInFolder(logPath)
  })

  guardedIpc.handle(HOME_CHANNELS.getAiPanelPrefs, (): AiPanelPrefs => currentAiPanelPrefs())
  ipcMain.handle('app:get-ai-panel-prefs', (): AiPanelPrefs => currentAiPanelPrefs())

  const setAiPanelPrefs = (patch: unknown): AiPanelPrefs => {
    const prev = currentAiPanelPrefs()
    const raw =
      patch !== null && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
    // unknown/malformed fields fall back to the previous value, not the default
    const next = normalizeAiPanelPrefs({
      side: raw.side === 'left' || raw.side === 'right' ? raw.side : prev.side,
      fontSize: 'fontSize' in raw ? raw.fontSize : prev.fontSize,
      customFontSize: 'customFontSize' in raw ? raw.customFontSize : prev.customFontSize,
      spellcheck: 'spellcheck' in raw ? raw.spellcheck : prev.spellcheck,
      openInNewDocs: 'openInNewDocs' in raw ? raw.openInNewDocs : prev.openInNewDocs,
      showAiSidebar: 'showAiSidebar' in raw ? raw.showAiSidebar : prev.showAiSidebar,
      showAiAskTrigger: 'showAiAskTrigger' in raw ? raw.showAiAskTrigger : prev.showAiAskTrigger,
    })
    if (sameAiPanelPrefs(next, prev)) return prev
    cachedAiPanelPrefs = next
    writeAppSettings(APP_SETTINGS_PATH(), aiPanelPrefsToSettings(next))
    for (const wc of webContents.getAllWebContents()) wc.send('app:ai-panel-prefs-changed', next)
    return next
  }
  guardedIpc.handle(HOME_CHANNELS.setAiPanelPrefs, (_event, patch) => setAiPanelPrefs(patch))
  // the app:get-* getters above stay on the raw ipcMain: read-only, and headless export windows outside the editor registry may read them
  guardedIpc.handle('app:set-ai-panel-prefs', (_event, patch) => setAiPanelPrefs(patch))

  // effective folder where new/untitled files land; the editor mains resolve
  // the same setting themselves (configuredDefaultSaveDir via docs' defaultSaveDir)
  // ── folder tree over the default save folder ──
  const folderErrors = (): FolderErrors => ({
    badArgs: tm('errBadArgs'),
    badName: tm('errBadName'),
    missing: tm('errMissing'),
    exists: tm('errExists'),
    failed: tm('errRenameFailed'),
  })
  const insideRoot = (path: unknown): path is string =>
    typeof path === 'string' && insideAnyRoot(path)
  const isRoot = (path: string) => isAnyRoot(path)

  guardedIpc.handle(HOME_CHANNELS.folderRoots, (): FolderRoot[] => {
    // a missing default folder stays missing until the first save; the tree lists it as empty
    const roots = [
      describeRoot(viewSaveDir(), { create: false }),
      ...extraFolderRoots().map(describeExtraRoot),
    ]
    ensureFolderWatchers()
    return roots
  })

  // an added folder joins the tree where it is: nothing on disk is created, copied or moved
  const addFolderRoot = (path: string): FolderRoot | null => {
    const extras = withExtraRoot(extraFolderRoots(), viewSaveDir(), path)
    if (!extras) return null
    writeAppSetting(APP_SETTINGS_PATH(), FOLDER_ROOTS_KEY, extras)
    ensureFolderWatchers()
    fileIndexer?.refresh()
    return describeExtraRoot(path)
  }

  guardedIpc.handle(HOME_CHANNELS.addFolderRoot, async (): Promise<FolderRoot | null> => {
    const result = await showOpenDialogWithMemory(dialog, shellWindow, {
      title: tm('dlgAddFolderRoot'),
      properties: ['openDirectory'],
    })
    const picked = result.filePaths[0]
    if (result.canceled || !picked) return null
    if (!describeExtraRoot(picked).readable) {
      showErrorDialog(shellWindow, tm('errFolderRootUnusable'), picked)
      return null
    }
    return addFolderRoot(picked)
  })

  guardedIpc.handle(HOME_CHANNELS.dropFolderRoots, (_event, paths: unknown): FolderRoot[] => {
    const added: FolderRoot[] = []
    const files: string[] = []
    for (const path of stringPaths(paths)) {
      if (!describeExtraRoot(path).readable) {
        files.push(path)
        continue
      }
      const root = addFolderRoot(path)
      if (root) added.push(root)
    }
    if (files.length > 0) handleDroppedFiles(files, droppedFilesDeps())
    return added
  })

  guardedIpc.handle(HOME_CHANNELS.removeFolderRoot, (_event, path: unknown) => {
    if (typeof path !== 'string') return
    const extras = withoutExtraRoot(extraFolderRoots(), path)
    writeAppSetting(APP_SETTINGS_PATH(), FOLDER_ROOTS_KEY, extras)
    ensureFolderWatchers()
    fileIndexer?.refresh()
  })

  guardedIpc.handle(HOME_CHANNELS.listFolder, (_event, dir: unknown): FolderListing => {
    if (!insideRoot(dir)) return { dir: String(dir), folders: [], files: [] }
    return listFolder(dir, new Set(readStarredFiles()))
  })

  guardedIpc.handle(
    HOME_CHANNELS.createFolder,
    (_event, parent: unknown, name: unknown): RenameResult => {
      if (!insideRoot(parent) || typeof name !== 'string')
        return { ok: false, error: tm('errBadArgs') }
      return createFolder(parent, name, folderErrors())
    },
  )

  guardedIpc.handle(
    HOME_CHANNELS.renameFolder,
    (_event, dir: unknown, newName: unknown): RenameResult => {
      if (!insideRoot(dir) || isRoot(dir) || typeof newName !== 'string')
        return { ok: false, error: tm('errBadArgs') }
      const filesBefore = trackedFilesUnder(dir)
      const result = renameFolder(dir, newName, folderErrors())
      if (result.ok && result.path && result.path !== dir) {
        afterFolderMoved(dir, result.path, filesBefore)
      }
      return result
    },
  )

  guardedIpc.handle(
    HOME_CHANNELS.movePaths,
    async (_event, paths: unknown, targetDir: unknown, policy: unknown): Promise<MoveResult> => {
      const list = stringPaths(paths)
      if (!insideRoot(targetDir)) {
        const error = tm('errBadArgs')
        return { moved: [], conflicts: [], failed: list.map((path) => ({ path, error })) }
      }
      const conflictPolicy: MoveConflictPolicy =
        policy === 'replace' || policy === 'keepBoth' || policy === 'skip' ? policy : 'ask'
      const isDir = (p: string) => {
        try {
          return statSync(p).isDirectory()
        } catch {
          return false
        }
      }
      // files may come from anywhere the UI can show (the Recent list); folders only from inside the tree, never a root itself
      const moveSources = { ...fileTargetSources(), isDirectory: isDir, isAnyRoot }
      const sources = list.filter((p) => isMoveSource(p, moveSources))
      const dirFiles = new Map(sources.filter(isDir).map((p) => [p, trackedFilesUnder(p)]))
      // 'replace' must not destroy data: the displaced target goes to the trash,
      // and everything keyed on its path (recents, stars, chat history) leaves
      // with it so the incoming file does not inherit another document's record
      const displaced: string[] = []
      const result = movePathsInto(sources, targetDir, conflictPolicy, folderErrors(), {
        replaceExisting: (path) => {
          const parked = join(dirname(path), `.genoffice-replaced-${Date.now()}-${basename(path)}`)
          const files = isDir(path) ? trackedFilesUnder(path) : [path]
          renameSync(path, parked)
          return {
            commit: () => {
              displaced.push(parked)
              removeRecentFiles(files)
              removeStarredFiles(files)
              for (const file of files) projectFileRenamed(file, rebasePath(file, path, parked))
              // what stood here is replaced: its Mind chat does not pass to the incoming file
              uniworkDocs?.mindFileMoved(path, parked)
            },
            rollback: () => renameSync(parked, path),
          }
        },
      })
      for (const parked of displaced) {
        try {
          await shell.trashItem(parked)
        } catch {
          rmSync(parked, { recursive: true, force: true })
        }
      }
      for (const { from, to } of result.moved) {
        const files = dirFiles.get(from)
        if (files) afterFolderMoved(from, to, files)
        else afterFileMoved(from, to)
      }
      return result
    },
  )

  guardedIpc.handle(HOME_CHANNELS.deleteFolder, async (_event, dir: unknown) => {
    if (!insideRoot(dir) || isRoot(dir)) return
    const files = trackedFilesUnder(dir)
    try {
      await shell.trashItem(dir)
    } catch {
      return
    }
    removeRecentFiles(files)
    removeStarredFiles(files)
  })

  guardedIpc.handle(HOME_CHANNELS.getDefaultSaveDir, (): string => viewSaveDir())

  const defaultApp = createDefaultAppService({
    platform: process.platform,
    packaged: app.isPackaged,
    exePath: app.getPath('exe'),
    run: execFileRunner,
    openExternal: (url) => shell.openExternal(url),
  })
  guardedIpc.handle(HOME_CHANNELS.getDefaultAppStatus, () => defaultApp.status())
  guardedIpc.handle(HOME_CHANNELS.setDefaultApp, () => defaultApp.set())
  guardedIpc.handle(HOME_CHANNELS.getCliLinkStatus, () => cliLinkStatus())
  guardedIpc.handle(HOME_CHANNELS.installCliLink, () =>
    installCliLinkOnRequest(APP_SETTINGS_PATH()),
  )

  guardedIpc.handle(HOME_CHANNELS.pickDefaultSaveDir, async (): Promise<string | null> => {
    const result = await showOpenDialogWithMemory(dialog, shellWindow, {
      title: tm('dlgPickSaveDir'),
      defaultPath: viewSaveDir(),
      properties: ['openDirectory', 'createDirectory'],
    })
    const picked = result.filePaths[0]
    if (result.canceled || !picked) return null
    if (!isUsableSaveDir(picked)) {
      showErrorDialog(shellWindow, tm('errSaveDirUnusable'), picked)
      return null
    }
    writeAppSetting(APP_SETTINGS_PATH(), DEFAULT_SAVE_DIR_KEY, picked)
    ensureFolderWatchers()
    return picked
  })
}

function stringPaths(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((p): p is string => typeof p === 'string') : []
}

// electron-vite emits ?asset files under hashed names, which breaks nativeImage's
// automatic `@2x` sibling lookup — attach the retina representation by hand
function loadMenuIcon(path1x: string, path2x: string): NativeImage {
  const icon = nativeImage.createFromPath(path1x)
  icon.addRepresentation({ scaleFactor: 2, buffer: readFileSync(path2x) })
  return icon
}

// loaded once, not on every menu open
interface MenuIconSet {
  docx: NativeImage
  xlsx: NativeImage
  pptx: NativeImage
  pdf: NativeImage
  md: NativeImage
  html: NativeImage
  home: NativeImage
}
let menuIconCache: MenuIconSet | null = null
function menuIcons(): MenuIconSet {
  menuIconCache ??= {
    docx: loadMenuIcon(menuDocxIcon1x, menuDocxIcon2x),
    xlsx: loadMenuIcon(menuXlsxIcon1x, menuXlsxIcon2x),
    pptx: loadMenuIcon(menuPptxIcon1x, menuPptxIcon2x),
    pdf: loadMenuIcon(menuPdfIcon1x, menuPdfIcon2x),
    md: loadMenuIcon(menuMdIcon1x, menuMdIcon2x),
    html: loadMenuIcon(menuHtmlIcon1x, menuHtmlIcon2x),
    home: loadMenuIcon(menuHomeIcon1x, menuHomeIcon2x),
  }
  return menuIconCache
}

const TAB_MENU_ICON: Record<TabKind, keyof MenuIconSet> = {
  home: 'home',
  docs: 'docx',
  sheets: 'xlsx',
  slides: 'pptx',
  pdf: 'pdf',
  markdown: 'md',
  html: 'html',
  // a page has no file type of its own; this is its export format
  note: 'md',
}

// tab views see neither DOM events nor a focus change when the user clicks the
// shell chrome — relay the press so open popovers in documents can dismiss.
// The pressed document must be excluded: it already dismissed (or is opening)
// its own popovers via its local pointerdown listeners, and the async IPC
// round-trip would otherwise close a popover that very press just opened
// (home row menus died this way: pointerdown → broadcast → menu unmounts
// before the click event ever reached the menu item).
function broadcastChromePressed(exclude?: WebContents): void {
  for (const wc of webContents.getAllWebContents()) {
    if (wc !== exclude) wc.send('app:chrome-pressed')
  }
}

/** the shell's tab manager, recreating the shell window when a detached editor outlived it */
function ensureTabManager(): TabManager {
  if (!tabManager) createShellWindow()
  if (!tabManager) throw new Error('the shell window could not be created')
  return tabManager
}

const homeRequests = createHomeRequests(() => JSON.stringify(uniworkSessionIdentity()))

/** where a UniWork page lives: the tab strip, or a window of its own once moved out */
function noteHost(): NoteHost {
  return {
    show: (docKey) => {
      if (focusDetachedByDocKey(docKey)) return true
      if (!tabManager?.activateByDocKey(docKey)) return false
      revealShellWindow()
      return true
    },
    open: (view, page) => {
      ensureTabManager().openNoteTab(view, page)
      revealShellWindow()
    },
    drop: (wcId) => {
      // a window of its own may be the only one: the app stays open, so that the page's unsaved
      // words, kept in memory, wait for their owner instead of going with a quit
      const stayOpen = () => {
        if (!shellWindow) createShellWindow()
      }
      if (!closeDetachedWithoutPrompt(`detached:${wcId}`, stayOpen)) tabManager?.closeNoteView(wcId)
    },
    retitle: (wcId, title) => {
      tabManager?.setTabTitleFor(wcId, title)
      detachedSetTitleFor(wcId, title)
    },
    goToDocuments: (workspaceId, folderId) => {
      revealShellWindow()
      tabManager?.openHomeTab()
      homeRequests.send(shellWindow?.webContents, UNIWORK_DOC_CHANNELS.showDocuments, {
        workspaceId,
        folderId,
      })
    },
    canAskMind: (workspaceId) => uniworkDocs?.mindAvailable(workspaceId) ?? Promise.resolve(false),
    askMind: (about) => {
      revealShellWindow()
      tabManager?.openHomeTab()
      homeRequests.send(shellWindow?.webContents, UNIWORK_DOC_CHANNELS.showMind, about)
    },
    starred: async (documentId) => {
      const stars = await uniworkDocs?.service.listStars()
      return stars?.ok ? stars.value.some((star) => star.documentId === documentId) : null
    },
    setStar: async (documentId, on) => {
      const service = uniworkDocs?.service
      if (!service) return false
      const result = await (on
        ? service.favoriteDocument(documentId)
        : service.unfavoriteDocument(documentId))
      return result.ok
    },
    holdLock: (key, lock, owner) =>
      uniworkDocs?.service.holdEditLock(key, lock, owner) ??
      (() => void lock.release().finally(() => lock.dispose())),
  }
}

/** "Open in New Window": reparent the tab's live view into a detached editor
 *  window — the document moves as-is, unsaved edits included. */
function detachTabToWindow(id: string): void {
  if (!tabManager) return
  const record = tabManager.detachTab(id)
  if (!record) return
  const win = createDetachedEditorWindow({ ...record, applyMenuFor })
  win.focus()
}

/** Docs' Arrange All: the shell window is a tile only while its active tab is a Docs document */
function arrangeDocsWindows(from: WebContents): void {
  const fromWindow = detachedWindowForWebContents(from.id) ?? shellWindow
  if (!fromWindow || fromWindow.isDestroyed()) return
  let shellShowsDocs = false
  if (tabManager && shellWindow && !shellWindow.isDestroyed()) {
    for (const tab of tabManager.list()) {
      if (tab.kind !== 'docs') continue
      if (tab.active) {
        shellShowsDocs = true
        continue
      }
      const record = tabManager.detachTab(tab.id)
      if (record) createDetachedEditorWindow({ ...record, applyMenuFor })
    }
  }
  const windows = [
    ...(shellShowsDocs && shellWindow ? [shellWindow] : []),
    ...detachedWindowsOf('docs'),
  ]
  if (windows.length < 2 || !windows.includes(fromWindow)) return
  const ordered = [fromWindow, ...windows.filter((win) => win !== fromWindow)]
  if (shellShowsDocs && shellWindow && !shellBeforeArrange) {
    const win = shellWindow
    const bounds = win.getNormalBounds()
    const [width = 0, height = 0] = win.getMinimumSize()
    const maximized = win.isMaximized()
    shellBeforeArrange = () => {
      if (win.isDestroyed()) return
      win.setMinimumSize(width, height)
      win.setBounds(bounds)
      if (maximized) win.maximize()
    }
  }
  tileWindows(ordered, screen.getDisplayMatching(fromWindow.getBounds()).workArea, holdDocking)
  fromWindow.focus()
  if (!from.isDestroyed()) from.focus()
}

/** the shell window's place before Arrange All made a tile of it */
let shellBeforeArrange: (() => void) | null = null

/** the inverse of Arrange All: every detached Docs window becomes a tab of the shell window again */
function gatherDocsWindows(from: WebContents): void {
  const manager = ensureTabManager()
  const tabs = releaseDetachedOf('docs')
  for (const tab of tabs) manager.attachTab(tab)
  const win = shellWindow
  if (!win || win.isDestroyed()) return
  if (tabs.length > 0) {
    shellBeforeArrange?.()
    shellBeforeArrange = null
  }
  const fromTab = from.isDestroyed() ? undefined : manager.tabIdForWebContents(from.id)
  if (fromTab) manager.activateTab(fromTab)
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  if (!from.isDestroyed()) from.focus()
}

/** Tear-off: the tab leaves the strip for a window created under the held
 *  pointer at (x, y); the strip keeps steering it until release. */
function tearOffTabToWindow(id: string, x: number, y: number): boolean {
  if (!tabManager || isTearingOff() || !tabManager.canDetachTab(id)) return false
  const record = tabManager.detachTab(id)
  if (!record) return false
  createDetachedEditorWindow({ ...record, applyMenuFor, tearOffAt: { x, y } })
  return true
}

/** insertion slot the shell strip reported for the current dock preview */
let lastDockIndex: number | undefined

/** Menu-command target for the editors whose menus resolve through the shell
 *  (pdf / markdown / html): the focused detached window of that kind first,
 *  else the shell's active tab of that kind. */
function activeEditorTarget(
  kind: TabKind,
  fromTabs: () => { id: string; webContents: WebContents; filePath?: string } | undefined,
): { id: string; webContents: WebContents; filePath?: string } | undefined {
  const detachedTab = focusedDetachedTab()
  if (detachedTab?.kind === kind) return detachedTab
  return fromTabs()
}
function activePdfTarget() {
  return activeEditorTarget('pdf', () => tabManager?.activePdfTab())
}
function saveActivePdf(): void {
  const tab = activePdfTarget()
  if (tab) void flushPdfSave(tab.webContents)
}

/** ⌘W / File > Close targets the focused window: a detached editor closes
 *  itself (its own unsaved-changes guard runs), otherwise the shell's active tab
 *  — the same rule the docs / sheets / slides close hooks follow */
function closeFocusedEditor(): void {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused && focused !== shellWindow && isDetachedEditorWindow(focused)) focused.close()
  else tabManager?.closeActiveTab()
}

/** the window a pdf command's dialogs and progress belong to: the detached
 *  editor hosting the tab when there is one, else the shell */
function pdfHostWindow(tab: { webContents: WebContents } | undefined): BrowserWindow | null {
  if (!tab) return null
  return detachedWindowForWebContents(tab.webContents.id) ?? shellWindow
}
function activeMarkdownTarget() {
  return activeEditorTarget('markdown', () => tabManager?.activeMarkdownTab())
}
function activeHtmlTarget() {
  return activeEditorTarget('html', () => tabManager?.activeHtmlTab())
}

/** files of tabs that were closed, newest last, so "Reopen closed tab" can bring them back */
const recentlyClosed = createRecentlyClosedTracker()

/**
 * G5-05u (B8): the UniWork binding of a tab path - the document, its
 * workspace and its org - or null for a plain local file (nothing to pin).
 */
function offlineBindingOf(
  path: string | undefined,
): { documentId: string; workspaceId: string; orgId: string } | null {
  if (!path) return null
  const bound = uniworkDocs?.aiBinding(path)
  if (!bound || bound === 'hidden') return null
  const doc = uniworkDocs?.service.store.lookup(path)
  if (!doc) return null
  return {
    documentId: bound.documentId,
    workspaceId: doc.binding.workspaceId,
    orgId: bound.orgId,
  }
}

function isUniworkBoundPath(path: string | undefined): boolean {
  if (!path) return false
  return (
    offlineBindingOf(path) !== null ||
    uniworkDocs?.service.store.isInside(path) === true ||
    uniworkDocs?.service.sourceViews.has(path) === true
  )
}
function duplicateFile(path: string): Promise<string | undefined> {
  return duplicateDocumentFile(path, {
    copySuffix: tm('copySuffix'),
    recordRecentFile,
    onError: (error) => showErrorDialog(shellWindow, tm('errDuplicateFailed'), error),
  })
}

/** The shell's side of every entry of the tab menu (see tab-menu.ts for what is offered). */
function tabMenuActions(): TabMenuActions {
  const documentAction = (id: string, action: TabDocumentAction) => {
    if (!tabManager) return
    runTabDocumentAction(
      {
        tabs: tabManager,
        savePdf: () => saveActivePdf(),
        savePdfAs: (target) => {
          void savePdfAs(target)
        },
        printPdf: sendPdfPrintRequest,
        saveMarkdown: (contents, mode) => {
          void requestMarkdownSave(contents, mode)
        },
        printMarkdown: sendMarkdownPrintRequest,
        saveHtml: (contents, mode) => {
          void requestHtmlSave(contents, mode)
        },
        printHtml: sendHtmlPrintRequest,
      },
      id,
      action,
    )
  }
  return {
    save: (id) => documentAction(id, 'save'),
    saveAs: (id) => documentAction(id, 'saveAs'),
    print: (id) => documentAction(id, 'print'),
    openInNewWindow: (id) => detachTabToWindow(id),
    // two windows side by side, each on its own half of the screen the tab is on
    splitBeside: (id) => {
      if (!tabManager || !shellWindow) return
      const record = tabManager.detachTab(id)
      if (!record) return
      const win = createDetachedEditorWindow({ ...record, applyMenuFor })
      const area = screen.getDisplayMatching(shellWindow.getBounds()).workArea
      const half = Math.floor(area.width / 2)
      if (shellWindow.isMaximized()) shellWindow.unmaximize()
      if (shellWindow.isFullScreen()) shellWindow.setFullScreen(false)
      shellWindow.setBounds({ x: area.x, y: area.y, width: half, height: area.height })
      win.setBounds({ x: area.x + half, y: area.y, width: area.width - half, height: area.height })
      win.focus()
    },
    rename: (id) => {
      if (shellWindow && !shellWindow.isDestroyed())
        shellWindow.webContents.send(TABS_CHANNELS.startRename, id)
    },
    duplicate: (path) => {
      void duplicateFile(path).then((target) => {
        if (target) openDocumentPath(target)
      })
    },
    copyText: (text) => clipboard.writeText(text),
    reveal: (path) => shell.showItemInFolder(path),
    openDefault: (path) => {
      // a document tab is a document, never a program; keep it that way for a renamed one
      if (!isProgramFile(path)) void shell.openPath(path)
    },
    move: (id, toIndex) => tabManager?.reorderTab(id, toIndex),
    closeTabs: (ids) => void (tabManager && closeTabsInOrder(tabManager, ids)),
    pin: (id, pinned) => tabManager?.setPinned(id, pinned),
    reopenClosed: () => recentlyClosed.reopenNext(openDocumentPath, existsSync),
  }
}

function registerTabsIpc(): void {
  guardedIpc.on(TABS_CHANNELS.chromePressed, (event) => broadcastChromePressed(event.sender))
  // G5-06u: a shell popover opened for the editor gives focus back to it; only
  // the shell page of the tabbed window may ask
  guardedIpc.on(TABS_CHANNELS.focusActive, (event) => {
    if (shellWindow && !shellWindow.isDestroyed() && event.sender === shellWindow.webContents) {
      tabManager?.focusActiveView()
    }
  })
  guardedIpc.handle(TABS_CHANNELS.list, () => tabManager?.list() ?? [])
  guardedIpc.handle(TABS_CHANNELS.activate, (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) return
    const before = tabManager?.activeFilePath()
    if (!activateDetached(id)) tabManager?.activateTab(id)
    // a click on the tab that is already active is no tab switch: re-read it here
    if (tabManager?.activeFilePath() === before) activeDocRefresh.gainedFocus(before)
  })
  guardedIpc.handle(TABS_CHANNELS.close, (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) return
    return tabManager?.closeTab(id)
  })
  guardedIpc.handle(TABS_CHANNELS.reorder, (_event, id: string, toIndex: number) => {
    if (typeof id === 'string' && Number.isInteger(toIndex)) tabManager?.reorderTab(id, toIndex)
  })
  // "all tabs" overflow menu — native popup because the editors' WebContentsView
  // would cover any DOM dropdown the shell renderer draws below the tab strip
  guardedIpc.handle(TABS_CHANNELS.showAppMenu, (_event, x: unknown, y: unknown) => {
    if (!shellWindow) return
    Menu.getApplicationMenu()?.popup({
      window: shellWindow,
      ...(typeof x === 'number' && typeof y === 'number'
        ? { x: Math.round(x), y: Math.round(y) }
        : {}),
    })
  })
  guardedIpc.handle(TABS_CHANNELS.showMenu, (_event, x: unknown, y: unknown, ids: unknown) => {
    if (!tabManager || !shellWindow) return
    // the tabs the strip has collapsed come first, then the ones still on it
    const groups = tabListGroups(tabManager.list(), parseCollapsedIds(ids))
    const item = (entry: TabListEntry): MenuItemConstructorOptions => ({
      label: entry.label,
      type: 'checkbox',
      checked: entry.checked,
      icon: menuIcons()[TAB_MENU_ICON[entry.kind]],
      click: () => tabManager?.activateTab(entry.id),
    })
    const menu = Menu.buildFromTemplate([
      // a heading says what the first group is; enabled:false so pre-Sonoma
      // macOS / Windows (no 'header' support) degrade to an inert label
      ...(groups.collapsed.length > 0
        ? [{ label: tm('menuTabsNotShown'), type: 'header' as const, enabled: false }]
        : []),
      ...groups.collapsed.map(item),
      ...(groups.collapsed.length > 0 ? [{ type: 'separator' as const }] : []),
      ...groups.shown.map(item),
    ])
    menu.popup({
      window: shellWindow,
      ...(typeof x === 'number' && typeof y === 'number'
        ? { x: Math.round(x), y: Math.round(y) }
        : {}),
    })
  })
  // a tab's hover card; null (or anything that is not a request) takes it down
  guardedIpc.on(TABS_CHANNELS.hoverCard, (event, payload: unknown) => {
    if (!shellWindow || shellWindow.isDestroyed() || event.sender !== shellWindow.webContents)
      return
    const request = parseHoverCardRequest(payload)
    const tab = request && tabManager?.list().find((entry) => entry.id === request.id)
    if (!request || !tab) {
      tabHoverCard?.hide()
      return
    }
    tabHoverCard?.show(
      {
        title: tab.title,
        // only where another open tab has the same name
        folder: tabFolderLabels(tabManager?.list() ?? []).get(tab.id),
        lang: htmlLang(currentLang()),
      },
      request,
    )
  })
  guardedIpc.handle(TABS_CHANNELS.detach, (_event, id: unknown) => {
    if (typeof id !== 'string' || !tabManager?.canDetachTab(id)) return
    detachTabToWindow(id)
  })
  // drag-to-tear-off: the strip drives the window until the pointer lifts
  guardedIpc.handle(TABS_CHANNELS.tearOff, (_event, id: unknown, x: unknown, y: unknown) => {
    if (typeof id !== 'string' || typeof x !== 'number' || typeof y !== 'number') return false
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false
    return tearOffTabToWindow(id, x, y)
  })
  guardedIpc.on(TABS_CHANNELS.dragTornWindow, (_event, x: unknown, y: unknown) => {
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y))
      dragTornWindow(x, y)
  })
  guardedIpc.handle(TABS_CHANNELS.dockTornWindow, (_event, index: unknown) => {
    const tab = takeTornTab()
    if (!tab) return
    ensureTabManager().attachTab(tab, typeof index === 'number' ? index : undefined)
  })
  guardedIpc.handle(TABS_CHANNELS.endTornDrag, () => endTornDrag())
  guardedIpc.on(TABS_CHANNELS.dockIndex, (_event, index: unknown) => {
    lastDockIndex = typeof index === 'number' && Number.isInteger(index) ? index : undefined
  })
  /**
   * G5-05u (B8, BE-R1-3): the tab menu's unpin confirms natively. A native menu
   * cannot host the renderer's confirm popover, so the message box is the tab
   * window's own; the item never unpins without it.
   */
  const unpinFromTabMenu = async (
    offline: OfflineLibraryApi,
    documentId: string,
  ): Promise<void> => {
    await unpinTabDocument({
      unpin: (id, options) => offline.unpin(id, options),
      documentId,
      account: () => uniworkSessionIdentity(),
      confirm: async () => {
        const options: Electron.MessageBoxOptions = {
          type: 'question',
          message: tm('uwOfflineUnpinConfirm'),
          buttons: [tm('uwOfflineUnpinShort'), tm('btnCancel')],
          defaultId: 1,
          cancelId: 1,
        }
        const answer =
          shellWindow && !shellWindow.isDestroyed()
            ? await dialog.showMessageBox(shellWindow, options)
            : await dialog.showMessageBox(options)
        return answer.response === 0
      },
    })
  }
  // per-tab context menu — native for the same reason as the tab list above
  guardedIpc.handle(
    TABS_CHANNELS.showTabMenu,
    async (_event, id: unknown, x: unknown, y: unknown) => {
      if (!tabManager || !shellWindow || typeof id !== 'string') return
      const tab = tabManager.list().find((t) => t.id === id)
      if (!tab || tab.kind === 'home') return
      // G5-05u (B8): a UniWork-bound tab can be pinned for offline use here; a
      // plain local file has no document to pin (and no item)
      const offlineBinding = offlineBindingOf(tab.filePath)
      const offline = uniworkDocs?.offline
      const extraItems: MenuItemConstructorOptions[] = []
      if (offlineBinding && offline) {
        const item = offlineTabMenuItem({
          bound: offlineBinding,
          state: await offline.state(offlineBinding.documentId),
          labels: { pin: tm('uwOfflinePin'), unpin: tm('uwOfflineUnpin') },
          pin: () => void offline.pin(offlineBinding),
          unpin: () => void unpinFromTabMenu(offline, offlineBinding.documentId),
        })
        if (item) extraItems.push(item)
      }
      const template = tabMenuTemplate({
        tab,
        tabs: tabManager.list(),
        canDetach: tabManager.canDetachTab(id),
        fileExists: !!tab.filePath && existsSync(tab.filePath),
        canReopen: recentlyClosed.getEntries().length > 0,
        uniworkBound: isUniworkBoundPath(tab.filePath),
        extraItems,
        tm: tmTab,
        actions: tabMenuActions(),
      })
      Menu.buildFromTemplate(template).popup({
        window: shellWindow,
        ...(typeof x === 'number' && typeof y === 'number'
          ? { x: Math.round(x), y: Math.round(y) }
          : {}),
      })
    },
  )
  // "+" new-file menu — native for the same reason as the tab list above
  guardedIpc.handle(TABS_CHANNELS.showNewMenu, (_event, x: unknown, y: unknown) => {
    if (!tabManager || !shellWindow) return
    const menu = Menu.buildFromTemplate([
      // enabled:false so pre-Sonoma macOS / Windows (no 'header' support) degrade
      // to an inert label instead of a clickable no-op item
      { label: tm('menuSectionNew'), type: 'header', enabled: false },
      {
        label: tm('menuNewDoc'),
        icon: menuIcons().docx,
        click: () => newDocTab(),
      },
      {
        label: tm('menuNewSheet'),
        icon: menuIcons().xlsx,
        click: () => void newSheetTab(),
      },
      {
        label: tm('menuNewSlide'),
        icon: menuIcons().pptx,
        click: () => newSlideTab(),
      },
      {
        label: tm('menuNewMarkdown'),
        icon: menuIcons().md,
        click: () => newMarkdownTab(),
      },
      {
        label: tm('menuNewTxt'),
        icon: menuIcons().md,
        click: () => newTxtTab(),
      },
      {
        label: tm('menuNewHtml'),
        icon: menuIcons().html,
        click: () => newHtmlTab(),
      },
      {
        label: tm('menuNewPdf'),
        icon: menuIcons().pdf,
        click: () => void newPdfTab(),
      },
      { type: 'separator' },
      { label: tm('menuOpen'), click: () => void openFileViaDialog() },
    ])
    menu.popup({
      window: shellWindow,
      ...(typeof x === 'number' && typeof y === 'number'
        ? { x: Math.round(x), y: Math.round(y) }
        : {}),
    })
  })
}

// ---- home menu ----

async function openFileViaDialog(): Promise<void> {
  const win = shellWindow ?? BrowserWindow.getFocusedWindow()
  if (!win) return
  const result = await showOpenDialogWithMemory(dialog, win, {
    filters: [{ name: tm('filterSupported'), extensions: [...OPEN_DIALOG_EXTENSIONS] }],
    properties: ['openFile', 'multiSelections'],
  })
  if (!result.canceled) for (const path of result.filePaths) openDocumentPath(path)
}

/** `page`: a UniWork page is in front, so File > Close closes it as it closes any document */
function buildHomeMenu({ page = false } = {}): void {
  const a = fileMenuAccelerators('home')
  const labels = appMenuLabels(currentLang())
  // macOS only: the application menu is spelled out so it can carry a
  // Settings entry of our own (role:'appMenu' is a fixed template)
  const appMenu = appMenuTemplate(process.platform, labels, {
    appLabel: app.name,
    extra: [settingsMenuItem(labels)],
  })
  const template: MenuItemConstructorOptions[] = [
    ...(appMenu ? [appMenu] : []),
    {
      label: tm('menuFile'),
      submenu: [
        { label: tm('menuSectionNew'), type: 'header', enabled: false },
        {
          label: tm('menuNewDoc'),
          ...acc(a.new),
          click: () => newDocTab(),
        },
        {
          label: tm('menuNewSheet'),
          click: () => void newSheetTab(),
        },
        { label: tm('menuNewSlide'), click: () => newSlideTab() },
        { label: tm('menuNewMarkdown'), click: () => newMarkdownTab() },
        { label: tm('menuNewTxt'), click: () => newTxtTab() },
        { label: tm('menuNewHtml'), click: () => newHtmlTab() },
        { label: tm('menuNewPdf'), click: () => void newPdfTab() },
        { type: 'separator' },
        {
          label: tm('menuOpen'),
          ...acc(a.open),
          click: () => void openFileViaDialog(),
        },
        { type: 'separator' },
        page
          ? { label: tm('menuClose'), ...acc(a.close), click: () => closeFocusedEditor() }
          : { role: 'close', label: tm('menuClose'), ...acc(a.close) },
        { type: 'separator' },
        settingsMenuItem(labels),
      ],
    },
    viewMenuTemplate(),
    editMenuTemplate(process.platform, appMenuLabels(currentLang()), editMenuAccelerators()),
    windowMenuTemplate(process.platform, appMenuLabels(currentLang())),
    {
      role: 'help',
      label: tm('menuHelp'),
      submenu: [
        { label: tm('thirdPartyNotices'), click: () => void openThirdPartyNotices() },
        { type: 'separator' },
        checkUpdatesMenuItem(appMenuLabels(currentLang())),
        aboutMenuItem(appMenuLabels(currentLang())),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---- pdf menu (pdf-main has no menu of its own; the shell owns pdf tabs, so it builds one) ----

function buildPdfMenu(): void {
  const a = fileMenuAccelerators('pdf')
  const labels = appMenuLabels(currentLang())
  // macOS only: the application menu is spelled out so it can carry a
  // Settings entry of our own (role:'appMenu' is a fixed template)
  const appMenu = appMenuTemplate(process.platform, labels, {
    appLabel: app.name,
    extra: [settingsMenuItem(labels)],
  })
  const template: MenuItemConstructorOptions[] = [
    ...(appMenu ? [appMenu] : []),
    {
      label: tm('menuFile'),
      submenu: [
        {
          label: tm('menuNewPdf'),
          ...acc(a.new),
          click: () => void newPdfTab(),
        },
        { type: 'separator' },
        {
          label: tm('menuOpen'),
          ...acc(a.open),
          click: () => void openFileViaDialog(),
        },
        { type: 'separator' },
        {
          label: tm('backToHome'),
          click: () => tabManager?.openHomeTab(),
        },
        { type: 'separator' },
        {
          label: tm('menuSave'),
          ...acc(a.save),
          click: () => saveActivePdf(),
        },
        {
          label: tm('menuSaveAs'),
          ...acc(a.saveAs),
          click: () => void savePdfAs(),
        },
        { type: 'separator' },
        // local pdf2docx (P4): in-process PDFium wasm, no cloud counterpart
        {
          label: tm('menuExportDocx'),
          click: () => void exportPdfAsDocxLocal(),
        },
        // local pdf2pptx (P25): one slide per page, no cloud counterpart
        {
          label: tm('menuExportPptx'),
          click: () => void exportPdfAsPptxLocal(),
        },
        // local pdf2xlsx (P26): one worksheet per page, no cloud counterpart
        {
          label: tm('menuExportXlsx'),
          click: () => void exportPdfAsXlsxLocal(),
        },
        {
          label: tPdfExport('convertToMarkdown'),
          click: () => void exportPdfAsDocxLocal('md'),
        },
        {
          label: tPdfExport('convertToHtml'),
          click: () => void exportPdfAsDocxLocal('html'),
        },
        { type: 'separator' },
        {
          label: tm('menuPrint'),
          ...acc(a.print),
          click: () => {
            const tab = activePdfTarget()
            if (tab) sendPdfPrintRequest(tab.webContents)
          },
        },
        { type: 'separator' },
        {
          label: tm('menuClose'),
          ...acc(a.close),
          click: () => closeFocusedEditor(),
        },
        { type: 'separator' },
        settingsMenuItem(labels),
      ],
    },
    moduleViewMenuTemplate(),
    editMenuTemplate(process.platform, appMenuLabels(currentLang()), editMenuAccelerators()),
    windowMenuTemplate(process.platform, appMenuLabels(currentLang())),
    {
      role: 'help',
      label: tm('menuHelp'),
      submenu: [
        { label: tm('thirdPartyNotices'), click: () => void openThirdPartyNotices() },
        { type: 'separator' },
        checkUpdatesMenuItem(appMenuLabels(currentLang())),
        aboutMenuItem(appMenuLabels(currentLang())),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---- markdown menu (markdown-main has no menu of its own; the shell owns markdown tabs) ----

function buildMarkdownMenu(): void {
  const a = fileMenuAccelerators('markdown')
  const labels = appMenuLabels(currentLang())
  // macOS only: the application menu is spelled out so it can carry a
  // Settings entry of our own (role:'appMenu' is a fixed template)
  const appMenu = appMenuTemplate(process.platform, labels, {
    appLabel: app.name,
    extra: [settingsMenuItem(labels)],
  })
  const template: MenuItemConstructorOptions[] = [
    ...(appMenu ? [appMenu] : []),
    {
      label: tm('menuFile'),
      submenu: [
        {
          label: tm('menuNewMarkdown'),
          ...acc(a.new),
          click: () => newMarkdownTab(),
        },
        { type: 'separator' },
        {
          label: tm('menuOpen'),
          ...acc(a.open),
          click: () => void openFileViaDialog(),
        },
        { type: 'separator' },
        {
          label: tm('backToHome'),
          click: () => tabManager?.openHomeTab(),
        },
        { type: 'separator' },
        {
          label: tm('menuSave'),
          ...acc(a.save),
          click: () => {
            const tab = activeMarkdownTarget()
            if (tab) void requestMarkdownSave(tab.webContents, 'save')
          },
        },
        {
          label: tm('menuSaveAs'),
          ...acc(a.saveAs),
          click: () => {
            const tab = activeMarkdownTarget()
            if (tab) void requestMarkdownSave(tab.webContents, 'saveAs')
          },
        },
        { type: 'separator' },
        {
          label: tm('menuExportDocx'),
          click: () => {
            const tab = activeMarkdownTarget()
            if (tab) sendMarkdownExportRequest(tab.webContents, 'docx')
          },
        },
        {
          label: tm('menuExportPdf'),
          click: () => {
            const tab = activeMarkdownTarget()
            if (tab) sendMarkdownExportRequest(tab.webContents, 'pdf')
          },
        },
        {
          label: tm('menuExportImages'),
          click: () => {
            const tab = activeMarkdownTarget()
            if (tab) sendMarkdownExportRequest(tab.webContents, 'png')
          },
        },
        {
          label: tm('menuOpenInDocs'),
          click: () => {
            const tab = activeMarkdownTarget()
            if (tab) sendMarkdownExportRequest(tab.webContents, 'docs')
          },
        },
        { type: 'separator' },
        {
          label: tm('menuPrint'),
          ...acc(a.print),
          click: () => {
            const tab = activeMarkdownTarget()
            if (tab) sendMarkdownPrintRequest(tab.webContents)
          },
        },
        { type: 'separator' },
        {
          label: tm('menuClose'),
          ...acc(a.close),
          click: () => closeFocusedEditor(),
        },
        { type: 'separator' },
        settingsMenuItem(labels),
      ],
    },
    moduleViewMenuTemplate(),
    editMenuTemplate(process.platform, appMenuLabels(currentLang()), editMenuAccelerators()),
    windowMenuTemplate(process.platform, appMenuLabels(currentLang())),
    {
      role: 'help',
      label: tm('menuHelp'),
      submenu: [
        { label: tm('thirdPartyNotices'), click: () => void openThirdPartyNotices() },
        { type: 'separator' },
        checkUpdatesMenuItem(appMenuLabels(currentLang())),
        aboutMenuItem(appMenuLabels(currentLang())),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---- html menu (html-main has no menu of its own; the shell owns html tabs) ----

function buildHtmlMenu(): void {
  const a = fileMenuAccelerators('html')
  const labels = appMenuLabels(currentLang())
  // macOS only: the application menu is spelled out so it can carry a
  // Settings entry of our own (role:'appMenu' is a fixed template)
  const appMenu = appMenuTemplate(process.platform, labels, {
    appLabel: app.name,
    extra: [settingsMenuItem(labels)],
  })
  const template: MenuItemConstructorOptions[] = [
    ...(appMenu ? [appMenu] : []),
    {
      label: tm('menuFile'),
      submenu: [
        {
          label: tm('menuNewHtml'),
          ...acc(a.new),
          click: () => newHtmlTab(),
        },
        { type: 'separator' },
        {
          label: tm('menuOpen'),
          ...acc(a.open),
          click: () => void openFileViaDialog(),
        },
        { type: 'separator' },
        {
          label: tm('backToHome'),
          click: () => tabManager?.openHomeTab(),
        },
        { type: 'separator' },
        {
          label: tm('menuSave'),
          ...acc(a.save),
          click: () => {
            const tab = activeHtmlTarget()
            if (tab) void requestHtmlSave(tab.webContents, 'save')
          },
        },
        {
          label: tm('menuSaveAs'),
          ...acc(a.saveAs),
          click: () => {
            const tab = activeHtmlTarget()
            if (tab) void requestHtmlSave(tab.webContents, 'saveAs')
          },
        },
        { type: 'separator' },
        {
          label: tm('menuExportDocx'),
          click: () => {
            const tab = activeHtmlTarget()
            if (tab) sendHtmlExportRequest(tab.webContents, 'docx')
          },
        },
        {
          label: tm('menuExportPdf'),
          click: () => {
            const tab = activeHtmlTarget()
            if (tab) sendHtmlExportRequest(tab.webContents, 'pdf')
          },
        },
        {
          label: tm('menuExportHtml'),
          click: () => {
            const tab = activeHtmlTarget()
            if (tab) sendHtmlExportRequest(tab.webContents, 'html')
          },
        },
        { type: 'separator' },
        {
          label: tm('menuPrint'),
          ...acc(a.print),
          click: () => {
            const tab = activeHtmlTarget()
            if (tab) sendHtmlPrintRequest(tab.webContents)
          },
        },
        { type: 'separator' },
        {
          label: tm('menuClose'),
          ...acc(a.close),
          click: () => closeFocusedEditor(),
        },
        { type: 'separator' },
        settingsMenuItem(labels),
      ],
    },
    moduleViewMenuTemplate(),
    editMenuTemplate(process.platform, appMenuLabels(currentLang()), editMenuAccelerators()),
    windowMenuTemplate(process.platform, appMenuLabels(currentLang())),
    {
      role: 'help',
      label: tm('menuHelp'),
      submenu: [
        { label: tm('thirdPartyNotices'), click: () => void openThirdPartyNotices() },
        { type: 'separator' },
        checkUpdatesMenuItem(appMenuLabels(currentLang())),
        aboutMenuItem(appMenuLabels(currentLang())),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/**
 * Save As for pdf tabs: write pending edits to the picked path only, then open the copy.
 * Non-destructive: the original file is never written, and a cancelled dialog changes
 * nothing on disk (dialog first, no flush into the source).
 */
/** In-flight guard (same pattern as convertPdfToOffice): a re-trigger while the dialog
    or write is active must not start a second flow that overwrites the first one's
    waiter/target grant or clears its autosave pause early */
let savingPdfAs = false

async function savePdfAs(tab = activePdfTarget()): Promise<void> {
  const host = pdfHostWindow(tab)
  if (!tab?.filePath || !host || savingPdfAs) return
  savingPdfAs = true
  // Pause renderer autosave for the whole flow: the dialog blurs the window, and a
  // blur-triggered autosave would write the pending edits into the original file
  setPdfSaveAsInFlight(tab.webContents, true)
  try {
    const picked = await showSaveDialogWithMemory(dialog, host, {
      defaultPath: tab.filePath,
      filters: [{ name: tm('filterPdf'), extensions: ['pdf'] }],
    })
    const target = pdfSaveAsTarget(picked, tab.filePath)
    if (!target) return
    if (pdfIsDirty(tab.webContents.id) || pdfCarriesOldVersions(tab.filePath)) {
      // Renderer applies its pending edits onto the source bytes; the pdf main
      // process writes the result to the picked path only, without the versions
      // that earlier saves replaced
      if (!(await requestPdfSaveAs(tab.webContents, target))) return
    } else {
      // No pending edits → a byte-identical copy
      await atomicCopyFile(tab.filePath, target)
    }
    // the copy opens in its own tab, with the chat of the file it was made from
    uniworkDocs?.mindFileSavedAs(tab.webContents, target, true)
    openDocumentPath(target)
  } catch (err) {
    console.error('[shell] pdf save as failed:', err)
    showErrorDialog(host, tm('errPdfSaveAsFailed'), err)
  } finally {
    savingPdfAs = false
    setPdfSaveAsInFlight(tab.webContents, false)
  }
}

/**
 * In-flight guard: covers the whole flow (dialogs included) so re-triggering
 * from the menu or the Desk can never start a second conversion
 */
let exportingPdfDocx = false

/** a Desk tool run is in flight (picker to last write); PDF → Office also takes exportingPdfDocx */
let deskToolRunning = false

type PdfOfficeKind = PdfConvertFormat
type MainKey = Parameters<typeof tm>[0]

function pdfExportSourceLocked(path: string): boolean {
  return (
    refuseLockedOpenPath(uniworkDocs?.service, path) || uniworkDocs?.service.isLocked(path) === true
  )
}

/** per-format copy for the shared PDF → Office flow */
const PDF_OFFICE_COPY: Record<PdfOfficeKind, { filter: MainKey; busy: MainKey; failed: MainKey }> =
  {
    docx: { filter: 'filterWord', busy: 'pdfDocxBusyMsg', failed: 'pdfDocxFailedMsg' },
    pptx: { filter: 'filterPpt', busy: 'pdfPptxBusyMsg', failed: 'pdfPptxFailedMsg' },
    xlsx: { filter: 'filterExcel', busy: 'pdfXlsxBusyMsg', failed: 'pdfXlsxFailedMsg' },
    md: { filter: 'filterMarkdown', busy: 'pdfDocxBusyMsg', failed: 'pdfDocxFailedMsg' },
    html: { filter: 'filterHtml', busy: 'pdfDocxBusyMsg', failed: 'pdfDocxFailedMsg' },
  }

/** the editor tab already showing `path` in the format a conversion writes */
function officeTabByPath(kind: PdfOfficeKind, path: string): string | undefined {
  if (kind === 'docx') return tabManager?.findDocsTabByPath(path)
  if (kind === 'pptx') return tabManager?.findSlidesTabByPath(path)
  if (kind === 'md') return tabManager?.findMarkdownTabByPath(path)
  if (kind === 'html') return tabManager?.findHtmlTabByPath(path)
  return tabManager?.findSheetsTabByPath(path)
}

/**
 * Local PDF → Word / PowerPoint / Excel (pdf2docx P4, pdf2pptx P25, pdf2xlsx
 * P26), shared by the PDF tab's File menu and the Desk tools: pick the
 * destination, close a stale tab on it, convert in-process via PDFium wasm
 * (password prompt included), write, and explain degraded pages. Resolves
 * the written path, or null when the user cancelled or the failure was
 * already shown. `returnTo` re-activates that tab after a stale-tab close.
 * No login, no credits; pdfium never runs two conversions at once.
 */
async function convertPdfToOffice(
  kind: PdfOfficeKind,
  pdfPath: string,
  host: BrowserWindow,
  returnTo?: string,
  progressSender?: WebContents,
): Promise<string | null> {
  const copy = PDF_OFFICE_COPY[kind]
  const textFormat = kind === 'md' || kind === 'html'
  if (pdfExportSourceLocked(pdfPath)) return null
  if (exportingPdfDocx) {
    void dialog.showMessageBox(host, { type: 'info', message: tm(copy.busy) })
    return null
  }
  exportingPdfDocx = true
  try {
    const verifyDestination = (target: string): void => {
      if (
        pdfExportSourceLocked(pdfPath) ||
        !pdfConvertTarget({ canceled: false, filePath: target }, pdfPath, kind, isUniworkBoundPath)
      ) {
        throw new Error(tm('errBadArgs'))
      }
    }
    return await runPdfConvertExportFlow({
      kind: textFormat ? 'docx' : kind,
      format: kind,
      pdfPath,
      senderId: progressSender?.id ?? null,
      isHostDestroyed: () => host.isDestroyed(),
      setProgressBar: (value) => host.setProgressBar(value),
      sendProgress: (payload) => {
        if (progressSender && !progressSender.isDestroyed()) {
          progressSender.send(PDF_CHANNELS.convertProgress, payload)
        }
      },
      closePasswordDialog: () => closePdfPasswordDialog(),
      prepareTarget: async () => {
        if (pdfExportSourceLocked(pdfPath)) return null
        const picked = await showSaveDialogWithMemory(dialog, host, {
          defaultPath: pdfPath.replace(/\.pdf$/i, `.${kind}`),
          filters: [{ name: tm(copy.filter), extensions: [kind] }],
        })
        const target = pdfConvertTarget(picked, pdfPath, kind, isUniworkBoundPath)
        if (!target) return null
        // If the destination is already open in an editor tab, close it first (its
        // normal unsaved-changes guard applies) so the converted file opens fresh
        // instead of leaving a stale tab whose next save would clobber the result.
        const staleTabId = officeTabByPath(kind, target)
        if (staleTabId) {
          await tabManager?.closeTab(staleTabId, { byShell: true })
          if (returnTo) tabManager?.activateTab(returnTo)
          if (officeTabByPath(kind, target)) return null
        }
        // a detached window on the target is just as stale: close it through its own guard, or stop
        if (findDetachedTabByPath(target) && !(await closeDetachedByPath(target))) return null
        return target
      },
      promptPassword: (retry, onUserCancel) =>
        promptPdfPassword(
          host,
          {
            fileName: basename(pdfPath),
            retry,
            busy: false,
            lang: currentLang(),
            strings: {
              title: tm('pdfPwdTitle'),
              prompt: tm('pdfPwdPrompt'),
              retryPrompt: tm('pdfPwdRetryPrompt'),
              ok: tm('pdfPwdOk'),
              cancel: tm('btnCancel'),
              verifying: tm('pdfPwdVerifying'),
              label: tm('pdfPwdLabel'),
              placeholder: tm('pdfPwdPlaceholder'),
              show: tm('pdfPwdShow'),
              hide: tm('pdfPwdHide'),
            },
          },
          { onUserCancel },
        ),
      convertDocx: convertPdfFileToDocxLocalWithPrompt,
      convertPptx: convertPdfFileToPptxLocalWithPrompt,
      convertXlsx: convertPdfFileToXlsxLocalWithPrompt,
      writeDocx: async (target, result) => {
        verifyDestination(target)
        if (kind === 'md' || kind === 'html') {
          await exportPdfDocxAsText(
            result.docx,
            target,
            kind,
            basename(pdfPath),
            exportDocsHeadless,
            () => verifyDestination(target),
          )
        } else {
          await atomicWriteFile(target, result.docx)
        }
      },
      writePptx: async (target, result) => {
        verifyDestination(target)
        await atomicWriteFile(target, result.pptx)
      },
      writeXlsx: async (target, result) => {
        verifyDestination(target)
        await atomicWriteFile(target, result.xlsx)
      },
      showDocxNotice: async (result) => {
        // degrade transparency (plan §7.6 dual-track split): whole scan → say so
        // once; individual image-fallback pages → name them;
        // OCR-recovered scans ('ocr') are SUCCESSES — announce the recovery (the
        // user should proofread machine-read text), never the image-export notice
        const ocrPages = result.pageResults.filter((r) => r.status === 'ocr').map((r) => r.page)
        const imagePages = result.pageResults
          .filter((r) => r.status !== 'ok' && r.status !== 'ocr')
          .map((r) => r.page)
        // Markdown loses image-fallback pages; a mostly scanned document may
        // still contain usable reconstructed or OCR text.
        const imagesLost = kind === 'md'
        const nothingLeft = imagesLost
          ? result.pageResults.every((r) => r.status === 'scanned')
          : result.scannedDocument
        const missingMessage = imagesLost
          ? tPdfExport('pdfMdLocalMissingMsg')
          : tm('pdfDocxLocalDegradedMsg')
        const missingDetail = imagesLost
          ? tPdfExport('pdfMdLocalDroppedDetail', { pages: imagePages.join(', ') })
          : tm('pdfDocxLocalDegradedDetail', { pages: imagePages.join(', ') })
        if (nothingLeft) {
          await dialog.showMessageBox(host, {
            type: 'info',
            message: imagesLost ? tPdfExport('pdfMdLocalMissingMsg') : tm('pdfDocxLocalScannedMsg'),
            detail: imagesLost
              ? tPdfExport('pdfMdLocalScannedDetail')
              : tm('pdfDocxLocalScannedDetail'),
          })
        } else if (imagePages.length > 0 && ocrPages.length > 0) {
          // mixed documents surface BOTH facts in one dialog: which pages shipped
          // as images and which carry machine-read text the user should proofread
          await dialog.showMessageBox(host, {
            type: 'info',
            message: missingMessage,
            detail:
              missingDetail + '\n\n' + tm('pdfDocxLocalOcrDetail', { pages: ocrPages.join(', ') }),
          })
        } else if (imagePages.length > 0) {
          await dialog.showMessageBox(host, {
            type: 'info',
            message: missingMessage,
            detail: missingDetail,
          })
        } else if (ocrPages.length > 0) {
          await dialog.showMessageBox(host, {
            type: 'info',
            message: tm('pdfDocxLocalOcrMsg'),
            detail: tm('pdfDocxLocalOcrDetail', { pages: ocrPages.join(', ') }),
          })
        }
      },
      showPptxNotice: async (result) => {
        // degrade transparency (same split as the Word export): whole scan vs
        // individual image-fallback pages
        const imagePages = result.pageResults.filter((r) => r.status !== 'ok').map((r) => r.page)
        if (result.scannedDocument) {
          await dialog.showMessageBox(host, {
            type: 'info',
            message: tm('pdfDocxLocalScannedMsg'),
            detail: tm('pdfPptxLocalScannedDetail'),
          })
        } else if (imagePages.length > 0) {
          await dialog.showMessageBox(host, {
            type: 'info',
            message: tm('pdfDocxLocalDegradedMsg'),
            detail: tm('pdfDocxLocalDegradedDetail', { pages: imagePages.join(', ') }),
          })
        }
      },
      showXlsxNotice: async (result) => {
        // degrade transparency: pages that could not become cells got a notice
        // row on their worksheet instead of an image (a spreadsheet has none)
        const noticePages = result.pageResults.filter((r) => r.status !== 'ok').map((r) => r.page)
        if (result.scannedDocument) {
          await dialog.showMessageBox(host, {
            type: 'info',
            message: tm('pdfDocxLocalScannedMsg'),
            detail: tm('pdfXlsxLocalScannedDetail'),
          })
        } else if (noticePages.length > 0) {
          await dialog.showMessageBox(host, {
            type: 'info',
            message: tm('pdfXlsxLocalSkippedMsg'),
            detail: tm('pdfXlsxLocalSkippedDetail', { pages: noticePages.join(', ') }),
          })
        }
      },
      showError: (err) => {
        // structured load / crash failures (P22, UNI-2167): password-protected,
        // damaged, or crashed conversions get a localized explanation instead
        // of the raw PDFium / utility-process error string (while crash
        // failures retain the technical message in the console log)
        const detail = formatPdfConvertErrorDetail(err, {
          encrypted: tm('pdfDocxLocalEncryptedDetail'),
          unsupported: tm('pdfDocxLocalUnsupportedEncDetail'),
          corrupt: tm('pdfDocxLocalCorruptDetail'),
          crashed: tm('pdfDocxLocalCrashedDetail'),
        })
        void dialog.showMessageBox(host, {
          type: 'error',
          message: textFormat ? tPdfExport('pdfConvertFailedMsg') : tm(copy.failed),
          detail,
        })
      },
    })
  } finally {
    exportingPdfDocx = false
  }
}

/**
 * Export as Word / PowerPoint / Excel for pdf tabs: flush pending edits, run
 * the shared local conversion, then open the result in its editor tab.
 */
async function exportActivePdfAsOffice(kind: PdfOfficeKind): Promise<void> {
  const tab = activePdfTarget()
  const host = pdfHostWindow(tab)
  if (!tab?.filePath || !host) return
  if (pdfExportSourceLocked(tab.filePath)) return
  // shared with the Desk, so the PDF tab menu and a Desk tool never overlap
  if (exportingPdfDocx || deskToolRunning) {
    void dialog.showMessageBox(host, { type: 'info', message: tm(PDF_OFFICE_COPY[kind].busy) })
    return
  }
  // hold the guard across the flush: pdf-main keeps one save waiter per webContents
  exportingPdfDocx = true
  let flushed: boolean
  try {
    flushed = await flushPdfForExport(flushPdfSave, tab.webContents)
  } finally {
    exportingPdfDocx = false
  }
  if (!flushed) return
  const out = await convertPdfToOffice(kind, tab.filePath, host, tab.id, tab.webContents)
  if (out) openDocumentPath(out)
}

function exportPdfAsDocxLocal(format: 'docx' | 'md' | 'html' = 'docx'): Promise<void> {
  return exportActivePdfAsOffice(format)
}

function exportPdfAsPptxLocal(): Promise<void> {
  return exportActivePdfAsOffice('pptx')
}

function exportPdfAsXlsxLocal(): Promise<void> {
  return exportActivePdfAsOffice('xlsx')
}

// The pdf renderer's converter dropdown funnels into the same local conversion
// flows as the File menu items (dialogs, password prompt, in-flight guard included)
ipcMain.handle(PDF_CHANNELS.convertOffice, async (e, format: unknown) => {
  // only the active pdf tab may trigger a conversion (its file is the source)
  if (activePdfTarget()?.webContents.id !== e.sender.id) return
  if (format === 'docx' || format === 'md' || format === 'html') await exportPdfAsDocxLocal(format)
  else if (format === 'xlsx') await exportPdfAsXlsxLocal()
  else if (format === 'pptx') await exportPdfAsPptxLocal()
})

ipcMain.handle(PDF_CHANNELS.convertCancel, (e) => {
  cancelActivePdfConvert(e.sender.id, activePdfTarget()?.webContents.id, closePdfPasswordDialog)
})

function legalDocEnv(): LegalDocEnv {
  return {
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
  }
}

function openThirdPartyNotices(): Promise<string> {
  return shell.openPath(legalDocPath('thirdParty', legalDocEnv())!)
}

/** every module's File menu gets a way back to the launcher */
function installBackToHomeItems(): void {
  const backToHomeItem: MenuItemConstructorOptions = {
    label: tm('backToHome'),
    click: () => tabManager?.openHomeTab(),
  }
  const saveToUniWorkItem: MenuItemConstructorOptions = {
    label: tm('saveToUniWork'),
    click: () => {
      void saveActiveTabToUniWork()
    },
  }
  setDocsExtraFileMenuItems([saveToUniWorkItem, backToHomeItem])
  setSheetsExtraFileMenuItems([saveToUniWorkItem, backToHomeItem])
  setSlidesExtraFileMenuItems([saveToUniWorkItem, backToHomeItem])
}

/** The Settings view lives in the Home tab, so every app's menu points here:
 *  ⌘, lands on it from anywhere in the suite. The window comes back first if
 *  it was hidden or minimized, and asking again re-opens the same panel —
 *  the renderer keeps one. */
function openSettingsView(section: 'general' | 'account' | 'skills' = 'general'): void {
  openShellSettingsView(
    {
      ensureTabManager,
      getShellWindow: () => shellWindow,
    },
    section,
  )
}

function installDockMenu(): void {
  if (process.platform !== 'darwin') return
  app.dock?.setMenu(
    Menu.buildFromTemplate([
      { label: tm('menuHome'), click: () => tabManager?.openHomeTab() },
      {
        label: tm('menuNewDoc'),
        click: () => newDocTab(),
      },
      {
        label: tm('menuNewSheet'),
        click: () => void newSheetTab(),
      },
      { label: tm('menuNewSlide'), click: () => newSlideTab() },
      { label: tm('menuNewMarkdown'), click: () => newMarkdownTab() },
      { label: tm('menuNewTxt'), click: () => newTxtTab() },
      { label: tm('menuNewPdf'), click: () => void newPdfTab() },
    ]),
  )
}

// On mainland-China networks the main process's Node fetch (undici) bypasses the system proxy,
// so direct calls to overseas APIs (the UniWork API, image search) time out or get region-blocked (403).
// Prefer proxy env vars (terminal launch); a packaged app launched from Finder inherits no shell
// env vars, so fall back to the system HTTP proxy. The renderer uses Chromium's system proxy and
// is unaffected. Same bootstrap as slides-main startSlidesStandalone.

async function installMainProcessProxy(): Promise<void> {
  let proxyUrl = [
    process.env.HTTPS_PROXY,
    process.env.https_proxy,
    process.env.HTTP_PROXY,
    process.env.http_proxy,
    process.env.ALL_PROXY,
    process.env.all_proxy,
  ].find((v) => v && /^https?:\/\//.test(v))
  if (!proxyUrl) {
    try {
      // PAC/rule proxies answer per-host: probe the UniWork API host every main-process call targets
      const apiOrigin = uniworkDeploymentProfile()?.apiOrigin
      if (apiOrigin) {
        const resolved = await session.defaultSession.resolveProxy(apiOrigin)
        const m = /PROXY\s+([^;\s]+)/.exec(resolved)
        if (m) proxyUrl = `http://${m[1]}`
      }
    } catch {
      /* no system proxy */
    }
  }
  if (!proxyUrl) return
  try {
    const { ProxyAgent, setGlobalDispatcher } = await import('undici')
    setGlobalDispatcher(new ProxyAgent(proxyUrl))
    // strip user:pass credentials before logging
    console.log('[proxy] main-process fetch via', proxyUrl.replace(/\/\/[^@/]*@/, '//***@'))
  } catch (e) {
    console.warn('[proxy] failed to set ProxyAgent:', e)
  }
}

// ---- lifecycle (the shell is the only owner) ----

let pendingLaunchPaths = collectLaunchPaths(process.argv)
let pendingLaunchUrl = extractLaunchUrlFromArgv(process.argv)
// sign-in callbacks (argv, open-url, second instance); held until the account starts
const authCallbacks = createAuthCallbackRouter(process.argv)
let controlServer: ControlServer | null = null

// show() does not un-minimize, and on macOS ⌘W destroys the shell window while the
// app keeps running — either way a file opened from Finder would land out of sight.
function revealShellWindow(): void {
  if (!shellWindow) createShellWindow()
  if (shellWindow?.isMinimized()) shellWindow.restore()
  shellWindow?.show()
  shellWindow?.focus()
}

function openLaunchPaths(paths: readonly string[]): void {
  let opened = false
  for (const filePath of paths) opened = openDocumentPath(filePath) || opened
  if (!opened) tabManager?.openHomeTab()
}

// On macOS a file opened from Finder is not in argv; it arrives via the open-file event (before ready).
// If another instance already holds the lock, this process exits, and the path must ride along in
// the lock request's additionalData to the surviving instance — so the lock request is deferred
// until ready, after the path is known.
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  if (!app.isReady()) {
    if (!pendingLaunchPaths.includes(filePath)) pendingLaunchPaths.push(filePath)
    return
  }
  revealShellWindow()
  openLaunchPaths([filePath])
})

/** sign-in callbacks go to the account manager, never to the office-bridge router */
function routeAuthCallback(url: string): void {
  if (routeAuthCallbackUrl(url)) revealShellWindow()
}

bindAuthCallbackEvents(app, authCallbacks, {
  openUrl(url) {
    if (!app.isReady()) {
      pendingLaunchUrl = url
      return
    }
    void openOfficeBridgeUrl(url)
  },
  secondInstance(argv, additionalData) {
    const extra = additionalData as { launchUrl?: string } | null
    const url = extractLaunchUrlFromArgv(argv) ?? extra?.launchUrl
    if (url) {
      void openOfficeBridgeUrl(url)
      return
    }
    const paths = collectLaunchPaths(argv, additionalData)
    revealShellWindow()
    openLaunchPaths(paths)
  },
})

installNavigationGuard(app)
installContextMenu(app, () => contextMenuLabels(currentLang()))
registerAiIpc()
guardedIpc.handle('ai:open-model-settings', () => {
  openSettingsView('account')
})
guardedIpc.handle('ai:open-skills-settings', () => {
  openSettingsView('skills')
})
registerProjectIpc()
registerDocsIpc()
registerHomeIpc()
registerIntegrationsIpc(guardedIpc, {
  settingsPath: APP_SETTINGS_PATH,
  window: () => shellWindow,
  cliDir: app.isPackaged
    ? join(process.resourcesPath, 'cli')
    : join(APPS_ROOT, '..', 'packages', 'cli', 'bin'),
  skillPath: app.isPackaged
    ? join(process.resourcesPath, 'cli', 'skills', 'genoffice', 'SKILL.md')
    : join(APPS_ROOT, '..', 'skills', 'genoffice', 'SKILL.md'),
  cliPackageJson: app.isPackaged
    ? join(process.resourcesPath, 'cli', 'package.json')
    : join(APPS_ROOT, '..', 'packages', 'cli', 'package.json'),
  recommendedSkillsDir: app.isPackaged
    ? join(process.resourcesPath, 'cli', 'skills', 'recommended')
    : join(APPS_ROOT, '..', 'skills', 'recommended'),
})
registerTabsIpc()
registerDroppedFilesIpc()
registerUserSkillsIpc(guardedIpc)
// editors report a running AI turn per webContents (TabManager.editorDirtyStates reads it)
registerAiRunIpc(guardedIpc)
// the renderers learn whether UniWork AI is offered (pull + push)
registerUniworkAiFlagIpc(guardedIpc)
setUniworkAiFlagListener((available) =>
  broadcastUniworkAiFlag(available, webContents.getAllWebContents()),
)

// sheets' project:resolveChat goes through the handler registered by docs-main; the sessionId reverse lookup hooks in here
setSessionPathResolver(resolveSheetsSessionPath)

/** Dev-only pid marker for the takeover below; scoped to userData like the lock itself. */
const devPidFile = () => join(app.getPath('userData'), 'dev-instance.pid')

/** Hidden-window exporters, one per editor module (HEADLESS_TARGETS says which formats each takes). */
const headlessExporters: HeadlessExporters = {
  docs: exportDocsHeadless,
  sheets: (input, outPath) => exportSheetsPdfHeadless(input, outPath),
  slides: (input, outPath) => exportSlidesPdfHeadless(input, outPath),
  markdown: (input, outPath) => exportMarkdownPdfHeadless(input, outPath),
  html: exportHtmlHeadless,
}

/**
 * The whole `--headless-export` run: no shell window, no menus, no updater,
 * no single-instance lock (a GUI instance may well be running). Prints
 * exactly one line and exits with the genoffice convention (0/1/2/3).
 */
async function runHeadlessExportEntry(
  parsed: Exclude<HeadlessArgvParse, { kind: 'none' }>,
): Promise<void> {
  const outcome =
    parsed.kind === 'error'
      ? ({ ok: false, code: HEADLESS_EXIT.badArgs, message: parsed.message } as const)
      : await runHeadlessExport(parsed.request, headlessExporters)
  const json = parsed.kind === 'error' ? parsed.json : parsed.request.json
  stopSheetsSidecar()
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.destroy()
  // Writing to a pipe can finish asynchronously, and app.exit() would cut the
  // envelope off mid-line; wait for the flush (but never longer than 2s).
  const line = formatHeadlessEnvelope(outcome, json) + '\n'
  await new Promise<void>((resolve) => {
    const bail = setTimeout(resolve, 2000)
    process.stdout.write(line, () => {
      clearTimeout(bail)
      resolve()
    })
  })
  // app.quit() always exits 0; the genoffice envelope needs the real code, and
  // every teardown this run owns has already happened.
  app.exit(headlessExitCode(outcome))
}

app.whenReady().then(async () => {
  configureStartupHostResolver()
  applySpellcheckDictionaryDownloadGate(false)
  // a dev run has no bundle icns; packaged macOS builds take the Dock icon from the bundle
  if (!app.isPackaged && process.platform === 'darwin') {
    const dockIcon = join(app.getAppPath(), 'build', 'icon-mac.png')
    if (existsSync(dockIcon)) app.dock?.setIcon(dockIcon)
  }
  // the editors take the ceiling before anything can be opened: the headless
  // export opens documents too
  setDelimitedImportLimit(currentCsvImportLimitMb() * 1024 * 1024)
  // first scan waits for the windows to come up; later ones follow folder changes
  setTimeout(() => ensureFileIndexer()?.refresh(), 4000)
  installRendererProtocol({
    docs: join(DOCS_OUT, 'renderer'),
    sheets: join(SHEETS_OUT, 'renderer'),
    slides: join(SLIDES_OUT, 'renderer'),
    pdf: join(PDF_OUT, 'renderer'),
    markdown: join(MARKDOWN_OUT, 'renderer'),
    html: join(HTML_OUT, 'renderer'),
  })
  if (headlessArgv.kind !== 'none') {
    // Headless renderers use the same shared language as editor tabs.
    currentLang()
    await runHeadlessExportEntry(headlessArgv)
    return
  }
  const lockData = () =>
    authCallbacks.pending()
      ? { authCallbackUrl: authCallbacks.pending() }
      : authCallbacks.pendingLaunch()
        ? { officeLaunchUrl: authCallbacks.pendingLaunch() }
        : pendingLaunchUrl
          ? { launchUrl: pendingLaunchUrl }
          : pendingLaunchPaths.length > 0
            ? { launchPath: pendingLaunchPaths[0], launchPaths: pendingLaunchPaths }
            : {}
  const handoff = lockData()
  let hasLock = app.requestSingleInstanceLock(handoff)
  // A second launch already delivered its request to the owner. Only a dev-server
  // restart with no document or callback to deliver may try to replace that owner.
  if (
    !hasLock &&
    !app.isPackaged &&
    process.env.ELECTRON_RENDERER_URL &&
    !Object.keys(handoff).length
  ) {
    // Dev watch restart: electron-vite SIGTERMs the previous instance and spawns this
    // one immediately. Chromium turns that SIGTERM into a graceful quit (Node's
    // process.on('SIGTERM') never fires in the main process), and the quit can wedge
    // in the close-confirmation flow — the zombie then keeps the single-instance lock,
    // this instance quits, and electron-vite's on-close handler exits with it, killing
    // the renderer dev server (blank shell window until a manual dev restart).
    // The previous instance is doomed either way: kill it and take over the lock.
    try {
      const oldPid = Number(readFileSync(devPidFile(), 'utf-8').trim())
      if (Number.isFinite(oldPid) && oldPid > 0 && oldPid !== process.pid) {
        // pid-recycling guard: only kill if that pid is still an Electron process
        const cmd = execSync(`ps -o command= -p ${oldPid}`).toString()
        if (cmd.includes('Electron')) process.kill(oldPid, 'SIGKILL')
      }
    } catch {
      // no previous instance recorded / already gone (ps exits non-zero)
    }
    for (let i = 0; i < 20 && !hasLock; i++) {
      await new Promise((r) => setTimeout(r, 150))
      hasLock = app.requestSingleInstanceLock(handoff)
    }
  }
  if (!hasLock) {
    app.quit()
    return
  }
  // a registry left by a crashed instance must not block genoffice writes
  ownsOpenDocumentsRegistry = true
  publishOpenDocuments(OPEN_DOCUMENTS_PATH(), [])
  if (!app.isPackaged) {
    try {
      writeFileSync(devPidFile(), String(process.pid))
    } catch {
      // best-effort: without the marker the next restart just retries the lock
    }
  }

  // the UniWork account restore waits for this (system proxy before its first call)
  const mainProxyReady = installMainProcessProxy()
  // the removed cloud projects page cached project titles here; clear our leftover copy
  try {
    rmSync(join(app.getPath('userData'), 'cloud-projects.json'), { force: true })
  } catch {
    // best-effort: a locked file is retried on the next launch
  }
  // Settle the shared uiLang from saved settings BEFORE any tab renderer can
  // ask 'app:get-language': the editor handlers return the i18n module's
  // mutable lang, whose 'zh' default otherwise wins the race for whichever
  // tab loads first (e.g. sheets booting in Chinese while docs shows English).
  currentLang()
  // native menus/dialogs/scrollbars follow the persisted theme from first paint
  nativeTheme.themeSource = currentTheme()
  // off the startup path: one line in ~/.genoffice; the PATH command itself waits for Settings.
  // The cleanup only removes, repoints or renames links an earlier run created; it never adds one.
  setTimeout(() => {
    recordCliLauncher()
    healCliLinks()
  }, 3000)
  startSheetsCaptureServer()
  // Register the docs renderer bridge listeners before the MCP server can take
  // a visible-editing request.
  installDocsBridge()
  installSheetsBridge()
  // MCP server: localhost-only, docx generation for external agents. Deps are
  // injected so the mcp module never imports this file back.
  // family controls are referenced twice (their own tools + the open-documents
  // tool), so create them once here
  const mcpDocsControl = createDocsControl({
    openBlankTab: () => openBlankDocsTabForMcp(),
    authorizeSave: authorizeMcpDocWrite,
    abandonBlankTab: (wcId) => {
      if (tabManager) abandonBlankTabForMcp(tabManager.docsTabs(), wcId)
    },
  })
  const mcpSlidesControl = createSlidesControl({
    openBlankTab: () => openBlankSlidesTabForMcp(),
    abandonBlankTab: (wcId) => {
      if (tabManager) abandonBlankTabForMcp(tabManager.slidesTabs(), wcId)
    },
  })
  const mcpSheetsControl = createSheetsControl({
    openBlankTab: () => openBlankSheetsTabForMcp(),
    authorizeSave: authorizeMcpSheetWrite,
    abandonBlankTab: (wcId) => abandonBlankSheetsTabForMcp(wcId),
  })
  configureMcpRuntime({
    localFiles: {
      profileDir: app.getPath('userData'),
      isBound: (path) =>
        isUniworkBoundPath(path) ||
        !!uniworkDocs?.service.isBound(path) ||
        refuseLockedOpenPath(uniworkDocs?.service, path),
      isOpen: (path) => {
        const target = canonicalPath(path)
        return (
          !!tabManager
            ?.list()
            .some((tab) => tab.filePath && canonicalPath(tab.filePath) === target) ||
          !!findDetachedTabByPath(path)
        )
      },
    },
    version: app.getVersion(),
    defaultSaveDir: () => defaultSaveDir(),
    openPath: (filePath) => routeDocumentPath(filePath),
    docsControl: mcpDocsControl,
    slidesControl: mcpSlidesControl,
    sheetsControl: mcpSheetsControl,
    // documents the user has open: the tab list plus each family's own bridge,
    // so an agent reaches a tab nobody but the user opened
    openDocumentsControl: createOpenDocumentsControl({
      isManagedPath: isUniworkBoundPath,
      list: async () => {
        const tabs = tabManager ? await tabManager.openDocuments() : []
        return [...tabs, ...(await detachedOpenDocuments())]
      },
      webContentsFor: (tabId) =>
        tabManager?.webContentsForTab(tabId) ?? detachedWebContentsFor(tabId),
      closeTab: (tabId) =>
        closeDetachedWithoutPrompt(tabId) || (tabManager?.closeTabWithoutPrompt(tabId) ?? false),
      defaultSaveDir: () => defaultSaveDir(),
      docs: mcpDocsControl,
      sheets: mcpSheetsControl,
      slides: mcpSlidesControl,
      slidesDiscard: discardSlidesRecovery,
      sheetsDiscard: discardSheetsRecovery,
      markdown: {
        read: markdownReadText,
        save: markdownSaveToPath,
        discard: markdownDiscardPendingAssets,
      },
      html: {
        read: htmlReadText,
        save: htmlSaveToPath,
        discard: htmlDiscardPendingAssets,
      },
    }),
    // the headless create_*/read_* tools delegate to the bundled genoffice CLI
    // (the same engines, no second implementation); it runs on the app's own
    // Node runtime via ELECTRON_RUN_AS_NODE
    cliRunner: createCliRunner({
      executable: process.execPath,
      env: { GENOFFICE_USER_DATA: app.getPath('userData') },
      entry: app.isPackaged
        ? join(process.resourcesPath, 'cli', 'genoffice.cjs')
        : join(APPS_ROOT, '..', 'packages', 'cli', 'dist', 'genoffice.cjs'),
    }),
    // lets the content tools take a `document` argument (tab id or path) and edit
    // a tab the *user* has open, with no create_session involved
    resolveTarget: createOpenTargetResolver({
      list: async () => {
        const tabs = tabManager ? await tabManager.openDocuments() : []
        return [...tabs, ...(await detachedOpenDocuments())]
      },
      webContentsFor: (tabId) =>
        tabManager?.webContentsForTab(tabId) ?? detachedWebContentsFor(tabId),
      // an agent editing a background tab would otherwise work where nobody can
      // see it: switch to that tab and bring its window forward first
      activate: (tabId) => {
        if (!activateDetached(tabId)) tabManager?.activateTab(tabId)
      },
      revealWindow: (tabId) => {
        if (!isDetachedTabId(tabId)) revealShellWindow()
      },
    }),
    logFilePath: join(app.getPath('userData'), 'mcp-log.txt'),
  })
  void startMcpFromSettings(currentMcpSettings()).catch((error) => {
    console.error('[mcp] failed to start on boot:', error)
  })
  installUiScale()
  app.on('web-contents-created', (_event, contents) => trackUniworkActivity(contents))
  installEditorSessionReload()
  installDetachedCloseKey()
  createShellWindow()
  // deferred to ready: labels need currentLang(), which reads app.getLocale()
  if (!app.isPackaged) {
    app.setAsDefaultProtocolClient('uniwork', process.execPath, [app.getAppPath()])
  } else {
    app.setAsDefaultProtocolClient('uniwork')
  }
  installBackToHomeItems()
  installDockMenu()
  setUpdateCheckInvoker(() => void checkForUpdatesNow())
  // every app's Settings entry (⌘, / Ctrl+,) lands on the shell's Settings view
  setSettingsInvoker(() => openSettingsView())
  initAutoUpdater(
    () => shellWindow,
    currentUpdateChannel(),
    autoUpdateCheckEnabled,
    installOnQuit.request,
    {
      read: () => {
        const saved = readAppSettings(APP_SETTINGS_PATH()).dismissedUpdate as
          { version?: unknown; at?: unknown } | undefined
        return typeof saved?.version === 'string' && typeof saved.at === 'number'
          ? { version: saved.version, at: saved.at }
          : null
      },
      write: (dismissedUpdate) => writeAppSettings(APP_SETTINGS_PATH(), { dismissedUpdate }),
    },
  )
  persistUniWorkApiOriginFromEnv(APP_SETTINGS_PATH())
  // UniWork account: register the active channel's sign-in scheme, restore the
  // session in the background (after the proxy install), then route held callbacks
  startUniworkAccount(mainProxyReady)
  // My AI and workbench data follow the signed-in account (sign-out = signed-out bucket)
  syncWorkbenchOwner()
  onUniworkAccountStatus(() => syncWorkbenchOwner())
  // G8-02: editors that cache the comment author re-ask when the signed-in
  // display name changes (sign-in, sign-out, automatic session expiry)
  watchCommentAuthorChanges({
    onStatus: onUniworkAccountStatus,
    displayName: uniworkAccountDisplayName,
    broadcast: () => {
      for (const wc of webContents.getAllWebContents())
        if (!wc.isDestroyed()) wc.send(COMMENT_AUTHOR_CHANGED_CHANNEL)
    },
  })
  startUniworkCloud()
  // G6-05: UniWork AI turns (the `uniwork` provider) run here, scoped to the
  // sender's tab: a bound document goes to its document route, a local file
  // to the selected organization
  const uniworkDocsHandle = uniworkDocs
  const describeAiSender = (senderId: number) => {
    const tab = tabManager?.describeWebContents(senderId)
    if (tab) return tab.filePath ? { kind: tab.kind, filePath: tab.filePath } : { kind: tab.kind }
    for (const path of detachedFilePaths()) {
      const found = findDetachedTabByPath(path)
      if (found && found.webContents.id === senderId) return { kind: found.kind, filePath: path }
    }
    return null
  }
  if (uniworkDocsHandle) {
    const uniworkAi = startUniworkAiChat({
      describe: describeAiSender,
      binding: (path) => uniworkDocsHandle.aiBinding(path),
      capability: (orgId) => uniworkDocsHandle.capabilityRead(orgId),
    })
    setUniworkAiHost({
      stream: (call) => uniworkAi.run(call),
      // the model the server's policy serves, from the cloud status the controller keeps per org
      uniworkModel: () => uniworkCloud().uniworkModel(),
    })
  }
  authCallbacks.start(routeAuthCallback)
  // UniWork document launch links (held since startup) route from here on
  uniworkDocs?.activate((route) => authCallbacks.startLaunch(route))
  // resource watchdog: a renderer that stays hot for minutes gets diagnostics
  // recorded and the user an offer to close the document (headless exports
  // are short-lived and unattended)
  if (headlessArgv.kind === 'none') {
    startRendererWatchdog({
      describe: (wc) => tabManager?.describeWebContents(wc.id) ?? describeDetached(wc.id),
      parentWindow: (wc) =>
        detachedWindowForWebContents(wc.id) ?? BrowserWindow.fromWebContents(wc) ?? shellWindow,
      closeDocument: async (wc) => {
        const id = tabManager?.tabIdForWebContents(wc.id)
        if (id && tabManager) await tabManager.closeTab(id)
        else (detachedWindowForWebContents(wc.id) ?? BrowserWindow.fromWebContents(wc))?.close()
      },
      t: (key, params) => tm(key, params),
    })
    // a document renderer that dies leaves a blank tab: say so, record what is
    // known, and offer to reopen the file or close the tab
    const taskLimitProbe = createTaskLimitProbe({
      platform: process.platform,
      readFile: (path) => readFileSync(path, 'utf8'),
      childPids: () =>
        app
          .getAppMetrics()
          .map((m) => m.pid)
          .filter((pid) => pid !== process.pid),
    })
    const taskLimit = (): ReturnType<typeof taskLimitProbe.check> => {
      const hit = taskLimitProbe.check()
      if (hit?.fresh)
        console.warn(
          `[shell] task limit reached: pids.max ${hit.limit}, pids.current ${hit.current}, ` +
            `${hit.refused} refused, in ${hit.cgroup}. The system refuses new threads and ` +
            'processes for the app until the limit is raised (cgroup pids.max / systemd TasksMax).',
        )
      return hit
    }
    // The refusal counters only tell anything against a recent reading: one taken
    // long ago would blame this loss for a refusal from any time since, of this
    // app or of a neighbour under the same limit.
    taskLimitProbe.sample()
    if (process.platform === 'linux')
      setInterval(() => taskLimitProbe.sample(), TASK_LIMIT_SAMPLE_MS).unref()
    app.on('child-process-gone', (_event, details) => {
      if (isUnexpectedGone(details.reason)) taskLimit()
    })
    app.on('render-process-gone', (_event, wc, details) => {
      const wcId = wc.id
      void handleRendererGone(wcId, details, {
        taskLimit,
        describe: (id) => tabManager?.describeWebContents(id) ?? describeDetached(id),
        record: (name, data) =>
          writeFile(join(app.getPath('userData'), name), JSON.stringify(data, null, 2)),
        ask: async (options) => {
          const shell = shellWindow && !shellWindow.isDestroyed() ? shellWindow : null
          const parent = detachedWindowForWebContents(wcId) ?? shell
          const box = { type: 'warning' as const, ...options }
          const { response } = parent
            ? await dialog.showMessageBox(parent, box)
            : await dialog.showMessageBox(box)
          return response
        },
        // the renderer is gone: there is nothing left to ask about unsaved changes
        closeTab: (id) => {
          const tabId = tabManager?.tabIdForWebContents(id)
          if (tabId) tabManager?.closeDeadTab(tabId)
          else closeDetachedViewNow(id)
        },
        reopen: (filePath) => {
          openDocumentPath(filePath)
        },
        reopenPath: (document) =>
          reopenPathFor(document, {
            originalOf: (filePath) => convertedDocumentFor(filePath)?.originalPath,
            isStaged: (filePath) => filePath.includes('genoffice-imports'),
            exists: existsSync,
          }),
        t: (key, params) => tm(key, params),
        metrics: () => ({
          app: app.getAppMetrics(),
          systemMemory: process.getSystemMemoryInfo(),
        }),
      })
    })
  }

  const launchUrl = pendingLaunchUrl
  pendingLaunchUrl = null
  const launchPaths = pendingLaunchPaths
  pendingLaunchPaths = []
  await openWithLastSession(launchPaths, launchUrl)
  for (const recoverAs of pendingUnsavedNewRecoveries()) void newSheetTab(recoverAs)

  startControlServer(
    app.getPath('userData'),
    controlHandler({
      reveal: revealShellWindow,
      openDocument: openDocumentPath,
      activateTab: (id) => {
        if (!activateDetached(id)) tabManager?.activateTab(id)
      },
      findTab: (path) => tabManager?.findTabByPath(path) ?? findDetachedTabByPath(path),
    }),
  ).then(
    (server) => {
      controlServer = server
    },
    (err: unknown) => console.warn('[control] not listening:', err),
  )

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createShellWindow()
      void openWithLastSession([], null)
    }
  })
})

let finishRestore: (() => void) | null = null

async function openWithLastSession(
  launch: readonly string[],
  launchUrl: string | null,
): Promise<void> {
  const persist = (update: Record<string, unknown>): boolean => {
    try {
      writeAppSettings(APP_SETTINGS_PATH(), update)
      return true
    } catch (err) {
      console.warn('[shell] could not persist the session restore state:', err)
      return false
    }
  }
  const { targets, restored } = beginLastSessionRestore(
    readAppSettings(APP_SETTINGS_PATH()),
    launch,
    lastSessionFilterDeps,
    persist,
  )
  await openLaunchSequence({
    targets,
    launchUrl,
    openPath: openDocumentPath,
    afterOpeningPaths: () => {
      if (!restored.length) return
      finishRestore = releaseLastSessionAfterLoad(
        restored.map((path) => webContentsForPath(path)?.webContents),
        () => {
          finishRestore = null
          persist({ [LAST_SESSION_ATTEMPTS_KEY]: undefined })
        },
      )
    },
    openUrl: openOfficeBridgeUrl,
    openHomeTab: () => tabManager?.openHomeTab(),
  })
}

app.on('window-all-closed', () => {
  // A headless export destroys its hidden window between documents; only
  // runHeadlessExportEntry decides when that run is over.
  if (headlessArgv.kind !== 'none') return
  if (process.platform !== 'darwin') app.quit()
})

/** set by before-quit, cleared when a close prompt vetoes the quit: lets the shell close guard resume a quit its async prompt path cancelled */
let appQuitInFlight = false
const installOnQuit = createInstallOnQuit(() => app.quit())
function clearQuitInFlight(): void {
  appQuitInFlight = false
  installOnQuit.callOff()
  sessionSnapshot.onQuitVetoed()
}
setDetachedQuitVetoedListener(clearQuitInFlight)
setDetachedClosedListener(() => {
  // The close prompt of a detached window cancelled the quit it belongs to. Elsewhere the
  // last window to go quits the app; on macOS it does not
  if (appQuitInFlight && process.platform === 'darwin') app.quit()
})
app.on('before-quit', () => {
  appQuitInFlight = true
  finishRestore?.()
  const detached = captureDetachedQuitPaths()
  sessionSnapshot.onBeforeQuit(tabManager ? tabManager.openFilePaths() : null, detached(), detached)
  // No close prompt may fall through to "Save" during shutdown
  markSheetsShuttingDown()
  killAllPdfConvertJobs()
  // release the MCP port synchronously (macOS keeps the process alive after
  // the last window closes, so window-all-closed is not enough)
  stopMcpSync()
})

// after every window has closed with no veto, so a cancelled close prompt
// never released the lock. Token is still valid: stopUniworkAccount is after
// the bounded release on the second pass.
app.on('will-quit', (event) => {
  // not in before-quit: Save in a workbook's close prompt needs the engine. And before the
  // installer starts: it replaces the engine's file
  stopSheetsSidecar()
  if (beginEditLockWillQuit(uniworkDocs?.service.hasEditLocksToRelease() ?? false) === 'hold') {
    event.preventDefault()
    void finishEditLockWillQuit(
      (capMs) => uniworkDocs?.service.releaseAllEditLocks(capMs) ?? Promise.resolve(),
    ).then(() => quitAgainAfterWillQuit(() => app.quit()))
    return
  }
  // every window closed and the locks went back: now the installer may start. It quits the app
  // again, and that quit goes on below
  const install = installOnQuit.take()
  if (install) {
    event.preventDefault()
    quitAgainAfterWillQuit(install)
    return
  }
  sessionSnapshot.onQuitCommitted()
  // UNI-1993: the decrypted copies of the opened source files must not outlive the app. Here and
  // not in before-quit: a close prompt can still veto the quit, and the tabs would then
  // lose their files and read as plain local documents
  uniworkDocs?.service.disposeSourceViews()
  // The same for the legacy converter: its opener and queue cannot be reopened, and the converted
  // tabs read their backing files. The opener first: it aborts its own pending conversions and
  // refuses new staging, so nothing new starts after the running jobs are killed
  legacyOpener.dispose()
  cloudLegacyConverter.dispose()
  // Reject queued conversions and refuse new ones before the running soffice trees are killed
  disposeLegacyConverter()
  killAllActiveLegacyConversions()
  // UNI-2068: a zip download in flight is abandoned; its temp file must not outlive the app
  uniworkDocs?.disposeZipDownloads()
  stopUniworkAccount()
  fileIndexer?.stop()
  fileIndexStore?.close()
  for (const watcher of folderWatchers.values()) watcher.close()
  controlServer?.close()
  // a second instance that lost the lock quits too; it must not delete the running editor's list
  if (ownsOpenDocumentsRegistry) clearOpenDocuments(OPEN_DOCUMENTS_PATH())
})
