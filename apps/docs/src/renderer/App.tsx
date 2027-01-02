import {
  fieldContextOf,
  fieldPagesOf,
  displayHfReferences,
  hasHfReferences,
} from './editor/field-context'
import {
  gridlinesCss,
  setActiveDrawingGrid,
  setSnapsToGrid,
  setSnapsToObjects,
  showPageGrids,
  snapsToGrid,
  snapsToObjects,
} from './editor/drawing-grid'
import { DrawingGridDialog } from './components/DrawingGridDialog'
import { setGroupFileBlocks } from './editor/object-group'
import { updateStoryNumbering } from './editor/story-fields'
import { noteAreaPx, noteColumnLayout, noteColumnWidth, noteCutOf, noteLines } from './note-columns'
import { NotePageSettle } from './note-page-settle'
import {
  footnotesRestartPerPage,
  setFootnotePages,
  setNoteProps,
  sectionNotePropsOf,
} from './note-format'
import { renumber } from './ai/note-ops'
import { permRegionsAllow } from './editor/perm-regions'
import { combineWithFile } from './combine-actions'
import { pictureReplacement, selectSubEditorPicture } from './editor/picture-bytes'
import { readClipboardPayload } from './editor/paste-actions'
import { readImageDataUrl } from './editor/persistable-image'
import { FloatWatch } from './editor/float-watch'
import { allSelectedRanges, multiSelectRanges } from './editor/multi-select'
import { StoryFontPicker } from './components/StoryFontPicker'
import { loadStoryFace, saveStoryFace, storyFaceRule } from './story-font'
import { storyEscLeavesView } from './editor/story-view'
import { scriptFontHtml } from './editor/script-fonts'
import { carryDocSeen } from './ai/tools'
import { DOC_CSS_COMMITTED_EVENT, WRAP_WIDTHS_COMMITTED_EVENT } from './editor/cjk-punct-shrink'
import { runWhenInputIdle } from './input-idle'
import { justifyShrinkPluginKey } from './editor/justify-shrink'
import { flushDeferredMeasures } from './editor/settled-measure'
import { setPaperBox } from './editor/paper-box'
import { tabReflowMeta } from './editor/decoration-extensions'
import { deletedAnything, touchesNode, touchedText } from './editor/touched-blocks'
import {
  lazy,
  Suspense,
  useCallback,
  useSyncExternalStore,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import type { CSSProperties, Dispatch, MouseEvent as ReactMouseEvent, SetStateAction } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { handleDocsControl, type ControlRequest } from './control'
import { useClearStatusOnLangChange } from './status-line'
import { DOMParser as PmDOMParser, type Node as PmNode, Slice as PmSlice } from '@tiptap/pm/model'
import { NodeSelection, TextSelection, type Command, type Transaction } from '@tiptap/pm/state'
import {
  Dropdown,
  ImageViewer,
  aiPanelInitiallyOpen,
  rememberAiPanelOpen,
  createZoomWheelClassifier,
  useAutoSavePref,
  useImageGenerationOffered,
  useAiSidebarEnabled,
  useAccountCut,
  useHandedFor,
  useHandedLine,
  discardHanded,
  handedForPath,
  stillHanded,
} from '@genoffice/ui'
import { onSelectedParagraphs, onSelectedText } from './editor/multi-select'
import { isModalOpen } from './modal-open'
import {
  commentAnchors,
  commentIdsAt,
  observeCommentHistory,
  canCommentAt,
  wordRangeAtCaret,
} from './editor/comments'
import {
  beginRespellKick,
  requestRespellKick,
  spellingEditInFlight,
} from './editor/respell-kick-gate'
import {
  setFieldInstr,
  toggleAllFieldCodes,
  updateInlineFields,
  type FieldRange,
} from './editor/field-codes'
import { inlineFieldValue } from './editor/field-value'
import { linkTarget } from './editor/link-actions'
import {
  pictureLinkUnder,
  setStripPictureLinkSource,
  type PictureLinkTarget,
} from './editor/picture-link'
import {
  saveDrawingGridDefault,
  saveFontDefault,
  saveDesignDefault,
  savePageDefault,
  saveParagraphDefault,
} from './design-default'
import { FieldDialog } from './components/FieldDialog'
import { formatFieldText, formatSwitchOf, numericPictureOf } from './editor/field-switches'
import { markdownPasteHtml } from './editor/markdown-paste'
import { pasteHiddenAsText, refusePasteInPlace } from './editor/paste-hidden'
import { pasteTextSlice, singleCellPasteText } from './editor/paste-text'
import { pastedRunPictureAttrs } from './editor/run-picture-clipboard'
import {
  imageFilesFromDataTransfer,
  insertImageFilesAtCoords,
  isImageFileDrag,
} from './editor/image-drop'
import { fitPastedPictures, pictureFitWidthPx } from './editor/insert-picture'
import {
  caretFontSlots,
  fillMissingRunFonts,
  isForeignPasteHtml,
  pushDownWebInlineStyles,
} from './editor/paste-web-html'
import {
  beginForeignPaste,
  caretParaFormat,
  caretStyleMark,
  consumeForeignPaste,
  defaultPasteMode,
  lastForeignPasteMode,
  mergeFormattingFragment,
  stashPastePayload,
  takeTextReroute,
} from './editor/paste-options'
import { PasteOptionsChip } from './components/PasteOptionsChip'
import { ChartDataPopover } from './components/ChartDataPopover'
import {
  type DrawingGrid,
  BLANK_BULLET_NUM_ID,
  BLANK_ORDERED_NUM_ID,
  DEFAULT_SECTION,
  applyPageNumType,
  customLevelFromNumberingLevel,
  applySectionSettings,
  applySectionStartType,
  applyTitlePg,
  verifyProtectionPassword,
  type Block,
  type CommentInfo,
  type CustomNumberingLevel,
  type NumberingDef,
  type DocProtection,
  type WriteProtection,
  mergeFieldName,
  nextNoteId,
  placeholderText,
  type HeaderFooter,
  type HfPictureEdit,
  type HfImage,
  type NoteInfo,
  type NoteSeparator,
  type TextboxDisplay,
  type ParsedDocFull,
  type SectionInfo,
  type SectionSettings,
  type SourceInfo,
  pendingHeadingLevel,
  pictureWatermarkPreviewImage,
  textWatermarkPreviewImage,
  previewFontSettings,
  readDocxStylesXml,
  readDocxThemeFormat,
  builtInTableStyle,
  BUILT_IN_TABLE_NORMAL_XML,
  builtInQuickStyleUpsert,
  styleSetXmlOf,
  type StyleInfo,
  type StyleUpsert,
  type DefaultFonts,
  type ThemeColors,
  type ThemeFonts,
  type ThemeFormat,
  type ThemeFileTheme,
  readDocxThemeFile,
  type PictureWatermarkSpec,
  type Watermark,
  type WatermarkSpec,
  type CommentImage,
} from '@genoffice/docx-engine'
import type {
  AiDocContent,
  AiSettings,
  MenuCommand,
  MergeDataSource,
  OpenDocxResult,
} from '../shared/ipc'
import { defaultAiSettings } from '@genoffice/ai-provider/browser'
import {
  buildMailMergeFiles,
  fieldInsertedLabel,
  mergeWrittenLabel,
  mergeWriteWarning,
  type MailMergeRequest,
  type MailMergeResponse,
} from './mail-merge/output'
import { ZoteroDocumentController } from './zotero/controller'
import { citeFromZotero, hasZoteroFields } from './zotero/quick-cite'
import type { AiHfSlot, AiHfState } from './ai/protocol'
import {
  loadZoteroAutoRefresh,
  saveZoteroAutoRefresh,
  shouldAutoRefresh,
} from './zotero/auto-refresh'
import { AiDockPanel } from './ai/AiDockPanel'
import { AI_REVISION_AUTHOR } from './ai/AiPanel'
import { useMindHost } from './ai/use-mind-host'
import { aiProtectionOf } from './ai/docs-skill'
import type { AiCommentsAccess, AiDocExtras, AiHeaderFooterAccess } from './ai/tools'
import { createAiSideState, type AiSideSlice, type AiSideState } from './ai/run-snapshot'
import {
  AI_RUN_DONE_EVENT,
  AI_SAVE_OFFER_EVENT,
  type AiRunDoneDetail,
  type AiSaveOfferDetail,
} from './ai/save-offer'
import type { AiStyleInfo } from './ai/style-ops'
import { applyResolvedPageSetup, describeSection, type AiPageSetupAccess } from './ai/page-setup'
import {
  dropRemovedPendingSections,
  patchPendingSectPr,
  pendingSectionAt,
  rewritePendingSectPrs,
  sectionIndexAtBlock,
  sectionBlockRanges,
} from './ai/pending-sections'
import { protectedNoteMarkBlock, type AiNotesAccess } from './ai/note-ops'
import { applyHfText, hfBlankPara, hfModelText, hfTextFromModel } from './editor/hf-text'
import {
  insertHfField,
  insertHfInstrField,
  insertHfPicture,
  hfUnstatedSpacingOf,
  mountHfEditor,
  type HfEditorHandle,
} from './editor/hf-editor'
import type { HfAction, HfEditingInfo } from './components/ribbon-hf-tab'
import { LinksDialog, type HfLinkHost, type PartLinkHost } from './components/LinksDialog'
import type { InsertFileNotes } from './editor/insert-file'
import { noteFieldLinks, partFieldLink } from './editor/link-fields'
import {
  hfCommitTarget,
  hfLinked,
  hfPictureLinkRows,
  hfFieldLinkRows,
  withHfFieldLink,
  hfShownValues,
  hfTextCommit,
  ownHf,
  resolveHf,
  withHfEdit,
  withHfLink,
  withHfPictureEdit,
  withHfPictureHyperlink,
  withHfPictureLink,
  type HfSectionState,
} from './hf-sections'
import {
  hfPictureAt,
  hfPictureFollowedAt,
  hfPictureTargetOf,
  installHfFloatEdit,
  tagHfFloatEl,
  type HfFloatPick,
} from './editor/hf-float-edit'
import { HF_MARGIN_SKIP, hfBandAt, pageMarginBands } from './editor/hf-margin-hit'
import { PhoneticGuideDialog } from './components/PhoneticGuideDialog'
import { applyRuby, rubyTargetOf, type RubyTarget } from './editor/phonetic-guide'
import { loadBuiltInQuickStyleInfos } from './editor/built-in-quick-style-infos'
import { loadBuiltInTableStyleInfos } from './editor/built-in-table-style-infos'
import { hfFooterLine, hfLayoutResolved, hfPhantomSpec, hfWithPhantom } from './hf-phantom'
import { NoteMeasures } from './editor/note-measures'
import {
  firstPageNoOf,
  hfPageBodyObstacles,
  hfVariantHeightsPx,
  sectionHfHeights,
} from './hf-heights'
import {
  makeGapNotesEl,
  measureNoteDom,
  noteContentOf,
  noteRowMetrics,
  type NoteView,
} from './editor/note-dom'
import { AiAskPopover } from './components/AiAskPopover'
import { cap, isReadOnlyProfile, isWebFrame } from './capabilities'
import { installReadModeEscape } from './read-mode-escape'
import { isNarrowViewport, widthFitZoom } from './narrow-viewport'
import { EDIT_QUEUE_MAX, selectionForAnchor, type DocsEditQueueItem } from './ai/edit-queue'
import { addQueueAnchor, clearQueueAnchors, removeQueueAnchors } from './editor/ai-queue-anchors'
import {
  countWords,
  documentTextForWordCount,
  listLabelText,
  selectedWordCount,
  textStats,
  wordTotals,
} from './word-count'
import { CommentsPanel } from './components/CommentsPanel'
import { ServerCommentsHost, type ServerCommentsHandle } from './server-comments/ServerCommentsHost'
import { useServerMode } from './server-comments/mode'
import { paraIdResolver } from './server-comments/para-id'
import { EquationModal, type MathEditTarget } from './components/EquationModal'
import { HeaderFooterArea } from './components/HeaderFooterArea'
import { PageFootnotes, PageEndnotes, type LastPageNotes } from './components/PageNoteAreas'
import { noteMarkText, type NoteKind } from './note-format'
import { PaginationPreview } from './components/PaginationPreview'
import { imageParaPaginationMeta, paraPaginationMeta, tableWidowOff } from './editor/para-flags'
import {
  comparePlanToBlocks,
  planByElement,
  planDiffHistogram,
  planPropsOf,
  type PlanOf,
  type PlanDiff,
} from './pagination-plan'
import { PrintDialog } from './components/PrintDialog'
import {
  hfVariantOf,
  hfVariantReservedPx,
  bumpLineSampleFontEpoch,
  carryStreamedSamples,
  endnotesAnchorY,
  createLineRectsCache,
  anchorElement,
  lineStartAnchor,
  liveSections,
  nextLineAnchor,
  measureBlocks,
  alignJoinedParagraphs,
  docGridPitchPt,
  type LineAnchor,
  hfPartWidthPx,
  headingPagesOf,
  pageCutSignature,
  pageLeadsOf,
  applyGapLedger,
  cutsAsDrawn,
  pagePaperEdges,
  pageReaderShadow,
  type FlowCarry,
  LEAD_ROW_TOL_PX,
  outerTableRows,
  type PageCut,
  pageNumbers,
  type SliceOutputs,
  tableRowFlags,
  type BlockBox,
  type BlockMeta,
  type PageNoteItem,
  pageAt,
  noteCarryAt,
  pageOfY,
  singleCutCell,
  splitRowAnchors,
  splitRowEdges,
  rowCellCutsAt,
  columnLayoutSpecs,
  widthPassGate,
  wrapKeys,
  changedWrapBlocks,
  newWidthPassState,
  resetWidthPassHistory,
  vAlignShiftSpecs,
  verticalTextSpecs,
  blockInlineExtraPx,
  sectionVertical,
  sectionPageStartSpecs,
  wrapWidthSig,
  sectionTopMarginSpecs,
  sectionWidthSpecs,
  mirrorMarginSpecs,
  paperWidthPx,
  pageLeftPx,
  sectionGridPitchPt,
  sectionGridPitchSpecs,
  docCharSpacePt,
  sectionCharSpaceSpecs,
  singleByteCharSpacePt,
  type ColumnBlockPlacement,
  canvasColumnMode,
  readModeColumnFlow,
  sectionColumns,
  sectionGeoms,
  sectionPageBox,
  canvasContentTopPx,
  effectiveTopPx,
  bodyBottomPx,
  effectiveBottomPx,
  singleVariantGeomOf,
  formatPageNumber,
  sectionPageCounts,
  visiblePageCount,
  type SectionGeom,
  type SectionHfHeights,
  isResumePage,
  type PageSlice,
  type PassResume,
  blockGapRects,
} from './pagination'
import { prepareFlow, sliceFlow, type PassContext } from './pagination-pass'
import {
  GAP_BAND,
  alignGapHfStrips,
  alignTableGapFills,
  clearFloatShifts,
  floatFlowChangedMeta,
  insideFloatTable,
  setFloatVShifts,
  floatCarriesOf,
  floatShiftsOf,
  setOversizeClips,
  setPageGaps,
  gapWidgetTops,
  stampGapFlowTops,
  droppedLeadSpacePx,
  canvasZoomOf,
  rowFillsSig,
  setRowFills,
  syncAnchorBands,
  syncCutOverlays,
  syncNestedTableGaps,
  nestedRowAtCut,
  nestedRowSplit,
  type NestedTableGap,
  NESTED_ROW_TOL_PX,
  tableGridCols,
  syncFloatShifts,
  syncPageBorders,
  syncPageSheets,
  clampCellBoxTops,
  clampCellImageTops,
  pinCellBoxesToPage,
  pinMarginStripPictures,
  pinPageRelXPictures,
  pinParagraphRelVPictures,
  pageBorderStyleOf,
  type PageGapSpec,
  type GapMetrics,
  LayoutBatch,
  pageFramesFromGaps,
  gapLedgerOf,
  PAGE_TURN_SEL,
  isPageTurn,
  type PageFrame,
} from './editor/pagination-gaps'
import {
  pageBoxObstacles,
  pageBoxObstaclesSig,
  syncWrapObstacles,
  type PageBoxObstacles,
} from './editor/wrap-obstacles'
import { newObstacleShadow, obstaclePlanDiffs } from './editor/obstacle-plan'
import { MultipageGrid, snapshotCanvas, type CanvasSnapshot } from './components/MultipageGrid'
import {
  layoutMultipage,
  multipageColumns,
  multipageSlotAt,
  multipageZoomForColumns,
  probeInBand,
} from './multipage'
import {
  paragraphDragSelection,
  pressedParagraph,
  startMultipageDrag,
  type DragBlock,
  type MultipageDrag,
} from './editor/multipage-drag'
import {
  clearColumnFlowFixes,
  recordColumnFlowHeights,
  setColumnLayout,
  settleColumnFlowHeights,
  syncColumnTableFlow,
  turnGap,
} from './editor/column-layout'
import { pageMargins } from './page-margins'
import { measurePageBoxes, publishPageBoxes } from './editor/page-boxes'
import { syncLineNumbers } from './editor/line-numbers'
import { formattingMarksPluginKey, sectionBreakMap } from './editor/formatting-marks'
import {
  COMMENT_AREA_W,
  clearMarginAnnotations,
  syncMarginAnnotations,
  type MarginHandlers,
} from './editor/margin-annotations'
import {
  bumpHfProbeFontEpoch,
  hfHasPageField,
  hfHasVisibleContent,
  hfPageNumberOnly,
  hfWithoutPageMarks,
  hfStripGeom,
  hfStripImages,
  hfPictureLines,
  makeGapHfEl,
  hfImageHangsOnPara,
  makeHfFloatImgEl,
  type HfFloatBox,
} from './editor/hf-dom'
import {
  estimateFootnoteHeight,
  resolveNoteStyle,
  noteRunStyle,
  footnoteLineHeightPx,
  noteSeparatorPx,
  noteSeparatorRow,
  setNoteSeparatorRows,
  takeSettledMetricFaces,
  textHasCjk,
} from './line-metrics'
import { saveUntilPersisted } from './save-until-persisted'
import {
  autoSaveToggleVisible,
  saveStateLabel,
  setEditorEditable,
  uniworkAllowsSave,
  uniworkCloseDirty,
  uniworkExplainReadOnlySave,
  uniworkStateFor,
  useDirtyWhileEditable,
  useUniworkDocState,
  type UniworkLockSeam,
} from './uniwork-doc-state'
import { SPELLCHECK_KEY, spellcheckEnabled } from './spellcheck-pref'
import { cachedByDoc } from './doc-cache'
import { useShallowStable, useStableCallbacks } from './use-stable'
import { FindPanel } from './components/FindPanel'
import { ZoomDialog } from './components/ZoomDialog'
import { TrackChangesOptionsDialog } from './components/TrackChangesOptionsDialog'
import { ZoteroLibraryPane } from './components/ZoteroLibraryPane'
import { ZoteroQuickCite } from './components/ZoteroQuickCite'
import {
  loadTrackChangesOptions,
  movesByAuthor,
  saveTrackChangesOptions,
  trackChangesOptionsCss,
  trackChangesOptionsState,
  type TrackChangesOptions,
} from './editor/track-changes-options'
import { blockIndexAtPos, type PageLayout } from './editor/goto'
import { Ribbon, type ConvertFormat } from './components/Ribbon'
import {
  defaultParagraphStyleId,
  headingStyleId,
  undefinedBuiltIns,
  type StyleMap,
} from './style-gallery'
import {
  AdjustListIndentsDialog,
  DefineBulletDialog,
  DefineMultilevelDialog,
  DefineNumberFormatDialog,
  SetNumberingValueDialog,
  type ListDialogKind,
} from './components/ListDialogs'
import {
  documentListPresets,
  numberPresetLevels,
  recentListPresets,
  rememberListPreset,
} from './list-presets'
import { computeFormatState } from './components/ribbon-format-state'
import {
  IconOutlineView,
  IconStoryView,
  IconPrintLayout,
  IconReadMode,
  IconRedo,
  IconSave,
  IconUndo,
  IconWebLayout,
} from './components/icons'
import { ToastHost } from './components/toast'
import {
  AI_REWRITE_ACK_KEY,
  LinkInsertModal,
  TableInsertModal,
  applyGalleryStyle,
  applyParagraphStyle,
  clearParagraphFormatting,
  insertImageFromDataUrl,
  insertImageViaDialog,
  insertPageBreakAt,
  insertTableAt,
  setParaAttrs,
  type RevisionDisplayMode,
  type ViewMode,
} from './components/ribbon-tabs'
import { CompareDocumentsDialog } from './components/CompareDocumentsDialog'
import {
  contextMenuCaret,
  EditorContextMenu,
  FontDialog,
  ParagraphDialog,
  type ContextMenuState,
} from './components/ContextMenu'
import { FormatPaneSlot } from './components/FormatPaneSlot'
import { turnTextPaneTo } from './components/TextFormatPane'
import { usePanelRoom } from './components/panel-room'
import { TextEffectsDialog } from './components/TextEffectsDialog'
import { doubleClickedPicture, watchDoubleClickOnAskButton } from './editor/picture-double-click'
import { applyTextFx, textFillOf, textFillShownOf, textFxOf } from './editor/text-fx'
import { RedactDialog } from './editor/RedactDialog'
import { redactionLabelIn, redactLabelsInFile, removeMarksKeepingHidden } from './editor/redaction'
import { noteChanges, redactGuardForPart } from './ai/redact-guard'
import type { StoryRevisionPlan } from './ai/revision-ops'
import {
  CellMarginsDialog,
  DeleteCellsDialog,
  InsertCellsDialog,
  SplitCellsDialog,
  type TableDialogKind,
} from './components/TableDialogs'
import { TablePropertiesDialog } from './components/TablePropertiesDialog'
import { showToast, toastStatusLine } from './components/toast-bus'
import { isNoDocumentPrintKey } from './print-shortcut'
import { pickStorablePicture } from './editor/pick-picture'
import { imageFileMime, imageFileUrl } from './editor/picture-decode'
import {
  consumeWhen,
  createShortcutMatcher,
  shortcutAria,
  shortcutHint,
  shortcutTip,
} from './shortcuts'
import { keyHintAfterName } from '@genoffice/shortcuts'
import { setTableAutoFit, toggleRepeatHeaderRows } from './editor/table-properties'
import { distributeSelectedColumns } from './editor/table-sizing'
import {
  deleteTableColumn,
  distributeRowsEvenly,
  editableOrToast,
  ensureCaretInTable,
  insertRowsOrColumns,
  selectTablePart,
  splitTableAtSelection,
} from './editor/table-ops'
import { deleteRow, deleteTable, mergeCells } from '@tiptap/pm/tables'
import { PromptModal } from './components/PromptModal'
import { ShortcutsDialog } from './components/ShortcutsDialog'
import { WordCountDialog, type DocStats } from './components/WordCountDialog'
import { AutoCorrectDialog } from './components/AutoCorrectDialog'
import { TemplateGalleryDialog } from './components/TemplateGalleryDialog'
import { notifyAutocorrectChanged } from './autocorrect-pref'
import {
  autoTextEntries,
  documentAutoText,
  insertDocumentAutoText,
  type AutoTextEntry,
  deleteAutoText,
  insertAutoText,
  saveAutoText,
  selectionClip,
  selectionSnippet,
} from './editor/auto-text'
import { PreferencesDialog } from './components/PreferencesDialog'
import { StyleArea } from './components/StyleArea'
import { useStyleAreaTwips } from './use-measurement'
import { applyCase, nextCaseMode, selectionText } from './editor/case-transform'
import { toggleHiddenText } from './editor/hidden-text'
import { stepHangingIndent, stepParagraphIndent } from './editor/indent'
import { AppOnlyDialog } from './components/AppOnlyDialog'
import { PasswordDialog } from './components/PasswordDialog'
import { ModalBackdrop } from './components/ModalBackdrop'
import { ProtectDialog, type ProtectDialogResult } from './components/ProtectDialog'
import { getLang, t, statusText, useI18n, type StatusLine, type StringKey } from './i18n/locale'
import { stripResizeChrome } from './editor/table-resize-cursor'
import {
  getActiveSubEditor,
  setActiveSubEditor,
  subscribeSubEditorState,
} from './editor/active-editor'
import { installSelectionBar } from './editor/selection-bar'
import { collectHeadings } from './editor/headings'
import { updateTocField } from './editor/toc-update'
import { applyTocPageDisplays, backfillTocPageDom } from './editor/toc-refresh'
import { alignSelectionOrTable } from './editor/direction'

import {
  editorExtensions,
  findFloatImageAt,
  runPictureAtEvent,
  resolvedCommentsPluginKey,
  revisionDisplayState,
} from './editor/extensions'
import { setPermRegionsEnabled } from './editor/perm-regions'
import { resolveDarkPage, writeDarkPagePref } from './dark-page-pref'
import { useDocThemeIsDark, useUiThemeIsDark } from './ui-theme'
import { type InkAnnotation, type InkTool } from './editor/ink'
import { loadInkPresets, saveInkPresets } from './editor/ink-presets'
import { type InkPreset } from '@genoffice/ui/ink-presets'
import { InkOverlay } from './components/InkOverlay'
import {
  TRACK_IGNORE,
  collectRevisions,
  selectRevision,
  type RevisionRange,
  type TrackChangesStorage,
} from './editor/revisions'
import {
  DEFAULT_REVISION_FILTER,
  authorInkIndex,
  buildReviewEntries,
  filterRevisions,
  revisionAuthorCss,
  storyAuthorshipCss,
  revisionAuthors,
  revisionsInSelection,
  type ReviewEntry,
  type RevisionFilter,
  type RevisionScope,
} from './editor/revision-filters'
import { ReviewingPane } from './components/ReviewingPane'
import {
  collectHfRevisions,
  collectNoteRevisions,
  collectTextboxRevisions,
  liveStoryRevision,
  ownHfSlots,
  resolveHfValue,
  resolveNotes,
  resolveTextboxes,
  type StoryRevision,
} from './editor/story-revisions'
import {
  BALLOON_MODE_KEY,
  balloonKindOf,
  balloonRevKinds,
  loadBalloonMode,
  markupPrintsIn,
  noteHasRevisions,
  revisionHiddenIn,
  type BalloonMode,
} from './editor/revision-view'
import { setInlineComments } from './editor/balloon-markers'
import { NavPane } from './components/NavPane'
import { loadLeftPane, saveLeftPane, type LeftPane } from './components/pane-width'
import {
  closingPanelHidesComments,
  commentsView,
  iconClickTarget,
  loadCommentsMode,
  saveCommentsMode,
  type CommentsMode,
} from './components/comments-mode'
import { StylesPane, type StylesPaneHandle } from './components/StylesPane'
import { useStoredFlag } from './stored-flag'
import { Ruler, rulerDims } from './components/Ruler'
import { RulerBar, rulerBarHeight } from './components/RulerBar'
import { VerticalRuler } from './components/VerticalRuler'
import { docBodyFont, docHasCjk, docLineFactor, docStyleCss, docThemeCss } from './doc-style-css'
import { docFontsCoveredBy } from './font-check'
import { fontAliasAnswers, onFontAliasesChanged } from './system-fonts'
import { onTableStyleFirstDrawn } from './table-style-use'
import { isDocDirty, runGuardedCandidate, runGuardedDocumentAction } from './doc-dirty'
import {
  EMPTY_HF_VARIANTS,
  restingHfAreaVariant,
  type DocState,
  type HfVariantKey,
  type HfVariantsState,
  type HfView,
  EMPTY_PENDING_NUMBERING,
  pendingNumberingDirty,
  type PendingNumbering,
} from './doc-state'
import {
  type SaveRequest,
  applyAiDocContent as applyAiDocContentImpl,
  buildDocBytes as buildDocBytesImpl,
  autoSavesDocument,
  autoSaveNeedsFirstSave,
  currentDocGeneration,
  noteDocumentRenamed,
  exportPdf as exportPdfImpl,
  exportHtml as exportHtmlImpl,
  exportMarkdown as exportMarkdownImpl,
  exportImages as exportImagesImpl,
  firstSaveName,
  loadFile as loadFileImpl,
  newFile as newFileImpl,
  printDoc as printDocImpl,
  save as saveImpl,
  saveAsTemplate,
  unparkPrintLayout,
  writeRecoveryCopy as writeRecoveryCopyImpl,
  type FileActionContext,
  type PendingPdfExport,
} from './file-actions'
import {
  hfEditSwaps,
  recordHfEdit,
  replayedHfEdits,
  replayHfEditSwaps,
  type HfEditSwap,
  type HfFieldChange,
} from './editor/hf-link-history'
import {
  namedApply,
  stepLabel,
  trackUndoNames,
  undoNameKey,
  undoRedoNames,
  withStepName,
  type UndoName,
} from './commands/undo-names'
import { syncReflections } from './editor/text-reflection'
import { hfDesignValue } from './editor/hf-designs'
import { openDataOfChart } from './editor/chart-data'
import { BlockIndex } from './pagination-index'
import { isPhasedContentPending, waitForFullContent } from './phased-content'
import { sameSectionInfos } from './pagination-sections'
import {
  blocksKeepSlicing,
  firstChangedTopLevelIndex,
  singleInlineEditIndex,
  type FastPassBlock,
} from './editor/pagination-fast-path'
import { FollowUpChain } from './pagination-loop'
import { tabLayoutDiag } from './editor/decoration-extensions'
import { layoutHealth } from './editor/layout-health'

/** min gap between whole-document pagination passes while a phased open streams its tail */
const STREAMING_PASS_GAP_MS = 1500
/** passes wait at least this many times their own duration while streaming */
const STREAMING_PASS_DUTY = 4
const STREAMING_PASS_GAP_MAX_MS = 15_000
/** after an edit, the pass waits this many times its own last duration (300 ms floor) */
const EDIT_PASS_DUTY = 3
const EDIT_PASS_DEBOUNCE_MAX_MS = 2000
/** a pass re-running for its own late-applied widths / suppression: nobody is
 *  typing, so it only waits for the previous pass's DOM writes to commit */
const FOLLOW_UP_PASS_DELAY_MS = 100
const EXPORT_PASS_RETRY_MS = 500
const WORD_COUNT_THROTTLE_MS = 400
/** the refresh makes two whole-document walks (text extraction + revision
 *  scan); past this duration the document is big enough that walking it
 *  every 400 ms stole real typing time (issue #2781), so the cadence
 *  stretches the way the pagination scheduler's does */
const WORD_COUNT_SLOW_WALK_MS = 25
const WORD_COUNT_SLOW_INTERVAL_MS = 2000
/** consecutive follow-up passes a pass may schedule for itself */
import { runHeadlessDocumentExport } from './headless-export'
import { installMcpBridge } from './mcp-bridge'
import {
  clampDocsZoom,
  DOCS_ZOOM_MAX,
  DOCS_ZOOM_MIN,
  nextDocsZoom,
  stepDocsZoom,
  type ZoomFitMode,
} from './wheel-zoom'
import {
  allocateListNumId as allocateListNumIdImpl,
  addPictureBullet,
  changeListLevel as changeListLevelImpl,
  continueNumbering as continueNumberingImpl,
  currentListTarget as currentListTargetImpl,
  currentListValue,
  editListLevel as editListLevelImpl,
  hasPreviousList,
  setNumberingValue as setNumberingValueImpl,
  createCustomListDef as createCustomListDefImpl,
  restartNumbering as restartNumberingImpl,
  type NumberingContext,
} from './numbering-actions'
import {
  addInk as addInkImpl,
  addCommentAt as addCommentAtImpl,
  cancelNewComment as cancelNewCommentImpl,
  clearInks as clearInksImpl,
  commentThreadAtCaret as commentThreadAtCaretImpl,
  pickCompareFile,
  compareSideTracked,
  runCompare,
  deleteAllComments as deleteAllCommentsImpl,
  deleteComment as deleteCommentImpl,
  deleteCommentAtCaret as deleteCommentAtCaretImpl,
  deleteNote as deleteNoteImpl,
  editComment as editCommentImpl,
  gotoComment as gotoCommentImpl,
  handleRevision as handleRevisionImpl,
  handleRevisionRange as handleRevisionRangeImpl,
  removeInks as removeInksImpl,
  replyToComment as replyToCommentImpl,
  resolveComment as resolveCommentImpl,
  startNewComment as startNewCommentImpl,
  submitNewComment as submitNewCommentImpl,
  submitNote as submitNoteImpl,
  refreshCommentAuthor,
  type NotePrompt,
  type ReviewContext,
} from './review-actions'
import { authorName, onAuthorNameChanged } from './author-name'

/** The commands App's window handler runs; their keys come from the docs shortcut table. */
const matchSaveShortcut = createShortcutMatcher(['save', 'save-as'])
const APP_SHORTCUTS = [
  'open',
  'print-preview',
  'find',
  'find-next',
  'replace',
  'goto',
  'shortcuts',
  'strike',
  'font-dialog',
  'grow-font',
  'shrink-font',
  'grow-font-1pt',
  'shrink-font-1pt',
  'superscript',
  'subscript',
  'change-case',
  'all-caps',
  'small-caps',
  'hidden-text',
  'clear-formatting',
  'align-left',
  'align-center',
  'align-right',
  'align-justify',
  'spacing-1',
  'spacing-15',
  'spacing-2',
  'indent',
  'outdent',
  'hanging-indent',
  'hanging-indent-off',
  'clear-para',
  'style-normal',
  'style-h1',
  'style-h2',
  'style-h3',
  'bullets',
  'numbering',
  'link',
  'comment',
  'footnote',
  'endnote',
  'field-date',
  'field-time',
  'update-fields',
  'toggle-field-codes',
  'track-changes',
  'word-count',
  'proofread',
  'formatting-marks',
  'styles-pane',
] as const
type AppShortcut = (typeof APP_SHORTCUTS)[number]
const matchAppShortcut = createShortcutMatcher(APP_SHORTCUTS) as (
  e: KeyboardEvent,
) => AppShortcut | null

const twipsToPx = (twips: number) => (twips / 1440) * 96

/** tiny stable string hash for decoration keys */
function hashStr(str: string): number {
  let h = 0
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0
  return h
}

const EMPTY_BLOCKS: Block[] = []

// O(doc) derivations cached by PM doc reference: caret moves and unrelated
// state updates reuse the last result instead of re-walking the whole document
const wordCountOfDoc = (() => {
  const cache = new WeakMap<PmNode, { defs: unknown; words: number }>()
  return (doc: PmNode, defs: Map<string, NumberingDef> | undefined): number => {
    const hit = cache.get(doc)
    if (hit && hit.defs === defs) return hit.words
    const words = countWords(documentTextForWordCount(doc)) + countWords(listLabelText(doc, defs))
    cache.set(doc, { defs, words })
    return words
  }
})()
/** the words of everything selected, the ranges added to the live selection included */
const selectedWordsOf = (editor: Editor): number =>
  selectedWordCount(
    editor.state.doc,
    editor.state.selection,
    editor.storage.listNumbering?.defs,
    allSelectedRanges(editor.state),
  )
const revisionsOfDoc = cachedByDoc((d) => collectRevisions(d))

/**
 * Document position of a measured line-start DOM anchor. posAtDOM works from the DOM
 * tree, unlike posAtCoords whose viewport hit-testing returns degenerate positions for
 * lines scrolled off-screen (which misplaced page-break markers into table bodies,
 * inflating the canvas table by a phantom anonymous row and skewing pagination).
 */
function posFromAnchor(view: Editor['view'], anchor: LineAnchor): number | undefined {
  try {
    // element anchors (picture-only lines): address the position before the
    // element via its parent + child index (offset semantics inside an atom
    // leaf's own DOM are undefined)
    const pos =
      anchor.node instanceof Element
        ? anchor.node.parentNode
          ? view.posAtDOM(
              anchor.node.parentNode,
              Array.prototype.indexOf.call(anchor.node.parentNode.childNodes, anchor.node),
            )
          : -1
        : view.posAtDOM(anchor.node, anchor.charOffset)
    return pos >= 0 ? pos : undefined
  } catch {
    return undefined
  }
}

/**
 * w:tblHeader repetition: clones of the table's leading rows that fill the
 * height the page plan reserved at the top of the page a table gap opens.
 */
function repeatHeaderClones(
  tr: Element,
  reservedPx: number | undefined,
  factor: number,
): { els: HTMLElement[]; px: number; key: string } | null {
  const tableEl = tr.closest('table')
  if (!tableEl || reservedPx === undefined) return null
  const srcRows = Array.from(tableEl.querySelectorAll<HTMLElement>(':scope > tbody > tr')).filter(
    (r) => !r.classList.contains('page-gap') && !r.classList.contains('page-repeat-header'),
  )
  const els: HTMLElement[] = []
  let px = 0
  for (const row of srcRows) {
    if (px >= reservedPx - 1.5) break
    const clone = row.cloneNode(true) as HTMLElement
    stripResizeChrome(clone)
    clone.classList.add('page-repeat-header')
    clone.setAttribute('contenteditable', 'false')
    els.push(clone)
    px += row.getBoundingClientRect().height / factor
  }
  if (els.length === 0) return null
  // content signature: header edits with unchanged height must still rebuild
  // the widgets (same rule as hfKey)
  const key = `${els.length}-${Math.round(reservedPx)}-${hashStr(els.map((e) => e.innerHTML).join('§'))}`
  return { els, px, key }
}

/**
 * Where the in-cell gap of a split row goes for a cell resuming at `pos`. A
 * gap at a paragraph's start would take its first line (indent, list marker),
 * so there it closes the paragraph before instead: `gapPx` is the paragraph
 * spacing that then follows the gap rather than leading it. Null when the
 * paragraph opens the cell and has an indent or marker to lose.
 */
function splitGapSite(
  view: Editor['view'],
  pos: number,
  block: Element,
  factor: number,
): { pos: number; host: Element; after?: true; gapPx: number } | null {
  const $p = view.state.doc.resolve(pos)
  if (!$p.parent.isTextblock || $p.parentOffset > 0) return { pos, host: block, gapPx: 0 }
  const para = view.nodeDOM($p.before())
  if (!(para instanceof HTMLElement)) return null
  const index = $p.index($p.depth - 1)
  const prev = index > 0 ? $p.node($p.depth - 1).child(index - 1) : null
  const prevEl = prev?.isTextblock ? view.nodeDOM($p.before() - prev.nodeSize) : null
  if (prevEl instanceof HTMLElement)
    return {
      pos: $p.before() - 1,
      host: prevEl,
      after: true,
      gapPx: (para.getBoundingClientRect().top - prevEl.getBoundingClientRect().bottom) / factor,
    }
  const indented = Math.abs(parseFloat(getComputedStyle(para).textIndent) || 0) > 0.5
  return indented || para.classList.contains('doc-li') ? null : { pos, host: block, gapPx: 0 }
}

/** Clean pasted Word/web HTML: mso conditional comments, <o:p>, and unwrapping <li><p>x</p></li>;
 *  foreign fragments also get block-level font/size/color pushed down onto
 *  spans so whole-paragraph web copies keep their formatting (r181) */
function cleanPastedHtml(html: string): string {
  const cleaned = unwrapSingleCellTable(
    html
      .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/g, '')
      .replace(/<o:p>[\s\S]*?<\/o:p>/g, '')
      .replace(/<li([^>]*)>\s*<p[^>]*>([\s\S]*?)<\/p>\s*<\/li>/g, '<li$1>$2</li>'),
  )
  return isForeignPasteHtml(html) ? pushDownWebInlineStyles(cleaned) : cleaned
}

/** Plain text for a text-mode paste whose clipboard carries no text/plain
 *  flavor (some apps write HTML only) — the fragment's text content with
 *  block boundaries as line breaks. */
function htmlFallbackText(html: string): string {
  if (!html) return ''
  try {
    const body = new window.DOMParser().parseFromString(html, 'text/html').body
    for (const block of body.querySelectorAll('p,div,li,tr,h1,h2,h3,h4,h5,h6,br')) {
      block.after(body.ownerDocument.createTextNode('\n'))
    }
    return (body.textContent ?? '').replace(/\n{2,}/g, '\n').trim()
  } catch {
    return ''
  }
}

// The per-paste foreign-HTML handshake (mode selection, chip payload) lives
// in editor/paste-options.ts: the paste DOM handler and the ribbon Paste
// button arm it (the clipboard is parsed BEFORE handlePaste runs, so the
// mode must be decided when the paste event arrives), transformPasted and
// the handlePaste lanes consume it. Our own clipboard HTML keeps its exact
// run marks, plain-text pastes go through pasteTextSlice, and drops never
// arm anything.

/**
 * Word parity: pasting a copy of a SINGLE spreadsheet cell inserts its
 * content as text, not a 1x1 table (a lone cell copied from Sheets/Excel
 * pasted into Docs as a table and flipped the ribbon into table tools). Only a payload whose entire content is one table with one
 * cell unwraps; anything else — multi-cell tables, tables mixed with prose —
 * stays intact.
 */
function unwrapSingleCellTable(html: string): string {
  if (!/<table/i.test(html)) return html
  try {
    const doc = new window.DOMParser().parseFromString(html, 'text/html')
    const body = doc.body
    const tables = body.querySelectorAll('table')
    if (tables.length !== 1) return html
    const table = tables[0]!
    // The table must be the only real content of the paste. Text equality
    // covers prose ANYWHERE outside the table — including inside wrappers
    // that also contain it — and Element.textContent excludes HTML comments,
    // so Excel's StartFragment markers don't block the unwrap.
    if ((body.textContent ?? '').trim() !== (table.textContent ?? '').trim()) return html
    // text-less content outside the table (images, separators) also keeps it
    if (
      [...body.querySelectorAll('img,svg,video,hr')].some((element) => !table.contains(element))
    ) {
      return html
    }
    const cells = table.querySelectorAll('td,th')
    if (cells.length !== 1) return html
    if (cells[0]!.querySelector('table')) return html
    return cells[0]!.innerHTML
  } catch {
    return html
  }
}

/** All runs a footnote/endnote reference may live in: paragraph runs, plus table
 *  cell paragraphs (incl. nested tables) — refs inside cells still print their
 *  note at the page bottom like Word */
function blockNoteScanRuns(b: Block): NonNullable<Block['runs']> {
  const out: NonNullable<Block['runs']> = []
  if (b.runs) out.push(...b.runs)
  const walkTable = (table: NonNullable<Block['table']> | undefined): void => {
    for (const row of table?.rows ?? []) {
      for (const cell of row) {
        for (const p of cell.richParas ?? []) out.push(...p.runs)
        for (const nested of cell.nestedTables ?? []) walkTable(nested)
      }
    }
  }
  if (b.table) walkTable(b.table)
  return out
}

/** Table menu items that are plain editor commands (the dialogs and Distribute Rows are handled inline) */
const TABLE_MENU_COMMANDS: Partial<Record<MenuCommand, (widthPx: number) => Command>> = {
  'table-insert-rows-above': (w) => insertRowsOrColumns(1, 'above', w),
  'table-insert-rows-below': (w) => insertRowsOrColumns(1, 'below', w),
  'table-insert-cols-left': (w) => insertRowsOrColumns(1, 'left', w),
  'table-insert-cols-right': (w) => insertRowsOrColumns(1, 'right', w),
  'table-delete-table': () => deleteTable,
  'table-delete-columns': () => deleteTableColumn,
  'table-delete-rows': () => deleteRow,
  'table-select-table': () => selectTablePart('table'),
  'table-select-column': () => selectTablePart('column'),
  'table-select-row': () => selectTablePart('row'),
  'table-select-cell': () => selectTablePart('cell'),
  'table-merge-cells': () => mergeCells,
  'table-split-table': () => splitTableAtSelection(),
  'table-autofit-contents': (w) => setTableAutoFit('contents', w),
  'table-autofit-window': (w) => setTableAutoFit('window', w),
  'table-autofit-fixed': (w) => setTableAutoFit('fixed', w),
  'table-distribute-columns': (w) => distributeSelectedColumns(w),
  'table-repeat-header': () => toggleRepeatHeaderRows(),
}

/** heading level after a define_style patch: null outlineLevel drops heading status, a number sets it, absent keeps the current */
/** An encrypted file is not a document yet: the replace guard waits until the
 *  password prompt has decrypted one (submitDocPwd), so a cancelled or wrong
 *  password never saves or discards the document that is still open. */
function replacesDocument(result: NonNullable<OpenDocxResult>): boolean {
  return !('needsPassword' in result)
}

const warnedPlanClasses = new Set<string>()

/** I9 shadow: plan vs scrape for the measured blocks; disagreements are reported, never applied */
function shadowPlanDiff(
  planOf: PlanOf,
  blocks: BlockBox[],
  metaOf: (docxIndex: number) => BlockMeta | undefined,
): PlanDiff[] {
  const diffs = comparePlanToBlocks(blocks, planOf, metaOf)
  if (import.meta.env.DEV) {
    for (const d of diffs) {
      if (warnedPlanClasses.has(d.cls)) continue
      warnedPlanClasses.add(d.cls)
      console.warn(`[pagination] plan/scrape disagree on ${d.cls}`, d)
    }
  }
  return diffs
}

const ReplacePictureIconDialog = lazy(() =>
  import('./components/ReplacePictureIconDialog').then(({ ReplacePictureIconDialog }) => ({
    default: ReplacePictureIconDialog,
  })),
)

/** the language a new phonetic guide is tagged with, by UI language, when the document names none */
const RUBY_LANGS: Record<string, string> = {
  zh: 'zh-CN',
  'zh-TW': 'zh-TW',
  ja: 'ja-JP',
  ko: 'ko-KR',
}

export function App() {
  // subscribe to language switches for re-render; strings all go through module-level t, so memoized callbacks never capture stale closures
  const { lang } = useI18n()
  const [doc, setDoc] = useState<DocState | null>(null)
  /** what the AI's side captures know a renamed document as: the one they were taken from */
  const sideKeyRef = useRef(new WeakMap<DocState, DocState>())
  const fileBlocks = doc?.parsed.blocks ?? EMPTY_BLOCKS
  useEffect(() => setGroupFileBlocks(fileBlocks), [fileBlocks])
  /** a phased open is still streaming the document tail: editor stays read-only */
  const [docLoading, setDocLoading] = useState(false)
  /** true until the pending-open / new-blank boot checks settle; the start screen stays hidden meanwhile */
  const bootPendingRef = useRef<Promise<
    [OpenDocxResult, boolean, AiDocContent | null, typeof aiPreset]
  > | null>(null)
  /** the question queued for the start, once the shell answers */
  const bootAskedRef = useRef<Promise<typeof aiPreset> | null>(null)
  const bootHandledRef = useRef(false)
  // A plain Save during startup belongs only to the initial named file.
  const openingSave = useRef<{ requested: boolean; path?: string } | null>({ requested: false })
  /** password prompt for an ECMA-376 encrypted docx; submit retries via openDocxDecrypt */
  const [docPwdPrompt, setDocPwdPrompt] = useState<{
    template?: boolean
    path: string
    name: string
    value: string
    /** i18n key of the inline failure line ('' = none) */
    errorKey: '' | 'appDocPwdWrong' | 'appDocPwdUnsupported'
    busy: boolean
  } | null>(null)
  /** web: a password-protected package the frame cannot decrypt ("use the app" dialog) */
  const [appOnlyEncrypted, setAppOnlyEncrypted] = useState<{ name: string } | null>(null)
  /** Review > Protect: the combined Word-style Protect Document dialog */
  const [protectDialogOwner, setProtectDialogOwner] = useState<number | null>(null)
  /** prompt for a document with a password to modify (w:writeProtection): enter it or open read-only */
  const [modifyPwdPrompt, setModifyPwdPrompt] = useState<{
    value: string
    errorKey: '' | 'appDocPwdWrong'
  } | null>(null)
  const [_recent, setRecent] = useState<string[]>([])
  const [settings, setSettings] = useState<AiSettings>(defaultAiSettings)
  // capability-gated: when the platform has no AI the dock never shows, whatever
  // the stored preference or a stray setShowAi(true) says
  const aiEnabled = cap('ai')
  // the selection popover's "Regenerate with AI" chip: host grant + the UniWork cloud
  const imageGenerationOffered = useImageGenerationOffered(cap('imageGeneration'), settings, () =>
    window.desktop?.aiGskStatus?.(),
  )
  // a narrow viewport (the web frame on a phone) starts with the panel collapsed: it would cover the page
  const [showAiPref, setShowAi] = useState(
    () => aiPanelInitiallyOpen('aidocs.showAi') && !isNarrowViewport(),
  )
  const showAi = aiEnabled && showAiPref
  // Settings › "show the AI sidebar" off hides the panel and its rail the way Word
  // treats the Copilot pane: an explicit Ask-AI action (ribbon, context menu,
  // shortcut, preset) still opens the panel for this document, and closing it
  // returns to hidden. The dock stays mounted either way, so panel state and
  // in-flight runs survive; the hook closes it when the switch itself goes off.
  const aiSidebarEnabled = useAiSidebarEnabled(setShowAi)
  const [spellcheck, setSpellcheck] = useState(spellcheckEnabled)
  const [largeDocSpellOff, setLargeDocSpellOff] = useState(false)
  const spellcheckActive = spellcheck && !largeDocSpellOff
  const spellcheckActiveRef = useRef(spellcheckActive)
  spellcheckActiveRef.current = spellcheckActive
  /** Increments on every open/new document: AiPanel remounts by key to reset the conversation and history (save path changes don't bump it, so the session continues) */
  const [aiPanelKey, setAiPanelKey] = useState(0)
  const [ribbonTabRequest, setRibbonTabRequest] = useState<{ tab: string; nonce: number } | null>(
    null,
  )
  const [status, setStatus] = useState<StatusLine>('')
  const [refusedMessage, setRefusedMessage] = useState<StatusLine>('')
  // a phone-width frame hides the status message in the bar (styles.css, max-width 640px): raise an
  // outcome as a toast instead (progress lines stay in the bar). `t` stays out of the deps.
  useEffect(() => {
    toastStatusLine(status, t)
  }, [status])
  // A key + params line re-translates at render time, so only a ready
  // (already translated) string goes stale on a UI language switch.
  const clearStaleStatus = useCallback(
    () => setStatus((line) => (typeof line === 'string' ? '' : line)),
    [],
  )
  useClearStatusOnLangChange(lang, clearStaleStatus)
  const [zoom, setZoom] = useState(100)
  const scrollContainerRef = useRef<HTMLElement>(null)
  /** bumps after every pagination pass: the canvas' page gaps are in place */
  const [layoutRev, setLayoutRev] = useState(0)
  /** Multiple Pages grid: page index under the live editor, null while single-column */
  const multipageActiveRef = useRef<number | null>(null)
  const mpFramesRef = useRef<PageFrame[]>([])
  // Word-style dark page (editor/dark-page.ts): the shell's document-page-theme
  // setting (genoffice#1811) decides which theme the page follows; a light
  // page theme never shows a dark page, in the dark one it is on by default
  // until the user switches it off, and that choice sticks (dark-page-pref.ts)
  const themeDark = useUiThemeIsDark()
  const docThemeDark = useDocThemeIsDark()
  const [darkPage, setDarkPage] = useState(() => resolveDarkPage(docThemeDark))
  useEffect(() => {
    setDarkPage(resolveDarkPage(docThemeDark))
  }, [docThemeDark])
  // for toggle-by-one in the menu path, whose closure is not re-created per render
  const darkPageRef = useRef(darkPage)
  darkPageRef.current = darkPage
  /** View ▸ Dark Mode (menu and ribbon): remember the choice, then apply it */
  const updateDarkPage = useCallback(
    (next: boolean) => {
      if (docThemeDark) writeDarkPagePref(next)
      setDarkPage(next)
    },
    [docThemeDark],
  )
  const [section, setSection] = useState<SectionSettings | null>(null)
  /** All sections (readSections): pagination/preview use per-section geometry; layout edits apply to the cursor's section */
  const [sections, setSections] = useState<SectionInfo[]>([])
  const [sectionDirty, setSectionDirty] = useState(false)
  /** Index of the cursor's section (maintained by selectionUpdate) */
  const [activeSection, setActiveSection] = useState(0)
  // displayed number of the caret's page: a mirrored document's ruler follows its parity
  const [caretPageNo, setCaretPageNo] = useState(1)
  const locateCaretPageRef = useRef<() => void>(() => {})
  /** Indexes of edited non-final sections (their section-break paragraphs' sectPr is rewritten on save) */
  const [sectionsDirty, setSectionsDirty] = useState<number[]>([])
  /** Start type pending write to the trailing sectPr after inserting a continuous section break */
  const [trailingStartType, setTrailingStartType] = useState<SectionInfo['startType'] | null>(null)
  const [pageColor, setPageColor] = useState<string | null>(null)
  const [pageColorDirty, setPageColorDirty] = useState(false)
  const [header, setHeader] = useState<HeaderFooter | null>(null)
  const [headerDirty, setHeaderDirty] = useState(false)
  const [footer, setFooter] = useState<HeaderFooter | null>(null)
  const [footerDirty, setFooterDirty] = useState(false)
  const [hfVariants, setHfVariants] = useState<HfVariantsState>(EMPTY_HF_VARIANTS)
  const [hfVariantsDirty, setHfVariantsDirty] = useState<HfVariantKey[]>([])
  const [titlePg, setTitlePg] = useState(false)
  const [titlePgDirty, setTitlePgDirty] = useState(false)
  const [evenOddHf, setEvenOddHf] = useState(false)
  const [evenOddHfDirty, setEvenOddHfDirty] = useState(false)
  const [mirrorMargins, setMirrorMargins] = useState(false)
  const [mirrorMarginsDirty, setMirrorMarginsDirty] = useState(false)
  // the drawing grid picked in the dialog, saved into the file; else the file's own
  const [drawingGridEdit, setDrawingGridEdit] = useState<DrawingGrid | null>(null)
  const [drawingGridOpen, setDrawingGridOpen] = useState(false)
  const [pageInfo, setPageInfo] = useState({ current: 1, total: 1 })
  // last page's number for the document-end footer: text for the page marker, num for
  // even/odd parity (section restarts / pageNumberFmt make both differ from the physical count)
  const [lastPageNo, setLastPageNo] = useState<{ text: string; num: number } | null>(null)
  /** SECTIONPAGES of the first and last pages (the canvas's own header and footer strips) */
  const [edgeSectionPages, setEdgeSectionPages] = useState<{ first: number; last: number } | null>(
    null,
  )
  /** Page-number-format dialog + pending final-section pgNumType write (non-final sections rewrite sectPr via pgNumDirtySections) */
  const [pgNumModal, setPgNumModal] = useState<{ fmt: string; start: string } | null>(null)
  const [pgNumEdit, setPgNumEdit] = useState<{ fmt?: string; start?: number } | null>(null)
  const [pgNumDirtySections, setPgNumDirtySections] = useState<number[]>([])
  /** Pending numbering definitions to append (saved via SaveOptions.numbering; restart numbering / new list definitions) */
  const [pendingNumbering, setPendingNumbering] =
    useState<PendingNumbering>(EMPTY_PENDING_NUMBERING)
  const numberingDirty = pendingNumberingDirty(pendingNumbering)
  /** Header/footer edits for non-final sections (key = `${lastBlockIndex}:${kind}`), saved via SaveOptions.sectionHf */
  const [sectionHfEdits, setSectionHfEdits] = useState<Record<string, HeaderFooter>>({})
  /** Link to Previous switched on for `${sectionIdx}:${kind}`: the section's own default reference goes on save */
  const [hfLinks, setHfLinks] = useState<Record<string, true>>({})
  /** the strip whose editor is open (drives the contextual Header & Footer tab) */
  // counts the strips of the page gaps left with their edit committed: each is drawn again
  const [gapHfDrawn, setGapHfDrawn] = useState(0)
  const [hfEditing, setHfEditing] = useState<{
    kind: 'header' | 'footer'
    section: number
    variant: HfView
    /** absolute page index of the strip (formatted numbers repeat across restarted sections) */
    pageIdx: number
    /** section whose part the strip showed when the editor opened */
    owner: number
  } | null>(null)
  const hfEditingRef = useRef(hfEditing)
  hfEditingRef.current = hfEditing
  /** an edge strip commits to the variant its editor opened with, not the view a toggle switched to meanwhile */
  const edgeHfTarget = (kind: 'header' | 'footer', view: HfView) => {
    const open = hfEditingRef.current
    return open?.kind === kind
      ? { variant: open.variant, owner: open.owner }
      : { variant: view, owner: undefined }
  }
  /** bumps on document changes so derived section state follows deleted break paragraphs */
  const [docVersion, setDocVersion] = useState(0)
  const hfEditorRef = useRef<HfEditorHandle | null>(null)
  const [hfAreaEditRequest, setHfAreaEditRequest] = useState<{
    kind: 'header' | 'footer'
    nonce: number
  } | null>(null)
  const multiHf = sections.length > 1
  /** Variant an on-canvas edge area shows/edits: like Word, it follows its page — the header area is page 1 and the footer area the last page */
  const areaView = (kind: 'header' | 'footer'): HfView =>
    restingHfAreaVariant(kind, {
      titlePg,
      evenOddHf,
      pageCount: pageInfo.total,
      ...(lastPageNo ? { lastPageNo: lastPageNo.num } : {}),
    })
  const headerAreaView = areaView('header')
  const footerAreaView = areaView('footer')

  /** the AI header/footer tool edits the strip the matching edge area shows */
  const commitHf = (kind: 'header' | 'footer', next: HeaderFooter, viewOverride?: HfView) => {
    commitHfAt(
      kind === 'header' ? 0 : lastSectionIdx,
      kind,
      viewOverride ?? (kind === 'header' ? headerAreaView : footerAreaView),
      next,
    )
  }
  /** "Different first page" toggle (ribbon checkbox); page 1's header/footer become the first-page variant, as in Word */
  const toggleTitlePg = (on: boolean) => {
    hfEditorRef.current?.exit()
    setTitlePg(on)
    setTitlePgDirty(true)
    setStatus(on ? t('appTitlePgOn') : t('appTitlePgOff'))
  }
  const [showMarks, setShowMarks] = useState(false)
  // Word keeps View ▸ Ruler on across documents and launches
  const [showRuler, setShowRuler] = useStoredFlag('aidocs.showRuler')
  const [leftPane, setLeftPane] = useState<LeftPane>(loadLeftPane)
  const showNav = leftPane === 'nav'
  const setShowNav = useCallback((on: boolean) => setLeftPane(on ? 'nav' : null), [])
  const closeNav = useCallback(() => setLeftPane(null), [])
  // Review → Reviewing Pane: the outermost right-edge panel (Word's vertical pane)
  const [showReviewPane, setShowReviewPane] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>('print')
  // Word's style area: a window setting, shown in Outline view only
  const styleAreaTwips = useStyleAreaTwips()
  const [readMode, setReadMode] = useState(false)
  // Read mode is a print-layout reading, so a view pick and Read Mode are exclusive
  const switchView = (mode: ViewMode) => {
    setViewMode(mode)
    setReadMode(false)
  }
  const setReadModeExclusive = (v: boolean) => {
    if (v) setViewMode('print')
    setReadMode(v)
  }
  const [storyFocus, setStoryFocus] = useState(false)
  const [storyFace, setStoryFace] = useState(loadStoryFace)
  const [storyFontOpen, setStoryFontOpen] = useState(false)
  const viewBeforeStory = useRef<ViewMode>('print')
  const [showGrid, setShowGrid] = useState(false)
  const drawingGrid = drawingGridEdit ?? doc?.parsed.drawingGrid ?? null
  useEffect(() => setActiveDrawingGrid(drawingGrid), [drawingGrid])
  useEffect(() => (showGrid ? showPageGrids(drawingGrid) : undefined), [showGrid, drawingGrid])
  const [splitView, setSplitView] = useState(false)
  const [showPagePreview, setShowPagePreview] = useState(false)
  const [splitHtml, setSplitHtml] = useState('')
  const [showFind, setShowFind] = useState(false)
  const [imageDragOver, setImageDragOver] = useState(false)
  const [findFocusInput, setFindFocusInput] = useState(0)
  const [findFocusReplace, setFindFocusReplace] = useState(0)
  const [findFocusGoTo, setFindFocusGoTo] = useState(0)
  const [findNext, setFindNext] = useState(0)
  // last pagination pass, read by the Go To tab (page / section / line targets)
  const pageLayoutRef = useRef<PageLayout | null>(null)
  /** live section list of the last pass (header obstacles of the next pass) */
  const lastSecListRef = useRef<SectionInfo[] | null>(null)
  /** display-time only (cutsAsDrawn): the layout never reads them */
  const drawnCutsRef = useRef<PageCut[] | null>(null)
  const cutsNow = useCallback(() => drawnCutsRef.current ?? pageLayoutRef.current?.cuts, [])
  /** draws what the last pass placed per page again (page borders, line
   *  numbers, column rules, page sheets, the margin's comments and change
   *  bars, the cut marks of nested tables): from its cuts, or from the pages
   *  as the canvas shows them. The last page's sheet and cutsNow follow */
  const pageOverlaysRef = useRef<((asDrawn: boolean, zoomFactor: number) => void) | null>(null)
  /** those were last drawn from the canvas: a table in columns came out taller
   *  under the zoom and its page ends lower (settleColumnFlowHeights) */
  const overlaysAsDrawnRef = useRef(false)
  /** runs the debounced pagination pass now (set by the scheduler effect);
   *  `fresh` runs one even when none is pending */
  const flushPaginationRef = useRef<(fresh?: boolean) => void>(() => {})
  const locatePageRef = useRef<() => void>(() => {})
  /** the current pass's layout, after any pending pass: readers that need
   *  the document as it stands (TOC numbers, the preview snapshot) */
  const layoutNow = useCallback((fresh = false): PageLayout | null => {
    flushPaginationRef.current(fresh)
    return pageLayoutRef.current
  }, [])
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [showAutoCorrect, setShowAutoCorrect] = useState(false)
  const [autoTextList, setAutoTextList] = useState(autoTextEntries)
  const [docAutoText, setDocAutoText] = useState<AutoTextEntry[]>([])
  const docAutoTextRef = useRef<AutoTextEntry[]>([])
  const glossaryGenerationRef = useRef(-1)
  const [showTemplateGallery, setShowTemplateGallery] = useState(false)
  const applyHeadingLevelRef = useRef<(level: 0 | 1 | 2 | 3) => void>(() => {})
  const [showPreferences, setShowPreferences] = useState(false)
  const ribbonActionsRef = useRef<{
    openPictureDialog?: (kind: 'crop' | 'cutout') => void
    stepFontSize?: (dir: 1 | -1) => void
    nudgeFontSize?: (dir: 1 | -1) => void
    toggleList?: (kind: 'bullet' | 'ordered') => void
  }>({})
  // Show Comments (Word's top-right toggle): Contextual cards beside the page or the List panel
  const [showComments, setShowComments] = useState(true)
  const [commentsMode, setCommentsModeState] = useState<CommentsMode>(loadCommentsMode)
  const setCommentsMode = useCallback((mode: CommentsMode) => {
    saveCommentsMode(mode)
    setCommentsModeState(mode)
    setShowComments(true)
  }, [])
  // thread popped up from its anchor icon while Show Comments is off
  const [commentPopup, setCommentPopup] = useState<string | null>(null)
  // Contextual mode opens the panel for a composer or a focus the margin cannot host; it stays until closed
  const [commentPanelOpen, setCommentPanelOpen] = useState(false)
  const [showStylesPane, setShowStylesPane] = useState(false)
  const stylesPaneRef = useRef<StylesPaneHandle>(null)
  const [commentFocus, setCommentFocus] = useState<{
    id: string
    nonce: number
    reply?: boolean
  } | null>(null)
  /** Style definitions pending write-back (key = styleId), saved via SaveOptions.styleUpserts */
  const [defaultFonts, setDefaultFonts] = useState<DefaultFonts>()
  const fontSettingsVersionRef = useRef(0)
  const fontSettingsPendingRef = useRef<Promise<void> | null>(null)
  const [styleUpserts, setStyleUpserts] = useState<Record<string, StyleUpsert>>({})
  const styleUpsertsRef = useRef(styleUpserts)
  styleUpsertsRef.current = styleUpserts
  const [comments, setCommentsState] = useState<CommentInfo[]>([])
  // Synchronous mirror of the comments state: an agent turn can run several
  // reply_comment calls with no render in between, and each id allocation
  // must see the previous write (stale reads minted duplicate comment ids).
  const commentsLiveRef = useRef<CommentInfo[]>([])
  const setComments = useCallback((action: SetStateAction<CommentInfo[]>) => {
    commentsLiveRef.current =
      typeof action === 'function' ? action(commentsLiveRef.current) : action
    setCommentsState(commentsLiveRef.current)
  }, [])
  const [commentsDirty, setCommentsDirty] = useState(false)
  const [watermark, setWatermark] = useState<string | null>(null)
  const [watermarkDirty, setWatermarkDirty] = useState(false)
  const [watermarkStyle, setWatermarkStyle] = useState<Omit<WatermarkSpec, 'text'> | null>(null)
  const [watermarkPicture, setWatermarkPicture] = useState<PictureWatermarkSpec | null>(null)
  // the pending picture watermark as the header image it will parse back as,
  // sized against the last section's margin box like the save path
  const pendingWatermarkImage = useMemo(() => {
    if (!watermarkDirty) return null
    if (watermarkPicture) {
      const s = sections[sections.length - 1]?.settings ?? section
      const box = s
        ? {
            widthPt: (s.pageWidth - s.marginLeft - s.marginRight) / 20,
            heightPt: (s.pageHeight - s.marginTop - s.marginBottom) / 20,
          }
        : null
      return pictureWatermarkPreviewImage(watermarkPicture, box)
    }
    if (watermark) return textWatermarkPreviewImage({ text: watermark, ...(watermarkStyle ?? {}) })
    return null
  }, [watermarkDirty, watermarkPicture, watermark, watermarkStyle, sections, section])
  /** Design tab / AI set_watermark: pending stores the save path drains */
  const applyWatermark = useCallback((spec: Watermark | null) => {
    const wm = typeof spec === 'string' ? { text: spec } : spec
    if (wm && 'image' in wm) {
      setWatermark(null)
      setWatermarkStyle(null)
      setWatermarkPicture(wm)
    } else if (wm) {
      const { text, ...style } = wm
      setWatermark(text)
      setWatermarkStyle(Object.keys(style).length > 0 ? style : null)
      setWatermarkPicture(null)
    } else {
      setWatermark(null)
      setWatermarkStyle(null)
      setWatermarkPicture(null)
    }
    setWatermarkDirty(true)
  }, [])
  const [inkAnnotations, setInkAnnotations] = useState<InkAnnotation[]>([])
  const [inksDirty, setInksDirty] = useState(false)
  const [inkTool, setInkTool] = useState<InkTool>('select')
  const [inkPresets, setInkPresetsState] = useState<InkPreset[]>(loadInkPresets)
  const [inkActiveId, setInkActiveId] = useState(() => inkPresets[0].id)
  const setInkPresets = useCallback((next: InkPreset[]) => {
    setInkPresetsState(next)
    saveInkPresets(next)
  }, [])
  const inkActive = inkPresets.find((p) => p.id === inkActiveId) ?? inkPresets[0]
  const [footnotes, setFootnotes] = useState<NoteInfo[]>([])
  /** Footnote ids already shown in canvas page gaps (the end-of-document list skips them to avoid duplication) */
  const [gapNoteIds, setGapNoteIds] = useState<Set<string>>(new Set())
  /** the last page's footnote area: no gap follows that page to hold it */
  const [lastPageNotes, setLastPageNotes] = useState<LastPageNotes | null>(null)
  const [endnotes, setEndnotes] = useState<NoteInfo[]>([])
  /** Endnote-area anchor: measured flow-end Y (layout px from the page-wrap top); null until measured */
  const [endnotesAreaTop, setEndnotesAreaTop] = useState<number | null>(null)
  const [notesDirty, setNotesDirty] = useState(false)
  const [sources, setSources] = useState<SourceInfo[]>([])
  const [sourcesDirty, setSourcesDirty] = useState(false)
  const [zoteroDocumentData, setZoteroDocumentDataState] = useState('')
  const [zoteroDocumentDataDirty, setZoteroDocumentDataDirty] = useState(false)
  const zoteroDocumentDataRef = useRef('')
  const setZoteroDocumentData = useCallback((value: string) => {
    zoteroDocumentDataRef.current = value
    setZoteroDocumentDataState(value)
  }, [])
  const [themeFormat, setThemeFormat] = useState<ThemeFormat | null>(null)
  const [themeFormatDirty, setThemeFormatDirty] = useState(false)
  const zoteroNoteFields =
    footnotes.some((note) => note.zoteroField) || endnotes.some((note) => note.zoteroField)
  const [showZoteroQuickCite, setShowZoteroQuickCite] = useState(false)
  const [showZoteroLibrary, setShowZoteroLibrary] = useState(false)
  const [zoteroAutoRefresh, setZoteroAutoRefreshState] = useState(loadZoteroAutoRefresh)
  const zoteroAutoRefreshRef = useRef(zoteroAutoRefresh)
  zoteroAutoRefreshRef.current = zoteroAutoRefresh
  const toggleZoteroAutoRefresh = useCallback(() => {
    setZoteroAutoRefreshState((on) => {
      saveZoteroAutoRefresh(!on)
      return !on
    })
  }, [])
  const zoteroNoteFieldsRef = useRef(zoteroNoteFields)
  zoteroNoteFieldsRef.current = zoteroNoteFields
  /** Quick Cite and the library pane: cites the items at the caret, or names what went wrong */
  const citeZoteroItems = useCallback(async (keys: string[]): Promise<StringKey | null> => {
    const target = editorRef.current
    if (!target) return 'zoteroCannotInsert'
    const generation = currentDocGeneration()
    const result = await citeFromZotero(target, keys, {
      isCurrent: () => editorRef.current === target && currentDocGeneration() === generation,
      documentData: zoteroDocumentDataRef.current,
      noteFields: zoteroNoteFieldsRef.current,
      citeData: (wanted, style) => window.desktop.zoteroCiteData(wanted, style),
      refresh: async () => {
        const refreshed = await window.desktop.zoteroCommand('refresh')
        if (!refreshed.ok) throw new Error(refreshed.error ?? 'Zotero refresh failed')
      },
    })
    return result.ok ? null : result.error
  }, [])
  const closeZoteroQuickCite = useCallback(() => {
    setShowZoteroQuickCite(false)
    editorRef.current?.view.focus()
  }, [])
  const [themeFonts, setThemeFonts] = useState<ThemeFonts | null>(null)
  const [themeFontsDirty, setThemeFontsDirty] = useState(false)
  const [themeColors, setThemeColors] = useState<ThemeColors | null>(null)
  // Word's built-in table styles under the document theme, for Table Design
  const builtInTableStylesRef = useRef<Map<string, StyleInfo> | null>(null)
  const [builtInQuickStyles, setBuiltInQuickStyles] = useState<StyleMap>(new Map())
  useEffect(() => {
    let live = true
    void loadBuiltInQuickStyleInfos(themeColors, themeFonts).then((infos) => {
      if (live) setBuiltInQuickStyles(infos)
    })
    return () => {
      live = false
    }
  }, [themeColors, themeFonts])
  useEffect(() => {
    let live = true
    void loadBuiltInTableStyleInfos(themeColors).then((infos) => {
      if (live) builtInTableStylesRef.current = infos
    })
    return () => {
      live = false
    }
  }, [themeColors])
  const [themeColorsDirty, setThemeColorsDirty] = useState(false)
  const [commentComposing, setCommentComposing] = useState(false)
  const [trackChanges, setTrackChanges] = useState(false)
  // only the document toggle (ribbon / status bar / shortcut) maps to w:trackRevisions
  const [trackRevisionsDirty, setTrackRevisionsDirty] = useState(false)
  const setTrackChangesByUser = useCallback((on: boolean) => {
    setTrackChanges(on)
    setTrackRevisionsDirty(true)
  }, [])
  const toggleTrackChangesByUser = useCallback(() => {
    setTrackChanges((v) => !v)
    setTrackRevisionsDirty(true)
  }, [])
  const [revisionDisplay, setRevisionDisplay] = useState<RevisionDisplayMode>('all')
  /** the user picked a Markup view this session: opening another document keeps it */
  const revisionDisplayRef = useRef(revisionDisplay)
  revisionDisplayRef.current = revisionDisplay
  const [revisionFilter, setRevisionFilter] = useState<RevisionFilter>(DEFAULT_REVISION_FILTER)
  const revisionFilterRef = useRef(revisionFilter)
  revisionFilterRef.current = revisionFilter
  /** Show Markup → Balloons; an application preference like Word's */
  const [balloonMode, setBalloonMode] = useState<BalloonMode>(loadBalloonMode)
  useEffect(() => {
    localStorage.setItem(BALLOON_MODE_KEY, balloonMode)
  }, [balloonMode])
  /** Track Changes Options (Word's Advanced Options): screen markup styling + recorder switches */
  const [tcOptions, setTcOptions] = useState<TrackChangesOptions>(loadTrackChangesOptions)
  const [showTcOptions, setShowTcOptions] = useState(false)
  const tcOptionsStyle = useMemo(() => trackChangesOptionsCss(tcOptions), [tcOptions])
  // the original view restores old formatting via decorations: sync the mode and trigger one repaint
  const balloonsActive = markupPrintsIn(revisionDisplay, viewMode)
  const commentCardsPossible =
    balloonsActive && balloonMode !== 'inline' && revisionDisplay !== 'simple'
  const commentsUi = commentsView(
    showComments,
    commentsMode,
    commentCardsPossible,
    commentPanelOpen,
  )
  useEffect(() => {
    if (commentComposing) setCommentPanelOpen(true)
  }, [commentComposing])
  useEffect(() => {
    if (commentFocus && !commentCardsPossible) setCommentPanelOpen(true)
  }, [commentFocus, commentCardsPossible])
  useEffect(() => {
    revisionDisplayState.mode = revisionDisplay
    revisionDisplayState.balloons = balloonMode
    revisionDisplayState.balloonsActive = balloonsActive
    if (editor) editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revisionDisplay, balloonMode, balloonsActive])
  // section breaks on tracked-deleted paragraph marks don't break in Word's
  // markup views (only the Original view restores them)
  const delSectBreaks = useMemo(
    () =>
      revisionDisplay === 'original'
        ? undefined
        : new Set(
            (doc?.parsed.blocks ?? [])
              .filter((b) => b.paraMarkDel && b.docxIndex != null)
              .map((b) => b.docxIndex as number),
          ),
    [doc, revisionDisplay],
  )
  const [protection, setProtection] = useState<DocProtection | null>(null)
  const [protectionDirty, setProtectionDirty] = useState(false)
  const [writeProtection, setWriteProtection] = useState<WriteProtection | null>(null)
  const [writeProtectionDirty, setWriteProtectionDirty] = useState(false)
  const [removePersonalInfo, setRemovePersonalInfo] = useState(false)
  const [removePersonalInfoDirty, setRemovePersonalInfoDirty] = useState(false)
  /** modify password entered (or set by the user this session) — false = write-locked, document read-only */
  const [modifyUnlocked, setModifyUnlocked] = useState(true)
  const [showCompare, setShowCompare] = useState(false)
  const [autoSavePref, setAutoSave] = useAutoSavePref('aidocs.autoSave', window.desktop)
  // autosave writes to a local path: platforms without one force it off
  const autoSaveToDisk = cap('autoSaveToDisk')
  const autoSave = autoSaveToDisk && autoSavePref
  // UniWork seam: a UniWork working copy never autosaves; a view-only one is not editable
  const mindHost = useMindHost(doc ? (doc.filePath ?? null) : undefined)
  const uniworkState = useUniworkDocState(doc?.filePath)
  const uniwork = uniworkStateFor(uniworkState, doc?.filePath)
  const uniworkRef = useRef(uniworkState)
  uniworkRef.current = uniworkState
  /** autosave as it actually runs: the pref, forced off for a UniWork document and a converted legacy copy */
  const autoSaveActive = autoSavesDocument(autoSave, uniwork.bound, doc)
  const autoSaveBlocked = autoSaveNeedsFirstSave(doc)
  // G8-12: server comments (S12) when the host answers a comments context for this document; a
  // Save replaces `doc` but not the document generation, so server mode survives it
  const serverMode = useServerMode(doc ? currentDocGeneration() + 1 : 0, doc?.filePath)
  const serverCommentsRef = useRef<ServerCommentsHandle | null>(null)
  const serverActiveRef = useRef(false)
  serverActiveRef.current = serverMode !== null
  const parsedBlocksRef = useRef<DocState['parsed']['blocks']>([])
  parsedBlocksRef.current = doc?.parsed.blocks ?? []
  const serverCodec = useMemo(
    () => ({ paraIdOf: paraIdResolver(() => parsedBlocksRef.current) }),
    [],
  )
  // tab closed but this renderer kept alive (shell freeze workaround): go inert
  const [tornDown, setTornDown] = useState(false)
  const [aiPreset, setAiPreset, aiHanded] = useHandedLine<{
    text: string
    nonce: number
    autoRun?: boolean
    /** the bubble's words when they differ from what is sent (`text`) */
    displayText?: string
    /** a web host's job (`ai.start`): it runs only while the panel is on UniWork AI */
    uniworkOnly?: boolean
    /** the panel opens first: taken after this long */
    delayMs?: number
  }>()
  useHandedFor(aiHanded, { path: doc?.filePath, instance: doc ? aiPanelKey : undefined })
  // false while the window still loads what it was opened for: no question is taken before that
  const [booted, setBooted] = useState(false)
  // selection-scoped AI edit queue (anchors live as editor decorations)
  const [editQueue, setEditQueue] = useState<DocsEditQueueItem[]>([])
  const editQueueRef = useRef(editQueue)
  editQueueRef.current = editQueue
  const queueSeqRef = useRef(0)
  // opening/creating a document drops every anchor with setContent; the queue
  // must not leak the previous file's items (they would sit orphaned at the cap)
  useEffect(() => {
    setEditQueue([])
  }, [aiPanelKey])
  // another account signed in over this tab: the panel starts over, and what this window holds
  // for the first one goes with it
  const accountCut = useAccountCut(() => {
    queueClear()
    setAiPreset(null)
  })
  const [docCss, setDocCss] = useState('')
  // Live CJK-ness of the body while editing; overrides docCss's --doc-line-factor
  const [liveDocCjk, setLiveDocCjk] = useState<boolean | null>(null)
  // the same answer as a ref, so the per-edit gate can skip a whole-document
  // scan without waiting for React (null = the current document is unscanned)
  const liveDocCjkRef = useRef<boolean | null>(null)
  // header/footer push-down re-measures after the doc-scoped <style> elements
  // commit: the DOM probe (hfReservedHeightPx) keys on the mounted CSS content,
  // so a value computed in the render pass that introduced new CSS is replaced
  // by a post-commit measure instead of going stale
  const [hfMeasureEpoch, setHfMeasureEpoch] = useState(0)
  // docCss already carries the parse-time factor: the live override only
  // exists once the body's CJK-ness differs from what parsing saw. Keying the
  // commit event on it (not on liveDocCjk) spares the shrink measurers a
  // second whole-document pass when the first live recompute agrees.
  const parsedDocCjk = useMemo(() => (doc ? docHasCjk(doc.parsed) : false), [doc])
  const liveLineFactor =
    doc && liveDocCjk != null && liveDocCjk !== parsedDocCjk
      ? docLineFactor(doc.parsed, liveDocCjk)
      : null
  useEffect(() => {
    setHfMeasureEpoch((e) => e + 1)
    // measurement views that read computed alignment/spacing re-run once the
    // stylesheet is in the DOM (setContent measured against the previous one)
    document.dispatchEvent(new Event(DOC_CSS_COMMITTED_EVENT))
  }, [docCss, liveLineFactor, themeFonts, themeColors, revisionDisplay])
  const [stats, setStats] = useState<{ body: DocStats; notes: DocStats } | null>(null)
  const [showLinkModal, setShowLinkModal] = useState(false)
  const [hfLinksDoc, setHfLinksDoc] = useState<DocState['parsed'] | null>(null)
  const [fieldEdit, setFieldEdit] = useState<FieldRange | null>(null)
  const [showTableModal, setShowTableModal] = useState(false)
  const [showZoomDialog, setShowZoomDialog] = useState(false)
  const [showEquationModal, setShowEquationModal] = useState(false)
  const [eqEditTarget, setEqEditTarget] = useState<MathEditTarget | null>(null)
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null)
  const ctxSeq = useRef(0)
  useEffect(() => {
    window.desktop.armContextMenu?.()
    return window.desktop.onContextMenuRequest?.((req) => {
      setCtxMenu((prev) =>
        prev && prev.seq === req.seq
          ? {
              ...prev,
              spell: req.misspelledWord
                ? { word: req.misspelledWord, suggestions: req.suggestions }
                : null,
            }
          : prev,
      )
    })
  }, [])
  const [viewImage, setViewImage] = useState<string | null>(null)
  useEffect(() => window.desktop.onViewImage?.((src) => setViewImage(src)), [])
  const saveImageAs = useCallback((src: string) => void window.desktop.saveImageAs(src), [])
  const [showFontDialog, setShowFontDialog] = useState(false)
  const [textEffectsTarget, setTextEffectsTarget] = useState<Editor | null>(null)
  // Format Picture / Format Text Effects, on the right of the document
  const [showPicturePane, setShowPicturePane] = useState(false)
  const editorAreaRef = useRef<HTMLDivElement>(null)
  const panelRoom = usePanelRoom(showPicturePane, editorAreaRef)
  const openTextPane = useCallback((section?: string) => {
    turnTextPaneTo(section)
    setShowPicturePane(true)
  }, [])
  const [showParaDialog, setShowParaDialog] = useState(false)
  const [phoneticGuide, setPhoneticGuide] = useState<{ editor: Editor; target: RubyTarget } | null>(
    null,
  )
  /** the span the reader is naming to withhold it from the model */
  const [redactTarget, setRedactTarget] = useState<{
    from: number
    to: number
    usedLabels: string[]
    storedLabel: string | null
  } | null>(null)
  /** Word's table dialogs, shared by the ribbon, the right-click menu and the Table menu */
  const [tableDialog, setTableDialog] = useState<TableDialogKind | null>(null)
  const [tableGridlines, setTableGridlines] = useState(
    () => localStorage.getItem('aidocs.tableGridlines') === '1',
  )
  const toggleTableGridlines = useCallback(
    () =>
      setTableGridlines((on) => {
        localStorage.setItem('aidocs.tableGridlines', on ? '0' : '1')
        return !on
      }),
    [],
  )
  // section content width the table commands / dialogs fit the grid into (same formula as the ribbon)
  const tableSection = sections[activeSection]?.settings ?? section
  const tableSectionWidthPx = tableSection
    ? Math.max(
        1,
        (tableSection.pageWidth - tableSection.marginLeft - tableSection.marginRight) / 15,
      )
    : 624
  const [, forceRender] = useReducer((x: number) => x + 1, 0)
  /** Coalesce ribbon/UI refresh to one rAF — TipTap fires update/selection every keystroke. */
  const uiRefreshRafRef = useRef(0)
  const scheduleUiRefresh = useCallback(() => {
    if (uiRefreshRafRef.current) return
    uiRefreshRafRef.current = requestAnimationFrame(() => {
      uiRefreshRafRef.current = 0
      forceRender()
    })
  }, [])
  const dirtyRef = useRef(false)
  // serializes save(): overlapping saves (Cmd+S vs autosave timer vs blur) would
  // otherwise race on the write + reparse + setContent sequence
  const saveInFlightRef = useRef(false)
  // set when a save wrote successfully but the editor changed while it was in
  // flight, so the file on disk is already one step behind. save() still counts
  // as succeeded; callers that must not lose data (the close guard) save again.
  const saveIncompleteRef = useRef(false)

  const editorRef = useRef<Editor | null>(null)
  const zoteroControllerRef = useRef<ZoteroDocumentController | null>(null)
  const zoteroSessionGenerationRef = useRef<number | null>(null)
  const editor = useEditor({
    extensions: editorExtensions,
    // Nothing subscribes to Tiptap's delete event. Computing it replays every
    // edit and compares all changed ranges against one another after Replace All.
    enableCoreExtensions: { delete: false },
    content: { type: 'doc', content: [{ type: 'docParagraph' }] },
    editorProps: {
      // Word checks spelling as you type by default; user toggle in Review → Spelling.
      // useEditor re-applies these options on every render, so the value must
      // be the effective one or a re-render undoes the large-document override
      attributes: { class: 'doc-page', spellcheck: spellcheckActive ? 'true' : 'false' },
      // Word/web HTML cleanup: strip mso comments and <o:p>, unwrap <li><p>x</p></li>
      // (docListItem is an inline container; block-level p would shatter the list)
      transformPastedHTML: cleanPastedHtml,
      // plain-text paste takes the insertion point's formatting like typing
      // (Word Keep Text Only) — the default parser misses storedMarks (r172)
      clipboardTextParser: (text, $context, _plain, view) => pasteTextSlice(text, $context, view),
      handleDOMEvents: {
        paste: (_view, event) => {
          const html = event.clipboardData?.getData('text/html') ?? ''
          const armed = beginForeignPaste(html)
          stashPastePayload(
            armed
              ? {
                  html,
                  text: event.clipboardData?.getData('text/plain') ?? '',
                  mode: defaultPasteMode(),
                }
              : null,
          )
          return false
        },
      },
      // foreign-HTML paste, by the armed mode: 'source' fills runs that still
      // have no concrete font after the parse (generic-only family chains
      // like `sans-serif`) with the insertion point's font slots (r181);
      // 'merge' formats the whole fragment like typing at the insertion
      // point, keeping emphasis and structure; 'text' passes through — the
      // handlePaste reroute below sends it down the plain-text lane
      transformPasted: (slice, view) => {
        const mode = consumeForeignPaste()
        if (!mode || mode === 'text') return slice
        slice = new PmSlice(
          fitPastedPictures(slice.content, pictureFitWidthPx(view)),
          slice.openStart,
          slice.openEnd,
        )
        const schema = view.state.schema
        const markType = schema.marks.docTextStyle
        if (!markType) return slice
        const marks = view.state.storedMarks ?? view.state.selection.$from.marks()
        if (mode === 'merge') {
          return new PmSlice(
            mergeFormattingFragment(
              slice.content,
              schema,
              caretStyleMark(marks, schema),
              caretParaFormat(view.state.selection.$from, schema),
            ),
            slice.openStart,
            slice.openEnd,
          )
        }
        const slots = caretFontSlots(marks, markType)
        if (!slots) return slice
        return new PmSlice(
          fillMissingRunFonts(slice.content, slots, schema),
          slice.openStart,
          slice.openEnd,
        )
      },
      // image files dragged from the OS (or a browser) land as inline pictures
      // at the drop point, like Word; other drops keep the default handling
      handleDrop: (_view, event) => {
        const ed = editorRef.current
        const files = imageFilesFromDataTransfer(event.dataTransfer)
        if (!ed || files.length === 0) return false
        return insertImageFilesAtCoords(ed, files, { left: event.clientX, top: event.clientY })
      },
      // clipboard images (screenshots/copied images): become inline images; mixed content
      // with HTML still uses default parsing (text in the HTML takes priority)
      handlePaste: (view, event) => {
        const data = event.clipboardData
        if (!data) return false
        const html = data.getData('text/html')
        // text-mode foreign paste (default setting or chip choice): the whole
        // payload goes down the plain-text lane, formatting like typing
        if (takeTextReroute()) {
          const plain = data.getData('text/plain') || htmlFallbackText(html)
          if (plain) {
            const slice = pasteTextSlice(plain, view.state.selection.$from, view)
            view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView())
            return true
          }
        }
        // a lone unformatted spreadsheet cell is a text paste (the r146 unwrap
        // turns it into text) and takes the insertion point's formatting like
        // typing (r172) — the HTML lanes below keep no marks for it and would
        // land it in the theme font (r176: Sheets cell → Docs pasted as Aptos)
        if (html) {
          const cellText = singleCellPasteText(html)
          if (cellText !== null) {
            const slice = pasteTextSlice(cellText, view.state.selection.$from, view)
            view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView())
            return true
          }
        }
        // web-copied images (r139): "Copy image" in a browser puts a bitmap +
        // an <img src="http..."> HTML fragment + often the URL as text/plain
        // on the clipboard. Detect image-only HTML so the bitmap wins over
        // text parsing, and so a bitmap-less copy can fetch the referenced
        // image instead of pasting nothing (our parse rules are data:-only).
        let htmlImgSrcs: string[] = []
        let htmlHasText = false
        let ownRunPicture = false
        if (html) {
          try {
            const imgDom = new window.DOMParser().parseFromString(html, 'text/html')
            htmlImgSrcs = [...imgDom.querySelectorAll('img')]
              .map((img) => img.getAttribute('src') ?? '')
              .filter(Boolean)
            htmlHasText = (imgDom.body.textContent ?? '').trim().length > 0
            ownRunPicture = [...imgDom.querySelectorAll('img[data-image-meta]')].some(
              (img) => pastedRunPictureAttrs(img as HTMLElement) !== false,
            )
          } catch {
            /* unparseable html: treat as not-an-image copy */
          }
        }
        // remote-only: in-app data: copies carry data-image-meta and must keep
        // going through the DocProtected parse rules (size/align/wrap round-trip
        // preserved); only web copies divert to bitmap/fetch handling
        const imageOnlyHtml =
          htmlImgSrcs.length > 0 &&
          !htmlHasText &&
          htmlImgSrcs.every((src) => /^https?:\/\//i.test(src))
        // pasting block HTML onto an empty paragraph: replace wholesale (ProseMirror's default
        // first-block merge would demote headings to body text; Word keeps the source block format on empty paragraphs)
        const { $from, empty: selEmpty } = view.state.selection
        if (
          !imageOnlyHtml &&
          html &&
          selEmpty &&
          $from.parent.isTextblock &&
          $from.parent.content.size === 0 &&
          $from.depth === 1
        ) {
          try {
            const dom = new window.DOMParser().parseFromString(cleanPastedHtml(html), 'text/html')
            const parsed = PmDOMParser.fromSchema(view.state.schema).parse(dom.body)
            if (parsed.content.childCount > 0) {
              // this lane re-parses and dispatches itself, bypassing
              // transformPasted — apply the armed paste mode to foreign
              // fragments here too (r181; the empty paragraph's pilcrow
              // memory lives in storedMarks, caret-marks.ts)
              let content = parsed.content
              if (isForeignPasteHtml(html)) {
                content = fitPastedPictures(content, pictureFitWidthPx(view))
                const schema = view.state.schema
                const markType = schema.marks.docTextStyle
                const marks = view.state.storedMarks ?? $from.marks()
                if (lastForeignPasteMode() === 'merge') {
                  content = mergeFormattingFragment(
                    content,
                    schema,
                    caretStyleMark(marks, schema),
                    caretParaFormat($from, schema),
                  )
                } else {
                  const slots = markType ? caretFontSlots(marks, markType) : null
                  if (slots) content = fillMissingRunFonts(content, slots, schema)
                }
              }
              view.dispatch(view.state.tr.replaceWith($from.before(1), $from.after(1), content))
              return true
            }
          } catch {
            /* fall back to default paste on parse failure */
          }
        }
        const imageFile = [...data.items]
          .map((item) => (item.kind === 'file' ? item.getAsFile() : null))
          .find((file) => file && imageFileMime(file))
        const text = data.getData('text/plain')
        // image-only copies keep the bitmap even when text/plain carries the
        // source URL (browser "Copy image" does that) — Word pastes the picture
        // a copied picture of a line of text also rides as a bitmap: its markup pastes it back in the line
        if (imageFile && !ownRunPicture && (!text.trim() || imageOnlyHtml)) {
          void imageFileUrl(imageFile).then((url) => {
            const ed = editorRef.current
            if (ed) void insertImageFromDataUrl(ed, url ?? '', 'Image (pasted)')
          })
          return true
        }
        // bitmap-less web image copy: fetch the referenced image(s) through the
        // hardened main-process fetcher (SSRF-guarded, CDN headers) and insert
        if (!imageFile && imageOnlyHtml) {
          void (async () => {
            for (const src of htmlImgSrcs.slice(0, 10)) {
              const ed = editorRef.current
              if (!ed) return
              const fetched = await window.desktop.fetchImage(src)
              if (fetched) {
                await insertImageFromDataUrl(
                  ed,
                  `data:${fetched.mime};base64,${fetched.base64}`,
                  'Image (pasted)',
                )
              }
            }
          })()
          return true
        }
        // text/plain-only Markdown (code blocks, terminals, .md files, LLM
        // output): convert and insert as formatted content instead of literal
        // "## Heading" / "**bold**" characters
        if (!html && text) {
          const markdownHtml = markdownPasteHtml(text)
          if (markdownHtml !== null) {
            try {
              // cleanPastedHtml unwraps <li><p>…</p></li> from loose lists —
              // docListItem only allows inline content and would shatter them.
              const dom = new window.DOMParser().parseFromString(
                cleanPastedHtml(markdownHtml),
                'text/html',
              )
              const parser = PmDOMParser.fromSchema(view.state.schema)
              if (
                selEmpty &&
                $from.parent.isTextblock &&
                $from.parent.content.size === 0 &&
                $from.depth === 1
              ) {
                // same wholesale replace as block HTML onto an empty paragraph
                const parsed = parser.parse(dom.body)
                if (parsed.content.childCount > 0) {
                  view.dispatch(
                    view.state.tr.replaceWith($from.before(1), $from.after(1), parsed.content),
                  )
                  return true
                }
              } else {
                view.dispatch(
                  view.state.tr.replaceSelection(parser.parseSlice(dom.body)).scrollIntoView(),
                )
                return true
              }
            } catch {
              /* fall back to default literal paste on parse failure */
            }
          }
        }
        return false
      },
    },
    onSelectionUpdate: () => scheduleUiRefresh(),
    // typing in the main document takes ribbon routing back from any textbox
    onFocus: () => setActiveSubEditor(null),
    onUpdate: ({ transaction }) => {
      dirtyRef.current = true
      // an edit makes the last file message ("Opened …", "Exported …") stale; streamed
      // content and other non-history transactions keep it
      if (transaction.getMeta('addToHistory') !== false) setStatus('')
      scheduleUiRefresh()
    },
  })
  useEffect(() => {
    saveTrackChangesOptions(tcOptions)
    trackChangesOptionsState.current = tcOptions
    if (!editor) return
    editor.storage.trackChanges.trackMoves = tcOptions.trackMoves
    editor.storage.trackChanges.trackFormatting = tcOptions.trackFormatting
    editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false))
  }, [tcOptions, editor])

  // every header/footer consumer (strips, gaps, heights, preview, AI, save) reads
  // through one resolver, so pending edits, Link to Previous and inheritance agree
  // the section list as Word sees it right now: a deleted break paragraph merges its
  // section into the next, pending breaks are already in `sections`. Derived from the
  // document itself (not the paint-time measurement), so a strip edit lands in the right
  // slot even before the canvas has re-measured
  const hfSectionsMemoRef = useRef<SectionInfo[] | null>(null)
  const hfSections = useMemo(() => {
    if (!editor || sections.length <= 1) return sections
    const present: Array<{ docxIndex: number }> = []
    editor.state.doc.forEach((node) => {
      const di = node.attrs?.docxIndex
      if (typeof di === 'number') present.push({ docxIndex: di })
    })
    const next = liveSections(sections, present as BlockBox[], undefined, delSectBreaks)
    // every transaction re-runs this memo, and a streaming open appends a
    // chunk per frame: a fresh array per chunk re-ran the pagination effect
    // (a synchronous whole-document pass each) for every chunk. Unchanged
    // content keeps the previous identity.
    const prev = hfSectionsMemoRef.current
    if (prev && sameSectionInfos(prev, next)) return prev
    hfSectionsMemoRef.current = next
    return next
    // docVersion: the doc identity is what changes, and it is not a React value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, sections, delSectBreaks, docVersion])
  const hfState = useMemo<HfSectionState>(
    () => ({
      sections: hfSections,
      edits: sectionHfEdits,
      links: hfLinks,
      docStrips: { header, footer, variants: hfVariants },
      parsed: doc?.parsed ?? null,
    }),
    [hfSections, sectionHfEdits, hfLinks, header, footer, hfVariants, doc],
  )
  const hfLinkRows = useMemo(() => hfPictureLinkRows(hfState), [hfState])
  const hfResolveAt = useCallback(
    (si: number, kind: 'header' | 'footer', variant: HfView) =>
      resolveHf(hfState, si, kind, variant),
    [hfState],
  )
  const hfValueAt = useCallback(
    (si: number, kind: 'header' | 'footer', variant: HfView) =>
      resolveHf(hfState, si, kind, variant).value,
    [hfState],
  )
  const hfLinkedAt = (si: number, kind: 'header' | 'footer', variant: HfView) =>
    hfLinked(hfState, si, kind, variant)
  const lastSectionIdx = Math.max(0, hfSections.length - 1)
  const referenceContextRef = useRef<{
    body: unknown
    layout: PageLayout | null
    blocks: readonly Block[]
    lang: string
    value: ReturnType<typeof fieldContextOf>
  } | null>(null)
  const referenceContext = useCallback(() => {
    if (!editor || !doc) return null
    const layout = pageLayoutRef.current
    const cached = referenceContextRef.current
    const lang = getLang()
    if (
      cached?.body === editor.state.doc &&
      cached.layout === layout &&
      cached.blocks === doc.parsed.blocks &&
      cached.lang === lang
    )
      return cached.value
    const value = fieldContextOf(
      editor,
      doc.parsed.blocks,
      fieldPagesOf(editor, layout, zoomLiveRef.current / 100),
      {
        above: t('ribbonCrossRefAbove'),
        below: t('ribbonCrossRefBelow'),
        onPage: (n) => t('ribbonCrossRefOnPage', { n }),
      },
    )
    referenceContextRef.current = {
      body: editor.state.doc,
      layout,
      blocks: doc.parsed.blocks,
      lang,
      value,
    }
    return value
  }, [editor, doc])
  const displayHfFields = useCallback(
    (value: HeaderFooter | null, page: number, story: 'header' | 'footer') => {
      if (!hasHfReferences(value)) return value
      const context = referenceContext()
      return context ? displayHfReferences(value, context, { page, story }) : value
    },
    [referenceContext],
  )
  const shownHeader = hfValueAt(0, 'header', headerAreaView)
  const shownFooter = hfValueAt(lastSectionIdx, 'footer', footerAreaView)
  /** images of the strip an edge area shows (logos etc., display-only; floating shapes render separately) */
  const hfImagesOf = (kind: 'header' | 'footer') =>
    hfResolveAt(
      kind === 'header' ? 0 : lastSectionIdx,
      kind,
      kind === 'header' ? headerAreaView : footerAreaView,
    ).images?.filter((img) => !img.floating)
  /** those, and the floating ones the strip's lines keep off (hfStripImages) */
  const hfStripImagesOf = (kind: 'header' | 'footer') =>
    hfStripImages(
      hfResolveAt(
        kind === 'header' ? 0 : lastSectionIdx,
        kind,
        kind === 'header' ? headerAreaView : footerAreaView,
      ).images,
    )?.filter((img) => !hfImageHangsOnPara(img))
  /**
   * Write an edit made on section `si`'s strip to the part that owns it. `ownerAtOpen`
   * (the owner when the editor opened) refuses a write whose owner moved to an earlier
   * section meanwhile: Link to Previous under an open editor must not overwrite the
   * strip it reconnects to.
   */
  const commitHfAt = (
    si: number,
    kind: 'header' | 'footer',
    variant: HfView,
    next: HeaderFooter,
    ownerAtOpen?: number,
  ): boolean => {
    const target = hfCommitTarget(hfState, si, kind, variant, ownerAtOpen)
    if (!target) return false
    // functional: two commits in one turn (Remove Page Numbers on both strips, an
    // editor exit racing an AI set) must both land
    setSectionHfEdits((m) => ({ ...m, [target.key]: hfTextCommit(m[target.key], next) }))
    return true
  }
  /** a floating header picture moved or resized on section `si`'s strip
   *  (hf-float-edit); false when the strip has no part to take it */
  // the strips as the last change left them: several changes can come between two renders
  const sectionHfEditsRef = useRef(sectionHfEdits)
  const hfEditsRendered = useRef(sectionHfEdits)
  // a render that still holds the state from before a change must not take the change back
  if (hfEditsRendered.current !== sectionHfEdits) {
    hfEditsRendered.current = sectionHfEdits
    sectionHfEditsRef.current = sectionHfEdits
  }
  /** a change made to a strip outside its editor, as one undo step; false when no part takes it */
  const commitHfStripChange = (
    change: (state: typeof hfState) => Pick<typeof hfState, 'edits'> | null,
    join?: boolean,
    field?: HfFieldChange,
  ): boolean => {
    const before = sectionHfEditsRef.current
    const after = change({ ...hfState, edits: before })?.edits
    if (!after || !editor) return false
    sectionHfEditsRef.current = after
    setSectionHfEdits(after)
    const made = { era: hfState.parsed ?? null, ...(field ? { field } : {}) }
    recordHfEdit(editor, hfEditSwaps(before, after, made), join === true)
    return true
  }
  // Edit > Links: what it lists outside the body, and how a change reaches its part
  const commitHfPictureLink: HfLinkHost['set'] = (row, change, join) =>
    commitHfStripChange((state) => withHfPictureLink(state, row, change), join)
  const partFieldLinks = useMemo(
    () => [
      ...hfFieldLinkRows(hfState).flatMap((row) => partFieldLink(row, { in: 'hf', row }) ?? []),
      ...noteFieldLinks('footnote', footnotes),
      ...noteFieldLinks('endnote', endnotes),
    ],
    [hfState, footnotes, endnotes],
  )
  const commitPartFieldLink: PartLinkHost['set'] = (link, change, join) => {
    if (link.type !== 'blockField' || !link.part) return false
    const { part } = link
    if (part.in === 'hf') {
      const { row } = part
      const becomes = change.broken
        ? null
        : { instr: change.instr ?? row.instr, locked: change.locked ?? row.locked }
      return commitHfStripChange((state) => withHfFieldLink(state, row, change), join, {
        row,
        was: { instr: row.instr, locked: row.locked },
        becomes,
      })
    }
    const setList = part.kind === 'footnote' ? setFootnotes : setEndnotes
    setList((list) =>
      list.map((note) =>
        note.id === part.id
          ? {
              ...note,
              linkFieldEdits: {
                ...note.linkFieldEdits,
                [link.index]: { ...note.linkFieldEdits?.[link.index], ...change },
              },
            }
          : note,
      ),
    )
    setNotesDirty(true)
    return true
  }
  /** the document's notes, for an updated link that brings notes of its own */
  const linkNotes: InsertFileNotes = {
    list: (kind) => (kind === 'footnote' ? footnotes : endnotes),
    add: (kind, notes) => {
      ;(kind === 'footnote' ? setFootnotes : setEndnotes)((list) => [...list, ...notes])
      setNotesDirty(true)
    },
  }
  const replayHfEditsRef = useRef((_swaps: HfEditSwap[]) => {})
  replayHfEditsRef.current = (swaps) => {
    const strips = { ...hfState, edits: sectionHfEditsRef.current }
    sectionHfEditsRef.current = replayHfEditSwaps(strips, swaps)
    setSectionHfEdits(sectionHfEditsRef.current)
  }
  useEffect(() => {
    if (!editor) return
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      const strips = replayedHfEdits(transaction)
      if (strips.length > 0) replayHfEditsRef.current(strips)
    }
    editor.on('transaction', onTransaction)
    return () => {
      editor.off('transaction', onTransaction)
    }
  }, [editor])

  /** the floating header picture selected in header editing */
  const hfPictureRef = useRef<HfFloatPick | null>(null)
  const [hfPicture, setHfPicture] = useState<HfFloatPick | null>(null)
  /** where the picture of a strip under `at` leads, as the strip stands now */
  const hfPictureAsShown = (at: HfFloatPick['target']) =>
    hfResolveAt(at.section, at.kind, at.variant).images?.find(
      (img) => img.hlinkDrawing === at.drawing,
    )
  // Insert Link on the selected picture of a header or footer that is no part of
  // its text: the link is the picture's own and one step of the document's history
  const hfPictureAsShownRef = useRef(hfPictureAsShown)
  hfPictureAsShownRef.current = hfPictureAsShown
  const hfPictureLinkRef = useRef<() => PictureLinkTarget | null>(() => null)
  hfPictureLinkRef.current = () => {
    const at = hfPictureRef.current?.target
    const image = at && editor ? hfPictureAsShown(at) : undefined
    if (!at || !editor || !image) return null
    return {
      // the focus goes back to the strip being edited
      editor: hfEditorRef.current?.editor ?? editor,
      pos: -1,
      inline: false,
      link: image.hlink ?? null,
      strip: {
        set: (link, join) =>
          !readMode &&
          !isProtected &&
          commitHfStripChange(
            (state) =>
              withHfPictureHyperlink(state, at.section, at.kind, at.variant, at.drawing, link),
            join,
          ),
      },
    }
  }
  useEffect(() => {
    setStripPictureLinkSource(() => hfPictureLinkRef.current())
    return () => setStripPictureLinkSource(null)
  }, [])

  const commitHfPictureAt = (
    si: number,
    kind: 'header' | 'footer',
    variant: HfView,
    drawing: number,
    edit: HfPictureEdit,
  ): boolean => {
    if (!hfCommitTarget(hfState, si, kind, variant)) return false
    setSectionHfEdits(
      (m) =>
        withHfPictureEdit({ ...hfState, edits: m }, si, kind, variant, drawing, edit)?.edits ?? m,
    )
    return true
  }
  /** pending changes outside the body, refreshed with the revision badge (see storyRevisions memo) */
  const storyRevisionsRef = useRef<StoryRevision[]>([])
  const hfStateRef = useRef(hfState)
  hfStateRef.current = hfState
  // live mirrors: an AI turn applies several decisions between renders
  const footnotesLiveRef = useRef(footnotes)
  footnotesLiveRef.current = footnotes
  const endnotesLiveRef = useRef(endnotes)
  endnotesLiveRef.current = endnotes
  /** accept / reject changes in notes, header / footer parts and textboxes: what comes out, written by `commit` */
  const planStoryRevisions = (
    targets: StoryRevision[],
    mode: 'accept' | 'reject',
    all = false,
  ): StoryRevisionPlan => {
    const live = storyRevisionsRef.current
    const picked = targets
      .map((t) => liveStoryRevision(live, t))
      .filter((r): r is StoryRevision => !!r)
    const plan: StoryRevisionPlan = { parts: [], body: null, commit: () => 0 }
    if (picked.length === 0 && !all) return plan
    const writes: Array<() => void> = []
    const locs = (kind: StoryRevision['story']['kind']) =>
      picked.filter((r) => r.story.kind === kind).map((r) => r.story)
    const nextNotes = { footnote: footnotesLiveRef.current, endnote: endnotesLiveRef.current }
    for (const kind of ['footnote', 'endnote'] as const) {
      const mine = locs(kind)
      if (mine.length === 0 && !all) continue
      const before = nextNotes[kind]
      // Accept All also clears what the models do not show (paragraph marks): every entry replays
      const after = all
        ? resolveNotes(before, mine, mode, true).map((n) =>
            n.revisionsResolved?.some((r) => !r.filter)
              ? n
              : { ...n, revisionsResolved: [...(n.revisionsResolved ?? []), { mode }] },
          )
        : resolveNotes(before, mine, mode)
      nextNotes[kind] = after
      plan.parts.push(...noteChanges(kind, before, after))
      writes.push(() => {
        ;(kind === 'footnote' ? setFootnotes : setEndnotes)(after)
        ;(kind === 'footnote' ? footnotesLiveRef : endnotesLiveRef).current = after
        setNotesDirty(true)
      })
    }
    let state = hfStateRef.current
    const slots = new Map<string, StoryRevision[]>()
    for (const r of picked) {
      if (!r.story.hf) continue
      const key = `${r.story.hf.section}:${r.story.hf.kind}:${r.story.hf.variant}`
      slots.set(key, [...(slots.get(key) ?? []), r])
    }
    const hfTargets = all
      ? ownHfSlots(state).map((slot) => ({
          ...slot,
          revs: slots.get(`${slot.si}:${slot.kind}:${slot.variant}`) ?? [],
        }))
      : [...slots.values()].map((revs) => {
          const { section: si, kind, variant } = revs[0].story.hf!
          return { si, kind, variant, value: ownHf(state, si, kind, variant)?.value, revs }
        })
    for (const slot of hfTargets) {
      const { si, kind, variant, revs } = slot
      let value = slot.value
      if (!value) continue
      let pending = Object.values(state.edits).includes(value)
      // a strip editor open on this part would commit its pre-resolution runs on
      // exit: drain what was typed into the value first, then drop the editor
      const open = hfEditingRef.current
      const handle = hfEditorRef.current
      if (handle && open && open.kind === kind && open.owner === si) {
        const typed = handle.changed()
        writes.push(() => handle.discard())
        if (typed) {
          value = typed
          pending = true
        }
      }
      const next = resolveHfValue(
        value,
        revs.map((r) => r.story),
        mode,
        pending,
        all,
      )
      plan.parts.push({ where: kind, before: value, after: next })
      const target = hfCommitTarget(state, si, kind, variant)
      if (!target) continue
      state = { ...state, edits: { ...state.edits, [target.key]: next } }
      const after = state
      writes.push(() => {
        commitHfAt(si, kind, variant, next)
        hfStateRef.current = after
      })
    }
    if (editor) {
      const tr = editor.state.tr.setMeta(TRACK_IGNORE, true)
      const byPos = new Map<number, StoryRevision[]>()
      for (const r of picked) {
        if (r.story.textbox)
          byPos.set(r.story.textbox.pos, [...(byPos.get(r.story.textbox.pos) ?? []), r])
      }
      for (const [pos, revs] of byPos) {
        const node = tr.doc.nodeAt(pos)
        const boxes = node?.attrs?.textboxes as TextboxDisplay[] | null | undefined
        if (!node || !boxes) continue
        tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          textboxes: resolveTextboxes(
            boxes,
            revs.map((r) => r.story),
            mode,
          ),
        })
      }
      if (tr.docChanged) plan.body = tr
      writes.push(() => {
        if (tr.docChanged) editor.view.dispatch(tr)
        // the list a follow-up in the same turn reads must already show the outcome
        storyRevisionsRef.current = [
          ...collectHfRevisions(state),
          ...collectTextboxRevisions(editor.state.doc),
          ...collectNoteRevisions(editor.state.doc, 'footnote', nextNotes.footnote),
          ...collectNoteRevisions(editor.state.doc, 'endnote', nextNotes.endnote),
        ]
      })
    }
    plan.commit = () => {
      for (const write of writes) write()
      dirtyRef.current = true
      return picked.length
    }
    return plan
  }
  const applyStoryRevisions = (
    targets: StoryRevision[],
    mode: 'accept' | 'reject',
    all = false,
  ): number => planStoryRevisions(targets, mode, all).commit()
  const setHfLink = (si: number, kind: 'header' | 'footer', variant: HfView, on: boolean) => {
    if (
      on &&
      !window.confirm(t(kind === 'header' ? 'appHfLinkConfirmHeader' : 'appHfLinkConfirmFooter'))
    )
      return
    // the open editor holds the strip being discarded: it must not commit it anywhere
    if (on) hfEditorRef.current?.discard()
    if (!withHfLink(hfState, si, kind, variant, on)) return
    setSectionHfEdits(
      (m) => withHfLink({ ...hfState, edits: m }, si, kind, variant, on)?.edits ?? m,
    )
    setHfLinks((l) => withHfLink({ ...hfState, links: l }, si, kind, variant, on)?.links ?? l)
  }
  const setHfDistance = (si: number, kind: 'header' | 'footer', twips: number) => {
    // `si` indexes the live list; the saved list (what the save rewrites) is matched by its break paragraph
    const live = hfSections[si]
    const saved = live ? sections.findIndex((s) => s.lastBlockIndex === live.lastBlockIndex) : -1
    const cur = (saved >= 0 ? sections[saved].settings : undefined) ?? section
    if (!cur) return
    const next = { ...cur, [kind === 'header' ? 'headerDist' : 'footerDist']: twips }
    if (saved >= 0) editSectionSettings((_s, i) => (i === saved ? next : null))
    if (sections.length <= 1 || saved < 0 || saved === sections.length - 1) {
      setSection(next)
      setSectionDirty(true)
    } else setSectionsDirty((d) => (d.includes(saved) ? d : [...d, saved]))
  }

  // textbox sub-editors: re-render the ribbon on focus/selection changes and
  // mark the document dirty when their content changes
  useEffect(
    () =>
      subscribeSubEditorState((docChanged) => {
        if (docChanged) dirtyRef.current = true
        scheduleUiRefresh()
      }),
    [scheduleUiRefresh],
  )

  useEffect(() => {
    if (cap('recents')) void window.desktop.getRecentFiles().then(setRecent)
    const loadSettings = () => void window.desktop.getAiSettings().then(setSettings)
    loadSettings()
    return window.desktop.onAiSettingsChanged?.(loadSettings)
  }, [])

  useEffect(() => {
    // the collapsed state of a narrow viewport is not the user's preference for wide ones
    if (aiEnabled && !isNarrowViewport()) rememberAiPanelOpen('aidocs.showAi', showAi)
  }, [aiEnabled, showAi])

  useEffect(() => {
    saveLeftPane(leftPane)
  }, [leftPane])

  const spellcheckWasOn = useRef(spellcheckActive)
  const respellKickBusy = useRef(false)
  // bumped by the context menu after Add to Dictionary / a language change:
  // the session checker is updated but existing squiggles only refresh on typing
  const [respellNonce, setRespellNonce] = useState(0)
  const respellNonceSeen = useRef(0)
  // spell-diag trace: squiggle losses in the field are intermittent and
  // platform-bound, so the toggle/kick lifecycle leaves a line in
  // userData/spell-diag.log for support to collect (never breaks the app)
  const spellDiag = (line: string) => {
    try {
      window.desktop.spellDiag?.(line)
    } catch {
      /* diagnostics only */
    }
  }
  useEffect(() => {
    let cancelRespellKick = () => {}
    localStorage.setItem(SPELLCHECK_KEY, spellcheck ? '1' : '0')
    spellDiag(
      `toggle spellcheck=${spellcheckActive} platform=${navigator.platform} composing=${editor.view.composing}`,
    )
    // setOptions (not a direct DOM write): ProseMirror re-applies editorProps
    // attributes on every updateState, so only the props route sticks
    editor.setOptions({
      editorProps: {
        ...editor.options.editorProps,
        attributes: {
          ...(editor.options.editorProps.attributes as Record<string, string>),
          spellcheck: spellcheckActive ? 'true' : 'false',
        },
      },
    })
    // Blink only respells an editable as a consequence of real (trusted)
    // typing of a word-committing character inside it. A retest ruled
    // everything else out pixel by pixel: attribute flips, focus cycles (the
    // first attempt at this fix), script or execCommand edits, fresh DOM
    // nodes, session spellchecker kicks, synthetic clicks and arrow keys —
    // even a typed zero-width space — existing typos stay unmarked. So on the
    // re-enable transition, have the main process type one trusted space at
    // the caret and remove it again by script (a trusted Backspace would work
    // too, but its deletion re-suppresses the caret paragraph's markers).
    // ProseMirror must not see any of it: its DOM observer is paused (no
    // transaction, no history entry, no dirty flag) and a capture-phase key
    // shield keeps its keymap and other key handlers out of the round trip —
    // the same shield also tells us when the keystroke has actually landed.
    const respellRequested = respellNonce !== respellNonceSeen.current
    if (spellcheckActive && (!spellcheckWasOn.current || respellRequested)) {
      let attempts = 0
      // cancel a pending retry/rAF if the effect re-runs (another off/on) or the
      // component unmounts — two overlapping kick chains would each pause the DOM
      // observer and install the key shield, swallowing keystrokes twice
      let cancelled = false
      let rafId = 0
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      cancelRespellKick = () => {
        cancelled = true
        if (rafId) cancelAnimationFrame(rafId)
        if (retryTimer !== undefined) clearTimeout(retryTimer)
      }
      const runKick = () => {
        if (cancelled) return
        const view = editor.view
        const dom = view.dom
        if (!dom.isConnected) return spellDiag('kick abandoned: editor gone')
        if (!spellcheckActiveRef.current) return spellDiag('kick canceled: toggled off again')
        // a live IME composition (French dead keys, CJK input) or an in-flight
        // kick used to make the re-enable return silently, so existing typos
        // were never re-marked (one "the toggle worked only once" path).
        // Retry for a few seconds instead of dropping the kick.
        // a spelling suggestion still landing (Blink round trip + grace) must
        // not be snapshotted mid-edit: the scrub would restore the old text
        const editing = spellingEditInFlight()
        if (view.composing || respellKickBusy.current || editing) {
          spellDiag(
            `kick deferred composing=${view.composing} busy=${respellKickBusy.current} editing=${editing} attempt=${attempts}`,
          )
          if (attempts++ < 8) {
            // keep later suggestions held while this kick waits its turn
            if (respellRequested) requestRespellKick()
            retryTimer = setTimeout(runKick, 600)
          } else spellDiag('kick gave up after retries')
          return
        }
        respellKickBusy.current = true
        const endKick = beginRespellKick()
        spellDiag('kick start')
        const sub = getActiveSubEditor()
        const prev = document.activeElement as HTMLElement | null
        // the caret can sit pages away from the viewport (last edit position);
        // focusing and typing there scrolls it into view and the toggle
        // "jumps to another page". Pin the scroller
        // for the whole round trip: the reset runs inside the scroll event,
        // before paint, so no jump ever shows.
        const scroller = scrollContainerRef.current
        const pinTop = scroller?.scrollTop ?? 0
        const pinLeft = scroller?.scrollLeft ?? 0
        const pinScroll = () => {
          if (!scroller) return
          if (scroller.scrollTop !== pinTop) scroller.scrollTop = pinTop
          if (scroller.scrollLeft !== pinLeft) scroller.scrollLeft = pinLeft
        }
        scroller?.addEventListener('scroll', pinScroll, true)
        view.focus() // puts the DOM caret where the state says it is
        const sel = window.getSelection()
        // typing over a range would replace it — kick from a caret instead;
        // view.focus() below restores the real selection from PM state after
        if (sel && !sel.isCollapsed) sel.collapseToEnd()
        // the kick inserts exactly one space at the caret; snapshot the caret
        // text node so the scrub can restore it byte-identically
        const caretNode = sel?.anchorNode
        const caretText = caretNode instanceof Text ? caretNode : null
        const caretData = caretText?.data ?? null
        let sawKick = false
        let kickDown = false
        let kickPress = false
        // shield: PM's keymap must not see the kick, and the user's own keys
        // must not mutate the DOM while the observer is paused (the dwell
        // below makes that window user-noticeable on Windows) — swallow them.
        // Exactly one space keydown and the keypress it produces pass (the
        // kick); a later user space would land behind PM's back too
        const shield = (e: KeyboardEvent) => {
          let pass = false
          if (e.key === ' ') {
            if (e.type === 'keydown' && !kickDown) pass = kickDown = true
            else if (e.type === 'keypress' && !kickPress) pass = kickPress = true
          }
          if (pass && e.type === 'keypress') sawKick = true
          else if (!pass) e.preventDefault()
          e.stopPropagation()
        }
        document.addEventListener('keydown', shield, true)
        document.addEventListener('keypress', shield, true)
        const observer = (
          view as unknown as { domObserver: { stop: () => void; start: () => void } }
        ).domObserver
        observer.stop()
        const scrub = () => {
          // caret in a text node: remove exactly the one inserted character.
          // deleteData keeps the node's other spell markers alive — a whole
          // `data` reassignment would wipe the paragraph's fresh squiggles.
          if (caretText && caretData !== null && caretText.data !== caretData) {
            const now = caretText.data
            if (now.length === caretData.length + 1) {
              let i = 0
              while (i < caretData.length && now[i] === caretData[i]) i++
              caretText.deleteData(i, 1)
            }
            if (caretText.data !== caretData) caretText.data = caretData
            return
          }
          // the space landed elsewhere: Blink canonicalizes the insertion point
          // (end of a link, mark boundary, empty paragraph) into a sibling or
          // fresh text node — the caret it left sits right after the space
          if (!sawKick) return
          const after = window.getSelection()
          const node = after?.anchorNode
          if (!(node instanceof Text) || !after || after.anchorOffset === 0) return
          if (node === caretText) return
          const ch = node.data[after.anchorOffset - 1]
          if (ch === ' ' || ch === '\u00a0') node.deleteData(after.anchorOffset - 1, 1)
        }
        void window.desktop
          .respellKick()
          .catch(() => undefined)
          .then(async () => {
            try {
              // the IPC can resolve before the input pipeline delivers the
              // keystroke — wait for the shield to see it (or give up quietly:
              // a kick that never landed left nothing to scrub)
              const deadline = Date.now() + 800
              while (!sawKick && Date.now() < deadline) {
                await new Promise((r) => setTimeout(r, 30))
              }
              // Blink respells from an idle task and drops the answer if the text
              // changed meanwhile: scrub behind the task and the checker's reply
              if (sawKick) {
                await new Promise<void>((r) => {
                  if (typeof requestIdleCallback === 'function')
                    requestIdleCallback(() => r(), { timeout: 400 })
                  else setTimeout(r, 250)
                })
                await new Promise((r) => setTimeout(r, /win/i.test(navigator.platform) ? 900 : 150))
              }
              scrub()
            } finally {
              // a throw anywhere above must not leave the DOM observer stopped,
              // the capture-phase key shield swallowing the user's keystrokes,
              // or the busy latch held — any of those outlives the toggle and
              // reads as "spellcheck died for good, even new typing").
              observer.start()
              document.removeEventListener('keydown', shield, true)
              document.removeEventListener('keypress', shield, true)
              respellKickBusy.current = false
              spellDiag(`kick done landed=${sawKick}`)
              // the kick already focused the main editor and collapsed the
              // range, so the selection/textbox-routing/focus resync must run
              // whenever the editor is still live — including a still-mounted
              // re-toggle (cancelled) — or the user is left typing in the body
              // with a dropped selection. Only a detached/destroyed view (where
              // focus would throw) is skipped.
              if (dom.isConnected) {
                view.focus() // resync the DOM selection from PM state
                // ribbon toggle during textbox editing: keep the routing and
                // hand the keyboard back where it was — typing must not replace
                // the box
                if (sub) {
                  setActiveSubEditor(sub)
                  if (prev && prev !== dom) prev.focus({ preventScroll: true })
                }
                // unpin after the focus resync so its selection scroll is caught too
                pinScroll()
              }
              // always drop the pin listener, even on a torn-down round trip
              scroller?.removeEventListener('scroll', pinScroll, true)
              // a spelling suggestion picked meanwhile applies now, on the scrubbed text
              endKick()
            }
          })
      }
      rafId = requestAnimationFrame(runKick)
    }
    spellcheckWasOn.current = spellcheckActive
    respellNonceSeen.current = respellNonce
    return () => cancelRespellKick()
  }, [editor, spellcheck, spellcheckActive, respellNonce])

  // Ctrl/⌘+wheel zoom: Chromium delivers a trackpad pinch as ctrlKey wheel
  // events with small fractional deltas (kept continuous), while a mouse notch
  // steps ten percentage points. Must be non-passive to preventDefault.
  // The viewport point under the cursor is stashed for the zoom layout effect
  // below so the content there stays put (public #238); set only when the zoom
  // actually changes, else a clamped tick would leave a stale anchor behind.
  const zoomAnchorRef = useRef<{ vx: number; vy: number } | null>(null)
  useEffect(() => {
    const zoomWheel = createZoomWheelClassifier()
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      if (!(e.target as HTMLElement | null)?.closest?.('.editor-scroll')) return
      e.preventDefault()
      const intent = zoomWheel.feed(e, e.timeStamp)
      if (!intent) return
      const rect = scrollContainerRef.current?.getBoundingClientRect()
      const anchor = rect ? { vx: e.clientX - rect.left, vy: e.clientY - rect.top } : null
      setZoom((z) => {
        const next = nextDocsZoom(z, intent, e.deltaY)
        if (next !== z) zoomAnchorRef.current = anchor
        return next
      })
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => window.removeEventListener('wheel', onWheel)
  }, [])

  // Keep the document point under the anchor (cursor for wheel zoom, viewport
  // center otherwise) fixed across a zoom change. Runs after the zoomed layout
  // is committed, so the page box is read post-zoom and the pre-zoom box is
  // derived from it: CSS zoom scales the box linearly, the top edge is a fixed
  // scroller padding, and `.doc-zoom` is margin-auto centered until it overflows.
  // The pre-zoom scroll offsets come from the last scroll event: a zoom-out can
  // shrink the overflow and clamp them before this effect gets to read them.
  const scrollPosRef = useRef({ left: 0, top: 0 })
  const prevZoomRef = useRef(zoom)

  // ---- protection enforcement (Review > Protect Document) ----
  const editRestriction = protection?.enforced ? protection.edit : null
  /** modify password set but not entered: honor-system write lock, document read-only */
  const writeLocked = !!writeProtection?.hash && !modifyUnlocked
  /** body is read-only (readOnly/forms/comments restriction or write lock) */
  const docProtected =
    writeLocked ||
    editRestriction === 'readOnly' ||
    editRestriction === 'forms' ||
    editRestriction === 'comments'
  /** a view-only UniWork document reuses the protection read-only mode */
  const isProtected = docProtected || uniwork.readOnly
  const [replaceIcon, setReplaceIcon] = useState<((src: string) => Promise<void>) | null>(null)
  const pictureEditAllowed = useRef(false)

  /** comments restriction: body read-only but adding comments stays allowed (or server comments on a view-only copy per D4) */
  const commentsAllowed = uniwork.readOnly
    ? serverMode !== null && serverMode.level !== 'view'
    : !writeLocked && editRestriction === 'comments'
  /**
   * Read-only protection with regions open to everyone (Word's editing
   * exceptions, w:permStart w:edGrp="everyone"): those regions stay editable
   * and highlighted, the rest of the body stays locked (PermRegionsExtension).
   */
  const permRegionsActive = useMemo(
    () =>
      !uniwork.readOnly &&
      !writeLocked &&
      editRestriction === 'readOnly' &&
      !!doc?.parsed.blocks.some(
        (block) =>
          block.permEditable === true ||
          block.runs?.some((r) => !!r.permBoundary) ||
          block.table?.rows.some((row) =>
            row.some(
              (cell) =>
                cell.permEditable ||
                cell.richParas?.some((p) => p.runs.some((r) => !!r.permBoundary)),
            ),
          ),
      ),
    [uniwork.readOnly, writeLocked, editRestriction, doc],
  )
  /** trackedChanges restriction: editing allowed, revision recording forced on */
  const trackChangesForced = !writeLocked && editRestriction === 'trackedChanges'
  pictureEditAllowed.current = !isProtected && !trackChangesForced && !readMode

  // the trackedChanges restriction keeps the recorder on (the ribbon toggle is disabled)
  useEffect(() => {
    if (trackChangesForced && !trackChanges) setTrackChanges(true)
  }, [trackChangesForced, trackChanges])

  // Read Mode / Protect Document: the document becomes read-only; Esc leaves Read Mode.
  // A phased open stays editable (the append boundary is guarded by
  // StreamingTailGuardExtension; saves wait for the full content).
  useEffect(() => {
    if (!editor) return
    setPermRegionsEnabled(editor, permRegionsActive)
    setEditorEditable(editor, !readMode && !refusedMessage && (!isProtected || permRegionsActive))
    scheduleUiRefresh()
    if (!readMode) return
    return installReadModeEscape(() => setReadMode(false))
  }, [editor, readMode, isProtected, permRegionsActive, refusedMessage, scheduleUiRefresh])

  const ownAuthor = useSyncExternalStore(onAuthorNameChanged, authorName)

  // Track Changes: the recorder plugin reads its toggle from extension storage
  useEffect(() => {
    if (!editor) return
    const storage = editor.storage.trackChanges as TrackChangesStorage
    storage.enabled = trackChanges
    storage.author = ownAuthor
  }, [editor, trackChanges, ownAuthor])

  // forms protection locks the body but the form's own checkboxes stay
  // clickable; Read Mode and a still-loading document keep them read-only
  useEffect(() => {
    if (!editor) return
    editor.storage.checkboxToggle.formsFill =
      !writeLocked && editRestriction === 'forms' && !readMode && !docLoading
  }, [editor, writeLocked, editRestriction, readMode, docLoading])

  // outline view (View ▸ Outline View) folds: the plugin draws the ⊕/⊖ handles
  // and hides folded heading rows only while the view mode is outline; leaving
  // the view clears the collapsed set (view state, not document state)
  useEffect(() => {
    if (!editor) return
    editor.commands.setOutlineViewActive(viewMode === 'outline')
  }, [editor, viewMode])

  // story view (View ▸ Story View): the plugin draws the margin markers and
  // keeps typed text off the document's hidden formatting, only while the view
  // mode is story
  useEffect(() => {
    if (!editor) return
    if (viewMode !== 'story') {
      viewBeforeStory.current = viewMode
      setStoryFontOpen(false)
    }
    editor.commands.setStoryViewActive(viewMode === 'story')
    editor.commands.setStoryViewFocus(viewMode === 'story' && storyFocus)
  }, [editor, viewMode, storyFocus])

  // Backstop for paths that bypass the view buttons (read-only opens land in read mode)
  useEffect(() => {
    if (readMode && viewMode !== 'print') setViewMode('print')
  }, [readMode, viewMode])

  // window title follows the document, so the OS window list and Switch Window show file names
  useEffect(() => {
    document.title = doc ? doc.fileName : 'UniWork Docs'
  }, [doc])

  useEffect(() => window.desktop.onTeardown?.(() => setTornDown(true)), [])

  // keep the native View menu's checkmarks (AI Sidebar / Dark Mode) in sync
  // (the IPC field keeps its historical darkCanvas name)
  useEffect(() => {
    window.desktop.reportViewMenuState?.({ aiSidebar: showAi, darkCanvas: darkPage })
  }, [showAi, darkPage])

  // Crash-recovery copy: while the document is dirty, push a serialized
  // copy to the main process every 30s; a normal save (or discarding on close) removes
  // it, and reopening the file offers Restore/Discard when a newer copy exists.
  useEffect(() => {
    // recovery copies live under the desktop userData dir: no local disk, no timer
    if (tornDown || !cap('autoSaveToDisk')) return
    // serializing blocks the page: between the user's inputs, not on top of them
    const composingNow = () => {
      const view = fileCtxRef.current.editor?.view
      return !!view && view.composing
    }
    let cancelWait = () => {}
    const timer = window.setInterval(() => {
      cancelWait()
      cancelWait = runWhenInputIdle(
        () => {
          // still composing after the longest wait: the next tick takes it
          if (!composingNow()) void writeRecoveryCopyImpl(fileCtxRef.current)
        },
        { busy: composingNow },
      )
    }, 30_000)
    return () => {
      window.clearInterval(timer)
      cancelWait()
    }
  }, [tornDown])

  // web bridge: serialize the live document on demand (server PDF export of unsaved edits)
  useEffect(
    () =>
      window.desktop.provideDocBytes?.(async () => {
        const bytes = await buildDocBytesImpl(fileCtxRef.current)
        return bytes ? (bytes.slice().buffer as ArrayBuffer) : null
      }),
    [],
  )

  // MCP bridge: let an external agent drive this visible editor. Commands arrive
  // from the shell main process and run against the live ctx (refs refresh per render).
  useEffect(() => {
    if (tornDown || !editor) return
    return installMcpBridge({ getCtx: () => fileCtxRef.current })
  }, [tornDown, editor])

  // Recompute the document-level line-height factor while editing:
  // docStyleCss decides it once at parse time, so typing CJK into a blank document
  // kept the Western factor until save/reopen (whole page ~8% shorter than the file).
  useEffect(() => {
    setLiveDocCjk(null)
    liveDocCjkRef.current = null
  }, [doc])
  useEffect(() => {
    if (!editor) return
    const recompute = () => {
      let has = false
      editor.state.doc.descendants((node) => {
        if (has) return false
        if (node.isText && node.text && textHasCjk(node.text)) has = true
        return !has
      })
      liveDocCjkRef.current = has
      setLiveDocCjk(has)
    }
    let timer = 0
    // the whole-document scan only runs when the answer could have flipped:
    // CJK text arriving, content being deleted (the last of it could go), or
    // an unknown step kind. A rescan after every pause made long documents
    // lag (issue #2781); the fast paths answer from the touched text alone.
    const onUpdate = ({
      transaction,
      appendedTransactions,
    }: {
      transaction: Transaction
      appendedTransactions: Transaction[]
    }) => {
      window.clearTimeout(timer)
      const batch = [transaction, ...appendedTransactions]
      if (batch.some((tr) => textHasCjk(touchedText(tr) ?? ''))) {
        liveDocCjkRef.current = true
        setLiveDocCjk(true)
        return
      }
      if (liveDocCjkRef.current === true && !batch.some(deletedAnything)) return
      if (liveDocCjkRef.current === false && batch.every((tr) => touchedText(tr) !== null)) return
      timer = window.setTimeout(recompute, 300)
    }
    editor.on('update', onUpdate)
    return () => {
      window.clearTimeout(timer)
      editor.off('update', onUpdate)
    }
  }, [editor])

  // Split pane: keep the read-only bottom copy in sync with the editor (debounced)
  useEffect(() => {
    if (!splitView || !editor) return
    const sync = () => setSplitHtml(scriptFontHtml(editor.getHTML()))
    sync()
    let timer = 0
    const onUpdate = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(sync, 300)
    }
    editor.on('update', onUpdate)
    return () => {
      window.clearTimeout(timer)
      editor.off('update', onUpdate)
    }
  }, [splitView, editor])

  // Mixed-paper menu export: after the preview mounts and renders, the merge export resumes automatically
  const pendingMixedExportRef = useRef<PendingPdfExport | false>(false)
  // deferrals bump this so the effect re-arms even when the preview is already open
  const [pendingExportTick, setPendingExportTick] = useState(0)
  // Print dialog (Word-style preview + range); the pagination preview is its print source
  const [showPrintDialog, setShowPrintDialog] = useState(false)
  const showPrintDialogRef = useRef(false)
  showPrintDialogRef.current = showPrintDialog
  // Chromium is capturing the live .pv-page sheets: Escape / Close must not unmount them
  const [exportLocksPreview, setExportLocksPreview] = useState(false)
  // the dialog auto-opened the pagination preview: close it again with the dialog
  const printAutoOpenedPreviewRef = useRef(false)

  /** App state bundle for the extracted file actions (file-actions.ts); refreshed every render. */
  const fileCtxRef = useRef<FileActionContext>(null as unknown as FileActionContext)
  const seenAliasSeqRef = useRef(0)
  // style-pane previews patch the parsed styles; a font-settle rebuild must keep them
  const liveStylesRef = useRef<{ parsed: ParsedDocFull; styles: Map<string, StyleInfo> } | null>(
    null,
  )
  fileCtxRef.current = {
    editor,
    doc,
    dirtyRef,
    saveInFlightRef,
    saveIncompleteRef,
    pendingMixedExportRef,
    bumpPendingExportTick: () => setPendingExportTick((n) => n + 1),
    printAutoOpenedPreviewRef,
    setShowPrintDialog,
    setStatus,
    refusedMessage,
    setRefusedMessage,
    setRecent,
    setShowAi,
    setDoc,
    setAiPanelKey,
    setDocCss,
    setDocLoading,
    setReadMode,
    setLargeDocSpellOff,
    setShowPagePreview,
    section,
    sectionDirty,
    sections,
    sectionsDirty,
    trailingStartType,
    setSection,
    setSections,
    setSectionDirty,
    setSectionsDirty,
    setTrailingStartType,
    pageColor,
    pageColorDirty,
    setPageColor,
    setPageColorDirty,
    header,
    headerDirty,
    footer,
    footerDirty,
    setHeader,
    setHeaderDirty,
    setFooter,
    setFooterDirty,
    hfVariants,
    hfVariantsDirty,
    setHfVariants,
    setHfVariantsDirty,
    sectionHfEdits,
    setSectionHfEdits,
    pageCount: pageInfo.total,
    hfPage: (sectionEnd, variant) => {
      const layout = layoutNow()
      const liveSections = lastSecListRef.current ?? sections
      if (!layout?.slices.length) return null
      const si = liveSections.findIndex((s) => s.lastBlockIndex === sectionEnd)
      if (si < 0) return null
      const numbers = pageNumbers(layout.slices, liveSections)
      const counts = sectionPageCounts(layout.slices)
      const first = layout.slices.findIndex((slice) => slice.section === si)
      const i = layout.slices.findIndex(
        (slice, index) =>
          slice.section === si &&
          (variant === 'first'
            ? index === first
            : variant === 'even'
              ? numbers[index] % 2 === 0 && (!liveSections[si].titlePg || index !== first)
              : (!liveSections[si].titlePg || index !== first) &&
                (!evenOddHf || numbers[index] % 2 === 1)),
      )
      return i < 0
        ? null
        : {
            display: formatPageNumber(numbers[i], liveSections[si].pageNumberFmt),
            sectionPages: counts[i],
          }
    },
    hfLinks,
    setHfLinks,
    titlePg,
    titlePgDirty,
    evenOddHf,
    evenOddHfDirty,
    setTitlePg,
    setTitlePgDirty,
    setEvenOddHf,
    setEvenOddHfDirty,
    mirrorMargins,
    mirrorMarginsDirty,
    drawingGridEdit,
    setDrawingGridEdit,
    setMirrorMargins,
    setMirrorMarginsDirty,
    pgNumEdit,
    pgNumDirtySections,
    setPgNumEdit,
    setPgNumDirtySections,
    pendingNumbering,
    numberingDirty,
    setPendingNumbering,
    styleUpserts,
    setStyleUpserts,
    defaultFonts,
    setDefaultFonts,
    fontSettingsVersionRef,
    settleFontSettings: async () => {
      await fontSettingsPendingRef.current?.catch(() => {})
      // an undo just before a save may not have rendered: the context would hold the undone values
      flushSync(() => forceRender())
      return fileCtxRef.current
    },
    comments,
    commentsDirty,
    setComments,
    setCommentsDirty,
    setShowComments,
    setCommentPanelOpen,
    setCommentPopup,
    setCommentComposing,
    watermark,
    watermarkDirty,
    setWatermark,
    setWatermarkDirty,
    watermarkStyle,
    setWatermarkStyle,
    watermarkPicture,
    setWatermarkPicture,
    inkAnnotations,
    inksDirty,
    setInkAnnotations,
    setInksDirty,
    setInkTool,
    footnotes,
    endnotes,
    notesDirty,
    setFootnotes,
    setEndnotes,
    setNotesDirty,
    sources,
    sourcesDirty,
    setSources,
    setSourcesDirty,
    zoteroDocumentData,
    zoteroDocumentDataDirty,
    setZoteroDocumentData,
    setZoteroDocumentDataDirty,
    themeFormat,
    themeFormatDirty,
    setThemeFormat,
    setThemeFormatDirty,
    themeFonts,
    themeFontsDirty,
    themeColors,
    themeColorsDirty,
    setThemeFonts,
    setThemeFontsDirty,
    setThemeColors,
    setThemeColorsDirty,
    trackChanges,
    setTrackChanges,
    trackRevisionsDirty,
    setTrackRevisionsDirty,
    protection,
    protectionDirty,
    setProtection,
    setProtectionDirty,
    writeProtection,
    writeProtectionDirty,
    setWriteProtection,
    setWriteProtectionDirty,
    removePersonalInfo,
    removePersonalInfoDirty,
    setRemovePersonalInfo,
    setRemovePersonalInfoDirty,
    onWriteProtectionLoaded: (wp) => {
      setModifyUnlocked(!wp?.hash)
      setModifyPwdPrompt(wp?.hash ? { value: '', errorKey: '' } : null)
    },
    promptDocxPassword: (info) =>
      setDocPwdPrompt({ path: info.path, name: info.name, value: '', errorKey: '', busy: false }),
    promptAppOnlyEncrypted: (info) => setAppOnlyEncrypted({ name: info.name }),
  }

  const loadFile = useCallback(async (result: OpenDocxResult) => {
    const outcome = await loadFileImpl(fileCtxRef.current, result)
    // a failed open with no document yet (boot, or the open that superseded the
    // boot open) must land on blank instead of the "Opening…" screen
    if (
      outcome === 'failed' &&
      !fileCtxRef.current.doc &&
      (await newFileImpl(fileCtxRef.current)) === undefined
    )
      return 'superseded'
    return outcome
  }, [])
  const resetFile = useCallback(() => newFileImpl(fileCtxRef.current), [])
  const commitOpenedFile = useCallback(
    async (result: OpenDocxResult) => {
      if (!result) return
      openingSave.current = null // a different open must not inherit the startup request
      const outcome = await loadFile(result)
      // LAG-F1 (web frame): the document is mounted; the lag detector's settle stamp starts now
      if (outcome === 'ok') window.desktop.noteDocumentMounted?.()
    },
    [loadFile],
  )

  // file renamed externally (renamed in the shell Home list) → sync the save path and title-bar file name (content unchanged)
  useEffect(
    () =>
      window.desktop.onRenamedDocx(({ oldPath, newPath }) => {
        noteDocumentRenamed(oldPath, newPath)
        setDoc((prev) => {
          if (!prev || prev.filePath !== oldPath) return prev
          const renamed = {
            ...prev,
            filePath: newPath,
            fileName: newPath.split(/[\\/]/).pop() ?? prev.fileName,
            // moved into the UniWork store: no longer a converted temp copy
            suggestSaveAs: undefined,
          }
          // nothing was read again: what a run captured beside the text still applies
          sideKeyRef.current.set(renamed, sideKeyRef.current.get(prev) ?? prev)
          return renamed
        })
      }),
    [],
  )

  /** the question of the start goes with what the window was opened for, also when it is late */
  const dropStartQuestion = useCallback(() => {
    void bootAskedRef.current?.then(
      (asked) => asked && discardHanded(aiHanded.current, asked),
      () => {},
    )
  }, [aiHanded])

  useEffect(() => {
    if (!editor) return
    // The shell holds the previous tab on screen until this view has its editor,
    // so dropping a .docx never flashes a blank white view. A timer, not
    // requestAnimationFrame: this view is still hidden and gets no frames.
    window.setTimeout(() => window.desktop.signalTabReady?.(), 0)
    const unsubscribe = window.desktop.onOpenDocx((result) => {
      void commitOpenedFile(result)
    })
    // With no pending file the window lands directly in the editor on a blank document
    // (the AI panel carries the generate-from-prompt flow). StrictMode runs the mount
    // effect twice but the pending queues can only be consumed once, so the consume
    // Promise lives in a ref and its result is processed only once.
    // into the line the moment it answers, so that a file or person that changes while the
    // window still loads does not get it
    bootAskedRef.current ??= window.desktop.consumeAiPreset().then((queued) => {
      if (!queued?.text) return null
      setShowAi(true)
      localStorage.setItem('aidocs.showAi', '1')
      const asked = {
        text: queued.text,
        nonce: Date.now(),
        autoRun: queued.autoRun !== false,
        delayMs: 120,
        ...(queued.displayText ? { displayText: queued.displayText } : {}),
        ...(isWebFrame() ? { uniworkOnly: true } : {}),
      }
      setAiPreset(asked)
      return asked
    })
    bootPendingRef.current ??= Promise.all([
      window.desktop.consumePendingOpenDocx(),
      // Still consume the one-shot new-blank flag so it doesn't leak into the next open
      window.desktop.consumeNewBlankDoc(),
      window.desktop.consumeAiDocContent(),
      bootAskedRef.current,
    ])
    void bootPendingRef.current
      .then(async ([pending, , aiContent, asked]) => {
        if (bootHandledRef.current) return
        bootHandledRef.current = true
        // A failed open (corrupt file etc.) falls back to a blank document —
        // otherwise the tab shows "Opening…" forever with only a status-bar
        // line explaining why (github.com/genspark-ai/genoffice issue #102).
        // 'password': the prompt is up; its cancel path lands on blank instead.
        if (openingSave.current && pending && !('needsPassword' in pending) && !pending.template)
          openingSave.current.path = pending.path
        else openingSave.current = null
        const outcome = pending ? await loadFile(pending) : 'canceled'
        if (outcome !== 'ok') openingSave.current = null
        if (outcome === 'ok') window.desktop.noteDocumentMounted?.()
        // another document took the place of the one the window was opened for
        let overtaken = outcome === 'superseded'
        // its file did not open: a blank one takes its place. A password may still be given
        const lost = Boolean(pending) && outcome !== 'ok' && outcome !== 'password'
        if (outcome === 'canceled') overtaken = (await resetFile()) === undefined
        if (aiContent && !pending && !overtaken) {
          const blank = currentDocGeneration()
          // fileCtxRef refreshes per render: wait until resetFile's setDoc landed
          for (let i = 0; i < 100 && !fileCtxRef.current.doc; i++) {
            await new Promise((resolve) => setTimeout(resolve, 20))
          }
          overtaken = currentDocGeneration() !== blank
          if (!overtaken) await applyAiDocContentImpl(fileCtxRef.current, aiContent)
        }
        // the question of the start goes with the opening it was for
        if (asked && (overtaken || lost)) discardHanded(aiHanded.current, asked)
        if (asked && outcome === 'password' && pending && !pending.template)
          handedForPath(aiHanded.current, asked, pending.path)
        // a new document closes the panel where Mind does not open by itself
        if (asked && outcome !== 'ok' && stillHanded(aiHanded.current, asked)) setShowAi(true)
        setBooted(true)
      })
      // Open failures also land on a blank document, or the tab stays at "Opening…" forever
      .catch(() => {
        // what the window was opened for is not there: its question goes
        dropStartQuestion()
        setBooted(true)
        if (bootHandledRef.current) return
        bootHandledRef.current = true
        openingSave.current = null
        void resetFile().catch(() => {})
      })
    // subscribed in the same tick as the boot consume above: a preset in between is never lost.
    // One that arrives before the document has loaded waits here: the panel mounts with the document
    const offAiPreset = window.desktop.onAiPreset?.((preset) => {
      if (!preset?.text) return
      setShowAi(true)
      localStorage.setItem('aidocs.showAi', '1')
      setAiPreset({
        text: preset.text,
        nonce: Date.now(),
        autoRun: preset.autoRun !== false,
        ...(preset.displayText ? { displayText: preset.displayText } : {}),
        ...(isWebFrame() ? { uniworkOnly: true } : {}),
      })
    })
    return () => {
      unsubscribe()
      offAiPreset?.()
    }
  }, [aiHanded, commitOpenedFile, dropStartQuestion, editor, loadFile, resetFile, setAiPreset])

  const openFile = useCallback(
    () =>
      runGuardedCandidate(
        () => window.desktop.confirmDocumentReplace(),
        () => window.desktop.openDocx(),
        commitOpenedFile,
        replacesDocument,
      ),
    [commitOpenedFile],
  )

  const newFromTemplate = useCallback(
    (name?: string) =>
      runGuardedCandidate(
        () => window.desktop.confirmDocumentReplace(),
        () => window.desktop.openTemplate?.(name) ?? Promise.resolve(null),
        async (result) => {
          await commitOpenedFile(result)
          setShowTemplateGallery(false)
        },
        replacesDocument,
      ),
    [commitOpenedFile],
  )

  /** new document from the built-in blank template (AI can then generate into it) */
  const newFile = useCallback(
    () => runGuardedDocumentAction(() => window.desktop.confirmDocumentReplace(), resetFile),
    [resetFile],
  )

  const openRecent = useCallback(
    (path: string) =>
      runGuardedCandidate(
        () => window.desktop.confirmDocumentReplace(),
        () => window.desktop.openDocxPath(path),
        commitOpenedFile,
        replacesDocument,
      ),
    [commitOpenedFile],
  )

  /** decrypt-and-open retry loop for the password prompt (wrong password stays in the dialog) */
  const submitDocPwd = async () => {
    if (!docPwdPrompt || docPwdPrompt.busy || !docPwdPrompt.value) return
    setDocPwdPrompt({ ...docPwdPrompt, busy: true, errorKey: '' })
    const res =
      docPwdPrompt.template && window.desktop.openTemplateDecrypt
        ? await window.desktop.openTemplateDecrypt(docPwdPrompt.value)
        : await window.desktop.openDocxDecrypt(docPwdPrompt.path, docPwdPrompt.value)
    if (res.ok) {
      // Open deferred the replace guard for the encrypted file (see
      // replacesDocument); it runs once, here, now that a real document exists.
      // Declining keeps both the prompt and the current document.
      if (!(await window.desktop.confirmDocumentReplace())) {
        setDocPwdPrompt((current) => (current ? { ...current, busy: false } : current))
        return
      }
      setDocPwdPrompt(null)
      await commitOpenedFile(res.result)
      return
    }
    setDocPwdPrompt({
      ...docPwdPrompt,
      value: res.reason === 'wrong-password' ? '' : docPwdPrompt.value,
      busy: false,
      errorKey: res.reason === 'wrong-password' ? 'appDocPwdWrong' : 'appDocPwdUnsupported',
    })
  }

  const cancelDocPwd = () => {
    setDocPwdPrompt(null)
    // canceling a boot-time open leaves no document: land on blank, not "Opening…"
    if (!fileCtxRef.current.doc) {
      dropStartQuestion()
      void resetFile()
    }
  }

  /** apply the diff the Protect Document dialog produced (undefined field = unchanged) */
  const applyProtectDialog = async (result: ProtectDialogResult) => {
    if (protectDialogOwner !== currentDocGeneration()) return
    setProtectDialogOwner(null)
    let changed = false
    if (result.openPassword !== undefined) {
      const cur = fileCtxRef.current.doc
      const res = await window.desktop.setDocPassword(cur?.filePath ?? null, result.openPassword)
      if (protectDialogOwner !== currentDocGeneration()) return
      if (res.ok) {
        setDoc((d) => (d ? { ...d, encrypted: !!result.openPassword } : d))
        // the on-disk file only changes on the next save
        dirtyRef.current = true
        changed = true
      }
    }
    if (result.writeProtection !== undefined) {
      setWriteProtection(result.writeProtection)
      setWriteProtectionDirty(true)
      // the user set (or removed) the modify password themselves: never lock them out
      setModifyUnlocked(true)
      dirtyRef.current = true
      changed = true
    }
    if (result.protection !== undefined) {
      setProtection(result.protection)
      setProtectionDirty(true)
      dirtyRef.current = true
      changed = true
    }
    if (result.removePersonalInfo !== undefined) {
      setRemovePersonalInfo(result.removePersonalInfo)
      setRemovePersonalInfoDirty(true)
      dirtyRef.current = true
      changed = true
    }
    if (changed) setStatus(t('appProtectUpdated'))
  }

  /** modify-password prompt (write-protected document): verify, or fall back to read-only */
  const submitModifyPwd = async () => {
    if (!modifyPwdPrompt || !writeProtection) return
    if (await verifyProtectionPassword(modifyPwdPrompt.value, writeProtection)) {
      setModifyUnlocked(true)
      setModifyPwdPrompt(null)
    } else {
      setModifyPwdPrompt({ value: '', errorKey: 'appDocPwdWrong' })
    }
  }

  /**
   * newDocName: the first-save name the AI ask card showed (a never-saved document only).
   * inPlace: the shell's flush of a converted legacy document for the UniWork first save -
   * write the temp copy, no Save As.
   */
  const save = useCallback(
    (
      saveAs: boolean,
      auto = false,
      newDocName?: string,
      inPlace = false,
      request?: SaveRequest,
    ) => {
      if (!(saveAs ? cap('saveAs') : cap('save'))) return Promise.resolve(false)
      // UniWork seam: no autosave onto a UniWork document, no in-place Save of a view-only one
      const filePath = fileCtxRef.current.doc?.filePath
      const state = uniworkStateFor(uniworkRef.current, filePath)
      if (!uniworkAllowsSave(state, saveAs, auto)) {
        uniworkExplainReadOnlySave(window.desktop as UniworkLockSeam, state, saveAs, auto, filePath)
        return Promise.resolve(false)
      }
      return saveImpl(fileCtxRef.current, saveAs, auto, newDocName, undefined, inPlace, request)
    },
    [],
  )

  /**
   * A Save the user asked for: a write the file or its folder refuses goes on
   * to Save As. Autosave, close and tool saves stay on `save` and only report.
   */
  const saveByUser = useCallback(
    async (newDocName?: string): Promise<boolean> => {
      const request: SaveRequest = {}
      const saved = await save(false, false, newDocName, false, request)
      if (saved || !request.refused) return saved
      return save(true, false, newDocName)
    },
    [save],
  )

  const saveCurrentFile = useCallback(() => {
    if (!fileCtxRef.current.doc && openingSave.current) openingSave.current.requested = true
    else void saveByUser()
  }, [saveByUser])

  useEffect(() => {
    if (!doc) return
    const pending = openingSave.current
    openingSave.current = null
    if (pending?.requested && pending.path === doc.filePath) void saveByUser()
  }, [doc, saveByUser])

  // ---- Mailings: the data source and the merge ----

  /** the recipient list the user picked; null until they pick one */
  const [mergeSource, setMergeSource] = useState<MergeDataSource | null>(null)

  /** open the file dialog and read the recipient list the user chose */
  const pickMergeDataSource = useCallback(async () => {
    const result = await window.desktop.pickMergeDataSource()
    if (!result) return
    if (!result.ok) {
      setStatus(result.error)
      return
    }
    setMergeSource(result.source)
    setStatus(
      t('appMergeSourceLoaded', {
        name: result.source.name,
        n: result.source.records.length,
      }),
    )
  }, [])

  /** build the merged documents and write them where the user says */
  const mergeMailings = useCallback(
    async (request: MailMergeRequest): Promise<MailMergeResponse> => {
      try {
        const doc = fileCtxRef.current.doc
        const warning = mergeWriteWarning(
          doc,
          uniworkStateFor(uniworkRef.current, doc?.filePath).bound,
        )
        if (warning && !window.confirm(t(warning))) return { ok: false, canceled: true }
        const files = await buildMailMergeFiles(fileCtxRef.current, request)
        if (files.length === 0) return { ok: false, error: t('appMergeNothingToWrite') }
        const written = await window.desktop.writeMergeOutput({
          mode: request.mode,
          files: files.map((file) => ({
            name: file.name,
            data: file.bytes.buffer.slice(
              file.bytes.byteOffset,
              file.bytes.byteOffset + file.bytes.byteLength,
            ) as ArrayBuffer,
          })),
        })
        if (written.ok) {
          setStatus(mergeWrittenLabel(t, getLang(), written.count ?? files.length))
        }
        return written
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    [],
  )

  // inserting a section break needs one save for the new section to take effect; the
  // flag is consumed in the render after state commit, guaranteeing the save closure
  // sees the latest sectionsDirty/trailingStartType
  const pendingSectionSaveRef = useRef(false)
  useEffect(() => {
    if (pendingSectionSaveRef.current && doc?.filePath) {
      pendingSectionSaveRef.current = false
      void save(false, true)
    }
  })

  // an unsaved break undone or deleted takes its modelled section with it
  useEffect(() => {
    const live = editor && dropRemovedPendingSections(editor.state.doc, sections)
    if (!live) return
    const gone = new Set(live.dropped)
    const shift = (d: number[]) =>
      d.filter((i) => !gone.has(i)).map((i) => i - live.dropped.filter((g) => g < i).length)
    setSections(live.sections)
    setSectionsDirty(shift)
    setPgNumDirtySections(shift)
    // docVersion: the doc identity is what changes, and it is not a React value
  }, [editor, sections, docVersion])

  /** Layout-tab settings per section; one behind an unsaved break has them written into its break paragraph */
  const editSectionSettings = (
    settingsOf: (s: SectionInfo, i: number) => SectionSettings | null,
  ) => {
    const patched = editor
      ? rewritePendingSectPrs(editor, sections, (s, i) => {
          const next = settingsOf(s, i)
          return next && applySectionSettings(s.sectPrXml, next)
        })
      : sections
    setSections((prev) =>
      prev.map((s, i) => {
        const next = settingsOf(s, i)
        return next ? { ...s, settings: next, sectPrXml: patched[i]?.sectPrXml ?? s.sectPrXml } : s
      }),
    )
  }

  /**
   * Insert a section break: the new break paragraph takes a copy of the current
   * section's sectPr (content before the break keeps the original
   * section's settings); "continuous" is written to the following section's (the
   * original current section sectPr's) w:type.
   */
  /**
   * A section's sectPr as save would write it now: unsaved Layout-tab / AI edits
   * applied on top of the parsed XML (a break copies this, not the stale file bytes).
   */
  const effectiveSectPrXml = (idx: number): string | null => {
    const sec = sections[idx]
    if (!sec) return null
    if (sec.pendingBreak) return sec.sectPrXml
    const isLast = idx === sections.length - 1
    let xml = sec.sectPrXml
    if (isLast ? sectionDirty : sectionsDirty.includes(idx)) {
      xml = applySectionSettings(xml, (isLast && section) || sec.settings)
      xml = applyTitlePg(xml, isLast ? titlePg : sec.titlePg)
    } else if (isLast && titlePgDirty) {
      xml = applyTitlePg(xml, titlePg)
    }
    if (isLast ? pgNumEdit !== null : pgNumDirtySections.includes(idx)) {
      const pg = isLast ? pgNumEdit : { fmt: sec.pageNumberFmt, start: sec.pageNumberStart }
      xml = applyPageNumType(xml, pg?.fmt, pg?.start)
    }
    return xml
  }

  const insertSectionBreak = useCallback(
    (
      type: SectionInfo['startType'],
      afterBlockIndex?: number,
      // the AI tool's own section mirror (fresh between renders) and the sectPr copy it chose
      ai?: { sectPr: string; sections: SectionInfo[] },
      // the save that follows re-reads the file and empties the undo history
      saveNow = true,
    ) => {
      if (!editor || !doc) return
      const pmDoc = editor.state.doc
      const live = ai?.sections ?? sections
      // an explicit block (AI tool) targets that block's section instead of the cursor's
      const targetSection =
        afterBlockIndex === undefined
          ? activeSection
          : sectionIndexAtBlock(pmDoc, live, Math.max(afterBlockIndex, 0))
      const target = live[targetSection]
      const sectPrCopy =
        ai?.sectPr ||
        effectiveSectPrXml(targetSection) ||
        applySectionSettings(
          '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>',
          section ?? sections[0]?.settings ?? DEFAULT_SECTION,
        )
      const genXml = `<w:p><w:pPr>${sectPrCopy}</w:pPr></w:p>`
      // an unsaved section's sectPr lives in its own break paragraph: write the
      // type there before the copy goes in (the copy carries the same XML)
      const pendingXml = target?.pendingBreak ? applySectionStartType(target.sectPrXml, type) : null
      if (pendingXml) patchPendingSectPr(editor, live, targetSection, pendingXml)
      const { $head } = editor.state.selection
      let pos = $head.depth > 0 ? $head.after(1) : $head.pos
      if (afterBlockIndex !== undefined) {
        pos = 0
        for (let i = 0; i <= afterBlockIndex && i < pmDoc.childCount; i++)
          pos += pmDoc.child(i).nodeSize
      }
      editor
        .chain()
        .focus()
        .insertContentAt(pos, {
          type: 'docProtected',
          attrs: {
            blockType: 'passthrough',
            label: 'Section break paragraph',
            previewText: '',
            genXml,
          },
        })
        .run()
      // modelled now, not when the save re-reads the file: a save that races
      // further edits skips the reload, and a whole-document page setup would
      // miss the section. A ribbon break in a never-saved document stays out
      // of the model: it takes effect on the first save.
      const breakAfter =
        afterBlockIndex ?? ($head.depth > 0 ? $head.index(0) : pmDoc.childCount - 1)
      const created =
        target && (ai || doc.filePath)
          ? pendingSectionAt(pmDoc, target, breakAfter, sectPrCopy)
          : null
      // the section after the break is terminated by the "original current section sectPr",
      // whose w:type decides how the new section starts: always write the chosen type back
      // (including a nextPage reset, so a leftover continuous from the original section doesn't linger)
      if (pendingXml) {
        setSections((prev) =>
          prev.map((s, i) =>
            i === targetSection ? { ...s, startType: type, sectPrXml: pendingXml } : s,
          ),
        )
      } else if (live.length === 0 || targetSection === live.length - 1) {
        setTrailingStartType(type)
      } else {
        setSections((prev) =>
          prev.map((s, i) => (i === targetSection ? { ...s, startType: type } : s)),
        )
        setSectionsDirty((d) => (d.includes(targetSection) ? d : [...d, targetSection]))
      }
      if (created) {
        setSections((prev) => {
          const next = [...prev]
          next.splice(targetSection, 0, created)
          if (next[targetSection + 1]) {
            next[targetSection + 1] = {
              ...next[targetSection + 1]!,
              firstBlockIndex: created.lastBlockIndex + 1,
              startType: type,
            }
          }
          return next
        })
        const shift = (d: number[]) => d.map((i) => (i >= targetSection ? i + 1 : i))
        setSectionsDirty(shift)
        setPgNumDirtySections(shift)
      }
      const labels: Record<SectionInfo['startType'], string> = {
        nextPage: t('appBreakNextPage'),
        continuous: t('appBreakContinuous'),
        evenPage: t('appBreakEvenPage'),
        oddPage: t('appBreakOddPage'),
        // parse-only start type (single-column: acts like next page); the UI never inserts it
        nextColumn: t('appBreakNextPage'),
      }
      if (doc.filePath) {
        if (saveNow) pendingSectionSaveRef.current = true
        setStatus(t('appSectionBreakInserted', { type: labels[type] }))
      } else {
        setStatus(t('appSectionBreakPending'))
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- effectiveSectPrXml is rebuilt per render from the state listed here
    [
      editor,
      doc,
      sections,
      activeSection,
      section,
      sectionDirty,
      sectionsDirty,
      titlePg,
      titlePgDirty,
      pgNumEdit,
      pgNumDirtySections,
    ],
  )
  const insertSectionBreakRef = useRef(insertSectionBreak)
  insertSectionBreakRef.current = insertSectionBreak

  // ---- List numbering: restart numbering / new lists reuse document definitions (numbering.xml write-back) ----

  /** Floor of numIds allocated within the same render cycle (prevents double allocation before setState commits) */
  const numIdFloorRef = useRef(0)

  /** Allocate an unused numId (above parsed definitions + pending appends + this cycle's allocations) */
  /** App state bundle for the extracted numbering actions (numbering-actions.ts); refreshed every render. */
  const numberingCtxRef = useRef<NumberingContext>(null as unknown as NumberingContext)
  numberingCtxRef.current = {
    editor,
    doc,
    pendingNumbering,
    setPendingNumbering,
    numIdFloorRef,
    setStatus,
    linkStyle: (styleId, numId, ilvl) =>
      setStyleUpserts((prev) => ({
        ...prev,
        [styleId]: {
          ...(prev[styleId] ?? { styleId }),
          styleId,
          pPr: { ...(prev[styleId]?.pPr ?? {}), numPr: { numId, ilvl } },
        },
      })),
  }

  const createCustomListDef = useCallback(
    (levels: CustomNumberingLevel[]) => createCustomListDefImpl(numberingCtxRef.current, levels),
    [],
  )
  const allocateListNumId = useCallback(
    (kind: 'bullet' | 'ordered') => allocateListNumIdImpl(numberingCtxRef.current, kind),
    [],
  )
  const restartNumbering = useCallback(() => restartNumberingImpl(numberingCtxRef.current), [])
  const continueNumbering = useCallback(() => continueNumberingImpl(numberingCtxRef.current), [])

  /** which list dialog is open (ribbon galleries and the right-click menu open them) */
  const [listDialog, setListDialog] = useState<ListDialogKind | null>(null)
  const [listRecentsEpoch, setListRecentsEpoch] = useState(0)
  useEffect(() => {
    if (viewMode !== 'story') return
    const leaveOnEscape = (event: KeyboardEvent) => {
      const overlayOpen = !!(
        showLinkModal ||
        listDialog ||
        ctxMenu ||
        commentPopup ||
        document.querySelector('[aria-modal="true"], .modal-backdrop')
      )
      if (!storyEscLeavesView(event, overlayOpen)) return
      if (storyFontOpen) {
        setStoryFontOpen(false)
        return
      }
      setViewMode(viewBeforeStory.current)
    }
    window.addEventListener('keydown', leaveOnEscape)
    return () => window.removeEventListener('keydown', leaveOnEscape)
  }, [viewMode, showLinkModal, listDialog, ctxMenu, commentPopup, storyFontOpen])
  const recentLists = useMemo(
    () => ({
      bullets: recentListPresets('bullets'),
      numbers: recentListPresets('numbers'),
      multi: recentListPresets('multi'),
    }),
    // recomputed after every pick
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listRecentsEpoch],
  )
  const documentLists = useMemo(() => {
    if (!doc) return undefined
    const defs = new Map(doc.parsed.numbering)
    for (const d of pendingNumbering.newDefs) {
      const overlay = (
        editor?.storage.listNumbering as { defs?: Map<string, NumberingDef> } | undefined
      )?.defs?.get(d.numId)
      if (overlay) defs.set(d.numId, overlay)
    }
    return documentListPresets(defs.values())
  }, [doc, pendingNumbering.newDefs, editor])
  const applyDefinedList = useCallback(
    (levels: CustomNumberingLevel[], kind: 'bullets' | 'numbers' | 'multi') => {
      if (!editor) return
      const numId = createCustomListDefImpl(numberingCtxRef.current, levels)
      if (!numId) return
      rememberListPreset(kind, levels)
      setListRecentsEpoch((n) => n + 1)
      const ilvl = editor.isActive('docListItem')
        ? Number(editor.getAttributes('docListItem').ilvl) || 0
        : 0
      const kindAttr = levels[0]?.numFmt === 'bullet' ? 'bullet' : 'ordered'
      onSelectedParagraphs(editor, (c) => c.setNode('docListItem', { kind: kindAttr, numId, ilvl }))
      setListDialog(null)
    },
    [editor],
  )
  const changeListLevel = useCallback(
    (ilvl: number) => {
      if (editor) changeListLevelImpl(editor, ilvl)
    },
    [editor],
  )
  const listTarget = listDialog ? currentListTargetImpl(numberingCtxRef.current) : null

  const glossaryBytes = doc?.parsed.hasGlossary ? doc.parsed.internal.originalBytes : undefined
  useEffect(() => {
    docAutoTextRef.current = []
    glossaryGenerationRef.current = currentDocGeneration()
    setDocAutoText([])
    notifyAutocorrectChanged()
    if (!glossaryBytes) return
    const generation = glossaryGenerationRef.current
    let live = true
    void documentAutoText(glossaryBytes).then((entries) => {
      if (
        !live ||
        generation !== currentDocGeneration() ||
        fileCtxRef.current.doc?.parsed.internal.originalBytes !== glossaryBytes
      )
        return
      docAutoTextRef.current = entries
      setDocAutoText(entries)
      notifyAutocorrectChanged()
    })
    return () => {
      live = false
    }
  }, [glossaryBytes])

  const insertAnyAutoText = useCallback(
    (entry: AutoTextEntry) => {
      if (!editor || !editor.isEditable) return
      if (entry.from !== 'document') {
        void insertAutoText(editor, entry)
        return
      }
      if (
        !glossaryBytes ||
        glossaryGenerationRef.current !== currentDocGeneration() ||
        fileCtxRef.current.doc?.parsed.internal.originalBytes !== glossaryBytes
      )
        return
      void insertDocumentAutoText(
        editor,
        glossaryBytes,
        entry.name,
        {
          list: (kind) =>
            kind === 'footnote' ? fileCtxRef.current.footnotes : fileCtxRef.current.endnotes,
          add: (kind, entries) => {
            const set = kind === 'footnote' ? setFootnotes : setEndnotes
            set((current) => [...current, ...entries])
            setNotesDirty(true)
          },
        },
        numberingCtxRef.current,
      ).then((inserted) => {
        if (!inserted && fileCtxRef.current.doc?.parsed.internal.originalBytes === glossaryBytes)
          setStatus(t('appAutoTextInsertFailed'))
      })
    },
    [editor, glossaryBytes],
  )

  // typed "- " / "1. " lists get real numbering definitions, like the ribbon buttons
  useEffect(() => {
    if (!editor) return
    const storage = editor.storage.autocorrect
    storage.hooks = {
      bulletNumId: () => allocateListNumId('bullet'),
      numberedNumId: (numFmt, pattern, start) => {
        const levels = numberPresetLevels(numFmt, pattern)
        if (start > 1) levels[0] = { ...levels[0], start }
        return createCustomListDef(levels)
      },
      insertTable: (cols) => insertTableAt(editor, 1, cols, true),
      autoText: () => [...autoTextEntries(), ...docAutoTextRef.current],
      insertAutoText: insertAnyAutoText,
      openOptions: () => {
        setAutoTextList(autoTextEntries())
        setShowAutoCorrect(true)
      },
    }
    return () => {
      storage.hooks = null
    }
  }, [editor, allocateListNumId, createCustomListDef, insertAnyAutoText])

  // ---- Inline fields: insertion and F9 update (cached results recomputed locally) ----

  const fieldValue = useCallback(
    (instr: string): string => {
      const kw = instr.trim().split(/\s+/)[0]?.toUpperCase()
      switch (kw) {
        case 'MERGEFIELD': {
          // a merge field shows its name in guillemets until the merge fills it
          const name = mergeFieldName(instr)
          return name ? formatFieldText(instr, placeholderText(name)) : ''
        }
        default:
          return inlineFieldValue(instr, {
            page: pageInfo.current,
            total: pageInfo.total,
            fileName: doc?.fileName ?? '',
            localPath: !uniwork.bound && !isWebFrame() ? doc?.filePath : null,
            lang: getLang(),
            created: doc?.parsed.properties.core.created,
            modified: doc?.parsed.properties.core.modified,
          })
      }
    },
    [pageInfo, doc, uniwork.bound],
  )

  const insertField = useCallback(
    (instr: string) => {
      if (!editor) return
      const value = fieldValue(instr) || ' '
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'text',
          text: value,
          marks: [{ type: 'instrField', attrs: { instr } }],
        })
        .unsetMark('instrField')
        .run()
      setStatus(t('appFieldInserted', { instr: fieldInsertedLabel(instr) }))
    },
    [editor, fieldValue],
  )

  /** F9 reuses the guarded sequence/reference operations and the current layout for page fields. */
  const updateFields = useCallback(() => {
    if (!editor?.isEditable) return
    const target = getActiveSubEditor() ?? editor
    const bodyContext = target === editor ? referenceContext() : null
    const numberingCount = updateStoryNumbering(
      target,
      target === editor ? doc?.parsed.blocks : [],
      {
        seqOnly: target !== editor,
        ...(bodyContext
          ? { referenceValue: (instr: string, pos: number) => bodyContext.value(instr, { pos }) }
          : {}),
      },
    )
    const layout = layoutNow()
    const context = referenceContext()
    const editing = target === hfEditorRef.current?.editor ? hfEditingRef.current : null
    const wrap = editor.view.dom.closest<HTMLElement>('.page-wrap')
    const z = zoomLiveRef.current / 100
    const frames = wrap && layout ? pageFramesFromGaps(wrap, z, undefined, layout.cuts) : []
    const changed = updateInlineFields(
      target,
      (instr, field) => {
        if (/^\s*(STYLEREF|REF|PAGEREF|NOTEREF)\b/i.test(instr)) {
          const place = editing
            ? { page: editing.pageIdx, story: editing.kind }
            : target === editor && field
              ? { pos: field.from }
              : {}
          const resolved = context?.value(instr, place)
          return resolved == null ? '' : resolved || ' '
        }
        if (!/^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(instr)) return fieldValue(instr)
        // Only the current pagination can refresh a page field; keep its authored cache otherwise.
        if (!layout?.slices.length || !wrap || !field || !frames.length) return ''
        let i = editing?.pageIdx ?? 0
        if (!editing) {
          if (target !== editor) return ''
          const y = (editor.view.coordsAtPos(field.from).top - wrap.getBoundingClientRect().top) / z
          for (let n = 1; n < frames.length; n++) if (frames[n].top <= y + 0.5) i = n
        }
        const cut = layout.cuts[i]
        if (!cut) return ''
        const kind = instr.trim().split(/\s+/)[0].toUpperCase()
        if (kind === 'PAGE' && !formatSwitchOf(instr) && numericPictureOf(instr) === null)
          return cut.display
        return inlineFieldValue(
          kind === 'SECTIONPAGES' ? instr.replace(/SECTIONPAGES/i, 'NUMPAGES') : instr,
          {
            page: cut.pageNo,
            total:
              kind === 'SECTIONPAGES' ? sectionPageCounts(layout.slices)[i] : layout.slices.length,
            fileName: doc?.fileName ?? '',
            lang: getLang(),
          },
        )
      },
      { references: true, clean: true },
    )
    if (changed === 0 && numberingCount === 0) {
      setStatus(t('appNoFieldsToUpdate'))
      return
    }
    setStatus(t('appFieldsUpdated', { n: changed + numberingCount }))
  }, [editor, fieldValue, layoutNow, doc, referenceContext])

  // editorRef: lets the handlePaste closure (the useEditor config exists before the instance) reach the instance
  /**
   * A table style as drawn: the document's own, else Word's built-in one. A
   * built-in style the gallery wrote into this document in this session reads
   * as the built-in one (under the document's theme), so it looks the same
   * before and after the document's style list is read again.
   */
  function tableStyleDisplayOf(styleId: string) {
    const builtIn = builtInTableStylesRef.current?.get(styleId)?.tableDisplay
    const pending = styleUpsertsRef.current[styleId]
    if (builtIn && pending?.sourceXml === builtInTableStyle(styleId)?.xml) return builtIn
    return ribbonStylesRef.current?.get(styleId)?.tableDisplay ?? builtIn
  }

  // the table style layer reads the same table styles as the gallery's command
  useEffect(() => {
    if (!editor) return
    editor.storage.tableStyleLayer.lookup = (styleId) => tableStyleDisplayOf(styleId)
  }, [editor])
  useEffect(() => {
    editorRef.current = editor
    zoteroControllerRef.current = null
  }, [editor])

  useEffect(
    () =>
      window.desktop.onZoteroRequest(async (request) => {
        try {
          const activeEditor = editorRef.current
          if (!activeEditor) throw new Error('No active UniWork Office document')
          // a session belongs to the document it started on: its field ids mean nothing in the next
          const generation = currentDocGeneration()
          if (request.command === 'Application_getActiveDocument')
            zoteroSessionGenerationRef.current = generation
          else if (request.command === 'Document_complete')
            zoteroSessionGenerationRef.current = null
          else if ((zoteroSessionGenerationRef.current ?? generation) !== generation)
            throw new Error('The document was closed')
          const controller =
            zoteroControllerRef.current ??
            new ZoteroDocumentController(activeEditor, {
              get: () => zoteroDocumentDataRef.current,
              set: (value) => {
                // a Refresh writes the preferences back unchanged: that is not an edit to save
                if (value === zoteroDocumentDataRef.current) return
                setZoteroDocumentData(value)
                setZoteroDocumentDataDirty(true)
              },
            })
          zoteroControllerRef.current = controller
          const result = await controller.handle(request)
          window.desktop.respondToZotero({ requestId: request.requestId, ok: true, result })
        } catch (error) {
          window.desktop.respondToZotero({
            requestId: request.requestId,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }),
    [setZoteroDocumentData],
  )

  // Refresh on Open: once per opened document, after all of it has streamed in
  const zoteroRefreshedGenerationRef = useRef(-1)
  const zoteroOpenedParsed = doc?.parsed
  useEffect(() => {
    if (!zoteroOpenedParsed || !editor || !cap('zotero')) return
    const generation = currentDocGeneration()
    if (zoteroRefreshedGenerationRef.current === generation) return
    let live = true
    void waitForFullContent().then(() => {
      if (!live || currentDocGeneration() !== generation || editorRef.current !== editor) return
      // counted only now: a run cut short while the document streamed in leaves it to the next
      if (zoteroRefreshedGenerationRef.current === generation) return
      zoteroRefreshedGenerationRef.current = generation
      const run = shouldAutoRefresh({
        enabled: zoteroAutoRefreshRef.current,
        zoteroInstalled: true,
        editable: editor.isEditable,
        hasDocumentData: zoteroDocumentDataRef.current !== '',
        hasFields: hasZoteroFields(editor),
        noteFields: zoteroNoteFieldsRef.current,
      })
      if (!run) return
      // Zotero not running, or busy with another document: the user can still press Refresh
      void window.desktop.zoteroCommand('refresh').then(
        (result) => !result.ok && console.warn('Zotero Refresh on Open skipped', result.error),
        (error: unknown) => console.warn('Zotero Refresh on Open skipped', error),
      )
    })
    return () => {
      live = false
    }
  }, [zoteroOpenedParsed, editor])

  /** Pasted list items lacking a numId (schema default null; saving would lose list semantics):
   *  reuse the numId of an existing same-kind instance, otherwise fall back to creating a definition */
  useEffect(() => {
    if (!editor) return
    const fill = () => {
      const missing: Array<{ pos: number; attrs: Record<string, unknown> }> = []
      const reuse: Partial<Record<'bullet' | 'ordered', string>> = {}
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'docListItem') return
        const kind = (node.attrs.kind as 'bullet' | 'ordered') ?? 'bullet'
        if (node.attrs.numId !== null) {
          if (!reuse[kind]) reuse[kind] = String(node.attrs.numId)
          return
        }
        missing.push({ pos, attrs: node.attrs })
      })
      if (missing.length === 0) return
      const idOf: Partial<Record<'bullet' | 'ordered', string | null>> = {}
      let tr = editor.state.tr
      for (const item of missing) {
        const kind = (item.attrs.kind as 'bullet' | 'ordered') ?? 'bullet'
        if (!(kind in idOf)) idOf[kind] = reuse[kind] ?? allocateListNumId(kind)
        const numId = idOf[kind]
        if (numId) tr = tr.setNodeMarkup(item.pos, undefined, { ...item.attrs, numId })
      }
      if (tr.docChanged) {
        const before = editor.state.doc
        editor.view.dispatch(tr)
        carryDocSeen(editor, before)
      }
    }
    // a numId-less list item can only appear inside a range a step touched,
    // so the whole-document walk runs only when that happened. Walking every
    // keystroke made long documents lag (issue #2781).
    const onFillUpdate = ({
      transaction,
      appendedTransactions,
    }: {
      transaction: Transaction
      appendedTransactions: Transaction[]
    }) => {
      const batch = [transaction, ...appendedTransactions]
      if (batch.some((tr) => touchesNode(tr, (node) => node.type.name === 'docListItem'))) fill()
    }
    editor.on('update', onFillUpdate)
    return () => {
      editor.off('update', onFillUpdate)
    }
  }, [editor, allocateListNumId])

  /** Open the page-number-format dialog (initial value = the cursor section's pgNumType) */
  const openPgNumModal = useCallback(() => {
    const sec = sections[Math.min(activeSection, sections.length - 1)]
    setPgNumModal({
      fmt: sec?.pageNumberFmt ?? 'decimal',
      start: sec?.pageNumberStart !== undefined ? String(sec.pageNumberStart) : '',
    })
  }, [sections, activeSection])

  /** Apply the page-number format to the cursor's section: final section via SaveOptions.pgNumType, others rewrite their sectPr */
  const applyPgNumFormat = useCallback(() => {
    if (!pgNumModal) return
    const fmt = pgNumModal.fmt === 'decimal' ? undefined : pgNumModal.fmt
    const start =
      pgNumModal.start.trim() === '' ? undefined : Math.max(0, parseInt(pgNumModal.start, 10) || 0)
    const idx = sections.length > 0 ? Math.min(activeSection, sections.length - 1) : -1
    if (idx >= 0) {
      const patched = editor
        ? rewritePendingSectPrs(editor, sections, (s, i) =>
            i === idx ? applyPageNumType(s.sectPrXml, fmt, start) : null,
          )
        : sections
      setSections((prev) =>
        prev.map((s, i) =>
          i === idx
            ? {
                ...s,
                pageNumberFmt: fmt,
                pageNumberStart: start,
                sectPrXml: patched[i]?.sectPrXml ?? s.sectPrXml,
              }
            : s,
        ),
      )
    }
    if (idx < 0 || idx === sections.length - 1) {
      setPgNumEdit({
        ...(fmt !== undefined ? { fmt } : {}),
        ...(start !== undefined ? { start } : {}),
      })
    } else {
      setPgNumDirtySections((d) => (d.includes(idx) ? d : [...d, idx]))
    }
    setPgNumModal(null)
    setStatus(t('appPgNumFormatSet'))
  }, [pgNumModal, sections, activeSection, editor])

  const exportPdf = useCallback((outPath?: string, closingPreview?: boolean) => {
    if (!cap('exportPdf')) return Promise.resolve(false)
    return exportPdfImpl(fileCtxRef.current, outPath, closingPreview)
  }, [])
  const exportHtml = useCallback((outPath?: string) => {
    if (!cap('exportHtml')) return Promise.resolve(false)
    return exportHtmlImpl(fileCtxRef.current, outPath)
  }, [])
  const exportMarkdown = useCallback((outPath?: string) => {
    if (!cap('exportMarkdown')) return Promise.resolve(false)
    return exportMarkdownImpl(fileCtxRef.current, outPath)
  }, [])
  const exportImages = useCallback(() => {
    if (!cap('exportImages')) return Promise.resolve()
    return exportImagesImpl(fileCtxRef.current)
  }, [])
  const printPageAtCaret = useCallback(() => {
    const layout = layoutNow()
    if (!layout || !editor || !layout.slices.length) return 0
    const block = layout.blocks[blockIndexAtPos(editor.view, layout, editor.state.selection.from)]
    return block ? pageOfY(layout.slices, block.top) : 0
  }, [editor, layoutNow])
  const printDoc = useCallback(() => {
    if (!cap('print')) return Promise.resolve()
    return printDocImpl(fileCtxRef.current)
  }, [])

  // File > Save as a copy (web only): the locked-out tab's copy via the bridge's api.saveCopy.
  // Feedback mirrors the conflict dialog's copy outcome — a status line naming the new title,
  // an error toast on failure, silence on a host-side cancel.
  const saveCopyDoc = useCallback(async () => {
    if (typeof window.desktop.saveDocxCopy !== 'function') return
    const r = await window.desktop.saveDocxCopy()
    if (r.ok) {
      setStatus(t('appCopySaved', { title: r.title }))
      return
    }
    if (r.reason === 'cancelled') return
    showToast(t('appCopySaveFailed'), 'error')
  }, [])

  // for real-device verification: trigger export directly via CDP (same as __pageDebug)
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__exportPdf = exportPdf
    ;(window as unknown as Record<string, unknown>).__exportImages = exportImages
    ;(window as unknown as Record<string, unknown>).__openPagePreview = () =>
      setShowPagePreview(true)
    ;(window as unknown as Record<string, unknown>).__setRevisionDisplay = (
      mode: RevisionDisplayMode,
    ) => setRevisionDisplay(mode)
  }, [exportPdf, exportImages])

  // Headless export mode (--headless-export): this renderer lives in a hidden
  // window whose only job is to run the File menu's PDF or HTML export against
  // a path the CLI chose, then report back so the main process can quit.
  const headlessExportStartedRef = useRef(false)
  useEffect(() => {
    if (headlessExportStartedRef.current) return
    headlessExportStartedRef.current = true
    void (async () => {
      const target = await window.desktop.consumeHeadlessExport()
      if (!target) return
      const report = await runHeadlessDocumentExport(
        target.outPath,
        // A failed open falls back to an untitled blank document (filePath
        // null); exporting that would hand the CLI a blank PDF and call it
        // success, so only a document that came from disk counts as ready.
        () => {
          const doc = fileCtxRef.current.doc
          return { opened: typeof doc?.filePath === 'string', failed: doc?.filePath === null }
        },
        target.format === 'html' ? exportHtml : target.format === 'md' ? exportMarkdown : exportPdf,
      )
      window.desktop.headlessExportDone(report)
    })()
  }, [exportPdf, exportHtml, exportMarkdown])

  useEffect(() => {
    const pending = pendingMixedExportRef.current
    if (pending === false) return
    if (!showPagePreview) {
      // preview dismissed while the export was parked: settle as canceled
      pendingMixedExportRef.current = false
      pending.resolve(false)
      setStatus(t('appExportPdfCanceled'))
      return
    }
    // The ref keeps holding `pending` while the wait runs; every settle path
    // must claim it (identity check + clear in one sync segment), so a loop
    // superseded by a newer deferral dies silently instead of double-settling
    // or exporting concurrently.
    const claim = () => {
      if (pendingMixedExportRef.current !== pending) return false
      pendingMixedExportRef.current = false
      return true
    }
    const timer = window.setTimeout(async () => {
      // preview pages mount asynchronously; the export needs at least one.
      // Never re-enter exportPdf without a page: the pageless paths would
      // defer again (unbounded loop) or repeat an already-failed direct print.
      for (let i = 0; i < 40 && !document.querySelector('.pv-page'); i++) {
        await new Promise((r) => window.setTimeout(r, 250))
        if (pendingMixedExportRef.current !== pending) return
        if (!document.querySelector('.pagination-preview')) {
          if (!claim()) return
          pending.resolve(false)
          setStatus(t('appExportPdfCanceled'))
          return
        }
      }
      if (!claim()) return
      if (!document.querySelector('.pv-page')) {
        pending.resolve(false)
        setStatus(t('appExportPdfFailed', { error: 'pagination preview produced no pages' }))
        return
      }
      setExportLocksPreview(true)
      const ok = await exportPdf(pending.outPath, pending.closePreview).catch(() => false)
      setExportLocksPreview(false)
      // a Print the user started meanwhile owns the preview now
      if (pending.closePreview && !showPrintDialogRef.current) {
        flushSync(() => setShowPagePreview(false))
      }
      if (pending.closePreview) {
        const unparked = unparkPrintLayout()
        // the pass the closed preview asked for was put off while the export was parked
        layoutNow()
        await unparked.catch(() => {})
      }
      pending.resolve(ok)
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [showPagePreview, pendingExportTick, exportPdf, layoutNow])

  const closePrintDialog = useCallback(() => {
    setShowPrintDialog(false)
    if (printAutoOpenedPreviewRef.current) {
      printAutoOpenedPreviewRef.current = false
      setShowPagePreview(false)
    }
  }, [])

  // ---- References: footnotes / endnotes ----

  const [notePrompt, setNotePrompt] = useState<NotePrompt | null>(null)

  /** App state bundle for the extracted review actions (review-actions.ts); refreshed every render. */
  const reviewCtxRef = useRef<ReviewContext>(null as unknown as ReviewContext)
  reviewCtxRef.current = {
    editor,
    doc,
    dirtyRef,
    setStatus,
    notePrompt,
    setNotePrompt,
    footnotes,
    endnotes,
    setFootnotes,
    setEndnotes,
    setNotesDirty,
    // a getter into the live mirror, not a render-time reference: AI tool
    // calls run several review actions between renders, and each one must
    // see the previous write (setComments replaces the array)
    get comments() {
      return commentsLiveRef.current
    },
    setComments,
    setCommentsDirty,
    setCommentComposing,
    setShowComments,
    setCommentFocus,
    setInkAnnotations,
    setInksDirty,
    currentDocBytes: () => buildDocBytesImpl(fileCtxRef.current),
    showAllMarkup: () => setRevisionDisplay('all'),
    server: serverActiveRef.current
      ? { startThread: () => serverCommentsRef.current?.startThread() }
      : null,
    get revisionFilter() {
      return revisionFilterRef.current
    },
    showRevision: (target) => showRevision(target),
    storyRevisions: () => storyRevisionsRef.current,
    applyStoryRevisions: (targets, mode, all) => applyStoryRevisions(targets, mode, all),
    currentStoryRevision: () =>
      storyRevisionsRef.current.find((r) => r.story.id === lastStoryRef.current) ?? null,
  }

  // G8-02: comments written from here carry the author the host resolves for the
  // open document — the signed-in UniWork display name for a bound file, else
  // the neutral "User" constant. Never the OS account name.
  // Re-asked when the signed-in account changes while the document stays open.
  const commentAuthorPath = doc?.filePath ?? null
  useEffect(() => {
    void refreshCommentAuthor(commentAuthorPath)
    return window.desktop.onCommentAuthorChanged?.(
      () => void refreshCommentAuthor(commentAuthorPath),
    )
  }, [commentAuthorPath])

  const insertNote = useCallback((kind: 'footnote' | 'endnote') => {
    setNotePrompt({ kind })
  }, [])

  const editNote = useCallback((kind: 'footnote' | 'endnote', id: string) => {
    setNotePrompt({ kind, id })
  }, [])

  const submitNote = useCallback((text: string) => submitNoteImpl(reviewCtxRef.current, text), [])

  const deleteNote = useCallback(
    (kind: 'footnote' | 'endnote', id: string) => deleteNoteImpl(reviewCtxRef.current, kind, id),
    [],
  )

  // Word: body shading of resolved threads is hidden
  useEffect(() => {
    if (!editor) return
    const done = new Set(comments.filter((c) => c.done).map((c) => c.id))
    editor.view.dispatch(editor.state.tr.setMeta(resolvedCommentsPluginKey, done))
  }, [editor, comments])

  const cancelNewComment = useCallback(() => cancelNewCommentImpl(reviewCtxRef.current), [])
  const startNewComment = useCallback(() => startNewCommentImpl(reviewCtxRef.current), [])
  /**
   * Capture the range now, while the menu still knows what was selected: the
   * dialog takes seconds to answer and a click elsewhere would otherwise move
   * the span the reader asked to withhold.
   */
  const startRedaction = useCallback(() => {
    if (!editor) return
    const { from, to } = editor.state.selection
    if (from === to) return
    setRedactTarget({
      from,
      to,
      // the dialog makes its default from these names, never from the selected words
      usedLabels: redactLabelsInFile(
        editor.getJSON(),
        hfShownValues(hfStateRef.current),
        footnotesLiveRef.current,
        endnotesLiveRef.current,
      ),
      storedLabel: redactionLabelIn(editor, from, to),
    })
  }, [editor])

  /**
   * Stop withholding whatever the selection carries.
   *
   * The command reads the selection itself and clears the mark across it, so
   * the same selection the menu decided on is the one that gets cleaned: the
   * menu closes before this runs, but closing a menu does not move a caret.
   * No dialog, because there is nothing to ask — the words were never replaced,
   * so there is no label to revise and nothing to confirm.
   */
  const clearRedaction = useCallback(() => {
    if (!editor) return
    editor.commands.unsetRedaction()
  }, [editor])

  const submitNewComment = useCallback(
    (text: string, image?: CommentImage) => submitNewCommentImpl(reviewCtxRef.current, text, image),
    [],
  )
  const replyToComment = useCallback(
    (parentId: string, text: string) => replyToCommentImpl(reviewCtxRef.current, parentId, text),
    [],
  )
  const editComment = useCallback(
    (id: string, text: string) => editCommentImpl(reviewCtxRef.current, id, text),
    [],
  )
  const resolveComment = useCallback(
    (id: string, done: boolean) => resolveCommentImpl(reviewCtxRef.current, id, done),
    [],
  )
  const deleteComment = useCallback((id: string) => deleteCommentImpl(reviewCtxRef.current, id), [])
  const handleRevision = useCallback(
    (action: 'accept' | 'reject', scope: RevisionScope) =>
      handleRevisionImpl(reviewCtxRef.current, action, scope),
    [],
  )
  const handleRevisionRange = useCallback(
    (action: 'accept' | 'reject', target: RevisionRange) =>
      handleRevisionRangeImpl(reviewCtxRef.current, action, target),
    [],
  )
  // Word: navigating onto a change hidden by the current view shows All
  // Markup; the view switch must commit before the scroll can find the text
  const showRevision = useCallback(
    (target: RevisionRange) => {
      if (!editor) return
      const show = target.story
        ? () => showStoryRevisionRef.current(target as StoryRevision)
        : () => {
            setActiveStoryId(null)
            selectRevision(editor, target)
          }
      if (revisionHiddenIn(revisionDisplayRef.current, target)) {
        setRevisionDisplay('all')
        window.setTimeout(show, 0)
      } else show()
    },
    [editor],
  )
  /** the change outside the body Next / Previous last opened: the pane highlights it, Accept Next takes it */
  const [activeStoryId, setActiveStoryIdState] = useState<string | null>(null)
  const lastStoryRef = useRef<string | null>(null)
  const setActiveStoryId = (id: string | null) => {
    lastStoryRef.current = id
    setActiveStoryIdState(id)
  }
  // Word opens the story the change lives in: the note's reference is selected and
  // its entry flashed, the header / footer strip opens for editing, a textbox's
  // anchor paragraph is selected (the box is drawn beside it)
  const showStoryRevision = (target: StoryRevision) => {
    if (!editor) return
    const { story } = target
    if (story.hf) {
      const { section: si, kind } = story.hf
      // the edge areas are the first section's first-page header and the last
      // section's last-page footer; any other strip sits in a page gap
      const last = Math.max(0, hfStateRef.current.sections.length - 1)
      const edge = kind === 'header' ? si === 0 : si === last
      const strip = edge
        ? null
        : document.querySelector<HTMLElement>(
            `.page-gap-hf.page-hf-${kind}[data-hf-section="${si}"]`,
          )
      if (strip) startGapHfEditRef.current(strip)
      else if (edge) openHfEditorRef.current(kind)
      setActiveStoryId(story.id)
      return
    }
    if (target.from >= 0 && target.from <= editor.state.doc.content.size) {
      const tr = editor.state.tr
      tr.setSelection(TextSelection.near(tr.doc.resolve(target.from), 1))
      tr.scrollIntoView()
      tr.setMeta(TRACK_IGNORE, true)
      editor.view.dispatch(tr)
      editor.view.focus()
    }
    // after the dispatch: the selection listener clears the cursor on body moves
    setActiveStoryId(story.id)
    if (story.noteId) {
      window.setTimeout(() => {
        const row = document.querySelector<HTMLElement>(
          `.page-gap-note[data-note-id="${CSS.escape(story.noteId!)}"]`,
        )
        if (!row) return
        row.scrollIntoView({ block: 'nearest' })
        row.classList.add('rev-target')
        window.setTimeout(() => row.classList.remove('rev-target'), 1500)
      }, 50)
    }
  }
  const showStoryRevisionRef = useRef(showStoryRevision)
  showStoryRevisionRef.current = showStoryRevision
  const addInk = useCallback(
    (annotation: InkAnnotation) => addInkImpl(reviewCtxRef.current, annotation),
    [],
  )
  const removeInks = useCallback((ids: string[]) => removeInksImpl(reviewCtxRef.current, ids), [])
  const clearInks = useCallback(() => clearInksImpl(reviewCtxRef.current), [])

  // the ribbon's revision badge walks every block: paced with the word count below
  const [revisionRanges, setRevisionRanges] = useState<RevisionRange[]>([])
  // open comment threads add the markup column right of the paper: width-fit
  // zoom must count it or the canvas overflows the pane
  // (Simple Markup collapses threads to glyphs inside the page margin: no column)
  // body revision balloons keep the column even while the Comments panel hosts the threads
  const markupExtra = useMemo(() => {
    if (revisionDisplay === 'simple') return 0
    const commentCards = commentsUi.cards && comments.some((c) => !c.parentId && !c.done)
    const revKinds = balloonsActive ? balloonRevKinds(balloonMode) : null
    const revBalloons =
      !!revKinds &&
      revisionRanges.some((r) => {
        const k = balloonKindOf(r.kind)
        return k != null && revKinds.has(k)
      })
    return (revBalloons ? tcOptions.balloonWidth : 0) + (commentCards ? COMMENT_AREA_W : 0)
  }, [
    comments,
    revisionRanges,
    commentsUi.cards,
    revisionDisplay,
    balloonMode,
    balloonsActive,
    tcOptions.balloonWidth,
  ])
  // inline comment tags ([initials N]) read the thread list through the decoration state
  useEffect(() => {
    setInlineComments(comments)
    if (editor && balloonMode === 'inline')
      editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comments])

  /** Uncapped width-fit ratio (%) from the scroller's measured size (with the narrow-pane readable floor) */
  const rawFitWidth = useCallback(() => {
    if (!section) return null
    const scroller = document.querySelector('.editor-scroll')
    if (!scroller) return null
    return widthFitZoom(
      ((scroller.clientWidth - 48) / (twipsToPx(section.pageWidth) + markupExtra)) * 100,
      scroller.clientWidth,
    )
  }, [section, markupExtra])

  /** Last auto-fit: if current zoom still equals its value → "fit mode", re-fit on size changes */
  const lastFitRef = useRef<{ mode: ZoomFitMode; value: number } | null>(null)
  const zoomLiveRef = useRef(zoom)
  useEffect(() => {
    zoomLiveRef.current = zoom
  }, [zoom])

  /** Word's page-width / text-width / whole-page zoom: the zoom ratio for the current window size */
  const fitZoomFor = useCallback(
    (mode: ZoomFitMode): number | null => {
      if (!section) return null
      const scroller = document.querySelector('.editor-scroll')
      if (!scroller) return null
      const pad = 48
      const wFit =
        ((scroller.clientWidth - pad) / (twipsToPx(section.pageWidth) + markupExtra)) * 100
      const hFit = ((scroller.clientHeight - pad) / twipsToPx(section.pageHeight)) * 100
      const textW = twipsToPx(section.pageWidth - section.marginLeft - section.marginRight)
      const tFit = ((scroller.clientWidth - pad) / (textW + markupExtra)) * 100
      if (mode === 'multi') {
        // Word: a whole page tall and as many across as fit, never fewer than two
        const slotW = twipsToPx(section.pageWidth) + markupExtra
        const byHeight = clampDocsZoom(Math.floor(hFit))
        if (multipageColumns(scroller.clientWidth, slotW, byHeight) >= 2) return byHeight
        return clampDocsZoom(Math.floor(multipageZoomForColumns(scroller.clientWidth, slotW, 2)))
      }
      // whole page = the entire page visible, so it must fit both dimensions;
      // floor, not round: rounding up would push the page past the pane edge
      const next =
        mode === 'width'
          ? widthFitZoom(wFit, scroller.clientWidth)
          : mode === 'text'
            ? tFit
            : Math.min(wFit, hFit)
      return clampDocsZoom(Math.floor(next))
    },
    [section, markupExtra],
  )
  // Word: Multiple Pages turns the side-by-side arrangement on and it stays
  // through later zooming (a manual zoom-out alone keeps the single column);
  // One Page / Page Width / Text Width turn it off
  const [multipageMode, setMultipageMode] = useState(false)
  /** fit without touching the arrangement: the resize follow-up / overflow clamp below */
  const refitZoom = useCallback(
    (mode: ZoomFitMode) => {
      const applied = fitZoomFor(mode)
      if (applied == null) return
      lastFitRef.current = { mode, value: applied }
      setZoom(applied)
    },
    [fitZoomFor],
  )
  const zoomFit = useCallback(
    (mode: ZoomFitMode) => {
      setMultipageMode(mode === 'multi')
      refitZoom(mode)
    },
    [refitZoom],
  )

  // On scroller size changes (window/AI-dock/nav-pane toggles): follow with a
  // re-fit while in fit mode, and clamp any manual zoom back down to width-fit
  // whenever the page no longer fits horizontally — the canvas must never
  // overflow the pane on a resize (same contract as the slides stage). A manual
  // zoom smaller than fit is left alone.
  useEffect(() => {
    const el = document.querySelector('.editor-scroll')
    if (!doc || !el) return
    let lastWidth = -1
    const ro = new ResizeObserver(() => {
      const raw = rawFitWidth()
      if (raw == null) return
      const widthChanged = el.clientWidth !== lastWidth
      lastWidth = el.clientWidth
      const lf = lastFitRef.current
      if (lf != null && Math.abs(zoomLiveRef.current - lf.value) <= 0.5) {
        refitZoom(lf.mode) // fit mode: follow the container in the user's chosen fit
        return
      }
      // The overflow test uses the uncapped ratio: a manual zoom that still
      // fits (or is smaller than fit) is the user's choice and must be kept.
      // A height-only change (a classic horizontal scrollbar appearing for the
      // zoomed-in page) must not clamp a zoom the user just chose.
      if (!widthChanged || zoomLiveRef.current <= raw + 0.5) return
      refitZoom('width')
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [doc, refitZoom, rawFitWidth])

  // markup column appearing/disappearing changes the canvas width without a
  // pane resize: apply the same follow/clamp rules as the ResizeObserver above
  useEffect(() => {
    if (!doc) return
    const raw = rawFitWidth()
    if (raw == null) return
    const lf = lastFitRef.current
    if (lf != null && Math.abs(zoomLiveRef.current - lf.value) <= 0.5) refitZoom(lf.mode)
    else if (zoomLiveRef.current > raw + 0.5) refitZoom('width')
  }, [doc, markupExtra, rawFitWidth, refitZoom])

  // Read Mode opens at 1:1 — the same page size as the Page Preview — and the
  // user's zoom / fit mode is restored on exit (wheel zoom still works inside).
  // Layout effect: it must snapshot/restore before the ResizeObserver reacts to
  // the .read-mode chrome toggling (RO callbacks fire at layout time, after
  // layout effects but before passive effects), or zoomFit would rewrite
  // lastFitRef first; zoomLiveRef is synced here for the same reason.
  const preReadZoomRef = useRef<{
    zoom: number
    fit: { mode: ZoomFitMode; value: number } | null
  } | null>(null)
  useLayoutEffect(() => {
    if (readMode) {
      preReadZoomRef.current = { zoom: zoomLiveRef.current, fit: lastFitRef.current }
      lastFitRef.current = null
      zoomLiveRef.current = 100
      setZoom(100)
    } else if (preReadZoomRef.current) {
      const prev = preReadZoomRef.current
      preReadZoomRef.current = null
      lastFitRef.current = prev.fit
      zoomLiveRef.current = prev.zoom
      setZoom(prev.zoom)
    }
  }, [readMode])

  // separator rows above the note areas: the notes parts' separator paragraphs
  // under the document's styles (module-level: the slicer, gaps and preview read one row)
  useLayoutEffect(() => {
    const rowOf = (sep?: NoteSeparator) =>
      noteSeparatorRow(
        section?.docGrid,
        doc && sep ? resolveNoteStyle(doc.parsed, sep.styleId, sep.spacing) : undefined,
      )
    setNoteSeparatorRows({
      footnote: rowOf(doc?.parsed.footnoteSeparator),
      endnote: rowOf(doc?.parsed.endnoteSeparator),
    })
  }, [doc, section])

  // note paragraph metrics per pStyle + direct spacing (notes without either use Normal/docDefaults)
  const noteStyleOf = useMemo(() => {
    const cache = new Map<string, ReturnType<typeof resolveNoteStyle>>()
    return (note?: Pick<NoteInfo, 'styleId' | 'spacing' | 'richParas'>) => {
      const runStyle = noteRunStyle(note?.richParas)
      const key = `${note?.styleId ?? ''}|${JSON.stringify(note?.spacing ?? null)}|${runStyle.fontFamily ?? ''}|${runStyle.sizeHalfPoints ?? ''}`
      let v = cache.get(key)
      if (!v) {
        v = doc
          ? { ...resolveNoteStyle(doc.parsed, note?.styleId, note?.spacing), ...runStyle }
          : {}
        cache.set(key, v)
      }
      return v
    }
  }, [doc])

  const [noteRenumbered, setNoteRenumbered] = useState(0)
  const noteColumnsOf = useCallback(
    (s: SectionSettings) => noteColumnLayout(s, doc?.parsed.compatibilityMode),
    [doc],
  )
  const hasNoteColumns =
    footnotes.length > 0 &&
    (sections.length ? sections.map((s) => s.settings) : section ? [section] : []).some(
      (s) => noteColumnsOf(s) !== null,
    )
  const sectionNoteProps = useMemo(
    () =>
      sectionNotePropsOf(
        { footnote: doc?.parsed.footnoteProps, endnote: doc?.parsed.endnoteProps },
        sections.length ? sections.map((s) => s.settings) : section ? [section] : [],
      ),
    [doc, sections, section],
  )
  useLayoutEffect(() => {
    setNoteProps(sectionNoteProps, sections)
  }, [sectionNoteProps, sections])

  // per-note render metrics: resolved style line height/size plus the entry's
  // height at the renderers' exact styles (DOM wrap truth; the char-width
  // estimate stays as the DOM-less fallback and the parity runner's model)
  const noteRenderInfoOf = useMemo(() => {
    type NoteRenderInfo = Pick<PageNoteItem, 'height' | 'fontFamily' | 'squeezes'> &
      Required<Pick<PageNoteItem, 'lineHeightPx' | 'fontSizePt'>>
    const measures = new NoteMeasures<NoteRenderInfo>()
    return (
      fn: NoteInfo | undefined,
      no: number,
      sec: SectionSettings,
      kind: NoteKind,
      view: NoteView = revisionDisplay,
    ): NoteRenderInfo => {
      const contentW = noteColumnWidth(
        twipsToPx(sec.pageWidth - sec.marginLeft - sec.marginRight),
        kind === 'footnote' ? noteColumnsOf(sec) : null,
      )
      // the grid snaps the line height: sections of one width can differ in it
      const key = `${kind}|${noteMarkText(kind, no)}|${Math.round(contentW)}|${sec.docGrid?.type ?? ''}:${sec.docGrid?.linePitch ?? ''}|${view}`
      return measures.get(fn, key, () => {
        const style = noteStyleOf(fn)
        const { lineHeightPx, fontSizePt, fontFamily } = noteRowMetrics(style, sec.docGrid)
        const content = noteContentOf(fn, view)
        const measured = measureNoteDom(
          { no, ...content },
          kind,
          contentW,
          lineHeightPx,
          fontSizePt,
          fontFamily,
          (doc?.parsed.compatibilityMode ?? 0) >= 15,
        ) ?? {
          height: estimateFootnoteHeight(
            content.text,
            contentW,
            sec.docGrid,
            undefined,
            style,
            content.richParas,
          ),
        }
        return { ...measured, lineHeightPx, fontSizePt, ...(fontFamily ? { fontFamily } : {}) }
      })
    }
    // hfMeasureEpoch: the notes wrap anew once a late font has loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteStyleOf, revisionDisplay, noteColumnsOf, doc?.parsed.compatibilityMode, hfMeasureEpoch])

  // the numbers the body shows right now: inserting or deleting a note renumbers
  // its in-text marks in document order, and the note areas must say the same
  const noteMarkNumbers = useMemo(() => {
    const out = new Map<string, number>()
    editorRef.current?.state.doc.descendants((node) => {
      if (node.type.name !== 'docNoteRef') return true
      const key = `${node.attrs.kind}:${node.attrs.id}`
      if (!out.has(key)) out.set(key, Number(node.attrs.num))
      return false
    })
    return out
    // the lists change whenever marks are added or removed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [footnotes, endnotes, doc, noteRenumbered])

  // display number of a note: the mark in the body, else the engine's body-order
  // numbering (numStart / eachSect applied), else the list position
  const noteNo = useCallback(
    (kind: 'footnote' | 'endnote', id: string, index: number): number =>
      noteMarkNumbers.get(`${kind}:${id}`) ??
      doc?.parsed.noteNumbers?.[`${kind}:${id}`] ??
      index + 1,
    [noteMarkNumbers, doc],
  )

  // page-bottom heights (px) reserved for footnote references inside a block, one per
  // reference in run order, measured with the marker the page will draw
  const footnoteBandsOf = useCallback(
    (b: Block): NonNullable<BlockMeta['footnoteBands']> => {
      const runs = blockNoteScanRuns(b)
      if (runs.length === 0 || footnotes.length === 0) return []
      const noOf = new Map(footnotes.map((f, i) => [f.id, noteNo('footnote', f.id, i)]))
      const bands: NonNullable<BlockMeta['footnoteBands']> = []
      for (const run of runs) {
        if (run.noteRef?.kind !== 'footnote') continue
        const sec =
          sections.find((s) => (b.docxIndex ?? 0) <= s.lastBlockIndex)?.settings ?? section
        if (!sec) continue
        const fn = footnotes.find((f) => f.id === run.noteRef!.id)
        const info = noteRenderInfoOf(fn, noOf.get(run.noteRef!.id) ?? 0, sec, 'footnote')
        const cut = noteCutOf(fn?.paraFormats, info.height, info.lineHeightPx)
        bands.push({
          id: run.noteRef.id,
          heightPx: info.height,
          ...(hasNoteColumns ? { lines: noteLines(info.height, info.lineHeightPx) } : {}),
          ...(cut ? { cut } : {}),
        })
      }
      // the once-per-page separator is charged by the pagination engine, not per block
      return bands
    },
    [footnotes, sections, section, noteRenderInfoOf, noteNo, hasNoteColumns],
  )

  // typed w:docGrid line pitch (pt) when every section shares one; null = no snapping
  const gridPitchPt = useMemo(() => docGridPitchPt(sections), [sections])
  // mixed grids: .doc-page keeps the first typed pitch as the inheritance
  // fallback (floats/notes/web view); print blocks get per-section overrides
  // via sectionGridPitchSpecs on the layout channel
  const mixedGridPitchPt = useMemo(() => {
    if (gridPitchPt != null) return null
    for (const s of sections) {
      const p = sectionGridPitchPt(s)
      if (p != null) return p
    }
    return null
  }, [sections, gridPitchPt])

  // w:docGrid charSpace character grid: uniform per-character letter-spacing
  // delta (pt); mixed docs deliver it per block via sectionCharSpaceSpecs
  const charSpacePt = useMemo(() => docCharSpacePt(sections), [sections])
  // balanceSingleByteDoubleByteWidth: single-byte characters get half the delta
  const balancedGrid = doc?.parsed.balanceDbcsSpacing === true

  // page color: Word lays out one extra blank Normal paragraph under section 1's header
  const hfPhantom = useMemo(
    () => (doc && pageColor ? hfPhantomSpec(doc.parsed) : null),
    [doc, pageColor],
  )

  // compatibilityMode < 15: header wrapTopAndBottom bands clamp to the page top (hfStripGeom)
  const legacyBands = (doc?.parsed.compatibilityMode ?? 0) < 15
  // single-section header/footer push-down: body top = max(marginTop, headerDist + header height)
  const singleHfPx = useMemo((): SectionHfHeights => {
    if (!section) return { headerPx: 0, footerPx: 0 }
    const contentW = twipsToPx(section.pageWidth - section.marginLeft - section.marginRight)
    // live titlePg: the first page draws the live first-page variant (pageHfOf),
    // so its reserved heights track the live state, not the parsed parts
    return hfVariantHeightsPx(
      (kind, variant) => hfLayoutResolved(kind, hfResolveAt(0, kind, variant), hfPhantom),
      () => contentW,
      section,
      { titlePg, evenOddHf, legacyBands, mirrorMargins, firstPageNo: firstPageNoOf(sections) },
    )
    // hfMeasureEpoch: re-measure once the doc-scoped styles have committed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    section,
    sections,
    hfResolveAt,
    hfPhantom,
    titlePg,
    evenOddHf,
    legacyBands,
    mirrorMargins,
    hfMeasureEpoch,
  ])
  const effTopSingle = section ? effectiveTopPx(section, singleHfPx.headerPx) : 0
  const effBottomSingle = section ? bodyBottomPx(section, singleHfPx) : 0
  const canvasSection = sections[0]?.settings ?? section
  const canvasBox = canvasSection ? sectionPageBox(canvasSection) : null
  // the canvas's first page draws the variant pageHfOf picks for it (titlePg
  // first page, else the even variant when its number is even): its body
  // starts under that strip, as the preview slicer already assumes
  const firstPageHeaderPx = useMemo(
    (): number =>
      hfVariantReservedPx(
        singleHfPx,
        hfVariantOf(titlePg, true, evenOddHf, sections[0]?.pageNumberStart ?? 1),
      ).headerPx,
    [singleHfPx, titlePg, evenOddHf, sections],
  )
  const canvasTop = section ? canvasContentTopPx(sections, section, firstPageHeaderPx) : 0
  // trailing paper padding belongs to the last page, which draws the default footer
  const canvasBottom = canvasSection ? bodyBottomPx(canvasSection, singleHfPx) : 0

  const singleVariantGeom = useMemo(
    () => ({
      ...(section ? singleVariantGeomOf(section, singleHfPx) : {}),
      ...(sections[0]?.pageNumberStart !== undefined
        ? { pageNumberStart: sections[0].pageNumberStart }
        : {}),
    }),
    [section, singleHfPx, sections],
  )

  // multi-section: estimated heights of each section's header/footer variants (capacity per section)
  const hfHeightsOf = useCallback(
    (secs: SectionInfo[]): SectionHfHeights[] => {
      // pending section breaks make `secs` differ from the saved list: resolve against them
      const liveState: HfSectionState = { ...hfState, sections: secs }
      return sectionHfHeights(
        secs,
        (i, kind, variant) =>
          hfLayoutResolved(kind, resolveHf(liveState, i, kind, variant), hfPhantom),
        { titlePg, evenOddHf, legacyBands, mirrorMargins },
      )
    },
    // hfMeasureEpoch: re-measure once the doc-scoped styles have committed
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hfState, hfPhantom, titlePg, evenOddHf, legacyBands, mirrorMargins, hfMeasureEpoch],
  )

  // paragraphs without w:pStyle take the default paragraph style's constraints (widowControl off in Normal)
  const defaultParaStyle = useMemo(
    () =>
      doc
        ? [...doc.parsed.styles.values()].find((s) => s.type === 'paragraph' && s.isDefault)
        : undefined,
    [doc],
  )
  // pagination-constraint injection: docxIndex → parse-layer semantics (keepNext/keepLines/widow/table-row flags).
  // DOM measurement only has geometry; these constraints decide page cut points (no orphan headings / unbreakable lines / repeated table headers).
  const blockByDocxIndex = useMemo(() => {
    const m = new Map<number, Block>()
    for (const b of doc?.parsed.blocks ?? [])
      if (b.docxIndex !== null && !m.has(b.docxIndex)) m.set(b.docxIndex, b)
    return m
  }, [doc])
  // what a parsed block asks of the paginator. Read twice per block on every
  // pass, and a table's answer scans its whole XML: kept until an input changes
  const blockMetaOf = useMemo(() => {
    const known = new Map<number, BlockMeta | undefined>()
    const metaOf = (docxIndex: number): BlockMeta | undefined => {
      const b = blockByDocxIndex.get(docxIndex)
      if (!b) return undefined
      if (b.type === 'table') {
        // notes referenced inside cells reserve their page-bottom area like a
        // paragraph's: the slicer charges them to the rows holding the marks
        const fnBands = footnoteBandsOf(b)
        const fnExtra = fnBands.reduce((s, band) => s + band.heightPx, 0)
        const styleKeepNext = (id: string) => doc?.parsed.styles.get(id)?.display?.keepNext === true
        const xml = b.originalXml ?? ''
        const flagged =
          /tblHeader|cantSplit|keepNext|<w:trHeight\b/.test(xml) ||
          [...xml.matchAll(/<w:pStyle w:val="([^"]+)"/g)].some((m) => styleKeepNext(m[1]))
        const modern = (doc?.parsed.compatibilityMode ?? 0) >= 15
        if (!flagged && fnExtra === 0 && !modern) return undefined
        const cellWidowOff =
          modern &&
          tableWidowOff(
            xml,
            defaultParaStyle?.display?.widowControl ?? doc?.parsed.docDefaults?.widowControl,
            (id) => doc?.parsed.styles.get(id)?.display?.widowControl,
          )
        return {
          ...(flagged ? { tableRowFlags: tableRowFlags(xml, styleKeepNext) } : {}),
          ...(modern ? { modernTableHeaders: true } : {}),
          ...(cellWidowOff ? { cellWidowOff: true } : {}),
          ...(fnExtra > 0 ? { footnoteExtraPx: fnExtra, footnoteBands: fnBands } : {}),
        }
      }
      const styleOf = (id: string | undefined) =>
        (id ? doc?.parsed.styles.get(id) : defaultParaStyle)?.display
      const flags = b.format
        ? paraPaginationMeta(b.format)
        : imageParaPaginationMeta(b.originalXml, styleOf, doc?.parsed.docDefaults)
      const fnBands = footnoteBandsOf(b)
      const fnExtra = fnBands.reduce((s, band) => s + band.heightPx, 0)
      const modern = (doc?.parsed.compatibilityMode ?? 0) >= 15
      if (!flags && fnExtra === 0 && !modern) return undefined
      return {
        ...flags,
        ...(modern ? { modernAnchorFloats: true } : {}),
        ...(fnExtra > 0 ? { footnoteExtraPx: fnExtra, footnoteBands: fnBands } : {}),
      }
    }
    return (docxIndex: number): BlockMeta | undefined => {
      if (known.has(docxIndex)) return known.get(docxIndex)
      const meta = metaOf(docxIndex)
      known.set(docxIndex, meta)
      return meta
    }
  }, [doc, blockByDocxIndex, defaultParaStyle, footnoteBandsOf])
  // shadow BlockPlan inputs (I9): the model-side twin of the measureBlocks scrape
  const planProps = useMemo(
    () => (doc ? planPropsOf(doc.parsed, sections, revisionDisplay === 'original') : null),
    [doc, sections, revisionDisplay],
  )
  // the BlockPlan of the current editor state keyed by rendered element; built
  // per measure so a transaction between passes cannot leave it stale
  const blockPlans = useCallback(
    (): PlanOf | undefined =>
      editor && planProps
        ? planByElement(editor.state.doc, editor.view, planProps, floatShiftsOf(editor.state))
        : undefined,
    [editor, planProps],
  )

  // per-page footnote collection: the page of the referencing block → that page's footnote entries (number/text/estimated height)
  const pageFootnotesOf = useCallback(
    (blocks: BlockBox[], slices: PageSlice[]): PageNoteItem[][] => {
      const out: PageNoteItem[][] = slices.map(() => [])
      if (!doc || footnotes.length === 0 || !section) return out
      const noOf = new Map(footnotes.map((f, i) => [f.id, noteNo('footnote', f.id, i)]))
      for (const b of blocks) {
        if (b.docxIndex === undefined) continue
        const pb = blockByDocxIndex.get(b.docxIndex)
        if (!pb) continue
        const ids = blockNoteScanRuns(pb)
          .filter((r) => r.noteRef?.kind === 'footnote')
          .map((r) => r.noteRef!.id)
        if (ids.length === 0) continue
        const blockPage = pageOfY(slices, b.top)
        const sec = sections.find((s) => b.docxIndex! <= s.lastBlockIndex)?.settings ?? section
        for (let ri = 0; ri < ids.length; ri++) {
          const id = ids[ri]
          const fn = footnotes.find((f) => f.id === id)
          if (!fn) continue
          // notes go to the page holding their reference line (a split
          // paragraph spreads its notes like Word); marker offsets were
          // resolved into noteBands (run order) by applyBlockMeta
          const band = b.noteBands?.length === ids.length ? b.noteBands[ri] : undefined
          const refY = band ? b.top + (b.spaceBeforePx ?? 0) + band.offset : undefined
          const page = refY === undefined ? blockPage : pageOfY(slices, refY)
          const info = noteRenderInfoOf(fn, noOf.get(id) ?? 0, sec, 'footnote')
          const cols = hasNoteColumns ? noteColumnsOf(sec) : null
          const item: PageNoteItem = {
            ...(cols ? { cols } : {}),
            no: noOf.get(id) ?? 0,
            id,
            ...noteContentOf(fn, revisionDisplay),
            ...info,
          }
          const carry = refY === undefined ? null : noteCarryAt(slices, id, refY)
          if (!carry) {
            if (revisionDisplay === 'all' && page === out.length - 1 && noteHasRevisions(fn))
              item.accepted = {
                ...noteContentOf(fn, 'accepted'),
                ...noteRenderInfoOf(fn, item.no, sec, 'footnote', 'accepted'),
              }
            out[page]?.push(item)
          } else {
            const { headPx, restPx } = carry
            out[page]?.push({ ...item, height: headPx, part: { fromPx: 0 } })
            out[carry.page].push({ ...item, height: restPx, part: { fromPx: headPx } })
          }
        }
      }
      return out
    },
    [
      doc,
      blockByDocxIndex,
      footnotes,
      sections,
      section,
      noteRenderInfoOf,
      hasNoteColumns,
      noteColumnsOf,
      noteNo,
      revisionDisplay,
    ],
  )

  const notesBeneathText = doc?.parsed.footnoteProps?.pos === 'beneathText'
  const footnotePerPageRef = useRef(footnotesRestartPerPage(sectionNoteProps))
  footnotePerPageRef.current = footnotesRestartPerPage(sectionNoteProps)
  const noteSettleRef = useRef(new NotePageSettle())
  const settleFootnotePages = useCallback(
    (blocks: BlockBox[], slices: PageSlice[], pageNotes: PageNoteItem[][]) => {
      const view = editorRef.current
      if (!view || !view.isEditable || view.isDestroyed) return
      const pages = new Map<string, number>()
      pageNotes.forEach((items, page) => {
        for (const item of items) if (!pages.has(item.id)) pages.set(item.id, page)
      })
      // a mark the opened file does not hold yet counts on the page its block starts on
      const topOf = new Map(blocks.filter((b) => b.el).map((b) => [b.el as Element, b.top]))
      const shown: Array<[string, number]> = []
      view.state.doc.forEach((block, offset) => {
        block.descendants((node) => {
          if (node.type.name !== 'docNoteRef' || node.attrs.kind !== 'footnote') return true
          const id = String(node.attrs.id)
          if (node.attrs.mark == null) shown.push([id, Number(node.attrs.num)])
          if (!pages.has(id)) {
            const top = topOf.get(view.view.nodeDOM(offset) as Element)
            if (top !== undefined) pages.set(id, pageOfY(slices, top))
          }
          return false
        })
      })
      setFootnotePages(pages)
      const before = view.state.doc
      const tr = view.state.tr
      renumber(tr, 'footnote')
      if (view.storage.permRegions?.enabled && !permRegionsAllow(tr)) return
      const asked: Array<[string, number]> = []
      tr.doc.descendants((node) => {
        if (node.type.name !== 'docNoteRef') return true
        if (node.attrs.kind === 'footnote' && node.attrs.mark == null)
          asked.push([String(node.attrs.id), Number(node.attrs.num)])
        return false
      })
      const settle = noteSettleRef.current
      const go = settle.step(before, JSON.stringify(shown), JSON.stringify(asked))
      ;(window as unknown as Record<string, unknown>).__noteSettle = settle.stats
      if (!go) return
      const wasDirty = dirtyRef.current
      view.view.dispatch(tr.setMeta('addToHistory', false))
      if (view.state.doc === before) return
      dirtyRef.current = wasDirty
      carryDocSeen(view, before)
      settle.carry(view.state.doc)
      setNoteRenumbered((n) => n + 1)
    },
    [],
  )

  // endnote-area entries (placed together at the document end, shared by pagination preview and page slicing): height measured with the final section's content width
  const endnoteItems = useMemo<PageNoteItem[]>(() => {
    if (!section || endnotes.length === 0) return []
    const sec = sections[sections.length - 1]?.settings ?? section
    return endnotes.map((n, i) => {
      const no = noteNo('endnote', n.id, i)
      const info = noteRenderInfoOf(n, no, sec, 'endnote')
      return {
        no,
        id: n.id,
        ...noteContentOf(n, revisionDisplay),
        ...info,
      }
    })
  }, [endnotes, sections, section, noteRenderInfoOf, noteNo, revisionDisplay])

  // canvas column mode (canvasColumnMode): 'mixed' paints every multi-column
  // document through the per-block column-layout decorations
  const colMode = useMemo<'none' | 'mixed'>(() => canvasColumnMode(sections), [sections])

  // Read Mode has no pages: equal columns shared by the whole document flow
  // through the reading page as one CSS multicol box (readModeColumnFlow)
  const readColFlow = useMemo(
    () => (readMode ? readModeColumnFlow(sections) : null),
    [readMode, sections],
  )

  // sectPr w:vAlign pages carry visual block translates (vAlignShiftSpecs), so
  // measurement must neutralize them exactly like mixed-column translates
  const hasVAlign = useMemo(
    () => sections.some((s) => s.settings.vAlign === 'center' || s.settings.vAlign === 'bottom'),
    [sections],
  )
  // vertical-text sections (verticalTextSpecs) ride the same translate channel
  const hasVertical = useMemo(() => sections.some((s) => sectionVertical(s.settings)), [sections])

  // single-flow measuring state for the columned canvas: it neutralizes the per-block
  // translates/gap compression (widths stay — line boxes must reflect column wrapping),
  // so DOM measurement yields 1-D coordinates matching the engine's column flow
  // (synchronous layout round-trip, no visible flicker)
  const measureSingleFlow = useCallback(
    function run<T>(pm: HTMLElement, fn: () => T): T {
      if (
        (colMode === 'none' && !hasVAlign && !hasVertical && !mirrorMargins) ||
        viewMode !== 'print'
      )
        return fn()
      pm.classList.add('measuring-columns')
      try {
        return fn()
      } finally {
        pm.classList.remove('measuring-columns')
      }
    },
    [colMode, hasVAlign, hasVertical, mirrorMargins, viewMode],
  )

  // column-flow geometry gate: when the canvas column layout is inactive, measure as full-width single flow; the geometry must drop cols to match
  const colGeomsFor = useCallback(
    (geoms: SectionGeom[]): SectionGeom[] => {
      if (colMode !== 'none' && viewMode === 'print') return geoms
      for (const g of geoms) if (g.cols) g.cols = undefined
      return geoms
    },
    [colMode, viewMode],
  )

  // real TOC page-number backfill: each heading's (docHeading) page from the
  // current pass's PageCut list. Returns page numbers matching docHeadings in
  // document order 1:1; null when not computable (page numbers left blank).
  const headingPages = useCallback((): number[] | null => {
    if (!editor || !section) return null
    const layout = layoutNow()
    if (!layout || layout.cuts.length === 0) return null
    const { pages, misses } = headingPagesOf(
      layout.blocks,
      layout.cuts,
      collectHeadings(editor.state.doc, editor.storage.listNumbering?.styles).map(
        (h) => editor.view.nodeDOM(h.pos) as HTMLElement | null,
      ),
    )
    const dbg = (window as unknown as { __pageDebug?: Record<string, unknown> }).__pageDebug
    if (dbg) dbg.headingPageMisses = ((dbg.headingPageMisses as number) ?? 0) + misses
    return pages
  }, [editor, section, layoutNow])

  // status-bar page number: real page slicing (same algorithm as the pagination preview). Edits remeasure with debounce; scrolling only relocates
  useEffect(() => {
    if (!doc || !section) {
      setPageInfo({ current: 1, total: 1 })
      setLastPageNo(null)
      setEdgeSectionPages(null)
      pageLayoutRef.current = null
      pageOverlaysRef.current = null
      overlaysAsDrawnRef.current = false
      drawnCutsRef.current = null
      publishPageBoxes(null)
      return
    }
    const scroller = document.querySelector('.editor-scroll')
    if (!scroller) return
    // Blink lays text out at the zoomed font size and snaps line boxes to device
    // pixels, so block heights read under a 10% (or 88%) canvas zoom differ from
    // the 100% layout by up to a pixel per line — enough to move page breaks and
    // to park a paragraph in the wrong column of an unequal-width section
    // (genoffice#1970). Passes measure the canvas at zoom 1 and restore the
    // view zoom before the viewport-dependent reads (locate). What a pass
    // lays out is therefore the same at every zoom: a zoom change keeps this
    // effect and only locates again.
    const liveFactor = () =>
      canvasZoomOf(scroller.querySelector<HTMLElement>('.doc-zoom'), zoomLiveRef.current / 100)
    let factor = liveFactor()
    const mTopPx = canvasTop
    // shared paper = the widest section's page; narrower pages are centered on it
    const paperWPx = paperWidthPx(sections, sections[0]?.settings ?? section)
    const pageLeftOf = (set: SectionSettings) => pageLeftPx(set, paperWPx)
    const mixedPaper = sections.some((s) => pageLeftOf(s.settings) > 0.5)
    const contentH = twipsToPx(section.pageHeight) - effTopSingle - effBottomSingle
    let slices: PageSlice[] = []
    let timer: number | null = null
    let rowFillSig = ''
    // wrapped boxes placed on a page, by page: the obstacles the passes seed
    let pageBoxes: PageBoxObstacles = new Map()
    // passes a pass schedules for itself (widths / suppression applied late);
    // a document whose column widths never settle must not paginate forever
    const chain = new FollowUpChain()
    let selfScheduled = false
    // set by the cleanup: document.fonts.ready and other promise callbacks of
    // this run can still fire after the effect was re-created (a new section)
    // and would schedule a pass of this stale closure next to the live one
    let disposed = false
    let retrigger: string[] = []
    // several reasons in one pass debounce into one follow-up; decoration-only
    // re-decisions (justify shrink, float flow) arrive after a pass and re-run
    // it from the changed block, through the same chain
    const followUpAt = (why: string, dirtyIndex: number | null, progress = false) => {
      retrigger.push(why)
      if (chain.request(why, dirtyIndex, progress) !== 'run') return
      selfScheduled = true
      onUpdate(null, dirtyIndex, true)
    }
    const followUp = (why: string, progress = false) => followUpAt(why, null, progress)
    // anchored drawings that get their size after a pass (picture decode, late
    // group layout) re-run it from their block; the preview never prints a pass
    // whose floats were measured before the boxes existed
    let passGen = 0
    const floatWatch = new FloatWatch((changed) => {
      const pm = pmEl()
      let top: Element | null = changed[0]
      while (top && top.parentElement && top.parentElement !== pm) top = top.parentElement
      const bi = lastBlocks.findIndex((b) => b.el === top)
      followUpAt('float-geometry', bi >= 0 ? bi : null)
    })
    let secWidthSig = ''
    let charSpaceSig = ''
    let wrapApplied: ReadonlyMap<HTMLElement, string> | null = null
    const colWidthPass = newWidthPassState()
    // the body editor: an open first-page header editor is an earlier .ProseMirror
    const pmEl = () =>
      document.querySelector('.editor-scroll .ProseMirror.doc-page') as HTMLElement | null
    const locate = () => {
      const pm = pmEl()
      if (!pm || slices.length === 0) return
      factor = liveFactor()
      const pmRect = pm.getBoundingClientRect()
      const scrollRect = scroller.getBoundingClientRect()
      const origin = pmRect.top + mTopPx * factor
      // Multiple Pages: the active page is the one under the live window, probe its
      // first content line instead of the viewport middle
      const mpIdx = multipageActiveRef.current
      const mpFrame = mpIdx == null ? null : mpFramesRef.current[mpIdx]
      const wrapTop = pm.closest('.page-wrap')?.getBoundingClientRect().top ?? pmRect.top
      const midScreen = mpFrame
        ? wrapTop + (mpFrame.top + mTopPx + 1) * factor
        : Math.min(scrollRect.top + scrollRect.height / 2, pmRect.bottom)
      // slices use gapless virtual coordinates; subtract the page-gap height above the midpoint
      // (including mid-paragraph inline gaps and repeated-header clone rows, which carry
      // page-repeat-header but not page-gap)
      // page-turn gaps only, like the page frames: a split floating table's
      // in-table gaps count (they are page turns) while its carry spacer does
      // not — the two sums agree past the spacer, and inside the float's pages
      // only the former maps the midpoint onto the page shown there. Its
      // repeated-header clones are float content (the carry covers only the
      // gap bands; the continuation's page starts at the gap's bottom)
      const fromDom = () => {
        let gapAbove = 0
        // mixed-column pages pull their gap (and everything below) up over the
        // vacated stacked space: add that back to land in the gapless coordinates
        let pullUpAbove = 0
        let insideGap = false
        for (const gap of pm.querySelectorAll<HTMLElement>(
          `${PAGE_TURN_SEL}, .page-repeat-header`,
        )) {
          if (gap.classList.contains('page-repeat-header') && insideFloatTable(gap)) continue
          const r = gap.getBoundingClientRect()
          if (r.top < midScreen) {
            gapAbove += Math.min(r.height, midScreen - r.top)
            pullUpAbove += Math.max(0, -parseFloat(gap.style.marginTop) || 0)
            if (midScreen < r.bottom && isPageTurn(gap)) insideGap = true
          }
        }
        // a midpoint inside a gap band lands on the band's top, i.e. the page
        // boundary itself: nudge it onto the page below (sub-pixel ties)
        const y = (midScreen - origin - gapAbove) / factor + pullUpAbove
        return pageAt(slices, insideGap ? y + 1 : y)
      }
      // the page whose gap box starts at or above the midpoint (inside a gap band
      // the page below it is current, where the DOM sum lands too)
      const fromCuts = () => {
        let page = 1
        for (const e of pagePaperEdges(drawnCutsRef.current ?? pageCuts, mTopPx)) {
          if (pmRect.top + e.gapTop * factor > midScreen) break
          page = e.page + 1
        }
        return page
      }
      // without gap widgets (web / read mode) the pages follow the flow Y alone
      const shadowPage = pageReaderShadow.enabled ? fromDom() : null
      const page = pageCuts.some((c) => c.gap) ? fromCuts() : fromDom()
      if (shadowPage !== null && shadowPage !== page)
        pageReaderShadow.report('locate', shadowPage, page)
      // visible-page numbering so the status bar and F9 NUMPAGES agree with the gap widgets
      const current = visiblePageCount(slices, page)
      const total = visiblePageCount(slices)
      setPageInfo((prev) =>
        prev.current === current && prev.total === total ? prev : { current, total },
      )
    }
    let lastPassAt = 0
    let lastPassMs = 0
    let lastBlocks: BlockBox[] = []
    let lastPre: PageSlice[] = []
    let lastOut: SliceOutputs | null = null
    let lastSecSig = ''
    /** top-level child count at the last pass: a streaming pass whose only
     *  trigger is the appended tail (dirty ≥ this) may carry the prefix's
     *  line/row samples; any user edit below the frontier (dirty < this)
     *  disables the carry — a same-height edit would otherwise keep stale
     *  line boxes that the height gate cannot see */
    let lastPassChildCount = 0
    let carriedSamples = 0
    /** first top-level index a transaction touched since the last pass; null once a trigger needs the whole document */
    let dirtyFrom: number | null = null
    let resumePasses = 0
    let resumeReject = ''
    let resumePage = -1
    let resumeDiag: Record<string, unknown> = {}
    /** top-level indices edited since the last pass; null once any other trigger disqualified the fast path */
    let fastEdits: Set<number> | null = new Set()
    let fastPasses = 0
    let fastReject = ''
    let gapBoundaryMismatch = 0
    // I11 shadow: PageCut facts vs what the gap builder re-derives from the DOM
    let pageCutMismatch = 0
    const pageCutDiag: string[] = []
    let pageCuts: PageCut[] = []
    let paperLaid: [number | null, boolean] = [null, false]
    let paperDrawn: [number | null, boolean] | null = null
    let planDiff: PlanDiff[] = []
    const sameBox = (a: BlockBox, b: BlockBox) =>
      a.el === b.el &&
      Math.abs(a.top - b.top) < 0.01 &&
      Math.abs(a.height - b.height) < 0.01 &&
      a.section === b.section &&
      a.docxIndex === b.docxIndex &&
      !!a.floated === !!b.floated &&
      !!a.emptyPara === !!b.emptyPara &&
      (a.spaceBeforePx ?? 0) === (b.spaceBeforePx ?? 0)
    // pages above the first changed block paginate as before: slice again from
    // the page before the one holding that block (keep-with-next and widow
    // rules reach back at most one page), provided that page opens on a block top
    const resumeFor = (
      blocks: BlockBox[],
      secSig: string,
      dirty: number | null,
    ): PassResume | null => {
      const reject = (why: string) => {
        resumeReject = why
        return null
      }
      if (dirty === null) return reject('trigger')
      if (!editor || !lastOut || lastPre.length < 2 || lastBlocks.length === 0)
        return reject('state')
      if (secSig !== lastSecSig) return reject('sections')
      if (viewMode === 'print' && hasVertical) return reject('layout')
      const n = Math.min(blocks.length, lastBlocks.length)
      let d = 0
      while (d < n && sameBox(blocks[d], lastBlocks[d])) d++
      const geomDiff = d
      const { doc: pmDoc } = editor.state
      let trBlock = -1
      if (dirty < pmDoc.childCount) {
        let pos = 0
        for (let i = 0; i < dirty; i++) pos += pmDoc.child(i).nodeSize
        const el = editor.view.nodeDOM(pos)
        const bi = blocks.findIndex((b) => b.el === el)
        if (bi < 0) return reject('block')
        trBlock = bi
        d = Math.min(d, bi)
      }
      const a = blocks[geomDiff]
      const b = lastBlocks[geomDiff]
      resumeDiag = {
        dirty,
        trBlock,
        geomDiff,
        geomField:
          a && b
            ? (
                [
                  'el',
                  'top',
                  'height',
                  'section',
                  'docxIndex',
                  'floated',
                  'emptyPara',
                  'spaceBeforePx',
                ] as const
              ).find((f) =>
                f === 'top' || f === 'height'
                  ? Math.abs((a[f] ?? 0) - (b[f] ?? 0)) >= 0.01
                  : (a[f] ?? null) !== (b[f] ?? null),
              )
            : 'length',
        counts: [blocks.length, lastBlocks.length],
      }
      if (d <= 0) return reject('top')
      if (d >= blocks.length) d = blocks.length - 1
      const dirtyPage = pageOfY(lastPre, blocks[d].top)
      for (let p = dirtyPage - 1; p > 0; p--) {
        if (!isResumePage(lastPre, p)) continue
        const page = lastPre[p]
        let k = -1
        for (let i = 0; i < d; i++) {
          if (Math.abs(blocks[i].top - page.start) < 0.5) {
            k = i
            break
          }
        }
        if (k < 0 || blocks[k].floated) continue
        // line samples and row boxes of the blocks above are geometry of the
        // unchanged pages: carry them over instead of sampling the DOM again
        for (let i = 0; i < k; i++) {
          const prev = lastBlocks[i]
          if (prev.lineBoxes) blocks[i].lineBoxes = prev.lineBoxes
          if (prev.lineLeadPx !== undefined) blocks[i].lineLeadPx = prev.lineLeadPx
          if (prev.tableRows) blocks[i].tableRows = prev.tableRows
          if (prev.colWraps) blocks[i].colWraps = prev.colWraps
          if (prev.oversizeLineH !== undefined) blocks[i].oversizeLineH = prev.oversizeLineH
        }
        resumePage = p
        return { prevSlices: lastPre, page: p, block: k, prevOut: lastOut }
      }
      return reject('page')
    }
    // a keystroke that leaves its paragraph the same height moves no page
    // boundary: keep the previous slicing instead of re-measuring the document
    const tryFastPass = (edited: Set<number>): boolean => {
      const reject = (why: string) => {
        fastReject = why
        return false
      }
      if (!editor || isPhasedContentPending() || lastBlocks.length === 0) return reject('state')
      // A changed heading/bookmark can alter a page-specific strip (and its
      // height), even when the edited body line keeps its geometry.
      if (
        hfSections.some((_, si) =>
          (['default', 'first', 'even'] as const).some(
            (variant) =>
              hasHfReferences(hfValueAt(si, 'header', variant)) ||
              hasHfReferences(hfValueAt(si, 'footer', variant)),
          ),
        )
      )
        return reject('reference-fields')
      // column/vAlign placement only translates blocks (heights compare as
      // measured); vertical-text blocks are shown as writing-mode boxes
      if (viewMode === 'print' && hasVertical) return reject('layout')
      const { doc: pmDoc } = editor.state
      const items: FastPassBlock[] = []
      let pos = 0
      let i = 0
      for (const idx of [...edited].sort((a, b) => a - b)) {
        if (idx >= pmDoc.childCount) return reject('index')
        for (; i < idx; i++) pos += pmDoc.child(i).nodeSize
        const el = editor.view.nodeDOM(pos) as HTMLElement | null
        const prev = el ? lastBlocks.find((b) => b.el === el) : undefined
        if (!el || !prev) return reject('block')
        if (
          el.classList.contains('doc-para-join-head') ||
          el.classList.contains('doc-para-join-tail')
        )
          return reject('join')
        items.push({ el, prev })
      }
      return blocksKeepSlicing(items, slices, factor) || reject('geometry')
    }
    const remeasure = () => {
      if (disposed) return
      // a pass during a PDF export re-slices under the print media and rebuilds
      // the preview; the export keeps its page list, so the new sheets print in
      // every later group
      if (scroller.closest('.app.pv-exporting')) {
        timer = window.setTimeout(remeasure, EXPORT_PASS_RETRY_MS)
        return
      }
      timer = null
      if (disposed || editor?.isDestroyed) return
      lastPassAt = performance.now()
      const edited = fastEdits
      fastEdits = new Set()
      const dirty = dirtyFrom
      dirtyFrom = Infinity
      try {
        const zoomEl = scroller.querySelector<HTMLElement>('.doc-zoom')
        // the canvas zoom as applied, not this closure's: a pass reaching the
        // DOM through a late async callback must never read a zoomed canvas at
        // factor 1 (split-row fills then land in zoomed px and rows overlap)
        const liveZoom = canvasZoomOf(zoomEl, zoomLiveRef.current / 100)
        const swapZoom = zoomEl !== null && Math.abs(liveZoom - 1) > 0.0001
        const scrollTop = scroller.scrollTop
        const scrollLeft = scroller.scrollLeft
        if (swapZoom) zoomEl.style.zoom = '1'
        factor = swapZoom ? 1 : liveZoom
        let fast = false
        try {
          // the pass reads the page as it stands at zoom 1, without what the
          // last zoom needed (settleColumnFlowHeights)
          if (editor) clearColumnFlowFixes(editor.view)
          const drawnOn = paperDrawn && pmEl()
          if (drawnOn) setPaperBox(drawnOn, ...paperLaid)
          fast = Boolean(edited && edited.size > 0 && tryFastPass(edited))
          if (!fast) {
            if (!edited) fastReject = 'trigger'
            else if (edited.size === 0) fastReject = 'none'
            remeasurePass(dirty)
          }
          if (editor)
            syncReflections(
              editor.view.dom as HTMLElement,
              (editor.storage.listNumbering as { styles?: Map<string, StyleInfo> } | undefined)
                ?.styles,
            )
        } finally {
          // tables painted into columns keep, under the zoom, the height the
          // layout at zoom 1 gave them (border snapping, settleColumnFlowHeights)
          if (editor) recordColumnFlowHeights(editor.view)
          if (swapZoom) {
            zoomEl.style.zoom = String(liveZoom)
            factor = liveZoom
            // a table that came out taller moved the pages below it: what the
            // pass drew per page from its cuts is drawn again from the canvas
            // (a fast pass drew nothing, and moved nothing)
            if (editor && settleColumnFlowHeights(editor.view, liveZoom)) {
              const drawnOn = fast && paperDrawn && pmEl()
              if (!fast) {
                pageOverlaysRef.current?.(true, liveZoom)
                overlaysAsDrawnRef.current = true
              } else if (drawnOn && paperDrawn) setPaperBox(drawnOn, ...paperDrawn)
            }
            scroller.scrollTop = scrollTop
            scroller.scrollLeft = scrollLeft
          }
        }
        if (fast) {
          // This pass proved that the current document keeps the same slicing.
          if (pageLayoutRef.current)
            pageLayoutRef.current = { ...pageLayoutRef.current, bodyDoc: editor.state.doc }
          fastPasses++
          const dbg = (window as unknown as Record<string, Record<string, unknown>>).__pageDebug
          if (dbg) dbg.fastPasses = fastPasses
        }
        locate()
      } finally {
        lastPassMs = performance.now() - lastPassAt
        // a pass that threw between the add and the pre-setPageGaps remove
        // must not leave the gap widgets hidden
        pmEl()?.classList.remove('measuring-natural')
      }
    }
    const remeasurePass = (dirty: number | null) => {
      const pm = pmEl()
      if (!pm) return
      if (selfScheduled) chain.beginPass()
      else chain.reset()
      layoutHealth.beginPass(!selfScheduled)
      selfScheduled = false
      retrigger = []
      const tStart = performance.now()
      let tMeasure = 0
      let tSlice = 0
      let sliceIters = 0
      let sliceSplit = ''
      // consecutive anchor-paragraph runs collapse onto their band union before
      // measurement (layout-affecting, idempotent)
      syncAnchorBands(pm, factor, (doc?.parsed.compatibilityMode ?? 0) >= 15)
      // later blocks were read before this pass's writes landed: one more
      // pass settles the chain (FollowUpChain refuses a repeating cause)
      const planOf = blockPlans()
      const obstacleShadow = newObstacleShadow()
      pageReaderShadow.enabled =
        import.meta.env.DEV ||
        (window as unknown as { __pageReaderShadow?: boolean }).__pageReaderShadow === true
      // the previous pass's block leads: where its gap widgets stand in the DOM
      const prevLayout = pageLayoutRef.current
      const pageLeads = prevLayout
        ? pageLeadsOf(prevLayout.cuts, prevLayout.blocks)
        : new Map<Element, number>()
      // header and footer drawings reaching into the body of each page of the previous
      // pass (its cuts name the variant and section a page shows)
      const headerObstacleCache = new Map<number, ReturnType<typeof hfPageBodyObstacles>>()
      const headerObstaclesOf = (pageIdx: number) => {
        const hit = headerObstacleCache.get(pageIdx)
        if (hit) return hit
        const cut = prevLayout?.cuts[pageIdx]
        const prevSecs = lastSecListRef.current
        const si = prevSecs ? Math.min(cut?.section ?? 0, prevSecs.length - 1) : 0
        const set = prevSecs ? prevSecs[si]?.settings : section
        let out: ReturnType<typeof hfPageBodyObstacles> = []
        if (cut && set) {
          const end = prevSecs?.[si]?.lastBlockIndex
          const hsi = end === undefined ? -1 : hfSections.findIndex((s) => s.lastBlockIndex === end)
          const at = hsi >= 0 ? hsi : si
          out = hfPageBodyObstacles(
            {
              header: hfResolveAt(at, 'header', cut.hf.variant).images,
              footer: hfResolveAt(at, 'footer', cut.hf.variant).images,
            },
            set,
            cut,
            { mirrorMargins, legacyBands },
          )
        }
        headerObstacleCache.set(pageIdx, out)
        return out
      }
      const firstPagePush = mTopPx - twipsToPx((sections[0]?.settings ?? section)?.marginTop ?? 0)
      if (!prevLayout) pageBoxes = new Map()
      const obstaclesChanged = syncWrapObstacles(
        pm,
        factor,
        editor.view,
        planOf,
        obstacleShadow,
        pageLeads,
        headerObstaclesOf,
        pageBoxes,
        !!prevLayout,
      )
      // natural-flow measuring state: in-paragraph gap widgets force a line break
      // at the PREVIOUS pass's cut, so measuring with them in layout re-confirms
      // that cut even after decoration-only reflows (justify space-shrink) moved
      // the natural wrap points — a justified page-last line then stayed
      // stretched sparse until an at-boundary edit (r177). Hidden, sampling AND
      // cut-anchor resolution below see the natural wrap; removed before
      // setPageGaps so widget building and later display-state reads (strip
      // alignment, cut overlays, locate) run against the real layout.
      pm.classList.add('measuring-natural')
      // joined paragraphs align against the natural flow (gap widgets hidden)
      alignJoinedParagraphs(pm, factor, editor.view)
      // a columned canvas measures + slices in the single-flow measuring state (fillLineBoxes
      // also reads the DOM for line sampling, so it must share the state); display-state DOM
      // reads like gap positioning happen outside the measuring state
      const measured = measureSingleFlow(pm, () => {
        const t0 = performance.now()
        const origin = pm.getBoundingClientRect().top + mTopPx * factor
        const { blocks, totalHeight, floats, sectBreaks } = measureBlocks(
          pm,
          origin,
          factor,
          planOf,
          true,
          floatCarriesOf(editor.state),
        )
        planDiff = planOf
          ? [
              ...shadowPlanDiff(planOf, blocks, blockMetaOf),
              ...obstaclePlanDiffs(obstacleShadow.diffs, blocks, planOf),
            ]
          : []
        carriedSamples += carryStreamedSamples(blocks, lastBlocks, {
          pending: isPhasedContentPending(),
          dirty,
          lastPassChildCount,
        })
        tMeasure = performance.now() - t0
        // rowSplits enables the per-cell row split; the canvas only needs the
        // matching row heights (the preview applies the cell shifts)
        const sliceOut: SliceOutputs = {
          rowFills: [],
          rowSplits: [],
          floatVShifts: [],
          floatPullUps: [],
          floatCarries: [],
          floatFlows: [],
          floatSplits: [],
          oversizeClips: [],
        }
        const passCtx: PassContext = {
          sections,
          section,
          delSectBreaks,
          endnoteItems,
          endnoteSeparatorPx: noteSeparatorPx('endnote'),
          hfHeightsOf,
          singleHfPx,
          singleGeom: { contentHeight: contentH, forceBreak: false, ...singleVariantGeom },
          evenOddHf,
          titlePg,
          // when the canvas column layout is inactive, measure as full-width single flow
          dropCols: colMode === 'none' || viewMode !== 'print',
          seamCuts: colMode === 'mixed' && viewMode === 'print' && !readMode,
          // a turn shape keeps one translate per paragraph: mirrored pages
          // move every other page sideways, so their turns push whole
          seamTurns: !mirrorMargins,
          blockMetaOf,
          ...(hasNoteColumns ? { noteColumns: { of: noteColumnsOf } } : {}),
          ...(hasVertical ? { inlineExtraOf: blockInlineExtraPx } : {}),
          factor,
          resumeFor: (bs, secSig) => resumeFor(bs, secSig, dirty) ?? undefined,
          out: sliceOut,
        }
        const flow = prepareFlow({ blocks, totalHeight, floats, sectBreaks }, passCtx)
        const secList = flow.secList
        lastSecListRef.current = secList
        const hfHs = secList ? flow.hfHeights : null
        const geoms = flow.geoms
        const t1 = performance.now()
        const { slices: s, cuts, resumed } = sliceFlow(flow, passCtx)
        if (resumed) resumePasses++
        tSlice = performance.now() - t1
        lastPre = sliceOut.preParity ?? []
        lastOut = sliceOut
        lastSecSig = flow.secSig
        sliceIters = sliceOut.iterations ?? 0
        sliceSplit = `${Math.round(sliceOut.fillMs ?? 0)}+${Math.round(sliceOut.sliceRunMs ?? 0)}`
        return {
          blocks,
          secList,
          hfHs,
          s,
          cuts,
          geoms,
          flow,
          floats,
          rowSplits: sliceOut.rowSplits ?? [],
          rowFills: sliceOut.rowFills ?? [],
          floatVShifts: sliceOut.floatVShifts ?? [],
          floatPullUps: sliceOut.floatPullUps ?? [],
          floatCarries: sliceOut.floatCarries ?? [],
          floatFlows: sliceOut.floatFlows ?? [],
          floatSplits: sliceOut.floatSplits ?? [],
          oversizeClips: sliceOut.oversizeClips ?? [],
        }
      })
      const {
        blocks,
        secList,
        hfHs,
        floats,
        rowFills,
        floatVShifts,
        floatPullUps,
        floatCarries,
        floatFlows,
        floatSplits,
        oversizeClips,
        cuts,
      } = measured
      slices = measured.s
      pageCuts = cuts
      drawnCutsRef.current = null
      lastBlocks = blocks
      lastPassChildCount = editor?.state.doc.childCount ?? lastPassChildCount
      const pageNotes = pageFootnotesOf(blocks, slices)
      if (editor && footnotePerPageRef.current) settleFootnotePages(blocks, slices, pageNotes)
      passGen++
      const floatWatchRec = floatWatch.record(pm)
      pageLayoutRef.current = {
        bodyDoc: editor?.state.doc,
        passGen,
        blocks,
        slices,
        sections: secList ?? [],
        cuts,
        geoms: measured.geoms,
        hfHeights: hfHs ?? [singleHfPx],
        rowSplits: measured.rowSplits,
        carries: [],
        floats,
        floatPullUps,
        flow: measured.flow,
        pageNotes,
      }
      if (mirrorMargins) locateCaretPageRef.current()
      const blockIndex = new BlockIndex(blocks)
      // document-end footer shows the last page's displayed number, not the physical count
      if (slices.length > 0) {
        const lastIdx = slices.length - 1
        const num = secList ? pageNumbers(slices, secList)[lastIdx] : slices.length
        setLastPageNo({
          num,
          text: secList
            ? formatPageNumber(
                num,
                secList[Math.min(slices[lastIdx].section, secList.length - 1)]?.pageNumberFmt,
              )
            : String(num),
        })
        const counts = sectionPageCounts(slices)
        const first = counts[0]
        const last = counts[lastIdx]
        setEdgeSectionPages((prev) =>
          prev?.first === first && prev.last === last ? prev : { first, last },
        )
      }
      // Auto-refresh TOC page numbers from the fresh slicing, like Word's field
      // update. Gated on dirtyRef — our pagination approximates Word's, so a
      // pristine open keeps the file's numbers. History-exempt: a field result
      // change is not an edit to undo.
      if (editor && dirtyRef.current && slices.length > 0) {
        const nums = secList ? pageNumbers(slices, secList) : slices.map((_, n) => n + 1)
        const byEl = new Map(blocks.filter((b) => b.el).map((b) => [b.el as HTMLElement, b.top]))
        const headings = collectHeadings(editor.state.doc, editor.storage.listNumbering?.styles)
        // formatted with the owning section's pgNumType, like the header/footer numbers
        const displays = headings.map((h) => {
          const dom = editor.view.nodeDOM(h.pos) as HTMLElement | null
          const top = dom ? byEl.get(dom) : undefined
          if (top === undefined) return undefined
          const idx = Math.min(Math.max(pageOfY(slices, top) + 1, 1), nums.length)
          const fmt =
            secList?.[Math.min(slices[idx - 1].section, secList.length - 1)]?.pageNumberFmt
          return formatPageNumber(nums[idx - 1] ?? idx, fmt)
        })
        const tr = editor.state.tr
        if (applyTocPageDisplays(editor.state.doc, tr, headings, displays)) {
          tr.setMeta('addToHistory', false)
          const before = editor.state.doc
          editor.view.dispatch(tr)
          // a field refresh is not a user edit: keep the AI freshness baseline
          carryDocSeen(editor, before)
        }
      }
      // M4 always-on pagination in the canvas: render page gaps before page-leading blocks
      // (print view only; gaps don't count as content — measureBlocks subtracts them, so
      // slice results are gap-independent and refresh is idempotent)
      let tGapsBuild: number | undefined
      let tSetGaps: number | undefined
      let tCommit: number | undefined
      const tGaps0 = performance.now()
      if (editor) {
        const gaps: PageGapSpec[] = []
        // mid-paragraph gaps by their paragraph: a paragraph the column layout
        // turns from a page's last column to the next page's first carries its
        // gap at the tail's x and with the head's lift (turnGap below)
        const lineGapOf = new Map<HTMLElement, PageGapSpec>()
        // in-table gap height per split floating table (its anchor paragraph
        // skips the same distance to start beside the last portion)
        const carryGaps = new Map<number, number>()
        const overlayCutAnchors: LineAnchor[] = []
        const nestedGaps: NestedTableGap[] = []
        const overlayPages: number[] = []
        const carries: FlowCarry[] = []
        const lineRectsOf = createLineRectsCache()
        const gapIds = new Set<string>()
        let firstPageFloats: { els: HTMLElement[]; key: string } | undefined
        let lastPageFloats: { els: HTMLElement[]; key: string } | undefined
        if (viewMode === 'print' && !readMode) {
          const pmRect = pm.getBoundingClientRect()
          // per-page header/footer for the gaps (previous page's footer + next page's
          // header), variant-selected like the pagination preview (first page / odd-even /
          // per-section references), with real page numbers for the '#' marker
          const parsed = doc.parsed
          // floating shapes (watermarks) must not stack into the strip (mirrors
          // PaginationPreview); they render separately as per-page behind-text images
          // measured and document-derived section lists agree except mid-transition:
          // bridge them by the break paragraph so the strip matches what an edit targets
          const resolveLive = (si: number, kind: 'header' | 'footer', variant: HfView) => {
            const end = secList?.[si]?.lastBlockIndex
            const hsi =
              end === undefined ? -1 : hfSections.findIndex((s) => s.lastBlockIndex === end)
            return hfResolveAt(hsi >= 0 ? hsi : si, kind, variant)
          }
          const pageHfOf = (
            pageIdx: number,
            kind: 'header' | 'footer',
          ): {
            value: HeaderFooter | null
            images?: HfImage[]
            floats: HfImage[]
            section: number
            variant: HfView
            owner: number
          } => {
            // row-anchored logos render inside the strip (off their anchor row), not on the float layer
            // the floating ones its lines keep off come along as shapers (hfStripImages)
            const split = (imgs?: HfImage[] | null) => ({
              images: hfStripImages(imgs),
              floats: [
                ...(kind === 'header' && pendingWatermarkImage ? [pendingWatermarkImage] : []),
                ...(imgs?.filter(
                  (img) =>
                    img.floating &&
                    !hfImageHangsOnPara(img) &&
                    !(watermarkDirty && (img.wordArt || img.watermark)),
                ) ?? []),
              ],
            })
            const si = secList ? Math.min(slices[pageIdx].section, secList.length - 1) : 0
            const variant: HfView = cuts[pageIdx].hf.variant
            const resolved = resolveLive(si, kind, variant)
            return {
              value: displayHfFields(resolved.value, pageIdx, kind),
              ...split(resolved.images),
              section: si,
              variant,
              owner: resolved.owner,
            }
          }
          /** reserved strip heights of the variant a page shows (capacity and gap band agree) */
          const hfOfPage = (idx: number) => cuts[idx].hf
          /** width a strip is laid out at: the declaring section's column (hfPartWidthPx) */
          const stripColumnW = (hf: ReturnType<typeof pageHfOf>, kind: 'header' | 'footer') =>
            secList
              ? { columnW: hfPartWidthPx(secList, hf.section, kind, hf.variant, hf.owner) }
              : {}
          // Like Word there is no variant switcher: a header/footer part is edited on the
          // page that shows it. Every page turn carries both strips, empty ones too, so a
          // double-click in any page's margin opens its own part in place (hfMarginDblClick)
          // instead of the copy on the first or last page.
          /** page geometry a page's floating header images position against */
          const floatBoxOf = (pageIdx: number): HfFloatBox => {
            const s = secList?.[slices[pageIdx].section]?.settings ?? section
            const hfH = hfOfPage(pageIdx)
            const side = pageMargins(s, cuts[pageIdx].pageNo, mirrorMargins)
            return {
              pageW: twipsToPx(s.pageWidth),
              pageH: twipsToPx(s.pageHeight),
              marginLeft: twipsToPx(side.left),
              marginRight: twipsToPx(side.right),
              marginTop: effectiveTopPx(s, hfH.headerPx),
              marginBottom: effectiveBottomPx(s, hfH.footerPx),
              headerDist: twipsToPx(s.headerDist ?? 720),
              sectMarginTop: twipsToPx(s.marginTop),
              sectMarginBottom: twipsToPx(s.marginBottom),
              paperX: pageLeftOf(s),
              hostLeft: twipsToPx(s.marginLeft),
            }
          }
          /** the same for its floating footer pictures: paragraph offsets measure from the footer strip's top */
          const footFloatBoxOf = (pageIdx: number): HfFloatBox => {
            const s = secList?.[slices[pageIdx].section]?.settings ?? section
            const box = floatBoxOf(pageIdx)
            return {
              ...box,
              paraOriginY: box.pageH - sectionPageBox(s).footerDist - hfOfPage(pageIdx).footerPx,
            }
          }
          const pageNoTextOf = (pageIdx: number) => cuts[pageIdx].display
          const hfSig = (v: HeaderFooter | null | undefined) =>
            v ? `${v.text}·${v.pageNumber ? 1 : 0}·${v.paras?.length ?? 0}` : ''
          // identity + placement of floating header images: widget keys must change
          // when the watermark image or its position changes, not just its count
          // (dataUrl hashed over the edges only — enough to tell images apart
          // without walking megabytes of base64 per page per rebuild)
          const floatSig = (imgs: HfImage[]) =>
            imgs
              .map(
                (f) =>
                  `${f.dataUrl.length}:${hashStr(f.dataUrl.slice(0, 1024) + f.dataUrl.slice(-1024))}:${f.posXPx ?? f.posH ?? ''}:${f.posYPx ?? f.posV ?? ''}:${f.posHRel ?? ''}${f.posVRel ?? ''}:${f.widthPx ?? ''}x${f.heightPx ?? ''}${f.washout ? ':w' : ''}${f.rotationDeg ? `:r${f.rotationDeg}` : ''}${f.wordArt ? `:t${JSON.stringify(f.wordArt)}` : ''}`,
              )
              .join('|')
          const visiblePages = visiblePageCount(slices)
          const sectionPages = sectionPageCounts(slices)
          const canvasPaperW = pmRect.width / factor
          const canvasSet = secList?.[0]?.settings ?? section
          const canvasContentWPx = canvasSet
            ? twipsToPx(canvasSet.pageWidth - canvasSet.marginLeft - canvasSet.marginRight)
            : 0
          // mirrored documents pin the strips too: even pages read the swapped margins
          const mixedWidths =
            mixedPaper ||
            mirrorMargins ||
            (canvasSet != null &&
              (secList ?? []).some(
                (s) =>
                  Math.abs(
                    twipsToPx(
                      s.settings.pageWidth - s.settings.marginLeft - s.settings.marginRight,
                    ) - canvasContentWPx,
                  ) > 0.5,
              ))
          // equal-width docs: strip centered, clamped to the canvas paper. Differing-width
          // docs: strip gets its section's width and is aligned to the body blocks' left
          // edge afterwards by measurement (alignGapHfStrips) — gap-box origins vary per
          // gap kind, so no static left works here
          const sizeGapHf = (el: HTMLElement, box: { contentWidth: number }) => {
            if (mixedWidths) {
              el.style.width = `${box.contentWidth}px`
              el.style.left = '0px'
              el.style.transform = 'none'
            } else {
              el.style.width = `${Math.min(box.contentWidth, canvasPaperW)}px`
            }
          }
          // page x of a gap strip's left edge, mirroring sizeGapHf (centered, or on the body's left margin)
          const gapStripLeft = (
            set: SectionSettings,
            box: { contentWidth: number },
            pageIdx: number,
          ) =>
            mixedWidths
              ? twipsToPx(pageMargins(set, cuts[pageIdx].pageNo, mirrorMargins).left)
              : (canvasPaperW - Math.min(box.contentWidth, canvasPaperW)) / 2
          // paper x of a page's body left edge: its section's page offset plus the
          // page's own (mirrored) left margin
          const bodyLeftOf = (set: SectionSettings, pageIdx: number) =>
            pageLeftOf(set) + twipsToPx(pageMargins(set, cuts[pageIdx].pageNo, mirrorMargins).left)
          // strip geometry baked in at creation (sizeGapHf, --hf-ml): the gap key's
          // mKey carries the NEXT section's side margins only, while the footer strip
          // is sized and inset by the PREVIOUS section — a left-margin edit on that
          // section alone must not reuse the old footer widget at its stale inset
          const stripGeomSig = (set: typeof canvasSet, pageIdx: number) => {
            if (!set) return ''
            const b = sectionPageBox(set)
            return [bodyLeftOf(set, pageIdx), b.contentWidth, b.headerDist, b.footerDist]
              .map((v) => v.toFixed(1))
              .join(',')
          }
          slices.slice(1).forEach((slice, k) => {
            // a same-start predecessor that is zero-height is a deliberate blank page
            // (leading/double w:br, even/odd parity): it needs its own gap band so the
            // blank sheet paints (pad below covers its full paper height); other
            // same-start duplicates draw only one band
            if (slice.start === slices[k].start && slices[k].end > slices[k].start) return
            // gap = previous page's (its section's) bottom margin + inter-page band + this page's (its section's) top margin
            const prevSec = secList?.[slices[k].section]?.settings ?? section
            const nextSec = secList?.[slice.section]?.settings ?? section
            // effective margins after header/footer push-down (an over-tall header pushes
            // the body down); a titlePg section's first page uses the first-page variant's
            // heights so the gap band matches the slice capacity (firstContentHeight)
            const nextHf = hfOfPage(k + 1)
            const prevHf = hfOfPage(k)
            const metrics = {
              marginTop: effectiveTopPx(nextSec, nextHf.headerPx),
              marginBottom: bodyBottomPx(prevSec, prevHf),
              marginLeft: twipsToPx(nextSec.marginLeft),
              marginRight: twipsToPx(nextSec.marginRight),
              // header/footer strip inset on the paper (alignGapHfStrips): survives
              // the inline/in-cell gaps below overriding marginLeft/Right with the host
              // block's paper offset (which folds in paragraph indents and cell positions)
              sectionMarginLeft: bodyLeftOf(nextSec, k + 1),
              sectionMarginRight: twipsToPx(nextSec.marginRight),
              sectionMarginTop: twipsToPx(nextSec.marginTop),
              ...(mixedPaper
                ? { pageLeft: pageLeftOf(nextSec), pageWidth: twipsToPx(nextSec.pageWidth) }
                : {}),
            }
            // a page ended early (explicit break / section break / keepNext) leaves unused
            // content height (PageCut.padPx); pad the gap so the canvas paints the full paper
            // height and the footer stays at the paper bottom. Uniform multi-column pages span
            // columns × height with the browser compressing the flow, skip; mixed-column pages
            // use the engine's physical height and pull the gap up over the vacated stacked space.
            const prevCut = cuts[k]
            const cut = cuts[k + 1]
            const stacked = !slices[k].regions || colMode === 'mixed'
            const items = pageNotes[k] ?? []
            const noteCols = items[0]?.cols ?? null
            const fnH =
              items.length > 0 ? noteAreaPx(items, noteCols) + noteSeparatorPx('footnote') : 0
            const remaining = stacked ? prevCut.padPx : 0
            const pullUp = stacked ? Math.max(0, prevCut.usedPx - prevCut.physUsedPx) : 0
            // used excludes the reserved footnote height (footnoteExtraPx inflates capacity
            // bookkeeping, not DOM coordinates), and the notes area already extends the gap
            // by fnH: pad covers only the rest of the shortfall
            const pad = Math.max(0, Math.round(remaining - fnH))
            // previous page's footer (bottom-margin band) + next page's header (top-margin
            // band), so the canvas shows headers/footers on every page like Word
            const gapFooter = pageHfOf(k, 'footer')
            const gapHeader = pageHfOf(k + 1, 'header')
            const hfEls: HTMLElement[] = []
            {
              const box = sectionPageBox(prevSec)
              const el = makeGapHfEl({
                kind: 'footer',
                value: gapFooter.value ?? { text: '' },
                images: gapFooter.images,
                pageNo: pageNoTextOf(k),
                pageTotal: visiblePages,
                sectionPages: sectionPages[k],
                geom: {
                  ...hfStripGeom(prevSec, legacyBands),
                  stripLeft: gapStripLeft(prevSec, box, k),
                  ...stripColumnW(gapFooter, 'footer'),
                },
              })
              Object.assign(el.dataset, {
                hfKind: 'footer',
                hfSection: String(gapFooter.section),
                hfVariant: gapFooter.variant,
                hfPageIdx: String(k),
                hfPage: pageNoTextOf(k),
                hfTotal: String(visiblePages),
                hfSectionPages: String(sectionPages[k]),
              })
              el.style.top = 'auto'
              el.style.bottom = `${GAP_BAND + metrics.marginTop + box.footerDist}px`
              sizeGapHf(el, box)
              // the footer belongs to the page ABOVE the gap: its own section's
              // left margin, not the next section's (alignGapHfStrips)
              el.style.setProperty('--hf-ml', `${bodyLeftOf(prevSec, k)}px`)
              hfEls.push(el)
            }
            {
              const box = sectionPageBox(nextSec)
              const el = makeGapHfEl({
                kind: 'header',
                value: gapHeader.value ?? { text: '' },
                images: gapHeader.images,
                pageNo: pageNoTextOf(k + 1),
                pageTotal: visiblePages,
                sectionPages: sectionPages[k + 1],
                geom: {
                  ...hfStripGeom(nextSec, legacyBands),
                  stripLeft: gapStripLeft(nextSec, box, k + 1),
                  ...stripColumnW(gapHeader, 'header'),
                },
              })
              Object.assign(el.dataset, {
                hfKind: 'header',
                hfSection: String(gapHeader.section),
                hfVariant: gapHeader.variant,
                hfPageIdx: String(k + 1),
                hfPage: pageNoTextOf(k + 1),
                hfTotal: String(visiblePages),
                hfSectionPages: String(sectionPages[k + 1]),
              })
              el.style.bottom = 'auto'
              // the strip sits at w:headerDist even under a fixed top margin above it: Word lets
              // the body overprint the header there (probe 2026-10-30), as the first page draws it
              el.style.top = `calc(100% + ${box.headerDist - metrics.marginTop}px)`
              sizeGapHf(el, box)
              el.style.setProperty('--hf-ml', `${bodyLeftOf(nextSec, k + 1)}px`)
              hfEls.push(el)
            }
            // next page's floating header images (picture watermarks): behind-text,
            // positioned from that page's origin (the gap's bottom edge is marginTop
            // above it), like PaginationPreview's per-page watermark layer
            for (const img of gapHeader.floats) {
              hfEls.push(
                tagHfFloatEl(makeHfFloatImgEl(img, floatBoxOf(k + 1), 'gap'), gapHeader, k + 1),
              )
            }
            // the floating footer pictures of the page above the gap, hung from its bottom edge
            const footBox: HfFloatBox | null =
              gapFooter.floats.length > 0
                ? { ...footFloatBoxOf(k), belowPaperPx: GAP_BAND + metrics.marginTop }
                : null
            if (footBox)
              for (const img of gapFooter.floats)
                hfEls.push(
                  tagHfFloatEl(makeHfFloatImgEl(img, footBox, 'gapFoot'), gapFooter, k, 'footer'),
                )
            const hfProps =
              hfEls.length > 0
                ? {
                    hfEls,
                    // key must cover everything baked into the widgets (both pages'
                    // formatted numbers + total count, both sections' strip geometry,
                    // and the (section, variant) each strip edits — a Different First
                    // Page / Odd & Even toggle can swap the variant behind identical
                    // text), or stale PAGE/NUMPAGES / strip insets / edit targets
                    // survive reuse
                    hfKey: `e${gapHfDrawn}·${pageNoTextOf(k)}·${pageNoTextOf(k + 1)}·${visiblePages}·${sectionPages[k]}/${sectionPages[k + 1]}·${gapFooter.section}${gapFooter.variant[0]}·${gapHeader.section}${gapHeader.variant[0]}·${hfSig(gapFooter.value)}·${hfSig(gapHeader.value)}·f${floatSig(gapHeader.floats)}·ff${footBox ? `${floatSig(gapFooter.floats)}@${Math.round(footBox.paraOriginY ?? 0)},${Math.round(footBox.pageH)},${Math.round(footBox.belowPaperPx ?? 0)},${Math.round(footBox.paperX ?? 0)}` : ''}·g${mixedWidths ? 1 : 0}:${stripGeomSig(prevSec, k)}:${stripGeomSig(nextSec, k + 1)}·h`,
                  }
                : {}
            // previous page's footnotes: rendered into the top of the gap (page-bottom area), with the gap enlarged by the reserved height
            let notes: HTMLElement | undefined
            let notesKey: string | undefined
            // the page's text area (footnotes excluded): dropped pictures fit above its bottom
            const prevContentH =
              twipsToPx(prevSec.pageHeight) -
              effectiveTopPx(prevSec, prevHf.headerPx) -
              metrics.marginBottom
            let notesMetrics: GapMetrics = { ...metrics, bodyHeight: prevContentH - fnH }
            if (items.length > 0) {
              const contentW = twipsToPx(
                prevSec.pageWidth - prevSec.marginLeft - prevSec.marginRight,
              )
              const notesLeft = bodyLeftOf(prevSec, k)
              notes = makeGapNotesEl(
                items,
                notesLeft,
                contentW,
                fnH,
                footnoteLineHeightPx(prevSec.docGrid),
                (id) => editNote('footnote', id),
                noteCols,
              )
              notesKey = `${Math.round(fnH)}:${notesLeft.toFixed(1)}:${contentW.toFixed(1)}:${items.map((n) => `${n.no}${n.part ? `[${n.part.fromPx.toFixed(1)}+${n.height.toFixed(1)}]` : ''}${n.text}`).join('|')}`
              notesMetrics = {
                ...notesMetrics,
                marginBottom: metrics.marginBottom + fnH,
                bodyMarginBottom: metrics.marginBottom,
              }
            }
            const markShown = () => items.forEach((n) => gapIds.add(n.id))
            // the gap of a page that ends at a row boundary, padded to the paper bottom
            // with the page's notes above it
            const rowGapPad = Math.max(Math.round(remaining), Math.round(fnH))
            const rowGapMetrics: GapMetrics =
              rowGapPad > 0
                ? {
                    ...metrics,
                    marginBottom: metrics.marginBottom + rowGapPad,
                    bodyMarginBottom: metrics.marginBottom,
                  }
                : metrics
            const rowGapNotes = () => {
              if (!notes) return {}
              if (!notesBeneathText) notes.style.top = `${5 + rowGapPad - Math.round(fnH)}px`
              markShown()
              return { notes, notesKey }
            }
            // the page lead comes from the PageCut (I11); the DOM only resolves the
            // ProseMirror position / element behind it. A lead the DOM cannot honour
            // counts as a pageCutMismatch (and the dropped gap as a boundary mismatch)
            const lead = cut.lead
            const missCut = (why: string) => {
              pageCutMismatch++
              if (pageCutDiag.length < 20) pageCutDiag.push(`page ${k + 2}: ${why}`)
            }
            if (lead.kind === 'block') {
              const el = blocks[lead.block]?.el
              if (!el) {
                missCut('block lead without element')
                return
              }
              // footnotes sit at the paper bottom (Word): shift past the padding
              if (notes && pad > 0) notes.style.top = `${5 + pad}px`
              gaps.push({
                el,
                page: k + 1,
                boundaryY: slice.start,
                metrics:
                  pad > 0
                    ? {
                        ...notesMetrics,
                        marginBottom: notesMetrics.marginBottom + pad,
                        bodyPad: pad,
                        bodyMarginBottom: metrics.marginBottom,
                      }
                    : notesMetrics,
                ...(pullUp > 0.5 ? { pullUp } : {}),
                ...(cut.leadDropsSpaceBefore
                  ? {
                      suppressLeadMt: true,
                      leadDropPx: droppedLeadSpacePx(
                        el,
                        blocks[lead.block - 1]?.el,
                        blocks[lead.block - 1]?.flowSpaceAfterPx,
                      ),
                    }
                  : {}),
                ...(cut.leadMtPx !== undefined ? { leadMtPx: cut.leadMtPx } : {}),
                ...(notes ? { notes, notesKey } : {}),
                ...hfProps,
              })
              markShown()
              return
            }
            if (lead.kind === 'tail') {
              // deliberate trailing blank page (document ends with a page break): no
              // anchor block exists — hang the gap at the document end so the blank
              // sheet paints (min-height extension below covers its paper height)
              if (k + 2 === slices.length) {
                if (notes && pad > 0 && !notesBeneathText) notes.style.top = `${5 + pad}px`
                gaps.push({
                  pos: editor.state.doc.content.size,
                  kind: 'inline',
                  page: k + 1,
                  boundaryY: slice.start,
                  metrics:
                    pad > 0
                      ? {
                          ...notesMetrics,
                          marginBottom: notesMetrics.marginBottom + pad,
                          bodyPad: pad,
                          bodyMarginBottom: metrics.marginBottom,
                        }
                      : notesMetrics,
                  ...(pullUp > 0.5 ? { pullUp } : {}),
                  ...(notes ? { notes, notesKey } : {}),
                  ...hfProps,
                })
                markShown()
              }
              return
            }
            const b = blocks[lead.block]
            if (!b?.el) {
              missCut(`${lead.kind} lead without element`)
              return
            }
            const cutOff = lead.lineOffset ?? 0
            if (lead.kind === 'row' || lead.kind === 'cell') {
              // the previous pass's gap rows and repeated headers are not rows of the
              // measured table (domTableRows): index the same list
              const realRows = outerTableRows(b.el)
              if (lead.kind === 'row') {
                const tr = realRows[lead.row ?? -1]
                if (!tr) {
                  missCut(`row ${lead.row} beyond ${realRows.length} DOM rows`)
                  return
                }
                // the I11 shadow of the row sampler: the measured row top must still be
                // where the DOM row sits (a tr's offset includes the in-table gaps and
                // the phantom-row residue above it, like the sampler reads them)
                const gapRects = blockGapRects(b.el)
                const trTop = tr.getBoundingClientRect().top
                const gapsAbove = gapRects.reduce((s, g) => (g.top <= trTop ? s + g.height : s), 0)
                const off = (trTop - b.el.getBoundingClientRect().top - gapsAbove) / factor
                const rowTop = (b.tableRows ?? [])
                  .slice(0, lead.row)
                  .reduce((s, r) => s + r.height, 0)
                if (Math.abs(off - rowTop) >= LEAD_ROW_TOL_PX)
                  missCut(`row ${lead.row} DOM offset ${off.toFixed(1)} vs ${rowTop.toFixed(1)}`)
                // split floating table: the boundary is one of its row cuts, so the
                // page turn is an in-table gap of the float; the anchor paragraph
                // below it skips the same distance (carryGaps)
                const fsplit = floatSplits.find((f) =>
                  f.cutYs.some((y) => Math.abs(y - slice.start) < 0.5),
                )
                try {
                  const $pos = editor.view.state.doc.resolve(editor.view.posAtDOM(tr, 0))
                  // w:tblHeader repetition: the engine reserved slice.repeatHeader.height
                  // at the top of this page's column, so cloning the source header rows
                  // below the gap fills exactly that space. Clones are decorations —
                  // page-gap-inline keeps them out of the virtual coordinates.
                  const repeat = repeatHeaderClones(tr, slice.repeatHeader?.height, factor)
                  const repeatHeaderEls = repeat?.els
                  const repeatHeaderPx = repeat?.px ?? 0
                  repeatHeaderEls?.forEach((el) => el.classList.add('page-gap-inline'))
                  // the spanning gap cell must cover exactly the table's column
                  // grid: a wider colSpan adds phantom columns, which collapses
                  // colgroup-less fixed-layout tables to ~1px columns (makeGapEl)
                  const gridCols = tableGridCols(tr.closest('table'))
                  for (let d = $pos.depth; d > 0; d--) {
                    if ($pos.node(d).type.name === 'docTableRow') {
                      gaps.push({
                        pos: $pos.before(d),
                        kind: 'table',
                        cols: gridCols,
                        page: k + 1,
                        boundaryY: slice.start,
                        ...(fsplit ? { floatGap: true } : {}),
                        ...(repeatHeaderPx > 0 ? { repeatHeaderPx } : {}),
                        metrics: rowGapMetrics,
                        ...rowGapNotes(),
                        ...hfProps,
                        ...(repeatHeaderEls
                          ? {
                              repeatHeaderEls,
                              repeatHeaderKey: repeat!.key,
                            }
                          : {}),
                      })
                      if (fsplit) {
                        const gapH = rowGapMetrics.marginBottom + GAP_BAND + metrics.marginTop
                        carryGaps.set(fsplit.blockTop, (carryGaps.get(fsplit.blockTop) ?? 0) + gapH)
                      }
                      break
                    }
                  }
                } catch {
                  // posAtDOM failed: skip decorating this round
                  missCut(`row ${lead.row} has no ProseMirror position`)
                }
                return
              }
              // in-row cut point (page break between a cell's lines): anchor at the first line after it
              const cutRow =
                lead.row !== undefined && lead.row >= 0 ? (realRows[lead.row] ?? null) : null
              const anchor = nextLineAnchor(b.el, cutOff, factor, lineRectsOf)
              if (anchor == null) {
                missCut(`no line anchor after the cut in row ${lead.row}`)
                return
              }
              // anchors inside the read-only nested-table NodeView have no distinct PM
              // position (posAtDOM collapses them all to the node start), so no widget
              // can reach them: the gaps go into the view's DOM (syncNestedTableGaps,
              // pos is unused there), and a turn neither helper can place stays an
              // overlay marker
              if (anchorElement(anchor)?.closest('.doc-nested-table')) {
                // a turn between two of its rows: an in-table gap row, padded to the
                // paper bottom like a row cut
                const row = nestedRowAtCut(anchor, NESTED_ROW_TOL_PX * factor)
                const table = row?.closest('table')
                if (row && table) {
                  nestedGaps.push({
                    row,
                    gap: {
                      pos: 0,
                      kind: 'table',
                      cols: tableGridCols(table),
                      page: k + 1,
                      boundaryY: slice.start,
                      metrics: rowGapMetrics,
                      ...rowGapNotes(),
                      ...hfProps,
                    },
                  })
                  return
                }
                // a turn between a row's lines: Word splits the row, each cell
                // carrying on at the next page's top
                // Word 2013+ cells keep widow/orphan control (as planRowSplit)
                const cellWidow = b.modernTableHeaders === true && !b.cellWidowOff
                const split = nestedRowSplit(
                  anchor,
                  factor,
                  NESTED_ROW_TOL_PX,
                  (cell, off) => nextLineAnchor(cell, off, factor, lineRectsOf),
                  cellWidow,
                )
                if (split) {
                  const last = split.cells.length - 1
                  if (notes && !notesBeneathText)
                    notes.style.top = `${5 + split.cells[last].liftPx}px`
                  markShown()
                  nestedGaps.push({
                    row: split.row,
                    gap: {
                      pos: 0,
                      kind: 'cell',
                      page: k + 1,
                      boundaryY: slice.start,
                      metrics: notesMetrics,
                    },
                    cells: split.cells.map(({ mark, liftPx, block }, i) => {
                      const r = block.getBoundingClientRect()
                      return {
                        mark,
                        liftPx,
                        gap: {
                          pos: 0,
                          kind: 'cell' as const,
                          page: k + 1,
                          boundaryY: slice.start,
                          metrics: {
                            ...notesMetrics,
                            marginBottom: notesMetrics.marginBottom + liftPx,
                            bodyMarginBottom: metrics.marginBottom,
                            marginLeft: (r.left - pmRect.left) / factor - pageLeftOf(nextSec),
                            marginRight: (pmRect.right - r.right) / factor - pageLeftOf(nextSec),
                          },
                          // one set of notes and header/footer strips, on the gap painted last
                          ...(i === last
                            ? { ...(notes ? { notes, notesKey } : {}), ...hfProps }
                            : {}),
                        },
                      }
                    }),
                  })
                  return
                }
                overlayCutAnchors.push(anchor)
                overlayPages.push(k + 1)
                return
              }
              const pos = posFromAnchor(editor.view, anchor)
              if (pos == null) {
                missCut(`cell lead has no ProseMirror position`)
                return
              }
              const cutCell = singleCutCell(cutRow, anchor, factor)
              const rowEdgeOf = (gapLeft: number) => {
                const rr = cutRow?.getBoundingClientRect()
                return cutRow && rr
                  ? {
                      rowEdge: {
                        left: (rr.left - gapLeft) / factor,
                        width: rr.width / factor,
                        ...splitRowEdges(cutRow),
                      },
                    }
                  : {}
              }
              // a row the page plan split over its cells: one in-cell gap per cell that carries on
              const split = rowCellCutsAt(measured.rowSplits, b.top, lead.row ?? -1, slice.start)
              // the header rows the table repeats lead the row's part on the next page
              const repeat = cutRow
                ? repeatHeaderClones(cutRow, slice.repeatHeader?.height, factor)
                : null
              const cellGaps: PageGapSpec[] = []
              // (not under a mixed-column page: the pull-up over its vacated space
              // rides the single band or the marker below)
              for (const { cut, anchor: at, block } of splitRowAnchors(
                cutRow,
                pullUp > 0.5 ? [] : split.cuts,
                factor,
                lineRectsOf,
              ) ?? []) {
                const cellPos = posFromAnchor(editor.view, at)
                const site =
                  cellPos == null ? null : splitGapSite(editor.view, cellPos, block, factor)
                if (!site) {
                  cellGaps.length = 0
                  break
                }
                // the widget's containing block is the host's content box
                const hostCs = getComputedStyle(site.host)
                const hostRect = site.host.getBoundingClientRect()
                const inset = (side: 'Left' | 'Right') =>
                  ((parseFloat(hostCs[`padding${side}`]) || 0) +
                    (parseFloat(hostCs[`border${side}Width`]) || 0)) *
                  factor
                const r = {
                  left: hostRect.left + inset('Left'),
                  right: hostRect.right - inset('Right'),
                }
                cellGaps.push({
                  pos: site.pos,
                  kind: 'cell',
                  page: k + 1,
                  boundaryY: slice.start,
                  liftPx: cut.liftPx + site.gapPx,
                  beforePx: cut.beforePx - site.gapPx,
                  ...(repeat ? { repeatPx: repeat.px } : {}),
                  ...(site.after ? { after: true as const } : {}),
                  metrics: {
                    ...metrics,
                    marginLeft: (r.left - pmRect.left) / factor - pageLeftOf(nextSec),
                    marginRight: (pmRect.right - r.right) / factor - pageLeftOf(nextSec),
                  },
                  // the turn's own gap carries the strips; the rest only draw
                  ...(cut.cell === split.turnCell
                    ? {
                        ...hfProps,
                        ...rowEdgeOf(pmRect.left + pageLeftOf(nextSec) * factor),
                        ...(repeat
                          ? {
                              repeatHeaderEls: repeat.els,
                              repeatHeaderKey: repeat.key,
                              repeatHeaderPx: repeat.px,
                              repeatCols: cutRow
                                ?.closest('table')
                                ?.querySelector(':scope > colgroup'),
                            }
                          : {}),
                      }
                    : { peer: true as const }),
                })
              }
              if (cellGaps.some((g) => !g.peer)) {
                gaps.push(...cellGaps)
              } else if (cutCell) {
                // a row cut without a plan, one cell crossing: a real inline gap band; bleed to the paper
                // edges from the anchor's block (the widget's containing block)
                const r = (
                  anchorElement(anchor)?.closest('td > *, th > *') ?? cutCell
                ).getBoundingClientRect()
                gaps.push({
                  pos,
                  kind: 'cell',
                  page: k + 1,
                  boundaryY: slice.start,
                  metrics: {
                    ...notesMetrics,
                    // rect offsets from the paper edge already include the page margins
                    marginLeft: (r.left - pmRect.left) / factor - pageLeftOf(nextSec),
                    marginRight: (pmRect.right - r.right) / factor - pageLeftOf(nextSec),
                  },
                  ...(pullUp > 0.5 ? { pullUp } : {}),
                  ...(notes ? { notes, notesKey } : {}),
                  ...hfProps,
                })
                markShown()
              } else {
                // neither: the zero-height dashed marker (it can't host header/footer strips)
                gaps.push({ pos, kind: 'cut', page: k + 1, metrics })
              }
              return
            }
            // mid-paragraph page break (line-level cut point): insert an inline gap at the
            // broken line. Fallback: font-load reflow can leave lineStartAnchor's exact-offset
            // match just outside tolerance; the first line after the cut still gets the gap
            const anchor =
              lineStartAnchor(b.el, cutOff, factor, lineRectsOf) ??
              nextLineAnchor(b.el, cutOff, factor, lineRectsOf)
            const pos = anchor ? posFromAnchor(editor.view, anchor) : undefined
            if (pos == null) {
              console.warn('[pagination] no line anchor at page boundary', slice.start)
              missCut('no line anchor at the cut')
              return
            }
            // fold the block's offset from the paper edge (page margin + indent) into negative margins so the gap spans exactly the paper width
            const elRect = b.el.getBoundingClientRect()
            const lineGap: PageGapSpec = {
              pos,
              page: k + 1,
              boundaryY: slice.start,
              metrics: {
                ...notesMetrics,
                marginLeft: (elRect.left - pmRect.left) / factor - pageLeftOf(nextSec),
                marginRight: (pmRect.right - elRect.right) / factor - pageLeftOf(nextSec),
              },
              ...(pullUp > 0.5 ? { pullUp } : {}),
              ...(notes ? { notes, notesKey } : {}),
              ...hfProps,
            }
            gaps.push(lineGap)
            lineGapOf.set(b.el, lineGap)
            markShown()
          })
          // first page has no gap widget; its floating header images ride a
          // dedicated zero-height widget at the document start
          if (slices.length > 0) {
            const firstHeader = pageHfOf(0, 'header')
            const floats = firstHeader.floats
            if (floats.length > 0) {
              const box = floatBoxOf(0)
              firstPageFloats = {
                els: floats.map((img) =>
                  tagHfFloatEl(makeHfFloatImgEl(img, box, 'lead'), firstHeader, 0),
                ),
                key: `${floatSig(floats)}·${Math.round(box.pageW)}x${Math.round(box.pageH)}·${Math.round(box.marginLeft)}·${Math.round(box.hostLeft ?? 0)}·${Math.round(box.marginTop)}·${Math.round(box.sectMarginTop)}·${Math.round(box.paperX ?? 0)}`,
              }
            }
          }
          // the last page has no gap under it; its floating footer pictures ride a
          // zero-height widget at the document end
          if (slices.length > 0) {
            const lastIdx = slices.length - 1
            const lastFooter = pageHfOf(lastIdx, 'footer')
            const floats = lastFooter.floats
            if (floats.length > 0) {
              const box = footFloatBoxOf(lastIdx)
              lastPageFloats = {
                els: floats.map((img) =>
                  tagHfFloatEl(makeHfFloatImgEl(img, box, 'tail'), lastFooter, lastIdx, 'footer'),
                ),
                key: `${floatSig(floats)}·${Math.round(box.pageW)}x${Math.round(box.pageH)}·${Math.round(box.marginLeft)}·${Math.round(box.marginBottom)}·${Math.round(box.paraOriginY ?? 0)}·${Math.round(box.paperX ?? 0)}·${lastFooter.section}${lastFooter.variant[0]}${lastIdx}`,
              }
            }
          }
          // silently dropped boundaries merge two pages into one giant page — surface them
          const boundaries = slices.slice(1).filter((s, k) => s.start !== slices[k].start).length
          const turns =
            gaps.filter((g) => !g.peer).length + nestedGaps.length + overlayCutAnchors.length
          if (turns !== boundaries) {
            gapBoundaryMismatch++
            console.warn(`[pagination] ${turns} page gaps built for ${boundaries} boundaries`)
          }
          // DOM-only (contenteditable=false subtrees the save path never reads);
          // a pristine open keeps the file's cached results like the refresh above
          const tocLines = pm.querySelectorAll<HTMLElement>('.doc-toc-line[data-toc-anchor]')
          if (tocLines.length > 0 && slices.length > 0) {
            const anchorIdx = new Map<string, number>()
            for (const b of parsed.blocks) {
              if (b.docxIndex == null) continue
              for (const a of b.hiddenBookmarks ?? []) anchorIdx.set(a, b.docxIndex)
            }
            const topByIdx = new Map<number, number>()
            for (const b of blocks) {
              if (b.docxIndex != null) topByIdx.set(b.docxIndex, b.top)
            }
            backfillTocPageDom(
              tocLines,
              (anchor) => {
                const idx = anchorIdx.get(anchor)
                const top = idx === undefined ? undefined : topByIdx.get(idx)
                if (top === undefined) return undefined
                // pageAt is 1-based; pageNoTextOf indexes nums/slices 0-based
                return pageNoTextOf(Math.max(0, Math.min(pageOfY(slices, top), slices.length - 1)))
              },
              dirtyRef.current,
            )
          }
        }
        tGapsBuild = performance.now() - tGaps0
        const tSet0 = performance.now()
        const syncMs: Array<[string, number]> = []
        let tStage = tSet0
        const stage = (name: string) => {
          const now = performance.now()
          syncMs.push([name, Math.round(now - tStage)])
          tStage = now
        }
        const layoutBatch = new LayoutBatch(editor.view)
        // split declared-height rows: resolve the engine's target heights to tr elements
        const rowFillEls: Array<{ el: Element; targetPx: number; extraPx?: number }> = []
        for (const f of rowFills) {
          const b = blocks[blockIndex.firstAtTop(f.blockTop, (bb) => !!bb.tableRows)]
          if (!b?.el) continue
          const trs = Array.from(b.el.querySelectorAll('tr')).filter(
            (tr) =>
              !tr.closest('.doc-nested-table') &&
              !tr.classList.contains('page-gap') &&
              !tr.classList.contains('page-repeat-header'),
          )
          const tr = trs[f.row]
          if (tr)
            rowFillEls.push({
              el: tr,
              targetPx: f.targetPx,
              ...(f.extraPx ? { extraPx: f.extraPx } : {}),
              ...(f.padPx !== undefined ? { padPx: f.padPx } : {}),
            })
        }
        setRowFills(editor.view, rowFillEls, layoutBatch, factor)
        stage('rowFills')
        // oversized single-line blocks: resolve the engine's page-bottom clips to their elements
        const oversizeEls: Array<{ el: HTMLElement; clipPx: number }> = []
        for (const c of oversizeClips) {
          const b =
            blocks[blockIndex.firstAtTop(c.blockTop, (bb) => bb.oversizeLineH !== undefined)]
          if (b?.el) oversizeEls.push({ el: b.el, clipPx: c.clipPx })
        }
        setOversizeClips(editor.view, oversizeEls)
        stage('oversize')
        // page/margin-anchored floated tables: resolve the engine's Y shifts to table elements
        const floatVEls: Array<{
          el: Element
          dyPx: number
          flow?: boolean
          carryPx?: number
          pull?: boolean
        }> = []
        // blocks by rounded top: a scan per shift was floats × blocks on picture-heavy
        // documents; the first match in document order wins, as the scan did
        const blockAtTop = (pred: (b: BlockBox) => boolean) => {
          const byTop = new Map<number, Array<{ i: number; bb: BlockBox }>>()
          blocks.forEach((bb, i) => {
            if (!pred(bb)) return
            const k = Math.round(bb.top)
            const list = byTop.get(k)
            if (list) list.push({ i, bb })
            else byTop.set(k, [{ i, bb }])
          })
          return (top: number): BlockBox | undefined => {
            const k = Math.round(top)
            let hit: { i: number; bb: BlockBox } | undefined
            for (const kk of [k - 1, k, k + 1]) {
              const c = byTop.get(kk)?.find((e) => Math.abs(e.bb.top - top) < 0.5)
              if (c && (!hit || c.i < hit.i)) hit = c
            }
            return hit?.bb
          }
        }
        const pageRelBlockAt = blockAtTop((bb) => bb.pageRelVyPx !== undefined)
        for (const f of floatVShifts) {
          const b = pageRelBlockAt(f.blockTop)
          if (b?.el) floatVEls.push({ el: b.el, dyPx: f.dyPx })
        }
        const pictureAt = blockAtTop((bb) => !!bb.floatPicture)
        for (const f of floatPullUps) {
          const b = pictureAt(f.blockTop)
          if (b?.el) floatVEls.push({ el: b.el, dyPx: f.dyPx, pull: true })
        }
        for (const f of floatCarries) {
          const b = blocks.find(
            (bb) =>
              !!bb.el &&
              !bb.floated &&
              Math.abs(bb.top - (bb.carryAppliedPx ?? 0) - f.blockTop) < 0.5,
          )
          if (b?.el && f.carryPx > 0.5) floatVEls.push({ el: b.el, dyPx: 0, carryPx: f.carryPx })
        }
        const floatTableAt = blockAtTop((bb) => Boolean(bb.floatTable))
        for (const f of floatFlows) {
          const b = floatTableAt(f.blockTop)
          if (b?.el) floatVEls.push({ el: b.el, dyPx: 0, flow: true })
        }
        // split floating table: its anchor paragraph (the next block) starts
        // beside the last portion — a flow spacer carries it past the earlier
        // portions, a gap-sized spacer past the table's in-table gaps
        for (const f of floatSplits) {
          const bi = blockIndex.firstAtTop(f.blockTop, (bb) => !!bb.el && !!bb.floatTable)
          const anchor = bi >= 0 ? blocks[bi + 1] : undefined
          if (!anchor?.el || anchor.floated) continue
          const carry = f.blockTop + f.carryPx - (anchor.top - (anchor.carryAppliedPx ?? 0))
          if (carry > 0.5) floatVEls.push({ el: anchor.el, dyPx: 0, carryPx: carry })
          const gapPx = carryGaps.get(f.blockTop) ?? 0
          if (gapPx > 0.5) {
            gaps.push({
              el: anchor.el,
              carryPx: gapPx,
              metrics: { marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 },
            })
            carries.push({ y: anchor.top, px: Math.round(gapPx) })
          }
        }
        const tableGapOf = new Map<number, PageGapSpec>()
        for (const gap of gaps)
          if ('pos' in gap && gap.kind === 'table' && !gap.floatGap && gap.page !== undefined)
            tableGapOf.set(gap.page, gap)
        // mixed-column canvas: paint the engine's regions via per-block width/translate
        // decorations. Built while the natural measuring state still holds: a paragraph
        // cut at column seams resolves where its tail lines start in the plain flow
        const colSpecs =
          viewMode === 'print' && !readMode && colMode === 'mixed' && secList
            ? columnLayoutSpecs(
                blocks,
                slices,
                secList,
                (el, off) => lineStartAnchor(el, off, factor, lineRectsOf),
                (page) => {
                  const m = tableGapOf.get(page)?.metrics
                  return m && m.marginBottom + GAP_BAND + m.marginTop
                },
              )
            : []
        for (const spec of colSpecs) {
          for (const part of spec.table?.parts ?? []) {
            const gap = part.turnPage === undefined ? undefined : tableGapOf.get(part.turnPage)
            if (gap) {
              // the rows below the gap start at their page's top: the table's
              // flow height gives the stacked columns' space back
              const prev = cuts[part.turnPage! - 1]
              gap.pullUp = Math.max(0, prev.usedPx - prev.physUsedPx)
              gap.columnTopPx = part.gapTopPx
            } else if (part.headerPx > 0) {
              const tr = outerTableRows(spec.el)[part.row]
              const repeat = tr ? repeatHeaderClones(tr, part.headerPx, factor) : null
              repeat?.els.forEach((el) => el.classList.add('page-gap-inline'))
              part.headerEls = repeat?.els
              part.headerKey = repeat?.key
            }
          }
          if (!spec.turn) continue
          const gap = lineGapOf.get(spec.el)
          if (gap) turnGap(gap, spec, spec.turn)
          else {
            // no gap inside the paragraph to carry the turn: paint it whole in the head's column
            spec.dx += spec.turn.shiftPx
            delete spec.turn
          }
        }
        // the cuts learn the gap widgets' geometry: every page reader below
        // (float shifts, cell boxes, frames, status bar, thumbnails) reads them
        applyGapLedger(cuts, gapLedgerOf([...gaps, ...nestedGaps.map((g) => g.gap)], overlayPages))
        if (pageLayoutRef.current) pageLayoutRef.current.carries = carries
        // no gap widgets (web / read mode, one page): the flow is the page
        const ledgered = cuts.some((c) => c.gap)
        setFloatVShifts(editor.view, floatVEls, layoutBatch)
        stage('floatV')
        pm.classList.remove('measuring-natural')
        setPageGaps(editor.view, gaps, firstPageFloats, layoutBatch, lastPageFloats)
        stage('pageGaps')
        // unequal columns: a block's width follows the column it lands in,
        // which follows its measured height — one more pass per change, and a
        // block ping-ponging between columns is pinned to its narrower width
        const colGranted = widthPassGate(colWidthPass, colSpecs)
        // sectPr w:vAlign pages ride the same visual-translate channel
        const vaSpecs =
          viewMode === 'print' && !readMode && secList && hfHs
            ? vAlignShiftSpecs(blocks, slices, secList, sectionGeoms(secList, hfHs))
            : []
        // sections whose content width differs from the canvas section: per-block wrap widths
        const secWSpecs =
          viewMode === 'print' && !readMode && secList && hfHs
            ? sectionWidthSpecs(blocks, secList, sectionGeoms(secList, hfHs), paperWPx)
            : []
        // sections disagreeing on the typed docGrid pitch: per-block pitch vars
        const gridSpecs =
          viewMode === 'print' && !readMode && secList ? sectionGridPitchSpecs(blocks, secList) : []
        // sections disagreeing on the docGrid charSpace delta: per-block letter-spacing vars
        const charSpecs =
          viewMode === 'print' && !readMode && secList
            ? sectionCharSpaceSpecs(blocks, secList, doc.parsed.balanceDbcsSpacing === true)
            : []
        // sections disagreeing on the top margin: per-block --doc-margin-top for page-relative anchors
        const topSpecs =
          viewMode === 'print' && !readMode && secList ? sectionTopMarginSpecs(blocks, secList) : []
        // page-opening sections clear the previous section's page-bottom floats
        const sectStartSpecs =
          viewMode === 'print' && !readMode && secList ? sectionPageStartSpecs(blocks, secList) : []
        // w:mirrorMargins: even pages translate onto the swapped text column
        const mirrorSpecs =
          viewMode === 'print' && !readMode && mirrorMargins
            ? mirrorMarginSpecs(
                blocks,
                slices,
                secList ?? [],
                section,
                secList ? pageNumbers(slices, secList) : slices.map((_, n) => n + 1),
              )
            : []
        // sectPr w:textDirection sections: writing-mode boxes placed sideways (width wins)
        const vertSpecs =
          viewMode === 'print' && !readMode && secList && hfHs
            ? verticalTextSpecs(blocks, slices, secList, sectionGeoms(secList, hfHs))
            : []
        // one spec per block: mixed-column placement wins the width, translates add up
        const specLists = [
          gridSpecs,
          charSpecs,
          topSpecs,
          sectStartSpecs,
          secWSpecs,
          mirrorSpecs,
          colSpecs,
          vaSpecs,
          vertSpecs,
        ].filter((l) => l.length > 0)
        let layoutSpecs = specLists.flat()
        if (specLists.length > 1) {
          const mergedSpecs = new Map<HTMLElement, ColumnBlockPlacement>()
          for (const s of layoutSpecs) {
            const prev = mergedSpecs.get(s.el)
            mergedSpecs.set(
              s.el,
              prev ? { ...prev, ...s, dx: prev.dx + s.dx, dy: prev.dy + s.dy } : s,
            )
          }
          layoutSpecs = [...mergedSpecs.values()]
        }
        setColumnLayout(editor.view, layoutSpecs, layoutBatch)
        stage('columnLayout')
        const tCommit0 = performance.now()
        layoutBatch.commit()
        tCommit = performance.now() - tCommit0
        stage('commit')
        // page turns between nested-table rows: gap rows inside the read-only views
        syncNestedTableGaps(editor.view, nestedGaps)
        // in-table gap bands live in the spanning cell's coordinate space:
        // re-anchor them to the paper before the strips are measured/aligned
        syncColumnTableFlow(pm)
        alignTableGapFills(pm, factor)
        stage('tableGapFills')
        // the stylesheet centers a strip on the paper: it sits on the left margin
        // only when the side margins are equal
        const offCenter = (secList?.map((s) => s.settings) ?? [section]).some(
          (s) => s != null && s.marginLeft !== s.marginRight,
        )
        if ((secWSpecs.length > 0 || mirrorMargins || offCenter) && section) {
          const cSet = secList?.[0]?.settings ?? section
          alignGapHfStrips(pm, pageLeftOf(cSet) + twipsToPx(cSet.marginLeft), factor)
        }
        stage('hfStrips')
        // after setPageGaps: widget insertion is synchronous, so anchor rects are final
        if (ledgered)
          stampGapFlowTops(pm, cuts, pm.getBoundingClientRect().top + mTopPx * factor, factor)
        syncFloatShifts(
          pm,
          floats,
          pm.getBoundingClientRect().top + mTopPx * factor,
          factor,
          mTopPx - twipsToPx((sections[0]?.settings ?? section)?.marginTop ?? 0),
          ledgered ? { cuts, carries } : undefined,
        )
        stage('floatShifts')
        // Word keeps anchored objects on the page: cell boxes lifted past the
        // paper top by a negative anchor offset are pushed back down
        clampCellBoxTops(pm, pm.getBoundingClientRect().top, factor)
        clampCellImageTops(pm, factor)
        pinCellBoxesToPage(pm, factor, cuts)
        pinPageRelXPictures(pm, factor, cuts)
        pinMarginStripPictures(pm, factor, cuts)
        pinParagraphRelVPictures(
          pm,
          planOf,
          new Set(gaps.flatMap((g) => ('el' in g && g.suppressLeadMt ? [g.el] : []))),
        )
        stage('clampCells')
        syncCutOverlays((pm.closest('.page-wrap') as HTMLElement) ?? pm, overlayCutAnchors, factor)
        stage('cutOverlays')
        let redrawOverlays: (
          pageCuts: readonly PageCut[] | undefined,
          zoomFactor: number,
        ) => void = () => {}
        {
          // page border (w:pgBorders): per-page overlay boxes (w:display can
          // exclude pages; the border must not run through the page gaps)
          const pbSec = secList?.[0]?.settings ?? section
          const borderStyle = pbSec ? pageBorderStyleOf(pbSec) : null
          const wrapEl = (pm.closest('.page-wrap') as HTMLElement) ?? pm
          const firstFrame = pbSec
            ? { left: pageLeftOf(pbSec), width: twipsToPx(pbSec.pageWidth) }
            : undefined
          const drawPageOverlays = (
            pageCuts: readonly PageCut[] | undefined,
            zoomFactor: number,
            mark?: (name: string) => void,
          ) => {
            syncPageBorders(wrapEl, borderStyle, zoomFactor, firstFrame, pageCuts)
            mark?.('pageBorders')
            syncLineNumbers(
              wrapEl,
              pm,
              blocks,
              secList ?? [],
              zoomFactor,
              blockMetaOf,
              firstFrame,
              pageCuts,
            )
            mark?.('lineNumbers')
            // differing-width documents paint one sheet per page (the shared paper is transparent)
            syncPageSheets(
              wrapEl,
              zoomFactor,
              mixedPaper && viewMode === 'print' && !readMode ? (firstFrame ?? null) : null,
              pageCuts,
            )
          }
          drawPageOverlays(cuts, factor, stage)
          const drawMarginAnnotations = (
            pageCuts: readonly PageCut[] | undefined,
            zoomFactor: number,
          ) =>
            syncMarginAnnotations(
              wrapEl,
              pm,
              comments,
              zoomFactor,
              doc.parsed.blocks,
              editor.view,
              marginHandlersRef.current,
              pageCuts,
            )
          drawMarginAnnotations(cuts, factor)
          // the same again, with the page cut marks of nested tables, when the
          // pages moved under the zoom: without cuts the pages are read from the
          // canvas as it is drawn
          redrawOverlays = (pageCuts, zoomFactor) => {
            syncCutOverlays(wrapEl, overlayCutAnchors, zoomFactor)
            drawPageOverlays(pageCuts, zoomFactor)
            drawMarginAnnotations(pageCuts, zoomFactor)
          }
          overlaysAsDrawnRef.current = false
        }
        stage('sheets+annotations')
        tSetGaps = performance.now() - tSet0
        if (obstaclesChanged) followUp('obstacles')
        // the boxes this pass put on each page are the next pass's obstacles;
        // a pass still moving paragraphs has the anchors at transient places
        if (!obstaclesChanged) {
          const placed = pageBoxObstacles(pm, factor, cuts, floats, firstPagePush)
          if (pageBoxObstaclesSig(placed) !== pageBoxObstaclesSig(pageBoxes)) {
            pageBoxes = placed
            followUp('pageBoxes')
          }
        }
        // a fill just applied to a split row changed the table height under the slices
        const fSig = rowFillsSig(rowFills)
        if (fSig !== rowFillSig) {
          rowFillSig = fSig
          followUp('rowFills')
        }
        // freshly applied wrap widths (section widths, unequal column widths,
        // vertical-text line lengths) change line breaks: one follow-up remeasure with them in the DOM
        const wSig = wrapWidthSig([...secWSpecs, ...colSpecs, ...vertSpecs, ...sectStartSpecs])
        let wrapWidthsChanged = false
        // column widths settling further down the document each pass are
        // progress, not a loop (widthPassGate): a long document with columns
        // of different widths needs a pass per seam
        const colProgress = colGranted && colWidthPass.advanced
        if (wSig !== secWidthSig) {
          secWidthSig = wSig
          wrapWidthsChanged = true
          followUp('width', colProgress)
        }
        if (colGranted) {
          wrapWidthsChanged = true
          followUp('columns', colProgress)
        }
        // freshly applied per-block letter-spacing changes line breaks the same way
        const cSig =
          charSpecs.length === 0
            ? ''
            : `${charSpecs.length}:${[...new Set(charSpecs.map((s) => s.charSpacePt))].join(',')}`
        if (cSig !== charSpaceSig) {
          charSpaceSig = cSig
          wrapWidthsChanged = true
          followUp('charSpace')
        }
        // the shrink loops measured line breaks the new widths just moved;
        // their re-decision rides the follow-up pass already scheduled
        // once a pass has left every width where it was, a later pass (an edit adds or
        // drops a block) re-wraps only the blocks whose own widths it moved; until then
        // every block is measured against the widths still landing
        const wrapNow = wrapKeys(
          [...secWSpecs, ...colSpecs, ...vertSpecs, ...sectStartSpecs],
          charSpecs,
        )
        const rewrapped = wrapApplied && changedWrapBlocks(wrapApplied, wrapNow)
        if (wrapApplied || !wrapWidthsChanged) wrapApplied = wrapNow
        if (wrapWidthsChanged)
          document.dispatchEvent(
            new CustomEvent(WRAP_WIDTHS_COMMITTED_EVENT, {
              detail: rewrapped ? { blocks: rewrapped } : null,
            }),
          )
        // the last page paints as a full sheet like the ones above it:
        // extend the canvas to that page's paper bottom, measured from the last gap
        const paperBoxOf = (
          pageCuts: readonly PageCut[],
          laid: boolean,
        ): [number | null, boolean] => {
          const bands = pagePaperEdges(pageCuts, mTopPx).filter((e) => e.gap.kind !== 'cut')
          const lastBand = bands[bands.length - 1]
          if (!lastBand || slices.length <= 1) return [null, false]
          const last = slices[slices.length - 1]
          const lastSec = secList?.[last.section]?.settings ?? section
          const lastHf = hfHs?.[last.section] ?? singleHfPx
          const paperTop = lastBand.gapBottom - effectiveTopPx(lastSec, lastHf.headerPx)
          if (laid && pageReaderShadow.enabled) {
            const gapEls = pm.querySelectorAll(PAGE_TURN_SEL)
            const lastGapEl = gapEls[gapEls.length - 1]
            const domTop = lastGapEl
              ? (lastGapEl.getBoundingClientRect().bottom - pm.getBoundingClientRect().top) /
                  factor -
                effectiveTopPx(lastSec, lastHf.headerPx)
              : NaN
            if (!(Math.abs(domTop - paperTop) <= 1))
              pageReaderShadow.report('lastPaper', domTop.toFixed(1), paperTop.toFixed(1))
          }
          const paperH = Math.round(paperTop + twipsToPx(lastSec.pageHeight))
          // a mixed-column last page keeps its columns stacked in the flow with no
          // following gap to pull up over the vacated space: pin the box to the
          // paper bottom (the stacked tail below holds nothing visible)
          const stackedTail = last.regions && colMode === 'mixed' && (last.physHeight ?? 0) > 0
          return [paperH, !!stackedTail]
        }
        paperLaid = paperBoxOf(cuts, true)
        paperDrawn = null
        setPaperBox(pm, ...paperLaid)
        // the last page's paper bottom (layout px from the paper stack's top)
        const lastPaperBottom =
          slices.length === 1 ? twipsToPx(section.pageHeight) : (paperLaid[0] ?? undefined)
        const firstSet = secList?.[0]?.settings ?? section
        const pageBoxesOn = (pageCuts: readonly PageCut[]) =>
          publishPageBoxes(
            viewMode === 'print' && !readMode
              ? () =>
                  measurePageBoxes(pm, pageCuts, {
                    first: { left: pageLeftOf(firstSet), width: twipsToPx(firstSet.pageWidth) },
                    settingsOf: (i) =>
                      secList?.[Math.min(i, secList.length - 1)]?.settings ?? section,
                    mirrorMargins,
                  })
              : null,
          )
        pageBoxesOn(cuts)
        let tailNotes: LastPageNotes | null = null
        // the paper box first: the last page's frame ends with the canvas
        pageOverlaysRef.current = (asDrawn, zoomFactor) => {
          const drawn = asDrawn
            ? cutsAsDrawn(
                cuts,
                gapWidgetTops(pm, pm.getBoundingClientRect().top + mTopPx * zoomFactor, zoomFactor),
              )
            : null
          if (drawn || drawnCutsRef.current) {
            drawnCutsRef.current = drawn
            paperDrawn = drawn && paperBoxOf(drawn, false)
            setPaperBox(pm, ...(paperDrawn ?? paperLaid))
            pageBoxesOn(drawn ?? cuts)
            const movedPx = (paperDrawn?.[0] ?? paperLaid[0] ?? 0) - (paperLaid[0] ?? 0)
            setLastPageNotes(tailNotes && { ...tailNotes, topPx: tailNotes.topPx + movedPx })
          }
          redrawOverlays(asDrawn ? undefined : cuts, zoomFactor)
        }
        // endnote area: Word puts it right after the last body line, not at the page
        // bottom — anchor it to the flow end measured in the final display state
        setEndnotesAreaTop(
          endnoteItems.length > 0
            ? endnotesAnchorY(
                pm,
                (pm.closest('.page-wrap') ?? pm).getBoundingClientRect().top,
                factor,
              )
            : null,
        )
        // the last page's footnotes: at its bottom margin, laid out like the areas in the gaps
        const lastIdx = slices.length - 1
        // (a note there reads with its changes accepted; the Reviewing pane lists them)
        // the accepted text is part of the measured one, so it never needs more than the room reserved
        const tailItems = (pageNotes[lastIdx] ?? []).map(({ accepted, ...item }) =>
          accepted ? { ...item, squeezes: undefined, ...accepted } : item,
        )
        if (
          viewMode === 'print' &&
          !readMode &&
          tailItems.length > 0 &&
          lastPaperBottom !== undefined
        ) {
          const lastSec = secList?.[slices[lastIdx].section]?.settings ?? section
          const cols = tailItems[0].cols ?? null
          const heightPx = noteAreaPx(tailItems, cols) + noteSeparatorPx('footnote')
          const wrapTop = (pm.closest('.page-wrap') ?? pm).getBoundingClientRect().top
          const textEnd = notesBeneathText ? endnotesAnchorY(pm, wrapTop, factor) : null
          const bottomPx = bodyBottomPx(lastSec, cuts[lastIdx].hf)
          const topPx =
            textEnd ??
            (pm.getBoundingClientRect().top - wrapTop) / factor +
              lastPaperBottom -
              bottomPx -
              heightPx
          const side = pageMargins(lastSec, cuts[lastIdx].pageNo, mirrorMargins)
          tailNotes = {
            items: tailItems,
            cols,
            topPx: Math.round(topPx * 10) / 10,
            leftPx: pageLeftOf(lastSec) + twipsToPx(side.left),
            widthPx: twipsToPx(lastSec.pageWidth - lastSec.marginLeft - lastSec.marginRight),
            heightPx,
            lineHeightPx: footnoteLineHeightPx(lastSec.docGrid),
          }
        }
        setLastPageNotes((prev) =>
          JSON.stringify(prev) === JSON.stringify(tailNotes) ? prev : tailNotes,
        )
        // for real-device verification/troubleshooting: current slices and block geometry (read-only snapshot, no functional dependency)
        ;(window as unknown as Record<string, unknown>).__pageDebug = {
          slices,
          fastPasses,
          fastReject,
          gapBoundaryMismatch,
          pageCutMismatch,
          pageCutDiag,
          get pageReaderMismatch() {
            return pageReaderShadow.count
          },
          get pageReaderDiag() {
            return pageReaderShadow.diag
          },
          pageReaderShadowed: pageReaderShadow.enabled,
          pageCuts,
          floatSplits,
          pageCutSig: pageCutSignature(pageCuts),
          passGen,
          floatBoxes: floatWatchRec.boxes,
          floatsZeroHeight: floatWatchRec.zeroHeight,
          planDiff,
          planDiffHistogram: planDiffHistogram(planDiff),
          obstacleShadow: { wrappers: obstacleShadow.wrappers, boxes: obstacleShadow.boxes },
          layoutHealth: layoutHealth.snapshot(),
          carriedSamples,
          resumePasses,
          resumeReject,
          resumePage,
          resumeDiag,
          colMode,
          retrigger,
          retriggerLog: chain.log,
          followUps: chain.passes,
          // live: a refusal after the last pass must be visible too
          get loopStops() {
            return chain.stops
          },
          get tabFreezes() {
            return tabLayoutDiag.freezes
          },
          sliceIterationsCapped: lastOut?.iterationsCapped ?? false,
          sliceRunaway: lastOut?.runaway ?? false,
          rowSplitOverflows: lastOut?.rowSplitOverflows ?? 0,
          colSpecs: colSpecs.map((s) => ({
            w: s.widthPx === undefined ? null : Math.round(s.widthPx),
            dx: Math.round(s.dx),
            dy: Math.round(s.dy),
            cls: s.el.className.slice(0, 30),
          })),
          secs: secList?.map((s, i) => ({
            startType: s.startType,
            cols: sectionColumns(s),
            first: s.firstBlockIndex,
            last: s.lastBlockIndex,
            contentH: hfHs
              ? Math.round(sectionGeoms(secList, hfHs)[i]?.contentHeight ?? -1)
              : undefined,
          })),
          blocks: blocks.map((b) => ({
            top: b.top,
            height: b.height,
            docxIndex: b.docxIndex,
            section: b.section,
            empty: b.emptyPara,
            nLines: b.lineBoxes?.length,
            oversize: b.oversizeLineH,
          })),
          tableRows: blocks
            .filter((b) => b.tableRows)
            .map((b) => ({
              top: b.top,
              rows: b.tableRows!.map((r) => ({
                h: Math.round(r.height),
                cb: r.contentBottom === undefined ? null : Math.round(r.contentBottom),
                cuts: r.cutYs?.map((c) => Math.round(c)) ?? null,
              })),
            })),
          remeasureMs: performance.now() - tStart,
          measureMs: tMeasure,
          sliceMs: tSlice,
          sliceIters,
          sliceSplit,
          commitMs: tCommit,
          syncMs,
          gapsBuildMs: tGapsBuild,
          setGapsMs: tSetGaps,
        }
        requestAnimationFrame(() => {
          const tf = performance.now()
          requestAnimationFrame(() => {
            const dbg = (window as unknown as Record<string, Record<string, unknown>>).__pageDebug
            if (dbg) dbg.frameMs = performance.now() - tf
          })
        })
        setGapNoteIds((prev) => {
          if (prev.size === gapIds.size && [...gapIds].every((id) => prev.has(id))) return prev
          return gapIds
        })
      }
      setLayoutRev((v) => v + 1)
    }
    // The shrink loops wait for a pause after an edit: a pass that is due has
    // them measure first, so it slices the lines they leave. That happens
    // before the pass begins, never inside it: what they dispatch may ask for
    // a pass of its own, and then that one runs instead of this one.
    const duePass = () => {
      const due = timer
      flushDeferredMeasures()
      if (timer === due) remeasure()
    }
    const onUpdate = (
      fastIndex: number | null = null,
      dirtyIndex: number | null = fastIndex,
      isFollowUp = false,
    ) => {
      if (disposed) return
      if (fastIndex === null) fastEdits = null
      else fastEdits?.add(fastIndex)
      dirtyFrom = dirtyIndex === null || dirtyFrom === null ? null : Math.min(dirtyFrom, dirtyIndex)
      // while the tail streams, chunks land every few frames: a plain debounce
      // would either never fire (dense chunks) or pay a whole-document pass
      // per chunk (sparse ones); keep the pass already due and pace new ones
      if (isPhasedContentPending()) {
        if (timer) return
        // a whole-document pass grows with the streamed content; keep it to a
        // fraction of the streaming time so the tail lands sooner
        const gap = Math.min(
          STREAMING_PASS_GAP_MAX_MS,
          Math.max(STREAMING_PASS_GAP_MS, lastPassMs * STREAMING_PASS_DUTY),
        )
        const delay = Math.max(300, gap - (performance.now() - lastPassAt))
        timer = window.setTimeout(duePass, delay)
        return
      }
      if (timer) window.clearTimeout(timer)
      // a whole-document pass after every pause blocks typing on long
      // documents: wait longer when the last pass was slow (Word paginates in
      // the background too); short documents keep the 300 ms feel. A typed
      // edit arriving after a follow-up re-arms the timer with the edit delay.
      timer = window.setTimeout(
        duePass,
        isFollowUp
          ? FOLLOW_UP_PASS_DELAY_MS
          : Math.min(EDIT_PASS_DEBOUNCE_MAX_MS, Math.max(300, lastPassMs * EDIT_PASS_DUTY)),
      )
    }
    // while a phased open streams its tail, this effect re-runs as the section
    // state fills in: a synchronous whole-document pass per run made a long
    // open quadratic, so the paced scheduler takes it (the last chunk's update
    // still lands a full pass once the tail has settled)
    flushPaginationRef.current = (fresh = false) => {
      if (fresh) onUpdate()
      // before the pass, not inside it: a pass this asks for is the one run below
      flushDeferredMeasures()
      if (timer === null) return
      window.clearTimeout(timer)
      remeasure()
    }
    if (isPhasedContentPending()) onUpdate()
    else remeasure()
    // async @font-face loading triggers a full reflow (line-break points change); pagination
    // must be remeasured, and cached line samples invalidated (block heights may not change)
    // header/footer strips probed under a fallback face re-measure too
    // (debounced: loadingdone fires per face, thousands of times on CJK documents)
    let hfTimer: number | undefined
    const onFontsChanged = (reprobeHf: boolean) => {
      if (disposed) return
      bumpLineSampleFontEpoch()
      // strut metrics measured under a fallback face before a bundled font loaded
      if (takeSettledMetricFaces()) {
        const parsed = fileCtxRef.current.doc?.parsed
        const live = liveStylesRef.current
        if (parsed) {
          setDocCss(
            docStyleCss(live?.parsed === parsed ? { ...parsed, styles: live.styles } : parsed),
          )
        }
      }
      if (reprobeHf) {
        bumpHfProbeFontEpoch()
        if (hfTimer) window.clearTimeout(hfTimer)
        hfTimer = window.setTimeout(() => setHfMeasureEpoch((e) => e + 1), 300)
      }
      onUpdate()
    }
    // the epoch bump re-runs this effect; an already-settled ready promise must not re-probe
    const fontsLoading = document.fonts.status === 'loading'
    document.fonts.ready.then(() => onFontsChanged(fontsLoading)).catch(() => {})
    const onLoadingDone = () => onFontsChanged(true)
    document.fonts.addEventListener('loadingdone', onLoadingDone)
    // a CJK font's localized name resolves through the installed face's other
    // spelling: the alias map lands over IPC, after the first layout, so the
    // document is re-styled and re-paginated like a settled metric face. An
    // update that touches no declared font must not reflow anything.
    const onAliases = (names: readonly string[]) => {
      seenAliasSeqRef.current = fontAliasAnswers().seq
      const parsed = fileCtxRef.current.doc?.parsed
      if (!parsed) return
      if (!docFontsCoveredBy(parsed, names).length) return
      bumpLineSampleFontEpoch()
      const live = liveStylesRef.current
      setDocCss(docStyleCss(live?.parsed === parsed ? { ...parsed, styles: live.styles } : parsed))
      onUpdate()
    }
    const offFontAliases = onFontAliasesChanged(onAliases)
    const offTableStyle = onTableStyleFirstDrawn(() => {
      const parsed = fileCtxRef.current.doc?.parsed
      if (!parsed) return
      // before the next paint: the table is already drawn under the style's name
      const live = liveStylesRef.current
      flushSync(() =>
        setDocCss(
          docStyleCss(live?.parsed === parsed ? { ...parsed, styles: live.styles } : parsed),
        ),
      )
      onUpdate()
    })
    // an answer that landed between the open's setDocCss and this subscription
    const landed = fontAliasAnswers()
    if (landed.seq !== seenAliasSeqRef.current) onAliases(landed.names)
    scroller.addEventListener('scroll', locate, { passive: true })
    locatePageRef.current = locate
    const onDocUpdate = ({ transaction }: { transaction: Transaction }) => {
      resetWidthPassHistory(colWidthPass)
      onUpdate(singleInlineEditIndex(transaction), firstChangedTopLevelIndex(transaction))
    }
    editor?.on('update', onDocUpdate)
    // justify-shrink re-decides via decoration-only transactions that move the
    // wrap points of justified paragraphs; tiptap 'update' fires only on doc
    // changes, so without this the inline gap widgets keep their pre-shrink cut
    // positions and force a stretched-sparse page-last line (r177). The stale
    // block re-samples via the shrink fingerprint in lineSampleSig.
    // the shrink list covers every justified paragraph; only the entries that
    // differ from the last list moved a wrap point, so the pass resumes there
    let shrinkSig = new Map<number, string>()
    const onShrinkTr = (props: { transaction: Transaction }) => {
      const decos = props.transaction.getMeta(justifyShrinkPluginKey) as
        Array<{ from: number; to: number; type?: { attrs?: { style?: string } } }> | undefined
      if (decos && editor) {
        const next = new Map<number, string>()
        // guard: DecorationSet.create nulls out consumed entries of the array
        // it is handed — a plugin seeing this meta first must not crash us
        for (const d of decos) if (d) next.set(d.from, `${d.to}:${d.type?.attrs?.style ?? ''}`)
        let minPos = Infinity
        for (const [from, sig] of next)
          if (shrinkSig.get(from) !== sig) minPos = Math.min(minPos, from)
        for (const from of shrinkSig.keys()) if (!next.has(from)) minPos = Math.min(minPos, from)
        shrinkSig = next
        if (minPos === Infinity) return
        const { doc: pmDoc } = editor.state
        followUpAt('justify-shrink', pmDoc.resolve(Math.min(minPos, pmDoc.content.size)).index(0))
        return
      }
      if (props.transaction.getMeta(floatFlowChangedMeta)) followUp('float-flow')
      const tabFrom = props.transaction.getMeta(tabReflowMeta) as number | undefined
      if (tabFrom !== undefined && editor) {
        const { doc: pmDoc } = editor.state
        followUpAt('tab-wrap', pmDoc.resolve(Math.min(tabFrom, pmDoc.content.size)).index(0))
      }
    }
    editor?.on('transaction', onShrinkTr)
    return () => {
      disposed = true
      floatWatch.dispose()
      flushPaginationRef.current = () => {}
      locatePageRef.current = () => {}
      // the paper box outlives this closure: the next pass must not measure a drawn one
      const drawnOn = paperDrawn && pmEl()
      if (drawnOn) setPaperBox(drawnOn, ...paperLaid)
      pageOverlaysRef.current = null
      overlaysAsDrawnRef.current = false
      drawnCutsRef.current = null
      if (timer) window.clearTimeout(timer)
      if (hfTimer) window.clearTimeout(hfTimer)
      document.fonts.removeEventListener('loadingdone', onLoadingDone)
      offFontAliases()
      offTableStyle()
      scroller.removeEventListener('scroll', locate)
      editor?.off('update', onDocUpdate)
      editor?.off('transaction', onShrinkTr)
    }
  }, [
    doc,
    section,
    sections,
    editor,
    viewMode,
    readMode,
    blockMetaOf,
    blockPlans,
    pageFootnotesOf,
    hasNoteColumns,
    noteColumnsOf,
    settleFootnotePages,
    endnoteItems,
    notesBeneathText,
    editNote,
    canvasTop,
    effTopSingle,
    effBottomSingle,
    singleVariantGeom,
    singleHfPx,
    hfHeightsOf,
    measureSingleFlow,
    colGeomsFor,
    header,
    footer,
    hfVariants,
    titlePg,
    evenOddHf,
    mirrorMargins,
    hfState,
    hfSections,
    hfResolveAt,
    gapHfDrawn,
    legacyBands,
    comments,
    commentsUi.cards,
    commentsUi.panel,
    // display-mode toggles reflow the text (No Markup hides deletions) and gate
    // the change bars, but dispatch no doc change: remeasure must follow them
    // (revisions-in-balloons lifts deletions out of the flow the same way)
    revisionDisplay,
    balloonMode,
    delSectBreaks,
    pendingWatermarkImage,
    // watermarkDirty gates the parsed watermark out of the gap-strips' float
    // layer (a pending edit replaces it with the ghost/picture preview): a
    // text-watermark change reaches no other dep, so without this the layer
    // keeps painting the old shape behind the new ghost. colMode/hasVertical
    // are memos over `sections`, so listing them restarts nothing extra.
    watermarkDirty,
    colMode,
    hasVertical,
  ])
  // a zoom change runs no layout pass, and the tables painted into columns
  // come out at another height under the new zoom (settleColumnFlowHeights)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const zoomEl = (editor.view.dom as HTMLElement).closest<HTMLElement>('.doc-zoom')
    const liveZoom = canvasZoomOf(zoomEl, zoom / 100)
    const moved = settleColumnFlowHeights(editor.view, liveZoom)
    // a table that came out taller moved the pages below it: what is placed
    // per page (borders, line numbers, column rules, the margin's comments and
    // change bars) follows, and goes back once it no longer does
    if (moved || overlaysAsDrawnRef.current) {
      pageOverlaysRef.current?.(moved, liveZoom)
      overlaysAsDrawnRef.current = moved
    }
  }, [zoom, editor])
  // the page under the viewport middle moves with the zoom, the layout does not
  useEffect(() => locatePageRef.current(), [zoom])

  // the preview measures the canvas without its page gaps (clearPageGaps) and
  // nothing else asks for a pass when it closes: this puts the pages back,
  // before the uncovered canvas paints
  const previewStrippedGapsRef = useRef(false)
  useLayoutEffect(() => {
    if (showPagePreview) previewStrippedGapsRef.current = true
    else if (previewStrippedGapsRef.current) {
      previewStrippedGapsRef.current = false
      layoutNow(true)
    }
  }, [showPagePreview, layoutNow])

  // the continued merged cells of a table that runs on through columns carry the
  // colours they were laid out with: a pass gives them the dark page's
  const fillsDarkRef = useRef(darkPage)
  useLayoutEffect(() => {
    if (fillsDarkRef.current === darkPage) return
    fillsDarkRef.current = darkPage
    if (document.querySelector('.editor-scroll .doc-col-fill')) layoutNow(true)
  }, [darkPage, layoutNow])

  // section at the cursor: the target the Layout tab acts on
  useEffect(() => {
    if (!editor || sections.length === 0) {
      setActiveSection(0)
      return
    }
    const locateSection = () => {
      const { $head } = editor.state.selection
      const topIndex = $head.depth > 0 ? $head.index(0) : 0
      setActiveSection(sectionIndexAtBlock(editor.state.doc, sections, topIndex))
      if (!mirrorMargins) return
      const layout = pageLayoutRef.current
      const el = $head.depth > 0 ? editor.view.nodeDOM($head.before(1)) : null
      // a fresh layout decoration redraws the node, so the measured element may be
      // the block's previous DOM: fall back to its data-idx identity
      const idx = el instanceof HTMLElement ? el.dataset.idx : undefined
      const block =
        layout && el
          ? layout.blocks.find(
              (b) => b.el === el || (idx !== undefined && String(b.docxIndex) === idx),
            )
          : undefined
      setCaretPageNo(
        block && layout
          ? (pageNumbers(layout.slices, layout.sections as SectionInfo[])[
              pageOfY(layout.slices, block.top)
            ] ?? 1)
          : 1,
      )
    }
    locateCaretPageRef.current = locateSection
    locateSection()
    editor.on('selectionUpdate', locateSection)
    return () => {
      editor.off('selectionUpdate', locateSection)
    }
  }, [editor, sections, mirrorMargins])

  // status-bar word count: the whole text is re-walked per doc, so pace it
  // (Word refreshes its count on idle too). A trailing throttle, not a
  // debounce: the streamed tail of a phased open would keep resetting one
  const [wordCount, setWordCount] = useState(0)
  // Word's "selected/total" pair; 0 means no selection, so the bar falls back
  // to the plain total. Cheap enough (a text range, not a document walk) to
  // follow the selection directly rather than ride the throttle above.
  const [selectionWordCount, setSelectionWordCount] = useState(0)
  const [selectionHead, setSelectionHead] = useState(0)
  // changes outside the body: notes and header / footer parts follow their models,
  // textboxes and note anchors the document (revisionRanges refreshes with it)
  const storyRevisions = useMemo<StoryRevision[]>(() => {
    if (!editor || !doc) return []
    const pmDoc = editor.state.doc
    return [
      ...collectHfRevisions(hfState),
      ...collectTextboxRevisions(pmDoc),
      ...collectNoteRevisions(pmDoc, 'footnote', footnotes),
      ...collectNoteRevisions(pmDoc, 'endnote', endnotes),
    ]
    // revisionRanges: the throttled document-change trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, doc, hfState, footnotes, endnotes, revisionRanges])
  storyRevisionsRef.current = storyRevisions
  const allRevisions = useMemo(
    () => (storyRevisions.length ? [...revisionRanges, ...storyRevisions] : revisionRanges),
    [revisionRanges, storyRevisions],
  )
  const revisionCount = allRevisions.length
  const shownRevisions = useMemo(
    () => filterRevisions(allRevisions, revisionFilter),
    [allRevisions, revisionFilter],
  )
  const reviewAuthors = useMemo(() => revisionAuthors(allRevisions), [allRevisions])
  const reviewEntries = useMemo(
    () => (editor ? buildReviewEntries(editor.state.doc, shownRevisions, reviewAuthors) : []),
    [editor, shownRevisions, reviewAuthors],
  )
  const revisionAuthorStyle = useMemo(
    () => revisionAuthorCss(reviewAuthors, revisionFilter.hiddenAuthors, movesByAuthor(tcOptions)),
    [reviewAuthors, revisionFilter.hiddenAuthors, tcOptions],
  )
  const storyAuthorStyle = useMemo(
    () =>
      viewMode === 'story'
        ? storyAuthorshipCss(
            allRevisions,
            ownAuthor,
            revisionFilter.hiddenAuthors,
            movesByAuthor(tcOptions),
          )
        : '',
    [viewMode, allRevisions, ownAuthor, revisionFilter.hiddenAuthors, tcOptions],
  )
  const storyFaceStyle = viewMode === 'story' ? storyFaceRule(storyFace) : ''
  const isActiveEntry = (e: ReviewEntry) =>
    e.rev.story
      ? e.rev.story.id === activeStoryId
      : activeStoryId === null && selectionHead >= e.rev.from && selectionHead <= e.rev.to
  const activeReviewIndex = useMemo(
    () => reviewEntries.findIndex(isActiveEntry),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reviewEntries, selectionHead, activeStoryId],
  )
  useEffect(() => {
    if (!editor) return
    const refreshSelection = () => {
      setSelectionWordCount(selectedWordsOf(editor))
      setSelectionHead(editor.state.selection.head)
      // a caret move in the body ends the stop on a change outside it
      if (lastStoryRef.current !== null) setActiveStoryId(null)
    }
    refreshSelection()
    // ranges added to the selection leave the live one where it is
    let added = multiSelectRanges(editor.view)
    const onTransaction = () => {
      const now = multiSelectRanges(editor.view)
      if (now === added) return
      added = now
      setSelectionWordCount(selectedWordsOf(editor))
    }
    editor.on('selectionUpdate', refreshSelection)
    editor.on('transaction', onTransaction)
    return () => {
      editor.off('selectionUpdate', refreshSelection)
      editor.off('transaction', onTransaction)
    }
  }, [editor])
  useEffect(() => {
    if (!editor) return
    const refreshSelection = () =>
      setSelectionWordCount(
        selectedWordCount(
          editor.state.doc,
          editor.state.selection,
          editor.storage.listNumbering?.defs,
        ),
      )
    refreshSelection()
    editor.on('selectionUpdate', refreshSelection)
    return () => {
      editor.off('selectionUpdate', refreshSelection)
    }
  }, [editor])
  useEffect(() => {
    if (!editor) return
    let timer = 0
    let slowWalk = false
    const refresh = () => {
      timer = 0
      const started = performance.now()
      setWordCount(wordCountOfDoc(editor.state.doc, editor.storage.listNumbering?.defs))
      setRevisionRanges(doc ? revisionsOfDoc(editor.state.doc) : [])
      setSelectionWordCount(
        selectedWordCount(
          editor.state.doc,
          editor.state.selection,
          editor.storage.listNumbering?.defs,
        ),
      )
      slowWalk = performance.now() - started > WORD_COUNT_SLOW_WALK_MS
    }
    const onUpdate = () => {
      if (!timer)
        timer = window.setTimeout(
          refresh,
          slowWalk ? WORD_COUNT_SLOW_INTERVAL_MS : WORD_COUNT_THROTTLE_MS,
        )
    }
    refresh()
    editor.on('update', onUpdate)
    return () => {
      window.clearTimeout(timer)
      editor.off('update', onUpdate)
    }
  }, [editor, doc, docLoading])

  /** Word word-count dialog: pages/lines estimated from the current layout */
  const openStats = useCallback(() => {
    if (!editor) return
    const text = documentTextForWordCount(editor.state.doc)
    const pm = editor.view.dom
    const zoomFactor = zoom / 100
    let lines = 0
    if (pm) {
      for (const el of Array.from(pm.children) as HTMLElement[]) {
        const cs = getComputedStyle(el)
        let lh = parseFloat(cs.lineHeight)
        if (!Number.isFinite(lh) || lh <= 0) lh = (parseFloat(cs.fontSize) || 15) * 1.2
        lines += Math.max(1, Math.round(el.getBoundingClientRect().height / zoomFactor / lh))
      }
    }
    // Word's paragraph figure counts non-empty paragraphs, including those
    // inside table cells (descendants, not just top-level children)
    let paragraphs = 0
    editor.state.doc.descendants((node) => {
      if (node.isTextblock && documentTextForWordCount(node).trim() !== '') paragraphs++
      return true
    })
    const labels = wordTotals(listLabelText(editor.state.doc, editor.storage.listNumbering?.defs))
    const stats = textStats(text)
    const body = {
      ...stats,
      pages: pageInfo.total,
      words: stats.words + labels.words,
      asianChars: stats.asianChars + labels.asianChars,
      nonAsianWords: stats.nonAsianWords + labels.nonAsianWords,
      paragraphs,
      lines,
    }
    const notes = textStats([...footnotes, ...endnotes].map((note) => note.text).join('\n'))
    // a note's lines are not laid out where they can be measured: one per paragraph
    setStats({ body, notes: { ...notes, pages: 0, lines: notes.paragraphs } })
  }, [editor, zoom, pageInfo.total, footnotes, endnotes])

  // Review > Editor, the Tools menu and Word's F7 all run the same AI proofread
  // behind the one-time whole-document-rewrite acknowledgement
  const runAiProofread = useCallback(() => {
    if (!cap('ai')) return
    if (
      localStorage.getItem(AI_REWRITE_ACK_KEY) !== '1' &&
      !window.confirm(t('ribbonAiRewriteConfirm'))
    )
      return
    localStorage.setItem(AI_REWRITE_ACK_KEY, '1')
    setShowAi(true)
    setAiPreset({ text: t('ribbonEditorPrompt'), nonce: Date.now(), autoRun: true })
  }, [setShowAi, setAiPreset])

  // "has unsaved changes" check shared by the close guard and autosave; refreshed on every
  // render (all edit paths forceRender), so the guard's query reads the latest value
  const anyDirtyRef = useRef(false)
  const hasUnsavedChanges = isDocDirty(fileCtxRef.current)
  anyDirtyRef.current = hasUnsavedChanges
  // edits held when the edit lock is lost in place must still prompt on close
  const dirtyWhileEditableRef = useDirtyWhileEditable(
    uniwork.readOnly,
    hasUnsavedChanges || dirtyRef.current,
  )

  // close guard: the main process queries dirty state before closing a tab/window; choosing "Save" runs a full save and reports back
  useEffect(() => {
    const offCheck = window.desktop.onCloseCheck?.(() => {
      window.desktop.reportCloseCheck({
        // a view-only UniWork document cannot be saved in place: nothing to ask,
        // unless it lost its lock while holding edits (those are kept, so ask)
        dirty:
          !!doc &&
          uniworkCloseDirty(
            uniwork.readOnly,
            dirtyWhileEditableRef.current,
            anyDirtyRef.current || dirtyRef.current,
          ),
        autoSave: autoSaveActive && !!doc?.filePath,
        filePath: doc?.filePath ?? null,
      })
    })
    const offSave = window.desktop.onCloseSaveRequest?.(() => {
      // Closing must not report success while edits are still unpersisted, so a
      // save that raced with typing is retried until the file catches up.
      // save(false) never prompts — a pathless first save lands silently in the
      // default folder — so retrying is always safe; reporting "persisted" just
      // because the snapshot had no path yet would close over mid-save edits.
      void saveUntilPersisted({
        save: () => save(false),
        wasIncomplete: () => saveIncompleteRef.current,
        hasPath: () => true,
      }).then(
        (ok) => window.desktop.reportCloseSaveResult(ok === true),
        () => window.desktop.reportCloseSaveResult(false),
      )
    })
    return () => {
      offCheck?.()
      offSave?.()
    }
  }, [doc, save, autoSaveActive, uniwork.readOnly, dirtyWhileEditableRef])

  // autosave: every 30s and on window blur, silently persist pending changes
  useEffect(() => {
    if (tornDown || !autoSaveActive || !doc || !doc.filePath) return
    const tick = () => {
      if (!isDocDirty(fileCtxRef.current)) return
      if (editor?.view.composing) return // don't interrupt IME input
      const active = document.activeElement as HTMLElement | null
      if (active?.closest('td[contenteditable], .doc-textbox')) return // mid in-place edit
      void save(false, true)
    }
    // the timed save waits for a pause in the typing; leaving the window saves at once
    let cancelWait = () => {}
    const id = window.setInterval(() => {
      cancelWait()
      cancelWait = runWhenInputIdle(tick, { busy: () => !!editor?.view.composing })
    }, 30_000)
    window.addEventListener('blur', tick)
    return () => {
      window.clearInterval(id)
      cancelWait()
      window.removeEventListener('blur', tick)
    }
  }, [tornDown, autoSaveActive, doc, editor, save])

  // After an AI run changed a never-saved document, the panel asks before saving (an AI run
  // writes nothing by itself): App offers the name the first save would use (the first heading,
  // see firstSaveName), and the card's Save runs that normal first save under the shown name.
  useEffect(() => {
    const onRunDone = (e: Event) => {
      const detail = (e as CustomEvent<AiRunDoneDetail>).detail
      const cur = fileCtxRef.current
      if (!detail?.mutated || !cur.doc || cur.doc.filePath || !anyDirtyRef.current) return
      detail.offerSave(firstSaveName(cur) ?? '')
    }
    const onSaveOffer = (e: Event) => {
      const name = (e as CustomEvent<AiSaveOfferDetail>).detail?.name
      if (fileCtxRef.current.doc?.filePath) return
      void saveByUser(name || undefined)
    }
    window.addEventListener(AI_RUN_DONE_EVENT, onRunDone)
    window.addEventListener(AI_SAVE_OFFER_EVENT, onSaveOffer)
    return () => {
      window.removeEventListener(AI_RUN_DONE_EVENT, onRunDone)
      window.removeEventListener(AI_SAVE_OFFER_EVENT, onSaveOffer)
    }
  }, [saveByUser])

  // ProseMirror handles keydown before window bubbling. On non-Latin layouts
  // the same physical key may otherwise reach an editor command before Save.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const command = matchSaveShortcut(event)
      if (!command || (command === 'save-as' && !cap('saveAs'))) return
      event.preventDefault()
      event.stopPropagation()
      if (command === 'save-as') void save(true)
      else if (cap('save')) saveCurrentFile()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [save, saveCurrentFile])

  useEffect(() => {
    // editing shortcuts only fire when focus is in an editor surface (main
    // ProseMirror, textbox sub-editor, in-place table cell) or nowhere at all —
    // never while typing in the find box, AI input or other form fields
    const focusInEditor = () => {
      const el = document.activeElement
      if (!el || el === document.body) return true
      return !!(el as HTMLElement).closest('.ProseMirror, td[contenteditable]')
    }
    const handler = (e: KeyboardEvent) => {
      if (isModalOpen()) {
        // Ctrl+H is Replace here; macOS would delete a letter of the dialog's field with it
        if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyH') e.preventDefault()
        return
      }
      // Print: with a document the native menu / browser owns the shortcut; with none it must
      // not vanish silently (printDoc answers with the "open a document" message)
      if (isNoDocumentPrintKey(e, !!doc, cap('print'))) {
        e.preventDefault()
        void printDoc()
        return
      }
      const command = matchAppShortcut(e)
      if (!command) return
      const canEdit = !!editor?.isEditable && focusInEditor()
      // the command's editor: a focused textbox sub-editor wins, like the ribbon
      const target = editor && canEdit ? (getActiveSubEditor() ?? editor) : null
      // body-only commands: textboxes have no headings, list numbering or paragraph indents
      const body = target && !getActiveSubEditor() ? editor : null
      const toggleStyle = (attr: 'vertAlign' | 'caps', value: string) => {
        if (!target) return false
        const current = target.getAttributes('docTextStyle')[attr]
        target
          .chain()
          .focus()
          .setMark('docTextStyle', { [attr]: current === value ? null : value })
          .run()
        return true
      }
      const onTarget = (apply: (ed: Editor) => void) => {
        if (!target) return false
        apply(target)
        return true
      }
      // still handled inside a textbox, where the command has nothing to change
      const onBody = (apply: (ed: Editor) => void) => {
        if (!target) return false
        if (body) apply(body)
        return true
      }
      const ifDoc = (apply: () => void) => {
        if (!doc) return false
        apply()
        return true
      }
      const ifEditing = (apply: () => void) => {
        if (!doc || !canEdit) return false
        apply()
        return true
      }
      const openFind = (bump: Dispatch<SetStateAction<number>>) => {
        if (!doc) return
        // bump even when the panel is already open: focus returns to the find box
        setShowFind(true)
        bump((n) => n + 1)
      }
      const spacing = (lineSpacing: number) =>
        onTarget((ed) => setParaAttrs(ed, { lineSpacing, lineRule: null, lineRawTwips: null }))
      const style = (level: 'p' | 'h1' | 'h2' | 'h3') =>
        onBody(() =>
          applyHeadingLevelRef.current(level === 'p' ? 0 : (Number(level[1]) as 1 | 2 | 3)),
        )
      // true: the key is handled and its default suppressed
      const run: Record<AppShortcut, () => boolean> = {
        // Ctrl/Cmd+O stays the browser's own dialog where the host grants no Open
        open: () => consumeWhen(cap('open'), () => void openFile()),
        'print-preview': () => ifDoc(() => setShowPagePreview(true)),
        find: () => {
          openFind(setFindFocusInput)
          return true
        },
        // Word's Shift+F4: the open panel steps to its next match; with it closed there is no
        // query to repeat, so the key opens Find
        'find-next': () =>
          ifDoc(() => (showFind ? setFindNext((n) => n + 1) : openFind(setFindFocusInput))),
        replace: () => {
          openFind(setFindFocusReplace)
          return true
        },
        goto: () => ifDoc(() => openFind(setFindFocusGoTo)),
        shortcuts: () => {
          setShowShortcuts(true)
          return true
        },
        strike: () => onTarget((ed) => ed.chain().focus().toggleMark('strike').run()),
        'font-dialog': () => ifEditing(() => setShowFontDialog(true)),
        // grow/shrink go through the ribbon closure so bursts stay coalesced
        'grow-font': () => onTarget(() => ribbonActionsRef.current.stepFontSize?.(1)),
        'shrink-font': () => onTarget(() => ribbonActionsRef.current.stepFontSize?.(-1)),
        'grow-font-1pt': () => onTarget(() => ribbonActionsRef.current.nudgeFontSize?.(1)),
        'shrink-font-1pt': () => onTarget(() => ribbonActionsRef.current.nudgeFontSize?.(-1)),
        superscript: () => toggleStyle('vertAlign', 'superscript'),
        subscript: () => toggleStyle('vertAlign', 'subscript'),
        // Word's Shift+F3 case ring
        'change-case': () => onTarget((ed) => applyCase(ed, nextCaseMode(selectionText(ed)))),
        'all-caps': () => toggleStyle('caps', 'all'),
        'small-caps': () => toggleStyle('caps', 'small'),
        'hidden-text': () => onTarget(toggleHiddenText),
        'clear-formatting': () =>
          onTarget((ed) =>
            onSelectedText(ed, (c) =>
              c.command(({ tr }) => {
                for (const { $from, $to } of tr.selection.ranges)
                  removeMarksKeepingHidden(tr, $from.pos, $to.pos)
                return true
              }),
            ),
          ),
        'align-left': () => onTarget((ed) => alignSelectionOrTable(ed, 'left')),
        'align-center': () => onTarget((ed) => alignSelectionOrTable(ed, 'center')),
        'align-right': () => onTarget((ed) => alignSelectionOrTable(ed, 'right')),
        'align-justify': () => onTarget((ed) => alignSelectionOrTable(ed, 'justify')),
        'spacing-1': () => spacing(1),
        'spacing-15': () => spacing(1.5),
        'spacing-2': () => spacing(2),
        indent: () => onBody((ed) => stepParagraphIndent(ed, 1)),
        outdent: () => onBody((ed) => stepParagraphIndent(ed, -1)),
        'hanging-indent': () => onBody((ed) => stepHangingIndent(ed, 1)),
        'hanging-indent-off': () => onBody((ed) => stepHangingIndent(ed, -1)),
        'clear-para': () => onBody(clearParagraphFormatting),
        'style-normal': () => style('p'),
        'style-h1': () => style('h1'),
        'style-h2': () => style('h2'),
        'style-h3': () => style('h3'),
        bullets: () => onBody(() => ribbonActionsRef.current.toggleList?.('bullet')),
        numbering: () => onBody(() => ribbonActionsRef.current.toggleList?.('ordered')),
        link: () => ifEditing(() => setShowLinkModal(true)),
        comment: () =>
          ifEditing(() => {
            setShowComments(true)
            startNewComment()
          }),
        footnote: () => ifEditing(() => insertNote('footnote')),
        endnote: () => ifEditing(() => insertNote('endnote')),
        'field-date': () => ifEditing(() => insertField('DATE')),
        'field-time': () => ifEditing(() => insertField('TIME')),
        'update-fields': () => !!editor?.isEditable && ifDoc(updateFields),
        'toggle-field-codes': () => !!editor && ifDoc(() => toggleAllFieldCodes(editor.view)),
        // forced by an editing restriction, track changes cannot be turned off
        'track-changes': () =>
          ifDoc(() => !isProtected && !trackChangesForced && toggleTrackChangesByUser()),
        'word-count': () => ifDoc(openStats),
        // Word's spelling & grammar check
        proofread: () => ifDoc(runAiProofread),
        'formatting-marks': () => ifDoc(() => setShowMarks((v) => !v)),
        'styles-pane': () => ifDoc(() => setShowStylesPane(true)),
      }
      if (run[command]()) e.preventDefault()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [
    openFile,
    editor,
    doc,
    updateFields,
    openStats,
    startNewComment,
    insertNote,
    insertField,
    runAiProofread,
    trackChangesForced,
    printDoc,
    showFind,
    isProtected,
    toggleTrackChangesByUser,
  ])

  // double-click an inline equation / click an equation block's edit button (ones with LaTeX source or MathType OMML) -> reopen the equation dialog for editing
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          pos: number
          latex: string
          kind?: 'inline' | 'block'
          isMathType?: boolean
          omml?: string
        }>
      ).detail
      if (editor && doc && detail) setEqEditTarget({ kind: 'inline', ...detail })
    }
    window.addEventListener('ai-docs-edit-inline-math', handler)
    return () => window.removeEventListener('ai-docs-edit-inline-math', handler)
  }, [editor, doc])

  // native application menu → renderer commands
  useEffect(() => {
    return window.desktop.onMenuCommand((command, payload) => {
      const align = (value: 'left' | 'center' | 'right' | 'justify') =>
        editor && alignSelectionOrTable(editor, value)
      switch (command) {
        case 'paste-match-style':
        case 'paste-match-style-hidden': {
          if (!payload || !document.hasFocus()) break
          // a copy with hidden words comes as its HTML
          const hidden = command === 'paste-match-style-hidden'
          const active = document.activeElement
          const subEditor = getActiveSubEditor()
          const target = subEditor?.view.dom === active ? subEditor : editor
          if (target && target.view.dom === active) {
            // With no clipboard event to reinterpret, ProseMirror pastes literal
            // text and applies the caret's formatting through clipboardTextParser.
            if (!target.isEditable) break
            if (hidden) pasteHiddenAsText(target.view, payload)
            else target.view.pasteText(payload)
          } else if (active?.matches('input, textarea, [contenteditable="true"]')) {
            // a cell edited in place would take hidden words without their mark
            if (hidden && refusePasteInPlace(active)) break
            // Keep native selection and undo in the search box and other text fields.
            const text = hidden
              ? new window.DOMParser().parseFromString(payload, 'text/html').body.textContent
              : payload
            document.execCommand('insertText', false, text ?? '')
          }
          break
        }
        case 'new':
          if (
            fileCtxRef.current.refusedMessage &&
            typeof window.desktop?.reportOpenRefused === 'function'
          )
            break
          void newFile()
          break
        case 'open':
          void openFile()
          break
        case 'open-path':
          if (payload) void openRecent(payload)
          break
        case 'save':
          saveCurrentFile()
          break
        case 'save-in-place':
          void save(false, false, undefined, true)
          break
        case 'save-as':
          void save(true)
          break
        case 'undo':
          editor?.chain().focus().undo().run()
          break
        case 'redo':
          editor?.chain().focus().redo().run()
          break
        case 'zoom-in':
          setZoom((z) => stepDocsZoom(z, 1))
          break
        case 'zoom-out':
          setZoom((z) => stepDocsZoom(z, -1))
          break
        case 'zoom-100':
          setZoom(100)
          break
        case 'zoom-set':
          if (payload) setZoom(clampDocsZoom(Number(payload)))
          break
        case 'zoom-page-width':
          zoomFit('width')
          break
        case 'zoom-whole-page':
          zoomFit('page')
          break
        case 'zoom-multi-page':
          zoomFit('multi')
          break
        case 'toggle-ai':
          setShowAi((v) => !v)
          break
        case 'toggle-dark':
          updateDarkPage(!darkPageRef.current)
          break
        case 'insert-table':
          // Word semantics: the menu opens the Insert Table dialog (custom rows/cols)
          if (editor && doc) setShowTableModal(true)
          break
        case 'insert-image':
          if (editor && doc) void insertImageViaDialog(editor)
          break
        case 'insert-page-break':
          if (editor && doc) insertPageBreakAt(editor)
          break
        case 'insert-link':
          if (editor && doc) setShowLinkModal(true)
          break
        case 'insert-equation':
          if (editor && doc) setShowEquationModal(true)
          break
        // Menu parity with the shortcuts and the right-click menu
        case 'insert-comment':
          if (editor && doc) {
            setShowComments(true)
            startNewComment()
          }
          break
        case 'font-dialog':
          if (doc) setShowFontDialog(true)
          break
        case 'text-effects-dialog':
          if (editor?.isEditable && doc) setTextEffectsTarget(getActiveSubEditor() ?? editor)
          break
        case 'paragraph-dialog':
          if (doc) setShowParaDialog(true)
          break
        case 'word-count':
          if (doc) openStats()
          break
        case 'ai-proofread':
          if (doc) runAiProofread()
          break
        case 'shortcuts':
          setShowShortcuts(true)
          break
        case 'autocorrect-options':
          setAutoTextList(autoTextEntries())
          setShowAutoCorrect(true)
          break
        case 'preferences':
          setShowPreferences(true)
          break
        case 'table-gridlines':
          toggleTableGridlines()
          break
        case 'table-insert-cells':
        case 'table-delete-cells':
        case 'table-split-cells':
        case 'table-properties':
          if (!editor || !doc || !editableOrToast(editor)) break
          if (!ensureCaretInTable(editor.state, editor.view.dispatch)) {
            showToast(t('ribbonNotInTable'), 'error')
            break
          }
          setTableDialog(
            command === 'table-insert-cells'
              ? 'insertCells'
              : command === 'table-delete-cells'
                ? 'deleteCells'
                : command === 'table-split-cells'
                  ? 'splitCells'
                  : 'properties',
          )
          break
        default:
          if (command.startsWith('table-')) {
            if (!editor || !doc) break
            // selecting is fine on a read-only document; everything else edits
            if (!command.startsWith('table-select-') && !editableOrToast(editor)) break
            if (!ensureCaretInTable(editor.state, editor.view.dispatch)) {
              showToast(t('ribbonNotInTable'), 'error')
              break
            }
            editor.view.focus()
            const cmd = TABLE_MENU_COMMANDS[command]?.(tableSectionWidthPx)
            if (command === 'table-distribute-rows') distributeRowsEvenly(editor.view)
            else if (cmd) cmd(editor.state, editor.view.dispatch, editor.view)
          }
          break
        // menu accelerators reach the strip / textbox editor that has focus, like the ribbon
        case 'bold':
          ;(getActiveSubEditor() ?? editor)?.chain().focus().toggleMark('bold').run()
          break
        case 'italic':
          ;(getActiveSubEditor() ?? editor)?.chain().focus().toggleMark('italic').run()
          break
        case 'underline':
          ;(getActiveSubEditor() ?? editor)?.chain().focus().toggleMark('underline').run()
          break
        case 'align-left':
          align('left')
          break
        case 'align-center':
          align('center')
          break
        case 'align-right':
          align('right')
          break
        case 'align-justify':
          align('justify')
          break
        case 'page-setup':
          setRibbonTabRequest({ tab: 'layout', nonce: Date.now() })
          break
        case 'find':
          if (doc) {
            setShowFind(true)
            setFindFocusInput((n) => n + 1)
          }
          break
        case 'replace':
          if (doc) {
            setShowFind(true)
            setFindFocusReplace((n) => n + 1)
          }
          break
        case 'goto':
          if (doc) {
            setShowFind(true)
            setFindFocusGoTo((n) => n + 1)
          }
          break
        case 'export-pdf':
          void exportPdf()
          break
        case 'edit-links':
          if (doc) setHfLinksDoc(doc.parsed)
          break
        case 'export-html':
          void exportHtml()
          break
        case 'export-markdown':
          void exportMarkdown()
          break
        case 'export-images':
          void exportImages()
          break
        case 'print':
          void printDoc()
          break
      }
    })
  }, [
    editor,
    doc,
    newFile,
    openFile,
    openRecent,
    save,
    saveCurrentFile,
    exportPdf,
    exportHtml,
    exportMarkdown,
    exportImages,
    printDoc,
    zoomFit,
    openStats,
    startNewComment,
    runAiProofread,
    toggleTableGridlines,
    tableSectionWidthPx,
    updateDarkPage,
  ])

  // Resolve the bookmark anchor against the original block XML, fall back to
  // matching the heading text of a TOC entry.
  const jumpToAnchor = useCallback(
    (anchor: string, tocTitle = '') => {
      let target: Element | null = null
      if (anchor && doc) {
        const block = doc.parsed.blocks.find((b) => b.originalXml?.includes(`w:name="${anchor}"`))
        if (block && block.docxIndex !== null) {
          target = document.querySelector(`.ProseMirror.doc-page [data-idx="${block.docxIndex}"]`)
        }
      }
      const title = tocTitle.replace(/\s+/g, '')
      if (!target && title) {
        target =
          [...document.querySelectorAll('.ProseMirror.doc-page :is(h1,h2,h3,h4,h5,h6)')].find(
            (h) => (h.textContent ?? '').replace(/\s+/g, '') === title,
          ) ?? null
      }
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    },
    [doc],
  )

  /** ⌘-click / Open Hyperlink: browser for http(s) (main-process openExternal), in-document jump for #bookmark */
  const openLink = useCallback(
    (href: string, tocTitle = '') => {
      const target = linkTarget(href)
      if (target?.kind === 'external') window.open(target.url)
      else if (target?.kind === 'anchor' || tocTitle) {
        jumpToAnchor(target?.kind === 'anchor' ? target.name : '', tocTitle)
      }
    },
    [jumpToAnchor],
  )

  // Word: links and TOC entries jump on ⌘/Ctrl+click only; a plain click just
  // places the caret.
  const onDocClick = useCallback(
    (e: ReactMouseEvent) => {
      const tag = (e.target as HTMLElement).closest('.doc-comment-marker') as HTMLElement | null
      if (tag?.dataset.commentId) {
        setShowComments(true)
        setCommentFocus({ id: tag.dataset.commentId, nonce: Date.now() })
        return
      }
      const commentSpan = (e.target as HTMLElement).closest('.doc-comment') as HTMLElement | null
      if (commentSpan && (!isReadOnlyProfile() || serverMode !== null)) {
        const ids = (commentSpan.dataset.commentIds ?? '').split(' ')
        const hit = comments.find((c) => !c.done && !c.parentId && ids.includes(c.id))
        if (hit) {
          setShowComments(true)
          setCommentFocus({ id: hit.id, nonce: Date.now() })
        }
      }
      const mod = e.metaKey || e.ctrlKey
      // a linked picture is followed like a link of the text, its own link first (Word)
      const ownHref = mod && editor ? pictureLinkUnder(editor, e.target) : null
      // a linked picture of a header or footer at the point, by what lies over
      // what: one in front of the text before anything of the text, one behind
      // the text after it (hfPictureFollowedAt)
      const stripHrefOf = (picture: HTMLElement) => {
        const at = hfPictureTargetOf(picture)
        return (at ? hfPictureAsShownRef.current(at)?.hlink?.href : null) ?? null
      }
      const stripPicture =
        mod && editor && scrollContainerRef.current
          ? hfPictureFollowedAt(
              scrollContainerRef.current,
              e.target as Element,
              e.clientX,
              e.clientY,
              {
                editing: hfEditingRef.current != null,
                linked: (picture) => stripHrefOf(picture) != null,
              },
            )
          : null
      const stripHref = stripPicture ? stripHrefOf(stripPicture) : null
      const pictureHref =
        stripPicture && stripPicture.dataset.hfBehind == null ? stripHref : (ownHref ?? stripHref)
      if (pictureHref) {
        e.preventDefault()
        openLink(pictureHref)
        return
      }
      // read-only display anchors are outside contenteditable and would navigate
      // the renderer in place
      const a = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null
      if (a) {
        e.preventDefault()
        if (mod) openLink(a.getAttribute('href') ?? '')
        return
      }
      if (!mod) return
      const line = (e.target as HTMLElement).closest('.doc-toc-line') as HTMLElement | null
      if (line) jumpToAnchor(line.dataset.tocAnchor ?? '', line.dataset.tocTitle ?? '')
    },
    [comments, openLink, jumpToAnchor, serverMode],
  )

  /** Editor right-click menu, only inside the document body */
  const onDocContextMenu = useCallback(
    (e: ReactMouseEvent) => {
      if (readMode || (isProtected && !commentsAllowed)) return
      // a picture of the header or footer being edited that is no part of its
      // text: the press selected it (hf-float-edit), the menu is its own
      const stripPicture =
        hfEditingRef.current && scrollContainerRef.current
          ? hfPictureAt(scrollContainerRef.current, e.clientX, e.clientY, {
              behind: true,
              fixed: true,
            })
          : null
      if (stripPicture && hfPictureTargetOf(stripPicture)) {
        const seq = ++ctxSeq.current
        window.desktop.claimContextMenu?.(seq)
        const img =
          stripPicture instanceof HTMLImageElement
            ? stripPicture
            : stripPicture.querySelector('img')
        setCtxMenu({
          x: e.clientX,
          y: e.clientY,
          seq,
          imageSrc: img?.getAttribute('src') ?? null,
          stripPicture: true,
        })
        return
      }
      const bubble = (e.target as HTMLElement).closest(
        '.comment-bubble, .comment-balloon, .doc-del-marker',
      ) as HTMLElement | null
      if (!bubble && !(e.target as HTMLElement).closest('.doc-page')) return
      // Keyboard (Shift+F10 / menu key): open at the caret, not at the event point.
      // Tests and some engines send a pointerless event at 0,0. Chromium instead
      // synthesizes one at the caret's center with button -1 (a real right-click
      // is button 2); that point sits ~9px above the caret bottom.
      const fromKeyboard = e.button < 0 || (e.clientX === 0 && e.clientY === 0)
      // desktop: no preventDefault, Blink must still request a context menu so the
      // main process receives the misspelling data it relays to this menu (and
      // suppresses the native one). The web frame has no main process: claim the
      // event here, unless Shift asks for the browser's menu (its spellcheck, extensions).
      if (isWebFrame()) {
        if (e.shiftKey && !fromKeyboard) return
        e.preventDefault()
      }
      const seq = ++ctxSeq.current
      window.desktop.claimContextMenu?.(seq)
      let x = e.clientX
      let y = e.clientY
      let pos: number | null = null
      if (fromKeyboard && editor) {
        pos = contextMenuCaret(editor)
        const c = editor.view.coordsAtPos(pos)
        x = c.left
        y = c.bottom
      }
      let subPicture: Editor | null = null
      let imageSrc: string | null = null
      if (bubble && editor) {
        // a balloon stands for its anchor: the menu acts on that change or thread
        const commentId = bubble.dataset.commentId ?? null
        const at = commentId
          ? commentAnchors(editor.state.doc).find((a) => a.id === commentId)?.from
          : bubble.classList.contains('doc-del-marker')
            ? editor.view.posAtDOM(bubble, 0)
            : Number(bubble.dataset.pos)
        if (at != null && Number.isFinite(at)) {
          const size = editor.state.doc.content.size
          pos = Math.min(at, size)
          // Word selects the whole change so New Comment anchors on it
          const end = Math.min(Number(bubble.dataset.end), size)
          const doc = editor.state.doc
          // between() snaps ends that fall outside a textblock (deleted paragraph marks, tables)
          const sel =
            Number.isFinite(end) && end > pos
              ? TextSelection.between(doc.resolve(pos), doc.resolve(end))
              : TextSelection.near(doc.resolve(pos), 1)
          editor.view.dispatch(editor.state.tr.setSelection(sel))
        }
        setCtxMenu({ x, y, seq, pos, imageSrc, link: null, commentId, balloon: true })
        return
      }
      // Word behavior: right-clicking outside the selection moves the cursor there first (menu items act on the clicked block)
      if (editor) {
        // Right-clicking directly on an image / floating object selects it as a
        // node (Word shows Wrap Text / Position on a plain right-click), so the
        // context menu can offer wrap + z-order without a prior left-click.
        let protectedEl = (e.target as HTMLElement).closest(
          ".doc-protected[data-doc-protected='image'], .doc-protected.doc-img-float",
        ) as HTMLElement | null
        // behind-text pictures live under the text layer's hit box: when the
        // press hits no glyph, fall through to the picture painted below
        // (Word selects it there too)
        if (!protectedEl && !fromKeyboard) {
          const under = findFloatImageAt(x, y)
          if (under) protectedEl = under.closest('.doc-protected') as HTMLElement | null
        }
        const img = (e.target as HTMLElement).closest('img') ?? protectedEl?.querySelector('img')
        imageSrc = img?.getAttribute('src') || null
        let selectedNode = false
        // a floating run picture is its own node, outside any .doc-protected block
        const runPic =
          !protectedEl && !fromKeyboard ? runPictureAtEvent(editor.view, e.target, x, y) : null
        if (!fromKeyboard && (subPicture = selectSubEditorPicture(editor, e.target))) {
          selectedNode = true
          protectedEl ??= (e.target as HTMLElement).closest<HTMLElement>('.doc-protected')
        }
        if (runPic && !subPicture) {
          editor.view.dispatch(
            editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, runPic.pos)),
          )
          imageSrc = runPic.img.getAttribute('src') || imageSrc
          selectedNode = true
        } else if (protectedEl) {
          const dom = editor.view.nodeDOM.bind(editor.view)
          let nodePos = -1
          editor.state.doc.descendants((node, pos) => {
            if (nodePos !== -1) return false
            if (node.type.name === 'docProtected' && dom(pos) === protectedEl) nodePos = pos
            return nodePos === -1
          })
          if (nodePos !== -1) {
            const tr = editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, nodePos))
            editor.view.dispatch(tr)
            selectedNode = true
          }
        }
        // a press in an open header or footer is not a place in the body
        if (!selectedNode && !fromKeyboard) {
          const hit = editor.view.posAtCoords({ left: x, top: y })
          if (hit) {
            pos = hit.pos
            const { from, to } = editor.state.selection
            if (hit.pos < from || hit.pos > to) {
              editor.commands.setTextSelection(hit.pos)
            }
          }
        }
      }
      const anchorEl = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null
      const tocLine = (e.target as HTMLElement).closest('.doc-toc-line') as HTMLElement | null
      const link = anchorEl
        ? { href: anchorEl.getAttribute('href') ?? '' }
        : tocLine
          ? {
              href: `#${tocLine.dataset.tocAnchor ?? ''}`,
              toc: true,
              tocTitle: tocLine.dataset.tocTitle ?? '',
            }
          : null
      setCtxMenu({ x, y, seq, pos, atCaret: fromKeyboard, imageSrc, link, subPicture })
    },
    [readMode, isProtected, commentsAllowed, editor],
  )

  /** what of a page-gap strip stays while its text is edited: its pictures that
   *  tell no line (they are selected there) and what shapes its lines; the
   *  editor draws the picture lines between its paragraphs */
  const hfKeptInEditing = (nodes: Node[]) =>
    nodes.filter(
      (n) =>
        n instanceof HTMLElement &&
        ((n.classList.contains('page-hf-images') &&
          !n.classList.contains('page-hf-picture-line')) ||
          n.classList.contains('page-hf-obstacle')),
    )
  /** double-click on a page-gap strip: edit that page's header/footer in place */
  const startGapHfEdit = (el: HTMLElement) => {
    if (readMode || isProtected || hfEditorRef.current) return
    const kind = el.dataset.hfKind as 'header' | 'footer' | undefined
    if (!kind) return
    const si = Number(el.dataset.hfSection ?? 0)
    const variant = (el.dataset.hfVariant as HfView | undefined) ?? 'default'
    const pageIdx = Number(el.dataset.hfPageIdx ?? 0)
    const page = el.dataset.hfPage ?? '1'
    const resolved = hfResolveAt(si, kind, variant)
    const value = resolved.value ?? { text: '' }
    let host = el
    let saved = Array.from(el.childNodes)
    el.replaceChildren(...hfKeptInEditing(saved))
    el.classList.add('page-hf-editing')
    let committed = false
    const handle = mountHfEditor(el, {
      value,
      pageNo: page,
      pageTotal: el.dataset.hfTotal ?? '1',
      sectionPages: el.dataset.hfSectionPages,
      spellcheck: spellcheckActive,
      blank: hfBlankPara(kind, fileCtxRef.current.doc?.parsed.styles),
      unstatedSpacing: hfUnstatedSpacingOf(fileCtxRef.current.doc?.parsed),
      pictureLines: hfPictureLines(resolved.images).lines,
      onCommit: (next) => {
        committed = true
        // the ribbon may have unlinked the section since the editor opened
        commitHfAtRef.current(si, kind, variant, next, resolved.owner)
      },
      onExit: () => {
        host.classList.remove('page-hf-editing')
        // the text committed at a pause is drawn already: the next pagination keeps this element
        host.replaceChildren(...saved)
        // a change of the format alone changes no key of the gap, so what was put back is
        // from before it: ask for the strips anew
        if (committed) setGapHfDrawn((n) => n + 1)
        if (hfEditorRef.current === handle) hfEditorRef.current = null
        setHfEditing(null)
      },
    })
    hfEditorRef.current = handle
    setHfEditing({ kind, section: si, variant, pageIdx, owner: resolved.owner })
    // a re-pagination (Link to Previous, distance, another strip's commit) rebuilds the
    // gap widgets: the open editor moves into the strip's new element instead of dying
    const selector = `.page-gap-hf.page-hf-${kind}[data-hf-page-idx="${pageIdx}"]`
    const watch = () => {
      if (hfEditorRef.current !== handle) return
      if (!host.isConnected) {
        const next = document.querySelector<HTMLElement>(selector)
        if (!next) {
          handle.exit()
          return
        }
        saved = Array.from(next.childNodes)
        next.replaceChildren(...hfKeptInEditing(saved), handle.editor.view.dom)
        next.classList.add('page-hf-editing')
        host = next
        // detaching dropped the focus with the old widget
        handle.editor.view.focus()
      }
      requestAnimationFrame(watch)
    }
    requestAnimationFrame(watch)
  }
  const startGapHfEditRef = useRef(startGapHfEdit)
  startGapHfEditRef.current = startGapHfEdit
  const planStoryRevisionsRef = useRef(planStoryRevisions)
  planStoryRevisionsRef.current = planStoryRevisions
  const commitHfAtRef = useRef(commitHfAt)
  commitHfAtRef.current = commitHfAt
  const firstPageNoText = formatPageNumber(
    sections[0]?.pageNumberStart ?? 1,
    sections[0]?.pageNumberFmt,
  )
  const lastPageNoText = lastPageNo?.text ?? String(pageInfo.total)
  const lastPageIdx = Math.max(0, pageInfo.total - 1)
  /** open the strip editor for `kind` on page `pageIdx` (default: the document's first header / last footer) */
  const openHfEditor = (kind: 'header' | 'footer', pageIdx?: number) => {
    hfEditorRef.current?.exit()
    const edge =
      pageIdx === undefined || (kind === 'header' ? pageIdx === 0 : pageIdx === lastPageIdx)
    const el = edge
      ? null
      : document.querySelector<HTMLElement>(
          `.page-gap-hf.page-hf-${kind}[data-hf-page-idx="${pageIdx}"]`,
        )
    if (el) startGapHfEdit(el)
    else setHfAreaEditRequest({ kind, nonce: Date.now() })
  }
  const openHfEditorRef = useRef(openHfEditor)
  openHfEditorRef.current = openHfEditor
  // Word: a double-click anywhere in a page's top or bottom margin opens that
  // page's header or footer, empty or not (the strips cover only their text)
  /** every page's top and bottom margin on the canvas, from the last pagination pass */
  const marginBandsNow = () => {
    const layout = pageLayoutRef.current
    const pm = editor?.view.dom
    if (!layout || layout.cuts.length === 0 || !pm) return null
    const r = pm.getBoundingClientRect()
    const zf = zoom / 100
    const secList = layout.flow?.secList
    const bands = pageMarginBands(
      cutsNow() ?? layout.cuts,
      parseFloat(getComputedStyle(pm).paddingTop) || 0,
      r.height / zf,
      (page) => {
        const cut = layout.cuts[page]!
        const set = secList?.[cut.section]?.settings ?? section
        return set ? bodyBottomPx(set, cut.hf) : 0
      },
    )
    return { bands, rect: r, zf }
  }
  const hfMarginHitOf = (e: { target: EventTarget | null; clientX: number; clientY: number }) => {
    if (readMode || isProtected || viewMode !== 'print') return null
    if (!(e.target instanceof Element) || e.target.closest(HF_MARGIN_SKIP)) return null
    if (e.target.closest('.page-hf')) return null
    const now = marginBandsNow()
    if (!now || e.clientX < now.rect.left || e.clientX > now.rect.right) return null
    return hfBandAt(now.bands, (e.clientY - now.rect.top) / now.zf)
  }
  const hfMarginHitRef = useRef(hfMarginHitOf)
  hfMarginHitRef.current = hfMarginHitOf
  const hfMarginDblClickRef = useRef((e: ReactMouseEvent) => {
    const hit = hfMarginHitRef.current(e)
    if (hit) openHfEditorRef.current(hit.kind, hit.page)
  })
  // the body keeps its selection: no word under a margin double-click
  useEffect(() => {
    if (!editor) return
    const storage = editor.storage.doubleClickWord
    storage.claimed = (event) => hfMarginHitRef.current(event) != null
    return () => {
      storage.claimed = null
    }
  }, [editor])
  // floating header pictures: moved and resized in header editing, reached from
  // the body by a double-click (Word)
  const hfFloatEditRef = useRef({ open: openHfEditor, commit: commitHfPictureAt, editable: false })
  hfFloatEditRef.current = {
    open: openHfEditor,
    commit: commitHfPictureAt,
    editable: !readMode && !isProtected,
  }
  useEffect(() => {
    const root = scrollContainerRef.current
    if (!root) return
    return installHfFloatEdit({
      root,
      editing: () => hfEditingRef.current != null,
      editable: () => hfFloatEditRef.current.editable,
      open: (kind, pageIdx) => hfFloatEditRef.current.open(kind, pageIdx),
      commit: (t, edit) =>
        hfFloatEditRef.current.commit(t.section, t.kind, t.variant, t.drawing, edit),
      onSelection: (pick) => {
        hfPictureRef.current = pick
        setHfPicture(pick)
      },
      onDoubleClick: () => setShowPicturePane(true),
    })
  }, [])
  const toggleEvenOddHf = (on: boolean) => {
    hfEditorRef.current?.exit()
    setEvenOddHf(on)
    setEvenOddHfDirty(true)
    setStatus(on ? t('appEvenOddOn') : t('appEvenOddOff'))
  }
  /** a built-in header or footer takes the strip, in one step Undo takes back */
  const applyHfDesign = (si: number, kind: 'header' | 'footer', variant: HfView, id: string) => {
    // what was being typed is committed first, so Undo comes back to it
    flushSync(() => hfEditorRef.current?.exit())
    const page = sections[si]?.settings ?? section
    const width = page ? page.pageWidth - page.marginLeft - page.marginRight : 9360
    const next = hfDesignValue(id, kind, width)
    if (next) commitHfStripChange((state) => withHfEdit(state, si, kind, variant, next))
  }
  const onHfAction = (action: HfAction) => {
    const cur = hfEditing
    const sub = hfEditorRef.current?.editor
    // the ribbon button took the focus; Word keeps the caret in the strip
    const refocus = () => {
      if (hfEditorRef.current) sub?.commands.focus()
    }
    const sectionOf = (kind: 'header' | 'footer') =>
      cur?.section ?? (kind === 'header' ? 0 : lastSectionIdx)
    const variant = cur?.variant ?? 'default'
    switch (action.type) {
      case 'close':
        hfEditorRef.current?.exit()
        break
      case 'goto':
      case 'edit':
        openHfEditor(action.kind, cur?.pageIdx)
        break
      case 'design':
        applyHfDesign(sectionOf(action.kind), action.kind, variant, action.id)
        break
      case 'remove':
        hfEditorRef.current?.exit()
        commitHfAt(sectionOf(action.kind), action.kind, variant, { text: '' })
        break
      case 'pageNumber':
        hfEditorRef.current?.exit()
        commitHfAt(sectionOf(action.kind), action.kind, variant, hfPageNumberOnly(action.align))
        break
      case 'pageNumberHere':
        if (sub) insertHfField(sub, 'PAGE')
        break
      case 'numPages':
        if (sub) insertHfField(sub, 'NUMPAGES')
        break
      case 'pageNumberFormat':
        openPgNumModal()
        break
      case 'removePageNumbers':
        hfEditorRef.current?.exit()
        for (const kind of ['header', 'footer'] as const) {
          const v = hfValueAt(sectionOf(kind), kind, variant)
          if (hfHasPageField(v)) commitHfAt(sectionOf(kind), kind, variant, hfWithoutPageMarks(v!))
        }
        break
      case 'field':
        if (sub) insertHfInstrField(sub, action.instr, fieldValue(action.instr))
        break
      case 'picture':
        if (sub) {
          void (async () => {
            const picked = await pickStorablePicture()
            if (picked && hfEditorRef.current) insertHfPicture(sub, picked)
          })()
        }
        break
      case 'linkToPrevious':
        if (cur) setHfLink(cur.section, cur.kind, cur.variant, action.on)
        if (!action.on) refocus()
        break
      case 'pictureLinks':
        hfEditorRef.current?.exit()
        setHfLinksDoc(doc?.parsed ?? null)
        break
      case 'distance':
        setHfDistance(cur?.section ?? activeSection, action.kind, action.twips)
        refocus()
        break
      case 'titlePg':
        toggleTitlePg(action.on)
        refocus()
        break
      case 'evenOddHf':
        toggleEvenOddHf(action.on)
        refocus()
        break
    }
  }
  const hfEditingInfo: HfEditingInfo | null = hfEditing
    ? {
        kind: hfEditing.kind,
        section: hfEditing.section,
        sectionCount: hfSections.length,
        variant: hfEditing.variant,
        linked: hfLinkedAt(hfEditing.section, hfEditing.kind, hfEditing.variant),
        hasPictureLinks: hfLinkRows.length > 0,
        headerDistTwips: (hfSections[hfEditing.section]?.settings ?? section)?.headerDist ?? 720,
        footerDistTwips: (hfSections[hfEditing.section]?.settings ?? section)?.footerDist ?? 720,
        titlePg,
        evenOddHf,
      }
    : null
  const hfSectionLabel = (kind: 'header' | 'footer', si: number) =>
    hfSections.length > 1
      ? t(kind === 'header' ? 'appHfHeaderSectionTag' : 'appHfFooterSectionTag', { n: si + 1 })
      : null

  // Word marks the part being edited by a line across the page where the body
  // starts (header) or ends (footer), tagged with the part's name
  const hfBoundary = (() => {
    if (!hfEditing || viewMode !== 'print') return null
    const band = marginBandsNow()?.bands[hfEditing.pageIdx]
    if (!band) return null
    const { kind, section: si, variant } = hfEditing
    return {
      kind,
      y: kind === 'header' ? band.headerBottom : band.footerTop,
      label: hfSectionLabel(kind, si) ?? t(kind === 'header' ? 'ribbonHeader' : 'ribbonFooter'),
      linked: hfLinkedAt(si, kind, variant) === true,
    }
  })()

  // Word: double-clicking a picture only selects it (the press already did);
  // the image viewer stays on the context menu
  // a double-click on a picture opens Format Picture; one in a header or footer
  // still closed opens that part first
  const onDocDoubleClick = useCallback(
    (e: ReactMouseEvent) => {
      if (editor && doubleClickedPicture(editor, getActiveSubEditor(), e.nativeEvent)) {
        setShowPicturePane(true)
        return
      }
      const target = e.target as HTMLElement
      if (!target.closest('.doc-page')) return
      const gap = target.closest('.page-gap-hf') as HTMLElement | null
      if (gap) startGapHfEditRef.current(gap)
      else hfMarginDblClickRef.current(e)
    },
    [editor],
  )

  useEffect(
    () =>
      editor ? watchDoubleClickOnAskButton(editor, () => setShowPicturePane(true)) : undefined,
    [editor],
  )

  // genoffice CLI (`open --block`, `selection`): the shell evaluates this hook
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__genofficeControl = (req: ControlRequest) =>
      handleDocsControl(req, editor, doc !== null)
  })

  useEffect(() => (editor ? installSelectionBar(editor) : undefined), [editor])

  // e2e/automation hook: lets tests drive open/edit/save without native dialogs
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__aidocs = {
      editor,
      openPath: (path: string) => openRecent(path),
      save: () => save(false),
      getStatus: () => statusText(status, t),
      exportPdfTo: (path: string) => exportPdf(path),
      exportHtmlTo: (path: string) => exportHtml(path),
      exportMarkdownTo: (path: string) => exportMarkdown(path),
      subEditor: () => getActiveSubEditor(),
    }
  }, [editor, openRecent, save, status, exportPdf, exportHtml, exportMarkdown])

  const hfUnstatedSpacing = useMemo(() => hfUnstatedSpacingOf(doc?.parsed), [doc?.parsed])

  // Pending style definitions (Styles pane / AI define_style) show before the
  // save writes them: styles.xml is re-resolved with the patches applied and
  // the live map feeds the gallery, the pane, the format state and the doc CSS.
  const [liveStyles, setLiveStyles] = useState<{
    parsed: ParsedDocFull
    styles: Map<string, StyleInfo>
  } | null>(null)
  useEffect(() => {
    const parsed = doc?.parsed
    const upserts = Object.values(styleUpserts)
    if (!parsed || upserts.length === 0) {
      liveStylesRef.current = null
      setLiveStyles(null)
      return
    }
    let cancelled = false
    previewFontSettings(parsed, upserts, defaultFonts)
      .then((r) => {
        // a document switch or a save re-parse while resolving: their open path already set fresh styles
        if (cancelled || fileCtxRef.current.doc?.parsed !== parsed) return
        liveStylesRef.current = { parsed, styles: r.styles }
        setLiveStyles({ parsed, styles: r.styles })
        editor.storage.listNumbering.styles = r.styles
        setDocCss(docStyleCss({ ...parsed, styles: r.styles }))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [doc, styleUpserts, defaultFonts, editor])
  // shallow-stable snapshot of every editor read the ribbon displays: caret moves
  // that change none of it keep the reference, so the memoized Ribbon skips
  const formatState = useShallowStable(
    computeFormatState(
      editor,
      liveStyles?.parsed === doc?.parsed ? liveStyles?.styles : doc?.parsed.styles,
      doc?.parsed.docDefaults,
    ),
  )

  const ribbonStyles = useMemo(
    () =>
      doc
        ? liveStyles?.parsed === doc.parsed
          ? liveStyles.styles
          : new Map(doc.parsed.styles)
        : undefined,
    [doc, liveStyles],
  )
  const ribbonStylesRef = useRef(ribbonStyles)
  ribbonStylesRef.current = ribbonStyles
  /** the built-in styles this document does not define: listed as in Word, defined with their first use */
  const undefinedStyles = useMemo(
    () => (ribbonStyles ? undefinedBuiltIns(builtInQuickStyles, ribbonStyles) : builtInQuickStyles),
    [builtInQuickStyles, ribbonStyles],
  )

  /** every function prop of the memoized Ribbon, with stable identities (dispatches into the latest render's closures) */
  // ---- selection-scoped AI edit queue ----
  const getQueueItem = useCallback(
    (qid: string) => editQueueRef.current.find((item) => item.qid === qid),
    [],
  )
  const queueAdd = (instruction: string): void => {
    const { from, to, empty } = editor.state.selection
    if (empty || editQueueRef.current.length >= EDIT_QUEUE_MAX) return
    const qid = `q${++queueSeqRef.current}`
    addQueueAnchor(editor, qid, from, to)
    const capturedText = editor.state.doc
      .textBetween(from, to, ' ', ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
    setEditQueue((queue) => [...queue, { qid, instruction, capturedText }])
  }
  const queueUpdate = (qid: string, instruction: string): void =>
    setEditQueue((queue) => queue.map((i) => (i.qid === qid ? { ...i, instruction } : i)))
  const queueRemove = (qid: string): void => {
    removeQueueAnchors(editor, [qid])
    setEditQueue((queue) => queue.filter((i) => i.qid !== qid))
  }
  const queueClear = (): void => {
    clearQueueAnchors(editor)
    setEditQueue([])
  }
  /** a submission hands its items to the run and drops them from the queue */
  const queueConsume = (qids: string[]): void => {
    removeQueueAnchors(editor, qids)
    setEditQueue((queue) => queue.filter((i) => !qids.includes(i.qid)))
  }
  const queueFocus = (qid: string): void => {
    const selection = selectionForAnchor(editor, qid)
    if (!selection) return
    editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView())
    editor.view.focus()
  }
  const askSendNow = (text: string): void => {
    setShowAi(true)
    setAiPreset({ text, nonce: Date.now(), autoRun: true })
  }

  // AI comment tools run the same review-actions code paths as the comments pane
  const aiCommentsAccess = useMemo<AiCommentsAccess>(
    () => ({
      list: () => [
        ...reviewCtxRef.current.comments,
        ...(serverActiveRef.current ? (serverCommentsRef.current?.ai.list() ?? []) : []),
      ],
      // G8-12: on a bound document the tools only fill server composer drafts (invariant 7)
      get server() {
        const handle = serverActiveRef.current ? serverCommentsRef.current : null
        return handle
          ? {
              owns: (id: string) => handle.ai.owns(id),
              draftReply: (id: string, text: string) => handle.ai.draftReply(id, text),
              draftNew: (range: { from: number; to: number }, text: string) =>
                handle.ai.draftNew(range, text),
            }
          : undefined
      },
      reply: (parentId, text) =>
        replyToCommentImpl(reviewCtxRef.current, parentId, text, AI_REVISION_AUTHOR),
      resolve: (id) => {
        const ctx = reviewCtxRef.current
        if (!ctx.comments.some((c) => c.id === id)) return false
        resolveCommentImpl(ctx, id, true)
        return true
      },
      add: (range, text, meta) =>
        addCommentAtImpl(
          reviewCtxRef.current,
          range,
          text,
          meta.author ?? AI_REVISION_AUTHOR,
          meta.initials,
        ),
      remove: (id) => {
        const ctx = reviewCtxRef.current
        if (!ctx.comments.some((c) => c.id === id)) return false
        deleteCommentImpl(ctx, id)
        return true
      },
    }),
    [],
  )

  // AI note tools: the lists mirror this render's writes so two inserts in one
  // agent batch mint distinct ids before React state catches up
  const aiNotesMirror = useRef<Record<'footnote' | 'endnote', NoteInfo[] | null>>({
    footnote: null,
    endnote: null,
  })
  useEffect(() => {
    aiNotesMirror.current = { footnote: null, endnote: null }
  }, [footnotes, endnotes])
  const aiNotesAccess = useMemo<AiNotesAccess>(() => {
    const list = (kind: 'footnote' | 'endnote') =>
      aiNotesMirror.current[kind] ??
      (kind === 'footnote' ? reviewCtxRef.current.footnotes : reviewCtxRef.current.endnotes)
    const commit = (kind: 'footnote' | 'endnote', next: NoteInfo[]) => {
      aiNotesMirror.current[kind] = next
      ;(kind === 'footnote' ? reviewCtxRef.current.setFootnotes : reviewCtxRef.current.setEndnotes)(
        next,
      )
      reviewCtxRef.current.setNotesDirty(true)
    }
    return {
      list,
      add: (kind, text) => {
        const id = nextNoteId(list(kind))
        commit(kind, [...list(kind), { id, text }])
        return id
      },
      remove: (kind, id) => {
        const current = list(kind)
        if (!current.some((n) => n.id === id)) return false
        commit(
          kind,
          current.filter((n) => n.id !== id),
        )
        return true
      },
      replace: (kind, id, next) => {
        const current = list(kind)
        if (!current.some((n) => n.id === id)) return false
        commit(
          kind,
          current.map((n) => (n.id === id ? next : n)),
        )
        return true
      },
      protectedMarkBlock: (kind, id) => {
        const { editor, doc } = reviewCtxRef.current
        if (!editor || !doc) return null
        return protectedNoteMarkBlock(
          editor.state.doc,
          (block) =>
            typeof block.attrs.genXml === 'string'
              ? block.attrs.genXml
              : typeof block.attrs.docxIndex === 'number'
                ? (doc.parsed.blocks[block.attrs.docxIndex]?.originalXml ?? '')
                : '',
          kind,
          id,
        )
      },
    }
  }, [])

  // AI header/footer tool: reads the live HF state and writes through the same
  // commit path as on-canvas editing (variant routing, per-section edits, dirty flags).
  // The overlay mirrors this render's AI writes: an agent batch runs several tools
  // between renders, so a read right after a set must not see the pre-write state
  // (same pitfall as the comments id-minting ref mirror). Recreated per render,
  // by which time React state has caught up.
  const aiHfCtx = {
    overlay: new Map<string, HeaderFooter>(),
    valueOf(kind: 'header' | 'footer', view: HfView): HeaderFooter | null {
      const pending = this.overlay.get(`${kind}:${view}`)
      if (pending) return pending
      return hfValueAt(kind === 'header' ? 0 : lastSectionIdx, kind, view)
    },
    commit: commitHf,
    titlePg,
    evenOddHf,
    multiHf,
    locked: isProtected || readMode,
  }
  const aiHfCtxRef = useRef(aiHfCtx)
  aiHfCtxRef.current = aiHfCtx
  // AI style / watermark tools read and write the same pending stores the save path drains.
  // The upserts ref mirrors the state synchronously: an agent turn runs several style tools
  // between renders, so a define_style followed by applyStyle must see the pending entry.
  const aiStyleUpsertsRef = useRef(styleUpserts)
  aiStyleUpsertsRef.current = styleUpserts
  const styleChangesAllowed = useRef(false)
  styleChangesAllowed.current =
    !isProtected && !readMode && !trackChangesForced && editor.isEditable
  /** queue a style definition for the next save; shared by the AI tools and the Styles pane */
  const upsertStyleDef = useCallback((up: StyleUpsert): string | null => {
    const ctx = fileCtxRef.current
    if (!ctx.doc) return 'no document is open'
    if (!styleChangesAllowed.current) return t('appProtectModeReadOnly')
    const prev = aiStyleUpsertsRef.current[up.styleId]
    const next = {
      ...aiStyleUpsertsRef.current,
      [up.styleId]:
        prev && !up.sourceXml && !up.replace && !up.remove && !prev.remove
          ? {
              ...prev,
              ...up,
              pPr: up.pPr || prev.pPr ? { ...prev.pPr, ...up.pPr } : undefined,
              rPr: up.rPr || prev.rPr ? { ...prev.rPr, ...up.rPr } : undefined,
            }
          : up,
    }
    aiStyleUpsertsRef.current = next
    ctx.setStyleUpserts(next)
    return null
  }, [])
  const builtInDefinition = (styleId: string): StyleUpsert | null =>
    undefinedStyles.has(styleId)
      ? builtInQuickStyleUpsert(
          styleId,
          defaultParagraphStyleId(ribbonStylesRef.current),
          !!themeFonts,
        )
      : null
  /** changing a built-in style defines it first */
  const upsertStyle = (up: StyleUpsert): string | null => {
    const definition = builtInDefinition(up.styleId)
    if (definition && !up.remove) upsertStyleDef(definition)
    return upsertStyleDef(up)
  }
  /**
   * What gives the document the definition of a built-in style it does not have,
   * in the edit that uses it. Unstyled text is in Normal already: that needs none.
   */
  const definingStyle = (info: StyleInfo): ((tr: Transaction) => void) | undefined => {
    const definition = info.isDefault ? null : builtInDefinition(info.styleId)
    return definition ? () => void upsertStyleDef(definition) : undefined
  }
  const applyStyleInfo = (info: StyleInfo) => {
    if (editor)
      applyGalleryStyle(
        editor,
        getActiveSubEditor(),
        info,
        ribbonStylesRef.current,
        formatState.charStyleId,
        definingStyle(info),
      )
  }
  applyHeadingLevelRef.current = (level) => {
    if (!editor) return
    const styles = ribbonStylesRef.current
    const builtIn =
      level && !headingStyleId(styles, level) ? undefinedStyles.get(`Heading${level}`) : undefined
    if (builtIn) applyGalleryStyle(editor, null, builtIn, styles, null, definingStyle(builtIn))
    else applyParagraphStyle(editor, level ? `h${level}` : 'p', styles)
  }
  // Table Design picked a style: a Word built-in the document does not define
  // yet is written into its styles first, as Word does
  const prepareTableStyle = (styleId: string) => {
    const has = (id: string) =>
      !!ribbonStylesRef.current?.has(id) ||
      (!!aiStyleUpsertsRef.current[id] && !aiStyleUpsertsRef.current[id].remove)
    const builtIn = has(styleId) ? undefined : builtInTableStyle(styleId)
    if (builtIn) {
      if (!has('TableNormal'))
        upsertStyleDef({ styleId: 'TableNormal', sourceXml: BUILT_IN_TABLE_NORMAL_XML })
      upsertStyleDef({ styleId, sourceXml: builtIn.xml })
    }
    return tableStyleDisplayOf(styleId)
  }
  const aiDocExtras = useMemo<AiDocExtras>(
    () => ({
      styles: {
        list: () => {
          const ctx = fileCtxRef.current
          const out = new Map<string, AiStyleInfo>()
          for (const s of ctx.doc?.parsed.styles.values() ?? []) {
            if (s.linkedCharShell) continue
            out.set(s.styleId, {
              styleId: s.styleId,
              name: s.name,
              type: s.type,
              ...(s.basedOn ? { basedOn: s.basedOn } : {}),
              ...(s.headingLevel ? { headingLevel: s.headingLevel } : {}),
            })
          }
          const upserts = aiStyleUpsertsRef.current
          const parsed = (id: string) => ctx.doc?.parsed.styles.get(id)
          for (const up of Object.values(upserts)) {
            const cur = out.get(up.styleId)
            const headingLevel = pendingHeadingLevel(up.styleId, (id) => upserts[id], parsed)
            out.set(up.styleId, {
              styleId: up.styleId,
              name: up.name ?? cur?.name ?? up.styleId,
              type: cur?.type ?? up.type ?? 'paragraph',
              ...(up.basedOn === undefined
                ? cur?.basedOn
                  ? { basedOn: cur.basedOn }
                  : {}
                : up.basedOn
                  ? { basedOn: up.basedOn }
                  : {}),
              ...(headingLevel ? { headingLevel } : {}),
              pending: true,
            })
          }
          return [...out.values()]
        },
        upsert: upsertStyleDef,
      },
      watermark: {
        current: () => fileCtxRef.current.watermark,
        set: (spec) => {
          if (!fileCtxRef.current.doc) return 'no document is open'
          applyWatermark(spec)
          return null
        },
      },
      revisionsLocked: isProtected || trackChangesForced,
      storyRevisions: {
        list: () => storyRevisionsRef.current,
        plan: (targets, mode, all) => planStoryRevisionsRef.current(targets, mode, all),
      },
    }),
    [upsertStyleDef, applyWatermark, isProtected, trackChangesForced],
  )

  // Roll back of an AI run restores the state saved beside the PM doc that the AI
  // tools change (comments, header/footer, style table, page setup, watermark).
  // Plain slices read this render's values; comments and style upserts read their
  // synchronous mirrors. The loaded file version keys the capture: a save or
  // reload resets these from the file, so an older capture is not replayed.
  const aiSideLive = {
    commentsDirty,
    header,
    headerDirty,
    footer,
    footerDirty,
    hfVariants,
    hfVariantsDirty,
    sectionHfEdits,
    titlePg,
    titlePgDirty,
    evenOddHf,
    evenOddHfDirty,
    section,
    sectionDirty,
    sections,
    sectionsDirty,
    trailingStartType,
    pgNumEdit,
    pgNumDirtySections,
    watermark,
    watermarkDirty,
    watermarkStyle,
    watermarkPicture,
    notesDirty,
  }
  const aiSideLiveRef = useRef(aiSideLive)
  aiSideLiveRef.current = aiSideLive
  const aiSideState = useMemo<AiSideState>(() => {
    type Live = typeof aiSideLiveRef.current
    const live = <K extends keyof Live>(key: K, set: (value: Live[K]) => void): AiSideSlice => ({
      get: () => aiSideLiveRef.current[key],
      set: (value) => set(value as Live[K]),
    })
    return createAiSideState(
      {
        comments: {
          get: () => commentsLiveRef.current,
          set: (value) => setComments(value as CommentInfo[]),
        },
        styleUpserts: {
          get: () => aiStyleUpsertsRef.current,
          set: (value) => {
            aiStyleUpsertsRef.current = value as Record<string, StyleUpsert>
            setStyleUpserts(aiStyleUpsertsRef.current)
          },
        },
        commentsDirty: live('commentsDirty', setCommentsDirty),
        footnotes: {
          get: () => aiNotesAccess.list('footnote'),
          set: (value) => {
            aiNotesMirror.current.footnote = value as NoteInfo[]
            setFootnotes(value as NoteInfo[])
          },
        },
        endnotes: {
          get: () => aiNotesAccess.list('endnote'),
          set: (value) => {
            aiNotesMirror.current.endnote = value as NoteInfo[]
            setEndnotes(value as NoteInfo[])
          },
        },
        notesDirty: live('notesDirty', setNotesDirty),
        header: live('header', setHeader),
        headerDirty: live('headerDirty', setHeaderDirty),
        footer: live('footer', setFooter),
        footerDirty: live('footerDirty', setFooterDirty),
        hfVariants: live('hfVariants', setHfVariants),
        hfVariantsDirty: live('hfVariantsDirty', setHfVariantsDirty),
        sectionHfEdits: live('sectionHfEdits', setSectionHfEdits),
        titlePg: live('titlePg', setTitlePg),
        titlePgDirty: live('titlePgDirty', setTitlePgDirty),
        evenOddHf: live('evenOddHf', setEvenOddHf),
        evenOddHfDirty: live('evenOddHfDirty', setEvenOddHfDirty),
        section: live('section', setSection),
        sectionDirty: live('sectionDirty', setSectionDirty),
        sections: live('sections', setSections),
        sectionsDirty: live('sectionsDirty', setSectionsDirty),
        trailingStartType: live('trailingStartType', setTrailingStartType),
        pgNumEdit: live('pgNumEdit', setPgNumEdit),
        pgNumDirtySections: live('pgNumDirtySections', setPgNumDirtySections),
        watermark: live('watermark', setWatermark),
        watermarkDirty: live('watermarkDirty', setWatermarkDirty),
        watermarkStyle: live('watermarkStyle', setWatermarkStyle),
        watermarkPicture: live('watermarkPicture', setWatermarkPicture),
      },
      () => {
        const doc = fileCtxRef.current.doc
        return doc && (sideKeyRef.current.get(doc) ?? doc)
      },
    )
  }, [setComments, aiNotesAccess])

  const aiHfAccess = useMemo<AiHeaderFooterAccess>(
    () => ({
      read: () => {
        const ctx = aiHfCtxRef.current
        const textOf = (kind: 'header' | 'footer', view: HfView) => {
          const value = ctx.valueOf(kind, view)
          return value ? hfModelText(value).editable : ''
        }
        const readOnly: NonNullable<AiHfState['readOnly']> = {}
        const shown = (slot: AiHfSlot, kind: 'header' | 'footer', view: HfView) => {
          const value = ctx.valueOf(kind, view)
          const text = value ? hfModelText(value).shownOnly : ''
          if (text) readOnly[slot] = text
        }
        shown('header', 'header', 'default')
        shown('footer', 'footer', 'default')
        if (ctx.titlePg) {
          shown('headerFirst', 'header', 'first')
          shown('footerFirst', 'footer', 'first')
        }
        if (ctx.evenOddHf) {
          shown('headerEven', 'header', 'even')
          shown('footerEven', 'footer', 'even')
        }
        return {
          header: textOf('header', 'default'),
          footer: textOf('footer', 'default'),
          headerFirst: ctx.titlePg ? textOf('header', 'first') : null,
          footerFirst: ctx.titlePg ? textOf('footer', 'first') : null,
          headerEven: ctx.evenOddHf ? textOf('header', 'even') : null,
          footerEven: ctx.evenOddHf ? textOf('footer', 'even') : null,
          titlePg: ctx.titlePg,
          evenOddHf: ctx.evenOddHf,
          multiSection: ctx.multiHf,
          ...(Object.keys(readOnly).length > 0 ? { readOnly } : {}),
        }
      },
      set: (kind, view, given) => {
        const ctx = aiHfCtxRef.current
        if (ctx.locked) return 'the document is read-only; headers/footers cannot be edited'
        const now = ctx.valueOf(kind, view)
        const text = hfTextFromModel(now, given)
        const refusal = redactGuardForPart('set_header_footer', kind, now, applyHfText(now, text))
        if (refusal) return refusal.reason
        if (view === 'first' && !ctx.titlePg) {
          setTitlePg(true)
          setTitlePgDirty(true)
          ctx.titlePg = true
        }
        if (view === 'even' && !ctx.evenOddHf) {
          setEvenOddHf(true)
          setEvenOddHfDirty(true)
          ctx.evenOddHf = true
        }
        const next = applyHfText(ctx.valueOf(kind, view), text)
        ctx.commit(kind, next, view)
        ctx.overlay.set(`${kind}:${view}`, next)
        return null
      },
    }),
    [],
  )

  // AI page-setup tool: reads the live section list (block ranges in PM
  // indexes) and writes through the Layout tab's paths. The mirror lets a
  // batch of tool calls between renders see its own writes: `sections` as they
  // stand after each call and the sectPr each would save to.
  const aiPageCtx = {
    sections: sections.map((s) => ({ ...s })),
    effective: sections.map((_s, i) => effectiveSectPrXml(i) ?? ''),
    locked: isProtected || readMode,
    isBlank: !doc,
  }
  const aiPageCtxRef = useRef(aiPageCtx)
  aiPageCtxRef.current = aiPageCtx
  const aiPageSetupAccess = useMemo<AiPageSetupAccess>(
    () => ({
      list: () => {
        const ctx = aiPageCtxRef.current
        if (!editor || ctx.isBlank || ctx.sections.length === 0) return []
        const pmDoc = editor.state.doc
        const ranges = sectionBlockRanges(pmDoc, ctx.sections)
        return ctx.sections.map((sec, i) =>
          describeSection(sec, i, Math.max(ranges[i]!.first, 0), Math.max(ranges[i]!.last, 0)),
        )
      },
      current: (index) => aiPageCtxRef.current.sections[index],
      set: (index, resolved) => {
        const ctx = aiPageCtxRef.current
        if (ctx.locked) return 'the document is read-only; the page setup cannot be changed'
        const sec = ctx.sections[index]
        if (!sec || !editor) return `section ${index} does not exist`
        const nextXml = applyResolvedPageSetup(ctx.effective[index] ?? sec.sectPrXml, resolved)
        const next: SectionInfo = {
          ...sec,
          settings: resolved.settings,
          titlePg: resolved.titlePg ?? sec.titlePg,
          ...(resolved.pgNum
            ? { pageNumberStart: resolved.pgNum.start, pageNumberFmt: resolved.pgNum.fmt }
            : {}),
        }
        if (sec.pendingBreak) {
          if (!patchPendingSectPr(editor, ctx.sections, index, nextXml))
            return `section ${index} was removed from the document`
          next.sectPrXml = nextXml
        }
        ctx.sections[index] = next
        ctx.effective[index] = nextXml
        setSections((prev) => prev.map((s, i) => (i === index ? next : s)))
        if (sec.pendingBreak) return null
        if (ctx.sections.length <= 1 || index === ctx.sections.length - 1) {
          setSection(resolved.settings)
          setSectionDirty(true)
          if (resolved.titlePg !== undefined) {
            setTitlePg(resolved.titlePg)
            setTitlePgDirty(true)
          }
          if (resolved.pgNum) setPgNumEdit(resolved.pgNum)
        } else {
          setSectionsDirty((d) => (d.includes(index) ? d : [...d, index]))
          if (resolved.pgNum) setPgNumDirtySections((d) => (d.includes(index) ? d : [...d, index]))
        }
        return null
      },
      insertBreak: (type, afterBlockIndex) => {
        const ctx = aiPageCtxRef.current
        if (ctx.locked) return 'the document is read-only; a section break cannot be inserted'
        if (!editor || ctx.isBlank) return 'no document is open'
        const pmDoc = editor.state.doc
        const ownerIdx = sectionIndexAtBlock(pmDoc, ctx.sections, Math.max(afterBlockIndex, 0))
        const owner = ctx.sections[ownerIdx]
        const copyXml = ctx.effective[ownerIdx]
        insertSectionBreakRef.current(
          type,
          afterBlockIndex,
          copyXml ? { sectPr: copyXml, sections: ctx.sections } : undefined,
        )
        if (!owner || !copyXml) return null
        // insertSectionBreak committed the new section to state; the mirror follows
        const created = pendingSectionAt(pmDoc, owner, afterBlockIndex, copyXml)
        // the remainder starts with the chosen type; a pending owner's sectPr was
        // patched in place by insertSectionBreak, the others get it written on save
        const remainderXml = applySectionStartType(copyXml, type)
        const ownerNext: SectionInfo = {
          ...owner,
          firstBlockIndex: created.lastBlockIndex + 1,
          startType: type,
          ...(owner.pendingBreak ? { sectPrXml: remainderXml } : {}),
        }
        ctx.sections.splice(ownerIdx, 0, created)
        ctx.sections[ownerIdx + 1] = ownerNext
        ctx.effective.splice(ownerIdx, 0, copyXml)
        ctx.effective[ownerIdx + 1] = remainderXml
        return null
      },
    }),
    [editor],
  )

  const ribbonActions = useStableCallbacks({
    allocateNumId: (kind: 'bullet' | 'ordered') => allocateListNumId(kind),
    createListDef: (levels: CustomNumberingLevel[]) => {
      setListRecentsEpoch((n) => n + 1)
      return createCustomListDef(levels)
    },
    onListDialog: (kind: ListDialogKind) => setListDialog(kind),
    onParagraphDialog: () => setShowParaDialog(true),
    onPhoneticGuide: (target: Editor) => {
      const ruby = rubyTargetOf(target.state)
      if (ruby) setPhoneticGuide({ editor: target, target: ruby })
      else setStatus(t('ribbonPgSelect'))
    },
    definingStyle,
    onPasteDefaults: () => {
      setAutoTextList(autoTextEntries())
      setShowAutoCorrect(true)
    },
    onTableDialog: (kind: TableDialogKind) => {
      if (
        editor &&
        editableOrToast(editor) &&
        ensureCaretInTable(editor.state, editor.view.dispatch)
      )
        setTableDialog(kind)
    },
    onToggleTableGridlines: toggleTableGridlines,
    onOpen: () => void openFile(),
    onSave: () => void saveByUser(),
    onSaveAs: () => void save(true),
    onNewFromTemplate: () => setShowTemplateGallery(true),
    onSaveAsTemplate: () => void saveAsTemplate(fileCtxRef.current),
    onExportPdf: () => void exportPdf(),
    onSaveCopy: () => void saveCopyDoc(),
    onPrint: () => void printDoc(),
    onConvert: (format: ConvertFormat) => {
      if (format === 'pdf') void exportPdf()
      else if (format === 'html') void exportHtml()
      else if (format === 'md') void exportMarkdown()
      else exportImages()
    },
    onToggleAi: () => setShowAi((v) => !v),
    onSection: (next: SectionSettings) => {
      // layout applies to the cursor's section; the final section's sectPr goes through SaveOptions.section (also drives canvas geometry)
      editSectionSettings((_s, i) => (i === activeSection ? next : null))
      if (sections.length <= 1 || activeSection === sections.length - 1) {
        setSection(next)
        setSectionDirty(true)
      } else {
        setSectionsDirty((d) => (d.includes(activeSection) ? d : [...d, activeSection]))
        setStatus(t('appSectionSettingsApplied', { n: activeSection + 1 }))
      }
    },
    onPageBorderAll: (props: SectionSettings['pageBorderProps'] | null) => {
      const bordered = ({ pageBorderProps: _drop, ...s }: SectionSettings): SectionSettings =>
        props ? { ...s, pageBorder: true, pageBorderProps: props } : { ...s, pageBorder: false }
      editSectionSettings((s) => bordered(s.settings))
      if (section) {
        setSection(bordered(section))
        setSectionDirty(true)
      }
      const earlier = sections.slice(0, -1).map((_, i) => i)
      if (earlier.length > 0) setSectionsDirty((d) => [...new Set([...d, ...earlier])])
    },
    onPaperSizeAll: (
      portraitW: number,
      portraitH: number,
      orientation: SectionSettings['orientation'],
    ) => {
      const sized = (s: SectionSettings): SectionSettings =>
        orientation === 'landscape'
          ? { ...s, orientation, pageWidth: portraitH, pageHeight: portraitW }
          : { ...s, orientation, pageWidth: portraitW, pageHeight: portraitH }
      editSectionSettings((s) => sized(s.settings))
      if (section) {
        setSection(sized(section))
        setSectionDirty(true)
      }
      const earlier = sections.slice(0, -1).map((_, i) => i)
      if (earlier.length > 0) setSectionsDirty((d) => [...new Set([...d, ...earlier])])
    },
    onMirrorMargins: (on: boolean) => {
      if (on === mirrorMargins) return
      setMirrorMargins(on)
      setMirrorMarginsDirty(true)
    },
    onInsertSectionBreak: (type: 'nextPage' | 'continuous' | 'evenPage' | 'oddPage') =>
      insertSectionBreak(type),
    onPageColor: (next: string | null) => {
      setPageColor(next)
      setPageColorDirty(true)
    },
    onWatermark: (next: Watermark | null) => {
      applyWatermark(next)
      const text = typeof next === 'string' ? next : next && 'text' in next ? next.text : null
      setStatus(
        next
          ? t('appWatermarkSet', { text: text ?? t('ribbonWatermarkPicture') })
          : t('appWatermarkRemoved'),
      )
    },
    onThemePick: (theme: ThemeFileTheme) => {
      if (!styleChangesAllowed.current) return
      setThemeFonts(theme.fonts)
      setThemeFontsDirty(true)
      setThemeColors(theme.colors)
      setThemeColorsDirty(true)
      setThemeFormat(theme.format)
      setThemeFormatDirty(true)
      setStatus(t('appThemeColorsApplied', { name: theme.name }))
    },
    onThemeNotice: (message: string) => setStatus(message),
    onThemeSave: () => {
      const current = fileCtxRef.current.doc
      if (!current || !styleChangesAllowed.current || !cap('saveAs') || !window.desktop.saveTheme)
        return
      void readDocxThemeFile(current.parsed.internal.originalBytes, {
        fonts: themeFonts,
        colors: themeColors,
        format: themeFormat,
      })
        .then(async ({ xml, resources }) => {
          if (fileCtxRef.current.doc !== current || !styleChangesAllowed.current) return
          const result = await window.desktop.saveTheme!(
            current.fileName,
            xml,
            current.filePath,
            resources,
          )
          if (result.ok)
            setStatus(
              t('appThemeSaved', {
                name:
                  result.path
                    ?.split(/[\\/]/)
                    .pop()
                    ?.replace(/\.thmx$/i, '') ?? current.fileName,
              }),
            )
          else if (result.error) setStatus(t('appSaveFailed', { error: result.error }))
        })
        .catch((error) => setStatus(t('appSaveFailed', { error: String(error) })))
    },
    onDesignDefault: () => {
      const parsed = doc?.parsed
      if (!parsed || !styleChangesAllowed.current) return
      void Promise.all([
        readDocxStylesXml(parsed.internal.originalBytes, Object.values(styleUpserts), defaultFonts),
        themeFormat ?? readDocxThemeFormat(parsed.internal.originalBytes),
      ])
        .then(([styles, format]) => {
          // Do not capture another document's pending style/default state after an asynchronous read.
          if (fileCtxRef.current.doc?.parsed !== parsed || !styleChangesAllowed.current) return
          saveDesignDefault({
            ...(themeFonts ? { fonts: themeFonts } : {}),
            ...(themeColors ? { colors: themeColors } : {}),
            ...(format ? { format } : {}),
            styles: styleSetXmlOf(styles),
          })
          setStatus(t('ribbonSetAsDefaultDone'))
        })
        .catch((error) => setStatus(t('appSaveFailed', { error: String(error) })))
    },
    onPageDefault: (next: SectionSettings, mirror: boolean) => {
      if (!doc || !styleChangesAllowed.current) return
      const {
        marginTop,
        marginRight,
        marginBottom,
        marginLeft,
        headerDist,
        footerDist,
        gutter,
        gutterAtTop,
        vAlign,
        columns,
      } = next
      savePageDefault({
        section: {
          marginTop,
          marginRight,
          marginBottom,
          marginLeft,
          headerDist,
          footerDist,
          gutter,
          gutterAtTop,
          vAlign,
          columns,
        },
        mirror,
        titlePg: sections[activeSection]?.titlePg ?? titlePg,
        evenOdd: evenOddHf,
      })
      setStatus(t('ribbonDocDefaultDone'))
    },
    onThemeFonts: (fonts: ThemeFonts) => {
      setThemeFonts(fonts)
      setThemeFontsDirty(true)
      setStatus(t('appThemeFontsChanged'))
    },
    onThemeColors: (colors: ThemeColors) => {
      setThemeColors(colors)
      setThemeColorsDirty(true)
      setStatus(t('appThemeColorsApplied', { name: colors.name ?? '' }))
    },
    onInkTool: setInkTool,
    onInkPresets: setInkPresets,
    onInkActivate: setInkActiveId,
    onInkClearAll: clearInks,
    onInsertNote: insertNote,
    onAddSource: (source: SourceInfo) => {
      setSources((prev) => [...prev, source])
      setSourcesDirty(true)
      setStatus(t('appSourceAdded', { title: source.title }))
    },
    headingPages,
    onZoom: setZoom,
    onZoomFit: zoomFit,
    onZoomDialog: () => setShowZoomDialog(true),
    onDarkPage: updateDarkPage,
    onAiPreset: (text: string) => {
      // Word's Editor / Translate start working as soon as they're clicked
      setShowAi(true)
      setAiPreset({ text, nonce: Date.now(), autoRun: true })
    },
    onHeader: (next: HeaderFooter) => commitHfAt(0, 'header', headerAreaView, next),
    onPageNumFormat: openPgNumModal,
    onInsertField: insertField,
    onPickMergeDataSource: () => void pickMergeDataSource(),
    onMergeMailings: mergeMailings,
    onFooter: (next: HeaderFooter) => commitHfAt(lastSectionIdx, 'footer', footerAreaView, next),
    onHfAction: (action: HfAction) => onHfAction(action),
    onHfEdit: (kind: 'header' | 'footer') => openHfEditor(kind),
    onShowMarks: setShowMarks,
    onShowRuler: setShowRuler,
    onShowNav: setShowNav,
    onShowComments: () => toggleShowComments(),
    onToggleComments: () => toggleShowComments(),
    onNewComment: startNewComment,
    onDeleteComment: () => deleteCommentAtCaretImpl(reviewCtxRef.current),
    onDeleteAllComments: (resolvedOnly: boolean) =>
      deleteAllCommentsImpl(reviewCtxRef.current, resolvedOnly),
    onGotoComment: (dir: 1 | -1) => gotoCommentImpl(reviewCtxRef.current, dir),
    onTrackChanges: setTrackChangesByUser,
    onSpellcheck: (on: boolean) => {
      if (largeDocSpellOff) setLargeDocSpellOff(false)
      setSpellcheck(on)
    },
    onRevisionDisplay: (mode: RevisionDisplayMode) => setRevisionDisplay(mode),
    onAcceptRevision: (scope: RevisionScope) => handleRevision('accept', scope),
    onRejectRevision: (scope: RevisionScope) => handleRevision('reject', scope),
    onRevisionFilter: setRevisionFilter,
    onToggleReviewPane: () => setShowReviewPane((v) => !v),
    onGotoRevision: (dir: 1 | -1) => {
      if (!editor) return
      const body = filterRevisions(collectRevisions(editor.state.doc), revisionFilterRef.current)
      const stories = filterRevisions(storyRevisionsRef.current, revisionFilterRef.current)
      const ranges: RevisionRange[] = [...body, ...stories]
      if (ranges.length === 0) return
      // after a stop outside the body the walk continues from that entry
      const at = ranges.findIndex((r) => r.story && r.story.id === lastStoryRef.current)
      setActiveStoryId(null)
      let target: RevisionRange | undefined
      if (at >= 0) target = ranges[(at + dir + ranges.length) % ranges.length]
      else {
        const anchor = editor.state.selection.from
        target =
          dir === 1
            ? (body.find((r) => r.from > anchor) ?? stories[0] ?? body[0])
            : ([...body].reverse().find((r) => r.from < anchor) ?? ranges[ranges.length - 1])
      }
      if (target) showRevision(target)
    },
    onProtectDoc: () => setProtectDialogOwner(currentDocGeneration()),
    onCompare: () => setShowCompare(true),
    onCombine: () =>
      void combineWithFile(
        () => ({
          editor: fileCtxRef.current.editor,
          doc: fileCtxRef.current.doc,
          allowed: styleChangesAllowed.current,
        }),
        setStatus,
      ),
    onViewMode: switchView,
    onReadMode: setReadModeExclusive,
    onShowGrid: setShowGrid,
    onDrawingGrid: () => setDrawingGridOpen(true),
    onSplitView: setSplitView,
    onPagePreview: () => setShowPagePreview(true),
  })

  // the panel closes; Contextual cards stay unless the panel was the List view itself
  const closeCommentsPanel = useCallback(() => {
    setCommentPanelOpen(false)
    setCommentFocus(null)
    cancelNewComment()
    if (closingPanelHidesComments(commentsMode, serverMode?.frame === true)) setShowComments(false)
  }, [cancelNewComment, commentsMode, serverMode])
  const toggleShowComments = useCallback(() => {
    if (showComments) {
      setCommentPanelOpen(false)
      setCommentFocus(null)
      setCommentPopup(null)
      cancelNewComment()
    }
    setShowComments(!showComments)
  }, [showComments, cancelNewComment])

  // the popped-up thread closes on Escape or a click outside it and its icon
  useEffect(() => {
    if (!commentPopup) return
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null
      if (!el?.closest('.comment-bubble.comment-popup, .comment-balloon')) setCommentPopup(null)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setCommentPopup(null)
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [commentPopup])
  useEffect(() => {
    setCommentPopup(null)
  }, [commentsUi.cards, commentsUi.panel])

  // selection / popup changes only restyle the margin layer: redraw it without a pagination pass
  useEffect(() => {
    if (!editor || !doc) return
    const pm = document.querySelector('.editor-scroll .ProseMirror.doc-page') as HTMLElement | null
    const wrap = pm?.closest('.page-wrap') as HTMLElement | null
    if (!pm || !wrap) return
    syncMarginAnnotations(
      wrap,
      pm,
      comments,
      zoom / 100,
      doc.parsed.blocks,
      editor.view,
      marginHandlersRef.current,
    )
    // only the flags on the root matter here; the pagination pass owns every other input
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commentFocus?.id, commentPopup])

  // Simple Markup overlay callbacks (the overlay is rebuilt per pagination
  // frame; a stable object keeps the DOM listeners on the current editor)
  const marginHandlersRef = useRef<MarginHandlers>({})
  marginHandlersRef.current = {
    onChangeBar: (pos) => {
      setRevisionDisplay('all')
      if (!editor) return
      // the bar sits on the change's own line, so it is already in view: just
      // select it; row / cell bars carry a node position, so snap to the nearest text
      const { doc, tr } = editor.state
      const $pos = doc.resolve(Math.min(pos, doc.content.size))
      editor.view.dispatch(tr.setSelection(TextSelection.near($pos, 1)).setMeta(TRACK_IGNORE, true))
    },
    onCommentBalloon: (id) => {
      if (isReadOnlyProfile() && serverMode === null) return
      if (serverMode) {
        // server threads live in the host panel: open it on the clicked thread
        setShowComments(true)
        setCommentFocus({ id, nonce: Date.now() })
        return
      }
      if (iconClickTarget(commentsUi) === 'focus') setCommentFocus({ id, nonce: Date.now() })
      else setCommentPopup(id)
    },
    onCommentSelect: (id) => setCommentFocus({ id, nonce: Date.now() }),
    onCommentReply: (id, text) => replyToComment(id, text),
    onCommentResolve: resolveComment,
    onCommentEdit: editComment,
    onCommentDelete: deleteComment,
  }

  const hasDoc = !!doc
  // a balloon names the change starting at its anchor; a caret may sit on a boundary shared by two
  const revisionsAtCtx = (all: RevisionRange[], pos: number, balloon: boolean) => {
    const hits = revisionsInSelection(all, pos, pos)
    if (!balloon) return hits
    const own = hits.filter((r) => r.from <= pos && pos < r.to)
    return own.length ? own : hits
  }
  const ctxCommentId = useMemo(() => {
    if (!ctxMenu || !editor) return null
    const ids = ctxMenu.commentId
      ? [ctxMenu.commentId]
      : commentIdsAt(editor.state, ctxMenu.pos ?? editor.state.selection.from)
    const open = ids
      .map((id) => comments.find((c) => c.id === id))
      .filter((c): c is CommentInfo => !!c && !c.done)
    const root = open.find((c) => !c.parentId) ?? open[0]
    return root ? (root.parentId ?? root.id) : null
  }, [ctxMenu, editor, comments])
  // the context menu acts on the document as it is now, not the throttled pane snapshot
  const liveRevisions = useMemo(
    () => (ctxMenu && editor ? collectRevisions(editor.state.doc) : []),
    [ctxMenu, editor],
  )
  // Undo/redo availability: refreshed on every transaction so the QAT buttons grey out when empty
  const [histState, setHistState] = useState<{
    canUndo: boolean
    canRedo: boolean
    undoName: UndoName | null
    redoName: UndoName | null
  }>({ canUndo: false, canRedo: false, undoName: null, redoName: null })
  useEffect(() => {
    if (!editor) return
    let raf = 0
    const detachUndoNames = trackUndoNames(editor)
    const refresh = ({ transaction }: { transaction?: { docChanged: boolean } } = {}) => {
      if (transaction?.docChanged) setDocVersion((v) => v + 1)
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const names = undoRedoNames(editor)
        setHistState({
          canUndo: editor.can().undo(),
          canRedo: editor.can().redo(),
          undoName: names.undo,
          redoName: names.redo,
        })
      })
    }
    refresh()
    editor.on('transaction', refresh)
    const stopComments = observeCommentHistory(
      editor,
      () => (serverActiveRef.current ? null : commentsLiveRef.current),
      (rows) => {
        setComments(rows)
        setCommentsDirty(true)
      },
    )
    return () => {
      stopComments()
      if (raf) cancelAnimationFrame(raf)
      editor.off('transaction', refresh)
      detachUndoNames()
    }
  }, [editor, setComments])
  // the Undo and Redo buttons name the step they would take
  const undoKey = histState.canUndo ? undoNameKey(histState.undoName) : null
  const redoKey = histState.canRedo ? undoNameKey(histState.redoName) : null
  const undoStep = undoKey ? stepLabel(t(undoKey)) : null
  const redoStep = redoKey ? stepLabel(t(redoKey)) : null
  useEffect(() => {
    void window.desktop.reportHistoryNames?.({ undo: undoStep, redo: redoStep })
  }, [undoStep, redoStep])
  const undoLabel = undoStep ? t('appUndoNamed', { name: undoStep }) : t('appUndo')
  const redoLabel = redoStep ? t('appRedoNamed', { name: redoStep }) : t('appRedo')
  const quickActions = useMemo(
    () => (
      <>
        {cap('save') && cap('saveChrome') && (
          <button
            className="qa-btn"
            data-tip={t('appSaveShortcutTip', { keys: shortcutHint('save') })}
            aria-label={t('appSave')}
            aria-keyshortcuts={shortcutAria('save') || undefined}
            // a UniWork document saves even when clean (retry after a failed upload)
            disabled={
              !hasDoc ||
              uniwork.readOnly ||
              (!hasUnsavedChanges && !doc?.emptyOnDisk && !uniwork.bound)
            }
            onClick={() => void saveByUser()}
          >
            <IconSave size={16} />
          </button>
        )}
        <button
          className="qa-btn"
          data-tip={shortcutTip(undoLabel, 'undo')}
          aria-label={undoLabel}
          aria-keyshortcuts={shortcutAria('undo') || undefined}
          disabled={!hasDoc || !histState.canUndo}
          onClick={() => editor?.chain().focus().undo().run()}
        >
          <IconUndo size={16} />
        </button>
        <button
          className="qa-btn"
          data-tip={shortcutTip(redoLabel, 'redo')}
          aria-label={redoLabel}
          aria-keyshortcuts={shortcutAria('redo') || undefined}
          disabled={!hasDoc || !histState.canRedo}
          onClick={() => editor?.chain().focus().redo().run()}
        >
          <IconRedo size={16} />
        </button>
        {/* product rule: a UniWork document is only written by an explicit Save, so it has no AutoSave switch */}
        {autoSaveToggleVisible(autoSaveToDisk, uniwork.bound) && (
          <label
            className={`autosave-toggle ${autoSaveActive ? 'on' : ''}${autoSaveBlocked ? ' disabled' : ''}`}
            data-tip={t(autoSaveBlocked ? 'appAutoSaveNeedsSaveTip' : 'appAutoSaveTip')}
            aria-disabled={autoSaveBlocked || undefined}
          >
            <span className="autosave-knob" />
            <span className="autosave-text">{t('appAutoSave')}</span>
            <input
              type="checkbox"
              checked={autoSaveActive}
              disabled={autoSaveBlocked}
              onChange={(e) => setAutoSave(e.target.checked)}
            />
          </label>
        )}
        <span className="qa-sep" aria-hidden="true" />
      </>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      hasDoc,
      doc?.emptyOnDisk,
      hasUnsavedChanges,
      autoSaveActive,
      autoSaveBlocked,
      uniwork.bound,
      uniwork.readOnly,
      editor,
      save,
      lang,
      histState,
    ],
  )

  // ---- Multiple Pages: the grid is a function of zoom × pane width ----
  const [paneW, setPaneW] = useState(0)
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!doc || !el) return
    const ro = new ResizeObserver(() => setPaneW(el.clientWidth))
    ro.observe(el)
    setPaneW(el.clientWidth)
    return () => ro.disconnect()
  }, [doc])
  const mpPaperW = canvasBox ? paperWidthPx(sections, canvasSection) : 0
  const mpSlotW = mpPaperW + markupExtra
  // differing paper widths keep the single column (their sheets are drawn per page)
  const mpUniform = !sections.some((s) => pageLeftPx(s.settings, mpPaperW) > 0.5)
  const mpCols =
    doc && viewMode === 'print' && !readMode && mpUniform && multipageMode
      ? multipageColumns(paneW, mpSlotW, zoom)
      : 1
  const mpWanted = mpCols >= 2
  const [mpFrames, setMpFrames] = useState<PageFrame[]>([])
  const canvasPageH = canvasBox?.height ?? 0
  useEffect(() => {
    if (!mpWanted) {
      setMpFrames((prev) => (prev.length ? [] : prev))
      return
    }
    const wrap = editor?.view.dom.closest<HTMLElement>('.page-wrap')
    if (!wrap) return
    // from the canvas as drawn: the cuts are measured at 100%, and a zoomed table is a little shorter
    const frames = pageFramesFromGaps(wrap, zoom / 100)
    // the canvas ends where the content ends; the grid shows the last sheet whole
    const last = frames[frames.length - 1]
    if (last && last.bottom - last.top < canvasPageH) last.bottom = last.top + canvasPageH
    setMpFrames(frames)
  }, [doc, editor, mpWanted, zoom, layoutRev, canvasPageH])
  const multipage = mpWanted && mpFrames.length >= 2
  const mpLayout = useMemo(
    () =>
      multipage
        ? // every slot is a full sheet: a mid-paragraph cut leaves its canvas frame a
          // few px short of the paper, and Word's grid is equal-height
          layoutMultipage(
            mpFrames.map((f) => Math.max(canvasPageH, f.bottom - f.top)),
            mpCols,
            mpSlotW,
          )
        : null,
    [multipage, mpFrames, mpCols, mpSlotW, canvasPageH],
  )
  const [mpActive, setMpActive] = useState(0)
  const mpActiveIdx = Math.max(0, Math.min(mpActive, mpFrames.length - 1))
  multipageActiveRef.current = multipage ? mpActiveIdx : null
  mpFramesRef.current = mpFrames
  const mpLayoutRef = useRef(mpLayout)
  mpLayoutRef.current = mpLayout
  /** the text drag in flight */
  const mpDragRef = useRef<MultipageDrag | null>(null)

  const [mpSnap, setMpSnap] = useState<CanvasSnapshot | null>(null)
  useEffect(() => {
    if (!multipage) {
      setMpSnap(null)
      return
    }
    const wrap = editor?.view.dom.closest<HTMLElement>('.page-wrap')
    if (!wrap) return
    const raf = requestAnimationFrame(() => setMpSnap(snapshotCanvas(wrap, zoom / 100)))
    return () => cancelAnimationFrame(raf)
  }, [multipage, editor, zoom, layoutRev, mpFrames, mpActiveIdx])

  /** the page under the caret, so the live window follows selection moves and page turns */
  const mpFollowCaret = useCallback(() => {
    if (!editor || multipageActiveRef.current == null || mpDragRef.current) return
    const frames = mpFramesRef.current
    const wrap = editor.view.dom.closest<HTMLElement>('.page-wrap')
    if (!wrap || frames.length === 0) return
    let y: number
    try {
      y = editor.view.coordsAtPos(editor.state.selection.head).top
    } catch {
      return
    }
    const canvasY = (y - wrap.getBoundingClientRect().top) / (zoomLiveRef.current / 100)
    let idx = 0
    for (let i = 1; i < frames.length; i++) if (frames[i].top <= canvasY + 0.5) idx = i
    setMpActive(idx)
  }, [editor])
  useEffect(() => {
    if (!editor || !multipage) return
    const onTr = ({ transaction }: { transaction: Transaction }) => {
      // a typed change settles on its page after the next pagination pass
      if (!transaction.docChanged && transaction.selectionSet) mpFollowCaret()
    }
    editor.on('transaction', onTr)
    return () => {
      editor.off('transaction', onTr)
    }
  }, [editor, multipage, mpFollowCaret])
  useEffect(() => {
    if (multipage) mpFollowCaret()
  }, [multipage, mpFrames, mpFollowCaret])

  /** the position under a client point on the active page; blank paper takes the page's nearest block */
  const mpPosAt = useCallback(
    (x: number, y: number): number | null => {
      const idx = multipageActiveRef.current
      if (!editor || idx == null) return null
      const view = editor.view
      const wrap = view.dom.closest<HTMLElement>('.page-wrap')
      const frames = mpFramesRef.current
      const frame = frames[idx]
      if (!wrap || !frame) return null
      const z = zoomLiveRef.current / 100
      const wrapTop = wrap.getBoundingClientRect().top
      const pageOf = (pos: number): number => {
        const top = (view.coordsAtPos(pos).top - wrapTop) / z
        let at = 0
        for (let i = 1; i < frames.length; i++) if (frames[i].top <= top + 0.5) at = i
        return at
      }
      let pos = view.posAtCoords({ left: x, top: y })?.pos ?? null
      if (pos != null && pageOf(pos) !== idx) pos = null
      if (pos != null) return pos
      const canvasY = (y - wrapTop) / z
      let best: { d: number; r: DOMRect } | null = null
      for (const el of Array.from(view.dom.children) as HTMLElement[]) {
        if (el.classList.contains('ProseMirror-widget')) continue
        const r = el.getBoundingClientRect()
        const top = (r.top - wrapTop) / z
        const bottom = (r.bottom - wrapTop) / z
        if (bottom <= frame.top || top >= frame.bottom) continue
        const d = canvasY < top ? top - canvasY : canvasY > bottom ? canvasY - bottom : 0
        if (!best || d < best.d) best = { d, r }
      }
      if (!best) return null
      // a block that runs over a page turn is probed on this page's part only
      const probe = probeInBand(x, y, best.r, wrapTop + frame.top * z, wrapTop + frame.bottom * z)
      const near = view.posAtCoords(probe)?.pos ?? null
      return near != null && pageOf(near) === idx ? near : null
    },
    [editor],
  )

  const mpDragExtend = useCallback(() => {
    const drag = mpDragRef.current
    if (!drag || !editor) return
    const { doc, selection } = editor.state
    const anchor = drag.picked ? drag.anchor : selection.anchor
    const pos = mpPosAt(drag.x, drag.y)
    const last = drag.block ? drag.block.to : anchor
    if (pos == null || last == null || last > doc.content.size) return
    const sel = drag.block
      ? paragraphDragSelection(doc, drag.block, pos)
      : TextSelection.between(doc.resolve(anchor!), doc.resolve(pos))
    if (!sel.eq(editor.state.selection)) editor.view.dispatch(editor.state.tr.setSelection(sel))
  }, [editor, mpPosAt])
  const mpDragExtendRef = useRef(mpDragExtend)
  mpDragExtendRef.current = mpDragExtend

  const mpDragStart = useCallback(
    (x: number, y: number, picked: boolean, block: DragBlock | null = null) => {
      const pane = scrollContainerRef.current
      if (!pane) return
      mpDragRef.current?.end()
      const pressed = editor?.state.selection
      const drag = startMultipageDrag(
        {
          pane,
          pageAt: (px, py) => {
            const layout = mpLayoutRef.current
            const grid = pane.querySelector<HTMLElement>('.doc-zoom.multipage')
            if (!layout || !grid) return null
            const z = zoomLiveRef.current / 100
            const box = grid.getBoundingClientRect()
            const paneTop = pane.getBoundingClientRect().top + pane.clientTop
            const inPane = Math.max(paneTop + 1, Math.min(paneTop + pane.clientHeight - 1, py))
            return Math.min(
              multipageSlotAt(layout, (px - box.left) / z, (inPane - box.top) / z),
              mpFramesRef.current.length - 1,
            )
          },
          activePage: () => multipageActiveRef.current,
          setActivePage: setMpActive,
          // only a press on selected text can drag it away, and a caret selects none
          selecting: () =>
            !!editor && !!pressed && (pressed.empty || !editor.state.selection.eq(pressed)),
          extend: () => mpDragExtendRef.current(),
          onEnd: () => {
            if (mpDragRef.current === drag) mpDragRef.current = null
            // a paragraph drag ends at the far end of its last paragraph, which may lie on the page after the pointer's
            if (!block) mpFollowCaret()
          },
        },
        x,
        y,
        picked,
        block,
      )
      mpDragRef.current = drag
    },
    [editor, mpFollowCaret],
  )
  useEffect(() => {
    if (!editor || !multipage) return
    const dom = editor.view.dom as HTMLElement
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return
      // the editor answers a triple click itself: the paragraph is selected, and it extends by paragraphs on its own page only
      const block =
        e.detail >= 3 && e.defaultPrevented ? pressedParagraph(editor.state.selection) : null
      if (e.defaultPrevented && !block) return
      if (getActiveSubEditor() || dom.closest('.page-wrap.hf-editing')) return
      const target = e.target instanceof Element ? e.target : null
      const object = 'img, svg, canvas, [draggable="true"], [contenteditable="false"]'
      if (!target || target.closest(object)) return
      mpDragStart(e.clientX, e.clientY, false, block)
    }
    dom.addEventListener('mousedown', onDown)
    return () => {
      dom.removeEventListener('mousedown', onDown)
      mpDragRef.current?.end()
    }
  }, [editor, multipage, mpDragStart])

  /** a press on a painted page moves the live editor there, lands the caret under the pointer and starts a drag from it */
  const mpPickRef = useRef<{ x: number; y: number } | null>(null)
  const onMpPick = useCallback(
    (index: number, x: number, y: number) => {
      mpDragStart(x, y, true)
      mpPickRef.current = { x, y }
      setMpActive(index)
    },
    [mpDragStart],
  )
  useLayoutEffect(() => {
    const pick = mpPickRef.current
    if (!editor) return
    if (!pick) {
      // the browser extends its own drag only on the next pointer move
      mpDragExtend()
      return
    }
    mpPickRef.current = null
    const view = editor.view
    const pos = mpPosAt(pick.x, pick.y)
    if (pos != null) {
      const sel = TextSelection.near(view.state.doc.resolve(pos), 1)
      view.dispatch(view.state.tr.setSelection(sel))
      const drag = mpDragRef.current
      if (drag?.picked) drag.anchor = sel.anchor
    }
    view.focus()
  }, [mpActiveIdx, editor, mpPosAt, mpDragExtend])

  /** scroller offset of the active slot's top edge (CSS px) */
  const mpActiveSlotTop = useCallback((): number | null => {
    const scroller = scrollContainerRef.current
    const grid = scroller?.querySelector<HTMLElement>('.doc-zoom')
    const slot = mpLayout?.slots[mpActiveIdx]
    if (!scroller || !grid || !slot) return null
    const gridTop =
      grid.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    return gridTop + slot.top * (zoom / 100)
  }, [mpLayout, mpActiveIdx, zoom])
  // a caret-driven page turn may land on a slot outside the viewport (zoom
  // changes keep their own anchoring below)
  const mpSeenActiveRef = useRef<number | null>(null)
  useLayoutEffect(() => {
    const scroller = scrollContainerRef.current
    const seen = mpSeenActiveRef.current
    mpSeenActiveRef.current = multipage ? mpActiveIdx : null
    if (!multipage || !scroller || !mpLayout || seen === mpActiveIdx) return
    const top = mpActiveSlotTop()
    if (top == null) return
    const slot = mpLayout.slots[mpActiveIdx]
    const bottom = top + slot.height * (zoom / 100)
    const viewTop = scroller.scrollTop
    const viewBottom = viewTop + scroller.clientHeight
    if (bottom > viewTop && top < viewBottom) return
    scroller.scrollTop = Math.max(0, top - 26)
    scrollPosRef.current = { left: scroller.scrollLeft, top: scroller.scrollTop }
  }, [multipage, mpActiveIdx, mpLayout, mpActiveSlotTop, zoom])

  const multipagePrevRef = useRef({ on: false, cols: 1 })
  useLayoutEffect(() => {
    const prevZoom = prevZoomRef.current
    prevZoomRef.current = zoom
    const anchor = zoomAnchorRef.current
    zoomAnchorRef.current = null
    const container = scrollContainerRef.current
    const page = container?.querySelector<HTMLElement>('.doc-zoom')
    if (!container || !page) return
    // the Multiple Pages grid re-flows when its column count changes: keep
    // the active page in view instead of a point that no longer exists
    const prevMp = multipagePrevRef.current
    const colsNow = multipage ? mpCols : 1
    multipagePrevRef.current = { on: multipage, cols: colsNow }
    if (multipage !== prevMp.on || colsNow !== prevMp.cols) {
      let top = mpActiveSlotTop()
      if (top == null && editor) {
        // grid collapsed: the caret's page in the single column
        try {
          const c = editor.view.coordsAtPos(editor.state.selection.head)
          top = c.top - container.getBoundingClientRect().top + container.scrollTop - 120
        } catch {
          top = null
        }
      }
      if (top != null) {
        container.scrollTop = Math.max(0, top - 26)
        scrollPosRef.current = { left: container.scrollLeft, top: container.scrollTop }
      }
      return
    }
    if (prevZoom === zoom) return

    const ratio = zoom / prevZoom
    const vx = anchor ? anchor.vx : container.clientWidth / 2
    const vy = anchor ? anchor.vy : container.clientHeight / 2
    const cs = getComputedStyle(container)
    const padLeft = parseFloat(cs.paddingLeft) || 0
    const innerWidth = container.clientWidth - padLeft - (parseFloat(cs.paddingRight) || 0)
    const containerRect = container.getBoundingClientRect()
    const pageRect = page.getBoundingClientRect()
    const pageLeft = pageRect.left - containerRect.left + container.scrollLeft
    const pageTop = pageRect.top - containerRect.top + container.scrollTop
    const prevPageLeft = padLeft + Math.max(0, (innerWidth - pageRect.width / ratio) / 2)
    const prev = scrollPosRef.current

    const docX = Math.max(0, prev.left + vx - prevPageLeft)
    const docY = Math.max(0, prev.top + vy - pageTop)
    container.scrollLeft = pageLeft + docX * ratio - vx
    container.scrollTop = pageTop + docY * ratio - vy
    scrollPosRef.current = { left: container.scrollLeft, top: container.scrollTop }
  }, [zoom, multipage, mpCols, mpActiveSlotTop, editor])

  useEffect(() => {
    if (!editor) return
    editor.view.dispatch(
      editor.state.tr
        .setMeta(formattingMarksPluginKey, { on: showMarks, breaks: sectionBreakMap(sections) })
        .setMeta('addToHistory', false),
    )
  }, [editor, showMarks, sections, lang])

  if (!editor) return null

  // canvas geometry is anchored to the first section (stable across cursor moves);
  // sections with a different content width carry per-block width decorations
  // the shared paper must cover the widest section or its content lays out past
  // the paper edge onto the editor background (a white band down the right side);
  // narrower pages are centered on it (pageLeftPx) and paint their own sheets
  const paperW = canvasBox ? paperWidthPx(sections, canvasSection) : 0
  const pageLeftOf = (set: SectionSettings) => pageLeftPx(set, paperW)
  const mixedPaper =
    viewMode === 'print' && !readMode && sections.some((s) => pageLeftOf(s.settings) > 0.5)
  // the trailing footer strip belongs to the LAST page, which is always in the
  // last section; on differing-width docs the stylesheet centering (50% of the
  // first-section paper) puts it at the wrong x, so pin it to its own section
  const lastSection = sections[sections.length - 1]?.settings ?? section
  const lastBox = lastSection ? sectionPageBox(lastSection) : null
  // pin whenever the shared paper is wider than the footer's own section (a wider
  // middle section widens the paper too) or the strip width differs from the
  // first-section default
  // mirrored documents pin the first/last page's strips to that page's own (parity)
  // margin: inside/outside differ, so the stylesheet's centering would miss the body
  const firstPageMargins = canvasSection
    ? pageMargins(canvasSection, sections[0]?.pageNumberStart ?? 1, mirrorMargins)
    : null
  const lastPageMargins = lastSection
    ? pageMargins(lastSection, lastPageNo?.num ?? 1, mirrorMargins)
    : null
  const edgeFooterStyle =
    lastBox &&
    canvasBox &&
    lastPageMargins &&
    (paperW - lastBox.width > 0.5 ||
      Math.abs(lastBox.contentWidth - canvasBox.contentWidth) > 0.5 ||
      mirrorMargins ||
      lastPageMargins.left !== lastPageMargins.right)
      ? {
          width: `${lastBox.contentWidth}px`,
          left: `${pageLeftOf(lastSection!) + twipsToPx(lastPageMargins.left)}px`,
          transform: 'none',
          bottom: `${lastBox.footerDist}px`,
        }
      : undefined
  // symmetric pin for the leading header (it belongs to the first section): the
  // widened shared paper, or side margins that differ, would otherwise center it
  // at the wrong x
  const edgeHeaderStyle =
    canvasBox &&
    canvasSection &&
    firstPageMargins &&
    (paperW - canvasBox.width > 0.5 ||
      mirrorMargins ||
      firstPageMargins.left !== firstPageMargins.right)
      ? {
          width: `${canvasBox.contentWidth}px`,
          left: `${pageLeftOf(canvasSection) + twipsToPx(firstPageMargins.left)}px`,
          transform: 'none',
        }
      : undefined
  const rulerBase = sections[activeSection]?.settings ?? section
  const rulerSwap = mirrorMargins && caretPageNo % 2 === 0
  const rulerSection =
    rulerBase && rulerSwap
      ? { ...rulerBase, marginLeft: rulerBase.marginRight, marginRight: rulerBase.marginLeft }
      : rulerBase
  /** View ▸ Ruler: fixed bars around the document view (none in Multiple Pages) */
  const styleAreaPx = viewMode === 'outline' && !readMode ? twipsToPx(styleAreaTwips) : 0
  const rulersShown = Boolean(
    doc &&
    showRuler &&
    rulerSection &&
    !multipage &&
    !readMode &&
    !isProtected &&
    !refusedMessage &&
    viewMode !== 'story',
  )
  const docZoomStyle = {
    zoom: zoom / 100,
    '--page-w': canvasBox ? `${paperW}px` : undefined,
    '--page-h': canvasBox ? `${canvasBox.height}px` : undefined,
    '--section-content-w': canvasBox ? `${canvasBox.contentWidth}px` : undefined,
    '--page-pad': canvasSection
      ? `${canvasTop}px ${twipsToPx(canvasSection.marginRight)}px ${canvasBottom}px ${twipsToPx(canvasSection.marginLeft)}px`
      : undefined,
    '--page-mt': canvasSection ? `${canvasTop}px` : undefined,
    '--page-mb': canvasSection ? `${canvasBottom}px` : undefined,
    '--page-ml': canvasSection ? `${twipsToPx(canvasSection.marginLeft)}px` : undefined,
    '--page-mr': canvasSection ? `${twipsToPx(canvasSection.marginRight)}px` : undefined,
    '--header-dist': canvasBox ? `${canvasBox.headerDist}px` : undefined,
    '--footer-dist': canvasBox ? `${canvasBox.footerDist}px` : undefined,
    '--page-bg': pageColor ? `#${pageColor}` : undefined,
    // end-of-document footnote area sits on the last page's sheet
    '--last-page-w': mixedPaper && lastBox ? `${lastBox.width}px` : undefined,
    '--last-page-x': mixedPaper && lastSection ? `${pageLeftOf(lastSection)}px` : undefined,
  } as CSSProperties

  // page-dark: dark paper + remapped colors (styles.css @media screen block); a
  // document with its own page color keeps it, Word-style. workspace-dark: the
  // gray canvas band around the dark paper when the chrome itself is light.
  const workspaceClass = [
    'workspace',
    darkPage && !pageColor ? 'page-dark' : '',
    darkPage && !themeDark ? 'workspace-dark' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const docZoomClass = [
    'doc-zoom',
    multipage ? 'multipage' : '',
    showMarks ? 'show-marks' : '',
    `view-${viewMode}`,
    showGrid ? 'show-grid' : '',
    tableGridlines ? 'show-table-gridlines' : '',
  ].join(' ')

  return (
    <div
      className={`app ${readMode ? 'read-mode' : ''}${viewMode === 'story' ? ' story-chrome' : ''}${commentsUi.panel ? ' comments-pane-open' : ''}${revisionDisplay !== 'all' ? ` rev-display-${revisionDisplay}` : ''}${balloonsActive && balloonMode === 'revisions' ? ' rev-balloon' : ''}${revisionFilter.insDel ? '' : ' rev-hide-insdel'}${revisionFilter.format ? '' : ' rev-hide-format'}${tcOptions.balloonLines ? '' : ' markup-no-lines'}`}
      data-balloons={balloonsActive ? balloonMode : undefined}
      data-comment-cards={commentsUi.cards ? '' : undefined}
      data-comment-focus={commentFocus?.id}
      data-comment-popup={commentPopup ?? undefined}
    >
      <ToastHost />
      {docCss && <style data-doc-css="">{docCss}</style>}
      {revisionAuthorStyle && <style data-rev-authors="">{revisionAuthorStyle}</style>}
      {storyAuthorStyle && <style data-story-authors="">{storyAuthorStyle}</style>}
      {storyFaceStyle && <style data-story-face="">{storyFaceStyle}</style>}
      {tcOptionsStyle && <style data-rev-options="">{tcOptionsStyle}</style>}
      {liveLineFactor != null && (
        <style data-doc-css="">{`.doc-page { --doc-line-factor:${liveLineFactor} }`}</style>
      )}
      {doc && (gridPitchPt ?? mixedGridPitchPt) != null && (
        // typed w:docGrid: line-height round(up) expressions snap to this pitch
        <style>{`.doc-page { --doc-grid-pitch:${gridPitchPt ?? mixedGridPitchPt}pt }`}</style>
      )}
      {doc && charSpacePt != null && (
        // w:docGrid charSpace: every character advances natural width + this delta
        <style>{`.doc-page { --doc-char-space:${Math.round(charSpacePt * 10000) / 10000}pt${
          balancedGrid
            ? `; --doc-char-space-sb:${Math.round(singleByteCharSpacePt(charSpacePt, true) * 10000) / 10000}pt`
            : ''
        } }`}</style>
      )}
      {doc && balancedGrid && (
        // full-width spans take the whole delta back (halfwidth kana stay single-byte);
        // an inline run letter-spacing still wins
        <style>{`.doc-page .doc-east-asian-font:not(.doc-east-asian-halfwidth, [style*='letter-spacing'] .doc-east-asian-font, .doc-off-grid .doc-east-asian-font, .page-gap-hf *) { letter-spacing: var(--doc-char-space, normal) }`}</style>
      )}
      {doc && section && (
        // over-wide tables may spill into the margins (Word/LO), capped at the paper edge
        <style>{`.doc-page { --doc-margin-left:${twipsToPx(section.marginLeft)}px; --doc-margin-right:${twipsToPx(section.marginRight)}px; --doc-margin-top:${twipsToPx((canvasSection ?? section).marginTop)}px }`}</style>
      )}
      {readColFlow && viewMode === 'print' && (
        // Read Mode columns (sectPr w:cols): the column gap follows the document's w:space;
        // measuring-columns is the single-flow measuring state (columns removed, content-box
        // width = column width, toggled instantaneously for measurement, invisible).
        // .doc-page is border-box, so the measured width must add back the left/right margin padding
        <style>{`.editor-scroll .doc-page { column-count: ${readColFlow.cols}; column-gap: ${readColFlow.gapPx}px; column-fill: balance; }
.editor-scroll .doc-page.measuring-columns { column-count: auto; width: ${readColFlow.colWidthPx + twipsToPx(canvasSection?.marginLeft ?? section?.marginLeft ?? 0) + twipsToPx(canvasSection?.marginRight ?? section?.marginRight ?? 0)}px; }`}</style>
      )}
      {/* Theme CSS comes from live state, so a Design ▸ Themes/Fonts/Colors pick shows
          on the page immediately instead of only in the saved file */}
      {doc && (
        <style data-doc-css="">
          {docThemeCss(themeFonts, themeColors, !!docBodyFont(doc.parsed))}
        </style>
      )}
      <Ribbon
        aiEditLocked={uniwork.readOnly}
        actionsRef={ribbonActionsRef}
        onOpenFormatPane={(section) => openTextPane(section)}
        quickActions={quickActions}
        mergeSource={mergeSource}
        editor={editor}
        formatState={formatState}
        hasDoc={!!doc}
        onFind={() => {
          setShowFind(true)
          setFindFocusInput((n) => n + 1)
        }}
        onReplace={() => {
          setShowFind(true)
          setFindFocusReplace((n) => n + 1)
        }}
        blocks={doc?.parsed.blocks ?? EMPTY_BLOCKS}
        styles={ribbonStyles}
        builtInStyles={undefinedStyles}
        onStyleContextMenu={(info, x, y) => {
          setShowStylesPane(true)
          // the pane may have been closed: open it first, then show its menu at the click
          setTimeout(() => stylesPaneRef.current?.openMenuFor(info, x, y), 0)
        }}
        docDefaults={doc?.parsed.docDefaults}
        documentListPresets={documentLists}
        recentListPresets={recentLists}
        showAi={showAi}
        section={sections[activeSection]?.settings ?? section}
        tableGridlines={tableGridlines}
        activeSection={sections.length > 1 ? activeSection : null}
        mirrorMargins={mirrorMargins}
        pageColor={pageColor}
        watermark={watermark}
        watermarkStyle={watermarkStyle}
        watermarkPicture={watermarkPicture}
        watermarkDocImage={
          watermarkDirty
            ? null
            : (doc?.parsed.headerImages?.find((img) => img.wordArt || img.watermark) ?? null)
        }
        themeFonts={themeFonts}
        themeColors={themeColors}
        onPrepareTableStyle={prepareTableStyle}
        inkTool={inkTool}
        inkPresets={inkPresets}
        inkActiveId={inkActiveId}
        inkCount={inkAnnotations.length}
        sources={sources}
        zoteroNoteFields={zoteroNoteFields}
        zoteroLibraryOpen={showZoteroLibrary}
        zoteroAutoRefresh={zoteroAutoRefresh}
        onZoteroQuickCite={() => setShowZoteroQuickCite(true)}
        onZoteroLibrary={() => setShowZoteroLibrary((v) => !v)}
        onZoteroAutoRefresh={toggleZoteroAutoRefresh}
        zoom={Math.round(zoom)}
        darkPage={darkPage}
        tabRequest={ribbonTabRequest}
        header={shownHeader}
        footer={shownFooter}
        hfEditing={hfEditingInfo}
        showMarks={showMarks}
        showRuler={showRuler}
        showNav={showNav}
        showStylesPane={showStylesPane}
        onShowStylesPane={setShowStylesPane}
        commentCount={comments.length}
        showComments={showComments}
        commentsMode={commentsMode}
        onCommentsMode={setCommentsMode}
        openCommentCount={comments.filter((c) => !c.parentId && c.done !== true).length}
        resolvedCommentCount={comments.filter((c) => !c.parentId && c.done === true).length}
        commentAtCaret={commentThreadAtCaretImpl(reviewCtxRef.current) !== null}
        canComment={
          // a server comment is anchored on words; one kept in the file also holds
          // an empty paragraph or the nearest word
          serverMode === null
            ? canCommentAt(editor)
            : serverMode.level !== 'view' &&
              (!editor.state.selection.empty || wordRangeAtCaret(editor) !== null)
        }
        trackChanges={trackChanges}
        spellcheck={spellcheckActive}
        revisionDisplay={revisionDisplay}
        balloonMode={balloonMode}
        onBalloonMode={setBalloonMode}
        onTrackChangesOptions={() => setShowTcOptions(true)}
        revisionCount={revisionCount}
        revisionFilter={revisionFilter}
        revisionAuthors={reviewAuthors}
        showReviewPane={showReviewPane}
        isProtected={isProtected}
        commentsAllowed={commentsAllowed}
        trackChangesForced={trackChangesForced}
        protectActive={
          docProtected || trackChangesForced || (doc?.encrypted ?? false) || !!writeProtection?.hash
        }
        filePath={doc?.filePath ?? null}
        viewMode={viewMode}
        readMode={readMode}
        showGrid={showGrid}
        splitView={splitView}
        {...ribbonActions}
        onNewFromTemplate={
          window.desktop.openTemplate ? ribbonActions.onNewFromTemplate : undefined
        }
        onSaveAsTemplate={window.desktop.saveTemplate ? ribbonActions.onSaveAsTemplate : undefined}
      />

      <div className="app-main">
        {doc && aiEnabled && (
          <div
            className={`ai-dock${showAi ? '' : ' collapsed'}${
              !aiSidebarEnabled && !showAi ? ' ai-dock-off' : ''
            }`}
          >
            {/* always mounted: collapse must not drop state or in-flight runs */}
            <AiDockPanel
              key={`${aiPanelKey}:${accountCut}`}
              mind={mindHost}
              documentName={doc.fileName}
              restoreHistory={accountCut === 0}
              editor={editor}
              blocks={doc.parsed.blocks}
              settings={settings}
              docEmpty={wordCount === 0}
              numIdFallback={
                doc.isBlank ? { bullet: BLANK_BULLET_NUM_ID, ordered: BLANK_ORDERED_NUM_ID } : null
              }
              preset={aiPreset}
              handed={aiHanded}
              presetReady={booted}
              open={showAi}
              dockHidden={readMode}
              hideRail={!aiSidebarEnabled}
              onExpand={() => setShowAi(true)}
              onCollapse={() => setShowAi(false)}
              filePath={doc?.filePath ?? null}
              editQueue={editQueue}
              onQueueEditInstruction={queueUpdate}
              onQueueRemove={queueRemove}
              onQueueClear={queueClear}
              onQueueFocus={queueFocus}
              onQueueConsume={queueConsume}
              commentsAccess={aiCommentsAccess}
              hfAccess={aiHfAccess}
              pageSetupAccess={aiPageSetupAccess}
              docExtras={aiDocExtras}
              notesAccess={aiNotesAccess}
              readOnly={uniwork.readOnly}
              bound={uniwork.bound}
              protection={aiProtectionOf(protection, writeLocked)}
              sideState={aiSideState}
            />
          </div>
        )}
        {/* queued selection edits live here: the tab must not sleep over them, panel shown or not */}
        {editQueue.length > 0 && <span data-ai-held="" hidden />}
        <div className="app-content">
          <div className={workspaceClass}>
            {doc && showFind && (
              <FindPanel
                editor={editor}
                onClose={() => {
                  setShowFind(false)
                  // else the next plain ⌘F remount would still see a truthy nonce
                  // and land focus on the replace / go-to field
                  setFindFocusReplace(0)
                  setFindFocusGoTo(0)
                }}
                focusFindNonce={findFocusInput}
                focusReplaceNonce={findFocusReplace}
                focusGoToNonce={findFocusGoTo}
                findNextNonce={findNext}
                layout={() => pageLayoutRef.current}
              />
            )}
            {doc && showNav && (
              <NavPane
                editor={editor}
                doc={editor.state.doc}
                zoom={zoom / 100}
                pageInfo={pageInfo}
                onClose={closeNav}
                cuts={cutsNow}
              />
            )}
            {/* the selection popover queues edit instructions: none on a view-only document */}
            {doc && aiEnabled && !uniwork.readOnly && (
              <AiAskPopover
                // its words are one account's, and an unsent note is one document's
                key={`ask-${accountCut}-${aiPanelKey}`}
                editor={editor}
                imageGenerationOffered={imageGenerationOffered}
                queueFull={editQueue.length >= EDIT_QUEUE_MAX}
                getItem={getQueueItem}
                onSendNow={askSendNow}
                onQueueAdd={queueAdd}
                onQueueUpdate={queueUpdate}
                onQueueRemove={queueRemove}
              />
            )}
            {doc && <PasteOptionsChip editor={editor} />}
            {doc && (
              <ChartDataPopover
                key={`chart-data-${aiPanelKey}`}
                editor={editor}
                onEditData={() => openDataOfChart(editor)}
              />
            )}
            <div
              ref={editorAreaRef}
              className={rulersShown ? 'editor-area with-rulers' : 'editor-area'}
            >
              {rulersShown && rulerSection && (
                <RulerBar
                  editor={editor}
                  zoom={zoom / 100}
                  pageWidthPx={twipsToPx(rulerDims(rulerSection).pageWidth)}
                >
                  <Ruler
                    section={rulerSection}
                    editor={editor}
                    onTabStopsChange={(stops) => {
                      if (!editor) return
                      setParaAttrs(editor, { tabStops: stops ? JSON.stringify(stops) : null })
                    }}
                    onIndentsChange={(attrs) => {
                      if (editor) setParaAttrs(editor, { ...attrs })
                    }}
                    onMarginsChange={({ left, right }) => {
                      ribbonActions.onSection({
                        ...rulerBase,
                        marginLeft: rulerSwap ? right : left,
                        marginRight: rulerSwap ? left : right,
                      })
                    }}
                  />
                </RulerBar>
              )}
              {rulersShown && rulerSection && (
                <VerticalRuler
                  section={rulerSection}
                  editor={editor}
                  zoom={zoom / 100}
                  top={rulerBarHeight(zoom / 100)}
                  onMarginsChange={({ top, bottom }) => {
                    ribbonActions.onSection({ ...rulerBase, marginTop: top, marginBottom: bottom })
                  }}
                />
              )}
              <main
                className={`editor-scroll${imageDragOver ? ' image-drop-target' : ''}${doc ? '' : ' start-screen-host'}${doc && styleAreaPx > 0 ? ' has-style-area' : ''}`}
                style={
                  doc && styleAreaPx > 0
                    ? ({ '--style-area-w': `${styleAreaPx}px` } as CSSProperties)
                    : undefined
                }
                ref={scrollContainerRef}
                onScroll={(e) => {
                  scrollPosRef.current = {
                    left: e.currentTarget.scrollLeft,
                    top: e.currentTarget.scrollTop,
                  }
                }}
                onDragOver={(e) => {
                  if (!editor?.isEditable || !isImageFileDrag(e.dataTransfer)) return
                  e.preventDefault()
                  if (!imageDragOver) setImageDragOver(true)
                }}
                onDragLeave={(e) => {
                  const next = e.relatedTarget as Node | null
                  if (!next || !e.currentTarget.contains(next)) setImageDragOver(false)
                }}
                onDrop={(e) => {
                  setImageDragOver(false)
                  const files = imageFilesFromDataTransfer(e.dataTransfer)
                  if (files.length === 0) return
                  // a drop the editor's own handler did not take (read-only
                  // islands, the page margin) still must not navigate the window
                  const handledByEditor = e.isDefaultPrevented()
                  e.preventDefault()
                  if (handledByEditor || !editor) return
                  if (editor.view.dom.contains(e.target as Node)) {
                    insertImageFilesAtCoords(editor, files, { left: e.clientX, top: e.clientY })
                  }
                }}
              >
                {doc && editor && styleAreaPx > 0 && (
                  <StyleArea editor={editor} widthPx={styleAreaPx} styles={ribbonStyles} />
                )}
                {doc ? (
                  <div
                    className={docZoomClass}
                    onClick={onDocClick}
                    onContextMenu={onDocContextMenu}
                    onDoubleClick={onDocDoubleClick}
                    style={
                      multipage && mpLayout
                        ? { ...docZoomStyle, width: mpLayout.width, height: mpLayout.height }
                        : docZoomStyle
                    }
                  >
                    <div
                      className="doc-live"
                      style={
                        multipage && mpLayout
                          ? {
                              left: mpLayout.slots[mpActiveIdx].left,
                              top: mpLayout.slots[mpActiveIdx].top,
                              width: mpLayout.slots[mpActiveIdx].width,
                              height: mpLayout.slots[mpActiveIdx].height,
                            }
                          : undefined
                      }
                    >
                      <div
                        className={`${mixedPaper ? 'page-wrap paper-mixed' : 'page-wrap'}${hfEditing ? ' hf-editing' : ''}`}
                        style={
                          multipage
                            ? {
                                marginTop: -mpFrames[mpActiveIdx].top,
                                clipPath: `inset(${mpFrames[mpActiveIdx].top}px 0 calc(100% - ${mpFrames[mpActiveIdx].bottom}px) 0)`,
                              }
                            : undefined
                        }
                      >
                        {/* Boolean(): a trailing 0 (empty non-floating image list) must not render as a literal "0" text node */}
                        {Boolean(
                          multiHf ||
                          headerAreaView !== 'default' ||
                          hfAreaEditRequest?.kind === 'header' ||
                          hfHasVisibleContent(shownHeader, hfImagesOf('header')),
                        ) && (
                          <HeaderFooterArea
                            kind="header"
                            value={shownHeader ?? { text: '' }}
                            displayValue={displayHfFields(shownHeader, 0, 'header')}
                            blank={hfBlankPara('header', doc?.parsed.styles)}
                            unstatedSpacing={hfUnstatedSpacing}
                            images={hfStripImagesOf('header')}
                            readOnly={isProtected || readMode}
                            onCommit={(next) => {
                              const target = edgeHfTarget('header', headerAreaView)
                              commitHfAt(0, 'header', target.variant, next, target.owner)
                            }}
                            pageNo={firstPageNoText}
                            pageTotal={pageInfo.total}
                            sectionPages={edgeSectionPages?.first}
                            editRequest={
                              hfAreaEditRequest?.kind === 'header' ? hfAreaEditRequest.nonce : null
                            }
                            onEditingChange={(editing, handle) => {
                              hfEditorRef.current = editing ? handle : null
                              if (!editing) setHfAreaEditRequest(null)
                              setHfEditing(
                                editing
                                  ? {
                                      kind: 'header',
                                      section: 0,
                                      variant: headerAreaView,
                                      pageIdx: 0,
                                      owner: hfResolveAt(0, 'header', headerAreaView).owner,
                                    }
                                  : null,
                              )
                            }}
                            style={edgeHeaderStyle}
                            pick={{ section: 0, variant: headerAreaView, pageIdx: 0 }}
                            boxGeom={
                              canvasSection && canvasBox
                                ? {
                                    ...hfStripGeom(canvasSection, legacyBands),
                                    stripLeft: edgeHeaderStyle
                                      ? twipsToPx(firstPageMargins!.left)
                                      : (paperW - canvasBox.contentWidth) / 2,
                                  }
                                : undefined
                            }
                          />
                        )}
                        {hfBoundary && (
                          <div
                            className={`hf-boundary hf-boundary-${hfBoundary.kind}`}
                            style={{ top: `${hfBoundary.y}px` }}
                            contentEditable={false}
                          >
                            <span className="hf-boundary-tag">{hfBoundary.label}</span>
                            {hfBoundary.linked && (
                              <span className="hf-boundary-tag hf-boundary-tag-end">
                                {t('appHfSameAsPrevious')}
                              </span>
                            )}
                          </div>
                        )}
                        <EditorContent editor={editor} />
                        {/* footnotes already shown per page in page gaps aren't repeated at the end (last page's footnotes still live here) */}
                        <PageFootnotes
                          notes={footnotes}
                          skipIds={gapNoteIds}
                          layoutOf={(n, i) => {
                            const b = doc.parsed.blocks.find((b) =>
                              blockNoteScanRuns(b).some(
                                (r) => r.noteRef?.kind === 'footnote' && r.noteRef.id === n.id,
                              ),
                            )
                            const sec =
                              sections.find((s) => (b?.docxIndex ?? 0) <= s.lastBlockIndex)
                                ?.settings ?? section
                            if (!sec) return null
                            return {
                              ...noteRenderInfoOf(n, noteNo('footnote', n.id, i), sec, 'footnote'),
                              cols: noteColumnsOf(sec),
                              width: twipsToPx(sec.pageWidth - sec.marginLeft - sec.marginRight),
                            }
                          }}
                          lastPage={lastPageNotes}
                          numberOf={(n, i) => noteNo('footnote', n.id, i)}
                          onEdit={(id) => editNote('footnote', id)}
                          onDelete={(id) => deleteNote('footnote', id)}
                        />
                        <PageEndnotes
                          notes={endnotes}
                          top={endnotesAreaTop}
                          numberOf={(n, i) => noteNo('endnote', n.id, i)}
                          onEdit={(id) => editNote('endnote', id)}
                          onDelete={(id) => deleteNote('endnote', id)}
                        />
                        {Boolean(
                          multiHf ||
                          footerAreaView !== 'default' ||
                          hfAreaEditRequest?.kind === 'footer' ||
                          hfHasVisibleContent(shownFooter, hfImagesOf('footer')),
                        ) && (
                          <HeaderFooterArea
                            kind="footer"
                            value={shownFooter ?? { text: '' }}
                            displayValue={displayHfFields(shownFooter, lastPageIdx, 'footer')}
                            blank={hfBlankPara('footer', doc?.parsed.styles)}
                            unstatedSpacing={hfUnstatedSpacing}
                            images={hfStripImagesOf('footer')}
                            readOnly={isProtected || readMode}
                            onCommit={(next) => {
                              const target = edgeHfTarget('footer', footerAreaView)
                              commitHfAt(
                                lastSectionIdx,
                                'footer',
                                target.variant,
                                next,
                                target.owner,
                              )
                            }}
                            pageNo={lastPageNoText}
                            pageTotal={pageInfo.total}
                            sectionPages={edgeSectionPages?.last}
                            editRequest={
                              hfAreaEditRequest?.kind === 'footer' ? hfAreaEditRequest.nonce : null
                            }
                            onEditingChange={(editing, handle) => {
                              hfEditorRef.current = editing ? handle : null
                              if (!editing) setHfAreaEditRequest(null)
                              setHfEditing(
                                editing
                                  ? {
                                      kind: 'footer',
                                      section: lastSectionIdx,
                                      variant: footerAreaView,
                                      pageIdx: lastPageIdx,
                                      owner: hfResolveAt(lastSectionIdx, 'footer', footerAreaView)
                                        .owner,
                                    }
                                  : null,
                              )
                            }}
                            style={edgeFooterStyle}
                            pick={{
                              section: lastSectionIdx,
                              variant: footerAreaView,
                              pageIdx: lastPageIdx,
                            }}
                            boxGeom={
                              lastSection && lastBox
                                ? {
                                    ...hfStripGeom(lastSection, legacyBands),
                                    stripLeft: edgeFooterStyle
                                      ? twipsToPx(lastPageMargins!.left)
                                      : (paperW - lastBox.contentWidth) / 2,
                                  }
                                : undefined
                            }
                          />
                        )}
                        {(inkAnnotations.length > 0 || inkTool !== 'select') && !readMode && (
                          <InkOverlay
                            tool={isProtected ? 'select' : inkTool}
                            color={inkActive.color}
                            width={inkActive.width}
                            zoom={zoom}
                            annotations={inkAnnotations}
                            onAdd={addInk}
                            onRemove={removeInks}
                          />
                        )}
                      </div>
                    </div>
                    {/* after the live editor in DOM order: first-match lookups of
                        .ProseMirror / .doc-page / .page-wrap must find the editor */}
                    {multipage && mpLayout && (
                      <MultipageGrid
                        frames={mpFrames}
                        layout={mpLayout}
                        active={mpActiveIdx}
                        snap={mpSnap}
                        scroller={scrollContainerRef.current}
                        editor={editor}
                        onPick={onMpPick}
                      />
                    )}
                  </div>
                ) : refusedMessage ? (
                  <div
                    className="start-screen start-refused"
                    role="alert"
                    data-testid="docs-open-refused"
                  >
                    <h2 className="start-refused-title">{t('appWebFatalTitle')}</h2>
                    <p className="start-refused-body">{statusText(refusedMessage, t)}</p>
                  </div>
                ) : (
                  <div className="start-screen start-booting">{t('appStartOpening')}</div>
                )}
              </main>
              {doc && splitView && (
                <div className="split-pane">
                  <div className="split-pane-bar">
                    <span>{t('appSplitPaneLabel')}</span>
                    <button
                      className="split-pane-close"
                      data-tip={t('appRemoveSplit')}
                      aria-label={t('appRemoveSplit')}
                      onClick={() => setSplitView(false)}
                    >
                      ×
                    </button>
                  </div>
                  <div className="split-pane-scroll">
                    <div className={docZoomClass.replace(' multipage', '')} style={docZoomStyle}>
                      <div className="page-wrap">
                        <div
                          className="doc-page ProseMirror split-doc"
                          dangerouslySetInnerHTML={{ __html: splitHtml }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
            {readMode && (
              <button
                data-esc-local=""
                className="read-exit"
                aria-keyshortcuts="Escape"
                onClick={() => setReadMode(false)}
              >
                {t('appExitReadModeName')}
                <span aria-hidden="true">
                  {keyHintAfterName(t('appExitReadMode'), t('appExitReadModeName'))}
                </span>
              </button>
            )}
            {doc && serverMode && editor && (
              <ServerCommentsHost
                key={`${serverMode.documentId}\u0000${serverMode.path}`}
                mode={serverMode}
                editor={editor}
                lang={lang}
                panelOpen={showComments && !readMode}
                onOpenPanel={() => setShowComments(true)}
                onClosePanel={closeCommentsPanel}
                onStatus={setStatus}
                selectTextMessage={t('appSelectTextToComment')}
                saveFirstMessage={t('appCommentSaveFirst')}
                inFileComments={comments}
                neutralAuthor={t('editorNeutralCommentAuthor')}
                handleRef={serverCommentsRef}
                codec={serverCodec}
              />
            )}
            {doc && editor && viewMode === 'story' && !readMode && (
              <div className="story-bar" role="toolbar" aria-label={t('ribbonStoryView')}>
                <button
                  type="button"
                  className="story-bar-btn"
                  disabled={!editor.isEditable || isProtected}
                  onClick={() => editor.chain().focus().toggleMark('bold').run()}
                >
                  {t('ribbonMarkerBold')}
                </button>
                <button
                  type="button"
                  className="story-bar-btn"
                  disabled={!editor.isEditable || isProtected}
                  onClick={() => editor.chain().focus().toggleMark('italic').run()}
                >
                  {t('ribbonMarkerItalic')}
                </button>
                <button
                  type="button"
                  className="story-bar-btn"
                  disabled={!editor.isEditable || isProtected}
                  onClick={() => setShowLinkModal(true)}
                >
                  {t('ribbonLink')}
                </button>
                <button
                  type="button"
                  className="story-bar-btn"
                  disabled={!editor.isEditable || isProtected}
                  onClick={() => setListDialog('bullet')}
                >
                  {t('storyBarList')}
                </button>
                <span className="story-bar-gap" />
                <button
                  type="button"
                  className={`story-bar-btn${trackChanges ? ' on' : ''}`}
                  aria-pressed={trackChanges}
                  disabled={!editor.isEditable || isProtected || trackChangesForced}
                  onClick={toggleTrackChangesByUser}
                >
                  {t('ribbonTrackChanges')}
                </button>
                <button
                  type="button"
                  className={`story-bar-btn${storyFocus ? ' on' : ''}`}
                  aria-pressed={storyFocus}
                  onClick={() => setStoryFocus((v) => !v)}
                >
                  {t('storyBarFocus')}
                </button>
                <StoryFontPicker
                  value={storyFace}
                  open={storyFontOpen}
                  onOpenChange={setStoryFontOpen}
                  onChange={(family) => {
                    setStoryFace(family)
                    saveStoryFace(family)
                  }}
                />
                <span className="story-bar-count">{t('appWordCountN', { n: wordCount })}</span>
                <button
                  type="button"
                  className="story-bar-btn"
                  onClick={() => setViewMode(viewBeforeStory.current)}
                >
                  {t('storyBarLeave')}
                </button>
              </div>
            )}
            {doc && editor && showPicturePane && (
              <FormatPaneSlot
                editor={editor}
                fs={formatState}
                theme={themeColors}
                floating={panelRoom.room.floating}
                section={rulerBase}
                hfPicture={hfPicture?.target.fixed ? null : hfPicture}
                onHfPicture={({ kind, section: si, variant, drawing }, edit) =>
                  commitHfPictureAt(si, kind, variant, drawing, edit)
                }
                pictureEditAllowed={() => pictureEditAllowed.current}
                setReplaceIcon={(replace) => setReplaceIcon(() => replace)}
                openPictureDialog={(kind) => ribbonActionsRef.current.openPictureDialog?.(kind)}
                nothingToCrop={() => setStatus(t('ribbonAutoCropNothing'))}
                onClose={() => setShowPicturePane(false)}
              />
            )}
            {doc && !serverMode && !isReadOnlyProfile() && commentsUi.panel && (
              <CommentsPanel
                comments={comments}
                docNode={editor.state.doc}
                composing={commentComposing}
                readOnly={isProtected && !commentsAllowed}
                onSubmitNew={submitNewComment}
                onReply={replyToComment}
                onEdit={editComment}
                onResolve={resolveComment}
                onCancelNew={cancelNewComment}
                onDelete={deleteComment}
                onClose={closeCommentsPanel}
                focus={commentFocus}
              />
            )}
            {doc && showStylesPane && (
              <StylesPane
                ref={stylesPaneRef}
                editor={editor}
                styles={ribbonStyles}
                builtIns={undefinedStyles}
                zoom={zoom}
                onApply={applyStyleInfo}
                docName={doc.fileName}
                docBytes={doc.parsed.internal.originalBytes}
                docDefaults={doc.parsed.docDefaults}
                fs={formatState}
                canEdit={formatState.editable && !isProtected && !readMode && !trackChangesForced}
                pending={styleUpserts}
                onUpsert={upsertStyle}
                onNotice={setStatus}
                onClose={() => setShowStylesPane(false)}
              />
            )}
            {doc && showZoteroLibrary && (
              <ZoteroLibraryPane
                onCite={citeZoteroItems}
                onClose={() => setShowZoteroLibrary(false)}
              />
            )}
            {doc && showZoteroQuickCite && (
              <ZoteroQuickCite onCite={citeZoteroItems} onClose={closeZoteroQuickCite} />
            )}
            {doc && showReviewPane && (
              <ReviewingPane
                entries={reviewEntries}
                hiddenCount={allRevisions.length - shownRevisions.length}
                authors={reviewAuthors.map((name) => ({
                  name,
                  inkIndex: authorInkIndex(reviewAuthors, name),
                }))}
                openComments={comments.filter((c) => !c.parentId && !c.done).length}
                activeIndex={activeReviewIndex}
                canEdit={!isProtected && !trackChangesForced}
                onSelect={showRevision}
                onAccept={(rev) => handleRevisionRange('accept', rev)}
                onReject={(rev) => handleRevisionRange('reject', rev)}
                onClose={() => setShowReviewPane(false)}
              />
            )}
          </div>

          <footer className="status-bar">
            <div className="status-left">
              {doc && (
                <>
                  <button
                    className="status-item status-btn status-page"
                    data-tip={t('appGoToTitle')}
                    aria-keyshortcuts={shortcutAria('goto') || undefined}
                    onClick={() => {
                      setShowFind(true)
                      setFindFocusGoTo((n) => n + 1)
                    }}
                  >
                    {t('appPageOf', { current: pageInfo.current, total: pageInfo.total })}
                  </button>
                  <button
                    className="status-item status-btn status-wordcount"
                    data-tip={t('appWordCountTitle')}
                    aria-keyshortcuts={shortcutAria('word-count') || undefined}
                    onClick={openStats}
                  >
                    {selectionWordCount > 0
                      ? t('appWordCountSelection', {
                          selected: selectionWordCount,
                          total: wordCount,
                        })
                      : t('appWordCountN', { n: wordCount })}
                  </button>
                  <button
                    className={`status-item status-btn status-track${trackChanges ? ' on' : ''}`}
                    data-tip={t('ribbonTrackChangesTip')}
                    aria-pressed={trackChanges}
                    disabled={isProtected || trackChangesForced}
                    onClick={toggleTrackChangesByUser}
                  >
                    {t(trackChanges ? 'appTrackChangesOn' : 'appTrackChangesOff')}
                  </button>
                </>
              )}
              {/* no document yet means the boot-time open is still running */}
              {((!doc && !refusedMessage) || docLoading) && (
                <span className="status-item status-loading" role="status">
                  {t('appStartOpening')}
                </span>
              )}
              {doc &&
                !docLoading &&
                (hasUnsavedChanges || doc.filePath) &&
                (() => {
                  const saveState = saveStateLabel(
                    hasUnsavedChanges,
                    uniwork.readOnly,
                    uniwork.bound,
                    !!doc.suggestSaveAs || !!doc.emptyOnDisk,
                    !cap('saveChrome'),
                  )
                  if (!saveState) return null
                  return (
                    <span
                      className={`status-item status-save-state${saveState.unsaved ? ' unsaved' : ''}`}
                      role="status"
                    >
                      {t(saveState.key)}
                    </span>
                  )
                })()}
              {status && !refusedMessage && (
                <span className="status-msg" title={statusText(status, t)}>
                  {' '}
                  — {statusText(status, t)}
                </span>
              )}
            </div>
            <div className="status-right">
              {doc && (
                <div className="status-views" role="group">
                  <button
                    className={`status-view-btn${viewMode === 'print' && !readMode ? ' on' : ''}`}
                    data-tip={t('ribbonPrintLayout')}
                    aria-label={t('ribbonPrintLayout')}
                    onClick={() => switchView('print')}
                  >
                    <IconPrintLayout size={14} />
                  </button>
                  <button
                    className={`status-view-btn${viewMode === 'web' ? ' on' : ''}`}
                    data-tip={t('ribbonWebLayout')}
                    aria-label={t('ribbonWebLayout')}
                    onClick={() => switchView('web')}
                  >
                    <IconWebLayout size={14} />
                  </button>
                  <button
                    className={`status-view-btn${viewMode === 'outline' ? ' on' : ''}`}
                    data-tip={t('ribbonOutlineView')}
                    aria-label={t('ribbonOutlineView')}
                    onClick={() => switchView('outline')}
                  >
                    <IconOutlineView size={14} />
                  </button>
                  <button
                    className={`status-view-btn${viewMode === 'story' ? ' on' : ''}`}
                    data-tip={t('ribbonStoryView')}
                    aria-label={t('ribbonStoryView')}
                    onClick={() => switchView('story')}
                  >
                    <IconStoryView size={14} />
                  </button>
                  <button
                    className={`status-view-btn${readMode ? ' on' : ''}`}
                    data-tip={t('ribbonReadMode')}
                    aria-label={t('ribbonReadMode')}
                    onClick={() => setReadModeExclusive(!readMode)}
                  >
                    <IconReadMode size={14} />
                  </button>
                </div>
              )}
              <button className="zoom-btn" onClick={() => setZoom((z) => stepDocsZoom(z, -1))}>
                −
              </button>
              <input
                className="zoom-slider"
                type="range"
                min={DOCS_ZOOM_MIN}
                max={DOCS_ZOOM_MAX}
                step={10}
                value={Math.round(zoom)}
                onChange={(e) => setZoom(Number(e.target.value))}
              />
              <button className="zoom-btn" onClick={() => setZoom((z) => stepDocsZoom(z, 1))}>
                +
              </button>
              <button
                className="zoom-value"
                data-tip={t('ribbonZoomDialog')}
                disabled={!doc}
                onClick={() => setShowZoomDialog(true)}
              >
                {Math.round(zoom)}%
              </button>
            </div>
          </footer>
        </div>
      </div>

      {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
      {doc && drawingGrid && (
        <style data-drawing-grid="">{`.doc-page, .page-grids { ${gridlinesCss(drawingGrid)} }`}</style>
      )}
      {drawingGridOpen && doc && (
        <DrawingGridDialog
          grid={drawingGrid}
          snap={snapsToGrid()}
          snapObjects={snapsToObjects()}
          show={showGrid}
          onApply={({ grid, snap, snapObjects, show, asDefault }) => {
            if (grid && !isProtected) setDrawingGridEdit(grid)
            setSnapsToGrid(snap)
            setSnapsToObjects(snapObjects)
            setShowGrid(show)
            if (asDefault) {
              saveDrawingGridDefault(asDefault)
              setStatus(t('ribbonDrawGridDefaultDone'))
            }
          }}
          onClose={() => setDrawingGridOpen(false)}
        />
      )}
      {showLinkModal && <LinkInsertModal editor={editor} onClose={() => setShowLinkModal(false)} />}
      {doc && hfLinksDoc === doc.parsed && !readMode && !isProtected && editor.isEditable && (
        <LinksDialog
          editor={editor}
          blocks={doc.parsed.blocks}
          notes={linkNotes}
          hf={{ rows: hfLinkRows, set: commitHfPictureLink }}
          parts={{ links: partFieldLinks, set: commitPartFieldLink }}
          onClose={() => setHfLinksDoc(null)}
        />
      )}
      {fieldEdit && (
        <FieldDialog
          instr={fieldEdit.instr}
          onClose={() => setFieldEdit(null)}
          onSubmit={(instr) => setFieldInstr(editor, fieldEdit, instr, fieldValue(instr))}
        />
      )}
      {showTableModal && (
        <TableInsertModal
          editor={editor}
          onClose={() => setShowTableModal(false)}
          onInserted={() => setRibbonTabRequest({ tab: 'tableDesign', nonce: Date.now() })}
        />
      )}
      {showZoomDialog && (
        <ZoomDialog
          zoom={zoom}
          fitValue={fitZoomFor}
          onApply={(target) => (typeof target === 'number' ? setZoom(target) : zoomFit(target))}
          onClose={() => setShowZoomDialog(false)}
        />
      )}
      {showCompare && doc && (
        <CompareDocumentsDialog
          mode="compare"
          currentName={doc.fileName}
          userName={authorName()}
          canWrite={!!editor?.isEditable}
          canOpenNew={cap('resultTabs')}
          onPick={pickCompareFile}
          hasTracked={(side) => compareSideTracked(reviewCtxRef.current, side)}
          onRun={(request) => void runCompare(reviewCtxRef.current, request)}
          onClose={() => setShowCompare(false)}
        />
      )}
      {showTcOptions && (
        <TrackChangesOptionsDialog
          options={tcOptions}
          onApply={setTcOptions}
          onClose={() => setShowTcOptions(false)}
        />
      )}
      {showEquationModal && editor && (
        <EquationModal editor={editor} onClose={() => setShowEquationModal(false)} />
      )}
      {eqEditTarget && editor && (
        <EquationModal
          editor={editor}
          editTarget={eqEditTarget}
          onClose={() => setEqEditTarget(null)}
        />
      )}

      {replaceIcon && pictureEditAllowed.current && (
        <Suspense fallback={null}>
          <ReplacePictureIconDialog
            onClose={() => setReplaceIcon(null)}
            onPick={(src) => {
              setReplaceIcon(null)
              void replaceIcon(src)
            }}
          />
        </Suspense>
      )}
      {doc && ctxMenu && (
        <EditorContextMenu
          editor={editor}
          menu={ctxMenu}
          commentsAllowed={commentsAllowed}
          serverComments={serverMode !== null}
          onClose={() => setCtxMenu(null)}
          onFontDialog={() => setShowFontDialog(true)}
          onFormatPicture={() => setShowPicturePane(true)}
          onParagraphDialog={() => setShowParaDialog(true)}
          onLink={() => setShowLinkModal(true)}
          onNewComment={startNewComment}
          onRedact={startRedaction}
          onUnredact={clearRedaction}
          onViewImage={setViewImage}
          onSaveImageAs={saveImageAs}
          replacePicture={
            pictureEditAllowed.current
              ? (source) => {
                  const replace = pictureReplacement(
                    editor,
                    ctxMenu.subPicture ?? editor,
                    () => pictureEditAllowed.current,
                  )
                  if (!replace) return
                  if (source === 'icon') return setReplaceIcon(() => replace)
                  const data =
                    source === 'file'
                      ? pickStorablePicture().then((p) => p?.dataUrl)
                      : readClipboardPayload().then((p) => p.image && readImageDataUrl(p.image))
                  void data.then((src) => (src ? replace(src) : undefined)).catch(() => undefined)
                }
              : undefined
          }
          onAiPreset={(text) => {
            setShowAi(true)
            setAiPreset({ text, nonce: Date.now(), autoRun: true })
          }}
          onRestartNumbering={restartNumbering}
          onContinueNumbering={continueNumbering}
          onSetNumberingValue={() => setListDialog('value')}
          onAdjustListIndents={() => setListDialog('indents')}
          onChangeListLevel={changeListLevel}
          onUpdateFields={updateFields}
          onUpdateToc={() => updateTocField(editor, doc.parsed.blocks, headingPages)}
          onEditField={setFieldEdit}
          onOpenLink={(href) => openLink(href, ctxMenu.link?.tocTitle)}
          onRespell={() => requestAnimationFrame(() => setRespellNonce((n) => n + 1))}
          onTableDialog={ribbonActions.onTableDialog}
          sectionContentWidthPx={tableSectionWidthPx}
          revisions={
            isProtected || trackChangesForced
              ? null
              : {
                  at: revisionsAtCtx(
                    liveRevisions,
                    ctxMenu.pos ?? editor.state.selection.from,
                    !!ctxMenu.balloon,
                  ),
                  any: liveRevisions.length > 0,
                  onRange: handleRevisionRange,
                  onAll: (action) => handleRevision(action, 'all'),
                }
          }
          comment={{
            id: ctxCommentId,
            onReply: (id) => {
              setShowComments(true)
              setCommentFocus({ id, nonce: Date.now(), reply: true })
            },
            onDelete: deleteComment,
            onResolve: (id) => resolveComment(id, true),
          }}
          trackChanges={
            isProtected || trackChangesForced
              ? null
              : { on: trackChanges, onToggle: toggleTrackChangesByUser }
          }
        />
      )}
      {viewImage && (
        <ImageViewer
          src={viewImage}
          lang={lang}
          labels={{
            zoomIn: t('ribbonZoomIn'),
            zoomOut: t('ribbonZoomOut'),
            actualSize: t('appImgActualSize'),
            fitToWindow: t('appImgFitWindow'),
            save: t('appSaveImageAs'),
            close: t('appCloseEsc'),
            closeName: t('appClose'),
          }}
          onClose={() => setViewImage(null)}
          onSave={() => saveImageAs(viewImage)}
        />
      )}
      {textEffectsTarget && (
        <TextEffectsDialog
          fx={textFxOf(textEffectsTarget)}
          color={textFillOf(textEffectsTarget)}
          shown={textFillShownOf(textEffectsTarget)}
          theme={themeColors}
          onApply={namedApply('ribbonTextEffects', (fx, color, fill) =>
            applyTextFx(textEffectsTarget, fx, color, fill),
          )}
          onClose={() => setTextEffectsTarget(null)}
        />
      )}
      {doc && showFontDialog && (
        <FontDialog
          editor={getActiveSubEditor() ?? editor}
          onTextEffects={() => openTextPane()}
          onDefault={saveFontDefault}
          onClose={() => setShowFontDialog(false)}
        />
      )}
      {phoneticGuide && (
        <PhoneticGuideDialog
          base={phoneticGuide.target.base}
          rt={phoneticGuide.target.rt}
          align={phoneticGuide.target.align}
          reading={phoneticGuide.target.reading}
          onApply={namedApply('ribbonPhoneticGuide', (edit) =>
            applyRuby(
              phoneticGuide.editor,
              phoneticGuide.target,
              edit,
              doc?.parsed.docDefaults?.eastAsiaLang ?? RUBY_LANGS[lang] ?? 'zh-CN',
            ),
          )}
          onClose={() => setPhoneticGuide(null)}
        />
      )}
      {doc && showParaDialog && (
        <ParagraphDialog
          onSetDefault={(pPr, newDocs) => {
            const kept = !!newDocs && Object.keys(newDocs).length > 0
            if (kept) saveParagraphDefault(newDocs)
            if (Object.keys(pPr).length > 0) {
              const styleId = defaultParagraphStyleId(ribbonStyles) ?? 'Normal'
              upsertStyleDef({
                styleId,
                ...(ribbonStyles?.has(styleId) ? {} : { builtIn: true }),
                pPr,
              })
            } else if (!kept) return
            setStatus(t(newDocs ? 'appParaDefaultNewDocs' : 'appParaDefaultDone'))
          }}
          editor={editor}
          styles={ribbonStyles}
          pageWidth={section?.pageWidth}
          onClose={() => setShowParaDialog(false)}
        />
      )}
      {doc && redactTarget && (
        <RedactDialog
          usedLabels={redactTarget.usedLabels}
          storedLabel={redactTarget.storedLabel}
          onCancel={() => {
            setRedactTarget(null)
            editor?.view.focus()
          }}
          onSubmit={(label) => {
            // re-assert the captured range: the command marks the selection,
            // and the reader may have clicked somewhere while deciding
            if (editor)
              editor
                .chain()
                .focus()
                .setTextSelection({ from: redactTarget.from, to: redactTarget.to })
                .setRedaction(label)
                .run()
            setRedactTarget(null)
          }}
        />
      )}
      {doc && tableDialog === 'properties' && (
        <TablePropertiesDialog
          editor={editor}
          sectionContentWidthPx={tableSectionWidthPx}
          onClose={() => setTableDialog(null)}
        />
      )}
      {doc && tableDialog === 'splitCells' && (
        <SplitCellsDialog editor={editor} onClose={() => setTableDialog(null)} />
      )}
      {doc && tableDialog === 'insertCells' && (
        <InsertCellsDialog
          editor={editor}
          sectionContentWidthPx={tableSectionWidthPx}
          onClose={() => setTableDialog(null)}
        />
      )}
      {doc && tableDialog === 'deleteCells' && (
        <DeleteCellsDialog editor={editor} onClose={() => setTableDialog(null)} />
      )}
      {doc && tableDialog === 'cellMargins' && (
        <CellMarginsDialog
          editor={editor}
          sectionContentWidthPx={tableSectionWidthPx}
          onClose={() => setTableDialog(null)}
        />
      )}
      {doc && listDialog === 'bullet' && (
        <DefineBulletDialog
          ilvl={listTarget?.ilvl ?? 0}
          onApply={(levels, picture) => {
            if (picture) {
              const id = addPictureBullet(numberingCtxRef.current, picture)
              const at = listTarget?.ilvl ?? 0
              levels = levels.map((l, i) => (i === at ? { ...l, picBulletId: id } : l))
            }
            withStepName('label:ribbonDefineNewBullet', () => applyDefinedList(levels, 'bullets'))
          }}
          onClose={() => setListDialog(null)}
        />
      )}
      {doc && listDialog === 'number' && (
        <DefineNumberFormatDialog
          ilvl={listTarget?.ilvl ?? 0}
          onApply={(levels) => applyDefinedList(levels, 'numbers')}
          onClose={() => setListDialog(null)}
        />
      )}
      {doc && listDialog === 'multi' && (
        <DefineMultilevelDialog
          styles={[...doc.parsed.styles.values()]}
          onApply={(levels) => applyDefinedList(levels, 'multi')}
          onClose={() => setListDialog(null)}
        />
      )}
      {doc && listDialog === 'value' && listTarget && (
        <SetNumberingValueDialog
          numFmt={listTarget.level?.numFmt ?? 'decimal'}
          lvlText={listTarget.level?.lvlText ?? '%1.'}
          currentValue={currentListValue(editor, listTarget.numId, listTarget.ilvl)}
          canContinue={hasPreviousList(editor, listTarget.numId)}
          onApply={namedApply('ribbonSetNumberingValue', (mode, value) => {
            setNumberingValueImpl(numberingCtxRef.current, { mode, value })
            setListDialog(null)
            editor?.commands.focus()
          })}
          onClose={() => setListDialog(null)}
        />
      )}
      {doc && listDialog === 'indents' && listTarget && (
        <AdjustListIndentsDialog
          level={
            listTarget.level
              ? customLevelFromNumberingLevel(listTarget.level)
              : { numFmt: 'decimal', lvlText: '%1.', indentLeft: 720, hanging: 360 }
          }
          onApply={namedApply('ribbonAdjustListIndents', (patch) => {
            editListLevelImpl(numberingCtxRef.current, patch)
            setListDialog(null)
            editor?.commands.focus()
          })}
          onClose={() => setListDialog(null)}
        />
      )}

      {doc && notePrompt && (
        <PromptModal
          title={
            notePrompt.id !== undefined
              ? notePrompt.kind === 'footnote'
                ? t('appEditFootnote')
                : t('appEditEndnote')
              : notePrompt.kind === 'footnote'
                ? t('appInsertFootnote')
                : t('appInsertEndnote')
          }
          placeholder={
            notePrompt.kind === 'footnote'
              ? t('appFootnotePlaceholder')
              : t('appEndnotePlaceholder')
          }
          initial={
            notePrompt.id !== undefined
              ? ((notePrompt.kind === 'footnote' ? footnotes : endnotes).find(
                  (n) => n.id === notePrompt.id,
                )?.text ?? '')
              : ''
          }
          multiline
          onSubmit={submitNote}
          onClose={() => setNotePrompt(null)}
        />
      )}

      {doc && showPagePreview && section && (
        <PaginationPreview
          section={section}
          canvasTop={canvasTop}
          layout={layoutNow}
          layoutRev={layoutRev}
          sections={sections}
          mirrorMargins={mirrorMargins}
          delSectBreaks={delSectBreaks}
          hfParts={doc.parsed.hfParts ?? {}}
          legacyBands={legacyBands}
          colMode={viewMode === 'print' ? colMode : 'none'}
          hf={{
            header: hfPhantom ? hfWithPhantom(header, hfPhantom, doc.parsed.headerImages) : header,
            footer: hfPhantom ? hfFooterLine(footer, hfPhantom) : footer,
            ...hfVariants,
            ...(hfPhantom
              ? {
                  footerFirst: hfFooterLine(hfVariants.footerFirst, hfPhantom),
                  footerEven: hfFooterLine(hfVariants.footerEven, hfPhantom),
                  headerFirst: hfWithPhantom(
                    hfVariants.headerFirst,
                    hfPhantom,
                    doc.parsed.headerFirst?.images,
                  ),
                  headerEven: hfWithPhantom(
                    hfVariants.headerEven,
                    hfPhantom,
                    doc.parsed.headerEven?.images,
                  ),
                }
              : {}),
            titlePg,
            evenOddHf,
            images: {
              header: doc.parsed.headerImages ?? undefined,
              footer: doc.parsed.footerImages ?? undefined,
              headerFirst: doc.parsed.headerFirst?.images,
              footerFirst: doc.parsed.footerFirst?.images,
              headerEven: doc.parsed.headerEven?.images,
              footerEven: doc.parsed.footerEven?.images,
            },
          }}
          watermarkDirty={watermarkDirty}
          pendingWatermark={pendingWatermarkImage}
          blockMetaOf={blockMetaOf}
          displayHfFields={displayHfFields}
          noteColumnsOf={hasNoteColumns ? noteColumnsOf : undefined}
          footnotesBeneathText={doc.parsed.footnoteProps?.pos === 'beneathText'}
          endnoteItems={endnoteItems}
          resolveHf={(secs, si, kind, variant) =>
            hfLayoutResolved(
              kind,
              resolveHf({ ...hfState, sections: secs }, si, kind, variant),
              hfPhantom,
            )
          }
          comments={commentsUi.cards ? comments : []}
          anchorBlocks={doc.parsed.blocks}
          revisionView={balloonsActive && balloonMode !== 'inline' ? editor?.view : null}
          balloonKinds={balloonRevKinds(balloonMode)}
          clearPageGaps={() => {
            // column-layout decorations stay: the preview measures with the block widths
            // (line boxes must keep column wrapping); transforms are neutralized by its
            // measuring-columns state. Row-fill heights stay too: a split declared-height
            // row keeps its stretched height as real layout for the preview measure.
            if (editor) setPageGaps(editor.view, [])
            const wrap = document.querySelector('.editor-scroll .page-wrap')
            if (wrap) {
              syncCutOverlays(wrap as HTMLElement, [], 1)
              syncPageBorders(wrap as HTMLElement, null, 1)
              syncLineNumbers(wrap as HTMLElement, wrap as HTMLElement, [], [], 1)
              syncPageSheets(wrap as HTMLElement, 1, null)
              publishPageBoxes(null)
              clearMarginAnnotations(wrap as HTMLElement)
              clearFloatShifts(wrap as HTMLElement)
            }
          }}
          onExportPdf={() => void exportPdf()}
          onClose={() => {
            if (!exportLocksPreview) setShowPagePreview(false)
          }}
          suppressEscape={showPrintDialog || exportLocksPreview}
          behindPrintDialog={showPrintDialog}
        />
      )}

      {doc && showPrintDialog && (
        <PrintDialog
          initialPage={printPageAtCaret}
          onClose={closePrintDialog}
          setStatus={setStatus}
          onSavePdf={exportPdf}
        />
      )}

      {stats && (
        <WordCountDialog stats={stats.body} notes={stats.notes} onClose={() => setStats(null)} />
      )}

      {showTemplateGallery && (
        <TemplateGalleryDialog
          onCreate={newFromTemplate}
          onBrowse={() => newFromTemplate()}
          onClose={() => setShowTemplateGallery(false)}
        />
      )}
      {showAutoCorrect && editor && (
        <AutoCorrectDialog
          onClose={() => setShowAutoCorrect(false)}
          selection={selectionClip(editor)}
          autoText={{
            entries: [...autoTextList, ...docAutoText],
            documentName: docAutoText.length ? doc?.fileName : null,
            canInsert: !readMode && (!isProtected || permRegionsActive) && editor.isEditable,
            suggestedName: selectionSnippet(editor),
            onAdd: (name) => {
              saveAutoText(editor, name)
              setAutoTextList(autoTextEntries())
            },
            onInsert: (entry) => {
              if (readMode || (isProtected && !permRegionsActive) || !editor.isEditable) return
              setShowAutoCorrect(false)
              insertAnyAutoText(entry)
            },
            onDelete: (name) => {
              deleteAutoText(name)
              setAutoTextList(autoTextEntries())
            },
          }}
        />
      )}
      {showPreferences && <PreferencesDialog onClose={() => setShowPreferences(false)} />}

      {appOnlyEncrypted && (
        <AppOnlyDialog name={appOnlyEncrypted.name} onClose={() => setAppOnlyEncrypted(null)} />
      )}

      {docPwdPrompt && (
        <PasswordDialog
          title={t('appDocPwdTitle')}
          body={t('appDocPwdBody', { name: docPwdPrompt.name })}
          label={t('appDocPwdLabel')}
          placeholder={t('appDocPwdPlaceholder')}
          value={docPwdPrompt.value}
          error={docPwdPrompt.errorKey ? t(docPwdPrompt.errorKey) : ''}
          busy={docPwdPrompt.busy}
          submitLabel={docPwdPrompt.busy ? t('appStartOpening') : t('appOk')}
          cancelLabel={t('appCancel')}
          onChange={(value) => setDocPwdPrompt({ ...docPwdPrompt, value, errorKey: '' })}
          onSubmit={() => void submitDocPwd()}
          onCancel={cancelDocPwd}
        />
      )}

      {protectDialogOwner !== null && protectDialogOwner === currentDocGeneration() && (
        <ProtectDialog
          encrypted={doc?.encrypted ?? false}
          writeProtection={writeProtection}
          protection={protection}
          removePersonalInfo={removePersonalInfo}
          onCancel={() => setProtectDialogOwner(null)}
          onApply={(result) => void applyProtectDialog(result)}
        />
      )}

      {modifyPwdPrompt && doc && (
        <PasswordDialog
          title={t('appModifyPwdTitle')}
          body={t('appModifyPwdBody', { name: doc.fileName })}
          label={t('appDocPwdLabel')}
          placeholder={t('appModifyPwdPlaceholder')}
          value={modifyPwdPrompt.value}
          error={modifyPwdPrompt.errorKey ? t(modifyPwdPrompt.errorKey) : ''}
          submitLabel={t('appOk')}
          cancelLabel={t('appOpenReadOnly')}
          onChange={(value) => setModifyPwdPrompt({ value, errorKey: '' })}
          onSubmit={() => void submitModifyPwd()}
          onCancel={() => setModifyPwdPrompt(null)}
        />
      )}
      {pgNumModal && (
        <ModalBackdrop onClose={() => setPgNumModal(null)}>
          <div className="modal" role="dialog" aria-modal="true">
            <h2>{t('appPageNumFormatTitle')}</h2>
            <label className="pgnum-row">
              {t('appNumberFormat')}
              <Dropdown
                value={pgNumModal.fmt}
                ariaLabel={t('appNumberFormat')}
                options={[
                  { value: 'decimal', label: '1, 2, 3, …' },
                  { value: 'numberInDash', label: '- 1 -, - 2 -, - 3 -, …' },
                  { value: 'lowerLetter', label: 'a, b, c, …' },
                  { value: 'upperLetter', label: 'A, B, C, …' },
                  { value: 'lowerRoman', label: 'i, ii, iii, …' },
                  { value: 'upperRoman', label: 'I, II, III, …' },
                  { value: 'chineseCounting', label: '一, 二, 三, …' },
                ]}
                onPick={(v) => setPgNumModal({ ...pgNumModal, fmt: v })}
              />
            </label>
            <label className="pgnum-row">
              {t('appStartAt')}
              <input
                type="number"
                min={0}
                placeholder={t('appContinueFromPrev')}
                value={pgNumModal.start}
                onChange={(e) => setPgNumModal({ ...pgNumModal, start: e.target.value })}
              />
            </label>
            <p className="pgnum-hint">
              {t('appPgNumHintBlank')}
              {sections.length > 1
                ? t('appPgNumAppliesTo', { n: Math.min(activeSection, sections.length - 1) + 1 })
                : ''}
            </p>
            <div className="modal-actions">
              <button onClick={() => setPgNumModal(null)}>{t('appCancel')}</button>
              <button className="btn-primary" onClick={applyPgNumFormat}>
                {t('appOk')}
              </button>
            </div>
          </div>
        </ModalBackdrop>
      )}
    </div>
  )
}
