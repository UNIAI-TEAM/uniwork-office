export { useAttachmentPreviews } from './attachment-previews'
export { isWriteRefused, shortFileError } from './file-error'
export { SAVE_REFUSED_LABELS } from './strings-save-refused'
export { svgToCanvas } from './svg-to-canvas'
export { MindMapCard } from './MindMapCard'
export { AiPanelSideButton } from './AiPanelSideButton'
export { useAccountCut, useDropOnAccountChange } from './use-drop-on-account-change'
export { useSendLeftBehind, type PendingSend } from './use-send-left-behind'
export { useTimedNotice } from './use-timed-notice'
export { clearSentText, withoutSentFiles } from './clear-sent-text'
export { useCloudSignedIn } from './use-cloud-signed-in'
export { useUniworkCloudStatus } from './use-uniwork-cloud-status'
export {
  belowDraft,
  handedQuestions,
  useHandedFor,
  useHandedLine,
  discardHanded,
  leaveHanded,
  handedForPath,
  stillHanded,
  useHandedQuestion,
  type HandedDocument,
  type HandedQuestions,
  type HandedTake,
} from './use-handed-question'
export { useImageGenerationOffered } from './use-image-generation-offered'
export { AiComposer } from './AiComposer'
export { MindBox, MindPlusGlyph, MindSend, MindTrackGlyph } from './mind-box/MindBox'
export { MindRibbonButton, type MindRibbonButtonProps } from './mind-ribbon/MindRibbonButton'
export {
  AiAskBox,
  aiAskPosition,
  aiAskStartsRtl,
  type AiAskAction,
  type AiAskAnchor,
  type AiAskBoxProps,
} from './AiAskBox'
export { AiAskIcon, type AiAskIconName } from './ai-ask-icons'
export {
  useSkillAttachments,
  SkillAttachmentDraft,
  SkillAttachmentMenu,
  type PreparedSkillMessage,
} from './skill-attachments'
export { EditQueueView, type EditQueueActions } from './EditQueueView'
export { AiQueueStrip } from './AiQueueStrip'
export {
  useChatRunQueue,
  type ChatRunEnding,
  type ChatQueueHold,
  type ChatRunQueue,
  type QueuedChatMessage,
} from './chat-run-queue'
export { AI_QUEUE_LABELS, type AiQueueStripLabels } from './strings-ai-queue'
export { AI_SKILLS_LABELS, type AiSkillsLabels } from './strings-ai-skills'
export {
  AiSkillsMenu,
  AiSkillChips,
  MAX_ATTACHED_SKILLS,
  type AiSkillsMenuEntry,
} from './AiSkillsMenu'
export { AiUsageChip, addTokenUsage, formatTokenCount, type AiTokenUsageView } from './AiUsageChip'
export { AI_USAGE_LABELS, type AiUsageLabels } from './strings-ai-usage'
export { AiScopeQuote, storedScopeQuote, type AiScopeQuoteData } from './AiScopeQuote'
export {
  AI_CUSTOM_FONT_MAX_PX,
  AI_CUSTOM_FONT_MIN_PX,
  AI_FONT_BASE_PX,
  AI_FONT_SIZES,
  DEFAULT_AI_PANEL_PREFS,
  aiPanelFontPx,
  clampAiCustomFontSize,
  isAiFontSize,
  normalizeAiPanelPrefs,
  type AiFontSize,
  type AiPanelPrefs,
  type AiPanelSide,
} from './ai-panel-prefs'
export {
  applyAiPanelPrefs,
  aiPanelInitiallyOpen,
  rememberAiPanelOpen,
  useAiPanelPrefs,
  useAiSidebarEnabled,
  aiPanelWidthAtPointer,
} from './ai-panel-prefs-store'
export {
  ColorPicker,
  ColorPickerThemeContext,
  THEME_COLORS,
  THEME_COLOR_SHADES,
  STANDARD_COLORS,
  type ColorPickerProps,
  type ColorPickerStrings,
  type ColorSwatch,
  type ThemeColorPick,
  type ThemePaletteCell,
} from './color-picker'
export { installScreenTips } from './screentip'
export {
  SentAttachments,
  truncateCardName,
  formatAttachmentSize,
  AttachmentCardIcon,
  fileImageIcon,
  type AiAttachmentLike,
} from './ai-attachments'
export {
  AI_PANEL_WIDTH_DEFAULT,
  clampAiPanelWidth,
  loadAiPanelWidth,
  saveAiPanelWidth,
} from './ai-panel-width'
export {
  installPopoverDismiss,
  pushEscapeLayer,
  useDismissablePopover,
  useEscapeLayer,
  useEscapeToClose,
  type PopoverDismissOptions,
} from './popover-dismiss'
export { Dropdown, type DropdownOption } from './dropdown'
export { PaneResizer, usePaneWidth } from './pane-resizer'
export {
  FindPanel,
  type FindFocusRequest,
  type FindPanelStrings,
  stepFindMatch,
  type FindTarget,
} from './find-panel'
export { findInText, foldCase, isWordChar, type FindOptions } from './find-text'
export {
  useRibbonCollapse,
  RibbonCollapseButton,
  RibbonExpandButton,
  isRibbonCompactShortcut,
  isRibbonToggleShortcut,
  readRibbonCollapsed,
  readRibbonDensity,
  mountRibbonOverflowCue,
  ribbonOverflowOf,
  RIBBON_COMPACT_SHORTCUT,
  RIBBON_TOGGLE_SHORTCUT,
  type RibbonCollapse,
  type RibbonCollapseLabels,
  type RibbonCollapseOptions,
  type RibbonDensity,
  type RibbonOverflow,
  type RibbonScrollMetrics,
} from './ribbon-collapse'
export { AiTypingIndicator } from './AiTypingIndicator'
export { IconSend, IconStop, type IconProps } from './icons'
export { UniAiMark } from './UniAiMark'
export { Markdown, type MarkdownInlineToken, type MarkdownNav } from './Markdown'
export { isSymbolFontFamily } from './symbol-fonts'
export {
  BUILTIN_FONT_FAMILIES,
  fontFamiliesFor,
  partitionFontFamilies,
  systemFamiliesBesidesCandidates,
} from './font-list'
export {
  WORDART_PRESETS,
  wordArtSolidColor,
  wordArtStrokePx,
  type WordArtPreset,
} from './wordart-presets'
export {
  SHAPE_GALLERY_GROUPS,
  ShapePreview,
  shapeClipCss,
  shapePreviewBox,
  shapePreviewPath,
  type ShapeGalleryGroup,
  type ShapeGalleryShape,
} from './shape-gallery'
export {
  CropDialog,
  CutoutDialog,
  cropEdgeArrowDelta,
  cropEdgeValue,
  cropImagePng,
  cropImageDataUrl,
  fitCropPreview,
  useCutoutPreview,
  useCropPreview,
  DEFAULT_CUTOUT_TOLERANCE,
  nudgeCropEdge,
  CROP_EDGES,
  CROP_EDGE_STEP,
  CROP_EDGE_STEP_COARSE,
  type CropEdge,
  type CropFractions,
  type ImageDialogLabels,
} from './image-dialogs'
export { CROP_EDGE_LABELS } from './strings-crop-edges'
export {
  aiUniworkStrings,
  aiUniworkText,
  isUniworkRefusalErrorKey,
  uniworkErrorForEntry,
  type AiUniworkStringKey,
} from './strings-ai-uniwork'
export { AiErrorAction, type AiErrorActionProps } from './AiErrorAction'
export { AiSaveDraftCard, type AiSaveDraftCardProps } from './AiSaveDraftCard'
export { AI_SAVE_DRAFT_LABELS, type AiSaveDraftLabels } from './strings-ai-save-draft'
export { ImageViewer, type ImageViewerLabels } from './image-viewer'
export { focusableIn, trapTab, useModalKeys } from './modal-keys'
export {
  OVERLAY_DOCK_MAX_PX,
  overlayDockQuery,
  shouldCloseOnEscape,
  shouldFocusComposer,
  useMediaMatch,
  useOverlayDock,
  type OverlayDockOptions,
} from './use-overlay-dock'
export {
  removeBackground,
  sampleBackgroundColors,
  type CutoutResult,
  type PixelImage,
  type RGB,
} from './cutout'
export {
  SUBJECT_TOLERANCE,
  cutoutGuard,
  cutoutGuardOf,
  shownPixels,
  type CutoutCounts,
  type CutoutGuard,
  type CutoutJudge,
  type CutoutPicture,
} from './cutout-guard'
export {
  encodeAutoSaveOverride,
  isAutoSaveDefault,
  NO_AUTO_SAVE_DEFAULT,
  resolveAutoSave,
  useAutoSavePref,
  type AutoSaveDefault,
  type AutoSaveDefaultApi,
} from './auto-save-pref'
export {
  createCapabilityReader,
  type CapabilityObject,
  type CapabilityReader,
} from './capabilities'
export {
  NOTCH,
  clampZoom,
  createWheelPager,
  createZoomWheelClassifier,
  notchStep,
  type ZoomWheelIntent,
} from './wheel-zoom'
export { AiModelPicker, type AiModelChoice, type AiModelPickerBridge } from './AiModelPicker'
export { setAiModelNeedHint, useAiModelNeedAction, useAiModelNeedHint } from './ai-model-need'
export { ProviderLogo } from './provider-logos'
export { useRedactLabelField } from './use-redact-label'
export type { RedactLabelField } from './use-redact-label'
export { defaultRedactLabel } from './redact-default-label'
export { RedactDialog, type RedactDialogProps, type RedactDialogText } from './RedactDialog'
export { REDACT_LABELS } from './strings-redact'
export { type AiComposerProps } from './AiComposer'
export {
  UNIWORK_ACK_STORAGE_KEY,
  UniworkComposerNote,
  UniworkDisclosure,
  UniworkDisclosureShort,
  ack,
  clearUniworkAcks,
  createUniworkSendGate,
  isAcked,
  isComposerPopupOpen,
  resolveComposerNoteText,
  serializeUniworkAckKey,
  subscribeUniworkAck,
  useUniworkBinding,
  useUniworkDisclosureAck,
  useUniworkNotice,
  useUniworkSendGate,
  UNIWORK_NOTICE_WAIT_MS,
  uniworkNotice,
  type UniworkBindingApi,
  type UniworkDocumentOrg,
  type UniworkSubject,
  type UniworkNotice,
  type UniworkNoticeFacts,
  type UniworkNoticeStatus,
  type AiComposerUniworkDisclosureConfig,
  type AiComposerUniworkProps,
  type UniworkAckKey,
  type UniworkComposerNoteProps,
  type UniworkDisclosureProps,
  type UniworkDisclosureShortProps,
  type UniworkDisclosureVariant,
  type UniworkPermit,
  type UniworkSendGate,
} from './ai-uniwork-composer'
export {
  composerNoteFor,
  type ComposerNote,
  type ComposerNoteAction,
  type ComposerNoteInput,
  type ComposerNoteKey,
  type ComposerNoteKind,
} from '@genoffice/ai-provider/browser'
export type {
  AiModelPickerCloudCredits,
  AiModelPickerCloudState,
  AiModelPickerCloudStatus,
} from './AiModelPicker'
export * from './ask-uni'
export * from './mind-document'
export {
  askUniStrings as askUniUiStrings,
  askUniText,
  type AskUniStringKey,
} from './strings-ask-uni'
export {
  mindDocumentStrings,
  mindExcerpt,
  mindText,
  type MindStringKey,
} from './strings-mind-document'
export { useScrollWindow } from './scroll-window'
export { createImeEnterGuard, useImeEnterGuard, type ImeEnterGuard } from './ime-enter'

export { StepIcon } from './StepIcon'
export { AiWorkGroup } from './AiWorkGroup'
export { ClarifyCard } from './ClarifyCard'
export { IS_MAC_PLATFORM, isCommandKey } from './command-key'

// dialog shell and the fields of the restyled dialogs
export { installDialogDrag } from './dialog-drag'
export { ColorDropdown } from './color-dropdown'
export { SpinField, stepOnGrid, type StepDirection } from './spin-field'
export { NumberSpin } from './number-spin'
export { dialogTitle, fieldLabel } from './dialog-labels'
export { rangeAt } from './range-at'
export { InkPenBarrel, InkPenMenuIcon, type InkPenGlyphKind } from './ink-pen-barrel'
export { InkPenProperties, InkPenRule } from './ink-pen-props'
export { PENCIL_GRAIN_ALPHA, pencilGrain } from './ink-grain'
