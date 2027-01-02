export {
  EXCLUDED_FOLDERS_KEY,
  configuredExcludedFolders,
  isUnderExcludedFolder,
  normalizeExcludedFolders,
  readExcludedFolders,
} from './excluded-folders'
export {
  buildContextMenuItems,
  contextMenuLabels,
  installContextMenu,
  setContextMenuInterceptor,
  VIEW_IMAGE_CHANNEL,
  type ContextMenuInterceptor,
  type ContextMenuItem,
  type ContextMenuLabels,
} from './context-menu'
export {
  decodeDataUrl,
  isSavableImageUrl,
  saveImageFromUrl,
  suggestImageFileName,
  type SaveImageResult,
} from './save-image'
export {
  aboutMenuItem,
  appMenuLabels,
  appMenuTemplate,
  checkUpdatesMenuItem,
  editMenuTemplate,
  helpMenuTemplate,
  setSettingsInvoker,
  setUpdateCheckInvoker,
  settingsMenuItem,
  toggleDevToolsItem,
  viewMenuTemplate,
  windowMenuTemplate,
  type AppMenuLabels,
  type ViewMenuOptions,
} from './app-menu'
export {
  saveAsSuggestion,
  showOpenDialogWithMemory,
  showSaveDialogWithMemory,
} from './dialog-memory'
export {
  DEFAULT_SAVE_DIR_KEY,
  configuredDefaultSaveDir,
  isUsableSaveDir,
  mkdirDirs,
  peekDefaultSaveDir,
  readDefaultSaveDirSetting,
  resolveDefaultSaveDir,
  uniquePathIn,
  type PathProvider,
} from './default-save-dir'
export {
  decryptOoxml,
  encryptOoxml,
  isCfbFile,
  isEncryptedOoxml,
  OoxmlDecryptError,
  type OoxmlDecryptFailReason,
} from './ooxml-encryption'
export {
  rememberUserFiles,
  viewHasFile,
  canReadAttachment,
  observeStandaloneUserFiles,
} from './path-grants'
export { installNavigationGuard } from './navigation-guard'
export {
  decodeChunks,
  decodeChunksUtf8,
  decodeCommandOutput,
  decodeUtf8,
  windowsOemCodePage,
  type DecodeCommandOptions,
} from './console-output'
export {
  DROP_OPEN_CHANNEL,
  USER_FILE_PATHS_SEEN_CHANNEL,
  seenFilePaths,
  droppableFilePaths,
  installDropOpenBridge,
  KNOWN_UNSUPPORTED_DOC_RE,
  OPENABLE_DOC_RE,
  partitionDropPayload,
} from './drop-open'
export {
  convertedDocumentFor,
  assertModernSaveTarget,
  MAX_LEGACY_INPUT_BYTES,
  forgetConvertedDocument,
  registerConvertedDocument,
  type ConvertedDocumentInfo,
} from './converted-documents'
export { safeExternalUrl, type SafeExternalUrlOptions } from './safe-external-url'
export {
  fetchWithSsrfGuard,
  isBlockedAddress,
  isFakeIpDnsArtifact,
  isSafeRemoteUrl,
  type FetchWithSsrfGuardOptions,
} from './safe-remote-url'
export {
  MAX_REMOTE_IMAGE_BYTES,
  ResponseTooLargeError,
  fetchRemoteImage,
  readBodyCapped,
  remoteImageHeaders,
} from './remote-image'
export { GENERATED_IMAGE_DIR, readGeneratedImage, storeGeneratedImage } from './generated-images'
export {
  buildPrintableHtml,
  printHtmlToPdf,
  sanitizePrintableBody,
  type PrintableHtml,
  type PrintWindow,
} from './print-html-pdf'
export {
  isHeadlessMode,
  isHiddenExport,
  isHiddenExportPath,
  setHeadlessMode,
  setHiddenExport,
  setHiddenExportPath,
} from './headless-mode'
export {
  HEADLESS_EXIT,
  HEADLESS_EXPORT_FLAG,
  HEADLESS_SUPPORTED_EXTENSIONS,
  HEADLESS_TARGETS,
  formatHeadlessEnvelope,
  headlessExitCode,
  headlessModuleFor,
  headlessSummary,
  parseHeadlessExportArgv,
  type HeadlessArgvParse,
  type HeadlessExitCode,
  type HeadlessExportFormat,
  type HeadlessExportModule,
  type HeadlessExportOutcome,
  type HeadlessExportRequest,
  type HeadlessExportTarget,
} from './headless-export'
export {
  RENDERER_SCHEME,
  DOCX_MEDIA_SCHEME_PRIVILEGE,
  SLIDE_MEDIA_SCHEME_PRIVILEGE,
  RENDERER_SCHEME_PRIVILEGE,
  rendererUrl,
  resolveRendererFile,
  type RendererHost,
} from './renderer-scheme'
export { installRendererProtocol, registerRendererScheme } from './renderer-protocol'
export { atomicWriteFile, writeJsonAtomic } from './atomic-write'
export {
  PRINT_READY_SCRIPT,
  printHtmlDocument,
  type PrintDialogOutcome,
  type PrintDialogWindow,
  type PrintDocumentOptions,
} from './print-window'
export { abortOnDestroyed, type DestroyableSender } from './abort-on-destroyed'
export { createUniworkCommentsApi, installUniworkCommentsBridge } from './comments-bridge'
export { unwrapCommentsReply } from './comments-reply'
export {
  COMMENTS_BRIDGE_KEY,
  COMMENTS_CHANNELS,
  isCommentId,
  parseCommentsAnchorsInput,
  parseCommentsCreateInput,
  parseCommentsIdInput,
  parseCommentsListInput,
  parseCommentsReveal,
  parseCommentsUpdateInput,
  parseMentionsSearchInput,
  readCommentsPath,
  type CommentKind,
  type CommentsAnchorsInput,
  type CommentsCreateInput,
  type CommentsDocRef,
  type CommentsIdInput,
  type CommentsListInput,
  type CommentsReply,
  type CommentsRevealPayload,
  type CommentsUpdateInput,
  type MentionsSearchInput,
  type UniworkCommentsApi,
} from './comments-ipc'
export {
  COMMENTS_POLL_INTERVAL_MS,
  commentsPollActive,
  createCommentsPoll,
  type CommentsPoll,
  type CommentsPollDeps,
  type CommentsPollFetch,
  type CommentsPollState,
} from './comments-poll'
export { newerCopyMtime } from './recovery-copy'
export { RecoveryClearEpochs, recoveryEpochKey, type RecoveryWriteTicket } from './recovery-epochs'
export {
  PDF_DEFAULT_ZOOM_KEY,
  PDF_DEFAULT_ZOOMS,
  readPdfDefaultZoom,
  sanitizePdfDefaultZoom,
  writePdfDefaultZoom,
  type PdfDefaultZoom,
} from './pdf-zoom-prefs'

export { tileWindows } from './window-tiles'

export { createEditorAttachments, ATTACHMENT_IMAGE_MAX_BYTES } from './editor-attachments'

export {
  captureScreenSource,
  listScreenSources,
  type ScreenCapture,
  type ScreenSource,
  type ScreenSourcesList,
} from './screen-capture'
export { paintThemeSurfaceWhileLoading, themeSurface } from './view-background'
