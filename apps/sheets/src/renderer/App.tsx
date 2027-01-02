import type { PreparedSkillMessage } from '@genoffice/ui'
import { focusWorksheet, noteSheetNavigation } from './sheet-focus'
import { clampZoomPercent, percentFromRatio, ratioFromPercent, sheetZoomBase } from './zoom-range'
import {
  activateFormulaClosure,
  applyDefinedNames,
  applyFormatPatchToRange,
  applyWorkbookNotes,
  cellValueBounds,
  clearLazyState,
  columnLetter,
  disposeVisuals,
  ensureLazyRangeLoaded,
  formulaClosureStatus,
  journalRangeSnapshot,
  lazyWorkbookCellReader,
  loadSnapshotIntoUniver,
  loadVisibleRange,
  getScrollAnchor,
  matrixBounds,
  modelCellValue,
  navigateToAnchor,
  workbookStructureLocked,
  queueFormulaRecalc,
  queueSparklineInstall,
  resolveRenderedSheetId,
  recalcOverBudgetAtOpen,
  RECALC_MAX_FAILURES,
  queueVisualInstall,
  sheetOutline,
  syncUniver,
  univerDefinedNames,
  installFindRevealFix,
  installInjectorResolutionGuard,
  installWrapMeasureLifecycle,
  noteSidecarCrash,
  clearSheetTableFilters,
  journalTableFilterMutation,
  registerFileTables,
  reapplySheetTableFilters,
} from './univer-sync'
import { installEditorScrollFollow } from './editor-scroll-follow'
import { installCellModeWatch, type CellMode } from './cell-mode'
import { installHeaderEcho } from './header-echo'
import { installGridGrowth } from './grid-growth'
import { installSplit, isViewSplit, type SplitController } from './sheet-split'
import {
  panesOfFreeze,
  pinnedColumnBand,
  pinnedPanes,
  pinnedRowBand,
  setSplitPanes,
} from './pinned-panes'
import { installVirtualScrollbar } from './virtual-scrollbar'
// Excel's scrollbar rail; patched at import, before the first sheet renders
import './scrollbar-track'
import { installCanvasResize } from './canvas-resize'
import { HELD_FREEZE_MUTATION } from './sheet-split'
import { installFloatDomScrollbarClip } from './float-dom-scrollbar-clip'
import {
  pollUntilReady,
  runHeadlessRendererExport,
} from '@genoffice/electron-utils/headless-export'
import {
  commitActiveCellEditor,
  installJournalSuppressionUndoFilter,
  installLoadAutoHeightGate,
  journalSuppression,
  lazySheetMeta,
  lazySheetScreenExtent,
  pendingEditsForClose,
  type ActiveWorkbook,
  type LazyWorkbookState,
  type UniverRuntime,
  type UniverWorksheet,
} from './univer-state'
import { viewOnlyLock } from './view-only-lock'
import {
  sheetsBlocksReadOnlySave,
  watchSheetsUniworkState,
  type SheetsUniworkSeam,
} from './uniwork-state'
import {
  hashSheetPassword,
  type SheetPasswordHash,
} from '@genoffice/xlsx-gateway/gateway/xlsx-protection-hash'
import {
  applyChangePlan,
  planFromOps,
  type ApplyPlanOptions,
  type OpExecutorContext,
} from './op-executor'
import { installSheetsMcpBridge, type McpSheetHandlers } from './mcp-bridge'
import { renameChartRefsForSheet } from './workbook-ops'
import {
  proposeOperations as proposeOperationsImpl,
  runDeterministicPlan as runDeterministicPlanImpl,
  type PlanContext,
} from './plan-operations'
import {
  registerCellFontAliases,
  untilCellFontsLoaded,
  workbookFontFamilies,
} from './cell-font-fallback'
import { isNumericIdentifierText } from './cell-warning'
import {
  consumePendingUndoCarry,
  redoParamsOf,
  runningUndoStep,
  undoneDeleteParamsOf,
  undoStackDepth,
  undoStackItems,
  redoStackItems,
} from './undo-carry'
import {
  noteFormulaCellEdits,
  noteStructuralEdit,
  restoreHeldFormulas,
  withoutFileCells,
  type UndoneDelete,
  type UndoStep,
} from './undo-restore'
import { createSaveGate, recoveryCopyBacksSession, shouldRunSaveTick } from './save-scheduler'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  aiUniworkText,
  isUniworkRefusalErrorKey,
  useAutoSavePref,
  useCloudSignedIn,
  addTokenUsage,
  ImageViewer,
  type AiTokenUsageView,
  type AiScopeQuoteData,
  clearSentText,
  withoutSentFiles,
  useAccountCut,
  isWriteRefused,
  leaveHanded,
  useHandedLine,
  useUniworkSendGate,
  belowDraft,
  useTimedNotice,
} from '@genoffice/ui'

import {
  IConfirmService,
  CellValueType,
  getNumfmtParseValueFilter,
  BooleanNumber,
  ICommandService,
  InterceptorEffectEnum,
  isRealNum,
  IUndoRedoService,
  IUniverInstanceService,
  IContextService,
  LocaleService,
  LocaleType,
  mergeLocales,
  RANGE_TYPE,
  RedoCommand,
  ThemeService,
  UndoCommand,
  UniverInstanceType,
  type ICellData,
  type IRange,
  type IStyleData,
  type Workbook,
} from '@univerjs/core'
import { FormulaExecutedStateType } from '@univerjs/engine-formula'
import { SetSelectionsOperation } from '@univerjs/sheets'
import { FindReplaceController, IFindReplaceService } from '@univerjs/find-replace'
import { IDocClipboardService } from '@univerjs/docs-ui'
import { SheetsSelectionsService } from '@univerjs/sheets'
import { ISheetClipboardService } from '@univerjs/sheets-ui'
import { ILayoutService } from '@univerjs/ui'
import { UniverSheetsConditionalFormattingPreset } from '@univerjs/preset-sheets-conditional-formatting'
import UniverPresetSheetsConditionalFormattingEnUS from '@univerjs/preset-sheets-conditional-formatting/locales/en-US'
import '@univerjs/preset-sheets-conditional-formatting/lib/index.css'
import {
  INTERCEPTOR_POINT,
  SheetInterceptorService,
  SheetPermissionCheckController,
  UniverSheetsCorePreset,
} from '@univerjs/preset-sheets-core'
import UniverPresetSheetsCoreEnUS from '@univerjs/preset-sheets-core/locales/en-US'
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation'
import UniverPresetSheetsDataValidationEnUS from '@univerjs/preset-sheets-data-validation/locales/en-US'
import '@univerjs/preset-sheets-data-validation/lib/index.css'
import { UniverSheetsDrawingPreset } from '@univerjs/preset-sheets-drawing'
import '@univerjs/preset-sheets-drawing/lib/index.css'
import { UniverSheetsFindReplacePreset } from '@univerjs/preset-sheets-find-replace'
import UniverPresetSheetsFindReplaceEnUS from '@univerjs/preset-sheets-find-replace/locales/en-US'
import '@univerjs/preset-sheets-find-replace/lib/index.css'
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter'
import UniverPresetSheetsFilterEnUS from '@univerjs/preset-sheets-filter/locales/en-US'
import '@univerjs/preset-sheets-filter/lib/index.css'
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note'
import UniverPresetSheetsNoteEnUS from '@univerjs/preset-sheets-note/locales/en-US'
import '@univerjs/preset-sheets-note/lib/index.css'
import { UniverSheetsSortPreset } from '@univerjs/preset-sheets-sort'
import UniverPresetSheetsSortEnUS from '@univerjs/preset-sheets-sort/locales/en-US'
import '@univerjs/preset-sheets-sort/lib/index.css'
import { UniverSheetsTablePreset, UniverSheetsTableUIPlugin } from '@univerjs/preset-sheets-table'
import UniverPresetSheetsTableEnUS from '@univerjs/preset-sheets-table/locales/en-US'
import '@univerjs/preset-sheets-table/lib/index.css'
import { greenTheme } from '@univerjs/themes'
import { createUniver } from './create-univer'
import {
  createTableDefaultRange,
  selectedTableEcho,
  selectedTableEquals,
  type SelectedTableRibbon,
  type TableDesignContext,
} from './table-design-actions'

import {
  AgentLoop,
  composeSkills,
  createImageUrlRegistry,
  type AgentImage,
  type AgentSkill,
} from '@genoffice/agent-core'
import { forThisConversation, startRun, storePasted } from './ai/conversation'
import { createRunNotices } from './ai/run-notices'
import { imageGenerationAvailable, type AiSettings } from '@genoffice/ai-provider/browser'
import { agentConfigured } from './ai/agent-configured'
import { type WorkbookOperation } from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import {
  columnLabel,
  parseAddress,
  rangeCellCount,
} from '@genoffice/xlsx-gateway/domain/cell-address'
import { aggregateWorkbookRange } from './ai/aggregate-range'
import { collectWorkbookRows } from './ai/range-rows'
import { collectCellFormulaTexts, quadraticFormulaError } from './formula-cost'
import {
  applyChartStateEdit,
  chartSupportsDataLabels,
  chartSupportsSeriesReplace,
  withDefaultBarLabels,
  type CellBounds,
} from '@genoffice/xlsx-gateway/domain/chart-visual'
import { InMemoryWorkbookAdapter } from '@genoffice/xlsx-gateway/domain/in-memory-workbook'
import { cfRuleUnsaveableReason, iconSetSaveable } from '@genoffice/xlsx-gateway/gateway/xlsx-cf'
import { isAllowedDefinedName } from '@genoffice/xlsx-gateway/gateway/xlsx-defined-names'
import { installLazyFindBridge } from './lazy-find'
import { createProgressiveLoadScheduler, fullLoadInFlight, startFullLoad } from './full-load'
import { autoFullLoadsAtOpen, opensInFormulaMode, workbookCellCounts } from './load-budget'
import { installReplaceAutoSearch } from './replace-autosearch'
import { FindReplacePanel } from './FindReplacePanel'
import { SpellingDialog } from './SpellingDialog'
import { spellcheckEnabled, storeSpellcheckEnabled } from './spellcheck-pref'
import {
  installCrossHighlight,
  loadCrossHighlightPreference,
  storeCrossHighlightPreference,
  type CrossHighlightHandle,
} from './cross-highlight'
import { installOutlineGutter, type OutlineGutterHandle } from './outline-gutter'
import {
  loadRowOutlines,
  outlineSummarySettings,
  showOutlineLevel,
  toggleOutlineGroup,
} from './outline-actions'
import { moveOutlineEntries, shiftOutlineEntries } from './outline-model'
import type { ApplyOutcome, ChangePlan } from '@genoffice/xlsx-gateway/domain/workbook.types'
import { createElectronTransport } from './ai/transport'
import {
  MAX_READ_RANGE_CELLS,
  type ActiveSheetInfo,
  type ClarifyQuestion,
  type FrozenSelection,
  type SheetsSkillDeps,
} from './ai/tools'
import { scopeLabel, type AiChatMessage } from './ai/AiChatPanel'
import { markRunFailed, plannerAnswersFailedRun } from './ai/run-error'
import { pruneFailedExchange } from './ai/retry-prune'
import {
  chatGoesOnIn,
  writeChatMessage,
  type ChatIds,
  type ChatWrite,
  type WorkbookLabel,
} from './ai/chat-writes'
import { withReceipt, withoutReceipts } from './ai/clarify-receipts'
import { parseSheetNavHref } from './ai/sheet-nav'
import {
  boundsToA1,
  clampBoundsToExtent,
  columnScopeHeaders,
  resolveScopeChip,
  type DataExtent,
} from './ai/selection-scope'
import {
  clipToViewport,
  isSelectionDrag,
  type Point,
  type SelectionAskAnchor,
} from './ai/selection-ask'
import { rangeScreenRect } from './shape-draw'
import { createAiDocument } from './ai/create-document'
import { attachRunFootprint, createRunWriteLedger } from './ai/apply-footprint'
import { createWorkbookSkill } from './ai/workbook-skill'
import { mindImageUrls, useSheetsMind } from './ai/use-sheets-mind'
import { previewCall } from './ai/mind-preview'
import type { SheetsMindPanelProps } from './ai/SheetsMindPanel'
import { findWorkbookCells, selectWorkbookRange } from './ai/workbook-search'
import { ImportProgressCard } from './ImportProgressCard'
import { useImportProgress } from './import-progress'
import { traceWorkbookDependents, traceWorkbookPrecedents } from './ai/formula-audit'
import { createFilesSkill } from './ai/files-skill'
import { createMergeSkill, mergePathsWithUndo } from './ai/merge-skill'
import { mergeAttachedWorkbooks } from './merge-workbooks'
import { createSearchSkill } from './ai/search-skill'
import { createImageSkill } from './ai/image-skill'
import { gateSkill } from './ai/skill-gate'
import { isUniworkViewOnly, restrictToReading } from './ai/view-only-skill'
import { ATTACHMENT_IMAGE_EXTS } from '../shared/desktop-api'
import type {
  AttachmentAddResult,
  AttachmentMeta,
  ExternalLinkOps,
  ExternalLinkRow,
  MenuAction,
  RecoveryPromptPayload,
  WorkbookFile,
  WorkbookRedactionsResult,
  WorkbookVisualObject,
} from '../shared/desktop-api'
import type { StructuralJournalOp } from './edit-journal'
import {
  AUTO_FILL_COMMAND,
  AXIS_ATTR_MUTATIONS,
  BLOCKED_COMMAND_PATTERN,
  CF_MUTATIONS,
  CF_RULE_COMMAND_PATTERN,
  CHAT_STORAGE_KEY,
  COPY_SHEET_COMMAND,
  DEFINED_NAME_MUTATIONS,
  DV_EDIT_COMMAND_PATTERN,
  DV_MUTATIONS,
  EMPTY_CHART_EDITS,
  FILTER_COMMAND_PATTERN,
  FILTER_MUTATIONS,
  TABLE_FILTER_MUTATION,
  CLEAR_FILTER_COMMAND,
  REAPPLY_FILTER_COMMAND,
  initialSnapshot,
  MERGE_MUTATIONS,
  MOVE_RANGE_COMMAND,
  RANGE_SHIFT_COMMAND_PATTERN,
  MOVE_ROWS_COMMAND,
  SET_FILTER_RANGE_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
  MOVE_ROWS_MUTATION,
  MOVE_RANGE_MUTATION,
  NOTE_MUTATIONS,
  PERSIST_TOOL_FIELD_MAX,
  pixelsToCharacterWidth,
  REMOVE_NUMFMT_MUTATION,
  REORDER_RANGE_MUTATION,
  ROW_COLUMN_MUTATIONS,
  safeJsonInput,
  SET_FROZEN_MUTATION,
  SET_NUMFMT_MUTATION,
  SET_RIGHT_TO_LEFT_MUTATION,
  TOGGLE_GRIDLINES_MUTATION,
  SET_ZOOM_OPERATION,
  SET_ZOOM_COMMAND,
  OPEN_FILTER_PANEL_OPERATION,
  SET_RANGE_VALUES_MUTATION,
  SET_RANGE_VALUES_COMMAND,
  SHEET_LIFECYCLE_MUTATIONS,
  SORT_COMMAND_PATTERN,
  STRUCTURAL_EDIT_COMMAND_PATTERN,
  STRUCTURE_LOCK_COMMANDS,
} from './app-constants'
import {
  fullLoadGate,
  largestRangeCells,
  rangeHasStreamedFormulas,
  reorderCommandRanges,
  reorderGate,
  type ReorderGateVerdict,
} from './reorder-gate'
import {
  getActiveSheetInfo as getActiveSheetInfoImpl,
  readCells as readCellsImpl,
  readHiddenRows as readHiddenRowsImpl,
  readFormats as readFormatsImpl,
  readSheetFeatures as readSheetFeaturesImpl,
  type WorkbookReadContext,
} from './ai/workbook-readers'
import { sanitizeLabel } from './ai/redact'
import { placesNotice, redactionSessionFor } from './ai/redact-load'
import { RedactDialog } from './components/RedactDialog'
import { installRedactMenu, type SelectionRequest } from './redact-menu'
import { RedactionMarks } from './redaction-marks'
import { installMoveGate } from './redact-move-gate'
import { installRedactionPlaces } from './redact-places'
import { showSelection as showSelectionImpl } from './redact-show'
import { RedactionLook } from './redact-look'
import { applyMcpOps } from './mcp-apply-ops'
import { redactGuardForWorkbook } from './ai/redact-guard'
import { tintRange } from './redact-tint'
import {
  redactIntentFor,
  redactItemsFor,
  type MarkKey,
  type RedactDialogState,
} from './redact-actions'
import {
  getSourceRange as getSourceRangeImpl,
  handleCreatePivot as handleCreatePivotImpl,
  handleCreateSlicer as handleCreateSlicerImpl,
  handleEditPivotApply as handleEditPivotApplyImpl,
  handleRefreshPivot as handleRefreshPivotImpl,
  handleCreateTimeline as handleCreateTimelineImpl,
  handleRemoveSlicer as handleRemoveSlicerImpl,
  handleRemoveTimeline as handleRemoveTimelineImpl,
  handleSlicerSelectAll as handleSlicerSelectAllImpl,
  handleSlicerToggle as handleSlicerToggleImpl,
  handleTimelineRange as handleTimelineRangeImpl,
  isSelectionInPivot as isSelectionInPivotImpl,
  pivotEditInitial as pivotEditInitialImpl,
  pivotFieldMembers as pivotFieldMembersImpl,
  pivotFieldOptions as pivotFieldOptionsImpl,
  pivotSelectionKey as pivotSelectionKeyImpl,
  restoreSlicerPanels,
  type PivotActionContext,
  type PivotEditContext,
  type SlicerPickerState,
  type TimelinePickerState,
} from './pivot-actions'
import type { ChartRecommendations } from '@genoffice/xlsx-gateway/domain/chart-recommend'
import {
  cellAtClientPoint,
  handleInsertChart as handleInsertChartImpl,
  handleInsertEquation as handleInsertEquationImpl,
  handleInsertIcon as handleInsertIconImpl,
  handleInsertPictureFile,
  handleInsertScreenshot,
  handleRecommendedCharts as handleRecommendedChartsImpl,
  type VisualActionContext,
} from './visual-actions'
import {
  activeCellLabel as activeCellLabelImpl,
  consolidateDefaultReference as consolidateDefaultReferenceImpl,
  goToReference as goToReferenceImpl,
  handleApplyAdvancedFilter as handleApplyAdvancedFilterImpl,
  handleCreateConsolidate as handleCreateConsolidateImpl,
  handleCreateSubtotal as handleCreateSubtotalImpl,
  handleInsertSymbol as handleInsertSymbolImpl,
  listDefinedNames as listDefinedNamesImpl,
  type DataToolsContext,
} from './data-tools-actions'
import { installTsvClipboardFix } from './clipboard-tsv'
import { installFilteredCopyHook } from './filtered-copy'
import { installRuleMoves } from './rule-moves'
import { installSortFormulaRefs } from './sort-formula-refs'
import { installDeletedLineInfo } from './deleted-line-info'
import { installPinyinSortCompare } from './sort-pinyin-compare'
import { installFilterRangeOutlineSuppression } from './filter-range-outline'
import { createSheetTabActions } from './sheet-tab-actions'
import { installVeryHiddenSheetGuard } from './very-hidden-sheets'
import { axisFileSize, EXCEL_MAX_COL_WIDTH_CHARS, installAxisSizeLimit } from './axis-size-limit'
import { installFormulaBarAutosize } from './formula-bar-autosize'
import { installFormulaBarSurface } from './formula-bar-surface'
import {
  createFunctionArgumentsHost,
  installFxButtonHook,
  installWorkbookPickRelay,
} from './function-arguments-runtime'
import {
  applyShowFormulasView,
  cellHoldsFileFormula,
  formulaViewSheets,
  installFormulaTextInterceptor,
  installFormulaViewInterceptor,
} from './formula-view'
import { installCachedValueFallbackInterceptor } from './formula-cached-fallback'
import { readLiveFunctionInfos } from './function-catalog'
import { installSupportedFunctionProbe } from './function-registry-probe'
import { installCellFilenameFunction } from './cell-function'
import { installRightToLeftCommand, refreshSheetRender, sheetIsRightToLeft } from './sheet-rtl-view'
import { installFormulaLexerFix } from './formula-lexer-fix'
import { installDefinedNameOperandFix } from './defined-name-operand'
import { installErrorValueAlignment } from './error-value-align'
import { installTableThemePaint } from './table-theme-paint'
import { installFormulaNewlineDisplay } from './formula-newline-display'
import { installCfDisplayKeyCompare } from './cf-duplicate-key'
import { installCfFormulaFold } from './cf-formula-fold'
import { installSheetRenameFix } from './sheet-rename-fix'
import { installArrowCollapse } from './arrow-collapse-fix'
import { installBackwardTab } from './backward-tab'
import {
  fileSheetProtection,
  effectiveSheetProtection,
  installSheetProtectionGuard,
  setProgressivePreviewEditable,
} from './sheet-protection'
import { installViewOnlyGuard } from './view-only-guard'
import { installReadOnlyFormulaBarFocusRelease } from './context-reset'
import type { SheetProtectionAllow } from '@genoffice/xlsx-gateway/gateway/xlsx-protection'
import { installCtrlDragFill } from './ctrl-drag-fill'
import { installContextSubmenuReopenFix } from './context-submenu-reopen-fix'
import { installContextSubmenuSwitch } from './context-submenu-switch'
import { installMenuInputEnter } from './menu-input-enter'
import {
  cellPicturesChanged,
  installCellContextMenu,
  setCellPictureProbe,
} from './cell-context-menu'
import { installClipboardAnchorTile } from './clipboard-anchor-tile'
import { installSelectionWrapGuard } from './selection-wrap-fix'
import { installTabRunFix } from './tab-run-fix'
import { installTableColumnsFix } from './table-columns-fix'
import { installTableFormulaCacheFix } from './table-formula-cache-fix'
import { sharedFormulaResolverFor } from './shared-formula-journal'
import { installUndoJournal, rememberJournalBefore, restoreJournalBefore } from './undo-journal'
import { installCellClipAnchorFix } from './cell-clip-anchor-fix'
import { installBorderOverflowExclusionFix } from './border-overflow-exclusion'
import { installCfEmptySheetFastPath } from './cf-empty-fast-path'
import { installOtherFormulaAnchor } from './other-formula-anchor'
import { installMergeBorderFix } from './merge-border-fix'
import { installThickBorderFix } from './thick-border-fix'
import { installCenterAcrossCopy, installCenterContinuousRender } from './center-continuous'
import { installForceStringMarkGate, installLongTextRender } from './long-text-render'
import { installExcelFilterButton } from './filter-button-excel-style'
import { installAutofitWrapBudget } from './autofit-wrap-budget'
import { installAutofitLinePitch } from './autofit-line-pitch'
import {
  extendLargeFilterRange,
  filterModelFor,
  setLargeFilterCriteria,
  isLargeFilterSheet,
  largeFilterAction,
} from './large-filter'
import { resetLargeFilter } from './large-filter-state'
import { prepareLargeFilterPanel, streamedFilterTarget } from './LargeFilterPanel'
import {
  installHeaderUnhideDebounce,
  installRangeThemeVisibilityGate,
  installSparseRowGeometry,
} from './load-perf-patches'
import { installSparseSheetRender } from './sparse-sheet-render'
import { installCopyAnimationIdle } from './copy-animation-idle'
import { installNumberAsTextAlertSeverity } from './number-as-text-alert'
import { installFormulaStreamHold } from './formula-stream-hold'
import { installGridFocusGuard } from './grid-focus-guard'
import { installRichTextBidiFix } from './rich-text-bidi-fix'
import { installRtlTextDirectionFix } from './rtl-text-fix'
import { installRtlGridMirror } from './rtl-grid-mirror'
import { installGridlinePrecision } from './gridline-precision'
import { installExcelSelectionBorder } from './selection-border'
import { installDeferredVerticalThumb } from './vertical-thumb-scroll'
import { installVertAlignRender } from './vert-align-render'
import { installMultiRowAutofit } from './autofit-multi-row'
import { registerExcelJumpNav } from './excel-jump-nav'
import { registerEditorWordJump } from './editor-word-jump'
import {
  registerExcelShortcuts,
  SELECT_SHEET_END_ID,
  SELECT_SHEET_HOME_ID,
} from './excel-shortcuts'
import { isModalOpen } from './global-shortcuts'
import { isGridKeyTarget } from './clear-selection-keyboard'
import { InsertDeleteCellsDialog } from './InsertDeleteCellsDialog'
import { SortWarningDialog } from './SortWarningDialog'
import { runCellsChoice } from './insert-delete-cells'
import type { CellsMode } from './insert-delete-cells'
import { installFormatPainter } from './format-painter'
import { installCopyMaterialize } from './copy-materialize'
import {
  applyPasteSpecial,
  readPasteSpecialSource,
  type PasteSpecialOptions,
  type PasteSpecialSource,
} from './paste-special'
import { installStatusBarFileStats } from './statusbar-file-stats'
import { installStreamedColumnWidth } from './streamed-column-width'
import {
  installStatusBarStatsFilter,
  readStatusBarFuncs,
  toggleStatusBarFunc,
  writeStatusBarFuncs,
  type StatusBarFunc,
  type StatusBarStatsFilter,
} from './status-bar-stats'
import {
  applyUniverLocale,
  hideFromAiLocale,
  insertRowsBelowLocale,
  numberAsTextAlertLocale,
  parameterNameLocale,
  movedConfirmLocale,
} from './univer-locales'
import { installRuleDetail } from './univer-rule-detail'
import { installActiveCellDataValidationChrome } from './data-validation-dropdown'
import { installInvalidDataMarkerSuppression } from './data-validation-marker'
import { installThreadedCommentAffordances, type ThreadHover } from './threaded-comment-marker'
import { followCommentAuthor } from './comment-author'
import {
  installNumberAsTextIndicators,
  NumberAsTextCard,
  type NumberAsTextHover,
} from './number-as-text-indicators'
import { threadPane, threadStore } from './threaded-comments'
import { ThreadHoverCard } from './ThreadedCommentsPane'
import { serverAnchorStore } from './server-comments/anchor-store'
import { SheetsCommentsSurface } from './server-comments/CommentsSurface'
import { liveSheetNames } from './server-comments/univer-view'
import { NotePictureHoverCard, NotePicturesPane } from './NotePicturesPane'
import { PictureFormatPane } from './PictureFormatPane'
import { installNotePopupCard, type NotePopupCard } from './note-hover-card'
import { collectNotePictures, type NotePicture, type PendingNotePicture } from './note-pictures'
import { handleRemoveNotePicture } from './note-picture-actions'
import { installFullCacheKeys } from './formula-cache-keys'
import { installFormulaKeepOnFormat } from './formula-keep-on-format'
import { installMovedFormulaValues } from './moved-formula-values'
import { installFormulaNullResultFix } from './formula-null-result'
import { installDayFirstDateEntry } from './date-entry-runtime'
import { installNumberLiterals } from './number-literals'
import { onNumberSeparatorsChange } from './number-separators'
import { installNumberSeparators } from './number-separators-runtime'
import { installLeadingSignFormula } from './leading-sign-formula-runtime'
import { installGraphemeDelete } from './delete-grapheme'
import { repaintCellText } from './display-repaint'
import { installNumberFormatFix } from './numfmt-fix'
import { installDateFunctions } from './date-functions'
import { installDefinedNameCacheFix } from './defined-name-cache'
import { installEmptyArgumentFix } from './empty-arguments'
import { installEmptyTextFix } from './empty-text'
import { installIfsEmptySetFix } from './ifs-empty-set'
import { installRunningTotals } from './running-totals'
import { installExcel365Aggregators } from './excel-365-aggregators'
import { installExcel365Functions } from './excel-365-functions'
import { installEmptyMaxArgumentFix } from './empty-max-argument'
import { installFailedFormulaFix } from './failed-formula'
import { installFormulaLocaleCoercion } from './formula-locale-coercion'
import { installBondFix } from './bond-functions'
import { installCouponFix } from './coupon-functions'
import { installCriteriaCompareCacheFix } from './criteria-compare-cache'
import { installDbFix } from './db-function'
import { installIrrFix } from './irr-function'
import { installLargeSamples } from './large-samples'
import { installRangeAggregateCache } from './range-aggregate-cache'
import { installRateFallback } from './rate-function'
import { installYearfracFix } from './yearfrac-function'
import { installAccrintFix } from './accrint-function'
import { installOddPeriodFix } from './odd-period-functions'
import { installLookupArrayVectorFix } from './lookup-vector'
import { installOffsetFix } from './offset-function'
import {
  handleRibbonCommand as handleRibbonCommandImpl,
  prepareCustomSort as prepareCustomSortImpl,
  type RibbonCommandContext,
} from './ribbon-actions'
import {
  handleApplyHeaderFooter as handleApplyHeaderFooterImpl,
  handleExportPdf as handleExportPdfImpl,
  handlePageLayoutCommand as handlePageLayoutCommandImpl,
  openPrintPreviewHost,
  type PrintPreviewHost,
  type PageLayoutContext,
} from './page-layout-actions'
import { IRenderManagerService as PageLayoutRenderManager } from '@univerjs/engine-render'
import { assemblePrintHtml, PrintError } from './print-html'
import { resolveMargins } from './print-settings'
import type { PageLayoutResult } from './PageLayoutView'
import { usePageLayout } from './use-page-layout'
import {
  activeCsvSheet,
  csvNeutralizeFormulasEnabled,
  handleExportCsv as handleExportCsvImpl,
  type CsvExportContext,
} from './csv-export'
import { effectivePageBreaks, installPageBreakPreview } from './page-break-preview'
import { mapProtectedRanges } from './protected-ranges'
import {
  closeSaved,
  linkOpsWritten,
  handleSave as handleSaveImpl,
  localizeSaveError,
  mainProcessReason,
  stripIpcErrorWrapper,
  uniworkAutoSaveLocked,
  type SaveContext,
  type SaveOutcome,
} from './save-actions'
import { captureWorkbookView, type WorkbookView } from './save-view-carry'
import { loadSkeletonWithView, showCarriedView } from './reopen-view'
import { workbookViewFromFile } from './sheet-view-position'
import { cellEditorInPlace } from './cell-edit-commit'
import {
  applyChartEdit as applyChartEditImpl,
  applyShapeEdit as applyShapeEditImpl,
  flushPendingChartDataSync,
  queueChartDataSync as queueChartDataSyncImpl,
  queueChartRefResync,
  readChartVector as readChartVectorImpl,
  type VisualSyncContext,
} from './visual-edit-sync'
import { formulaResultSyncBounds } from './chart-sync-pending'
import {
  frameChangeEdit,
  handleVisualCommand,
  liveVisual,
  visualFrameInfo,
  type VisualArrangeContext,
  type VisualDialogKind,
} from './visual-arrange-actions'
import { VisualDialog, type SizeDialogResult } from './VisualDialogs'

import {
  cellImageAddAt,
  createEditJournal,
  fileCellImageAt,
  isSheetRemoved,
  hyperlinkEditAt,
  journalSize,
  recordCfChange,
  recordPageSetup,
  recordDefinedNamesChange,
  recordDvChange,
  recordNoteChange,
  recordProtectedRangesChange,
  recordFilterChange,
  recordSetNumfmt,
  recordRemoveNumfmt,
  numfmtMutationWithinBudget,
  recordSetRangeValues,
  recordSheetHidden,
  recordSheetTabColor,
  recordSheetDuplicate,
  recordSheetInsert,
  recordSheetOrderChange,
  recordSheetRemove,
  recordSheetRename,
  recordStructuralOp,
  restoreRemoved,
  shiftOrRestore,
  shiftVisualForStructuralOp,
  whenUndone,
} from './edit-journal'
import { shiftPinnedCells } from './formula-closure'
import { getLang, t, aiLangDirective, useI18n } from './i18n/locale'
import { retranslateStatus } from './status-message'
import { planStillMatches } from './lazy-plan'
import { lastSurvivingScreenLine, netAxisDelta, screenToFile } from './view-transform'
import { selectionFormatEquals, toSelectionFormat, type SelectionFormat } from './selection-format'
import { ExcelShell, type SelectedShapeRibbon } from './ExcelShell'
import { RecoveryDialog } from './RecoveryDialog'
import {
  EncryptedWorkbookPasswordDialog,
  type EncryptedPasswordFailure,
} from './EncryptedWorkbookPasswordDialog'
import { FullLoadDialog } from './FullLoadDialog'
import { ChangeWorkbookPasswordDialog } from './ChangeWorkbookPasswordDialog'
import { ToastHost } from './toast'
import { showToast } from './toast-bus'
import {
  planSheetRowDelete,
  rowMoveFixes,
  refusedDuringChange,
  refuseWith,
  rowActionRunning,
  rowMoveOf,
  runRowDelete,
  runRowMove,
} from './table-row-actions'
import { areasIntersect } from './table-design'
import {
  filterCrossesTable,
  moveSplitsArray,
  moveTables,
  tablesJoinedByMove,
  tablesShortenedByDelete,
  tablesOnScreen,
} from './table-row-guard'
import { type SortColumn } from './sort-columns'
import { AdvancedFilterDialog, type AdvancedFilterColumn } from './AdvancedFilterDialog'
import { EquationDialog } from './EquationDialog'
import { IconsDialog } from './IconsDialog'
import { RecommendedChartsDialog } from './RecommendedChartsDialog'
import {
  installEnginePicturePaste,
  installOpenCellPaste,
  installPictureTransfer,
  type EngineCellPaste,
  type EngineFilePaste,
} from './picture-paste'
import { runMenuSelectAll } from './menu-select-all'
import { installCellImageClear } from './cell-image-clear'
import { cellHoldsPicture } from './cell-image-float'
import { installCellImageEditGuard, installCellImagePreview } from './cell-image-preview'
import { installWheelZoomSteps } from './wheel-zoom'
import { ScreenshotDialog } from './ScreenshotDialog'
import { SymbolDialog } from './SymbolDialog'
import {
  calculateNow,
  calculateSheet,
  resetCalculationMode,
  setManualCalculation,
} from './calc-options'
import { applyFillSeries, fillSeriesContext } from './fill-series-apply'
import { solveGoalSeek } from './goal-seek'
import { applyDataTable } from './data-table'
import { clearVerifiedFormulaValues } from './formula-values'
import { SlicerFieldPicker, SlicerPanels, type SlicerUiState } from './SlicerPanel'
import { WatchWindowPanel, watchKey, type WatchCell, type WatchRowValue } from './WatchWindowPanel'
import { ExternalLinksPanel } from './ExternalLinksPanel'
import { installEngineConfirms } from './engine-dialogs'
import { installContextSortWarning } from './context-sort-warning'
import { breakExternalLinkFlow, updateExternalLinksFlow } from './external-links-flow'
import { externalFileTarget } from './external-link-target'
import {
  applyExternalLinkValues,
  characterWidthToPixels,
  journalExternalLinkLiterals,
  sheetFullyLoaded,
} from './univer-sync'
import { commonSize, type FormatSummary, summarizeFormat } from './format-summary'
import { TimelineFieldPicker, TimelinePanels, type TimelineUiState } from './TimelinePanel'
import type { DefinedNameAction, DefinedNameFailure, DefinedNameRow } from './NameManagerDialog'
import { workbookMediaDataUrl } from './workbook-media'
import {
  clearVisualSelection,
  convertibleType,
  getChartElementSelection,
  installedVisualCount,
  installedVisualFrames,
  installWorkbookVisuals,
  isVisualDragActive,
  setChartDialogListener,
  rereadChartCells,
  setVisualCommandListener,
  subscribeVisualFrames,
  visualFramesEpoch,
  setVisualSelectionListener,
  subscribeChartElementSelection,
  type ChartDialogKind,
  type ChartEditData,
  type ChartVectorRead,
  type ShapeEditChanges,
  isEditableFileVisual,
  isEditableShape,
} from './WorkbookVisuals'
import { ChartFormatPane, SelectDataDialog } from './ChartPanels'
import {
  a1RangeToTarget,
  planTableRefresh,
} from '@genoffice/xlsx-gateway/gateway/xlsx-connection-refresh'
import type { WorkbookQueriesResult } from '../shared/desktop-api'
import { cap, isViewOnly, platform } from './capabilities'
import { EngineUnavailableScreen } from './EngineUnavailableScreen'
import { WorkbookOpeningScreen } from './WorkbookOpeningScreen'
import { isEngineUnavailableError, isTooLargeError } from './web-engine'
import { handleSheetsControl, type ControlRequest } from './control'
import { rowChangeReachesDrawings } from './drawing-metrics'
import {
  bootOpenAction,
  createOpenStallTimer,
  shouldRunOpenStallTimer,
} from './workbook-open-stall'

// Source sheet id of an in-flight copy-sheet command; the next insert-sheet
// mutation is that copy and must journal as a duplicate, not a blank add.
let pendingCopySource: string | undefined

/// Plain text of a rich-text cell: neither the raw model nor the view model
/// materializes a v for those — the text lives in the p document. The
/// document-terminating \r\n is stripped (it would break wholeCell matches)
/// and in-document paragraph breaks (\r) become \n, matching extractRichText
/// and the text users actually type.
/// Interceptors run on every cell read (each frame per visible cell, plus
/// every streamed chunk), and numfmt's date/time parser is slow on long
/// strings, so classify each distinct string once. No date, time or number
/// literal is longer than 64 characters.
const dateTextKinds = new Map<string, 'date-like' | 'text'>()
function dateTextKind(value: string): 'date-like' | 'text' {
  if (value.length > 64) return 'text'
  const cached = dateTextKinds.get(value)
  if (cached) return cached
  let kind: 'date-like' | 'text' = 'text'
  if (isNumericIdentifierText(value)) kind = 'date-like'
  else if (!isRealNum(value)) {
    const parsed = getNumfmtParseValueFilter(value)
    if (parsed?.z && /[ymdhs]/i.test(parsed.z)) kind = 'date-like'
  }
  if (dateTextKinds.size >= 50_000) dateTextKinds.clear()
  dateTextKinds.set(value, kind)
  return kind
}

/// Commands after which the active sheet's auto-filter may have appeared,
/// gone or changed sheet (the Filter button's pressed echo re-reads it).
const FILTER_ECHO_COMMANDS: ReadonlySet<string> = new Set([
  'sheet.mutation.set-filter-range',
  'sheet.mutation.remove-filter',
  'sheet.command.set-worksheet-activate',
  'sheet.operation.set-worksheet-active',
])

export function App({
  queuedWorkbookAtBoot = false,
}: {
  queuedWorkbookAtBoot?: boolean
}): React.JSX.Element {
  const adapterRef = useRef(new InMemoryWorkbookAdapter(initialSnapshot))
  const univerRef = useRef<UniverRuntime | null>(null)
  const lazyWorkbookRef = useRef<LazyWorkbookState | null>(null)
  /**
   * The cells the reader withheld from the model, read once per open (see
   * redaction-marks.ts). Nothing renders from it: the
   * readers ask about it per cell, and the save ticks and the close check ask it
   * for changes the edit journal never sees.
   */
  const marksRef = useRef<RedactionMarks>(null as never)
  marksRef.current ??= new RedactionMarks((sessionId) =>
    window.desktopApi.readWorkbookRedactions({ sessionId }),
  )
  /// A cell that looks hidden is withheld too, mark or not (see redact-look.ts).
  /** the grid whose row and column changes are followed, to follow each once */
  const marksWatchRef = useRef<unknown>(null)
  const lookRef = useRef<RedactionLook>(null as never)
  lookRef.current ??= new RedactionLook(
    () => univerRef.current,
    () => lazyWorkbookRef.current,
  )
  const redactionIndexRef = useRef({
    get current() {
      return lookRef.current.over(marksRef.current.indexRef.current)
    },
  }).current
  async function redactionsReady(): Promise<void> {
    await marksRef.current.settled()
    await lookRef.current.ready()
  }
  /** counts the workbooks opened over another one: a run belongs to the one it was started in */
  const workbookTurnRef = useRef(0)
  /** asks later whether another workbook was opened since now */
  const workbookLeft = (): (() => boolean) => {
    const turn = workbookTurnRef.current
    return () => workbookTurnRef.current !== turn
  }
  /**
   * The pending "what does this stand for?" question, or null when no dialog
   * is open. State, not a ref: the dialog renders from it.
   */
  const [redactDialog, setRedactDialog] = useState<RedactDialogState | null>(null)
  /// Univer undo/redo stack occupancy (subscribed at mount): drives the QAT button gray states
  const [univerHist, setUniverHist] = useState({ canUndo: false, canRedo: false })
  /// Set once Univer boots; mounts the app's Excel-style Find & Replace panel.
  const [findReplaceService, setFindReplaceService] = useState<IFindReplaceService | null>(null)
  const [threadHover, setThreadHover] = useState<ThreadHover | null>(null)
  /// Hovered number-stored-as-text cell: drives the Convert / Ignore card.
  const [numTextHover, setNumTextHover] = useState<NumberAsTextHover | null>(null)
  /// The note popup that is up and carries a picture (see note-hover-card.ts).
  const [notePopupCard, setNotePopupCard] = useState<NotePopupCard | null>(null)
  const getRuntime = useCallback(() => univerRef.current, [])
  /// True while Univer's in-cell editor is open (AutoSave must not save-reload then).
  const editingCellRef = useRef(false)
  const workRunningRef = useRef(0)
  const visualDisposablesRef = useRef<{ dispose(): void }[]>([])
  const traceArrowsRef = useRef<{ disposables: { dispose(): void }[]; nextId: number }>({
    disposables: [],
    nextId: 0,
  })
  /// Page Break Preview overlay layers per sheet; the sheet-id set drives the
  /// ribbon echo, the ref owns the float DOM disposables.
  const [pageBreakPreviewSheets, setPageBreakPreviewSheets] = useState<ReadonlySet<string>>(
    new Set(),
  )
  const [printHost, setPrintHost] = useState<PrintPreviewHost | null>(null)
  const pageBreakLayersRef = useRef<Map<string, { dispose(): void }[]>>(new Map())
  const pageBreakIdRef = useRef(0)
  /// App-level setting, Excel-style: not stored in the file, kept across
  /// workbook switches.
  const [formulaBarVisible, setFormulaBarVisible] = useState(true)
  /// Cross-highlight ("reading mode") of the active row/column, persisted in
  /// localStorage like the auto-save flag; off until the user opts in.
  const [crossHighlightVisible, setCrossHighlightVisible] = useState(loadCrossHighlightPreference)
  /// Spelling preference (Review ▸ Proofing / F7), docs' spellcheck-pref shape:
  /// localStorage-backed, default on. Session Ignore-All words ride along and
  /// live for the app session — docs scopes them to the open document, sheets
  /// keeps one renderer session, the white-list is harmless across files.
  const [spellcheckOn, setSpellcheckOn] = useState(spellcheckEnabled)
  const [spellDialogOpen, setSpellDialogOpen] = useState(false)
  const spellSessionIgnoredRef = useRef<Set<string>>(new Set())
  const crossHighlightRef = useRef<CrossHighlightHandle | null>(null)
  const outlineGutterRef = useRef<OutlineGutterHandle | null>(null)
  const visualInstallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sparklineDisposablesRef = useRef<{ dispose(): void }[]>([])
  const sparklineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sparklineViewportKeyRef = useRef('')
  const demoVisualDisposablesRef = useRef<{ dispose(): void }[]>([])
  const demoVisualInstallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  function disposeWorkbookOverlays(): void {
    for (const timer of [visualInstallTimerRef, sparklineTimerRef, demoVisualInstallTimerRef]) {
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
    }
    for (const pool of [visualDisposablesRef, sparklineDisposablesRef, demoVisualDisposablesRef]) {
      disposeVisuals(pool.current)
    }
  }
  const [prompt, setPrompt] = useState('')
  const [aiPreset, setAiPreset, aiHanded] = useHandedLine<{
    text: string
    nonce: number
    autoRun?: boolean
    /** the bubble's words when they differ from what is sent (`text`) */
    displayText?: string
    /** a web host's job (`ai.start`): it runs only while the panel is on UniWork AI */
    uniworkOnly?: boolean
  }>()
  const [preview, setPreview] = useState<ChangePlan | null>(null)
  const [_revision, setRevision] = useState(0)
  const [workbookFile, setWorkbookFile] = useState<WorkbookFile | null>(null)
  const querySession = workbookFile?.sessionId
  const readWorkbookQueries = useCallback(
    () =>
      querySession
        ? window.desktopApi.readWorkbookQueries({ sessionId: querySession })
        : Promise.resolve([]),
    [querySession],
  )
  const [pendingEdits, setPendingEditCount] = useState(0)
  /// Moves with every edit: typing over a changed cell leaves the count as it is,
  /// and an answer to the close prompt covers only the edits it was given about.
  const editRevisionRef = useRef(0)
  /// A changed mark alone is unsaved work too; its tint is counted already.
  /// So are a changed slicer, and what the links panel changed: a link that waits for
  /// its save, and the values that were read from the sources.
  const unsavedCount = (edits: number): number => {
    const slicers =
      slicersDirtyRef.current &&
      (slicersRef.current.length > 0 || removedSlicerPartsRef.current.length > 0)
    const links =
      pendingLinkOps() !== null || (lazyWorkbookRef.current?.recalc.externalOverlay.size ?? 0) > 0
    return Math.max(edits, marksRef.current.pending() || slicers || links ? 1 : 0)
  }
  /// A change that has begun and is in no journal yet: an open cell editor, a plan that
  /// is being applied, a picture or a chart whose bytes or values are still read.
  const workBegun = (): boolean => editingCellRef.current || workRunningRef.current > 0
  const setPendingEdits = useCallback((edits: number) => {
    const count = unsavedCount(edits)
    editRevisionRef.current += 1
    setPendingEditCount(count)
    window.desktopApi?.notifyPendingEdits?.(
      pendingEditsForClose(count, workBegun()),
      editRevisionRef.current,
    )
  }, [])
  /// The note-picture lookup reads the file through a ref: the hover-card
  /// install lives once per runtime while the file changes across loads.
  const workbookFileRef = useRef<WorkbookFile | null>(null)
  useEffect(() => {
    workbookFileRef.current = workbookFile
  }, [workbookFile])
  /**
   * The pictures put into notes this session, so the pane can show them
   * before the save writes them into the file.
   */
  const pendingNotePictures = useCallback((): PendingNotePicture[] => {
    const journal = lazyWorkbookRef.current?.editJournal
    if (!journal) return []
    return journal.notePictures.map((entry) => ({
      sheetId: entry.sheetId,
      row: entry.row,
      column: entry.column,
      dataUrl: entry.picture?.dataUrl ?? null,
    }))
  }, [])

  /** The note's picture at a cell — what the file has merged with what this
   *  session's journal carries, the same merge the pictures pane shows. */
  const notePictureAt = useCallback(
    (sheetId: string, row: number, column: number): NotePicture | undefined =>
      collectNotePictures(workbookFileRef.current, pendingNotePictures()).find(
        (entry) => entry.sheetId === sheetId && entry.row === row && entry.column === column,
      ),
    [pendingNotePictures],
  )

  // The card follows the note it belongs to: a file reload that drops the
  // picture (or drops the note) takes the card with it.
  useEffect(() => {
    setNotePopupCard((card) => {
      if (!card) return null
      const fresh = notePictureAt(card.sheetId, card.row, card.column)
      return fresh ? { ...card, picture: fresh } : null
    })
  }, [workbookFile, pendingEdits, notePictureAt])
  /// Whether any cell in the workbook has content — the ribbon's one-click AI
  /// action buttons are greyed out on a fully empty sheet.
  const [sheetHasContent, setSheetHasContent] = useState(false)
  const [activeSheetId, setActiveSheetId] = useState<string | null>(null)
  const recomputeSheetContent = useCallback(() => {
    setSheetHasContent(() => {
      // A file opened from disk always counts as having content.
      if (lazyWorkbookRef.current) return true
      const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
      if (!workbook) return false
      const snapshot = workbook.getSnapshot()
      for (const sheet of Object.values(snapshot.sheets ?? {})) {
        for (const row of Object.values(sheet.cellData ?? {})) {
          for (const cell of Object.values(row ?? {}) as (ICellData | null | undefined)[]) {
            if (!cell) continue
            if (cell.f || cell.p) return true
            if (cell.v !== undefined && cell.v !== null && String(cell.v) !== '') return true
          }
        }
      }
      return false
    })
  }, [])
  // Open/close of a real file swaps the whole data source; re-evaluate then too.
  useEffect(() => {
    recomputeSheetContent()
  }, [workbookFile, recomputeSheetContent])
  // The close guard lives in the main process; keep it fed with the badge count.
  useEffect(() => {
    window.desktopApi?.notifyPendingEdits?.(
      pendingEditsForClose(pendingEdits, workBegun()),
      editRevisionRef.current,
    )
  }, [pendingEdits])
  const [autoSave, setAutoSave] = useAutoSavePref('ai-sheets-auto-save', window.desktopApi)
  // A UniWork document saves only on an explicit Save: AutoSave is forced off
  // for it (the stored preference is left alone for local files).
  const autoSaveLocked = uniworkAutoSaveLocked(workbookFile)
  // UniWork view-only workbook: the AI may read and answer, never edit
  const aiViewOnly = isUniworkViewOnly(workbookFile)
  const aiViewOnlyRef = useRef(aiViewOnly)
  aiViewOnlyRef.current = aiViewOnly
  // UniWork working copy (C-BOUND): AI tools must not write outside it or read
  // local files the user did not attach
  const aiUniworkBoundRef = useRef(false)
  aiUniworkBoundRef.current = workbookFile?.uniworkBound === true
  const autoSaveOn = autoSave && !autoSaveLocked
  // Ref mirror for callbacks captured when an AI run starts
  const autoSaveRef = useRef(autoSaveOn)
  autoSaveRef.current = autoSaveOn
  const saveGateRef = useRef(createSaveGate())
  // AutoSave tick (docs/slides parity): every 30 s and on window blur, flush
  // pending edits of the open workbook. The journal is read at tick time so
  // the interval stays stable; demo mode has no backing file and is skipped.
  useEffect(() => {
    // web frame: explicit save only (CONTRACT C10)
    if (!autoSaveOn || !cap('autoSave')) return
    const tick = () => {
      const state = lazyWorkbookRef.current
      // Never while the in-cell editor is open (saving reloads the workbook
      // and would wipe the edit), never for converted .xls imports whose
      // first save opens a Save As dialog (a new unsaved workbook saves its
      // backing file quietly instead), and never for CSV sessions —
      // AutoSave would silently flatten the user's file.
      if (
        !state ||
        !shouldRunSaveTick({
          saveInFlight: saveGateRef.current.busy,
          hasWorkbook: true,
          journalEmpty: journalSize(state.editJournal) === 0,
          redactionsPendingSave: unsavedCount(0) > 0,
          editingCell: editingCellRef.current,
          needsSaveAsNotUnsavedNew: Boolean(state.file.needsSaveAs) && !state.file.unsavedNew,
          isCsv: state.file.csvPath !== undefined,
          kind: 'save',
          restoredFromRecovery: false,
          automaticRecoveryDisabled: false,
        })
      )
        return
      void handleSaveRef.current('save', true, undefined, undefined, 'keep')
    }
    const id = window.setInterval(tick, 30_000)
    window.addEventListener('blur', tick)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('blur', tick)
    }
  }, [autoSaveOn])

  // Crash-recovery copy: independent of the AutoSave pill — a dirty
  // workbook gets a real .xlsx copy under userData every 30 s, so a force-quit or a
  // renderer crash no longer costs everything since the last manual save. A normal
  // save removes the copy; reopening a file whose copy is newer offers Restore.
  useEffect(() => {
    // web frame: no crash-recovery copy (C10, C11)
    if (!cap('recoveryCopy')) return
    const tick = () => {
      const state = lazyWorkbookRef.current
      // The in-cell editor's pending text is not in the journal yet, a
      // converted import has no original file to recover into, and a restored
      // recovery session is backed by the recovery copy itself.
      if (
        !state ||
        !shouldRunSaveTick({
          saveInFlight: saveGateRef.current.busy,
          hasWorkbook: true,
          journalEmpty: journalSize(state.editJournal) === 0,
          redactionsPendingSave: unsavedCount(0) > 0,
          editingCell: editingCellRef.current,
          needsSaveAsNotUnsavedNew: Boolean(state.file.needsSaveAs) && !state.file.unsavedNew,
          isCsv: state.file.csvPath !== undefined,
          kind: 'recovery',
          restoredFromRecovery: recoveryCopyBacksSession(
            state.file.restoredFromRecovery === true,
            platform(),
          ),
          automaticRecoveryDisabled: state.file.automaticRecoveryDisabled === true,
        })
      )
        return
      void handleSaveRef.current('recovery')
    }
    const id = window.setInterval(tick, 30_000)
    return () => window.clearInterval(id)
  }, [])
  const [recoveryPrompt, setRecoveryPrompt] = useState<RecoveryPromptPayload | null>(null)
  useEffect(
    () => window.desktopApi?.onRecoveryPrompt?.((prompt) => setRecoveryPrompt(prompt)) ?? undefined,
    [],
  )
  /// Streaming-mode filter gate: the filter panel builds
  /// value counts from whatever happens to be loaded and the apply command is
  /// cancelled, so instead of a silent no-op the user gets an explicit offer
  /// to fully load the workbook first.
  const [fullLoadPrompt, setFullLoadPrompt] = useState<'ask' | 'tooLarge' | null>(null)
  const [encryptedPasswordPrompt, setEncryptedPasswordPrompt] = useState<{
    readonly failure: EncryptedPasswordFailure | null
    readonly resolve: (password: string | null) => void
  } | null>(null)
  const requestEncryptedWorkbookPassword = (
    failure: EncryptedPasswordFailure | null,
  ): Promise<string | null> =>
    new Promise((resolve) => setEncryptedPasswordPrompt({ failure, resolve }))
  const answerEncryptedWorkbookPassword = (password: string | null): void => {
    const prompt = encryptedPasswordPrompt
    setEncryptedPasswordPrompt(null)
    prompt?.resolve(password)
  }
  const [changeWorkbookPasswordOpen, setChangeWorkbookPasswordOpen] = useState(false)
  const [message, setMessage] = useState(t('appReadyInitial'))
  /// Web frame: the open failed because no workbook engine is installed
  /// (web-engine.ts); the whole window shows EngineUnavailableScreen.
  const [engineUnavailable, setEngineUnavailable] = useState<'engine' | 'too-large' | null>(null)
  // a language switch re-renders the static status texts ("Workbook fully loaded ...")
  const { lang: uiLang } = useI18n()
  useEffect(() => setMessage((prev) => retranslateStatus(prev, uiLang)), [uiLang])
  const [cellMode, setCellMode] = useState<CellMode>('ready')
  const sheetTabActions = useMemo(
    () =>
      createSheetTabActions({
        univerRef,
        lazyWorkbookRef,
        workbookLeft: () => workbookLeft(),
        notify: setMessage,
      }),
    [],
  )
  /// how far a delimited import (a .csv/.tsv opened as a workbook) is; null
  /// when no import is running
  const importProgress = useImportProgress()
  const [openingWorkbook, setOpeningWorkbook] = useState(
    () =>
      queuedWorkbookAtBoot ||
      new URLSearchParams(window.location.search).get('openingWorkbook') === '1',
  )
  const [emptyCsvNotice, setEmptyCsvNotice] = useState(false)
  const [progressivePreview, setProgressivePreview] = useState<
    'appReadOnlyIndexing' | 'appReadOnlyMetadataFailed' | null
  >(null)
  const previewLock = useRef<string | null>(null)
  const lastPreviewToast = useRef(0)
  const installingFileSkeleton = useRef(false)
  /// Zoom of the active sheet in percent, echoed by the status-bar slider.
  const [zoomPercent, setZoomPercent] = useState(100)
  const [statusBarFuncs, setStatusBarFuncs] = useState<readonly StatusBarFunc[]>(() =>
    readStatusBarFuncs(localStorage),
  )
  const statusBarFuncsRef = useRef(statusBarFuncs)
  const statusBarStatsFilterRef = useRef<StatusBarStatsFilter | null>(null)
  const toggleStatusBarStat = (func: StatusBarFunc): void => {
    const next = toggleStatusBarFunc(statusBarFuncsRef.current, func)
    statusBarFuncsRef.current = next
    setStatusBarFuncs(next)
    writeStatusBarFuncs(localStorage, next)
    statusBarStatsFilterRef.current?.refresh()
  }
  const [selectionFormat, setSelectionFormat] = useState<SelectionFormat | null>(null)
  const [formatPainterActive, setFormatPainterActive] = useState(false)
  /// A1 label of the active cell, echoed live by the Name Box. Updated from
  /// the same SelectionChanged refresh that keeps selectionFormat current.
  const [activeCellA1, setActiveCellA1] = useState('')
  /// The multi-cell selection the AI composer shows as its scope chip, or null.
  /// A resting single-cell selection carries no intent, so it gets no chip —
  /// only a range the user deliberately dragged or shift-selected does.
  const [aiScope, setAiScope] = useState<FrozenSelection | null>(null)
  const [aiSelectionAskAnchor, setAiSelectionAskAnchor] = useState<SelectionAskAnchor | null>(null)
  // the panel tells it what it shows; a run asks it once more before the loop starts
  const anyWorkbookGate = useUniworkSendGate()
  /** a permission is for the workbook on screen, also where there is no path to compare */
  const uniworkSendGate = useMemo<typeof anyWorkbookGate>(
    () => ({
      ...anyWorkbookGate,
      permit: () => {
        const given = anyWorkbookGate.permit()
        const left = workbookLeft()
        return () => {
          const now = given()
          return now === 'same' && left() ? 'changed' : now
        }
      },
    }),
    [anyWorkbookGate],
  )
  // another account signed in: the box about the selection goes with the words in it
  const aiAskDraftRef = useRef('')
  useAccountCut(() => {
    setAiSelectionAskAnchor(null)
    setAiPreset(null)
    aiAskDraftRef.current = ''
  })
  const selectionDragRef = useRef<{
    start: Point
    initialRangeKey: string | null
    dragged: boolean
    selectionChanged: boolean
  } | null>(null)
  /// The user clicked × on the scope chip: this run targets the sheet at large.
  /// Re-arms on the next selection change, so a fresh drag means a fresh scope.
  const [aiScopeDismissed, setAiScopeDismissed] = useState(false)
  /// Selection scope of the run in flight. undefined = no run owns a scope
  /// (report the live selection); null = the user dropped it. The ref is what
  /// the skill's getActiveSheetInfo reads mid-run; the state is what the chip
  /// renders from, so both are written together by setAiRunScope.
  const aiRunScopeRef = useRef<FrozenSelection | null | undefined>(undefined)
  const [aiRunScope, setAiRunScopeState] = useState<FrozenSelection | null | undefined>(undefined)
  /// `sheetId!A1` of the scope currently on the chip; the refresh compares
  /// against it so an unchanged selection never resets the dismissed flag.
  const aiScopeKeyRef = useRef<string | null>(null)
  /// Non-null while the Advanced Filter dialog is open: the column choices
  /// sampled from the active filter range's header row.
  const [advancedFilterColumns, setAdvancedFilterColumns] = useState<
    readonly AdvancedFilterColumn[] | null
  >(null)
  /// True while the Insert → Symbol dialog is open.
  const [symbolDialogOpen, setSymbolDialogOpen] = useState(false)
  const [cellsDialog, setCellsDialog] = useState<CellsMode | null>(null)
  /// Non-null while the Sort Warning is open: what goes on with its answer.
  const [sortWarning, setSortWarning] = useState<{
    readonly answer: (expand: boolean) => void
  } | null>(null)
  const [screenshotDialogOpen, setScreenshotDialogOpen] = useState(false)
  const [iconsDialogOpen, setIconsDialogOpen] = useState(false)
  const [equationDialogOpen, setEquationDialogOpen] = useState(false)
  const [recommendedCharts, setRecommendedCharts] = useState<ChartRecommendations | null>(null)
  /// The focused floating visual (chart/shape/image); charts surface a
  /// contextual Chart Design ribbon tab while selected.
  const [selectedVisual, setSelectedVisual] = useState<WorkbookVisualObject | null>(null)
  const [visualDialog, setVisualDialog] = useState<{
    kind: VisualDialogKind
    visualId: string
  } | null>(null)
  /// The picture in the Format Picture pane; the pane stays open until it is closed.
  const [picturePaneId, setPicturePaneId] = useState<string | null>(null)
  useSyncExternalStore(subscribeVisualFrames, visualFramesEpoch)
  /// Data URL of the cell picture opened in the full-size viewer, if any.
  const [viewImage, setViewImage] = useState<string | null>(null)
  const visualCommandRef = useRef<(command: string, visualId: string) => void>(() => undefined)
  const [selectedTable, setSelectedTable] = useState<SelectedTableRibbon | null>(null)
  const [tableCreatedSeq, setTableCreatedSeq] = useState(0)
  /// Chart panels (Select Data dialog / format task pane), opened from the
  /// ribbon or the chart context menu, keyed like chart edits.
  const [chartDialog, setChartDialog] = useState<{ kind: ChartDialogKind; editKey: string } | null>(
    null,
  )
  const chartElement = useSyncExternalStore(
    subscribeChartElementSelection,
    getChartElementSelection,
  )
  /// Bumped on every visual/chart edit: journal edits merge in place, so the
  /// journal size (pendingEdits) alone misses same-target re-edits and the
  /// ribbon echo would go stale.
  const [, setVisualEditTick] = useState(0)
  /// In-session slicers (persisted on save through the gateway's slicer
  /// parts; restored from the file after each open — see restoreSlicerPanels).
  const [slicers, setSlicers] = useState<readonly SlicerUiState[]>([])
  const slicersRef = useRef(slicers)
  slicersRef.current = slicers
  const [watchOpen, setWatchOpen] = useState(false)
  /// Data ▸ Filter echo: the active sheet carries an auto-filter (Excel shows
  /// the Filter button pressed while it does).
  const [filterOn, setFilterOn] = useState(false)
  const [splitActive, setSplitActive] = useState(false)
  // View ▸ Page Layout: the active sheet as printed pages over the grid
  const [pageLayoutView, setPageLayoutView] = useState(false)
  const [showRuler, setShowRuler] = useState(true)
  // Page Layout follows the sheet: a change to cells, rows or page setup lays
  // the pages out again, and the selection is outlined where it prints
  const {
    result: pageLayoutResult,
    setResult: setPageLayoutResult,
    activeCell: pageLayoutActiveCell,
    setActiveCell: setPageLayoutActiveCell,
  } = usePageLayout({
    active: pageLayoutView,
    getRuntime: () => univerRef.current,
    sheetId: activeSheetId,
    journalSize: pendingEdits,
    build: buildPageLayout,
  })
  const splitRef = useRef<SplitController | null>(null)
  const [linksOpen, setLinksOpen] = useState(false)
  const [linkStatuses, setLinkStatuses] = useState<ExternalLinkRow[]>([])
  const [linksBusy, setLinksBusy] = useState(false)
  const [linksNotice, setLinksNotice] = useState<'unsaved' | null>(null)
  // Load the workbook's links when the panel opens: the listing carries
  // identity fields only and never probes the sources on disk, so it is cheap
  // and reachability stays unknown (the panel's "—") until Update answers it.
  useEffect(() => {
    if (!linksOpen) return
    const file = lazyWorkbookRef.current?.file
    if (file === undefined || file.needsSaveAs) {
      // a never-saved workbook has no file for the sidecar to list
      setLinkStatuses([])
      setLinksNotice('unsaved')
      return
    }
    setLinksNotice(null)
    let cancelled = false
    void (async () => {
      try {
        const result = await window.desktopApi.listExternalLinks({ sessionId: file.sessionId })
        if (!cancelled) setLinkStatuses(result.links)
      } catch {
        // an unreadable workbook keeps the panel empty instead of throwing
        if (!cancelled) setLinkStatuses([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [linksOpen, workbookFile?.sessionId])
  /// Re-reads the panel's rows from the session that is open *now*: a save
  /// reopens the workbook, so the session id captured before it is gone.
  function refreshLinkStatuses(): void {
    const sessionId = lazyWorkbookRef.current?.file.sessionId
    if (sessionId === undefined) {
      setLinkStatuses([])
      return
    }
    void window.desktopApi
      .listExternalLinks({ sessionId })
      .then((fresh) => {
        if (lazyWorkbookRef.current?.file.sessionId !== sessionId) return
        setLinksNotice(null)
        setLinkStatuses(fresh.links)
      })
      .catch(() => setLinkStatuses([]))
  }
  function requireLinkOwner(file: WorkbookFile, sessionId?: string) {
    const current = lazyWorkbookRef.current?.file
    if (
      !current ||
      (sessionId && current.sessionId !== sessionId) ||
      current.path !== file.path ||
      current.needsSaveAs ||
      current.readOnly ||
      aiViewOnlyRef.current ||
      isViewOnly()
    ) {
      throw new Error(t('aiViewOnlyNotice'))
    }
    return current
  }
  const refreshingSession = useRef<string | null>(null)
  async function refreshWorkbookQuery(query: WorkbookQueriesResult[number]): Promise<string> {
    const runtime = univerRef.current
    const state = lazyWorkbookRef.current
    const { destination, refreshId } = query
    const sessionId = state?.file.sessionId
    const failed = () => new Error(t('appQueryRefreshFailed', { name: query.name }))
    const target = destination && a1RangeToTarget(destination.range, destination.sheet)
    const workbook = runtime?.univerAPI.getActiveWorkbook()
    const sheet = target && workbook?.getSheetByName(target.sheetName)
    const sheetId = sheet?.getSheetId()
    if (
      !runtime ||
      !state ||
      !sessionId ||
      !workbook ||
      !sheet ||
      !sheetId ||
      !target ||
      !refreshId ||
      !destination ||
      !window.desktopApi.refreshWorkbookConnection ||
      refreshingSession.current === sessionId
    )
      throw failed()
    const assertCurrent = () => {
      if (
        univerRef.current !== runtime ||
        lazyWorkbookRef.current !== state ||
        state.file.sessionId !== sessionId ||
        state.file.readOnly ||
        aiViewOnlyRef.current ||
        isViewOnly() ||
        !state.file.sheets.some((s) => s.id === sheetId && s.name === destination.sheet) ||
        workbook.getSheetByName(destination.sheet)?.getSheetId() !== sheetId ||
        state.editJournal.structuralOps.get(sheetId)?.length ||
        state.editJournal.tableEdits.size ||
        state.editJournal.tableAdds.length
      )
        throw failed()
    }
    assertCurrent()
    refreshingSession.current = sessionId
    setMessage(t('appQueryRefreshing', { name: query.name }))
    try {
      const table = await window.desktopApi.refreshWorkbookConnection({
        sessionId,
        connectionId: refreshId,
      })
      assertCurrent()
      if (!table.headers.length && !table.rows.length) throw failed()
      const plan = planTableRefresh(target, table, destination)
      if (plan.values.length) {
        const range = {
          startRow: plan.startRow,
          endRow: plan.startRow + plan.values.length - 1,
          startColumn: target.startColumn,
          endColumn: target.startColumn + target.width - 1,
        }
        if (
          !(await ensureLazyRangeLoaded(runtime, lazyWorkbookRef, sheet, range, setMessage, true))
        )
          throw failed()
        assertCurrent()
        if (!effectiveSheetProtection(state, sheetId)) throw failed()
        // One regular command preserves formatting and undo, and passes through
        // the same protected-cell checks as a paste into this worksheet.
        const value: Record<number, Record<number, ICellData>> = {}
        plan.values.forEach((row, i) => {
          const cells: Record<number, ICellData> = {}
          row.forEach((v, j) => {
            cells[target.startColumn + j] = {
              v,
              t: typeof v === 'number' ? CellValueType.NUMBER : CellValueType.STRING,
              f: null,
              si: null,
              p: null,
            }
          })
          value[plan.startRow + i] = cells
        })
        if (
          !(await runtime.univerAPI.executeCommand(SET_RANGE_VALUES_COMMAND, {
            unitId: workbook.getId(),
            subUnitId: sheetId,
            range,
            value,
          }))
        )
          throw failed()
      }
      const message =
        plan.droppedRows || plan.droppedColumns
          ? t('appQueryRefreshedClipped', {
              name: query.name,
              rows: table.rows.length,
              droppedRows: plan.droppedRows,
              droppedColumns: plan.droppedColumns,
            })
          : t('appQueryRefreshed', { name: query.name, rows: table.rows.length })
      setMessage(message)
      return message
    } catch {
      const err = failed()
      if (lazyWorkbookRef.current === state) setMessage(err.message)
      throw err
    } finally {
      if (refreshingSession.current === sessionId) refreshingSession.current = null
    }
  }
  /// External-link breaks/retargets the links panel queued for the next save;
  /// cleared once the save settles (see saveContext).
  /// What the links panel changed, until the save that takes it ends: for this workbook
  /// only, so neither another one nor the written file that goes on has it pending.
  const pendingLinkOpsRef = useRef<{ state: LazyWorkbookState; ops: ExternalLinkOps } | null>(null)
  const pendingLinkOps = (): ExternalLinkOps | null => {
    const pending = pendingLinkOpsRef.current
    return pending !== null && pending.state === lazyWorkbookRef.current ? pending.ops : null
  }
  /** Main hears of it before the first wait: a close asks for it from then on. */
  function setPendingLinkOps(ops: ExternalLinkOps | null): void {
    const state = lazyWorkbookRef.current
    pendingLinkOpsRef.current = ops && state ? { state, ops } : null
    if (state === null) return
    if (ops) setPendingEdits(journalSize(state.editJournal))
    else showPendingEdits(journalSize(state.editJournal))
  }
  const [watchCells, setWatchCells] = useState<readonly WatchCell[]>([])
  const [calcManual, setCalcManual] = useState(false)
  /// Non-null while the "Insert Slicer" field picker is open.
  const [slicerPicker, setSlicerPicker] = useState<SlicerPickerState | null>(null)
  /// In-session timelines (session-only: timeline parts are not persisted yet).
  const [timelines, setTimelines] = useState<readonly TimelineUiState[]>([])
  /// Non-null while the "Insert Timeline" field picker is open.
  const [timelinePicker, setTimelinePicker] = useState<TimelinePickerState | null>(null)
  /// True while slicer panels changed since the last restore (open) and the
  /// next save should persist the slicers as OOXML parts. Timelines are
  /// session-only, so they never contribute here.
  const slicersDirtyRef = useRef(false)
  // a changed slicer is all there is to save, and nothing else tells of it
  useEffect(() => {
    const state = lazyWorkbookRef.current
    if (state && slicersDirtyRef.current) setPendingEdits(journalSize(state.editJournal))
  }, [slicers, setPendingEdits])
  /// File-restored controls deleted this session: their parts and references
  /// are removed on save (nothing else may ever be listed here).
  const removedSlicerPartsRef = useRef<{ partPath: string; cachePath: string }[]>([])
  const menuActionRef = useRef<(action: MenuAction) => void>(() => {})
  /// latest ribbon command handler, for keys Univer's dispatcher hands back (Cmd+= recalculates)
  const ribbonCommandRef = useRef<(command: string) => void>(() => {})
  /// Where the user was when a save started: the post-save session swap
  /// reinstalls the workbook, and the install consumes this instead of
  /// resetting the view to the first sheet's A1.
  const viewRestoreRef = useRef<WorkbookView | null>(null)
  /// Set by a save's reopen: the next session-id change continues the same
  /// AI conversation instead of rehydrating it (which would show the live
  /// turn a second time under "Earlier conversation").
  const chatContinuesRef = useRef(false)
  /// Bumped per chat resolution; a resolution that awaited past a newer one
  /// must not write ids or history for a workbook that is no longer open.
  const chatResolveGenRef = useRef(0)
  /// Fresh handleSave for the AutoSave tick (assigned each render, like
  /// menuActionRef, so the interval closure never goes stale).
  const handleSaveRef = useRef<
    (
      mode: 'save' | 'save-as' | 'recovery',
      quiet?: boolean,
      explicitTarget?: { path: string; overwrite: boolean },
      inPlace?: boolean,
      session?: 'keep' | 'reopen',
    ) => Promise<SaveOutcome>
  >(() => Promise.resolve({ ok: false }))
  /// Latest MCP bridge handlers (assigned each render; see the install below).
  const mcpSheetHandlersRef = useRef<McpSheetHandlers | null>(null)
  const closeSaveRef = useRef<() => Promise<void>>(() => Promise.resolve())
  const commitActiveEditor = useCallback(async (): Promise<boolean> => {
    return commitActiveCellEditor(cellEditorInPlace(univerRef.current)).catch(() => false)
  }, [])
  const refreshSelectionFormatRef = useRef<() => void>(() => {})
  const refreshFilterEchoRef = useRef<() => void>(() => {})
  /// Every zoom entry point (Ctrl+wheel, the status-bar slider, the +/- buttons)
  /// goes through the one function the grid installs, so all of them keep
  /// working while a cell is being edited. It takes the percent the user sees
  /// (zoom-range.ts).
  const applyZoomRef = useRef<(percent: number) => Promise<unknown>>(() => Promise.resolve())
  const chartEditRef = useRef<(chartPath: string, edit: ChartEditData) => void>(() => {})
  const chartVectorRef = useRef<(chartPath: string, range: string) => Promise<ChartVectorRead>>(
    () => Promise.reject(new Error('Workbook not ready.')),
  )
  const shapeEditRef = useRef<(visualId: string, changes: ShapeEditChanges) => void>(() => {})
  /// A3 editing of an existing pivot: context locked when the dialog opens, used
  /// on Apply.
  const pivotEditContextRef = useRef<PivotEditContext | null>(null)
  const [pivotSelectionKey, setPivotSelectionKey] = useState<string | null>(null)
  const lazyPreviewRef = useRef<{
    sessionId: string
    sheetId: string
    plan: ChangePlan
  } | null>(null)

  /** App-scope state bundle for the extracted plan builders (plan-operations.ts). */
  function planContext(): PlanContext {
    return { adapterRef, univerRef, lazyWorkbookRef, lazyPreviewRef, setPreview, autoApplySafePlan }
  }

  /** App-scope refs/state bundle for the extracted pivot actions (pivot-actions.ts). */
  function pivotContext(): PivotActionContext {
    return {
      univerRef,
      lazyWorkbookRef,
      pivotEditContextRef,
      slicers,
      slicerPicker,
      setSlicers,
      setSlicerPicker,
      timelines,
      timelinePicker,
      setTimelines,
      setTimelinePicker,
      markSlicersChanged: () => {
        slicersDirtyRef.current = true
      },
      recordSlicerRemoval: (control) => {
        if (control.partPath === undefined || control.cachePath === undefined) return
        removedSlicerPartsRef.current.push({
          partPath: control.partPath,
          cachePath: control.cachePath,
        })
      },
      setMessage,
      setPendingEdits,
    }
  }

  /** App-scope refs/state bundle for the extracted visual-insert actions (visual-actions.ts). */
  function visualContext(): VisualActionContext {
    return {
      adapterRef,
      univerRef,
      lazyWorkbookRef,
      visualDisposablesRef,
      visualInstallTimerRef,
      chartEditRef,
      chartVectorRef,
      shapeEditRef,
      setMessage,
      setRevision,
      setPreview,
      setPendingEdits,
      pivotContext,
      queueDemoVisualInstall,
      refreshLazyVisuals,
      refreshCellImages,
      working: whileWorking,
      workbookLeft,
    }
  }

  /** App-scope refs/state bundle for the extracted data-tool actions (data-tools-actions.ts). */
  function dataToolsContext(): DataToolsContext {
    return { univerRef, lazyWorkbookRef, setMessage, setPendingEdits, setAdvancedFilterColumns }
  }

  function tableDesignContext(): TableDesignContext {
    return {
      working: whileWorking,
      univerRef,
      lazyWorkbookRef,
      setMessage,
      setPendingEdits,
      refreshSelection: () => refreshSelectionFormatRef.current(),
      onTableCreated: () => setTableCreatedSeq((seq) => seq + 1),
    }
  }

  function requestVisualInstall(): void {
    const runtime = univerRef.current
    if (!runtime) return
    queueVisualInstall(
      runtime,
      lazyWorkbookRef,
      visualDisposablesRef,
      visualInstallTimerRef,
      chartEditRef,
      chartVectorRef,
      shapeEditRef,
    )
  }

  function pageLayoutContext(): PageLayoutContext {
    return {
      univerRef,
      lazyWorkbookRef,
      setMessage,
      setPendingEdits,
      refreshPageBreakPreview,
      requestVisualInstall,
      runOps: runUiOps,
    }
  }

  // Headless export mode (--headless-export): this renderer lives in a hidden
  // window whose only job is to run the ribbon's own PDF export against a path
  // the CLI chose, then report back so the main process can quit.
  const headlessExportStartedRef = useRef(false)
  useEffect(() => {
    if (headlessExportStartedRef.current) return
    headlessExportStartedRef.current = true
    void (async () => {
      const outPath = (await window.desktopApi?.consumeHeadlessExport?.()) ?? null
      if (!outPath) return
      const report = await runHeadlessRendererExport(
        outPath,
        async () => {
          await pollUntilReady(() => lazyWorkbookRef.current !== null, 'no workbook opened', {
            timeoutMs: 300_000,
          })
          // The PDF layout needs every cell in the grid. Workbooks small enough
          // for formula mode preload themselves; a larger one waits for the
          // user's "Full Load" click, which headless has to make itself.
          await pollUntilReady(
            () => {
              const state = lazyWorkbookRef.current
              if (!state) return false
              if (state.flags.preloadComplete) return true
              const runtime = univerRef.current
              if (runtime && !state.flags.preloadRunning) {
                void startFullLoad(runtime, lazyWorkbookRef, setMessage)
              }
              return false
            },
            'workbook never finished loading',
            { timeoutMs: 540_000, pollMs: 500 },
          )
        },
        (target) => handleExportPdfImpl(pageLayoutContext(), target),
      )
      window.desktopApi?.headlessExportDone?.(report)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per renderer; reads the latest state through refs
  }, [])

  function reportFullLoadGate(
    verdict: Exclude<ReorderGateVerdict, 'allow'>,
    tooLarge: string,
  ): void {
    if (verdict === 'offerFullLoad') setFullLoadPrompt('ask')
    else if (verdict === 'loading') {
      setMessage(t('appFullLoadRunning'))
      showToast(t('appFullLoadRunning'), 'info')
    } else {
      const message =
        verdict === 'workbookTooLarge'
          ? tooLarge
          : t(verdict === 'valueModeFormulas' ? 'appSortValueModeFormulas' : 'appSortRangeTooLarge')
      setMessage(message)
      showToast(message, 'info')
    }
  }

  function csvExportContext(): CsvExportContext {
    return {
      univerRef,
      lazyWorkbookRef,
      setMessage,
      reportFullLoadGate,
      requestSaveAs: () => handleSaveRef.current('save-as'),
    }
  }

  function saveContext(): SaveContext {
    return {
      univerRef,
      lazyWorkbookRef,
      setMessage,
      openLazyWorkbook,
      setPendingEdits,
      showPending: showPendingEdits,
      readCells: (addresses, sheetId) => readCellsImpl(readContext(), addresses, sheetId),
      // null until the file's own part has been read: an empty array means
      // "clear the part" to the gateway, and a save that lands before the read
      // would wipe the withheld-cell marks the file already carries.
      redactionStates: () => marksRef.current.forSave(),
      marksBlockSave: () => (marksRef.current.blocksSave ? t('redactSaveBlocked') : null),
      redactionsPending: () => marksRef.current.pending(),
      slicerState: slicerSaveState,
      externalLinkOps: pendingLinkOps,
      untilIdle: () => untilIdle(),
      keepWorkbook: setWorkbookFile,
      stashViewRestore: (view) => {
        viewRestoreRef.current = view
      },
    }
  }

  /** No cell is being typed in and no change is on its way; false when that takes too long. */
  async function untilIdle(busy = () => isCellEditing() || workRunningRef.current > 0) {
    const left = workbookLeft()
    for (let waited = 0; waited < 10_000 && !left(); waited += 100) {
      if (!busy()) return true
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return left()
  }

  /** What was chosen in a dialog came back after its workbook had gone. */
  function notChangedElsewhere(): void {
    setMessage(t('appOtherWorkbookNow'))
    showToast(t('appOtherWorkbookNow'), 'error')
  }

  function askSortExpansion(answer: (expand: boolean) => void): void {
    const left = workbookLeft()
    setSortWarning({ answer: (expand) => (left() ? notChangedElsewhere() : answer(expand)) })
  }

  /** The count where no edit changed it. */
  function showPendingEdits(edits: number): void {
    setPendingEditCount(unsavedCount(edits))
    tellPendingEdits()
  }

  /** What is unsaved, for main's close question. */
  function tellPendingEdits(): void {
    const state = lazyWorkbookRef.current
    window.desktopApi?.notifyPendingEdits?.(
      pendingEditsForClose(unsavedCount(state ? journalSize(state.editJournal) : 0), workBegun()),
      editRevisionRef.current,
    )
  }

  /** Runs a change that reaches the journal only after a wait: a save and a close wait for it. */
  async function whileWorking<T>(work: () => Promise<T>): Promise<T> {
    const left = workbookLeft()
    workRunningRef.current += 1
    editRevisionRef.current += 1
    tellPendingEdits()
    try {
      return await work()
    } finally {
      // the work of a workbook that was left went with it
      if (!left()) {
        workRunningRef.current -= 1
        tellPendingEdits()
      }
    }
  }

  function slicerSaveState(): ReturnType<NonNullable<SaveContext['slicerState']>> {
    // Only a session that changed its slicers rides them on the save:
    // untouched panels keep their parts byte-identical (raw-copied), and
    // a file without slicers never gains any.
    if (!slicersDirtyRef.current) return null
    const slicers = slicersRef.current
    if (slicers.length === 0 && removedSlicerPartsRef.current.length === 0) {
      return null
    }
    return {
      slicers: slicers.map((slicer) => ({
        sheetId: slicer.sheetId,
        pivotPath: slicer.pivotPath,
        sourceName: slicer.fieldName,
        caption: slicer.caption ?? slicer.fieldName,
        ...(slicer.name === undefined ? {} : { name: slicer.name }),
        ...(slicer.partPath === undefined ? {} : { partPath: slicer.partPath }),
        ...(slicer.cachePath === undefined ? {} : { cachePath: slicer.cachePath }),
        ...(slicer.cacheName === undefined ? {} : { cacheName: slicer.cacheName }),
        items: slicer.members.map((member) => ({
          x: member.x,
          selected: slicer.selected.includes(member.member),
        })),
      })),
      removals: removedSlicerPartsRef.current.map((removal) => ({ ...removal })),
    }
  }

  function refreshCellImages(): void {
    cellPicturesChanged()
    const runtime = univerRef.current
    if (runtime) {
      queueSparklineInstall(runtime, lazyWorkbookRef, sparklineDisposablesRef, sparklineTimerRef)
    }
  }

  function visualSyncContext(): VisualSyncContext {
    return {
      adapterRef,
      univerRef,
      lazyWorkbookRef,
      chartSyncRef,
      setMessage,
      refreshLazyVisuals,
      refreshDemoVisuals,
    }
  }

  function visualArrangeContext(): VisualArrangeContext {
    return {
      univerRef,
      lazyWorkbookRef,
      shapeEditRef,
      setMessage,
      refreshLazyVisuals,
      setPendingEdits,
      openDialog: (kind, visualId) => setVisualDialog({ kind, visualId }),
      resyncChart: (state, editKey) => queueChartRefResync(visualSyncContext(), state, editKey),
      refreshCellImages,
      viewImage: setViewImage,
      openPicturePane: setPicturePaneId,
      working: whileWorking,
    }
  }
  visualCommandRef.current = (command, visualId) =>
    handleVisualCommand(visualArrangeContext(), command, visualId)

  function proposeOperations(
    operations: readonly WorkbookOperation[],
    summary: string,
  ): { ok: true; plan: ChangePlan } | { ok: false; error: string } {
    return proposeOperationsImpl(planContext(), operations, summary)
  }

  function runDeterministicPlan(instruction: string): { text: string; isError?: boolean } {
    return runDeterministicPlanImpl(planContext(), instruction)
  }

  // ---- AI: real LLM agent (falls back to the deterministic planner above
  // while UniWork AI is not offered — see isAgentConfigured/handleSend) ----
  const [aiSettings, setAiSettingsState] = useState<AiSettings | null>(null)
  const aiSettingsRef = useRef<AiSettings | null>(null)
  aiSettingsRef.current = aiSettings
  /// until the first read answers, a question that is to run waits
  const [aiSettingsReading, setAiSettingsReading] = useState(true)

  /** UniWork cloud sign-in state for the cloud-tools gate (signed in to UniWork + plan includes cloud AI) */
  const { loggedInRef: gskLoggedInRef, refresh: refreshGskStatus } = useCloudSignedIn(() =>
    window.desktopApi?.aiGskStatus(),
  )
  const [aiBusy, setAiBusy] = useState(false)
  /** ask_clarification card waiting for the user; its resolver unblocks the tool */
  const [aiClarify, setAiClarify] = useState<readonly ClarifyQuestion[] | null>(null)
  const clarifyResolverRef = useRef<
    ((result: { answers: string; cancelled?: boolean }) => void) | null
  >(null)
  /** answer or dismiss the pending card (skip, stop, new chat, unmount: cancelled) */
  const settleClarify = (result: { answers: string; cancelled?: boolean }): void => {
    const resolve = clarifyResolverRef.current
    clarifyResolverRef.current = null
    setAiClarify(null)
    resolve?.(result)
  }
  useEffect(
    () => () => {
      clarifyResolverRef.current?.({ answers: '', cancelled: true })
      clarifyResolverRef.current = null
    },
    [],
  )
  // Display history survives restarts via localStorage; the AgentLoop's model
  // context does not, so restored turns are read-only transcript.
  const [chat, setChat] = useState<readonly AiChatMessage[]>([])
  /** History loaded from project-store (read-only transcript, not fed to the model) */
  const [historicChat, setHistoricChat] = useState<readonly AiChatMessage[]>([])
  // ── Chat attachments (same structure as docs/slides: text types go through the
  // read_attachment tool, images go multimodal) ──
  const [attachments, setAttachments] = useState<readonly AttachmentMeta[]>([])
  const [attachNotice, setAttachNotice] = useTimedNotice()
  // New chat, or another account: what an older conversation started or read must not land in it
  const chatGenerationRef = useRef(0)
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  /** Attachments consumed by earlier sends this session: sending clears the composer, but the
      files skill must keep reading them mid-run and in follow-up turns. Deduped by path. */
  const sentAttachmentsRef = useRef<readonly AttachmentMeta[]>([])
  /** the files of the turns that started, which is what Mind may read */
  const sentFiles = (): AttachmentMeta[] => [...sentAttachmentsRef.current]
  /** attachments of the message the running (or last) run was started with */
  const runAttachmentsRef = useRef<readonly AttachmentMeta[]>([])
  /** image URLs the AI may insert this run: image_search / generate_image results and the run's image
   * attachments; any other URL is refused */
  /** what `useSheetsMind` answers for the panel: undefined while this frame has the earlier one */
  const mindPanelRef = useRef<unknown>(undefined)
  const imageUrlsRef = useRef(
    mindImageUrls(
      createImageUrlRegistry({
        enforce: () => true,
        attachments: () =>
          runAttachmentsRef.current
            .filter((a) => ATTACHMENT_IMAGE_EXTS.has(a.ext))
            .map((a) => a.path),
      }),
      () => mindPanelRef.current,
    ),
  )
  /** Synchronous re-entrancy guard between runAgent trigger and loop.run
   * (loop.busy is still false while attachment images load asynchronously) */
  const runStartingRef = useRef(false)
  /** The shell can repeat its queued-open nudge while the renderer starts.
   * Only one picker/open request may own the workbook session at a time. */
  const workbookOpeningRef = useRef(false)
  // the opening screen is bounded: a stalled open turns into a failure notice with Retry
  const [openStalled, setOpenStalled] = useState(false)
  const openingWorkbookRef = useRef(openingWorkbook)
  openingWorkbookRef.current = openingWorkbook
  const openStallTimer = useMemo(() => createOpenStallTimer(() => setOpenStalled(true)), [])
  // Waiting on the user's workbook password or an active delimited-import
  // progress card is not a stalled open: the timer pauses while either is
  // shown and restarts with a fresh bound afterwards.
  const awaitingEncryptedPassword = encryptedPasswordPrompt !== null
  const importingDelimited = importProgress !== null
  useEffect(() => {
    if (
      shouldRunOpenStallTimer({
        openingWorkbook,
        awaitingEncryptedPassword,
        importingDelimited,
      })
    ) {
      openStallTimer.start()
      return openStallTimer.done
    }
    setOpenStalled(false)
    return undefined
  }, [openingWorkbook, awaitingEncryptedPassword, importingDelimited, openStallTimer])
  /// Retry: queue the tab's workbook again and start the tab over (a stalled
  /// open may never settle, so its pending state is not reused)
  const retryWorkbookOpen = (): void => {
    void (window.desktopApi?.requeueWorkbook?.() ?? Promise.resolve(false))
      .catch(() => false)
      .then((queued) => {
        if (queued) {
          window.location.reload()
          return
        }
        setOpeningWorkbook(false)
        setMessage(t('appOpenFailed'))
      })
  }
  /** The user stopped the delimited import rather than the file selection:
   *  the open ends with nothing opened, but it is not a failed open. */
  const importCancelledRef = useRef(false)
  /** the workbook on screen */
  const chatWorkbookRef = useRef<WorkbookLabel>(0)
  /** Current session's projectId/chatId (resolved when the workbook opens) */
  const chatRefIdsRef = useRef<ChatIds | null>(null)
  /** from a save that swaps the session until the chat of its workbook is found, which may take
   * another save. Messages wait meanwhile, as one written to the draft after its move began would
   * stay behind */
  const chatMovingRef = useRef<Promise<ChatIds | null> | null>(null)
  const chatWaitingRef = useRef<ChatWrite[]>([])

  // File renamed externally (in the shell Home list) → sync the title-bar file
  // name (the save path is synced by the main process)
  useEffect(
    () =>
      window.desktopApi?.onWorkbookRenamed?.((newName) => {
        setWorkbookFile((prev) => (prev ? { ...prev, name: newName } : prev))
      }) ?? (() => undefined),
    [],
  )
  // EL-1(b) VEL-2: the edit lock makes readOnly change while the workbook stays
  // open; re-query main and flip viewOnlyLock without touching pending edits.
  useEffect(
    () =>
      watchSheetsUniworkState({
        api: window.desktopApi as SheetsUniworkSeam | undefined,
        getFile: () => lazyWorkbookRef.current?.file ?? null,
        setFile: (next) => {
          if (lazyWorkbookRef.current) lazyWorkbookRef.current.file = next
          setWorkbookFile(next)
        },
        getWorkbook: () => univerRef.current?.univerAPI.getActiveWorkbook() ?? null,
        lock: viewOnlyLock,
        webViewOnly: isViewOnly(),
      }),
    [],
  )

  // The sidecar process died, so every session id this tab holds is unknown
  // to the replacement. Record the crash: the next range read re-opens the
  // workbook through the normal open path and adopts a live session. Only an
  // actual process death reaches here — a session the app closed or swapped
  // on purpose is not a crash and must not re-open anything.
  useEffect(
    () =>
      window.desktopApi?.onSidecarCrashed?.(() => {
        noteSidecarCrash()
      }) ?? (() => undefined),
    [],
  )

  useEffect(() => {
    setVisualSelectionListener({
      select: (visual) =>
        setSelectedVisual((current) => (current?.id === visual.id ? current : visual)),
      deselect: () => setSelectedVisual(null),
    })
    setChartDialogListener((editKey, dialog) => setChartDialog({ kind: dialog, editKey }))
    setVisualCommandListener((command, visualId) => visualCommandRef.current(command, visualId))
    return () => {
      setVisualSelectionListener(null)
      setChartDialogListener(null)
      setVisualCommandListener(null)
    }
  }, [])

  // The picture pane goes with the selection to another picture, and gives way to other objects.
  useEffect(() => {
    if (!selectedVisual) return
    setPicturePaneId((open) =>
      open === null || selectedVisual.kind !== 'image' ? null : selectedVisual.id,
    )
  }, [selectedVisual])

  // The format pane follows the chart selection; deselecting closes it.
  useEffect(() => {
    if (!selectedVisual) setChartDialog(null)
  }, [selectedVisual])

  // ── One-time migration: import legacy localStorage history into project-store ──
  useEffect(() => {
    const api = (window as Window & { projectApi?: typeof window.projectApi }).projectApi
    if (!api) return
    const raw = localStorage.getItem(CHAT_STORAGE_KEY)
    if (!raw) return
    try {
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed) || parsed.length === 0) {
        localStorage.removeItem(CHAT_STORAGE_KEY)
        return
      }
      const msgs = parsed.filter(
        (
          e,
        ): e is {
          role: 'user' | 'assistant'
          text: string
          tools?: Array<{ summary: string; isError?: boolean }>
        } =>
          !!e &&
          typeof e === 'object' &&
          ((e as { role: string }).role === 'user' ||
            (e as { role: string }).role === 'assistant') &&
          typeof (e as { text: string }).text === 'string',
      )
      if (msgs.length === 0) {
        localStorage.removeItem(CHAT_STORAGE_KEY)
        return
      }
      // Get the default project's chatId (unsaved-0 marks the file-less default chat)
      const tempChatId = 'unsaved-legacy'
      void api
        .resolveChat({ filePath: null, tempChatId })
        .then(async (ids) => {
          for (const m of msgs) {
            const appendArgs: Parameters<typeof api.appendChat>[0] = {
              projectId: ids.projectId,
              chatId: ids.chatId,
              role: m.role,
              text: m.text,
            }
            if (m.tools && m.tools.length > 0) {
              appendArgs.tools = m.tools.map((t) => ({
                name: '',
                summary: t.summary,
                isError: !!t.isError,
              }))
            }
            await api.appendChat(appendArgs)
          }
          localStorage.removeItem(CHAT_STORAGE_KEY)
        })
        .catch(() => {
          // A failed migration doesn't affect normal use; retried on next launch
        })
    } catch {
      localStorage.removeItem(CHAT_STORAGE_KEY)
    }
  }, [])

  // ── project-store: resolve chatId and load history when a workbook opens ──
  useEffect(() => {
    const api = (window as Window & { projectApi?: typeof window.projectApi }).projectApi
    if (!api) return
    const continues = chatContinuesRef.current
    chatContinuesRef.current = false
    const previous = chatMovingRef.current ?? Promise.resolve(chatRefIdsRef.current)
    const generation = ++chatResolveGenRef.current
    const stale = () => chatResolveGenRef.current !== generation
    const conversation = chatGenerationRef.current
    // Reset (new workbook or new session)
    chatRefIdsRef.current = null
    chatMovingRef.current = null
    if (!continues) {
      setHistoricChat([])
      // answered clarification receipts belong to the workbook they were given for
      setChat(withoutReceipts)
    }
    const tempChatId = `unsaved-${Date.now()}`
    const sessionId = workbookFile?.sessionId
    const workbook = workbookFile?.path ?? (continues ? chatWorkbookRef.current : generation)
    chatWorkbookRef.current = workbook
    const resolveArgs: Parameters<typeof api.resolveChat>[0] = { filePath: null, tempChatId }
    if (sessionId !== undefined) resolveArgs.sessionId = sessionId
    if (continues) {
      // A save swapped the sidecar session under the same conversation:
      // the panel already shows every turn, so only re-point persistence.
      // A draft that just hit disk carries its unsaved-* transcript along.
      const moving = previous.then(async (from) => {
        try {
          const ids = await api.resolveChat(resolveArgs)
          const to =
            from &&
            from.chatId !== ids.chatId &&
            from.chatId.startsWith('unsaved-') &&
            chatGoesOnIn(from, workbook)
              ? await api.rebindChat({
                  projectId: from.projectId,
                  tempChatId: from.chatId,
                  ...(sessionId !== undefined ? { sessionId } : { newChatId: ids.chatId }),
                })
              : ids
          return { ...to, workbook }
        } catch {
          // the chat before is still right for the same workbook, and for a draft it was saved from
          return from && chatGoesOnIn(from, workbook) ? { ...from, workbook } : null
        }
      })
      chatMovingRef.current = moving
      void moving.then((ids) => {
        if (ids) writeWaiting(ids)
        if (stale() || !ids) return
        chatRefIdsRef.current = ids
        chatMovingRef.current = null
      })
      return
    }
    void api
      .resolveChat(resolveArgs)
      .then(async (found) => {
        const ids = { ...found, workbook }
        // before the chat is read: what waited is not on screen any more
        writeWaiting(ids)
        if (stale()) return
        chatRefIdsRef.current = ids
        const msgs = await api.loadChat({
          projectId: ids.projectId,
          chatId: ids.chatId,
          limit: 200,
        })
        if (stale() || chatGenerationRef.current !== conversation || msgs.length === 0) return
        // restored history lands above the live turn: its receipts are view-only, drop them
        setChat(withoutReceipts)
        setHistoricChat(
          msgs.map((m) => ({
            role: m.role,
            text: m.text,
            tools:
              m.tools?.map((t) => ({
                summary: t.summary,
                isError: !!t.isError,
                ...(t.name ? { name: t.name } : {}),
                ...(t.output ? { output: t.output.slice(0, 2000) } : {}),
              })) ?? [],
            // stored metadata only: no thumbnail read for history, the chips render name/size
            ...(m.attachments && m.attachments.length > 0
              ? {
                  attachments: m.attachments
                    .filter((a) => a.path)
                    .map((a) => ({
                      name: a.name,
                      path: a.path ?? '',
                      ext: a.ext ?? '',
                      sizeBytes: a.sizeBytes ?? 0,
                    })),
                }
              : {}),
            ...(m.scope ? { scope: m.scope } : {}),
          })),
        )
        // Restore model context: follow-ups after reopening the file continue the
        // previous conversation (only when the loop is idle and has no history)
        agentLoopRef.current?.restore(
          uniworkSendGate.conversation.restored(msgs).map((m) => ({ role: m.role, text: m.text })),
        )
      })
      .catch(() => {
        /* silent */
      })
  }, [workbookFile?.sessionId, uniworkSendGate.conversation])

  // G8-02: new threads carry the author main resolves for the open workbook
  // session (the signed-in UniWork display name for a bound document, else the
  // neutral constant) — never the OS account name. Re-asked when the session
  // changes (open, Save As, reopen) and when the signed-in account changes; only
  // the latest answer is kept.
  const commentAuthorSessionId = workbookFile?.sessionId
  const commentAuthorFilePath = workbookFile?.path
  useEffect(() => {
    const sessionId = (): string | undefined => {
      // A sidecar crash recovery swaps the session under the same file without
      // a re-render; the live state then names the session main still holds.
      const live = lazyWorkbookRef.current?.file
      return live?.path !== undefined && live.path === commentAuthorFilePath
        ? live.sessionId
        : commentAuthorSessionId
    }
    return followCommentAuthor(
      () => window.desktopApi?.getUserDisplayName?.(sessionId()) ?? Promise.resolve(''),
      window.desktopApi?.onCommentAuthorChanged,
      (name) => threadStore.setAuthor(name),
    )
  }, [commentAuthorSessionId, commentAuthorFilePath])

  const persistChatMessage = (
    role: 'user' | 'assistant',
    text: string,
    tools?: Array<{
      name?: string
      summary: string
      isError?: boolean
      input?: string
      output?: string
    }>,
    attachments?: readonly AttachmentMeta[],
    scope?: AiScopeQuoteData,
  ): ChatWrite | undefined => {
    // Right after a workbook opens the chat refs resolve asynchronously, and a
    // send in that window is dropped.
    const ids = chatRefIdsRef.current
    const api = (window as Window & { projectApi?: typeof window.projectApi }).projectApi
    if ((!ids && !chatMovingRef.current) || !api) return undefined
    const message: ChatWrite['message'] = {
      role,
      text,
      ...(tools && tools.length > 0
        ? { tools: tools.map((t) => ({ ...t, name: t.name ?? '' })) }
        : {}),
      ...(attachments && attachments.length > 0
        ? {
            attachments: attachments.map((a) => ({
              name: a.name,
              path: a.path,
              ext: a.ext,
              sizeBytes: a.sizeBytes,
            })),
          }
        : {}),
      ...(scope ? { scope } : {}),
      ...uniworkSendGate.conversation.sign(role),
    }
    const write: ChatWrite = { workbook: chatWorkbookRef.current, message, issued: false }
    if (ids) writeChatMessage(ids, write)
    else chatWaitingRef.current.push(write)
    return write
  }

  /** the chat of a workbook was found: what waited for it goes in before any newer message */
  const writeWaiting = (ids: ChatIds): void => {
    const waiting = chatWaitingRef.current
    chatWaitingRef.current = waiting.filter((write) => write.workbook !== ids.workbook)
    for (const write of waiting) if (write.workbook === ids.workbook) writeChatMessage(ids, write)
  }

  /** its write was sent, or waits for the chat of the workbook on screen */
  const isPersisted = (write: ChatWrite | undefined): write is ChatWrite =>
    !!write &&
    (write.issued ||
      (write.workbook === chatWorkbookRef.current && chatWaitingRef.current.includes(write)))

  function appendChat(entry: AiChatMessage): void {
    setChat((previous) => [...previous, entry])
  }

  function patchLastAssistant(patch: (entry: AiChatMessage) => AiChatMessage): void {
    setChat((previous) => {
      const index = previous.length - 1
      const last = previous[index]
      if (!last || last.role !== 'assistant') return previous
      const next = previous.slice()
      next[index] = patch(last)
      return next
    })
  }

  /** Tool activity for the whole run (args/output included, accumulated across
   * turns) — for full transcript persistence */
  const runToolsRef = useRef<
    Array<{ name: string; summary: string; isError?: boolean; input?: string; output?: string }>
  >([])
  /** tokens billed so far in the in-flight run (summed across turns) */
  const runUsageRef = useRef<AiTokenUsageView | undefined>(undefined)
  /** tokens billed across the session (the composer chip) */
  const [sessionUsage, setSessionUsage] = useState<AiTokenUsageView | undefined>(undefined)
  /** AI plans apply asynchronously after propose_operations returns. Run
   * completion waits for these before doing the run's single auto-save. */
  const aiApplyPromisesRef = useRef<Promise<boolean>[]>([])
  /** true once any tool of the run mutated the workbook */
  const runMutatedRef = useRef(false)
  /** cells and ranges the in-flight run wrote: the footprint shown on its message (reset per run) */
  const runWriteLedgerRef = useRef(createRunWriteLedger())
  /** UniWork AI notices of the run (a Retry-After wait, a restart, a boundary, dropped calls, off) folded into
   * the one text of the assistant message (the chat message here has no note fields), plus the run's
   * last streamed text for the fallback reply */
  const runNoticesRef = useRef(createRunNotices())
  const runSkillsRef = useRef<PreparedSkillMessage | null>(null)
  /** the question of the running turn: a restarted conversation puts it back in the composer */
  const runQuestionRef = useRef('')
  /** the send whose files are still read; Stop and New chat end it, and what it read is for nobody */
  const preparingRef = useRef<{ readonly end: () => void } | null>(null)
  const sendGenerationRef = useRef(0)

  const sheetsSkillRef = useRef<AgentSkill | null>(null)
  function sheetsSkill(): AgentSkill {
    return (sheetsSkillRef.current ??= composeSheetsSkill())
  }

  function composeSheetsSkill(): AgentSkill {
    return composeSkills(
      'sheets+files',
      '',
      [
        createWorkbookSkill(sheetsSkillDeps()),
        gateSkill(createFilesSkill(sentFiles), () => cap('attachments')),
        // the web frame offers only what the host grants (ai/skill-gate.ts): no workbook merge
        // (C11), web search / image search / generation per grant
        gateSkill(
          createMergeSkill({
            getAttachments: sentFiles,
            mergePaths: mergePathsWithUndo((paths) => {
              const runtime = univerRef.current
              if (!runtime) throw new Error(t('appMergeWorkbooksFailed'))
              if (redactionIndexRef.current.closed) throw new Error(t('redactPlacesUnknownForMind'))
              const left = workbookLeft()
              return mergeAttachedWorkbooks({ runtime, lazyWorkbookRef, setMessage, left }, paths)
            }, patchLastAssistant),
          }),
          () => cap('mergeWorkbooks'),
        ),
        gateSkill(createSearchSkill(), () => cap('webSearch')),
        createImageSkill(
          () =>
            cap('imageGeneration') &&
            imageGenerationAvailable(aiSettingsRef.current, gskLoggedInRef.current),
          () => cap('imageSearch'),
          imageUrlsRef.current,
        ),
      ].map((skill) => restrictToReading(skill, () => aiViewOnlyRef.current)),
    )
  }

  const agentLoopRef = useRef<AgentLoop | null>(null)
  /** what a workbook's Mind is known by: a rename keeps it; null where there is none */
  const documentKey = (path: string | undefined): string | null => {
    const key = path === undefined ? null : window.desktopApi.mindKey?.(path)
    return typeof key === 'string' ? key : null
  }
  // web frames whose host grants it run the document's Mind in the AI dock instead of this loop
  const mind = useSheetsMind({
    skill: sheetsSkill,
    prompt,
    setPrompt,
    documentName: workbookFile?.name ?? '',
    path: workbookFile?.path,
    host: {
      undoSteps: () => undoStackItems(univerRef.current),
      redoSteps: () => redoStackItems(univerRef.current),
      watchHistory: (listener) => {
        const watched = univerRef.current?.univerAPI.onCommandExecuted((command) => {
          if (command.id === UndoCommand.id || command.id === RedoCommand.id) listener()
        })
        return () => watched?.dispose()
      },
      undo: async (steps) => {
        const api = univerRef.current?.univerAPI
        if (!api) throw new Error('the workbook is closed')
        for (let step = 0; step < steps; step += 1) await api.undo()
      },
      preview: (call) =>
        previewCall(
          call,
          {
            ...sheetsSkillDeps(),
            proposeOperations: (operations, summary) =>
              proposeOperationsImpl(
                {
                  ...planContext(),
                  setPreview: () => {},
                  lazyPreviewRef: { current: null },
                  autoApplySafePlan: async () => ({ ok: false, reason: 'preview' }),
                },
                operations,
                summary,
              ),
          },
          t,
        ),
      revision: () => `${editRevisionRef.current}:${undoStackDepth(univerRef.current)}`,
      ready: async () => {
        while (openingWorkbookRef.current) await new Promise((done) => setTimeout(done, 200))
      },
      runStarted: () => {
        setAiRunScope(aiScopeDismissed ? null : aiScope)
        aiApplyPromisesRef.current = []
        runWriteLedgerRef.current.reset()
        mind.wrote(null)
        setAiBusy(true)
      },
      runEnded: () => {
        settleClarify({ answers: '', cancelled: true })
        setAiRunScope(undefined)
        void autoSaveCompletedAiRun().finally(() => setAiBusy(false))
      },
      wrote: (write) => mind.wrote(runWriteLedgerRef.current.record(write)),
    },
  })
  mindPanelRef.current = mind.panel
  if (!agentLoopRef.current) {
    agentLoopRef.current = new AgentLoop({
      transport: createElectronTransport(() => aiSettingsRef.current!),
      systemSuffix: aiLangDirective,
      skill: sheetsSkill(),
      events: {
        onText: (text) => {
          // Status bar (and the ribbon-row status span) show a short state only;
          // the full streamed prose lives in the chat panel (web: not echoed at all).
          if (cap('statusEcho')) setMessage(t('appAiThinking'))
          // When the model retries successfully and keeps streaming after a
          // mid-run failure (e.g. one apply error), clear the error flag —
          // otherwise the whole successful message stays rendered in red.
          patchLastAssistant((entry) => ({
            ...entry,
            text: runNoticesRef.current.text(text),
            status: runNoticesRef.current.announcement(),
            isError: false,
          }))
        },
        // module-level getLang: the loop is created once, a render closure would go stale
        onNotice: (notice) => {
          // the question was not sent: it goes back into the composer for the user to send again
          if (notice.kind === 'conversation-restarted') {
            runSkillsRef.current?.restore()
            setPrompt((current) => current || runQuestionRef.current)
          }
          const shown = runNoticesRef.current.notice(
            notice,
            (key, params) => aiUniworkText(getLang(), key, params),
            'Sheets',
          )
          if (shown !== null)
            patchLastAssistant((entry) => ({
              ...entry,
              text: shown,
              isError: false,
              status: runNoticesRef.current.announcement(),
              // the chip reads the calls the server dropped, the text only carries their lines
              droppedToolCalls: runNoticesRef.current.droppedCalls(),
            }))
        },
        onTurnReset: () => {
          const shown = runNoticesRef.current.reset()
          patchLastAssistant((entry) => ({
            ...entry,
            text: shown,
            status: runNoticesRef.current.announcement(),
          }))
        },
        onToolStart: (call) => {
          // Live "running" chip: replaced in place by onToolExecuted
          patchLastAssistant((entry) => ({
            ...entry,
            tools: [
              ...entry.tools,
              {
                summary: call.name.replace(/[_-]+/g, ' '),
                isError: false,
                name: call.name,
                running: true,
              },
            ],
          }))
        },
        onToolExecuted: ({ call, execution }) => {
          if (execution.mutated) runMutatedRef.current = true
          attachRunFootprint(runWriteLedgerRef.current, execution, patchLastAssistant)
          const input = safeJsonInput(call.input)
          const output = execution.output
            ? execution.output.slice(0, PERSIST_TOOL_FIELD_MAX)
            : undefined
          runToolsRef.current.push({
            name: call.name,
            summary: execution.summary,
            isError: !!execution.isError,
            ...(input !== undefined ? { input } : {}),
            ...(output !== undefined ? { output } : {}),
          })
          patchLastAssistant((entry) => {
            // Swap out the running placeholder pushed by onToolStart (parse-fail calls have none)
            const tools = [...entry.tools]
            if (tools.at(-1)?.running) tools.pop()
            return {
              ...entry,
              tools: [
                ...tools,
                {
                  summary: execution.summary,
                  isError: !!execution.isError,
                  name: call.name,
                  ...(execution.output ? { output: execution.output.slice(0, 2000) } : {}),
                },
              ],
            }
          })
        },
        onUsage: (usage) => {
          runUsageRef.current = addTokenUsage(runUsageRef.current, usage)
          setSessionUsage((prev) => addTokenUsage(prev, usage))
          patchLastAssistant((entry) => ({ ...entry, usage: runUsageRef.current }))
        },
        onDone: ({ text, cancelled, turnLimit, truncated }) => {
          // Prefer tool summaries when the model finished via tools with no prose
          // (agent-core fills history with COMPLETED_VIA_TOOLS_TEXT so follow-ups
          // stay provider-safe; the UI can show the real work that ran).
          const toolSummaries = (() => {
            const lines: string[] = []
            const seen = new Set<string>()
            for (const tool of runToolsRef.current) {
              if (!tool.summary || tool.isError || seen.has(tool.summary)) continue
              seen.add(tool.summary)
              lines.push(tool.summary)
              if (lines.length >= 8) break
            }
            return lines.join('\n')
          })()
          const { display, persisted: finalText } = runNoticesRef.current.finish({
            text,
            cancelled,
            turnLimit: !!turnLimit,
            truncated: !!truncated,
            toolSummaries,
            mutated: runMutatedRef.current,
            copy: {
              stopped: t('appAiStopped'),
              noSummary: t('appAiNoSummary'),
              noAction: t('appAiNoAction'),
              turnLimit: t('appAiTurnLimit'),
              truncated: t('appAiTruncatedNote'),
            },
          })
          if (cap('statusEcho')) setMessage(cancelled ? t('appAiStopped') : t('appAiDone'))
          patchLastAssistant((entry) => ({
            ...entry,
            // notes above the answer; what is persisted below stays the bare answer
            text: display,
            status: '',
            streaming: false,
            isError: false,
            // A stop mid-tool can leave a running placeholder behind — drop it
            tools: entry.tools.filter((tl) => !tl.running),
          }))
          // Persist the assistant message (side effect outside the updater;
          // tools stores the run's complete activity)
          if (!cancelled && finalText) {
            persistChatMessage('assistant', finalText, runToolsRef.current)
          }
          setAiRunScope(undefined)
          endAiRun()
        },
        onError: (error, errorKey) => {
          // offline (or the connection dropped) before any tool ran: the fixed planner answers, as
          // it does while UniWork AI is not offered
          if (plannerAnswersFailedRun(errorKey, runToolsRef.current.length > 0)) {
            const outcome = runDeterministicPlan(runQuestionRef.current)
            setMessage(outcome.text)
            patchLastAssistant((entry) => ({
              ...entry,
              text: outcome.text,
              status: '',
              streaming: false,
              isError: outcome.isError,
              tools: [],
            }))
            persistChatMessage('assistant', outcome.text)
            setAiRunScope(undefined)
            endAiRun()
            return
          }
          // a refused question (too long, rejected) goes back into the composer to be shortened or
          // fixed, as the message says
          if (isUniworkRefusalErrorKey(errorKey)) {
            runSkillsRef.current?.restore()
            setPrompt((current) => current || runQuestionRef.current)
          }
          // the chat bubble is the only place the failure is shown; the status line only drops
          // the "AI is working" state (the same text also sat in the ribbon row and the status bar)
          setMessage('')
          setChat((previous) => markRunFailed(previous, error, errorKey))
          setAiRunScope(undefined)
          endAiRun()
        },
      },
    })
  }

  /** the run is over once its changes are saved */
  function endAiRun(): void {
    const left = workbookLeft()
    void autoSaveCompletedAiRun().finally(() => {
      if (!left()) setAiBusy(false)
    })
  }

  function isAgentConfigured(): boolean {
    return agentConfigured(aiSettingsRef.current)
  }

  /** Image attachments read as base64 and sent multimodal with this user message
   * (≤5MB each, max 20; same structure as docs/slides) */
  const MAX_IMAGES_PER_MESSAGE = 20
  async function collectImageAttachments(atts: readonly AttachmentMeta[]): Promise<AgentImage[]> {
    const asked = sendGenerationRef.current
    const imageAtts = atts.filter((a) => ATTACHMENT_IMAGE_EXTS.has(a.ext))
    const images: AgentImage[] = []
    const failures: string[] = []
    for (const att of imageAtts.slice(0, MAX_IMAGES_PER_MESSAGE)) {
      const result = await window.desktopApi.readAttachmentImage(att.path)
      if (result.ok && result.base64 && result.mime) {
        images.push({ base64: result.base64, mime: result.mime })
      } else {
        failures.push(result.error ?? t('appAttachmentReadFailed', { name: att.name }))
      }
    }
    if (imageAtts.length > MAX_IMAGES_PER_MESSAGE) {
      failures.push(t('appTooManyImages', { max: MAX_IMAGES_PER_MESSAGE }))
    }
    // the notice names files: it is for the send that reads them, not after Stop or New chat
    if (failures.length > 0 && sendGenerationRef.current === asked)
      setAttachNotice(failures.join('；'))
    return images
  }

  /** what goes with a conversation; the last `keep` entries stay */
  function leaveConversation(keep: number): void {
    agentLoopRef.current?.reset()
    setChat((previous) => previous.slice(previous.length - keep))
    setHistoricChat([])
    sentAttachmentsRef.current = []
    setPreview(null)
    lazyPreviewRef.current = null
  }

  /** a question stays on screen; the first one for another organization does so alone */
  function beginConversation(keep: number): void {
    uniworkSendGate.conversation.begin(() => {
      leaveHanded(aiHanded.current, true)
      leaveConversation(keep)
    })
  }

  /**
   * A turn starts, here and nowhere else: right before loop.run, after the last comparison. What
   * Mind may read belongs to turns that started. Retry sends what its own bubble holds.
   */
  function startTurn(
    instruction: string,
    files: readonly AttachmentMeta[],
    save: () => ChatWrite | undefined,
  ): void {
    beginConversation(2)
    // saved once it is a question of the conversation on screen; its bubble remembers that
    const persisted = save()
    setChat((previous) =>
      previous.map((entry, i) => (i === previous.length - 2 ? { ...entry, persisted } : entry)),
    )
    runQuestionRef.current = instruction
    runAttachmentsRef.current = files
    const seen = new Set(sentAttachmentsRef.current.map((a) => a.path))
    sentAttachmentsRef.current = [
      ...sentAttachmentsRef.current,
      ...files.filter((a) => !seen.has(a.path)),
    ]
  }

  function runAgent(
    instruction: string,
    sentAttachments: readonly AttachmentMeta[],
    save: () => ChatWrite | undefined,
    prepared?: PreparedSkillMessage,
  ): void {
    const loop = agentLoopRef.current
    if (!instruction.trim() || !loop || loop.busy || runStartingRef.current) return
    const permit = prepared?.permit ?? uniworkSendGate.permit()
    // Freeze the selection scope for the whole run: users go on clicking around
    // while the AI works, so a live read would retarget "this column" mid-run.
    // Released in onDone/onError, which own the rest of the run teardown.
    setAiRunScope(aiScopeDismissed ? null : aiScope)
    aiApplyPromisesRef.current = []
    runNoticesRef.current.clear()
    runMutatedRef.current = false
    runWriteLedgerRef.current.reset()
    setAiBusy(true)
    if (cap('statusEcho')) setMessage(t('appAiThinking'))
    appendChat({ role: 'assistant', text: '', tools: [], streaming: true })
    /** every way it ends without a run, New chat apart */
    const end = (): void => {
      preparingRef.current = null
      setAiBusy(false)
      setAiRunScope(undefined)
      setChat((previous) => previous.slice(0, -2))
      if (permit() === 'stranger') return
      prepared?.restore()
      setPrompt((draft) => belowDraft(draft, instruction))
      if (sentAttachments.length > 0)
        setAttachments((previous) => [
          ...previous,
          ...sentAttachments.filter((a) => !previous.some((p) => p.path === a.path)),
        ])
    }
    preparingRef.current = { end }
    void startRun({
      generation: sendGenerationRef,
      lock: runStartingRef,
      load: async () => {
        // a question sent before the marks are read would be answered from placeholders
        await redactionsReady()
        return collectImageAttachments(sentAttachments)
      },
      wanted: () => (!prepared || prepared.isCurrent()) && permit() === 'same',
      go: (images) => {
        preparingRef.current = null
        startTurn(instruction, sentAttachments, save)
        void loop.run(prepared?.instruction ?? instruction, images)
      },
      drop: end,
    })
  }

  const mergeAttachments = (result: AttachmentAddResult | null): void => {
    if (!result) return
    if (result.accepted.length > 0) {
      setAttachments((prev) => {
        const seen = new Set(prev.map((a) => a.path))
        return [...prev, ...result.accepted.filter((a) => !seen.has(a.path))]
      })
    }
    if (result.rejected.length > 0) setAttachNotice(result.rejected.join('；'))
  }

  async function handlePickAttachments(): Promise<void> {
    await forThisConversation(
      chatGenerationRef,
      window.desktopApi.pickAttachments(),
      mergeAttachments,
    )
  }

  async function handleAddAttachmentPaths(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) return
    await forThisConversation(
      chatGenerationRef,
      window.desktopApi.addAttachmentPaths([...paths]),
      mergeAttachments,
    )
  }

  async function handleAddPastedImage(bytes: Promise<ArrayBuffer>, ext: string): Promise<void> {
    await storePasted(
      chatGenerationRef,
      bytes,
      (data) => window.desktopApi.addPastedImage(data, ext),
      mergeAttachments,
    )
  }

  function handleRemoveAttachment(path: string): void {
    setAttachments((prev) => prev.filter((a) => a.path !== path))
  }

  /** the card goes; a run still loading has no loop to stop: it ends here, and the next one may be
   * sent at once */
  function endPreparing(): void {
    settleClarify({ answers: '', cancelled: true })
    if (!preparingRef.current) return
    sendGenerationRef.current++
    runStartingRef.current = false
    preparingRef.current.end()
  }

  function handleStopAgent(): void {
    endPreparing()
    agentLoopRef.current?.cancel()
  }

  /** the conversation ends, with the run that is going on: nobody is told how that one ends */
  function endConversation(): void {
    uniworkSendGate.conversation.forget()
    leaveConversation(0)
    setAiRunScope(undefined)
    setAiBusy(false)
  }

  /**
   * Another workbook takes the place of the one on screen: its conversation ends, as with New chat,
   * and stays saved under it. What was typed or attached and not sent stays in the box.
   */
  function stopForOtherWorkbook(): void {
    workbookTurnRef.current++
    workRunningRef.current = 0
    // a saved chat still being read was for the one that goes
    chatResolveGenRef.current++
    aiApplyPromisesRef.current = []
    endPreparing()
    endConversation()
    // the first workbook takes nobody's place: the frame's own turn may be waiting for it
    if (lazyWorkbookRef.current) mind.stop()
  }

  /// A citation link in an AI answer ([B12](sheetnav://B12)): jump the grid to
  /// the cited cell or range through the same path the Name Box uses.
  function handleAiCitation(href: string): void {
    const ref = parseSheetNavHref(href)
    if (ref === null) return
    const error = goToReferenceImpl(dataToolsContext(), ref)
    if (error !== null) setMessage(error)
  }

  function handleNewChat(): void {
    chatGenerationRef.current++
    sendGenerationRef.current++
    preparingRef.current = null
    // a question that still waits was for the conversation being left
    setAiPreset(null)
    // a run of the older conversation still loading holds nothing of this one
    runStartingRef.current = false
    settleClarify({ answers: '', cancelled: true })
    endConversation()
    // The typed draft itself is kept — only staged files are dropped.
    setAttachments([])
    setAttachNotice(null)
    setMessage(t('appNewConversation'))
  }

  /** DSL context the AgentSkill reads/writes through — reuses the exact same
   * preview-then-apply path handlePlan/handleLazyPlan already exercise. */
  /** App-scope refs bundle for the extracted workbook readers (ai/workbook-readers.ts). */
  function readContext(): WorkbookReadContext {
    return { univerRef, lazyWorkbookRef, adapterRef, redactionIndexRef }
  }

  function getActiveSheetInfo(): ActiveSheetInfo {
    return getActiveSheetInfoImpl(readContext(), aiRunScopeRef.current)
  }

  /**
   * Re-derive the index whenever the grid's structure changes.
   *
   * A row inserted above a mark leaves it covering whatever shifted down into
   * its place, and the app looks right the whole time — the tint is drawn from
   * the mark — so the leak only appears in the saved file, on the next open, on
   * someone else's machine. The AI's own inserts are refused while a mark would
   * move (`ai/redact-guard.ts`); a person inserting a row from the grid is the
   * case no guard sees.
   */
  const watchStructuralEditsForMarks = (): void => {
    const api = univerRef.current?.univerAPI
    if (!api || api === marksWatchRef.current) return
    marksWatchRef.current = api
    api.onCommandExecuted((command: { id?: string }) => {
      if (!command?.id) return
      const moves: readonly string[] = [MOVE_ROWS_COMMAND, UNDO_COMMAND, REDO_COMMAND]
      if (!STRUCTURAL_EDIT_COMMAND_PATTERN.test(command.id) && !moves.includes(command.id)) return
      marksRef.current.rebuild()
    })
  }

  /** The marks changed: count them, a mark is not in the edit journal. */
  function marksChanged(): void {
    const state = lazyWorkbookRef.current
    if (state) setPendingEdits(journalSize(state.editJournal))
  }

  /** "Hide the selection from Mind": asks for the label. */
  async function onRedactSelection(request: SelectionRequest): Promise<void> {
    const state = lazyWorkbookRef.current
    if (!state) return
    await marksRef.current.ready()
    if (lazyWorkbookRef.current !== state) return
    const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
    const looks = lookRef.current.shown(request.sheetId, request)
    const intent = redactIntentFor(
      request,
      marksRef.current.onScreen(),
      (id) => workbook?.getSheetBySheetId(id)?.getSheetName(),
      looks,
      marksRef.current.placesUnknown !== null,
    )
    if (intent.kind === 'ignore') return
    // A single cell shows its own text too, for the reader only: the label is
    // made without it (RedactDialog in @genoffice/ui).
    let selection = intent.dialog.rangeLabel
    if (request.isSingleCell) {
      try {
        const value = workbook
          ?.getSheetBySheetId(request.sheetId)
          ?.getRange(intent.dialog.rangeLabel)
          .getValue()
        if (value !== null && value !== undefined && value !== '') selection += `: ${value}`
      } catch {
        // An unreadable cell just shows its address.
      }
    }
    setRedactDialog({ ...intent.dialog, selection })
  }

  /** "Show the selection to Mind again". */
  async function onShowSelection(request: SelectionRequest): Promise<void> {
    const state = lazyWorkbookRef.current
    if (!state) return
    await marksRef.current.ready()
    if (lazyWorkbookRef.current !== state) return
    showSelection(request, lookRef.current.shown(request.sheetId, request))
  }

  function showSelection(request: SelectionRequest, looks: readonly MarkKey[]): void {
    const shown = showSelectionImpl(univerRef.current, marksRef.current, request, looks)
    if (shown === 'change-running') showToast(t('appChangeRunning'), 'error')
    else if (shown === 'needs-save') showToast(t('redactShowNeedsSave'), 'error')
    else if (shown === 'places') placesChanged()
    else {
      if (shown === 'nothing') showToast(t('redactNeedsSavedRow'), 'error')
      marksChanged()
    }
  }

  /** The file points at other cells now, or at none: says so, and counts it as a change. */
  function placesChanged(): void {
    const places = marksRef.current.placesUnknown
    const message = places ? placesNotice(places, t) : t('redactPlacesKnownAgain')
    const state = lazyWorkbookRef.current
    if (state) state.redactionMessage = places ? message : null
    setMessage(message)
    showToast(message, places ? 'error' : 'success')
    marksChanged()
  }

  /** Commit the label the reader typed. */
  function focusGrid(): void {
    univerRef.current?.univer.__getInjector().get(ILayoutService).focus()
  }

  async function onRedactConfirm(label: string): Promise<void> {
    const pending = redactDialog
    setRedactDialog(null)
    focusGrid()
    if (!pending) return
    const clean = sanitizeLabel(label)
    if (!clean) return
    const left = workbookLeft()
    await marksRef.current.ready()
    if (left()) return
    const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
    const worksheet = workbook?.getSheetBySheetId(pending.sheetId)
    // tintRange reads the fill, paints the tint and returns what it displaced:
    // the mark needs it to put it back later
    let previousFill: string | null = null
    try {
      if (worksheet) previousFill = tintRange(worksheet.getRange(a1Of(pending)))
    } catch {
      // A range the grid will not hand out still gets its mark; it just goes
      // unmarked on screen, which is the same state the reader is in anyway
      // for a sheet that has not finished streaming.
    }
    // A row inserted this session has no place in the file to write a mark for:
    // its colour hides it, without the label.
    if (!marksRef.current.add(pending.sheetId, pending, { label: clean, previousFill })) {
      showToast(t('redactNeedsSavedRow'), 'error')
    }
    marksChanged()
  }

  /** `A1:B2` for a mark's rectangle, for the range the tint is painted on. */
  function a1Of(area: {
    startRow: number
    endRow: number
    startColumn: number
    endColumn: number
  }): string {
    return (
      `${columnLabel(area.startColumn)}${area.startRow + 1}:` +
      `${columnLabel(area.endColumn)}${area.endRow + 1}`
    )
  }

  function sheetsSkillDeps(): SheetsSkillDeps {
    return {
      getActiveSheetInfo,
      definedNames: () => definedNameRows().names,
      aggregateRange: (sheetId, bounds, options) =>
        aggregateWorkbookRange(readContext(), sheetId, bounds, options),
      hiddenRows: (sheetId, bounds) => readHiddenRowsImpl(readContext(), bounds, sheetId),
      collectRows: (sheetId, bounds) => collectWorkbookRows(readContext(), sheetId, bounds),
      ensureRangeLoaded: async (range, sheetId) => {
        const state = lazyWorkbookRef.current
        if (!state) return true
        // Fully-loaded workbooks (formula mode) have every cell in the grid.
        if (state.flags.preloadComplete) return true
        const runtime = univerRef.current
        const workbook = runtime?.univerAPI.getActiveWorkbook()
        const worksheet =
          sheetId === undefined ? workbook?.getActiveSheet() : workbook?.getSheetBySheetId(sheetId)
        if (!runtime || !worksheet) return false
        // A sheet added this session has no file part to stream from — the
        // grid already holds everything.
        if (!state.file.sheets.some((sheet) => sheet.id === worksheet.getSheetId())) return true
        // Anything reaching here genuinely streams; refuse blocks too large
        // to load in one request.
        if (rangeCellCount(range) > MAX_READ_RANGE_CELLS) return false
        return ensureLazyRangeLoaded(runtime, lazyWorkbookRef, worksheet, range, setMessage)
      },
      readCells: (addresses, sheetId) => readCellsImpl(readContext(), addresses, sheetId),
      readFormats: (addresses, sheetId) => readFormatsImpl(readContext(), addresses, sheetId),
      readSheetFeatures: (sheetId) => readSheetFeaturesImpl(readContext(), sheetId),
      findCells: (options) => findWorkbookCells(readContext(), options),
      selectRange: (sheetId, bounds) =>
        selectWorkbookRange(readContext(), sheetId, bounds, setMessage),
      tracePrecedents: (sheetId, address) =>
        traceWorkbookPrecedents(readContext(), sheetId, address),
      traceDependents: (sheetId, address) =>
        traceWorkbookDependents(readContext(), sheetId, address),
      redactions: () => redactionIndexRef.current,
      redactionsReady,
      readingBasis: () => [
        lazyWorkbookRef.current,
        marksRef.current.indexRef.current,
        editRevisionRef.current,
      ],
      proposeOperations,
      createDocument: (request) =>
        createAiDocument({ univerRef, lazyWorkbookRef, redactionIndexRef }, request),
      isUniworkBound: () => aiUniworkBoundRef.current,
      getAttachments: sentFiles,
      imageUrls: imageUrlsRef.current,
      askClarification: (questions) =>
        new Promise((resolve) => {
          // a card still open from an earlier call is superseded, never left hanging
          clarifyResolverRef.current?.({ answers: '', cancelled: true })
          clarifyResolverRef.current = resolve
          setAiClarify(questions)
        }),
    }
  }

  useEffect(() => {
    // unread after a failed one too: a question then stays in the box (handleSend)
    const loadSettings = () =>
      void window.desktopApi
        .getAiSettings()
        .then(setAiSettingsState, () => {})
        .finally(() => setAiSettingsReading(false))
    loadSettings()
    return window.desktopApi.onAiSettingsChanged?.(loadSettings)
  }, [])

  useEffect(() => {
    // Univer paints the grid on canvas, so it can't follow the CSS tokens —
    // mirror the canvas state into its official darkMode flag: an explicit
    // <html data-doc-theme> pin (genoffice#1811) wins, otherwise the <html data-theme>
    // state as before
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)')
    const isDarkTheme = () => {
      const docAttr = document.documentElement.getAttribute('data-doc-theme')
      if (docAttr === 'dark') return true
      if (docAttr === 'light') return false
      return (
        document.documentElement.getAttribute('data-theme') === 'dark' ||
        (!document.documentElement.hasAttribute('data-theme') && prefersDark.matches)
      )
    }
    const runtime = createUniver({
      // green selection/highlight instead of Univer's default blue
      theme: greenTheme,
      darkMode: isDarkTheme(),
      locale: LocaleType.EN_US,
      locales: {
        [LocaleType.EN_US]: mergeLocales(
          UniverPresetSheetsCoreEnUS,
          UniverPresetSheetsConditionalFormattingEnUS,
          UniverPresetSheetsFilterEnUS,
          UniverPresetSheetsDataValidationEnUS,
          UniverPresetSheetsNoteEnUS,
          UniverPresetSheetsFindReplaceEnUS,
          UniverPresetSheetsSortEnUS,
          UniverPresetSheetsTableEnUS,
          parameterNameLocale(UniverPresetSheetsCoreEnUS),
          numberAsTextAlertLocale(UniverPresetSheetsCoreEnUS),
          // last wins per namespace: feed the alert-patched pack through so
          // both sheets-ui patches survive the shallow merge
          movedConfirmLocale({
            ...UniverPresetSheetsCoreEnUS,
            ...hideFromAiLocale(
              insertRowsBelowLocale(numberAsTextAlertLocale(UniverPresetSheetsCoreEnUS)),
              'en',
            ),
          }),
        ),
      },
      presets: [
        UniverSheetsCorePreset({
          container: 'univer-container',
          // header: true + toolbar: false renders only the name box + formula
          // bar (the Univer ribbon needs both flags).
          header: true,
          toolbar: false,
          contextMenu: true,
          formulaBar: true,
          footer: {
            sheetBar: true,
            statisticBar: true,
            menus: true,
            // zoom lives in the custom full-width status bar (unified with docs/slides)
            zoomSlider: false,
          },
          statusBarStatistic: true,
          // OOXML resolves style defaults as cell over row over column; the
          // render skeleton defaults to column-wins unless this flag is set.
          sheets: { isRowStylePrecedeColumnStyle: true },
        }),
        UniverSheetsDrawingPreset(),
        UniverSheetsConditionalFormattingPreset(),
        UniverSheetsFilterPreset(),
        UniverSheetsDataValidationPreset(),
        UniverSheetsNotePreset(),
        UniverSheetsFindReplacePreset(),
        UniverSheetsSortPreset(),
        UniverSheetsTablePreset(),
        // No floating table-name chip: its 32px gap above row-0 tables shifts
        // the grid vs Excel and strands the filter overlay at pre-gap coords.
        { plugins: [[UniverSheetsTableUIPlugin, { hideAnchor: true }]] },
      ],
    })
    // must precede the first render: the filter render module registers at
    // lifecycle Rendered, and Excel draws no outline around a filtered range
    installFilterRangeOutlineSuppression(runtime)
    installMoveGate(runtime, marksRef.current, (message) => {
      setMessage(message)
      showToast(message, 'error')
    })
    installRedactionPlaces(runtime, marksRef.current, placesChanged)
    installVeryHiddenSheetGuard(runtime, lazyWorkbookRef)
    installAxisSizeLimit(runtime, () => characterWidthToPixels(EXCEL_MAX_COL_WIDTH_CHARS))
    loadSnapshotIntoUniver(runtime, initialSnapshot, 'new-workbook', 'Untitled')
    univerRef.current = runtime
    // The hidden spare can have a canvas/editor before Univer finishes booting.
    // Expose its lifecycle readiness only to explicitly enabled e2e drivers.
    if ((window as unknown as Record<string, unknown>).__genofficeDebugHooks === true) {
      ;(window as unknown as Record<string, unknown>).__genofficeSpareViewReady = () =>
        runtime.univerAPI.getCurrentLifecycleStage() ===
        runtime.univerAPI.Enum.LifecycleStages.Steady
    }
    // a throwing construction must not poison the injector's depth counter
    installInjectorResolutionGuard(runtime)
    // find-bar reveals share scrollToCell's broken freeze offset (r135)
    const findRevealDispose = installFindRevealFix(runtime)
    // a workbook mounted late leaves the focus to the field that is typed in
    const gridFocusDispose = installGridFocusGuard()
    // the grid is sized to the data, so a blank sheet stops scrolling a few
    // columns past its last cell; this extends it ahead of the viewport
    const gridGrowthDispose = installGridGrowth(runtime)
    // View ▸ Split: panes drawn as a freeze that stays out of the journal
    const split = installSplit(runtime, setSplitActive)
    splitRef.current = split
    // Ctrl+End and the scrollbars need the file's used end when only a
    // window of the sheet is resident. Edits past that end must not move it.
    const usedEndOf = (subUnitId: string) => {
      const state = lazyWorkbookRef.current
      if (!state) return null
      const sheet = lazySheetMeta(state, subUnitId)
      if (!sheet || sheet.rowCount <= 0 || sheet.columnCount <= 0) return null
      const ops = state.editJournal.structuralOps.get(subUnitId)
      if (!ops?.length) return { row: sheet.rowCount - 1, column: sheet.columnCount - 1 }
      const row = lastSurvivingScreenLine(ops, 'row', sheet.rowCount - 1)
      const column = lastSurvivingScreenLine(ops, 'column', sheet.columnCount - 1)
      return row !== null && column !== null ? { row, column } : null
    }
    const virtualScrollbarDispose = installVirtualScrollbar(runtime, (id) =>
      lazyWorkbookRef.current?.flags.preloadComplete ? null : usedEndOf(id),
    )
    // pictures, charts and shapes stop at the scrollbars instead of covering them
    const floatClipDispose = installFloatDomScrollbarClip(runtime)
    // the canvas follows its host even while the page is too busy for Univer's
    // idle-time resize
    const canvasResizeDispose = installCanvasResize(runtime)
    // Univer places the open cell editor once; keep it on its cell while the
    // grid scrolls (the bridge refresh is a no-op when no editor is open)
    const editorScrollFollow = installEditorScrollFollow(runtime)
    /// Zoom with a cell editor open. `worksheet.zoom()` runs
    /// SetZoomRatioCommand, whose handler returns false while the editor is
    /// visible (Excel zooms anyway); the operation it delegates to is the same
    /// call without that guard, so every entry point uses it to stay one path.
    /// Two things the command did for us have to be done here: the facade's
    /// SheetZoomChanged event only fires for the command, and the editor
    /// overlay sits wherever Univer last placed it — on open, or on the last
    /// scroll — so it is re-placed on the next frame. It takes the percent the
    /// user sees and draws it at the platform's ratio (zoom-range.ts). Unlike
    /// `worksheet.zoom()` the operation has no 0.1 floor, so 10% on a Mac
    /// draws at 0.075 and is still 10% in the status bar and the file.
    const applyZoom = (percent: number): Promise<unknown> => {
      const workbook = runtime.univerAPI.getActiveWorkbook()
      const sheet = workbook?.getActiveSheet()
      if (!workbook || !sheet) return Promise.resolve()
      const landed = runtime.univer
        .__getInjector()
        .get(ICommandService)
        .executeCommand(SET_ZOOM_OPERATION, {
          unitId: workbook.getId(),
          subUnitId: sheet.getSheetId(),
          zoomRatio: ratioFromPercent(percent),
        })
      setZoomPercent(clampZoomPercent(percent))
      setAiSelectionAskAnchor(null)
      editorScrollFollow.refresh()
      return landed
    }
    applyZoomRef.current = applyZoom
    /// A sheet added in the session starts at Univer's own 1.0, not at what
    /// 100% draws at on this platform (zoom-range.ts): it would show larger
    /// than the workbook's other sheets.
    const startNewSheetAtBaseZoom = (sheetId: string): void => {
      if (sheetZoomBase() === 1) return
      setTimeout(() => {
        const workbook = runtime.univerAPI.getActiveWorkbook()
        const added = workbook?.getSheetBySheetId(sheetId)
        if (!workbook || !added || added.getZoom() !== 1) return
        // the operation, not `zoom()`: that is refused while a cell is edited
        void runtime.univer
          .__getInjector()
          .get(ICommandService)
          .executeCommand(SET_ZOOM_OPERATION, {
            unitId: workbook.getId(),
            subUnitId: sheetId,
            zoomRatio: ratioFromPercent(100),
          })
          .then(() => {
            // the operation raises no zoom event, and the sheet was activated at 1.0
            if (workbook.getActiveSheet()?.getSheetId() === sheetId) {
              setZoomPercent(percentFromRatio(added.getZoom()))
            }
          })
      }, 0)
    }
    // Excel's Ready / Enter / Edit indicator in the status bar
    const cellModeDispose = installCellModeWatch(runtime, setCellMode)
    // Load-time wrap-row measures queue until Univer's auto-height
    // interceptor exists (lifecycle Rendered).
    const wrapMeasureDisposable = installWrapMeasureLifecycle(runtime)
    // live theme switching: main.tsx updates data-theme first (its listener
    // registered at bootstrap), so reading the attribute here is safe; the
    // matchMedia listener covers OS appearance flips while in system mode
    const themeService = runtime.univer.__getInjector().get(ThemeService)
    const applyUniverDark = () => {
      themeService.setDarkMode(isDarkTheme())
      crossHighlightRef.current?.refresh()
    }
    const offThemeChanged = window.desktopApi?.onThemeChanged?.(applyUniverDark)
    const offDocThemeChanged = window.desktopApi?.onDocumentThemeChanged?.(applyUniverDark)
    prefersDark.addEventListener('change', applyUniverDark)
    // Undo/redo stack occupancy: the QAT buttons grey out when there is nothing to apply
    const undoRedoService = runtime.univer.__getInjector().get(IUndoRedoService)
    const undoRedoSub = undoRedoService.undoRedoStatus$.subscribe(
      ({ undos, redos }: { undos: number; redos: number }) => {
        setUniverHist({ canUndo: undos > 0, canRedo: redos > 0 })
      },
    )
    // Programmatic installs (viewport streaming, file loads, merges, row
    // heights, notes, CF/filter rules) run through the same undoable commands
    // as user edits; they all raise journalSuppression, so drop their undo
    // entries there too — a freshly opened workbook starts with an empty
    // stack and undo can never strip loaded file content or layout.
    // The patch must live on the class prototype: the injector hands out a
    // lazy redi proxy, so assigning onto the resolved instance only shadows
    // the proxy — Univer-internal callers keep hitting the real method.
    installJournalSuppressionUndoFilter()
    // Opening a file must not re-measure row heights (Excel renders stored
    // heights verbatim), and clipped multi-line cells must show their FIRST
    // line like Excel does.
    installLoadAutoHeightGate()
    installBorderOverflowExclusionFix()
    installCfEmptySheetFastPath()
    installOtherFormulaAnchor()
    installCellClipAnchorFix()
    // Borders stored on a merged range's main cell must render their edge
    // segments like Excel; stock Univer drops them entirely.
    installMergeBorderFix()
    // Thick borders must read visibly heavier than medium ones like Excel;
    // stock Univer's 3px thick shares the footprint of its smeared 2px medium.
    installThickBorderFix()
    // Mixed-direction cell text (e.g. Arabic year suffixes) must follow
    // Excel's context reading order instead of always rendering ltr.
    installRtlTextDirectionFix()
    installGridlinePrecision()
    // Excel's two-pixel selection outline
    installExcelSelectionBorder()
    // sheetView rightToLeft="1": mirror the grid geometry (column A on the
    // right, headers on the right) while keeping logical indices.
    installRtlGridMirror()
    installDeferredVerticalThumb()
    // Univer defines the right-to-left command/mutation pair but never
    // registers it; without this the View tab's toggle would silently no-op.
    installRightToLeftCommand(runtime)
    installRichTextBidiFix()
    // Excel's "Center Across Selection": center anchor text over its run of
    // blank same-format neighbors instead of folding it inside one cell.
    installCenterContinuousRender()
    installExcelFilterButton()
    // Paragraph-sized plain text cells: draw only the slice that can reach the
    // clip box instead of shaping the whole string every frame.
    installLongTextRender()
    // A whole-cell superscript/subscript (Home ribbon, or <vertAlign> in the
    // file) must draw raised/lowered; Univer's plain painter ignores `va`.
    installVertAlignRender()
    installAutofitWrapBudget()
    // Wrapped auto rows must stack Excel's per-font row height, not the
    // canvas line box (Calibri 10: 12.75 pt per line, not ~10 pt).
    installAutofitLinePitch()
    installHeaderUnhideDebounce()
    installSparseSheetRender()
    installSparseRowGeometry()
    installRangeThemeVisibilityGate(runtime)
    // The dashed border on a copied range is a per-frame animation. It must
    // not keep repainting the scene while nobody is looking at it.
    installCopyAnimationIdle()
    installNumberAsTextAlertSeverity()
    installForceStringMarkGate(runtime.univer.__getInjector().get(SheetInterceptorService))
    // Hold the formula engine's per-chunk recalculation while file data streams
    // in; one merged cycle follows once the chunks stop.
    installFormulaStreamHold(runtime)
    // The window always starts blank now; still consume the one-shot
    // new-blank flag so it doesn't leak into the next workbook open.
    void window.desktopApi?.consumeNewBlankWorkbook?.()
    // Pull any shell-queued workbook ourselves: the shell's 'open' nudge loop
    // gives up after 30s, and on slow dev cold starts Univer mounts later than
    // that — the tab would strand as a blank in-memory workbook (no save, no
    // shapes) with the queued file silently never opened.
    void window.desktopApi?.hasQueuedWorkbook?.().then((queued) => {
      const action = bootOpenAction({
        queued,
        opening: openingWorkbookRef.current,
        inFlight: workbookOpeningRef.current,
      })
      if (action === 'open') void handleInspectWorkbook()
      // a reloaded tab whose path is gone: say so now instead of waiting
      else if (action === 'stalled') setOpenStalled(true)
    })
    // the boot read and the live subscription start in the same tick, so a preset in between is
    // never lost; the shell runs it once the workbook has opened. A web host's job (`ai.start`,
    // UNI-2264) runs only on UniWork AI
    const takeAiPreset = (
      preset: { text: string; autoRun?: boolean; displayText?: string } | null,
    ): void => {
      if (!preset?.text) return
      setAiPreset({
        text: preset.text,
        nonce: Date.now(),
        autoRun: preset.autoRun !== false,
        ...(preset.displayText ? { displayText: preset.displayText } : {}),
        ...(platform() === 'web' ? { uniworkOnly: true } : {}),
      })
    }
    void window.desktopApi?.consumeAiPreset?.().then(takeAiPreset)
    const offAiPreset = window.desktopApi?.onAiPreset?.(takeAiPreset)
    // Univer 0.25.1 also badges text parseable as date/time, phone numbers, and
    // other long numeric identifiers with "Number stored as text". Those values
    // should remain text, so clear the view type before the built-in marker
    // interceptor (priority 10). Short numeric text ("007", "20%") keeps its
    // warning.
    const dateTextDisposable = runtime.univer
      .__getInjector()
      .get(SheetInterceptorService)
      .intercept(INTERCEPTOR_POINT.CELL_CONTENT, {
        priority: 11,
        effect: InterceptorEffectEnum.Style,
        handler: (cell, _position, next) => {
          if (cell?.t === CellValueType.STRING && typeof cell.v === 'string') {
            if (dateTextKind(cell.v) === 'date-like') return next({ ...cell, t: undefined })
          }
          return next(cell)
        },
      })
    // Copying in a filtered sheet must skip hidden rows;
    // see filtered-copy.ts for why the built-in hook is not enough.
    const filteredCopyDisposable = installFilteredCopyHook(runtime)
    const centerAcrossCopyDisposable = installCenterAcrossCopy(runtime)
    // A sort that cuts a shared formula group keeps the rest of the group (sort-formula-refs.ts).
    const sortFormulaRefsDisposable = installSortFormulaRefs(runtime)
    // Conditional formats and validation keep up with inserted rows (rule-moves.ts).
    const ruleMovesDisposable = installRuleMoves(runtime)
    // CJK text sorts by pinyin instead of code point in the built-in sort comparator.
    const pinyinSortCompareDisposable = installPinyinSortCompare(runtime)
    // Undoing a deletion gives heights and hidden rows back to the right rows.
    const deletedLineInfoDisposable = installDeletedLineInfo(runtime)
    const cellImageClearDisposable = installCellImageClear(runtime, {
      state: () => lazyWorkbookRef.current,
      changed: (state) => {
        setPendingEdits(journalSize(state.editJournal))
        refreshCellImages()
      },
      refuse: (message) => {
        setMessage(message)
        showToast(message, 'error')
      },
    })
    // Excel-compatible TSV plain text (TRUE/FALSE, quoted newlines).
    const tsvClipboardDisposable = installTsvClipboardFix(runtime)
    // Formula view: swap formula cells to their formula text per sheet.
    const formulaViewDisposable = installFormulaViewInterceptor(runtime, lazyWorkbookRef)
    // Formula bar shows harvested formula text on streamed workbooks whose
    // closure gave up; display-only, the engine never sees it.
    const formulaTextDisposable = installFormulaTextInterceptor(runtime, lazyWorkbookRef)
    const undoJournalDisposable = installUndoJournal(lazyWorkbookRef)
    // The fx bar grows to fit a wrapped formula instead of clipping it.
    const formulaBarAutosizeDisposable = installFormulaBarAutosize(runtime)
    const formulaBarSurfaceDisposable = installFormulaBarSurface(runtime)
    const fxButtonDisposable = installFxButtonHook(runtime)
    // The picking side of the cross-workbook range picker (#2109): another
    // tab's dialog can arm a pick against this workbook's grid.
    const pickRelayDisposable = installWorkbookPickRelay(runtime)
    // A file formula the engine re-computes into an error shows the file's
    // cached result instead; display-only.
    const cachedValueDisposable = installCachedValueFallbackInterceptor(runtime, lazyWorkbookRef)
    // A wrapped formula result with CR/LF renders its line breaks.
    const formulaNewlineDisposable = installFormulaNewlineDisplay(runtime)
    // A file formula calling a function the engine lacks keeps its cached
    // value at install time — even when IFERROR/ISERROR would otherwise
    // swallow the #NAME? into the fallback literal.
    const functionProbeDisposable = installSupportedFunctionProbe(runtime)
    // Excel-parity number-format display: empty sections, text section,
    // _/* padding, General digit fitting, 1904 date-system serial shift.
    const numberFormatFixDisposable = installNumberFormatFix(
      runtime,
      () => lazyWorkbookRef.current?.file.date1904 === true,
    )
    const numberSeparatorsDisposable = installNumberSeparators(runtime)
    // a language switch with the workbook open: the cells take the new names
    const stopDisplayRepaint = onNumberSeparatorsChange(() => repaintCellText(runtime))
    // Day-first regions: typed dates commit day-first, format in that order.
    const dayFirstDateDisposable = installDayFirstDateEntry(runtime)
    const leadingSignFormulaDisposable = installLeadingSignFormula(runtime)
    // Backspace/Delete remove one character in connected scripts too (genoffice#3166)
    const graphemeDeleteDisposable = installGraphemeDelete(runtime)
    const errorAlignDisposable = installErrorValueAlignment(runtime)
    const tableThemePaintDisposable = installTableThemePaint(runtime)
    // Two formulas whose cache keys have the same hash aren't calculated as one.
    const fullCacheKeysDisposable = installFullCacheKeys()
    // CELL("filename") resolves the session's on-disk path; converted
    // imports (needsSaveAs) count as never-saved, like Excel.
    const cellFilenameDisposable = installCellFilenameFunction(runtime, () => {
      const file = lazyWorkbookRef.current?.file
      // A CSV session's on-disk identity is the original .csv, not the
      // converted temp copy the session streams from.
      return file && !file.needsSaveAs ? (file.csvPath ?? file.path ?? null) : null
    })
    // 0.50 in a formula is a number, like 0.5.
    const numberLiteralsDisposable = installNumberLiterals(runtime)
    // RATE converges near -100% via bisection instead of erroring.
    const rateFallbackDisposable = installRateFallback(runtime)
    // IRR and XIRR of a loss are above -100%, and XIRR takes a negative guess.
    const irrDisposable = installIrrFix(runtime)
    // BINOM.DIST and the like also work for 12,000 trials.
    const largeSamplesDisposable = installLargeSamples(runtime)
    // DB has one more period when the first year isn't a whole one.
    const dbFunctionDisposable = installDbFix(runtime)
    // YEARFRAC basis 1 counts one whole year as 1, not 0.9986.
    const yearfracDisposable = installYearfracFix(runtime)
    // ACCRINT counts the real days for actual/actual.
    const accrintDisposable = installAccrintFix(runtime)
    // ODDFPRICE and the like count every coupon period until the first coupon.
    const oddPeriodDisposable = installOddPeriodFix(runtime)
    // =MAX(A1,) is at least 0, because the empty argument is 0.
    const emptyMaxArgumentDisposable = installEmptyMaxArgumentFix(runtime)
    // LOOKUP over a 2-D lookup_vector still answers from result_vector, the
    // way Excel reduces the range, instead of the engine's array form.
    const lookupVectorDisposable = installLookupArrayVectorFix(runtime)
    // =VLOOKUP(A1,T,2,) is an exact search, because the empty argument is FALSE.
    const emptyArgumentDisposable = installEmptyArgumentFix(runtime)
    // COUNTA counts a formula that returns "", because an empty text isn't an empty cell.
    const emptyTextDisposable = installEmptyTextFix()
    // MINIFS/MAXIFS over zero matching cells return 0, not blank.
    const ifsEmptySetDisposable = installIfsEmptySetFix(runtime)
    // Running totals (=SUM(B$2:B2), filled down) read each cell once.
    const runningTotalsDisposable = installRunningTotals(runtime)
    // TODAY is the local date, and EDATE stays within the month.
    const dateFunctionsDisposable = installDateFunctions(runtime)
    // PRICE and YIELD use the coupon dates of COUPPCD.
    const bondDisposable = installBondFix(runtime)
    // OFFSET(A1,0,0,2.5,1) has two rows.
    const offsetDisposable = installOffsetFix(runtime)
    // One formula that fails doesn't stop all the others.
    const failedFormulaDisposable = installFailedFormulaFix(runtime)
    // The coupons of a bond that matures on 29 February aren't on 1 March.
    const couponDisposable = installCouponFix(runtime)
    // SUM(Costs) uses the new cells of Costs after a row was inserted there.
    const definedNameCacheDisposable = installDefinedNameCacheFix(runtime)
    // GROUPBY/PIVOTBY with Excel's bare-function argument shape.
    const excel365AggregatorsDisposable = installExcel365Aggregators(runtime)
    const excel365Disposable = installExcel365Functions(runtime)
    // Text numbers coerce by the session's separators, like Excel: "15,68"
    // computes as 15.68 under a comma-decimal language instead of the #VALUE!
    // the engine's en-US parse leaves there (genoffice#2883).
    const localeCoercionDisposable = installFormulaLocaleCoercion(getLang)
    // Repeated *IF(S) '=' compares on text columns survive the inverted-
    // index cache when the criteria was number-coerced ("2026-06").
    const criteriaCompareCacheDisposable = installCriteriaCompareCacheFix()
    // =B2/SUM($B$2:$B$9001) in 9,000 rows adds up the range once, not 9,000 times.
    const rangeAggregateCacheDisposable = installRangeAggregateCache()
    // Escaped quotes ("") no longer shift lexer indices and silently
    // rewrite committed formulas.
    const formulaLexerFixDisposable = installFormulaLexerFix(runtime)
    // 2*Total is 2*(A1+A2), and -Total is not #NAME?.
    const definedNameOperandDisposable = installDefinedNameOperandFix(runtime)
    // Renaming a sheet to a case variant of itself is not a duplicate.
    const sheetRenameFixDisposable = installSheetRenameFix()
    // Arrow keys stop at the sheet edge instead of wrapping to the far side.
    const selectionWrapGuardDisposable = installSelectionWrapGuard(runtime)
    // Arrows on a multi-cell selection collapse to the active cell first,
    // then move one step (Excel), instead of stepping past the range edge.
    const arrowCollapseDisposable = installArrowCollapse(runtime)
    // Enter goes back to the start of a Tab run only while the run lasts.
    const tabRunFixDisposable = installTabRunFix(runtime)
    // Formulas that name a table read its new range after a resize.
    const tableFormulaCacheDisposable = installTableFormulaCacheFix(runtime)
    const backwardTabDisposable = installBackwardTab(runtime)
    const sheetProtectionDisposable = installSheetProtectionGuard(runtime, {
      getState: () => lazyWorkbookRef.current,
      notifyPreview: notifyPreviewWait,
      notify: (message) => {
        setMessage(message)
        showToast(message, 'error')
      },
    })
    // web frame without the save grant: the grid refuses edits (no-op on the desktop)
    const viewOnlyGuardDisposable = installViewOnlyGuard(runtime, (message) => {
      setMessage(message)
      showToast(message, 'error')
    })
    const formulaBarFocusReleaseDisposable = installReadOnlyFormulaBarFocusRelease(runtime)
    const previewPermissionSub = runtime.univer
      .__getInjector()
      .get(SheetPermissionCheckController)
      .triggerPermissionUIEvent$.subscribe(() => {
        if (previewLock.current !== null) notifyPreviewWait()
      })
    const streamedColumnWidthDisposable = installStreamedColumnWidth(runtime, lazyWorkbookRef)
    const ctrlDragFillDisposable = installCtrlDragFill(runtime)
    // The grid's right-click items that withhold the selected cells from the
    // AI or show them again. Contributed to Univer's own menu rather than replacing it, so every
    // built-in item keeps working.
    const redactMenuDisposable = cap('ai')
      ? installRedactMenu(runtime, onRedactSelection, onShowSelection, (selection) =>
          redactItemsFor(
            selection,
            marksRef.current.onScreen(),
            lookRef.current.shown(selection.sheetId, selection),
            marksRef.current.placesUnknown !== null,
          ),
        )
      : null
    // A context-menu submenu re-hovered within Univer's close delay stays
    // invisible; re-trigger its positioning (genoffice#337).
    const contextSubmenuReopenDisposable = installContextSubmenuReopenFix()
    // Moving to another item closes the open submenu at once, as a macOS
    // menu does, instead of after Univer's 500 ms delay.
    const contextSubmenuSwitchDisposable = installContextSubmenuSwitch()
    // Enter in a context-menu count box (insert N rows/columns, column
    // width) runs the row's action instead of only committing the number.
    installMenuInputEnter(runtime)
    const cellContextMenuDisposable = installCellContextMenu(runtime)
    // Pasting into an anchor-shaped target (rows a multiple, columns
    // narrower than the copy — or vice versa) repeats like Excel.
    installClipboardAnchorTile(runtime)
    // Row-header double-click autofits every selected row, like Excel.
    const multiRowAutofitDisposable = installMultiRowAutofit(runtime)
    const formatPainterDisposable = installFormatPainter(runtime, (active, turnedOff) => {
      setFormatPainterActive(active)
      if (turnedOff) setMessage('')
    })
    // Ctrl/Cmd+Arrow data-edge jumps must stop at formula cells even when
    // their values are empty strings or not yet materialized (cache mode).
    registerExcelJumpNav(runtime)
    registerEditorWordJump(runtime)
    // Excel-standard keys Univer doesn't ship: worksheet-tab switching,
    // Ctrl+Home/End, Home, whole row/column selection.
    registerExcelShortcuts(runtime, usedEndOf, setCellsDialog, (command) =>
      ribbonCommandRef.current(command),
    )
    // Wide expression CF rules register folded/windowed formula ranges so
    // the engine stops rebuilding millions of per-cell dependency trees on
    // every stream-in recalculation (genoffice#158).
    const cfFormulaFoldDisposable = installCfFormulaFold(runtime)
    // duplicateValues / uniqueValues compare display text like Excel (1981233
    // and "1981233" are duplicates).
    const cfDisplayKeyDisposable = installCfDisplayKeyCompare(runtime)
    // Empty-value formula results (IFERROR/IF/CHOOSE over blank refs)
    // display as 0 like Excel.
    const nullResultDisposable = installFormulaNullResultFix(runtime)
    // Indenting a formula cell, or loading a formatted one again, keeps the formula.
    const formulaKeepDisposable = installFormulaKeepOnFormat(runtime)
    // The formulas of a sheet keep their values while its rows or columns are moved.
    const movedFormulaValuesDisposable = installMovedFormulaValues(runtime)
    // Copy/cut load their selection into the lazy window first so streamed
    // workbooks don't serialize blanks for never-viewed rows.
    const copyMaterializeDisposable = installCopyMaterialize(runtime, lazyWorkbookRef, setMessage)
    statusBarStatsFilterRef.current = installStatusBarStatsFilter(
      runtime,
      () => statusBarFuncsRef.current,
    )
    // Footer statistics on streamed workbooks aggregate the real file, not
    // the loaded window (a whole-column count read 191 on a 185k-row file).
    const statusBarFileStatsDisposable = installStatusBarFileStats({
      runtime,
      lazyWorkbookRef,
      aggregate: async (sheetId, bounds) => {
        await lookRef.current.ready()
        return aggregateWorkbookRange(readContext(), sheetId, bounds, { skipFileHiddenRows: true })
      },
    })
    // Validation dropdowns and input messages follow the active cell, matching Excel.
    const dataValidationChromeDisposable = installActiveCellDataValidationChrome(runtime)
    // Excel shows no invalid-data marker until Circle Invalid Data is run.
    const dataValidationMarkerDisposable = installInvalidDataMarkerSuppression(runtime)
    const threadedCommentDisposable = installThreadedCommentAffordances(runtime, {
      theme: () => (isDarkTheme() ? 'dark' : 'light'),
      onHover: setThreadHover,
    })
    // Excel's error checking for numbers stored as text: green corner
    // triangles plus a hover card with Convert / Ignore (session-scoped).
    const numberAsTextDisposable = installNumberAsTextIndicators(runtime, {
      onHover: setNumTextHover,
    })
    // A note that carries a picture shows it under Univer's note popup: the
    // popup itself is text-only (see note-pictures.ts).
    const notePopupCardDisposable = installNotePopupCard(runtime, {
      picturesAt: notePictureAt,
      onCard: setNotePopupCard,
    })
    threadStore.onChange = (sheetId) => {
      const state = lazyWorkbookRef.current
      if (!state) return
      recordNoteChange(state.editJournal, sheetId)
      setPendingEdits(journalSize(state.editJournal))
    }
    // Univer's own UI (rule-management panels, dialogs) follows the app
    // language instead of hard-coded English.
    void applyUniverLocale(runtime, getLang())
    installEngineConfirms(
      runtime.univer.__getInjector().get(IConfirmService),
      runtime.univer.__getInjector().get(LocaleService),
    )
    // The engine's right-click Sort ascending / descending ask the ribbon's Sort
    // Warning as well, before they sort part of a block of data.
    const contextSortDisposable = installContextSortWarning(runtime, {
      state: () => lazyWorkbookRef.current,
      askSortExpansion,
      setMessage,
    })
    // Rule-management panels show what each rule actually does: list options /
    // source range, CF formula text, ⚠ on #REF! dead rules.
    const ruleDetailDisposable = installRuleDetail(runtime)
    // Ctrl+F covers every row of a streamed workbook, not just the loaded
    // window: the bridge pages the underlying file for out-of-window hits.
    const lazyFindDisposable = installLazyFindBridge({ runtime, lazyWorkbookRef, setMessage })
    // Replace mode searches as you type, like find mode, so Replace / Replace
    // All enable without a separate Find click.
    const replaceAutoSearchDisposable = installReplaceAutoSearch(
      runtime.univer.__getInjector().get(IFindReplaceService),
    )
    // Ctrl+F / Ctrl+H open the app's Excel-style Find & Replace panel; the
    // stock Univer dialog still mounts (it carries the session lifecycle) but
    // a styles.css rule keeps it invisible.
    setFindReplaceService(runtime.univer.__getInjector().get(IFindReplaceService))
    // A canvas extension highlights the active row and column without
    // allocating per-selection float DOM or covering interactive visuals.
    crossHighlightRef.current = installCrossHighlight(runtime, {
      theme: () => (isDarkTheme() ? 'dark' : 'light'),
    })
    // Excel's headers: grey labels, the selected rows/columns in bold green
    const headerEcho = installHeaderEcho(runtime, () => (isDarkTheme() ? 'dark' : 'light'))
    const gutterHost = document.querySelector<HTMLElement>('.workbook-area')
    outlineGutterRef.current = gutterHost
      ? installOutlineGutter({
          runtime,
          host: gutterHost,
          state: () => lazyWorkbookRef.current,
          onToggleGroup: (axis, group, collapsed) =>
            toggleOutlineGroup(dataToolsContext(), axis, group, collapsed),
          onLevel: (axis, level) => showOutlineLevel(dataToolsContext(), axis, level),
        })
      : null
    const scrollDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.Scroll,
      (params) => {
        setAiSelectionAskAnchor(null)
        const { worksheet } = params
        // The event carries the true post-scroll position; getVisibleRange
        // inside loadVisibleRange lags a frame.
        const eventStart = params as { sheetViewStartRow?: number; sheetViewStartColumn?: number }
        void loadVisibleRange(
          runtime,
          lazyWorkbookRef,
          worksheet,
          setMessage,
          typeof eventStart.sheetViewStartRow === 'number' &&
            typeof eventStart.sheetViewStartColumn === 'number'
            ? { row: eventStart.sheetViewStartRow, column: eventStart.sheetViewStartColumn }
            : undefined,
        )
        // Sheet drawings are mounted for the whole sheet. Univer already moves
        // them on scroll. Reinstalling them here resets measured SVG text to
        // its default size for a frame and makes bar labels and gutters jump.
        // Sparklines still need fresh values as lazy cells come into view.
        let visible: ReturnType<typeof worksheet.getVisibleRange>
        try {
          visible = worksheet.getVisibleRange()
        } catch {
          // The lazy loader falls back to the top-left viewport while Univer
          // replaces its scroll controller; the sparkline refresh can wait.
          return
        }
        const viewportKey = visible
          ? `${worksheet.getSheetId()}:${visible.startRow}:${visible.endRow}:${visible.startColumn}:${visible.endColumn}`
          : worksheet.getSheetId()
        if (sparklineViewportKeyRef.current === viewportKey) return
        sparklineViewportKeyRef.current = viewportKey
        queueSparklineInstall(runtime, lazyWorkbookRef, sparklineDisposablesRef, sparklineTimerRef)
      },
    )
    const zoomDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.SheetZoomChanged,
      ({ worksheet }) => {
        setAiSelectionAskAnchor(null)
        setZoomPercent(percentFromRatio(worksheet.getZoom()))
      },
    )
    // In-cell editor open/closed, read by the AutoSave tick: saving reloads
    // the workbook and would wipe an in-progress edit.
    // The main-process close guard only sees what the renderer reports, so an
    // open editor counts as one pending edit until it closes (its commit, if
    // any, then lands in the journal).
    // Typed on in an editor that was open at the answer to the close prompt
    const editChangingDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.SheetEditChanging,
      () => {
        editRevisionRef.current += 1
        tellPendingEdits()
      },
    )
    const editStartDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.SheetEditStarted,
      () => {
        editingCellRef.current = true
        tellPendingEdits()
        setAiSelectionAskAnchor(null)
      },
    )
    const editEndDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.SheetEditEnded,
      () => {
        editingCellRef.current = false
        tellPendingEdits()
      },
    )
    const sheetDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.ActiveSheetChanged,
      ({ activeSheet }) => {
        const sheetId = activeSheet.getSheetId()
        const state = lazyWorkbookRef.current
        setActiveSheetId(sheetId)
        if (installingFileSkeleton.current) return
        syncProgressivePreview(sheetId)
        setAiSelectionAskAnchor(null)
        const viewport = loadVisibleRange(runtime, lazyWorkbookRef, activeSheet, setMessage)
        if (state?.closure.bySheet) {
          const afterViewport = () => loadProgressiveSheetIndexes(runtime, state, sheetId)
          void viewport.then(afterViewport, afterViewport)
        }
        // formula view is per-sheet (sheetView/@showFormulas)
        applyShowFormulasView(runtime, lazyWorkbookRef.current, activeSheet.getSheetId())
        // zoom is per-sheet state; echo the new sheet's level
        setZoomPercent(percentFromRatio(activeSheet.getZoom()))
        refreshSelectionFormatRef.current()
        sparklineViewportKeyRef.current = ''
        if (!state) {
          queueDemoVisualInstall(runtime)
        } else if (state.installedVisualSheetId !== sheetId) {
          // Background loads restore focus via ActiveSheetChanged even when
          // the same sheet's drawings are still mounted. Edits and explicit
          // layout changes schedule their own installs.
          requestVisualInstall()
        }
        queueSparklineInstall(runtime, lazyWorkbookRef, sparklineDisposablesRef, sparklineTimerRef)
      },
    )
    const editDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.BeforeSheetEditStart,
      (event) => {
        const state = lazyWorkbookRef.current
        if (!state) return
        const sheetId = event.worksheet.getSheetId()
        const sheet = state.file.sheets.find((candidate) => candidate.id === sheetId)
        if (!sheet) return
        if (sheet.progressive && !state.sheetProtections.has(sheetId)) {
          event.cancel = true
          notifyPreviewWait()
          return
        }
        // Pivot output is baked into the worksheet; editing it would corrupt
        // the file's pivot semantics. Protected in every load mode.
        if (
          sheet.pivotRanges.some(
            (range) =>
              event.row >= range.startRow &&
              event.row <= range.endRow &&
              event.column >= range.startColumn &&
              event.column <= range.endColumn,
          )
        ) {
          event.cancel = true
          setMessage(t('appPivotCellNoEdit'))
          return
        }
        // Fully-loaded workbooks have nothing left to stream in.
        if (state.flags.preloadComplete) return
        // Editing a cell whose original content hasn't streamed in yet would
        // silently overwrite data the user never saw. Beyond the file's used
        // range every cell is genuinely empty, so those edits are safe — and
        // so are rows/columns inserted this session (journal-owned, nothing
        // streams into them). Bounds are screen-space: structural ops shift
        // the data extent.
        const ops = state.editJournal.structuralOps.get(sheetId) ?? []
        const beyondData =
          event.row >= sheet.rowCount + netAxisDelta(ops, 'row') ||
          event.column >= sheet.columnCount + netAxisDelta(ops, 'column')
        const journalOwned =
          ops.length > 0 &&
          (screenToFile(ops, 'row', event.row) === null ||
            screenToFile(ops, 'column', event.column) === null)
        const loaded = state.loadedRanges.get(sheetId)
        const inLoaded =
          loaded !== undefined &&
          event.row >= loaded.startRow &&
          event.row <= loaded.endRow &&
          event.column >= loaded.startColumn &&
          event.column <= loaded.endColumn
        // frozen rows and columns (or a split's panes) stay loaded
        const panes = pinnedPanes(state, sheetId, sheet)
        const pinnedRows = pinnedRowBand(panes)
        const pinnedColumns = pinnedColumnBand(panes)
        const inFrozen =
          loaded !== undefined &&
          ((pinnedRows !== null && event.row >= pinnedRows[0] && event.row <= pinnedRows[1]) ||
            (pinnedColumns !== null &&
              event.column >= pinnedColumns[0] &&
              event.column <= pinnedColumns[1]))
        if (!beyondData && !journalOwned && !inLoaded && !inFrozen) {
          event.cancel = true
          setMessage(t('appAreaStreaming'))
        }
      },
    )
    const calcEndDisposable = runtime.univerAPI.getFormula().calculationEnd((executed) => {
      if (executed === FormulaExecutedStateType.SUCCESS) {
        flushPendingChartDataSync(visualSyncContext())
        rereadChartCells()
      }
    })
    let undoneDelete: UndoneDelete | null = null
    let undoneStep: UndoStep | undefined
    const journalDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.CommandExecuted,
      (event) => {
        if (journalSuppression.active) {
          // Lazy rows arrive with their own heights and hidden flags. Scrolling
          // no longer reinstalls the drawings, so a row change that reaches
          // one measures it again.
          const sheetId = (event.params as { subUnitId?: string } | undefined)?.subUnitId
          if (
            sheetId &&
            rowChangeReachesDrawings(event.id, event.params, installedVisualFrames(sheetId))
          ) {
            requestVisualInstall()
          }
          return
        }
        // The formula engine re-applies cached results with these execution
        // options; they are derived state, never user edits. They can still
        // land inside a chart series' c:f range, so dirty those cells for the
        // live chart sync (the user's own edit already queued its bounds).
        const options = event.options as { fromFormula?: boolean } | undefined
        const resultSync = formulaResultSyncBounds(
          { id: event.id, options, params: event.params },
          (id) => id === SET_RANGE_VALUES_MUTATION,
          cellValueBounds,
          lazyWorkbookRef.current === null || journalSize(lazyWorkbookRef.current.editJournal) > 0,
        )
        if (resultSync) queueChartDataSync(resultSync.sheetId, resultSync.bounds)
        if (options?.fromFormula) return
        // The copy finished (or failed); a stale source must not claim a
        // later, unrelated insert-sheet.
        if (event.id === COPY_SHEET_COMMAND) {
          pendingCopySource = undefined
          return
        }
        const rowColumn = ROW_COLUMN_MUTATIONS[event.id]
        const merge = MERGE_MUTATIONS[event.id]
        const axisAttr = AXIS_ATTR_MUTATIONS[event.id]
        const autoHeight = event.id === 'sheet.mutation.set-worksheet-row-auto-height'
        const filter = FILTER_MUTATIONS.has(event.id)
        if (
          event.id !== SET_RANGE_VALUES_MUTATION &&
          event.id !== SET_NUMFMT_MUTATION &&
          event.id !== REMOVE_NUMFMT_MUTATION &&
          !rowColumn &&
          !merge &&
          !axisAttr &&
          !autoHeight &&
          !SHEET_LIFECYCLE_MUTATIONS.has(event.id) &&
          event.id !== REORDER_RANGE_MUTATION &&
          !filter &&
          event.id !== TABLE_FILTER_MUTATION &&
          !CF_MUTATIONS.has(event.id) &&
          !DV_MUTATIONS.has(event.id) &&
          !DEFINED_NAME_MUTATIONS.has(event.id) &&
          !NOTE_MUTATIONS.has(event.id) &&
          event.id !== MOVE_RANGE_MUTATION &&
          event.id !== MOVE_ROWS_MUTATION &&
          event.id !== SET_FROZEN_MUTATION &&
          event.id !== HELD_FREEZE_MUTATION &&
          event.id !== TOGGLE_GRIDLINES_MUTATION &&
          event.id !== SET_RIGHT_TO_LEFT_MUTATION &&
          event.id !== SET_ZOOM_OPERATION &&
          event.id !== SET_ZOOM_COMMAND
        ) {
          return
        }
        const state = lazyWorkbookRef.current
        if (!state) {
          // Demo mode journals nothing, but chart↔data sync still applies.
          if (event.id === SET_RANGE_VALUES_MUTATION) {
            const demoParams = event.params as
              { subUnitId?: string; cellValue?: unknown } | undefined
            const bounds = cellValueBounds(demoParams?.cellValue)
            if (demoParams?.subUnitId && bounds) queueChartDataSync(demoParams.subUnitId, bounds)
          } else if (event.id === 'sheet.mutation.insert-sheet') {
            const added = (event.params as { sheet?: { id?: string } } | undefined)?.sheet?.id
            if (added) startNewSheetAtBaseZoom(added)
          }
          return
        }
        const params = event.params as
          | {
              unitId?: string
              subUnitId?: string
              trigger?: string
              cellValue?: unknown
              range?: IRange
              ranges?: IRange[]
              order?: Record<number, number>
              name?: string
              sheet?: { id?: string; name?: string }
              movedInFile?: boolean
            }
          | undefined
        if (params?.unitId !== `file-${state.file.sha256}`) return
        if (SHEET_LIFECYCLE_MUTATIONS.has(event.id)) {
          if (event.id === 'sheet.mutation.insert-sheet') {
            const { id, name } = params.sheet ?? {}
            if (typeof id === 'string' && typeof name === 'string') {
              if (pendingCopySource !== undefined) {
                recordSheetDuplicate(state.editJournal, id, name, pendingCopySource)
                threadStore.copySheet(pendingCopySource, id)
                if (
                  lazySheetMeta(state, pendingCopySource) &&
                  !(state.formulaMode && state.flags.preloadComplete)
                ) {
                  state.streamAliases.set(id, pendingCopySource)
                  const resident = state.loadedRanges.get(pendingCopySource)
                  if (resident) state.loadedRanges.set(id, resident)
                  // The copy becomes active before this handler ran; its
                  // first viewport load found no meta and bailed.
                  setTimeout(() => {
                    if (lazyWorkbookRef.current !== state) return
                    const copy = runtime.univerAPI.getActiveWorkbook()?.getSheetBySheetId(id)
                    if (copy) void loadVisibleRange(runtime, lazyWorkbookRef, copy, setMessage)
                  }, 0)
                }
                pendingCopySource = undefined
              } else {
                recordSheetInsert(state.editJournal, id, name)
                startNewSheetAtBaseZoom(id)
              }
            }
          } else if (event.id === 'sheet.mutation.remove-sheet') {
            if (typeof params.subUnitId === 'string') {
              recordSheetRemove(state.editJournal, params.subUnitId)
              threadStore.removeSheet(params.subUnitId)
              serverAnchorStore.removeSheet(params.subUnitId)
            }
          } else if (event.id === 'sheet.mutation.set-worksheet-order') {
            recordSheetOrderChange(state.editJournal)
          } else if (event.id === 'sheet.mutation.set-worksheet-hidden') {
            const hidden = (params as { hidden?: number | boolean }).hidden
            if (typeof params.subUnitId === 'string' && hidden !== undefined) {
              const originallyHidden =
                state.file.sheets.find((sheet) => sheet.id === params.subUnitId)?.hidden ?? false
              recordSheetHidden(
                state.editJournal,
                params.subUnitId,
                hidden === true || hidden === 1,
                originallyHidden,
              )
            }
          } else if (event.id === 'sheet.mutation.set-tab-color') {
            if (typeof params.subUnitId === 'string') {
              recordSheetTabColor(
                state.editJournal,
                params.subUnitId,
                (params as { color?: unknown }).color,
                state.file.sheets.find((sheet) => sheet.id === params.subUnitId)?.tabColor,
              )
            }
          } else if (typeof params.subUnitId === 'string' && typeof params.name === 'string') {
            const originalName = state.file.sheets.find(
              (sheet) => sheet.id === params.subUnitId,
            )?.name
            // The live sync matches series refs against live sheet names, so
            // in-memory refs must follow the rename (the file's own c:f refs
            // are rewritten independently at save time).
            const previousName =
              state.editJournal.sheets.renamed.get(params.subUnitId) ??
              state.editJournal.sheets.added.get(params.subUnitId)?.name ??
              originalName
            recordSheetRename(state.editJournal, params.subUnitId, params.name, originalName)
            if (previousName !== undefined && previousName !== params.name) {
              renameChartRefsForSheet(state, previousName, params.name)
              // server comment / in-file labels name the live sheet
              serverAnchorStore.sheetRenamed(params.subUnitId)
            }
          }
          setPendingEdits(journalSize(state.editJournal))
          return
        }
        // Move-range carries its sheet ids inside from/to, not at top level.
        if (event.id === MOVE_RANGE_MUTATION) {
          const move = event.params as
            | {
                from?: { subUnitId?: string; value?: unknown }
                to?: { subUnitId?: string; value?: unknown }
                fromRange?: IRange
                toRange?: IRange
              }
            | undefined
          const fromSheet = move?.from?.subUnitId ?? params.subUnitId
          const toSheet = move?.to?.subUnitId ?? params.subUnitId
          const fromRange = move?.fromRange ?? matrixBounds(move?.from?.value)
          const toRange = move?.toRange ?? matrixBounds(move?.to?.value)
          if (fromSheet && fromRange) journalRangeSnapshot(runtime, state, fromSheet, fromRange)
          if (toSheet && toRange) journalRangeSnapshot(runtime, state, toSheet, toRange)
          if (fromSheet && fromRange && toSheet && toRange) {
            threadStore.moveRange(fromSheet, fromRange, toSheet, toRange)
            serverAnchorStore.moveRange(fromSheet, fromRange, toSheet, toRange)
          }
          // Moved cells feed charts too, same as value mutations.
          if (fromSheet && fromRange) queueChartDataSync(fromSheet, fromRange)
          if (toSheet && toRange) queueChartDataSync(toSheet, toRange)
          setPendingEdits(journalSize(state.editJournal))
          return
        }
        // Workbook-level: defined-name mutations carry no subUnitId.
        if (DEFINED_NAME_MUTATIONS.has(event.id)) {
          recordDefinedNamesChange(state.editJournal)
          setPendingEdits(journalSize(state.editJournal))
          return
        }
        // The sheets-note mutations name their sheet `sheetId`, not
        // `subUnitId` — they must be handled before the generic subUnitId
        // guard, which silently swallowed every note edit (notes changed on
        // screen but never reached the save).
        if (NOTE_MUTATIONS.has(event.id)) {
          const noteSheetId = (params as { sheetId?: string }).sheetId ?? params.subUnitId
          if (noteSheetId) {
            recordNoteChange(state.editJournal, noteSheetId)
            setPendingEdits(journalSize(state.editJournal))
          }
          return
        }
        // A table filter mutation names its table, not a sheet (no subUnitId),
        // so it must be handled before the generic subUnitId guard below.
        if (event.id === TABLE_FILTER_MUTATION) {
          if (journalTableFilterMutation(runtime, state, event.params)) {
            setPendingEdits(journalSize(state.editJournal))
          }
          return
        }
        if (!params.subUnitId) return
        // Univer moves floats on scroll, but their pixel spans are measured
        // at install time, and auto heights and filters change them. Resizes
        // and hidden lines refresh below, inserts and deletes after shifting
        // the anchors.
        if ((autoHeight || filter) && installedVisualCount(params.subUnitId) > 0) {
          requestVisualInstall()
        }
        if (autoHeight) return // Derived layout, never a journal entry.
        if (axisAttr) {
          const attrParams = event.params as {
            ranges?: IRange[]
            rowHeight?: number | Record<number, number>
            colWidth?: number | Record<number, number>
            autoHeightInfo?: number | Record<number, number>
          }
          const uniform = axisAttr.axis === 'row' ? attrParams.rowHeight : attrParams.colWidth
          const toFileSize = (pixels: number): number => axisFileSize(axisAttr.axis, pixels)
          for (const range of attrParams.ranges ?? []) {
            const start = axisAttr.axis === 'row' ? range.startRow : range.startColumn
            const end = axisAttr.axis === 'row' ? range.endRow : range.endColumn
            if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) continue
            if (end - start >= 100_000) continue
            const sizeKind = axisAttr.axis === 'row' ? 'set-row-size' : 'set-col-size'
            if (axisAttr.kind === 'hidden') {
              recordStructuralOp(state.editJournal, params.subUnitId, {
                kind: axisAttr.axis === 'row' ? 'set-rows-hidden' : 'set-cols-hidden',
                start,
                end,
                hidden: axisAttr.hidden === true,
              })
            } else if (axisAttr.kind === 'auto-size') {
              // Setting an explicit height ALSO emits this mutation with
              // autoHeightInfo=0 (auto off) — only auto ON resets the height.
              const info = attrParams.autoHeightInfo
              if (typeof info === 'number') {
                if (info === 1) {
                  recordStructuralOp(state.editJournal, params.subUnitId, {
                    kind: sizeKind,
                    start,
                    end,
                    size: null,
                  })
                }
              } else if (info && typeof info === 'object') {
                const rows = runtime.univerAPI
                  .getActiveWorkbook()
                  ?.getSheetBySheetId(params.subUnitId)
                  ?.getSheet()
                  .getRowManager()
                for (let line = start; line <= end; line += 1) {
                  if (info[line] === 0) {
                    // Undoing an auto-fit turns auto off again and sends no
                    // height: the row shows its own height once more, so that
                    // is what the save writes, not the fit it replaces.
                    const pixels = rows?.getRow(line)?.h
                    recordStructuralOp(state.editJournal, params.subUnitId, {
                      kind: sizeKind,
                      start: line,
                      end: line,
                      size: typeof pixels === 'number' && pixels > 0 ? toFileSize(pixels) : null,
                    })
                    continue
                  }
                  // An undo restores "never set", which is auto as well.
                  recordStructuralOp(state.editJournal, params.subUnitId, {
                    kind: sizeKind,
                    start: line,
                    end: line,
                    size: null,
                  })
                }
              }
            } else if (typeof uniform === 'number') {
              recordStructuralOp(state.editJournal, params.subUnitId, {
                kind: sizeKind,
                start,
                end,
                size: toFileSize(uniform),
              })
            } else if (uniform && typeof uniform === 'object') {
              // Per-line sizes (undo restores): one op per line in the range.
              for (let line = start; line <= end; line += 1) {
                const pixels = uniform[line]
                if (typeof pixels !== 'number') continue
                recordStructuralOp(state.editJournal, params.subUnitId, {
                  kind: sizeKind,
                  start: line,
                  end: line,
                  size: toFileSize(pixels),
                })
              }
            }
          }
          // Fixed float layouts do not follow cell visibility/size changes by themselves.
          if (installedVisualCount(params.subUnitId) > 0) requestVisualInstall()
          // Resizes and hidden lines move the automatic page boundaries.
          if (pageBreakLayersRef.current.has(params.subUnitId)) {
            installPageBreakLayers(params.subUnitId)
          }
          setPendingEdits(journalSize(state.editJournal))
          return
        }
        if (filter) {
          recordFilterChange(state.editJournal, params.subUnitId)
          if (
            event.id === 'sheet.mutation.set-filter-range' &&
            isLargeFilterSheet(state, params.subUnitId)
          ) {
            const worksheet = runtime.univerAPI
              .getActiveWorkbook()
              ?.getSheetBySheetId(params.subUnitId)
            if (worksheet) extendLargeFilterRange(runtime, state, worksheet)
          }
          if (event.id === 'sheet.mutation.remove-filter') {
            resetLargeFilter(state, params.subUnitId)
            const worksheet = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()
            if (worksheet?.getSheetId() === params.subUnitId) {
              void loadVisibleRange(runtime, lazyWorkbookRef, worksheet, setMessage)
            }
          }
          setPendingEdits(journalSize(state.editJournal))
          return
        }
        // The save moves these rules in the file by itself (rule-moves.ts).
        if (params.movedInFile) return
        if (CF_MUTATIONS.has(event.id)) {
          recordCfChange(state.editJournal, params.subUnitId)
          setPendingEdits(journalSize(state.editJournal))
          return
        }
        if (DV_MUTATIONS.has(event.id)) {
          if (params.subUnitId) {
            recordDvChange(state.editJournal, params.subUnitId)
            setPendingEdits(journalSize(state.editJournal))
          }
          return
        }
        // the freeze a split sheet holds aside is still the sheet's own: saved like one
        const heldFreeze = event.id === HELD_FREEZE_MUTATION
        if (event.id === SET_FROZEN_MUTATION || heldFreeze) {
          const freeze = event.params as
            | {
                subUnitId?: string
                startRow?: number
                startColumn?: number
                ySplit?: number
                xSplit?: number
              }
            | undefined
          if (isViewSplit(event.params)) {
            // A view split is no freeze of the sheet: nothing to journal or
            // save. Its panes stay on screen like frozen ones, so the
            // streaming eviction guard and strip loaders keep and fetch
            // them, wherever the top pane's rows start; once it ends, the
            // sheet's own freeze is what they keep again.
            if (freeze?.subUnitId) {
              setSplitPanes(
                state,
                freeze.subUnitId,
                splitRef.current?.sheetId() === freeze.subUnitId ? panesOfFreeze(freeze) : null,
              )
              state.frozenStripKeys.delete(freeze.subUnitId)
              state.frozenStripKeys.delete('row:' + freeze.subUnitId)
              const splitSheet = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()
              if (splitSheet?.getSheetId() === freeze.subUnitId) {
                void loadVisibleRange(runtime, lazyWorkbookRef, splitSheet, setMessage)
              }
            }
            return
          }
          // the sheet's own freeze (the split controller has already let a
          // split go when one takes its place)
          if (freeze?.subUnitId && !heldFreeze) setSplitPanes(state, freeze.subUnitId, null)
          // Recording from the mutation (not the ribbon handler) keeps the
          // journal in step with Univer's undo/redo of the freeze.
          if (freeze?.subUnitId && !isSheetRemoved(state.editJournal, freeze.subUnitId)) {
            recordPageSetup(state.editJournal, freeze.subUnitId, {
              frozenRows: Math.max(0, freeze.ySplit ?? 0),
              frozenColumns: Math.max(0, freeze.xSplit ?? 0),
            })
            setPendingEdits(journalSize(state.editJournal))
          }
          return
        }
        if (event.id === TOGGLE_GRIDLINES_MUTATION) {
          const gridlines = event.params as
            { subUnitId?: string; showGridlines?: number } | undefined
          if (
            gridlines?.subUnitId &&
            gridlines.showGridlines !== undefined &&
            !isSheetRemoved(state.editJournal, gridlines.subUnitId)
          ) {
            recordPageSetup(state.editJournal, gridlines.subUnitId, {
              showGridlines: gridlines.showGridlines === 1,
            })
            setPendingEdits(journalSize(state.editJournal))
          }
          return
        }
        if (event.id === SET_RIGHT_TO_LEFT_MUTATION) {
          // Journaling from the mutation (not the ribbon handler) keeps the
          // save in step with Univer's own undo/redo of the direction flip;
          // the rebuild also re-runs the mirrored viewport anchors, which
          // undo/redo dispatches without the command's render side effects.
          const rtl = event.params as { subUnitId?: string; rightToLeft?: number } | undefined
          if (
            rtl?.subUnitId &&
            rtl.rightToLeft !== undefined &&
            !isSheetRemoved(state.editJournal, rtl.subUnitId)
          ) {
            recordPageSetup(state.editJournal, rtl.subUnitId, {
              rightToLeft: rtl.rightToLeft === 1,
            })
            setPendingEdits(journalSize(state.editJournal))
          }
          refreshSheetRender(runtime)
          // the mirrored boxes are worked out at install time too
          requestVisualInstall()
          return
        }
        if (event.id === SET_ZOOM_OPERATION || event.id === SET_ZOOM_COMMAND) {
          // Excel persists the normal-view zoom in the file; without this the
          // save keeps the stored zoom and the post-save session reload snaps
          // the view back to it.
          const zoom = event.params as { subUnitId?: string; zoomRatio?: number } | undefined
          if (
            zoom?.subUnitId &&
            typeof zoom.zoomRatio === 'number' &&
            Number.isFinite(zoom.zoomRatio) &&
            !isSheetRemoved(state.editJournal, zoom.subUnitId)
          ) {
            recordPageSetup(state.editJournal, zoom.subUnitId, {
              // the percent the user sees, which is Excel's (zoom-range.ts)
              zoomScale: percentFromRatio(zoom.zoomRatio),
            })
            setPendingEdits(journalSize(state.editJournal))
          }
          return
        }
        if (event.id === REORDER_RANGE_MUTATION) {
          if (params.range) {
            journalRangeSnapshot(runtime, state, params.subUnitId, params.range, params.order)
            // Sorted cells feed charts too, same as value mutations.
            queueChartDataSync(params.subUnitId, params.range)
            setPendingEdits(journalSize(state.editJournal))
          }
          return
        }
        if (rowColumn || event.id === MOVE_ROWS_MUTATION) {
          let structuralOp: StructuralJournalOp
          if (rowColumn) {
            const range = params.range
            if (!range) return
            const index = rowColumn.axis === 'row' ? range.startRow : range.startColumn
            const count =
              rowColumn.axis === 'row'
                ? range.endRow - range.startRow + 1
                : range.endColumn - range.startColumn + 1
            if (count <= 0) return
            structuralOp = { kind: rowColumn.kind, index, count }
            const edit = event.params as { trigger?: string; shortenedTables?: number[] }
            if (rowColumn.kind === 'insert-rows' && edit.trigger === UNDO_COMMAND) {
              const done = undoneDeleteParamsOf(runtime, params.unitId, range) as
                typeof edit | undefined
              if (done?.shortenedTables?.length) {
                structuralOp = { ...structuralOp, undo: done.shortenedTables }
              }
            } else if (rowColumn.kind === 'remove-rows' && edit.trigger !== UNDO_COMMAND) {
              // Kept on the undo stack with the mutation, which a save carries.
              edit.shortenedTables = tablesShortenedByDelete(
                tablesOnScreen(state, params.subUnitId),
                { start: range.startRow, end: range.endRow },
              )
            }
          } else {
            const move = event.params as
              | {
                  sourceRange?: IRange
                  targetRange?: IRange
                  trigger?: string
                  joinedTables?: number[] | undefined
                }
              | undefined
            if (!move?.sourceRange || !move.targetRange) return
            const index = move.sourceRange.startRow
            const count = move.sourceRange.endRow - move.sourceRange.startRow + 1
            const before = move.targetRange.startRow
            if (count <= 0 || (before >= index && before <= index + count)) return
            structuralOp = { kind: 'move-rows', index, count, before }
            if (move.trigger === UNDO_COMMAND) {
              // Undoing a move from before the last save takes its rows out of
              // the tables they joined, noted when it ran.
              const done = redoParamsOf(runtime, params.unitId, move) as typeof move | undefined
              structuralOp = { ...structuralOp, undo: done?.joinedTables ?? true }
            } else {
              // Kept on the undo stack with the mutation, which a save carries.
              move.joinedTables = tablesJoinedByMove(
                tablesOnScreen(state, params.subUnitId),
                structuralOp,
              )
            }
          }
          const structuralSheetId = params.subUnitId
          // Refs are matched by live sheet name (they follow renames).
          const structuralSheetName =
            runtime.univerAPI
              .getActiveWorkbook()
              ?.getSheetBySheetId(structuralSheetId)
              ?.getSheetName() ??
            state.file.sheets.find((sheet) => sheet.id === structuralSheetId)?.name
          // Undo of a filled insert (see below) must still cancel the insert:
          // drop the fill op so the inverse remove meets the insert itself.
          let dropped: StructuralJournalOp | undefined
          if (rowColumn && rowColumn.kind.startsWith('remove')) {
            const ops = state.editJournal.structuralOps.get(structuralSheetId)
            const fill = ops?.[ops.length - 1]
            const insert = ops?.[ops.length - 2]
            const rows = rowColumn.axis === 'row'
            if (
              fill &&
              insert &&
              'level' in fill &&
              fill.kind === (rows ? 'set-rows-outline' : 'set-cols-outline') &&
              'index' in insert &&
              insert.kind === (rows ? 'insert-rows' : 'insert-cols') &&
              insert.index === structuralOp.index &&
              insert.count === structuralOp.count &&
              fill.start === structuralOp.index &&
              fill.end === structuralOp.index + structuralOp.count - 1
            ) {
              dropped = ops.pop()
            }
          }
          const undoing =
            (event.params as { trigger?: string } | undefined)?.trigger === UNDO_COMMAND
          if (undoing) undoneStep = runningUndoStep(runtime, params.unitId)
          else noteStructuralEdit(state, structuralSheetId, structuralOp, event.params)
          const undone = recordStructuralOp(
            state.editJournal,
            structuralSheetId,
            structuralOp,
            structuralSheetName,
            undoing,
          )
          // the insert stayed, and its fill with it: the undo of this needs both
          if (dropped && undone === null)
            state.editJournal.structuralOps.get(structuralSheetId)?.splice(-1, 0, dropped)
          // The same undo then writes the rows' cells back, which the journal
          // has already put back its own way.
          undoneDelete =
            undoing &&
            undone !== null &&
            rowColumn?.kind.startsWith('insert') &&
            'index' in structuralOp
              ? {
                  sheetId: structuralSheetId,
                  axis: rowColumn.axis,
                  start: structuralOp.index,
                  end: structuralOp.index + structuralOp.count - 1,
                }
              : null
          if (undoneDelete) {
            queueMicrotask(() => {
              undoneDelete = null
            })
          }
          if (structuralOp.kind === 'move-rows') {
            const outline = sheetOutline(state, structuralSheetId)
            moveOutlineEntries(
              outline.rows,
              structuralOp.index,
              structuralOp.count,
              structuralOp.before,
            )
            outline.version += 1
          }
          if (rowColumn) {
            const outline = sheetOutline(state, structuralSheetId)
            const entries = rowColumn.axis === 'row' ? outline.rows : outline.cols
            const { index, count } = structuralOp
            if (rowColumn.kind.startsWith('remove')) {
              const removed = [...entries].filter(([at]) => at >= index && at < index + count)
              whenUndone(structuralOp, () => {
                for (let at = index; at < index + count; at += 1) entries.delete(at)
                for (const [at, entry] of removed) entries.set(at, entry)
              })
            }
            const filled = shiftOutlineEntries(
              entries,
              index,
              rowColumn.kind.startsWith('insert') ? count : -count,
            )
            // An undone delete brings the file's own outline back.
            if (filled > 0 && undone === null) {
              recordStructuralOp(state.editJournal, structuralSheetId, {
                kind: rowColumn.axis === 'row' ? 'set-rows-outline' : 'set-cols-outline',
                start: structuralOp.index,
                end: structuralOp.index + structuralOp.count - 1,
                level: filled,
              })
            }
            outline.version += 1
          }
          threadStore.applyStructuralOp(structuralSheetId, structuralOp)
          serverAnchorStore.applyStructuralOp(structuralSheetId, structuralOp)
          // File visuals shift on-screen too (the save shifts the file's own
          // anchors and c:f refs independently); keeping the in-memory copy in
          // the new space keeps the preview and the live data sync honest.
          state.file.visuals.forEach((visual, at) => {
            state.file.visuals[at] = shiftVisualForStructuralOp(
              visual,
              structuralSheetId,
              structuralSheetName,
              structuralOp,
              undone,
            )
          })
          refreshLazyVisuals(state)
          // Allow-edit ranges are kept in screen space; the page-break
          // overlay's boundaries moved with the rows/columns too.
          const protectedRanges = state.sheetProtectedRanges.get(structuralSheetId)
          if (protectedRanges) {
            state.sheetProtectedRanges.set(
              structuralSheetId,
              shiftOrRestore(
                [`protected ${structuralSheetId}`],
                protectedRanges,
                structuralOp,
                undone,
                (ranges) => mapProtectedRanges(ranges, [structuralOp]),
              ),
            )
          }
          if (pageBreakLayersRef.current.has(structuralSheetId)) {
            installPageBreakLayers(structuralSheetId)
          }
          // Univer shifted its installed cells itself, but the loaded-range
          // bookkeeping and frozen strip are now stale — refetch the viewport
          // through the updated coordinate mapping. Moves are exempt: they
          // are gated to fully loaded sheets, and the refetch would re-install
          // cells through undoable commands, burying the move's undo entry.
          // A fully loaded sheet has nothing to fetch either: reading it again
          // drops formulas an undo just restored and makes the sheet filter
          // grow past its table.
          const loadedRange = state.loadedRanges.get(params.subUnitId)
          if (
            loadedRange &&
            state.flags.preloadComplete &&
            !state.decorationsPendingSheets.has(params.subUnitId)
          ) {
            const { kind } = structuralOp
            state.loadedRanges.set(params.subUnitId, {
              ...loadedRange,
              endRow: loadedRange.endRow + (kind === 'insert-rows' ? structuralOp.count : 0),
              endColumn: loadedRange.endColumn + (kind === 'insert-cols' ? structuralOp.count : 0),
            })
          } else if (structuralOp.kind !== 'move-rows') {
            state.loadedRanges.delete(params.subUnitId)
            state.frozenStripKeys.delete(params.subUnitId)
            state.frozenStripKeys.delete('row:' + params.subUnitId)
          }
          // Pinned closure values shift with the model; pinned formulas are
          // dropped — Univer rewrote their references in the model, so a
          // stale snapshot must not be re-applied after eviction.
          const pinnedClosure = state.closure.pinned.get(params.subUnitId)
          if (pinnedClosure && 'index' in structuralOp) {
            const shifted = shiftPinnedCells(pinnedClosure, structuralOp)
            for (const [key, cell] of [...shifted]) {
              if (cell.f !== undefined) shifted.delete(key)
            }
            state.closure.pinned.set(params.subUnitId, shifted)
            if (rowColumn?.kind.startsWith('remove')) {
              const { index, count } = structuralOp
              const removed = [...pinnedClosure].filter(([key, cell]) => {
                const line = Number(key.split(':')[rowColumn.axis === 'row' ? 0 : 1])
                return line >= index && line < index + count && cell.f === undefined
              })
              whenUndone(structuralOp, () => {
                const pinned = state.closure.pinned.get(structuralSheetId) ?? []
                state.closure.pinned.set(structuralSheetId, new Map([...pinned, ...removed]))
              })
            }
          }
          if (undone) restoreRemoved(undone)
          // The recalc fallback reads the on-disk file; structural edits
          // desync every coordinate, so its overlays must not re-apply.
          state.recalc.overlay.clear()
          state.recalc.formulaCells.clear()
          const activeSheet = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()
          if (activeSheet?.getSheetId() === params.subUnitId) {
            void loadVisibleRange(runtime, lazyWorkbookRef, activeSheet, setMessage)
          }
          setPendingEdits(journalSize(state.editJournal))
          return
        }
        if (merge) {
          for (const range of params.ranges ?? []) {
            if (range.endRow < range.startRow || range.endColumn < range.startColumn) continue
            if (
              merge === 'merge-cells' &&
              range.endRow === range.startRow &&
              range.endColumn === range.startColumn
            ) {
              continue
            }
            recordStructuralOp(state.editJournal, params.subUnitId, {
              kind: merge,
              range: {
                startRow: range.startRow,
                endRow: range.endRow,
                startColumn: range.startColumn,
                endColumn: range.endColumn,
              },
            })
          }
          setPendingEdits(journalSize(state.editJournal))
          return
        }
        // Copy-sheet batches a large source's cellData into follow-up chunk
        // mutations; the save clones the worksheet part, so journaling them
        // as edits would duplicate (and re-encode) content the clone covers.
        // A >20k-cell paste (and its undo/redo) splits into chunks with the
        // same flag but runs them as plain mutations; copy-sheet's real local
        // pass is the idle re-run, which carries onlyLocal.
        const chunkOptions = event.options as { onlyLocal?: boolean } | undefined
        if (
          (event.params as { __splitChunk__?: boolean } | undefined)?.__splitChunk__ &&
          chunkOptions?.onlyLocal
        ) {
          return
        }
        const undoing = (event.params as { trigger?: string } | undefined)?.trigger === UNDO_COMMAND
        if (undoing) undoneStep = runningUndoStep(runtime, params.unitId)
        else if (event.id === SET_RANGE_VALUES_MUTATION) {
          noteFormulaCellEdits(state, params.subUnitId, params.cellValue, event.params)
          rememberJournalBefore(state, event.params as object)
        }
        const recorded =
          event.id === SET_NUMFMT_MUTATION
            ? recordSetNumfmt(state.editJournal, params.subUnitId, params)
            : event.id === REMOVE_NUMFMT_MUTATION
              ? recordRemoveNumfmt(state.editJournal, params.subUnitId, params)
              : recordSetRangeValues(
                  state.editJournal,
                  params.subUnitId,
                  undoing
                    ? withoutFileCells(state, params.subUnitId, params.cellValue, undoneDelete)
                    : params.cellValue,
                  sharedFormulaResolverFor(runtime, params.subUnitId),
                )
        if (event.id === SET_RANGE_VALUES_MUTATION && undoing) {
          restoreJournalBefore(state, event.params as object)
        }
        setPendingEdits(journalSize(state.editJournal))
        if (recorded.length === 0) {
          const bounds = cellValueBounds(params.cellValue)
          if (bounds) queueChartDataSync(params.subUnitId, bounds)
          return
        }
        const contentEdited = recorded.some(
          (entry) => entry.hasValue || entry.formula !== undefined,
        )
        if (contentEdited) {
          const valueEntries = recorded.filter(
            (entry) => entry.hasValue || entry.formula !== undefined,
          )
          queueChartDataSync(params.subUnitId, {
            startRow: Math.min(...valueEntries.map((entry) => entry.row)),
            endRow: Math.max(...valueEntries.map((entry) => entry.row)),
            startColumn: Math.min(...valueEntries.map((entry) => entry.column)),
            endColumn: Math.max(...valueEntries.map((entry) => entry.column)),
          })
          // Sparkline values read live from the grid — re-render them too.
          if (
            state.editJournal.sparklineAdds.length > 0 ||
            state.file.sheets.some((sheet) => sheet.sparklines.length > 0) ||
            [...(state.deferredSparklines?.values() ?? [])].some((groups) => groups.length > 0)
          ) {
            queueSparklineInstall(
              runtime,
              lazyWorkbookRef,
              sparklineDisposablesRef,
              sparklineTimerRef,
            )
          }
        }
        if (
          !state.formulaMode &&
          contentEdited &&
          formulaClosureStatus(
            state,
            runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId(),
          ) === 'unavailable' &&
          state.recalc.failures < RECALC_MAX_FAILURES
        ) {
          queueFormulaRecalc(runtime, lazyWorkbookRef, setMessage)
        } else if (
          !state.formulaMode &&
          formulaClosureStatus(state, params.subUnitId) !== 'active' &&
          recorded.some((entry) => entry.formula)
        ) {
          setMessage(t('appFormulaRecordedPartial'))
        }
      },
    )
    const undoDisposable = runtime.univerAPI.addEvent(runtime.univerAPI.Event.Undo, () => {
      const state = lazyWorkbookRef.current
      if (state && undoneStep) {
        restoreHeldFormulas(state, undoneStep)
        setPendingEdits(journalSize(state.editJournal))
      }
      undoneStep = undefined
    })
    const refuse = refuseWith(setMessage, showToast)
    const rowActionContext = { runtime, lazyWorkbookRef, setMessage, refuse }
    const structuralDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.BeforeCommandExecute,
      (event) => {
        const state = lazyWorkbookRef.current
        if (event.cancel || journalSuppression.active || !state) return
        if (refusedDuringChange(event, refuse)) return
        if (event.id === SET_NUMFMT_MUTATION || event.id === REMOVE_NUMFMT_MUTATION) {
          if (!numfmtMutationWithinBudget(event.params)) {
            event.cancel = true
            setMessage(t('appNumfmtRangeTooLarge'))
          }
          return
        }
        if (event.id === SET_RANGE_VALUES_COMMAND || event.id === SET_RANGE_VALUES_MUTATION) {
          // Quadratic array-criteria formulas (distinct-count COUNTIF idioms
          // over 80k+ rows) freeze the main-thread formula engine for
          // minutes; block them at the edit gate. The AI path is rejected
          // earlier with a model-facing message — this covers typing, and the
          // mutation id covers paste/autofill, which apply mutations directly.
          // Engine-derived mutations (result apply, reference rewrites) carry
          // fromFormula and only restate formulas that already passed.
          const options = event.options as { fromFormula?: boolean } | undefined
          if (options?.fromFormula) return
          const params = event.params as
            { subUnitId?: string; value?: unknown; cellValue?: unknown } | undefined
          const formulas = collectCellFormulaTexts(params?.value ?? params?.cellValue)
          if (formulas.length > 0) {
            const subUnitId =
              params?.subUnitId ??
              runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
            const hostName =
              state.file.sheets.find((candidate) => candidate.id === subUnitId)?.name ?? ''
            const costSheets = state.file.sheets.map((candidate) => ({
              name: candidate.name,
              rows: candidate.rowCount,
              columns: candidate.columnCount,
            }))
            if (
              formulas.some(
                (formula) => quadraticFormulaError(formula, hostName, costSheets) !== null,
              )
            ) {
              event.cancel = true
              setMessage(t('appFormulaTooExpensive'))
            }
          }
          return
        }
        if (CF_RULE_COMMAND_PATTERN.test(event.id)) {
          // The Univer panel offers rules base OOXML cannot hold (x14-only
          // icon sets, date-occurring, equal/notEqual average, …); block them
          // here instead of failing the whole save later.
          const rule = (
            event.params as
              | {
                  rule?: { rule?: Record<string, unknown> & { type?: string; config?: unknown } }
                }
              | undefined
          )?.rule?.rule
          if (rule?.type === 'iconSet' && !iconSetSaveable(rule.config)) {
            event.cancel = true
            setMessage(t('appIconSetUnsupported'))
            return
          }
          if (rule && cfRuleUnsaveableReason(rule) !== null) {
            event.cancel = true
            setMessage(t('appCfRuleUnsaveable'))
          }
          return
        }
        if (STRUCTURAL_EDIT_COMMAND_PATTERN.test(event.id)) {
          // Row/column inserts/removals and merges are allowed in every load
          // mode: viewport reads translate screen ↔ file coordinates through
          // the journaled operation stream (view-transform.ts), and the save
          // replays the same stream against the file. Sheets carrying pivot
          // tables are the exception — a shift would desync the baked pivot
          // output from its definition.
          const subUnitId =
            (event.params as { subUnitId?: string } | undefined)?.subUnitId ??
            runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
          if (rowActionRunning()) return
          const sheet = state.file.sheets.find((candidate) => candidate.id === subUnitId)
          if (sheet && sheet.pivotRanges.length > 0) {
            event.cancel = true
            setMessage(t('appPivotSheetNoStructural'))
            return
          }
          const gridWorkbook = runtime.univerAPI.getActiveWorkbook()
          const gridSheet = subUnitId ? gridWorkbook?.getSheetBySheetId(subUnitId) : undefined
          const commandRange =
            (event.params as { range?: IRange } | undefined)?.range ??
            gridWorkbook?.getActiveRange()?.getRange()
          if (subUnitId && event.id.startsWith('sheet.command.add-worksheet-merge')) {
            const merges =
              (event.params as { selections?: IRange[] } | undefined)?.selections ??
              (commandRange ? [commandRange] : [])
            const tables = tablesOnScreen(state, subUnitId)
            if (merges.some((area) => tables.some((table) => areasIntersect(table, area)))) {
              event.cancel = true
              refuse('appMergeOverTable')
              return
            }
          }
          if (!gridSheet || !commandRange || !event.id.startsWith('sheet.command.remove-row')) {
            return
          }
          const plan = planSheetRowDelete(state, gridSheet, {
            start: commandRange.startRow,
            end: commandRange.endRow,
          })
          if (plan.kind === 'refuse') {
            event.cancel = true
            refuse(plan.messageKey)
            return
          }
          // The confirm command only asks; the delete it runs comes back here.
          if (plan.kind === 'steps' && !event.id.endsWith('-confirm')) {
            event.cancel = true
            void runRowDelete(rowActionContext, gridSheet, plan)
          }
          return
        }
        if (
          SORT_COMMAND_PATTERN.test(event.id) ||
          FILTER_COMMAND_PATTERN.test(event.id) ||
          event.id === OPEN_FILTER_PANEL_OPERATION ||
          event.id === MOVE_RANGE_COMMAND ||
          event.id === MOVE_ROWS_COMMAND ||
          RANGE_SHIFT_COMMAND_PATTERN.test(event.id)
        ) {
          const subUnitId =
            (event.params as { subUnitId?: string } | undefined)?.subUnitId ??
            runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
          const isAddedSheet =
            subUnitId !== undefined && state.editJournal.sheets.added.has(subUnitId)
          const isFilter =
            FILTER_COMMAND_PATTERN.test(event.id) || event.id === OPEN_FILTER_PANEL_OPERATION
          if (event.id === SET_FILTER_RANGE_COMMAND && subUnitId !== undefined) {
            const range = (event.params as { range?: IRange } | undefined)?.range
            if (range && filterCrossesTable(tablesOnScreen(state, subUnitId), range)) {
              event.cancel = true
              refuse('appTableFilterRange')
              return
            }
          }
          // Filtering only hides rows, so it is safe on the complete data
          // even without live formulas — after a full preload it unlocks.
          // The panel itself is also gated: opened mid-stream it builds its
          // by-value counts from whatever happens to be loaded and reports
          // them as the column's content (24 rows of a value
          // whose real count was 125, 2 008 phantom blanks).
          if (isFilter && !isAddedSheet && !state.flags.preloadComplete) {
            // A silent footer note read as "filtering is broken" — raise an
            // explicit offer to fully load instead.
            // Formula-mode workbooks preload automatically at open — the gate
            // only holds during that brief window. Any other running
            // preload (Load all, Print / PDF export) shows the same notice.
            const verdict = fullLoadGate({
              formulaMode: state.formulaMode,
              preloadRunning: state.flags.preloadRunning,
              cellCounts: workbookCellCounts(state.file.sheets),
            })
            if (verdict === 'workbookTooLarge' && subUnitId !== undefined) {
              const workbook = runtime.univerAPI.getActiveWorkbook()
              const worksheet = workbook?.getSheetBySheetId(subUnitId)
              const current = () => {
                const protection = effectiveSheetProtection(state, subUnitId)
                return (
                  lazyWorkbookRef.current === state &&
                  !state.file.readOnly &&
                  !isViewOnly() &&
                  !!protection &&
                  (!protection.protected || protection.allow.autoFilter)
                )
              }
              if (!current()) {
                event.cancel = true
                return
              }
              const finish = async () => {
                if (!current()) return
                setPendingEdits(journalSize(state.editJournal))
                if (
                  workbook &&
                  worksheet &&
                  workbook.getActiveSheet()?.getSheetId() === subUnitId
                ) {
                  // Streamed filters update the visibility mask outside the journal.
                  if (visualDisposablesRef.current.length > 0) requestVisualInstall()
                  const range = filterModelFor(runtime, worksheet)?.getRange()
                  const anchor = getScrollAnchor(workbook, worksheet)
                  const column = anchor?.column ?? 0
                  if (range && anchor?.row !== range.startRow) {
                    worksheet.scrollToCell(range.startRow, column)
                  }
                  await loadVisibleRange(
                    runtime,
                    lazyWorkbookRef,
                    worksheet,
                    setMessage,
                    range ? { row: range.startRow, column } : undefined,
                  )
                }
                if (current()) setMessage(t('appReadyInitial'))
              }
              if (event.id === OPEN_FILTER_PANEL_OPERATION && worksheet) {
                const column = (event.params as { col?: number } | undefined)?.col
                if (typeof column === 'number') {
                  const target = streamedFilterTarget(
                    runtime,
                    state,
                    worksheet,
                    column,
                    async (criteria) => {
                      await setLargeFilterCriteria(
                        runtime,
                        state,
                        worksheet,
                        column,
                        criteria,
                        current,
                      )
                      if (!current()) return
                      await runtime.univerAPI.executeCommand('sheet.operation.close-filter-panel')
                      await finish()
                    },
                  )
                  if (target) prepareLargeFilterPanel(runtime, lazyWorkbookRef, target)
                }
              }
              const action = worksheet ? largeFilterAction(event.id, event.params, worksheet) : null
              if (!action) return
              event.cancel = true
              setMessage(t('appLargeFilterApplying'))
              void action(runtime, state, current)
                .then(finish)
                .catch((error: unknown) => setMessage(String(error)))
              return
            }
            event.cancel = true
            if (verdict === 'loading') setMessage(t('appFullLoadRunning'))
            else setFullLoadPrompt(verdict === 'offerFullLoad' ? 'ask' : 'tooLarge')
            return
          }
          if (!isFilter) {
            // move-rows journals as a structural op, not a cell snapshot
            const ranges =
              event.id === MOVE_ROWS_COMMAND
                ? []
                : reorderCommandRanges(
                    event.id,
                    event.params,
                    runtime.univerAPI.getActiveWorkbook()?.getActiveRange()?.getRange(),
                    subUnitId === undefined ? null : lazySheetScreenExtent(state, subUnitId),
                  )
            const verdict = reorderGate({
              formulaMode: state.formulaMode,
              preloadComplete: state.flags.preloadComplete,
              preloadRunning: state.flags.preloadRunning,
              isAddedSheet,
              cellCounts: workbookCellCounts(state.file.sheets),
              rangeCells: largestRangeCells(ranges),
              rangeHasStreamedFormulas: () =>
                subUnitId !== undefined && rangeHasStreamedFormulas(state, subUnitId, ranges),
            })
            if (verdict !== 'allow') {
              event.cancel = true
              if (verdict === 'loading') setMessage(t('appFullLoadRunning'))
              else if (verdict === 'offerFullLoad') setFullLoadPrompt('ask')
              else if (verdict === 'workbookTooLarge') {
                if (event.id === MOVE_RANGE_COMMAND && ranges[0]?.rangeType === RANGE_TYPE.COLUMN) {
                  // A full-column selection border can start a drag-move
                  // next to the header's resize handle. Keep a move blocked
                  // without putting a full-load dialog over the grid.
                  const message = t('appMoveRowsColsUnsaved')
                  setMessage(message)
                  showToast(message, 'error')
                } else setFullLoadPrompt('tooLarge')
              } else if (verdict === 'valueModeFormulas') setMessage(t('appSortValueModeFormulas'))
              else setMessage(t('appSortRangeTooLarge'))
              return
            }
          }
          if (
            (event.id === MOVE_RANGE_COMMAND ||
              event.id === MOVE_ROWS_COMMAND ||
              RANGE_SHIFT_COMMAND_PATTERN.test(event.id)) &&
            state.file.sheets.find((candidate) => candidate.id === subUnitId)?.pivotRanges.length
          ) {
            event.cancel = true
            setMessage(t('appPivotSheetNoMove'))
            return
          }
          if (event.id === MOVE_ROWS_COMMAND && subUnitId !== undefined && !rowActionRunning()) {
            const workbook = runtime.univerAPI.getActiveWorkbook()
            const worksheet = workbook?.getSheetBySheetId(subUnitId)
            const move = worksheet ? rowMoveOf(event.params, worksheet) : null
            if (workbook && move) {
              const outcome = moveTables(
                tablesOnScreen(state, subUnitId),
                move.index,
                move.count,
                move.before,
              )
              if ('refusal' in outcome) {
                event.cancel = true
                refuse(outcome.refusal)
                return
              }
              if (moveSplitsArray(state, subUnitId, move)) {
                event.cancel = true
                refuse('appArrayMoveRows')
                return
              }
              const fixes = rowMoveFixes(state, workbook, subUnitId, move)
              if (fixes) {
                event.cancel = true
                void runRowMove(rowActionContext, workbook, event.params ?? {}, fixes)
                return
              }
            }
          }
          // Univer's Clear / Reapply only know the sheet filter model; a
          // table's own filter lives in the table plugin and follows them.
          if (subUnitId !== undefined && event.id === CLEAR_FILTER_COMMAND) {
            clearSheetTableFilters(runtime, state, subUnitId)
            // On an untouched file nothing is dispatched, so no mutation
            // listener refreshes the count that enables Save.
            setPendingEdits(journalSize(state.editJournal))
          } else if (subUnitId !== undefined && event.id === REAPPLY_FILTER_COMMAND) {
            reapplySheetTableFilters(runtime, state, subUnitId)
            setPendingEdits(journalSize(state.editJournal))
          }
          return
        }
        if (event.id === AUTO_FILL_COMMAND && !state.flags.preloadComplete) {
          const target = (event.params as { targetRange?: IRange } | undefined)?.targetRange
          const subUnitId =
            (event.params as { subUnitId?: string } | undefined)?.subUnitId ??
            runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
          const sheet = state.file.sheets.find((candidate) => candidate.id === subUnitId)
          const loaded = subUnitId === undefined ? undefined : state.loadedRanges.get(subUnitId)
          const ops =
            subUnitId === undefined ? [] : (state.editJournal.structuralOps.get(subUnitId) ?? [])
          const beyondRow = sheet === undefined ? 0 : sheet.rowCount + netAxisDelta(ops, 'row')
          const beyondColumn =
            sheet === undefined ? 0 : sheet.columnCount + netAxisDelta(ops, 'column')
          const covered =
            target !== undefined &&
            (target.startRow >= beyondRow ||
              target.startColumn >= beyondColumn ||
              (loaded !== undefined &&
                target.startRow >= loaded.startRow &&
                target.endRow <= loaded.endRow &&
                target.startColumn >= loaded.startColumn &&
                target.endColumn <= loaded.endColumn))
          if (!covered) {
            event.cancel = true
            setMessage(t('appAutofillStreaming'))
          }
          return
        }
        if (DV_EDIT_COMMAND_PATTERN.test(event.id)) {
          const subUnitId =
            (event.params as { subUnitId?: string } | undefined)?.subUnitId ??
            runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
          const isAddedSheet =
            subUnitId !== undefined && state.editJournal.sheets.added.has(subUnitId)
          // The save rewrites the whole section from Univer's model, so the
          // file's own rules must be in the model before any edit.
          if (!isAddedSheet && (subUnitId === undefined || !state.appliedDvSheets.has(subUnitId))) {
            event.cancel = true
            setMessage(t('appDvNeedsIndexed'))
            return
          }
          // Excel's lists hold one choice per cell.
          const edit = event.params as
            { rule?: { type?: string }; setting?: { type?: string } } | undefined
          if (edit?.rule?.type === 'listMultiple' || edit?.setting?.type === 'listMultiple') {
            event.cancel = true
            refuse('appDvMultiSelect')
          }
          return
        }
        if (STRUCTURE_LOCK_COMMANDS.has(event.id) && workbookStructureLocked(state)) {
          event.cancel = true
          setMessage(t('appWorkbookStructureLocked'))
          return
        }
        if (event.id === COPY_SHEET_COMMAND) {
          const subUnitId =
            (event.params as { subUnitId?: string } | undefined)?.subUnitId ??
            runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
          const isAddedSheet =
            subUnitId !== undefined && state.editJournal.sheets.added.has(subUnitId)
          // The Univer-side copy clones only the resident window of a
          // streamed source; the insert-sheet handler below aliases the copy
          // to its source so the rest streams in like any other sheet.
          const sheet = subUnitId === undefined ? undefined : lazySheetMeta(state, subUnitId)
          if (sheet && sheet.pivotRanges.length > 0) {
            event.cancel = true
            setMessage(t('appPivotSheetNoDuplicate'))
            return
          }
          // The save clones the worksheet part and fails closed on
          // sheet-scoped defined names — reject before the copy so the user
          // never sees Duplicate succeed and ⌘S fail. The sidecar flag covers
          // hidden and _xlnm.* built-ins the modeled definedNames omit
          // entirely; the scan remains as the older-sidecar fallback.
          const sourceIndex = state.file.sheets.findIndex((candidate) => candidate.id === sheet?.id)
          const scopedNames =
            sheet?.hasScopedDefinedNames ??
            (sourceIndex >= 0 &&
              (state.file.definedNames ?? []).some((name) => name.sheetIndex === sourceIndex))
          if (!isAddedSheet && scopedNames) {
            event.cancel = true
            setMessage(t('appDuplicateScopedNames'))
            return
          }
          if (subUnitId !== undefined) pendingCopySource = subUnitId
          return
        }
        if (BLOCKED_COMMAND_PATTERN.test(event.id)) {
          event.cancel = true
          setMessage(t('appMoveRowsColsUnsaved'))
        }
      },
    )
    // File-menu accelerators (⌘O/⌘S/⇧⌘S) arrive from the main process.
    const unsubscribeMenu =
      window.desktopApi?.onMenuAction((action) => menuActionRef.current(action)) ??
      (() => undefined)
    // Close guard chose Save: run the journal save and report the outcome.
    const unsubscribeCloseSave =
      window.desktopApi?.onCloseSaveRequest?.(() => void closeSaveRef.current()) ??
      (() => undefined)
    const gridHost = document.getElementById('univer-container')
    const onSheetTabPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0 || !(event.target instanceof Element)) return
      const tab = event.target.closest('[data-u-comp="slide-tab-item"]')
      if (!tab || tab.getAttribute('aria-selected') === 'true') return
      const workbook = runtime.univerAPI.getActiveWorkbook()
      if (workbook) noteSheetNavigation(workbook.getWorkbook())
    }
    gridHost?.addEventListener('pointerdown', onSheetTabPointerDown, true)
    const disposePictureTransfer = gridHost
      ? installPictureTransfer(gridHost, {
          isCellEditing: () => editingCellRef.current,
          cellAtPoint: (x, y) => cellAtClientPoint(runtime, x, y),
          insert: (file, anchor) => handleInsertPictureFile(visualContext(), file, anchor),
        })
      : () => undefined
    const disposeOpenCellPaste = installOpenCellPaste(
      runtime.univer.__getInjector().get(IDocClipboardService) as unknown as EngineCellPaste,
      (file) => handleInsertPictureFile(visualContext(), file),
    )
    const disposeEnginePicturePaste = installEnginePicturePaste(
      runtime.univer.__getInjector().get(ISheetClipboardService) as unknown as EngineFilePaste,
      (file) => handleInsertPictureFile(visualContext(), file),
    )
    // Double-click on a cell picture opens the viewer instead of the editor.
    const openCellImagePreview = (row: number, column: number): boolean => {
      const state = lazyWorkbookRef.current
      const worksheet = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()
      if (!state || !worksheet) return false
      const sheetId = worksheet.getSheetId()
      const session = cellImageAddAt(state.editJournal, sheetId, row, column)
      if (session) {
        setViewImage(session.dataUrl)
        return true
      }
      const fileImage = fileCellImageAt(
        state.editJournal,
        sheetId,
        state.file.sheets.find((sheet) => sheet.id === sheetId)?.cellImages ?? [],
        row,
        column,
      )
      if (!fileImage) return false
      void window.desktopApi
        .readWorkbookMedia({ sessionId: state.file.sessionId, visualId: fileImage.id })
        .then(async (media) => {
          const next = await workbookMediaDataUrl(media)
          if (next) setViewImage(next)
        })
        .catch((reason: unknown) => {
          console.warn(`cell picture preview unavailable (${fileImage.id})`, reason)
        })
      return true
    }
    setCellPictureProbe(() => {
      const state = lazyWorkbookRef.current
      const active = runtime.univerAPI.getActiveWorkbook()?.getActiveCell()
      const sheetId = active?.getSheetId()
      return (
        !!state &&
        !!active &&
        !!sheetId &&
        cellHoldsPicture(state, sheetId, active.getRow(), active.getColumn())
      )
    })
    const cellImageEditGuard = installCellImageEditGuard(runtime, (row, column) => {
      const state = lazyWorkbookRef.current
      const sheetId = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
      if (!state || !sheetId) return false
      return (
        cellImageAddAt(state.editJournal, sheetId, row, column) !== undefined ||
        fileCellImageAt(
          state.editJournal,
          sheetId,
          state.file.sheets.find((sheet) => sheet.id === sheetId)?.cellImages ?? [],
          row,
          column,
        ) !== undefined
      )
    })
    const disposeCellImagePreview = gridHost
      ? installCellImagePreview(gridHost, {
          isCellEditing: () => editingCellRef.current,
          cellAtPoint: (x, y) => cellAtClientPoint(runtime, x, y),
          openPreview: openCellImagePreview,
        })
      : () => undefined
    const disposeWheelZoom = gridHost
      ? installWheelZoomSteps(gridHost, {
          isCellEditing: () => editingCellRef.current,
          // the steps run on the percent the user sees (zoom-range.ts), not
          // rounded, so a continuous pinch keeps its fraction of a percent
          getZoom: () => {
            const ratio = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getZoom()
            return ratio === undefined ? undefined : ratio / sheetZoomBase()
          },
          setZoom: (zoom) => void applyZoom(zoom * 100),
          // Univer's own pinch stops at the ratio limits of its facade, 0.1-4:
          // 10-400% only where 100% draws at 1.0
          continuousZoom: sheetZoomBase() !== 1,
        })
      : () => undefined
    let selectionAskRaf: number | null = null
    let selectionAskSettleRaf: number | null = null
    let selectionAskSettling = false
    const activeRangeKey = (): string | null => {
      try {
        const range = runtime.univerAPI.getActiveWorkbook()?.getActiveRange()?.getRange()
        return range
          ? `${range.startRow}:${range.startColumn}:${range.endRow}:${range.endColumn}`
          : null
      } catch {
        return null
      }
    }
    const onSelectionPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0 || gridHost?.classList.contains('sheet-shape-drawing')) return
      setAiSelectionAskAnchor(null)
      selectionDragRef.current = {
        start: { x: event.clientX, y: event.clientY },
        initialRangeKey: activeRangeKey(),
        dragged: false,
        selectionChanged: false,
      }
    }
    const onSelectionPointerMove = (event: PointerEvent): void => {
      const gesture = selectionDragRef.current
      if (!gesture || gesture.dragged) return
      gesture.dragged = isSelectionDrag(gesture.start, { x: event.clientX, y: event.clientY })
    }
    const finishSelectionPointer = (event: PointerEvent): void => {
      const gesture = selectionDragRef.current
      selectionDragRef.current = null
      if (!gesture?.dragged || event.type === 'pointercancel') return
      const pointer = { x: event.clientX, y: event.clientY }
      selectionAskSettling = true
      if (selectionAskRaf !== null) cancelAnimationFrame(selectionAskRaf)
      selectionAskRaf = requestAnimationFrame(() => {
        selectionAskRaf = null
        if (editingCellRef.current || !gridHost) {
          selectionAskSettling = false
          return
        }
        try {
          const bounds = runtime.univerAPI.getActiveWorkbook()?.getActiveRange()?.getRange()
          if (
            !bounds ||
            (bounds.endRow === bounds.startRow && bounds.endColumn === bounds.startColumn)
          ) {
            setAiSelectionAskAnchor(null)
            return
          }
          const finalRangeKey = activeRangeKey()
          if (!gesture.selectionChanged && finalRangeKey === gesture.initialRangeKey) return
          const viewport = gridHost.getBoundingClientRect()
          const selected = rangeScreenRect(runtime, bounds)
          setAiSelectionAskAnchor({
            pointer,
            bounds: {
              left: viewport.left,
              top: viewport.top,
              right: viewport.right,
              bottom: viewport.bottom,
            },
            selection: selected && clipToViewport(selected, viewport),
            rtl: selected?.rtl ?? false,
          })
        } catch {
          setAiSelectionAskAnchor(null)
        } finally {
          if (selectionAskSettleRaf !== null) cancelAnimationFrame(selectionAskSettleRaf)
          selectionAskSettleRaf = requestAnimationFrame(() => {
            selectionAskSettleRaf = null
            selectionAskSettling = false
          })
        }
      })
    }
    const cancelSelectionPointer = (): void => {
      if (!selectionDragRef.current) return
      selectionDragRef.current = null
      setAiSelectionAskAnchor(null)
    }
    gridHost?.addEventListener('pointerdown', onSelectionPointerDown, true)
    window.addEventListener('pointermove', onSelectionPointerMove, true)
    window.addEventListener('pointerup', finishSelectionPointer, true)
    window.addEventListener('pointercancel', finishSelectionPointer, true)
    window.addEventListener('blur', cancelSelectionPointer)
    // The facade only forwards SelectionChanged at Steady. Read the same
    // stream directly so the first selection already updates the ribbon.
    const selectionSub = runtime.univer
      .__getInjector()
      .get(SheetsSelectionsService)
      .selectionChanged$.subscribe(() => {
        if (selectionDragRef.current) selectionDragRef.current.selectionChanged = true
        else if (!selectionAskSettling) setAiSelectionAskAnchor(null)
        refreshSelectionFormatRef.current()
        refreshFilterEchoRef.current()
        // A grid click ends any floating-visual selection.
        clearVisualSelection()
      })
    // The Filter button's pressed echo follows the sheet's auto-filter: set,
    // removed (ribbon, ⇧⌘F, undo) or the sheet switched.
    const filterEchoDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.CommandExecuted,
      ({ id }) => {
        if (FILTER_ECHO_COMMANDS.has(id)) refreshFilterEchoRef.current()
      },
    )
    // Style edits (ribbon, dialog, undo/redo, AI apply) all land as these
    // mutations; re-reading the selection keeps the ribbon echo current.
    const formatEchoDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.CommandExecuted,
      ({ id }) => {
        if (
          id === SetSelectionsOperation.id ||
          id === SET_RANGE_VALUES_MUTATION ||
          id === SET_NUMFMT_MUTATION ||
          id === REMOVE_NUMFMT_MUTATION
        ) {
          refreshSelectionFormatRef.current()
        }
      },
    )
    const clickDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.CellClicked,
      ({ worksheet, row, column }) => {
        const state = lazyWorkbookRef.current
        if (!state) return
        // A journaled link edit (set, changed, or removed) wins over the
        // file's streamed target.
        const journaled = hyperlinkEditAt(state.editJournal, worksheet.getSheetId(), row, column)
        const target =
          journaled !== undefined
            ? journaled
            : state.hyperlinkTargets.get(worksheet.getSheetId())?.get(`${row}:${column}`)
        if (target?.startsWith('http')) {
          void window.desktopApi.openExternal(target)
        } else if (target?.startsWith('#')) {
          navigateToAnchor(runtime, target.slice(1), setMessage)
        }
      },
    )
    // Track "any cell has content" for the ribbon's AI action buttons.
    // Mutations fire in bursts (paste, AI plans), so recompute on a short
    // trailing debounce; the scan itself early-exits on the first value.
    let contentTimer: ReturnType<typeof setTimeout> | null = null
    const contentDisposable = runtime.univerAPI.addEvent(
      runtime.univerAPI.Event.CommandExecuted,
      (event) => {
        if (!event.id.includes('mutation')) return
        if (contentTimer) clearTimeout(contentTimer)
        contentTimer = setTimeout(recomputeSheetContent, 200)
      },
    )
    return () => {
      unsubscribeMenu()
      unsubscribeCloseSave()
      offThemeChanged?.()
      offAiPreset?.()
      offDocThemeChanged?.()
      if (selectionFormatRafRef.current) {
        cancelAnimationFrame(selectionFormatRafRef.current)
        selectionFormatRafRef.current = 0
      }
      undoRedoSub.unsubscribe()
      findRevealDispose()
      gridFocusDispose()
      gridGrowthDispose()
      split.dispose()
      splitRef.current = null
      virtualScrollbarDispose()
      floatClipDispose()
      canvasResizeDispose()
      editorScrollFollow.dispose()
      cellModeDispose()
      wrapMeasureDisposable.dispose()
      prefersDark.removeEventListener('change', applyUniverDark)
      dateTextDisposable.dispose()
      filteredCopyDisposable.dispose()
      centerAcrossCopyDisposable.dispose()
      sortFormulaRefsDisposable.dispose()
      ruleMovesDisposable.dispose()
      pinyinSortCompareDisposable.dispose()
      deletedLineInfoDisposable.dispose()
      cellImageClearDisposable.dispose()
      tsvClipboardDisposable.dispose()
      formulaViewDisposable.dispose()
      formulaTextDisposable.dispose()
      undoJournalDisposable.dispose()
      numberSeparatorsDisposable.dispose()
      stopDisplayRepaint()
      dayFirstDateDisposable.dispose()
      leadingSignFormulaDisposable.dispose()
      graphemeDeleteDisposable.dispose()
      formulaBarAutosizeDisposable.dispose()
      formulaBarSurfaceDisposable.dispose()
      fxButtonDisposable.dispose()
      pickRelayDisposable.dispose()
      cachedValueDisposable.dispose()
      formulaNewlineDisposable.dispose()
      functionProbeDisposable.dispose()
      numberFormatFixDisposable.dispose()
      numberSeparatorsDisposable.dispose()
      errorAlignDisposable.dispose()
      tableThemePaintDisposable.dispose()
      fullCacheKeysDisposable.dispose()
      cellFilenameDisposable.dispose()
      numberLiteralsDisposable.dispose()
      rateFallbackDisposable.dispose()
      irrDisposable.dispose()
      largeSamplesDisposable.dispose()
      dbFunctionDisposable.dispose()
      yearfracDisposable.dispose()
      accrintDisposable.dispose()
      oddPeriodDisposable.dispose()
      emptyMaxArgumentDisposable.dispose()
      lookupVectorDisposable.dispose()
      ifsEmptySetDisposable.dispose()
      runningTotalsDisposable.dispose()
      emptyArgumentDisposable.dispose()
      emptyTextDisposable.dispose()
      dateFunctionsDisposable.dispose()
      bondDisposable.dispose()
      offsetDisposable.dispose()
      failedFormulaDisposable.dispose()
      couponDisposable.dispose()
      definedNameCacheDisposable.dispose()
      excel365AggregatorsDisposable.dispose()
      excel365Disposable.dispose()
      localeCoercionDisposable.dispose()
      criteriaCompareCacheDisposable.dispose()
      rangeAggregateCacheDisposable.dispose()
      formulaLexerFixDisposable.dispose()
      definedNameOperandDisposable.dispose()
      sheetRenameFixDisposable.dispose()
      selectionWrapGuardDisposable.dispose()
      arrowCollapseDisposable.dispose()
      tabRunFixDisposable.dispose()
      tableFormulaCacheDisposable.dispose()
      contextSortDisposable.dispose()
      backwardTabDisposable.dispose()
      sheetProtectionDisposable.dispose()
      viewOnlyGuardDisposable.dispose()
      formulaBarFocusReleaseDisposable.dispose()
      previewPermissionSub.unsubscribe()
      const currentWorkbook = runtime.univerAPI.getActiveWorkbook()
      if (currentWorkbook && previewLock.current === currentWorkbook.getId()) {
        setProgressivePreviewEditable(runtime, currentWorkbook, true)
        previewLock.current = null
      }
      streamedColumnWidthDisposable.dispose()
      ctrlDragFillDisposable.dispose()
      redactMenuDisposable?.dispose()
      contextSubmenuReopenDisposable.dispose()
      contextSubmenuSwitchDisposable.dispose()
      multiRowAutofitDisposable.dispose()
      cellContextMenuDisposable.dispose()
      formatPainterDisposable.dispose()
      cfFormulaFoldDisposable.dispose()
      cfDisplayKeyDisposable.dispose()
      nullResultDisposable.dispose()
      formulaKeepDisposable.dispose()
      movedFormulaValuesDisposable.dispose()
      copyMaterializeDisposable.dispose()
      statusBarFileStatsDisposable.dispose()
      statusBarStatsFilterRef.current?.dispose()
      statusBarStatsFilterRef.current = null
      dataValidationChromeDisposable.dispose()
      dataValidationMarkerDisposable.dispose()
      threadedCommentDisposable.dispose()
      numberAsTextDisposable.dispose()
      notePopupCardDisposable.dispose()
      threadStore.onChange = null
      ruleDetailDisposable()
      lazyFindDisposable.dispose()
      replaceAutoSearchDisposable.dispose()
      setFindReplaceService(null)
      crossHighlightRef.current?.dispose()
      crossHighlightRef.current = null
      headerEcho.dispose()
      outlineGutterRef.current?.dispose()
      outlineGutterRef.current = null
      scrollDisposable.dispose()
      zoomDisposable.dispose()
      editStartDisposable.dispose()
      editChangingDisposable.dispose()
      editEndDisposable.dispose()
      sheetDisposable.dispose()
      editDisposable.dispose()
      calcEndDisposable.dispose()
      journalDisposable.dispose()
      undoDisposable.dispose()
      structuralDisposable.dispose()
      selectionSub.unsubscribe()
      formatEchoDisposable.dispose()
      filterEchoDisposable.dispose()
      clickDisposable.dispose()
      if (contentTimer) clearTimeout(contentTimer)
      contentDisposable.dispose()
      disposePictureTransfer()
      disposeOpenCellPaste()
      disposeEnginePicturePaste()
      disposeCellImagePreview()
      cellImageEditGuard.dispose()
      setCellPictureProbe(null)
      disposeWheelZoom()
      gridHost?.removeEventListener('pointerdown', onSelectionPointerDown, true)
      gridHost?.removeEventListener('pointerdown', onSheetTabPointerDown, true)
      window.removeEventListener('pointermove', onSelectionPointerMove, true)
      window.removeEventListener('pointerup', finishSelectionPointer, true)
      window.removeEventListener('pointercancel', finishSelectionPointer, true)
      window.removeEventListener('blur', cancelSelectionPointer)
      if (selectionAskRaf !== null) cancelAnimationFrame(selectionAskRaf)
      if (selectionAskSettleRaf !== null) cancelAnimationFrame(selectionAskSettleRaf)
      disposeWorkbookOverlays()
      sparklineViewportKeyRef.current = ''
      const lazyState = lazyWorkbookRef.current
      lazyWorkbookRef.current = null
      clearLazyState(lazyState)
      if (lazyState) {
        void window.desktopApi.closeWorkbook(lazyState.file.sessionId)
      }
      runtime.univer.dispose()
      univerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per mount; callbacks read latest state through refs
  }, [])

  // Canvas render state lives outside React; mirror the toggle into it.
  useEffect(() => {
    crossHighlightRef.current?.setVisible(crossHighlightVisible)
  }, [crossHighlightVisible])

  function handleSend(
    overrideInstruction?: string,
    overrideAttachments?: readonly AttachmentMeta[],
    retryIndex?: number,
    /** the bubble's words when they differ from the sent instruction (a preset, its Retry) */
    displayText?: string,
    prepared?: PreparedSkillMessage,
    /** the files the box held when Send was pressed, before the skills were prepared */
    boxFiles?: readonly AttachmentMeta[],
  ): boolean {
    const instruction = (overrideInstruction ?? prompt).trim()
    // the document's Mind holds its own queue and box: it takes every question there is
    if (mind.panel !== undefined) {
      if (!instruction || !mind.ask(instruction)) return false
      if (overrideInstruction === undefined) setPrompt('')
      return true
    }
    if (!instruction || aiBusy) return false
    // nothing can run before the AI settings are read (the regex planner would answer a question
    // meant for the model), nor while the loop is busy or a run is still starting: the caller keeps
    // the text (a preset waits in the composer)
    if (!aiSettingsRef.current) return false
    const agentConfigured = isAgentConfigured()
    // Installed skill instructions belong only to a model turn, never the offline regex planner.
    if (prepared && (!prepared.isCurrent() || !agentConfigured)) return false
    const loop = agentLoopRef.current
    if (agentConfigured && (!loop || loop.busy || runStartingRef.current)) return false
    runSkillsRef.current = prepared ?? null
    runToolsRef.current = []
    runUsageRef.current = undefined
    // A send from the box consumes the composer attachments: they ride along (echoed on the
    // bubble, images multimodal, files via the files skill) and the composer clears.
    // Retry and the queue pass their own set; a preset, ribbon run or selection ask takes none.
    const sentAtts =
      overrideAttachments ??
      (overrideInstruction === undefined ? (boxFiles ?? attachmentsRef.current) : [])
    // Retry re-sends in place: drop the failed bubble and its error reply instead
    // of stacking a "Not sent" duplicate above the resent copy.
    const earlier = retryIndex !== undefined ? chat[retryIndex]?.persisted : undefined
    if (retryIndex !== undefined) {
      setChat((previous) => pruneFailedExchange(previous, retryIndex))
    }
    // A retried message was usually persisted by its original send — but that
    // write is skipped while the chat refs are still resolving, so re-issue it
    // then instead of dropping the question from the stored transcript.
    // a retry quotes what the failed message quoted; a fresh send the live scope runAgent freezes for the run
    const scope =
      retryIndex !== undefined
        ? chat[retryIndex]?.scope
        : aiScope && !aiScopeDismissed
          ? { label: scopeLabel(aiScope.a1, aiScope.columns ?? null, t) }
          : undefined
    const save = (): ChatWrite | undefined =>
      isPersisted(earlier)
        ? earlier
        : persistChatMessage('user', instruction, undefined, sentAtts, scope)
    // the offline planner answers at once: its turn starts here
    if (!agentConfigured) beginConversation(0)
    const persisted = agentConfigured ? earlier : save()
    const shown = displayText?.trim() || instruction
    appendChat({
      role: 'user',
      text: shown,
      ...(prepared ? { skills: prepared.names } : {}),
      ...(shown !== instruction ? { instruction } : {}),
      tools: [],
      persisted,
      ...(sentAtts.length > 0 ? { attachments: sentAtts } : {}),
      ...(scope ? { scope } : {}),
    })
    if (!overrideInstruction) setPrompt(clearSentText(instruction))
    // the deterministic path consumes the composer too — the bubble already echoes the set
    if (!overrideAttachments && sentAtts.length > 0) setAttachments(withoutSentFiles(sentAtts))
    // UniWork AI offered → let the agent read context and propose operations;
    // otherwise fall back to the local, deterministic regex planner
    // (kept for offline use and for the fixed micro-DSL it still supports).
    if (agentConfigured) {
      runAgent(instruction, sentAtts, save, prepared)
      return true
    }
    const outcome = runDeterministicPlan(instruction)
    setMessage(outcome.text)
    appendChat({ role: 'assistant', text: outcome.text, tools: [], isError: outcome.isError })
    persistChatMessage('assistant', outcome.text)
    return true
  }

  /// AI edits on imported workbooks preview against the live sheet, then
  /// apply through Univer commands so they enter the edit journal exactly
  /// like manual edits (and save with ⌘S).

  /// A generated workbook shouldn't keep the pristine default sheet: when an
  /// AI plan adds its own sheet(s) and never touches Sheet1, drop the empty
  /// leftover so the first sheet the user sees is the generated one.
  /// Returns the post-prune revision, or null when nothing was pruned.
  function pruneEmptyDefaultSheet(plan: ChangePlan): number | null {
    const addedSheet = plan.structuralChanges.some((change) => change.op.op === 'add_sheet')
    if (!addedSheet) return null
    const snapshot = adapterRef.current.getSnapshot()
    if (snapshot.sheets.length < 2) return null
    const defaultSheet = snapshot.sheets.find((sheet) => sheet.id === 'sheet-1')
    if (!defaultSheet || defaultSheet.name !== 'Sheet1') return null
    if (Object.keys(defaultSheet.cells).length > 0) return null
    if ((defaultSheet.visuals?.length ?? 0) > 0) return null
    const touched =
      plan.cellChanges.some((change) => change.sheetId === 'sheet-1') ||
      plan.formatChanges.some((change) => change.sheetId === 'sheet-1') ||
      plan.sheetRenames.some((rename) => rename.sheetId === 'sheet-1') ||
      plan.structuralChanges.some(
        (change) => 'sheetId' in change.op && change.op.sheetId === 'sheet-1',
      )
    if (touched) return null
    try {
      const prunePlan = adapterRef.current.plan({
        dslVersion: 1,
        transactionId: `prune-default-sheet-${crypto.randomUUID()}`,
        baseRevision: snapshot.revision,
        summary: 'Remove the empty default sheet',
        operations: [{ op: 'delete_sheet', sheetId: 'sheet-1' }],
      })
      return adapterRef.current.apply(prunePlan).revision
    } catch {
      // Best-effort cleanup: keep the empty sheet if the delete is rejected.
      return null
    }
  }

  /// Demo-mode counterpart of queueVisualInstall: charts live in the adapter
  /// snapshot, so every grid rebuild (Apply/undo) and sheet switch re-installs
  /// them from there.
  function queueDemoVisualInstall(runtime: UniverRuntime): void {
    if (demoVisualInstallTimerRef.current) clearTimeout(demoVisualInstallTimerRef.current)
    demoVisualInstallTimerRef.current = setTimeout(function install() {
      demoVisualInstallTimerRef.current = null
      if (lazyWorkbookRef.current) return
      // Fire-time rendered sheet — an enqueue-time snapshot can go stale
      // while the timer pends and would leave stale floats painted.
      const sheetId = resolveRenderedSheetId(runtime)
      if (!sheetId) return
      if (isVisualDragActive()) {
        demoVisualInstallTimerRef.current = setTimeout(install, 100)
        return
      }
      disposeVisuals(demoVisualDisposablesRef.current)
      const visuals = adapterRef.current
        .getSnapshot()
        .sheets.flatMap((sheet) => sheet.visuals ?? [])
      demoVisualDisposablesRef.current =
        visuals.length === 0
          ? []
          : installWorkbookVisuals(
              runtime,
              { sessionId: 'demo-workbook', visuals },
              sheetId,
              {
                edits: EMPTY_CHART_EDITS,
                onEdit: (editKey, edit) => chartEditRef.current(editKey, edit),
                readVector: (editKey, range) => chartVectorRef.current(editKey, range),
              },
              { onEdit: (visualId, changes) => shapeEditRef.current(visualId, changes) },
            )
    }, 100)
  }

  function queueDemoVisualInstallForActiveSheet(): void {
    const runtime = univerRef.current
    if (runtime) queueDemoVisualInstall(runtime)
  }

  /** Default worksheet names carry no content signal, so they never name the file. */
  const DEFAULT_SHEET_NAME_RE = /^(sheet|工作表|ワークシート|シート)\s*\d*$/i

  /** Waits for every plan submitted during one AI run, then persists all
   * successful writes in one save. A canceled/failed Save As leaves both the
   * journal and inline undo available. */
  async function autoSaveCompletedAiRun(): Promise<void> {
    const applies = aiApplyPromisesRef.current
    aiApplyPromisesRef.current = []
    if (applies.length === 0) return
    const left = workbookLeft()
    const results = await Promise.all(applies)
    if (left() || !results.some(Boolean)) return
    const state = lazyWorkbookRef.current
    if (!state || journalSize(state.editJournal) === 0) return
    // AutoSave off = the user decides when the file is written: the
    // run's edits stay pending in the journal.
    if (!autoSaveRef.current) {
      setMessage(t('appAiChangesNotSaved'))
      return
    }
    // AutoSave-driven write after an AI run: silent like the interval autosave.
    await handleSave('save', true)
    if (left()) return
    const after = lazyWorkbookRef.current
    if (after && journalSize(after.editJournal) === 0) {
      // Sheets' analog of slides' deckName: propose the first AI-named sheet as
      // the file name. The main process no-ops unless the file still carries the
      // shell's auto-created untitled name, so user-chosen names are never touched.
      const candidate = after.file.sheets
        .map((sheet) => sheet.name.trim())
        .find((name) => name.length > 0 && !DEFAULT_SHEET_NAME_RE.test(name))
      if (candidate && cap('autoRename')) {
        try {
          await window.desktopApi.autoRenameWorkbook(after.file.sessionId, candidate)
        } catch {
          // naming is best-effort; the save itself already succeeded
        }
      }
    }
  }

  /**
   * Auto-apply a just-proposed plan without the manual Apply click.
   *
   * All plans (content, format, and structural) commit immediately for a
   * smoother, Google-Sheets-like flow — AI edits share the ribbon's command
   * channel + edit journal; undo is offered where the apply proves it (undo-batch.ts).
   *
   * The CAS/planStillMatches guards inside plan()/handleLazyApply are preserved
   * — auto-apply never bypasses the "workbook changed since preview" check.
   * When apply fails, the preview card stays up as a manual fallback.
   */
  async function autoApplySafePlan(plan: ChangePlan): Promise<ApplyOutcome> {
    // belt and braces: the view-only skill offers no edit tool, so no plan should arrive
    if (aiViewOnlyRef.current) return { ok: false, reason: t('aiViewOnlyNotice') }
    const left = workbookLeft()
    if (!(await commitActiveEditor()) || left()) {
      return { ok: false, reason: t('appApplyTxFailed') }
    }
    const opCount =
      plan.cellChanges.length +
      plan.formatChanges.length +
      plan.sheetRenames.length +
      plan.structuralChanges.length
    const state = lazyWorkbookRef.current
    if (state) {
      // Lazy path reads lazyPreviewRef (a ref, already set by the caller) —
      // safe to invoke synchronously right after propose.
      const apply = handleLazyApply(state).then((outcome) => {
        if (left()) return outcome
        if (outcome.ok || outcome.partiallyApplied) {
          const proven = outcome.undoEntry !== undefined
          // Patch last assistant message with inline undo button: 0 steps, and so
          // no button, once one apply of the reply cannot be taken back.
          patchLastAssistant((entry) => ({
            ...entry,
            autoApplied: {
              opCount: (entry.autoApplied?.opCount ?? 0) + opCount,
              undoSteps:
                proven && entry.autoApplied?.undoSteps !== 0
                  ? (entry.autoApplied?.undoSteps ?? 0) + 1
                  : 0,
            },
          }))
        }
        if (!outcome.ok) {
          // No manual-apply entry point: the failure reason is already in the
          // chat/status bar, and the preview card just collapses.
          lazyPreviewRef.current = null
          setPreview(null)
        }
        return outcome
      })
      aiApplyPromisesRef.current.push(apply.then((outcome) => outcome.ok))
      return apply
    }
    // Non-lazy path: apply the passed plan directly (setPreview is async, so we
    // cannot rely on the preview state within the same tick).
    try {
      const receipt = adapterRef.current.apply(plan)
      const prunedRevision = pruneEmptyDefaultSheet(plan)
      // Row/column shifts and new sheets can't be patched cell-by-cell into
      // the existing Univer grid — rebuild the demo workbook from the snapshot.
      if (plan.structuralChanges.length > 0 || prunedRevision !== null) {
        loadSnapshotIntoUniver(
          univerRef.current,
          adapterRef.current.getSnapshot(),
          'new-workbook',
          'Untitled',
        )
        queueDemoVisualInstallForActiveSheet()
      } else {
        // Keep these programmatic writes off Univer's undo stack entirely:
        // on blank workbooks the adapter owns AI-revision history (plans are
        // built and validated against its snapshot), so undo must go through
        // adapter.undo() as one step. A Univer-level undo item would revert
        // the grid but leave the adapter unreverted — the next apply's
        // full-snapshot syncUniver would then resurrect the undone content.
        journalSuppression.active = true
        try {
          syncUniver(univerRef.current, adapterRef.current.getSnapshot())
          const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
          for (const formatChange of plan.formatChanges) {
            const worksheet = workbook?.getSheetBySheetId(formatChange.sheetId)
            if (worksheet)
              applyFormatPatchToRange(worksheet.getRange(formatChange.range), formatChange.format)
          }
        } finally {
          journalSuppression.active = false
        }
        // The CommandExecuted chart↔data sync listener is gated on
        // journalSuppression, so re-queue the sync for the cells this plan
        // actually changed.
        const chartSyncBounds = new Map<string, CellBounds>()
        for (const change of plan.cellChanges) {
          const cell = parseAddress(change.address)
          const bounds = chartSyncBounds.get(change.sheetId)
          if (bounds) {
            bounds.startRow = Math.min(bounds.startRow, cell.row)
            bounds.endRow = Math.max(bounds.endRow, cell.row)
            bounds.startColumn = Math.min(bounds.startColumn, cell.column)
            bounds.endColumn = Math.max(bounds.endColumn, cell.column)
          } else {
            chartSyncBounds.set(change.sheetId, {
              startRow: cell.row,
              endRow: cell.row,
              startColumn: cell.column,
              endColumn: cell.column,
            })
          }
        }
        for (const [sheetId, bounds] of chartSyncBounds) queueChartDataSync(sheetId, bounds)
      }
      const revision = prunedRevision ?? receipt.revision
      setRevision(revision)
      setPreview(null)
      setMessage(t('appAppliedRevision', { revision }))
      // Patch last assistant message to show inline undo button.
      patchLastAssistant((entry) => ({
        ...entry,
        autoApplied: {
          opCount: (entry.autoApplied?.opCount ?? 0) + opCount,
          undoSteps: (entry.autoApplied?.undoSteps ?? 0) + 1,
        },
      }))
      return Promise.resolve({ ok: true })
    } catch (error: unknown) {
      // Fall back to leaving the preview up so the user can Apply manually.
      const reason = error instanceof Error ? error.message : t('appApplyTxFailed')
      setMessage(reason)
      return Promise.resolve({ ok: false, reason })
    }
  }

  async function handleLazyApply(state: LazyWorkbookState): Promise<ApplyOutcome> {
    const stored = lazyPreviewRef.current
    const runtime = univerRef.current
    if (!stored || !runtime) return { ok: false, reason: t('appApplyTxFailed') }
    if (stored.sessionId !== state.file.sessionId) {
      lazyPreviewRef.current = null
      setPreview(null)
      setMessage(t('appPreviewOtherWorkbook'))
      return { ok: false, reason: t('appPreviewOtherWorkbook') }
    }
    const workbook = runtime.univerAPI.getActiveWorkbook()
    const worksheet = workbook?.getSheetBySheetId(stored.sheetId)
    if (!workbook || !worksheet) {
      lazyPreviewRef.current = null
      setPreview(null)
      setMessage(t('appPreviewSheetGone'))
      return { ok: false, reason: t('appPreviewSheetGone') }
    }
    const left = workbookLeft()
    const reportFailure = (reason: string): void => {
      if (left()) return
      // The chat answer already promised the change — surface the failure
      // there too, or it silently never lands on the canvas.
      patchLastAssistant((entry) =>
        entry.text.includes(reason)
          ? entry
          : {
              ...entry,
              text: `${entry.text}\n\n${t('appApplyFailed', { reason })}`,
              isError: true,
            },
      )
    }
    let verified: ApplyOutcome | null = null
    const outcome = await applyPlan(
      stored.plan,
      {
        ...opExecutorContext(runtime, workbook, state),
        left,
        // an edit lock may also arrive while the batch waits for cells of the file
        locked: () => aiViewOnlyRef.current || isViewOnly(),
        setMessage: (text) => {
          if (!left()) setMessage(text)
        },
        setPendingEdits: (count) => {
          if (!left()) setPendingEdits(count)
        },
      },
      {
        refusal: modelRefusal,
        verifyBeforeApply: () => {
          if (lazyPreviewRef.current !== stored || lazyWorkbookRef.current !== state) {
            verified = { ok: false, reason: t('appApplyTxFailed') }
            return verified
          }
          // the edit lock may have arrived while the change was on its way here
          if (aiViewOnlyRef.current || isViewOnly()) {
            const reason = t('aiViewOnlyNotice')
            setMessage(reason)
            reportFailure(reason)
            verified = { ok: false, reason }
            return verified
          }
          // The reader throws when a planned sheet no longer exists — treat that as
          // drift too (the plan can no longer apply as previewed).
          let stillMatches: boolean
          try {
            stillMatches = planStillMatches(stored.plan, lazyWorkbookCellReader(workbook))
          } catch {
            stillMatches = false
          }
          if (stillMatches) return null
          const reason = t('appWorkbookChangedSincePreview')
          setMessage(reason)
          reportFailure(reason)
          verified = { ok: false, reason }
          return verified
        },
      },
    )
    if (left()) return outcome
    if (outcome.ok) {
      lazyPreviewRef.current = null
      setPreview(null)
    } else if (outcome !== verified && outcome.reason) {
      reportFailure(outcome.reason)
    }
    return outcome
  }

  /** A save does not replace the workbook under changes that are half applied. */
  const applyPlan: typeof applyChangePlan = (...args) =>
    whileWorking(() => applyChangePlan(...args))

  /** Why Mind and MCP may not run `ops` now: they would read or change a hidden cell. */
  const modelRefusal = (ops: readonly WorkbookOperation[]): string | null =>
    redactGuardForWorkbook(
      ops,
      redactionIndexRef.current,
      getActiveSheetInfo().sheets,
      definedNameRows().names,
    )?.reason ?? null

  /** Ribbon/dialog edits run the same executor as AI proposals (op-executor.ts). */
  function runUiOps(
    ops: readonly WorkbookOperation[],
    successMessage?: string | null,
    left?: () => boolean,
  ): Promise<ApplyOutcome> {
    return runUiOpSteps([() => ops], successMessage, [], left)
  }

  /** Each step's ops are planned once the steps before it have applied; all of them are one undo step. */
  function runUiOpSteps(
    steps: ReadonlyArray<() => readonly WorkbookOperation[]>,
    successMessage?: string | null,
    batch: readonly WorkbookOperation[] = [],
    left?: () => boolean,
    refusal?: ApplyPlanOptions['refusal'],
  ): Promise<ApplyOutcome> {
    const runtime = univerRef.current
    const state = lazyWorkbookRef.current
    const workbook = runtime?.univerAPI.getActiveWorkbook()
    if (!runtime || !state || !workbook) {
      return Promise.resolve({ ok: false, reason: t('appNoWorkbookOpen') })
    }
    const plans = steps.map((step) => () => planFromOps(step(), workbook, 'ribbon'))
    let plan: ChangePlan
    try {
      plan = plans[0]!()
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : t('appApplyTxFailed')
      setMessage(reason)
      return Promise.resolve({ ok: false, reason })
    }
    const ctx = { ...opExecutorContext(runtime, workbook, state), ...(left ? { left } : {}) }
    return applyPlan(plan, ctx, {
      userFacing: true,
      ...(successMessage === undefined ? {} : { successMessage }),
      then: { ops: batch, plans: plans.slice(1) },
      refusal,
      // The apply queues behind in-flight applies; the file may be closed or
      // replaced meanwhile — drop the click silently rather than mutate the
      // wrong workbook.
      verifyBeforeApply: () =>
        lazyWorkbookRef.current !== state ||
        univerRef.current !== runtime ||
        runtime.univerAPI.getActiveWorkbook()?.getId() !== workbook.getId()
          ? { ok: false, reason: t('appApplyTxFailed') }
          : null,
    })
  }

  /** App-scope refs/state bundle for the extracted op executors (op-executor.ts). */
  function opExecutorContext(
    runtime: UniverRuntime,
    workbook: ActiveWorkbook,
    state: LazyWorkbookState,
  ): OpExecutorContext {
    return {
      getRedactions: () => (marksRef.current.loading ? null : redactionIndexRef.current),
      runtime,
      workbook,
      state,
      lazyWorkbookRef,
      sparklineDisposablesRef,
      sparklineTimerRef,
      shapeEditRef,
      chartEditRef,
      setMessage,
      setPendingEdits,
      visualContext,
      pivotContext,
      queueChartDataSync,
    }
  }

  function handleUndo(steps?: number): void {
    const count =
      typeof steps === 'number' && Number.isFinite(steps) ? Math.max(1, Math.floor(steps)) : 1
    const fromAiBatch = typeof steps === 'number'
    const clearInlineUndo = () => {
      if (!fromAiBatch) return
      patchLastAssistant(({ autoApplied: _autoApplied, ...entry }) => entry)
    }
    // Mirror ⌘Z: interactive grid edits live on Univer's undo stack even in a
    // blank in-memory workbook, so drain that stack first; the adapter's
    // revision history (AI plan applies) is the fallback once it is empty.
    if (lazyWorkbookRef.current || univerHist.canUndo) {
      const api = univerRef.current?.univerAPI
      if (!api) return
      void (async () => {
        for (let step = 0; step < count; step += 1) await api.undo()
        clearInlineUndo()
      })()
      return
    }
    try {
      let receipt = adapterRef.current.undo()
      for (let step = 1; step < count; step += 1) receipt = adapterRef.current.undo()
      // Rebuild instead of patching: undo can remove cells and reverse
      // structural changes, neither of which syncUniver can express.
      loadSnapshotIntoUniver(
        univerRef.current,
        adapterRef.current.getSnapshot(),
        'new-workbook',
        'Untitled',
      )
      queueDemoVisualInstallForActiveSheet()
      setRevision(receipt.revision)
      setPreview(null)
      setMessage(t('appUndoCommitted', { revision: receipt.revision }))
      clearInlineUndo()
    } catch (error: unknown) {
      setMessage(error instanceof Error ? error.message : t('appUndoFailed'))
    }
  }

  /// QAT and Shift+Ctrl+Z redo workbook history without repeating the last action.
  function handleRedo(): void {
    void univerRef.current?.univerAPI.redo()
  }

  function disposePageBreakLayers(sheetId: string): void {
    const layers = pageBreakLayersRef.current.get(sheetId) ?? []
    pageBreakLayersRef.current.delete(sheetId)
    for (const layer of layers) {
      try {
        layer.dispose()
      } catch {
        // The float layer already died with a closed workbook.
      }
    }
  }

  /// (Re)installs the overlay for one sheet that has the preview enabled.
  function installPageBreakLayers(sheetId: string): void {
    const runtime = univerRef.current
    const state = lazyWorkbookRef.current
    const worksheet = runtime?.univerAPI.getActiveWorkbook()?.getSheetBySheetId(sheetId)
    if (!runtime || !state || !worksheet) return
    const breaks = effectivePageBreaks(state, sheetId)
    if (breaks === null) return
    disposePageBreakLayers(sheetId)
    pageBreakIdRef.current += 1
    const fileSheet = state.file.sheets.find((sheet) => sheet.id === sheetId)
    const ops = state.editJournal.structuralOps.get(sheetId) ?? []
    pageBreakLayersRef.current.set(
      sheetId,
      installPageBreakPreview(
        runtime,
        worksheet,
        state.editJournal.pageSetup.get(sheetId) ?? {},
        breaks,
        {
          rows: (fileSheet?.rowCount ?? 0) + netAxisDelta(ops, 'row'),
          columns: (fileSheet?.columnCount ?? 0) + netAxisDelta(ops, 'column'),
        },
        `page-break-${pageBreakIdRef.current}`,
        // view-only: the lines are drawn, without handles to drag them
        state.file.readOnly || isViewOnly()
          ? undefined
          : (patch, removed) => {
              const current = lazyWorkbookRef.current
              if (!current) return
              // the lock may have come while the line was dragged
              if (current.file.readOnly || isViewOnly()) {
                setMessage(t('appWebViewOnly'))
                return
              }
              recordPageSetup(current.editJournal, sheetId, patch)
              setPendingEdits(journalSize(current.editJournal))
              const note =
                patch.scale !== undefined
                  ? t('appPrintScaleNote', { scale: patch.scale })
                  : t(removed ? 'appBreakRemoved' : 'appBreakInserted')
              setMessage(t('appPageSetupRecorded', { note }))
              // The dragged line is one of the layers this replaces.
              setTimeout(() => installPageBreakLayers(sheetId), 0)
            },
      ),
    )
  }

  function refreshPageBreakPreview(): void {
    for (const sheetId of pageBreakPreviewSheets) installPageBreakLayers(sheetId)
  }

  function togglePageBreakPreview(): void {
    const state = lazyWorkbookRef.current
    const worksheet = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()
    const sheetId = worksheet?.getSheetId()
    if (!state || !sheetId) {
      setMessage(t('appPageSetupNeedsFile'))
      return
    }
    if (pageBreakPreviewSheets.has(sheetId)) {
      disposePageBreakLayers(sheetId)
      setPageBreakPreviewSheets((sheets) => {
        const next = new Set(sheets)
        next.delete(sheetId)
        return next
      })
      setMessage(t('appPageBreakPreviewOff'))
      return
    }
    if (effectivePageBreaks(state, sheetId) === null) {
      setMessage(t('appBreaksNeedIndexed'))
      return
    }
    installPageBreakLayers(sheetId)
    setPageBreakPreviewSheets((sheets) => new Set(sheets).add(sheetId))
    setMessage(t('appPageBreakPreviewOn'))
  }

  /** App-scope refs/state bundle for the extracted ribbon dispatcher (ribbon-actions.ts). */
  function ribbonContext(): RibbonCommandContext {
    return {
      univerRef,
      lazyWorkbookRef,
      runOps: runUiOps,
      reportFullLoadGate,
      traceArrowsRef,
      sparklineDisposablesRef,
      sparklineTimerRef,
      chartEditRef,
      shapeEditRef,
      refreshSelectionFormatRef,
      applyZoom: (percent) => applyZoomRef.current(percent),
      selectedVisual,
      selectedChart,
      setMessage,
      setChartDialog,
      setSymbolDialogOpen,
      openCellsDialog: setCellsDialog,
      askSortExpansion,
      setScreenshotDialogOpen,
      setIconsDialogOpen,
      setEquationDialogOpen,
      openRecommendedCharts: () => {
        void handleRecommendedChartsImpl(visualContext()).then((result) => {
          if (result) setRecommendedCharts(result)
        })
      },
      setPendingEdits,
      working: whileWorking,
      visualContext,
      dataToolsContext,
      tableDesignContext,
      visualArrangeContext,
      pivotContext,
      handlePageLayoutCommand: (rest) => handlePageLayoutCommandImpl(pageLayoutContext(), rest),
      handleExportPdf: () => handleExportPdfImpl(pageLayoutContext()),
    }
  }

  const functionArgumentsHost = useMemo(
    () =>
      createFunctionArgumentsHost(
        () => univerRef.current,
        () => t('appWorkbookNotReady'),
        () => {
          const file = lazyWorkbookRef.current?.file
          return file && !file.needsSaveAs && file.csvPath === undefined ? file.sessionId : null
        },
      ),
    [],
  )
  const isCellEditing = useCallback((): boolean => {
    const workbook = univerRef.current?.univerAPI.getActiveWorkbook() as
      { isCellEditing?(): boolean } | null | undefined
    return workbook?.isCellEditing?.() === true
  }, [])

  async function readPasteSpecialSourceFromRuntime(): Promise<PasteSpecialSource> {
    const runtime = univerRef.current
    return runtime ? readPasteSpecialSource(runtime) : { kind: 'none' }
  }

  async function handlePasteSpecial(
    source: PasteSpecialSource,
    options: PasteSpecialOptions,
  ): Promise<string | null> {
    const runtime = univerRef.current
    if (!runtime) return t('dlgPasteSpecialNothing')
    const result = await whileWorking(() => applyPasteSpecial(runtime, source, options))
    if (result.ok) return null
    return t(
      result.reason === 'out-of-bounds'
        ? 'dlgPasteSpecialOutOfBounds'
        : result.reason === 'no-selection'
          ? 'dlgPasteSpecialNoSelection'
          : 'dlgPasteSpecialNothing',
    )
  }

  function handleRibbonCommand(command: string): void {
    if (command === 'workbook-change-password') {
      const file = lazyWorkbookRef.current?.file
      if (!file?.passwordProtected) return
      // A view-only or UniWork-bound document keeps its password out of reach:
      // say why instead of opening a dialog whose save would be refused.
      const refusal = passwordChangeRefusal(file)
      if (refusal !== null) {
        setMessage(refusal)
        showToast(refusal, 'error')
        return
      }
      setChangeWorkbookPasswordOpen(true)
      return
    }
    if (command === 'watch-window') {
      setWatchOpen((open) => !open)
      return
    }
    if (command === 'external-links-panel') {
      setLinksOpen((open) => !open)
      return
    }
    if (command === 'toggle-page-break-preview') {
      togglePageBreakPreview()
      return
    }
    if (command === 'view-normal' || command === 'view-page-break-preview') {
      setPageLayoutView(false)
      const worksheet = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()
      const previewOn = worksheet ? pageBreakPreviewSheets.has(worksheet.getSheetId()) : false
      if (previewOn !== (command === 'view-page-break-preview')) togglePageBreakPreview()
      return
    }
    if (command === 'view-page-layout') {
      const worksheet = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()
      if (worksheet && pageBreakPreviewSheets.has(worksheet.getSheetId())) togglePageBreakPreview()
      // a split is a Normal-view arrangement: Page Layout shows whole pages
      splitRef.current?.end()
      setPageLayoutResult(null)
      setPageLayoutView(true)
      return
    }
    if (command === 'toggle-ruler') {
      setShowRuler((on) => !on)
      return
    }
    if (command === 'toggle-split') {
      splitRef.current?.toggle()
      return
    }
    if (command === 'toggle-cross-highlight') {
      const next = !crossHighlightVisible
      setCrossHighlightVisible(next)
      storeCrossHighlightPreference(next)
      setMessage(t(next ? 'appCrossHighlightOn' : 'appCrossHighlightOff'))
      return
    }
    if (command === 'toggle-formula-bar') {
      const next = !formulaBarVisible
      document.getElementById('univer-container')?.classList.toggle('formula-bar-hidden', !next)
      setFormulaBarVisible(next)
      setMessage(t(next ? 'appFormulaBarShown' : 'appFormulaBarHidden'))
      return
    }
    if (command === 'spell-check') {
      // the preference gates the whole feature: F7 and the Review button both
      // land here, so a disabled checker is one consistent answer everywhere
      if (!spellcheckOn) {
        setMessage(t('appSpellOff'))
        return
      }
      setSpellDialogOpen(true)
      return
    }
    if (command === 'spellcheck-toggle') {
      const next = !spellcheckOn
      setSpellcheckOn(next)
      storeSpellcheckEnabled(next)
      setMessage(t(next ? 'appSpellOn' : 'appSpellOff'))
      return
    }
    const runtime = univerRef.current
    if (command === 'calc-mode:auto' || command === 'calc-mode:manual') {
      if (!runtime) return
      const manual = command === 'calc-mode:manual'
      setManualCalculation(runtime, manual)
      setCalcManual(manual)
      // Excel recalculates when flipping back to automatic.
      if (!manual) calculateNow(runtime)
      setMessage(t(manual ? 'appCalcManualOn' : 'appCalcAutoOn'))
      return
    }
    if (command === 'calculate-now' || command === 'calculate-sheet') {
      if (!runtime) return
      if (command === 'calculate-now') calculateNow(runtime)
      else calculateSheet(runtime)
      setMessage(t('appRecalculated'))
      return
    }
    handleRibbonCommandImpl(ribbonContext(), command)
  }

  /// Adds every cell of the active selection (capped — a whole-column
  /// selection must not spawn a million watches) that isn't watched yet.
  function addWatchSelection(): void {
    const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
    const worksheet = workbook?.getActiveSheet()
    const selection = workbook?.getActiveRange()?.getRange()
    if (!workbook || !worksheet || !selection) return
    const sheetId = worksheet.getSheetId()
    const seen = new Set(watchCells.map(watchKey))
    const added: WatchCell[] = []
    const CAP = 20
    outer: for (let row = selection.startRow; row <= selection.endRow; row += 1) {
      for (let column = selection.startColumn; column <= selection.endColumn; column += 1) {
        if (added.length >= CAP) break outer
        const cell = { sheetId, row, column }
        if (!seen.has(watchKey(cell))) added.push(cell)
      }
    }
    if (added.length > 0) setWatchCells([...watchCells, ...added])
  }

  function resolveWatch(cell: WatchCell): WatchRowValue | null {
    const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
    const worksheet = workbook?.getSheetBySheetId(cell.sheetId)
    if (!worksheet) return null
    const range = worksheet.getRange(cell.row, cell.column, 1, 1)
    return {
      sheetName: worksheet.getSheetName(),
      value: range.getDisplayValue() ?? '',
      formula: range.getFormula() ?? '',
    }
  }

  function selectionStyle(
    range: NonNullable<ReturnType<ActiveWorkbook['getActiveRange']>>,
  ): IStyleData {
    // Resolves interned style references and merges row/col/sheet styles —
    // raw getCellData().s can be a style-id string with no fields on it.
    return range.getCellStyleData() ?? {}
  }

  function anchorCellValue(): number | string | null {
    try {
      const value = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveRange()?.getValue()
      return typeof value === 'number' || typeof value === 'string' ? value : null
    } catch {
      return null
    }
  }

  function readFormatSummary(): FormatSummary | null {
    try {
      const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
      const range = workbook?.getActiveRange()?.getRange()
      const sheet = workbook?.getActiveSheet()?.getSheet()
      if (!range || !sheet) return null
      const state = lazyWorkbookRef.current
      const normal = state?.file.styles[0]
      return summarizeFormat(
        sheet,
        range,
        {
          fontFamily: normal?.fontFamily ?? 'Calibri',
          fontSize: normal?.fontSize ?? 11,
          locked: normal?.locked !== false,
          hidden: normal?.hidden === true,
        },
        !state || sheetFullyLoaded(state, sheet.getSheetId()),
      )
    } catch {
      return null
    }
  }

  function readAxisSize(axis: 'row' | 'col'): number | null {
    try {
      const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
      const range = workbook?.getActiveRange()?.getRange()
      const sheet = workbook?.getActiveSheet()?.getSheet()
      if (!range || !sheet) return null
      const pixels =
        axis === 'row'
          ? commonSize(range.startRow, range.endRow, (row) =>
              sheet.getRowVisible(row) ? sheet.getRowHeight(row) : 0,
            )
          : commonSize(range.startColumn, range.endColumn, (column) =>
              sheet.getColVisible(column) ? sheet.getColumnWidth(column) : 0,
            )
      if (pixels === null) return null
      if (axis === 'row') return (pixels * 72) / 96
      return pixels === 0 ? 0 : pixelsToCharacterWidth(pixels)
    } catch {
      return null
    }
  }

  /// Moves the run's scope in the ref and in state together: the ref is read
  /// mid-run by getActiveSheetInfo, the state is what the chip renders, and a
  /// chip fed from anything else would drift from the run it describes.
  function setAiRunScope(scope: FrozenSelection | null | undefined): void {
    aiRunScopeRef.current = scope
    setAiRunScopeState(scope)
  }

  /// Data extent of a sheet, floored by the file's own used range: cells stream
  /// into Univer lazily, so getLastRow/getLastColumn undercount a sheet the user
  /// has not scrolled through yet. The floor comes from the same screen-space
  /// extent the AI's workbook context reports, so the chip's range and the data
  /// area the model is told about survive inserted or deleted rows together.
  function sheetDataExtent(worksheet: UniverWorksheet): DataExtent {
    const state = lazyWorkbookRef.current
    const fileExtent = state ? lazySheetScreenExtent(state, worksheet.getSheetId()) : null
    return {
      lastRow: Math.max(worksheet.getLastRow(), (fileExtent?.rows ?? 0) - 1),
      lastColumn: Math.max(worksheet.getLastColumn(), (fileExtent?.columns ?? 0) - 1),
    }
  }

  /// Nulls the key too, so re-selecting the same range later still re-arms the
  /// chip instead of being mistaken for an unchanged selection.
  function clearAiScope(): void {
    aiScopeKeyRef.current = null
    setAiScope(null)
    setAiScopeDismissed(false)
  }

  /// Keeps the AI composer's scope chip in sync with the grid selection. Only a
  /// multi-cell range becomes a scope; moving to a different range re-arms a
  /// chip the user had dismissed, so a fresh drag means a fresh scope.
  function refreshAiScope(range: NonNullable<ReturnType<ActiveWorkbook['getActiveRange']>>): void {
    const worksheet = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()
    const sheetId = worksheet?.getSheetId()
    let bounds: IRange
    try {
      bounds = range.getRange()
    } catch {
      // a disposing workbook or a stale cross-sheet range can race the read
      return
    }
    const multiCell = bounds.endRow > bounds.startRow || bounds.endColumn > bounds.startColumn
    if (!multiCell || !worksheet || !sheetId) {
      clearAiScope()
      return
    }
    let scope: FrozenSelection
    try {
      const extent = sheetDataExtent(worksheet)
      const clamped = clampBoundsToExtent(bounds, extent, {
        rowCount: worksheet.getMaxRows(),
        columnCount: worksheet.getMaxColumns(),
      })
      // Display text, so a date header names itself rather than its serial.
      const columns = columnScopeHeaders(clamped, extent, (column) =>
        String(worksheet.getRange(0, column, 1, 1).getDisplayValue() ?? ''),
      )
      scope = { a1: boundsToA1(clamped), sheetId, ...(columns ? { columns } : {}) }
    } catch {
      // same disposing-workbook race as above, now over the extent/header reads
      return
    }
    // Keyed on the clamped range: two whole-column drags of different heights
    // are the same scope, and re-selecting one must not re-arm a dismissed chip.
    const key = `${sheetId}!${scope.a1}`
    if (aiScopeKeyRef.current === key) return
    aiScopeKeyRef.current = key
    setAiScope(scope)
    setAiScopeDismissed(false)
  }

  // SelectionChanged can fire many times while dragging — coalesce ribbon/AI
  // scope echo onto one rAF so React isn't updating every pointer sample.
  const selectionFormatRafRef = useRef(0)
  refreshFilterEchoRef.current = () => {
    let on = false
    try {
      on = Boolean(univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getFilter())
    } catch {
      // a disposing workbook can race the read; the next event refreshes it
    }
    setFilterOn(on)
  }

  refreshSelectionFormatRef.current = () => {
    if (selectionFormatRafRef.current) return
    selectionFormatRafRef.current = requestAnimationFrame(() => {
      selectionFormatRafRef.current = 0
      let range: ReturnType<ActiveWorkbook['getActiveRange']> | undefined
      try {
        range = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveRange()
      } catch {
        // Sheet changes briefly retain the previous sheet's selection. If that
        // row or column is outside the new sheet, Univer rejects the stale
        // range; the next selection event will refresh the ribbon normally.
        return
      }
      if (!range) {
        setSelectionFormat(null)
        setSelectedTable(null)
        setActiveCellA1('')
        setPivotSelectionKey(null)
        clearAiScope()
        return
      }
      setActiveCellA1(`${columnLetter(range.getColumn())}${range.getRow() + 1}`)
      setPivotSelectionKey(pivotSelectionKeyImpl(pivotContext()))
      const tableEcho = selectedTableEcho(tableDesignContext())
      setSelectedTable((previous) =>
        selectedTableEquals(previous, tableEcho) ? previous : tableEcho,
      )
      refreshAiScope(range)
      let pattern: string
      try {
        pattern = range.getNumberFormat()
      } catch {
        // A disposing workbook can race the read; keep the last echo.
        return
      }
      const next = toSelectionFormat(selectionStyle(range), pattern, selectionLinkTarget(range))
      setSelectionFormat((previous) => (selectionFormatEquals(previous, next) ? previous : next))
    })
  }

  function selectionLinkTarget(
    range: NonNullable<ReturnType<ActiveWorkbook['getActiveRange']>>,
  ): string | null {
    const state = lazyWorkbookRef.current
    const sheetId = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
    if (!state || !sheetId) return null
    const row = range.getRow()
    const column = range.getColumn()
    const journaled = hyperlinkEditAt(state.editJournal, sheetId, row, column)
    if (journaled !== undefined) return journaled
    return state.hyperlinkTargets.get(sheetId)?.get(`${row}:${column}`) ?? null
  }

  function notifyPreviewWait(): void {
    const now = Date.now()
    if (now - lastPreviewToast.current < 800) return
    lastPreviewToast.current = now
    const activeSheetId = univerRef.current?.univerAPI
      .getActiveWorkbook()
      ?.getActiveSheet()
      ?.getSheetId()
    const failed =
      activeSheetId && lazyWorkbookRef.current?.metadataScanFailedSheets?.has(activeSheetId)
    showToast(t(failed ? 'appReadOnlyMetadataFailed' : 'appReadOnlyIndexing'), 'info', 'top-right')
  }

  function syncProgressivePreview(sheetId: string): void {
    const state = lazyWorkbookRef.current
    const runtime = univerRef.current
    const workbook = runtime?.univerAPI.getActiveWorkbook()
    if (!runtime || !workbook || !state || workbook.getId() !== `file-${state.file.sha256}`) {
      setProgressivePreview(null)
      return
    }
    const preview =
      lazySheetMeta(state, sheetId)?.progressive === true && !state.sheetProtections.has(sheetId)
    if (preview && previewLock.current !== workbook.getId()) {
      setProgressivePreviewEditable(runtime, workbook, false)
      previewLock.current = workbook.getId()
    } else if (!preview && previewLock.current === workbook.getId()) {
      setProgressivePreviewEditable(runtime, workbook, true)
      previewLock.current = null
    }
    setProgressivePreview(
      !preview
        ? null
        : state.metadataScanFailedSheets?.has(sheetId)
          ? 'appReadOnlyMetadataFailed'
          : 'appReadOnlyIndexing',
    )
  }

  function loadProgressiveSheetIndexes(
    runtime: UniverRuntime,
    state: LazyWorkbookState,
    sheetId: string,
    onClosureActive?: () => void,
  ): void {
    const current = () =>
      lazyWorkbookRef.current === state &&
      runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId() === sheetId
    if (!current()) return
    void loadRowOutlines(state, lazyWorkbookRef, sheetId)
    setTimeout(() => {
      if (!current()) return
      if (formulaClosureStatus(state, sheetId) === 'unavailable') {
        queueFormulaRecalc(runtime, lazyWorkbookRef, setMessage)
      } else {
        void activateFormulaClosure(runtime, lazyWorkbookRef, setMessage).then(() => {
          if (current() && formulaClosureStatus(state, sheetId) === 'active') onClosureActive?.()
        })
      }
    }, 1500)
  }

  async function openLazyWorkbook(
    opened: WorkbookFile,
    opts?: Parameters<SaveContext['openLazyWorkbook']>[1],
  ): Promise<boolean> {
    const left = workbookLeft()
    // a save that can wait for the cell being typed in does not end the typing
    if (!opts?.mayReplace && !(await commitActiveEditor())) return false
    await untilCellFontsLoaded(registerCellFontAliases(workbookFontFamilies(opened)))
    if (opts?.mayReplace && !(await opts.mayReplace())) return false
    // the reopen after a save is for the workbook that was saved, not for the one opened since
    if (opts?.continueChat && left()) {
      closeSaved(opened)
      return false
    }
    if (opts?.continueChat) chatContinuesRef.current = true
    const selected: WorkbookFile = {
      ...opened,
      visuals: opened.visuals.map((visual) =>
        visual.kind === 'chart' && visual.chart !== undefined
          ? { ...visual, chart: withDefaultBarLabels(visual.chart) }
          : visual,
      ),
    }
    const cellCounts = workbookCellCounts(selected.sheets)
    const progressive = selected.sheets.some((sheet) => sheet.progressive)
    // `<calcPr fullCalcOnLoad="1"/>`: the file declares its cached formula
    // results stale, so the engine has to hold the formulas to show the numbers
    // the file means — otherwise the session displays the caches the file just
    // called out of date. The recalculation budget still applies.
    const recalcOnLoad =
      selected.fullCalcOnLoad === true &&
      !recalcOverBudgetAtOpen(selected.fileBytes, cellCounts.gridCells)
    // The words left in the Ask box are about this document: a save that only
    // swaps its session keeps them (another account clears them, useAccountCut).
    if (
      !opts?.continueChat ||
      documentKey(lazyWorkbookRef.current?.file.path) !== documentKey(opened.path)
    ) {
      aiAskDraftRef.current = ''
    }
    // G8-13: a Save reopens the same document; server comment anchors follow the sheets by name
    const previousSheetNames = opts?.continueChat ? liveSheetNames(univerRef.current) : null
    let initialViewportReady = false
    // from here on nothing keeps the new one from taking the place
    if (!opts?.continueChat) stopForOtherWorkbook()
    else if (documentKey(lazyWorkbookRef.current?.file.path) !== documentKey(opened.path)) {
      // saved as another document: work begun in the old one ends, the chat goes on
      workbookTurnRef.current++
      handleStopAgent()
      // a run that waits to be saved ends here: its save is not done in the other document
      setAiRunScope(undefined)
      setAiBusy(false)
      mind.stop()
    }
    setWorkbookFile(selected)
    // Calculation mode is workbook state: the next file starts automatic,
    // in the engine and in the menu alike.
    resetCalculationMode(univerRef.current)
    setCalcManual(false)
    // Values verified against the previous workbook mean nothing for this one.
    clearVerifiedFormulaValues()
    const previous = lazyWorkbookRef.current
    if (previous) {
      clearLazyState(previous)
      void window.desktopApi.closeWorkbook(previous.file.sessionId).catch(() => undefined)
    }
    disposeWorkbookOverlays()
    // The preview's float layers belong to the closed workbook's sheets.
    for (const sheetId of [...pageBreakLayersRef.current.keys()]) disposePageBreakLayers(sheetId)
    setPageBreakPreviewSheets(new Set())
    const state: LazyWorkbookState = {
      file: selected,
      generation: Date.now(),
      loadedRanges: new Map(),
      streamAliases: new Map(),
      loadingKeys: new Map(),
      retryTimers: new Map(),
      appliedMerges: new Map(),
      appliedRowKeys: new Map(),
      measuredWrapRows: new Map(),
      rowColStyleKeys: new Map(),
      sheetProtections: new Map(
        selected.sheets.flatMap(({ id, protection }) =>
          protection ? [[id, fileSheetProtection(protection.sheetProtection)] as const] : [],
        ),
      ),
      sheetPageBreaks: new Map(),
      sheetFilePageSetups: new Map(),
      sheetProtectedRanges: new Map(
        selected.sheets.flatMap(({ id, protection }) =>
          protection ? [[id, mapProtectedRanges(protection.protectedRanges, [])] as const] : [],
        ),
      ),
      uninstalledDefinedNames: new Set(),
      appliedCfSheets: new Set(),
      appliedFilterSheets: new Set(),
      appliedDvSheets: new Set(),
      decorationsPendingSheets: new Set(),
      ...(progressive
        ? {
            deferredSparklines: new Map(),
            metadataScanFailedSheets: new Set(),
            onMetadataScanFailed: (sheetId: string) => {
              if (lazyWorkbookRef.current !== state) return
              const active = univerRef.current?.univerAPI
                .getActiveWorkbook()
                ?.getActiveSheet()
                ?.getSheetId()
              if (active === sheetId) syncProgressivePreview(sheetId)
            },
            onProgressiveSheetReady: (sheetId: string) => {
              const runtime = univerRef.current
              if (!runtime || lazyWorkbookRef.current !== state) return
              const active = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
              if (active !== sheetId) return
              syncProgressivePreview(sheetId)
              if (state.deferredSparklines?.get(sheetId)?.length) {
                queueSparklineInstall(
                  runtime,
                  lazyWorkbookRef,
                  sparklineDisposablesRef,
                  sparklineTimerRef,
                )
              }
            },
            onProgressiveCountsChanged: (recalcFitsBudget: boolean) => {
              if (lazyWorkbookRef.current !== state) return
              setWorkbookFile((file) =>
                file && lazyWorkbookRef.current === state
                  ? { ...file, sheets: state.file.sheets }
                  : file,
              )
              if (initialViewportReady) scheduleProgressiveFullLoad()
              const runtime = univerRef.current
              if (initialViewportReady && recalcFitsBudget && runtime) {
                queueFormulaRecalc(runtime, lazyWorkbookRef, setMessage)
              }
            },
          }
        : {}),
      hyperlinkTargets: new Map(),
      frozenStripKeys: new Map(),
      filterOrigins: new Map(),
      restoredFilterSpans: new Map(),
      showFormulaSheets: new Set(
        selected.sheets.filter((sheet) => sheet.showFormulas).map((sheet) => sheet.id),
      ),
      formulaMode: !progressive && opensInFormulaMode(cellCounts, recalcOnLoad),
      editJournal: createEditJournal(),
      flags: { preloadComplete: false, preloadRunning: false },
      closure: {
        status: 'idle',
        pinned: new Map(),
        ...(progressive ? { bySheet: new Map() } : {}),
      },
      formulaText: new Map(),
      formulaTextTruncated: new Set(),
      sharedFormulaGroups: new Map(),
      cachedFormulaValues: new Map(),
      pivotDefinitions: new Map(),
      hiddenFileRows: new Map(),
      hiddenRowsCoveredThrough: new Map(),
      outline: new Map(),
      recalc: {
        timer: null,
        generation: 0,
        failures: 0,
        engineOverBudget: recalcOverBudgetAtOpen(selected.fileBytes, cellCounts.gridCells),
        formulaCells: new Map(),
        overlay: new Map(),
        externalOverlay: new Map(),
        incompleteRuns: new Set(),
        follow: new Map(),
        running: false,
        lastRunAt: 0,
      },
    }
    const scheduleProgressiveFullLoad = createProgressiveLoadScheduler(
      univerRef,
      lazyWorkbookRef,
      state,
      setMessage,
      isCellEditing,
    )
    // Column outline levels arrive with the sheet metadata; seed them now.
    for (const sheet of selected.sheets) {
      for (const columnWidth of sheet.columnWidths) {
        if (columnWidth.outlineLevel === undefined && !columnWidth.collapsed) continue
        const cols = sheetOutline(state, sheet.id).cols
        const endColumn = Math.min(columnWidth.endColumn, sheet.columnCount - 1)
        for (let column = columnWidth.startColumn; column <= endColumn; column += 1) {
          cols.set(column, {
            level: columnWidth.outlineLevel ?? 0,
            collapsed: columnWidth.collapsed ?? false,
          })
        }
      }
    }
    lazyWorkbookRef.current = state
    if (!progressive) void loadRowOutlines(state, lazyWorkbookRef)
    // The cells the reader withheld, read once per open: every read tool asks
    // about cells, so a lazy read would either cost an archive read per call or
    // leave a window in which the model sees the real values. The next workbook
    // starts from nothing until its own read lands, and a part that exists but
    // cannot be read withholds everything rather than nothing — see
    // ai/redact-load.ts.
    //
    // The dialog's cells are those of the grid it was opened on. Rows or columns
    // changed since the save began are not on the new one: the person asks again.
    const sameGrid = (sheetId: string): boolean =>
      opts?.continueChat === true &&
      selected.sheets.some((sheet) => sheet.id === sheetId) &&
      !previous?.editJournal.structuralOps.has(sheetId)
    setRedactDialog((dialog) => (dialog !== null && sameGrid(dialog.sheetId) ? dialog : null))
    // A superseded session's answer does not come here.
    const marksTold = (result: WorkbookRedactionsResult): void => {
      watchStructuralEditsForMarks()
      const session = redactionSessionFor(result, [], t)
      const redactionMessage = session.error ?? session.notice
      state.redactionMessage = redactionMessage
      // said at opening: a save in between tells nothing new
      const again = result.status === 'places-unknown' && opts?.continueChat === true
      if (redactionMessage !== null && !again) {
        setMessage(redactionMessage)
        showToast(
          redactionMessage,
          session.error !== null || result.status === 'places-unknown' ? 'error' : 'success',
        )
      }
    }
    marksRef.current.open(selected, state.editJournal, opts?.continueChat === true, marksTold)
    // Pivot definitions load eagerly so refresh (a synchronous apply step)
    // never waits on IPC. Best effort: a failed parse just disables refresh.
    // Once they are in, the file's own slicer/timeline controls restore
    // against them (they need the field/member tables to rebuild panels).
    // web frame without pivot support in the engine: no definitions, refresh stays hidden
    const pivotDefinitionLoads: Promise<void>[] = []
    for (const sheet of cap('pivotRefresh') ? selected.sheets : []) {
      for (const pivot of sheet.pivotTables) {
        if (pivot.cachePath === null) continue
        pivotDefinitionLoads.push(
          window.desktopApi
            .readPivotDefinition({
              sessionId: selected.sessionId,
              path: pivot.path,
              cachePath: pivot.cachePath,
            })
            .then((definition) => {
              if (lazyWorkbookRef.current === state) {
                state.pivotDefinitions.set(pivot.path, definition)
              }
            })
            .catch(() => undefined),
        )
      }
    }
    if (cap('pivotRefresh')) {
      void Promise.all(pivotDefinitionLoads)
        .then(() => window.desktopApi.readSlicerState({ sessionId: selected.sessionId }))
        .then((entries) => {
          if (lazyWorkbookRef.current !== state || entries.length === 0) return
          const restored = restoreSlicerPanels(state, entries)
          setSlicers(restored)
        })
        .catch(() => undefined)
    }
    // Dev-only diagnosis hooks: e2e drivers dump journal state and dispatch
    // Univer commands (drag interactions are hard to synthesize over CDP).
    if (import.meta.env.DEV) {
      ;(window as unknown as Record<string, unknown>).__journal = state.editJournal
      ;(window as unknown as Record<string, unknown>).__lazyState = state
      ;(window as unknown as Record<string, unknown>).__univerRuntime = univerRef.current
      ;(window as unknown as Record<string, unknown>).__univerAPI = univerRef.current?.univerAPI
      // Drivers exercise the AI tool layer (get_workbook_context /
      // aggregate_range / propose_operations) without an LLM in the loop.
      ;(window as unknown as Record<string, unknown>).__workbookSkill =
        createWorkbookSkill(sheetsSkillDeps())
      // Ribbon commands by wire name, so UI-path drivers need no DOM clicks.
      ;(window as unknown as Record<string, unknown>).__ribbonCommand = handleRibbonCommand
    }
    // Built-app e2e hook, off by default: the preload exposes
    // __genofficeDebugHooks only when GENOFFICE_DEBUG_HOOKS=1 (scroll/freeze
    // drivers read Univer's render state through the Facade).
    if ((window as unknown as Record<string, unknown>).__genofficeDebugHooks === true) {
      ;(window as unknown as Record<string, unknown>).__genofficeDebug = {
        univerAPI: univerRef.current?.univerAPI,
        findReplaceService: univerRef.current?.univer.__getInjector().get(IFindReplaceService),
        // ground truth for typing-into-the-adopted-spare failures: the
        // shortcut gate is these context bits plus the focused unit, and a
        // null focusedUnit is exactly the state where character keys die
        // while Enter/arrows keep working
        focusContext: () => {
          const injector = univerRef.current?.univer.__getInjector()
          const active = document.activeElement as HTMLElement | null
          return {
            focusedUnitId:
              injector?.get(IUniverInstanceService).getFocusedUnit()?.getUnitId() ?? null,
            activeWorkbookId: univerRef.current?.univerAPI.getActiveWorkbook()?.getId() ?? null,
            activeUComp: active?.dataset?.uComp ?? null,
            docHasFocus: document.hasFocus(),
            sheetFocused: injector?.get(IContextService).getContextValue('FOCUSING_SHEET'),
            editorFocused: injector?.get(IContextService).getContextValue('FOCUSING_UNIVER_EDITOR'),
            editorActivated: injector?.get(IContextService).getContextValue('EDITOR_ACTIVATED'),
            drawingFocused: injector
              ?.get(IContextService)
              .getContextValue('FOCUSING_COMMON_DRAWINGS'),
          }
        },
      }
    }
    setRevision(0)
    setPreview(null)
    lazyPreviewRef.current = null
    // the slicer changes of the workbook before this one are none of this one
    slicersDirtyRef.current = false
    removedSlicerPartsRef.current = []
    setPendingEdits(0)
    // Slicers/timelines belong to the previous workbook's session only;
    // switching files invalidates them. The file's own controls are restored
    // below, once the pivot definitions they bind to have loaded.
    setSlicers([])
    setSlicerPicker(null)
    setTimelines([])
    setTimelinePicker(null)
    disposeVisuals(visualDisposablesRef.current)
    const previousRuntime = univerRef.current
    const previousWorkbook = previousRuntime?.univerAPI.getActiveWorkbook()
    if (previousRuntime && previousWorkbook && previewLock.current === previousWorkbook.getId()) {
      setProgressivePreviewEditable(previousRuntime, previousWorkbook, true)
    }
    previewLock.current = null
    setProgressivePreview(null)
    installingFileSkeleton.current = progressive
    // A save's reopen carries the view as it is now, not as it was when the
    // save began. A workbook still being indexed opens at its start: the rows
    // it was left at may not be readable yet.
    const viewBefore = viewRestoreRef.current
      ? (captureWorkbookView(univerRef.current) ?? viewRestoreRef.current)
      : progressive
        ? null
        : workbookViewFromFile(selected)
    viewRestoreRef.current = null
    let carriedView: WorkbookView | null
    try {
      carriedView = loadSkeletonWithView(
        univerRef.current,
        selected,
        viewBefore,
        previousSheetNames,
      )
    } finally {
      installingFileSkeleton.current = false
    }
    applyWorkbookNotes(univerRef.current, selected)
    threadStore.load(selected)
    if (previousSheetNames) serverAnchorStore.rebase(previousSheetNames, selected.sheets)
    else serverAnchorStore.reset()
    // A save reopens the same workbook, including any open local or server comment.
    if (!opts?.continueChat) threadPane.close()
    applyDefinedNames(univerRef.current, selected, state)
    const runtime = univerRef.current
    if (runtime) {
      requestAnimationFrame(() => {
        const workbook = runtime.univerAPI.getActiveWorkbook()
        if (!workbook) {
          opts?.onInitialRangeLoaded?.()
          return
        }
        // View-only UniWork document: Univer's workbook permission blocks
        // editing commands (the main process refuses a Save regardless). The
        // lock opens around the loader's own installs so the data still renders.
        // A web frame without the save grant is locked by the view-only command
        // guard instead (view-only-guard.ts: no Univer permission dialog, its own toast).
        viewOnlyLock.set(selected.readOnly && !isViewOnly() ? workbook : null)
        installTableColumnsFix(runtime)
        const tableInstalls = registerFileTables(
          workbook,
          selected,
          state.editJournal.tableAdds.map((table) => table.name),
        )
        // Post-save reopen: swap the load-time decoration's undo entries
        // (table/note/name installs are load artifacts, not edits) for the
        // pre-save user history carried across the session swap. Table
        // registration is async and pushes its undo entries (each push also
        // clears the redo stack) only when its command settles — consume
        // strictly after every install, or the artifacts would land on top
        // of the carried history and wipe the carried redos.
        void Promise.allSettled(tableInstalls).then(() => {
          if (lazyWorkbookRef.current !== state) return
          consumePendingUndoCarry(runtime, workbook.getId())
        })
        const worksheet = workbook.getActiveSheet()
        if (!worksheet) {
          opts?.onInitialRangeLoaded?.()
          return
        }
        // apply the opening sheet's formula view (sheetView/@showFormulas)
        applyShowFormulasView(runtime, state, worksheet.getSheetId())
        setActiveSheetId(worksheet.getSheetId())
        if (progressive) setZoomPercent(percentFromRatio(worksheet.getZoom()))
        syncProgressivePreview(worksheet.getSheetId())
        queueVisualInstall(
          runtime,
          lazyWorkbookRef,
          visualDisposablesRef,
          visualInstallTimerRef,
          chartEditRef,
          chartVectorRef,
          shapeEditRef,
        )
        const restored = showCarriedView(
          runtime,
          workbook,
          worksheet,
          carriedView,
          () => lazyWorkbookRef.current === state,
        )
        // getVisibleRange lags the jump by a frame (same as name-box goto) —
        // anchor the first stream at the restored cell, not the stale origin.
        const initialRange = loadVisibleRange(
          runtime,
          lazyWorkbookRef,
          worksheet,
          setMessage,
          restored ? restored.anchor : undefined,
          progressive,
        )
        const afterViewport = () => {
          opts?.onInitialRangeLoaded?.()
          if (progressive) {
            initialViewportReady = true
            scheduleProgressiveFullLoad()
            loadProgressiveSheetIndexes(
              runtime,
              state,
              worksheet.getSheetId(),
              scheduleProgressiveFullLoad,
            )
          }
        }
        void initialRange.then(afterViewport, (error: unknown) => {
          setMessage(error instanceof Error ? error.message : t('appLoadRangeFailed'))
          afterViewport()
        })
        if (state.formulaMode) {
          void startFullLoad(runtime, lazyWorkbookRef, setMessage)
        } else {
          if (!progressive) {
            setTimeout(() => {
              if (lazyWorkbookRef.current === state) {
                void activateFormulaClosure(runtime, lazyWorkbookRef, setMessage)
              }
            }, 1500)
          }
          // A streamed book within the Full Load budget scrolls badly: every
          // viewport past the ±80-row/±8-column buffer waits on a sidecar
          // round-trip before it paints. Print already makes such books
          // resident silently; take the same path unprompted once open and
          // closure activation have settled, and scrolling stops streaming.
          if (!progressive && autoFullLoadsAtOpen(cellCounts, selected.sheets)) {
            setTimeout(() => {
              if (
                document.hidden ||
                lazyWorkbookRef.current !== state ||
                state.flags.preloadComplete ||
                fullLoadInFlight(state)
              )
                return
              void startFullLoad(runtime, lazyWorkbookRef, setMessage).catch((error: unknown) => {
                if (lazyWorkbookRef.current === state)
                  setMessage(error instanceof Error ? error.message : t('appLoadRangeFailed'))
              })
            }, 4_000)
          }
        }
      })
    } else {
      opts?.onInitialRangeLoaded?.()
    }
    return true
  }

  // A workbook loaded into an already-mounted view (the prewarmed spare) can
  // leave document focus on a node Univer no longer reads keys from; hand it
  // back to the cell editor unless chrome (AI composer, dialogs) holds it.
  // The main process reports how far a delimited import is; the overlay shows
  // it and offers the cancel that stops it (see useImportProgress).
  // Runs from finishOpening, in the same tick that clears openingWorkbook: the
  // <main inert> that guarded the load is still in the DOM until React commits,
  // and an inert subtree refuses focus. The shell also hands webContents focus
  // to an adopted spare asynchronously, so the document may not have focus yet.
  function focusSheetGrid(framesLeft = 10): void {
    const runtime = univerRef.current
    if (!runtime) return
    if (!document.hasFocus()) {
      window.addEventListener('focus', () => focusSheetGrid(), { once: true })
      return
    }
    const active = document.activeElement
    const chromeHoldsFocus =
      active !== null &&
      active !== document.body &&
      active.isConnected &&
      !active.closest('#univer-container')
    if (chromeHoldsFocus) return
    const editor = document.querySelector<HTMLElement>('#univer-container [contenteditable="true"]')
    if (editor?.closest('[inert]') && framesLeft > 0) {
      requestAnimationFrame(() => focusSheetGrid(framesLeft - 1))
      return
    }
    runtime.univer.__getInjector().get(ILayoutService).focus()
    if (editor && document.activeElement !== editor) editor.focus()
  }

  async function handleInspectWorkbook(): Promise<void> {
    if (workbookOpeningRef.current) return
    workbookOpeningRef.current = true
    setOpeningWorkbook(true)
    // each open starts fresh: a cancel belongs to the open it happened in
    importCancelledRef.current = false
    const finishOpening = (): void => {
      workbookOpeningRef.current = false
      setOpeningWorkbook(false)
      focusSheetGrid()
    }
    try {
      if (!window.desktopApi) {
        throw new Error(t('appBridgeUnavailable'))
      }
      let selected = await window.desktopApi.selectWorkbook()
      if (!selected) {
        // The import was cancelled, not the file selection: the user picked a
        // file and then stopped the conversion.
        setMessage(importCancelledRef.current ? t('appImportCanceled') : t('appOpenCanceled'))
        finishOpening()
        return
      }
      if ('passwordRequired' in selected) {
        const encryptedPath = selected.path
        let failure: EncryptedPasswordFailure | null = null
        let decryptedWorkbook: WorkbookFile | null = null
        while (decryptedWorkbook === null) {
          const password = await requestEncryptedWorkbookPassword(failure)
          if (password === null) break
          try {
            const opened = await window.desktopApi.openEncryptedWorkbook(encryptedPath, password)
            if (opened && 'failure' in opened) {
              failure = { code: opened.failure, reason: opened.reason, password }
            } else decryptedWorkbook = opened
          } catch (error: unknown) {
            const detail = error instanceof Error ? stripIpcErrorWrapper(error.message) : ''
            const code = /password is incorrect/i.test(detail) ? 'wrong-password' : 'failed'
            failure = { code, password }
          }
        }
        selected = decryptedWorkbook
        if (!selected) {
          setMessage(importCancelledRef.current ? t('appImportCanceled') : t('appOpenCanceled'))
          finishOpening()
          return
        }
      }
      if (!(await openLazyWorkbook(selected, { onInitialRangeLoaded: finishOpening }))) {
        finishOpening()
        setMessage(t('appOpenFailed'))
        return
      }
      setEngineUnavailable(null)
      // LAG-F1 (web frame): the workbook is mounted; the lag detector's settle stamp starts now
      window.desktopApi.noteDocumentMounted?.()
      setEmptyCsvNotice(selected.emptyCsv === true)
      setMessage(
        lazyWorkbookRef.current?.redactionMessage ??
          (selected.emptyCsv ? '' : t('appOpened', { name: selected.name })),
      )
    } catch (error: unknown) {
      if (isEngineUnavailableError(error) || isTooLargeError(error)) {
        setEngineUnavailable(isTooLargeError(error) ? 'too-large' : 'engine')
        return
      }
      setMessage(mainProcessReason(error) ?? t('appOpenFailed'))
      finishOpening()
    }
  }

  async function handleSave(
    mode: 'save' | 'save-as' | 'recovery',
    quiet = false,
    explicitTarget?: { path: string; overwrite: boolean },
    inPlace = false,
    session?: 'keep' | 'reopen',
  ): Promise<SaveOutcome> {
    // Manual and AI saves take the same gate as the timers: a recovery copy
    // written beside a real save would outlive it as a phantom Restore prompt.
    const gate = saveGateRef.current
    if (engineUnavailable !== null) return { ok: false }
    if (mode === 'recovery' && gate.busy) return { ok: false }
    // View-only UniWork document: Save is unavailable (Save As stays open);
    // an explicit Save on a bound read-only workbook asks main to explain the lock.
    if (
      sheetsBlocksReadOnlySave(
        window.desktopApi as SheetsUniworkSeam | undefined,
        lazyWorkbookRef.current?.file,
        mode,
        quiet,
      )
    ) {
      return { ok: false }
    }
    // a save that waits is for the workbook it was asked for, and a .csv for the sheet
    const left = workbookLeft()
    const csvSheetId = activeCsvSheet(univerRef.current)?.sheet.getSheetId()
    return gate.run(() =>
      marksRef.current.whileSaving(async () => {
        if (left() || !(await commitActiveEditor()) || left()) return { ok: false }
        await marksRef.current.ready()
        if (left()) return { ok: false }
        return handleSaveImpl(
          { ...saveContext(), csvSheetId },
          mode,
          quiet,
          explicitTarget,
          inPlace,
          session,
        )
      }),
    )
  }
  function passwordChangeRefusal(file: WorkbookFile): string | null {
    if (file.readOnly) return t('appPasswordChangeReadOnly')
    if (file.uniworkBound === true) return t('appPasswordChangeUniwork')
    return null
  }
  async function updateWorkbookPassword(newPassword: string): Promise<string | null> {
    const left = workbookLeft()
    try {
      const change = async (): Promise<string | null> => {
        if (left() || !(await commitActiveEditor()) || left()) return t('appSaveFailed')
        const beforeSave = lazyWorkbookRef.current
        if (!beforeSave?.file.passwordProtected) {
          return t('appWorkbookNotPasswordProtected')
        }
        const refusal = passwordChangeRefusal(beforeSave.file)
        if (refusal !== null) return refusal

        // Commit all current sheet edits before changing the package password.
        // The sidecar snapshot stays plaintext for this session, while the
        // main process updates the encrypted file atomically on disk.
        await marksRef.current.ready()
        if (left()) return t('appSaveFailed')
        const saved = await handleSaveImpl(saveContext(), 'save', true)
        if (left()) return t('appSaveFailed')
        const current = lazyWorkbookRef.current
        if (!current) return t('appWorkbookNotReady')
        if (!saved.ok && journalSize(current.editJournal) > 0) {
          return saved.error ?? t('appSaveFailed')
        }
        if (!current.file.passwordProtected) {
          return t('appWorkbookNotPasswordProtected')
        }

        const result = await window.desktopApi.updateWorkbookPassword(
          current.file.sessionId,
          newPassword,
        )
        if (left()) return null
        if ('failure' in result) return t('dlgPasswordDiskChanged')
        const file: WorkbookFile = { ...current.file, ...result }
        // not in a new state object: that would end a load that is still running
        current.file = file
        setWorkbookFile(file)
        setMessage(t('appWorkbookPasswordChanged'))
        return null
      }
      return await saveGateRef.current.run(() => marksRef.current.whileSaving(change))
    } catch (error: unknown) {
      const message = error instanceof Error ? stripIpcErrorWrapper(error.message) : ''
      return localizeSaveError(message) ?? (message || t('appPasswordUpdateFailed'))
    }
  }
  closeSaveRef.current = async () => {
    // The question was about this workbook: one opened meanwhile is not saved for it,
    // and nothing it holds can answer for it.
    const left = workbookLeft()
    const answer = (saved: boolean) => window.desktopApi?.reportCloseSaveResult?.(saved)
    if (!(await commitActiveEditor()) || left()) return answer(false)
    await saveGateRef.current.run(async () => {}) // what a running save writes is no longer unsaved
    // a cell that is open by then is entered by the save below
    await untilIdle(() => workRunningRef.current > 0)
    if (left()) return answer(false)
    // An AutoSave leaves the journal of a new workbook empty, but the work is
    // only saved once Save As has given it a file.
    const hasUnsavedWork = () => {
      const state = lazyWorkbookRef.current
      return (
        state !== null &&
        (workBegun() ||
          unsavedCount(journalSize(state.editJournal)) > 0 ||
          state.file.unsavedNew === true)
      )
    }
    if (hasUnsavedWork()) await handleSave('save')
    // handleSave swallows errors into the status bar; nothing left to save
    // (fresh state after openLazyWorkbook) is the success signal.
    answer(!left() && !hasUnsavedWork())
  }
  function sortColumnOptions(): SortColumn[] {
    const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
    const range = workbook?.getActiveRange()
    if (!range) return []
    const start = range.getColumn()
    const width = Math.min(range.getWidth(), 26)
    const headers =
      workbook?.getActiveSheet()?.getRange(range.getRow(), start, 1, width).getValues()[0] ?? []
    return Array.from({ length: width }, (_, offset) => ({
      label: t('appColumnLabel', { col: columnLabel(start + offset) }),
      header: String(headers[offset] ?? '').trim(),
      colIndex: start + offset,
    }))
  }

  // Reinstalling the grid after Ctrl+S can commit half of the next cell
  // while the reader is still typing. Keep it live for plain cell saves.
  // A write the file or its folder refuses goes on to Save As; only this, the
  // user's own Save, does: autosave, close and tool saves just report.
  function saveFromGrid(): void {
    const left = workbookLeft()
    void handleSave('save', false, undefined, undefined, 'keep').then((saved) => {
      if (!saved.ok && !left() && saved.error && isWriteRefused(saved.error))
        void handleSave('save-as')
    })
  }

  menuActionRef.current = (action) => {
    if (action !== 'open' && (openingWorkbook || workbookOpeningRef.current)) return
    if (action === 'open') {
      void handleInspectWorkbook()
    } else if (action === 'print') {
      if (cap('print')) void openPrintPreviewHost(pageLayoutContext()).then(setPrintHost)
    } else if (action === 'export-pdf') {
      if (cap('exportPdf')) void handleExportPdfImpl(pageLayoutContext())
    } else if (action === 'export-csv') {
      if (cap('exportCsv') && cap('saveAs')) {
        void handleExportCsvImpl(csvExportContext(), undefined, csvNeutralizeFormulasEnabled())
      }
    } else if (action === 'undo' || action === 'redo') {
      // The shell's own text fields (AI prompt, dialog inputs) keep native
      // text undo; everywhere else ⌘Z means workbook history.
      const active = document.activeElement
      if (
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLInputElement ||
        (active instanceof HTMLElement && active.isContentEditable && !isGridKeyTarget(active)) ||
        isCellEditing()
      ) {
        document.execCommand(action)
      } else if (isModalOpen()) {
        return
      } else if (action === 'undo') {
        void univerRef.current?.univerAPI.undo()
      } else {
        // The native menu owns Ctrl+Y / Cmd+Y; QAT and Shift+Ctrl+Z stay plain Redo.
        ribbonCommandRef.current('redo-or-repeat')
      }
    } else if (action === 'save-in-place') {
      void handleSave('save', false, undefined, true)
    } else if (action === 'select-all') {
      runMenuSelectAll(univerRef.current, isCellEditing())
    } else if (action === 'save') {
      saveFromGrid()
    } else {
      void handleSave(action)
    }
  }
  handleSaveRef.current = handleSave
  ribbonCommandRef.current = handleRibbonCommand

  // MCP visible-grid session (planning/mcp-server.md phase 2): the shell pushes
  // read/apply/save commands; they run through the same executors the built-in
  // AI uses. Handlers go through a ref so the bridge never sees stale closures.
  mcpSheetHandlersRef.current = {
    hasWorkbook: () =>
      univerRef.current?.univerAPI.getActiveWorkbook() != null && lazyWorkbookRef.current != null,
    context: () => getActiveSheetInfo(),
    // The MCP read is machine-facing: `value` is the model value, not the
    // rendered text a number format or a narrow column produced. The rendered
    // text rides along as `display` when the two differ, so a caller can still
    // see what the user sees (see modelCellValue).
    readCells: (addresses, sheetId) => {
      const cells = readCellsImpl(readContext(), addresses, sheetId)
      return Object.fromEntries(
        Object.entries(cells).map(([address, cell]) => {
          const value = modelCellValue(cell)
          return [
            address,
            {
              value,
              ...(cell.value !== value ? { display: cell.value } : {}),
              ...(cell.formula === undefined ? {} : { formula: cell.formula }),
            },
          ]
        }),
      )
    },
    sheets: () => getActiveSheetInfo().sheets.map((sheet) => ({ id: sheet.id, name: sheet.name })),
    // The user is watching this grid, so an edit to a sheet the view is not
    // showing would otherwise land invisibly. Switch the tab and bring the
    // first cell of the batch (or the sheet's top-left) into view — the same
    // jump the find bar performs on a hit.
    focusSheet: (sheetId, address) => {
      const runtime = univerRef.current
      if (!runtime) return
      const workbook = runtime.univerAPI.getActiveWorkbook()
      const worksheet = workbook?.getSheetBySheetId(sheetId)
      if (!workbook || !worksheet) return
      focusWorksheet(worksheet, () => {
        if (worksheet.getSheetId() !== workbook.getActiveSheet()?.getSheetId()) {
          workbook.setActiveSheet(worksheet)
        }
      })
      if (address === undefined) return
      try {
        const { row, column } = parseAddress(address)
        void ensureLazyRangeLoaded(
          runtime,
          lazyWorkbookRef,
          worksheet,
          { startRow: row, endRow: row, startColumn: column, endColumn: column },
          setMessage,
        )
        worksheet.getRange(row, column, 1, 1).activate()
      } catch {
        /* the address is malformed, or the workbook closed mid-jump */
      }
    },
    applyOps: (steps, dryRun, batch) =>
      applyMcpOps(
        {
          workbook: () =>
            (lazyWorkbookRef.current && univerRef.current?.univerAPI.getActiveWorkbook()) || null,
          workbookLeft,
          redactionsReady,
          // the same rule as for Mind
          refusal: modelRefusal,
          run: (guarded, left) => runUiOpSteps(guarded, undefined, batch, left, modelRefusal),
          readCells: (addresses, sheetId) => readCellsImpl(readContext(), addresses, sheetId),
        },
        steps,
        dryRun,
        batch,
      ),
    saveTo: async (path, overwrite) => handleSave('save-as', true, { path, overwrite }),
  }
  useEffect(() => {
    const handlers = mcpSheetHandlersRef
    return installSheetsMcpBridge({
      hasWorkbook: () => handlers.current?.hasWorkbook() ?? false,
      context: () => handlers.current?.context(),
      readCells: (addresses, sheetId) => handlers.current?.readCells(addresses, sheetId) ?? {},
      sheets: () => handlers.current?.sheets() ?? [],
      focusSheet: (sheetId, address) => handlers.current?.focusSheet(sheetId, address),
      applyOps: async (steps, dryRun, batch) =>
        (await handlers.current?.applyOps(steps, dryRun, batch)) ?? {
          ok: false,
          reason: 'not ready',
        },
      saveTo: async (path, overwrite) =>
        (await handlers.current?.saveTo(path, overwrite)) ?? {
          ok: false,
          error: 'the spreadsheet is not ready',
        },
    })
  }, [])
  /// Re-renders the floating visuals after a journal mutation (edits and
  /// their undo/redo closures share it).
  function refreshLazyVisuals(state: LazyWorkbookState): void {
    const runtime = univerRef.current
    if (!runtime || lazyWorkbookRef.current !== state) return
    setPendingEdits(journalSize(state.editJournal))
    setVisualEditTick((tick) => tick + 1)
    requestVisualInstall()
  }

  function refreshDemoVisuals(): void {
    if (lazyWorkbookRef.current) return
    setVisualEditTick((tick) => tick + 1)
    queueDemoVisualInstallForActiveSheet()
  }

  const chartSyncRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null
    dirty: Map<string, CellBounds>
    pending: Map<string, CellBounds>
  }>({ timer: null, dirty: new Map(), pending: new Map() })

  function queueChartDataSync(sheetId: string, bounds: CellBounds): void {
    queueChartDataSyncImpl(visualSyncContext(), sheetId, bounds)
  }

  chartEditRef.current = (editKey, edit) => applyChartEditImpl(visualSyncContext(), editKey, edit)
  chartVectorRef.current = (editKey, rangeText) =>
    readChartVectorImpl(visualSyncContext(), editKey, rangeText)
  shapeEditRef.current = (visualId, changes) =>
    applyShapeEditImpl(visualSyncContext(), visualId, changes)

  // Ribbon echo of the selected chart; a live lookup so deletion, file
  // switches, and pending type edits reflect without extra bookkeeping.
  const selectedChart = (() => {
    if (!selectedVisual || selectedVisual.kind !== 'chart') return null
    const state = lazyWorkbookRef.current
    const live: WorkbookVisualObject | undefined = state
      ? [...state.file.visuals, ...state.editJournal.visualAdds].find(
          (candidate) => candidate.id === selectedVisual.id,
        )
      : (adapterRef.current.findVisual(selectedVisual.id) ?? undefined)
    if (!live?.chart || (state && state.editJournal.visualEdits.get(live.id)?.remove)) return null
    const pending =
      state && live.chartPath ? state.editJournal.chartEdits.get(live.chartPath) : undefined
    const currentChart = pending ? applyChartStateEdit(live.chart, pending) : live.chart
    const convertible = convertibleType(live.chart)
    const currentType = pending?.chartType ?? convertible
    const isPie =
      currentType !== null
        ? currentType === 'pie' || currentType === 'doughnut'
        : live.chart.chartTypes.some((type) => type.includes('pie') || type.includes('doughnut'))
    return {
      title: pending?.title ?? live.chart.title,
      convertible,
      currentType,
      canEdit: !state || live.chartPath !== undefined || live.id.startsWith('added-'),
      isPie,
      hasAxes: currentType !== null && !isPie,
      // A pending conversion always lands on a labelable family.
      canLabel: pending?.chartType !== undefined || chartSupportsDataLabels(live.chart.chartTypes),
      seriesCount: currentChart.series.length,
      categoryCount: currentChart.series[0]?.categories.length ?? 0,
      series: currentChart.series,
      legend: pending?.legend ?? live.chart.legend,
      axisTitles: { ...live.chart.axisTitles, ...pending?.axisTitles },
      dataLabels: pending?.dataLabels ?? live.chart.dataLabels,
      grouping: pending?.grouping ?? live.chart.grouping,
    }
  })()

  // Shape Format echo: the selected shape's paint with pending edits applied.
  const selectedShape = ((): SelectedShapeRibbon | null => {
    if (!selectedVisual || selectedVisual.kind !== 'shape') return null
    const state = lazyWorkbookRef.current
    if (!state) return null
    const live = [...state.file.visuals, ...state.editJournal.visualAdds].find(
      (candidate) => candidate.id === selectedVisual.id,
    )
    if (!live || !(isEditableShape(live) || isEditableFileVisual(live))) return null
    const edit = state.editJournal.visualEdits.get(live.id)
    if (edit?.remove) return null
    return {
      fillColor: edit?.fillColor ?? live.fillColor,
      lineColor: edit?.lineColor ?? live.lineColor,
    }
  })()

  const activePageLayout = (() => {
    const worksheet = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()
    const journalState = worksheet
      ? (lazyWorkbookRef.current?.editJournal.pageSetup.get(worksheet.getSheetId()) ?? {})
      : {}
    return {
      ...journalState,
      effectiveMargins: resolveMargins(
        journalState.margins,
        worksheet
          ? lazyWorkbookRef.current?.sheetFilePageSetups.get(worksheet.getSheetId())?.margins
          : undefined,
      ),
      showGridlines:
        journalState.showGridlines ?? (worksheet ? !worksheet.hasHiddenGridLines() : true),
      showHeadings:
        journalState.showHeadings ??
        (worksheet
          ? worksheet.getSheet().getConfig().rowHeader.hidden !== BooleanNumber.TRUE
          : true),
      rightToLeft: journalState.rightToLeft ?? (worksheet ? sheetIsRightToLeft(worksheet) : false),
      pageBreakPreview: worksheet ? pageBreakPreviewSheets.has(worksheet.getSheetId()) : false,
    }
  })()

  // Formula view is per sheet and persisted (sheetView/@showFormulas), so a
  // sheet can open showing formulas instead of values. The status bar says so;
  // without it the sheet reads as a broken one. activeSheetId is state so a
  // sheet switch re-renders this even when nothing else changed.
  const activeShowFormulas = (() => {
    const state = lazyWorkbookRef.current
    const sheetId =
      activeSheetId ??
      univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
    if (!sheetId || !state) return false
    return formulaViewSheets(state).has(sheetId)
  })()

  // Chart panels resolve their chart live (pending edits applied), so every
  // control reflects the state the next save would write.
  const visualDialogTarget = (() => {
    if (!visualDialog) return null
    const state = lazyWorkbookRef.current
    return state
      ? liveVisual(state, visualDialog.visualId)
      : ((adapterRef.current.findVisual(visualDialog.visualId) as WorkbookVisualObject | null) ??
          null)
  })()
  const picturePaneTarget =
    picturePaneId !== null && lazyWorkbookRef.current
      ? liveVisual(lazyWorkbookRef.current, picturePaneId)
      : null
  const applySizeResult = (visual: WorkbookVisualObject, result: SizeDialogResult): void => {
    const state = lazyWorkbookRef.current
    const runtime = univerRef.current
    const { size, editAs } = result
    const edit = size && state && runtime ? frameChangeEdit(state, runtime, visual, size) : null
    if (!edit && !editAs) return
    shapeEditRef.current(visual.id, { ...edit, ...(editAs ? { editAs } : {}) })
  }
  const chartDialogTarget = (() => {
    if (!chartDialog) return null
    const state = lazyWorkbookRef.current
    const live: WorkbookVisualObject | undefined = state
      ? [...state.file.visuals, ...state.editJournal.visualAdds].find(
          (candidate) =>
            candidate.chartPath === chartDialog.editKey || candidate.id === chartDialog.editKey,
        )
      : (adapterRef.current.findVisual(chartDialog.editKey) ?? undefined)
    // A visual pending removal must not keep a live panel producing edits.
    if (!live?.chart || (state && state.editJournal.visualEdits.get(live.id)?.remove)) return null
    const pending =
      state && live.chartPath ? state.editJournal.chartEdits.get(live.chartPath) : undefined
    return {
      visualId: live.id,
      chart: applyChartStateEdit(live.chart, pending),
      supported: chartSupportsSeriesReplace(live.chart.chartTypes),
    }
  })()

  // genoffice CLI (`open --range`, `selection`): the shell evaluates this hook
  useEffect(() => {
    ;(window as unknown as Record<string, unknown>).__genofficeControl = (req: ControlRequest) =>
      handleSheetsControl(
        req,
        univerRef.current?.univerAPI.getActiveWorkbook(),
        lazyWorkbookRef.current !== null && !marksRef.current.loading,
        redactionIndexRef.current,
        {
          ribbon: handleRibbonCommand,
          edge: async (edge) => {
            await univerRef.current?.univerAPI.executeCommand(
              edge === 'start' ? SELECT_SHEET_HOME_ID : SELECT_SHEET_END_ID,
            )
          },
          zoomPercent: () => {
            const sheet = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()
            return sheet ? percentFromRatio(sheet.getZoom()) : zoomPercent
          },
        },
      )
  })

  // one format pane at a time, in its own column beside the grid
  const formatPane =
    picturePaneTarget && lazyWorkbookRef.current ? (
      <PictureFormatPane
        key={picturePaneTarget.id}
        visual={picturePaneTarget}
        frame={visualFrameInfo(lazyWorkbookRef.current, picturePaneTarget.id)}
        disabled={
          selectedVisual?.id !== picturePaneTarget.id ||
          workbookFile?.readOnly === true ||
          isViewOnly()
        }
        onSize={(result) => applySizeResult(picturePaneTarget, result)}
        onEdit={(changes) => shapeEditRef.current(picturePaneTarget.id, changes)}
        onClose={() => setPicturePaneId(null)}
      />
    ) : chartDialog && chartDialogTarget && chartDialog.kind === 'format' ? (
      <ChartFormatPane
        chart={chartDialogTarget.chart}
        element={
          chartElement?.visualId === chartDialogTarget.visualId ? chartElement.element : null
        }
        onEdit={(edit) => chartEditRef.current(chartDialog.editKey, edit)}
        onClose={() => setChartDialog(null)}
      />
    ) : null

  const aiScopeChip = resolveScopeChip(aiRunScope, aiScope, aiScopeDismissed)
  const aiClarifyCard: SheetsMindPanelProps['clarify'] = aiClarify
    ? {
        questions: aiClarify,
        onSubmit: (answers, qa) => {
          setChat((previous) => withReceipt(previous, qa))
          settleClarify({ answers })
        },
        onSkip: () => settleClarify({ answers: '', cancelled: true }),
      }
    : null

  return (
    <>
      {/* an overlay, not a replacement: the grid stays mounted (Univer must not lose its container) */}
      {engineUnavailable && <EngineUnavailableScreen reason={engineUnavailable} overlay />}
      <ToastHost />
      {fullLoadPrompt && (
        <FullLoadDialog
          kind={fullLoadPrompt}
          onClose={() => setFullLoadPrompt(null)}
          onLoad={() => {
            setFullLoadPrompt(null)
            const runtime = univerRef.current
            if (!runtime) return
            setMessage(t('appFullLoadRunning'))
            // Joins a load that is already running (e.g. from Print).
            void startFullLoad(runtime, lazyWorkbookRef, setMessage)
          }}
        />
      )}
      {visualDialog && visualDialogTarget && (
        <VisualDialog
          kind={visualDialog.kind}
          visual={visualDialogTarget}
          frame={
            lazyWorkbookRef.current
              ? visualFrameInfo(lazyWorkbookRef.current, visualDialogTarget.id)
              : null
          }
          onApply={(changes) => {
            if (visualDialog.kind === 'size') {
              applySizeResult(visualDialogTarget, changes as SizeDialogResult)
              return
            }
            shapeEditRef.current(visualDialogTarget.id, changes as ShapeEditChanges)
          }}
          onClose={() => setVisualDialog(null)}
        />
      )}
      {viewImage && (
        <ImageViewer
          src={viewImage}
          lang={getLang()}
          labels={{
            zoomIn: t('appZoomIn'),
            zoomOut: t('appZoomOut'),
            actualSize: t('appImgActualSize'),
            fitToWindow: t('appImgFitWindow'),
            save: t('appImgSaveAs'),
            close: t('appImgClose'),
          }}
          onClose={() => setViewImage(null)}
        />
      )}
      {chartDialog && chartDialogTarget && chartDialog.kind === 'select-data' && (
        <SelectDataDialog
          chart={chartDialogTarget.chart}
          supported={chartDialogTarget.supported}
          readVector={(range) => chartVectorRef.current(chartDialog.editKey, range)}
          onApply={(edit) => chartEditRef.current(chartDialog.editKey, edit)}
          onClose={() => setChartDialog(null)}
        />
      )}
      <ExcelShell
        onAiPanelOpen={refreshGskStatus}
        sidePane={formatPane}
        openingWorkbook={openingWorkbook}
        {...(workbookFile
          ? {
              askUniBindingKey: `${workbookFile.path ?? workbookFile.name}|${workbookFile.uniworkBound ? 'u' : 'l'}`,
            }
          : {})}
        prompt={prompt}
        aiPreset={aiPreset}
        aiSettingsReading={aiSettingsReading}
        handed={aiHanded}
        sendGate={uniworkSendGate}
        handedDocument={{ instance: workbookFile?.sessionId, path: workbookFile?.path }}
        preview={preview}
        sheetHasContent={sheetHasContent}
        pageLayout={activePageLayout}
        printHost={printHost}
        onClosePrint={() => setPrintHost(null)}
        calcManual={calcManual}
        showFormulas={activeShowFormulas}
        onGoalSeek={(setCell, toValue, byCell) => {
          const runtime = univerRef.current
          if (!runtime) return Promise.reject(new Error(t('appWorkbookNotReady')))
          return whileWorking(() => solveGoalSeek(runtime, { setCell, toValue, byCell }))
        }}
        onDataTable={(input) => {
          const runtime = univerRef.current
          if (!runtime) return Promise.reject(new Error(t('appWorkbookNotReady')))
          return whileWorking(() => applyDataTable(runtime, input))
        }}
        onGetDataTableRange={() => {
          // Excel's flow starts from the selected table region; a single-cell
          // selection cannot be a data table, so the field starts empty.
          const range = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveRange()
          return range && range.getHeight() > 1 && range.getWidth() > 1 ? range.getA1Notation() : ''
        }}
        onFillSeries={(options) => {
          const runtime = univerRef.current
          return runtime ? applyFillSeries(runtime, options, t) : t('appWorkbookNotReady')
        }}
        onGetFillSeriesContext={() =>
          fillSeriesContext(univerRef.current, lazyWorkbookRef.current?.file.date1904 === true)
        }
        selectionFormat={selectionFormat}
        formatPainterActive={formatPainterActive}
        cellMode={cellMode}
        statusMessage={
          openingWorkbook
            ? t('appOpeningWorkbook')
            : progressivePreview
              ? t(progressivePreview)
              : message
        }
        emptyCsvNotice={emptyCsvNotice}
        onOpenWorkbook={() => void handleInspectWorkbook()}
        onDismissEmptyCsvNotice={() => setEmptyCsvNotice(false)}
        aiBusy={aiBusy}
        {...(sessionUsage !== undefined ? { sessionUsage } : {})}
        chat={chat}
        historicChat={historicChat}
        attachments={attachments}
        attachNotice={attachNotice}
        onPickAttachments={() => void handlePickAttachments()}
        onAddAttachmentPaths={(paths) => void handleAddAttachmentPaths(paths)}
        onAddPastedImage={(data, ext) => void handleAddPastedImage(data, ext)}
        onRemoveAttachment={handleRemoveAttachment}
        onPromptChange={setPrompt}
        onSend={handleSend}
        mind={
          mind.panel && {
            ...mind.panel,
            scopeRange: aiScopeChip.range,
            scopeColumns: aiScopeChip.columns ?? null,
            scopeLocked: aiScopeChip.locked,
            onScopeDismiss: () => {
              setAiScopeDismissed(true)
              setAiSelectionAskAnchor(null)
            },
            holdScope: () => {
              const scope = aiScopeDismissed ? null : aiScope
              // what the chip would say of the selection as it is now, not of a running turn's
              const { range, columns } = resolveScopeChip(undefined, aiScope, aiScopeDismissed)
              return { range, columns: columns ?? null, apply: () => setAiRunScope(scope) }
            },
            clarify: aiClarifyCard,
          }
        }
        onStop={handleStopAgent}
        onNewChat={handleNewChat}
        onUndo={handleUndo}
        aiScopeRange={aiScopeChip.range}
        aiScopeColumns={aiScopeChip.columns ?? null}
        aiScopeLocked={aiScopeChip.locked}
        aiSelectionAskAnchor={aiSelectionAskAnchor}
        onAiSelectionAskDismiss={() => setAiSelectionAskAnchor(null)}
        aiAskDraft={aiAskDraftRef}
        onAiScopeDismiss={() => {
          setAiScopeDismissed(true)
          setAiSelectionAskAnchor(null)
        }}
        onAiCitation={handleAiCitation}
        canUndo={univerHist.canUndo || (!lazyWorkbookRef.current && adapterRef.current.canUndo)}
        canRedo={univerHist.canRedo}
        onCommand={handleRibbonCommand}
        onIsCellEditing={isCellEditing}
        zoomPercent={zoomPercent}
        statusBarFuncs={statusBarFuncs}
        onToggleStatusBarFunc={toggleStatusBarStat}
        canSave={
          engineUnavailable === null &&
          workbookFile?.readOnly !== true &&
          (pendingEdits > 0 ||
            workbookFile?.unsavedNew === true ||
            workbookFile?.restoredFromRecovery === true ||
            workbookFile?.uniworkBound === true)
        }
        onSave={saveFromGrid}
        canSaveAs={engineUnavailable === null && workbookFile !== null}
        onSaveAs={() => void handleSave('save-as')}
        onRedo={handleRedo}
        autoSave={autoSaveOn}
        onAutoSaveChange={setAutoSave}
        autoSaveHidden={autoSaveLocked}
        aiViewOnly={aiViewOnly}
        aiClarify={aiClarifyCard}
        selectedChart={selectedChart}
        selectedShape={selectedShape}
        selectedVisualKind={
          selectedVisual?.kind === 'image' || selectedVisual?.kind === 'shape'
            ? selectedVisual.kind
            : null
        }
        selectedTable={selectedTable}
        outlineSummary={outlineSummarySettings(
          lazyWorkbookRef.current,
          univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId(),
        )}
        tableCreatedSeq={tableCreatedSeq}
        onGetCreateTableRange={() => createTableDefaultRange(tableDesignContext())}
        onGetSortColumns={sortColumnOptions}
        onPrepareCustomSort={(open) => prepareCustomSortImpl(ribbonContext(), open)}
        onGetSheetProtection={sheetProtectionEcho}
        onProtectSheet={protectActiveSheet}
        onUnprotectSheet={unprotectActiveSheet}
        sheetTabActions={sheetTabActions}
        workbookTurn={workbookTurnRef.current}
        onGetWorkbookProtection={workbookProtectionEcho}
        passwordProtected={workbookFile?.passwordProtected === true}
        spellcheckOn={spellcheckOn}
        formulaBarVisible={formulaBarVisible}
        crossHighlightVisible={crossHighlightVisible}
        splitActive={splitActive}
        filterOn={filterOn}
        watchWindowOpen={watchOpen}
        pageLayoutView={pageLayoutView}
        showRuler={showRuler}
        pageLayoutResult={pageLayoutResult}
        pageLayoutActiveCell={pageLayoutActiveCell}
        onGetGridCanvas={gridCanvas}
        onPageLayoutSelectCell={(row, column) => selectPageLayoutCell(row, column, false)}
        onPageLayoutOpenCell={(row, column) => selectPageLayoutCell(row, column, true)}
        onGetProtectedRanges={protectedRangesSnapshot}
        onApplyProtectedRanges={(ranges) => whileWorking(() => applyProtectedRanges(ranges))}
        onGetDefinedNames={definedNameRows}
        onDefinedNameAction={handleDefinedNameAction}
        onGetPivotFields={(sourceRange) => pivotFieldOptionsImpl(pivotContext(), sourceRange)}
        onGetSourceRange={() => getSourceRangeImpl(pivotContext())}
        onCreatePivot={(request) => handleCreatePivotImpl(pivotContext(), request)}
        onGetPivotEditSeed={() => pivotEditInitialImpl(pivotContext())}
        onEditPivot={(config) => handleEditPivotApplyImpl(pivotContext(), config)}
        onGetPivotFieldMembers={(fieldIndex) => pivotFieldMembersImpl(pivotContext(), fieldIndex)}
        pivotSelectionKey={pivotSelectionKey}
        onRefreshPivot={() => handleRefreshPivotImpl(pivotContext())}
        onIsSelectionInPivot={() => isSelectionInPivotImpl(pivotContext())}
        onGetActiveCell={() => activeCellLabelImpl(dataToolsContext())}
        onGetAnchorValue={anchorCellValue}
        onReadFormatSummary={readFormatSummary}
        onReadAxisSize={readAxisSize}
        activeCellA1={activeCellA1}
        onGoToReference={(ref) => goToReferenceImpl(dataToolsContext(), ref)}
        onListDefinedNames={() => listDefinedNamesImpl(dataToolsContext())}
        onReadWorkbookQueries={readWorkbookQueries}
        onRefreshWorkbookQuery={
          window.desktopApi.refreshWorkbookConnection &&
          !aiViewOnly &&
          !isViewOnly() &&
          !workbookFile?.readOnly
            ? refreshWorkbookQuery
            : undefined
        }
        onReadPasteSpecialSource={readPasteSpecialSourceFromRuntime}
        onPasteSpecial={handlePasteSpecial}
        functionArguments={functionArgumentsHost}
        onListFunctions={() => {
          const runtime = univerRef.current
          return runtime ? readLiveFunctionInfos(runtime) : []
        }}
        onCreateSubtotal={(config) => handleCreateSubtotalImpl(dataToolsContext(), config)}
        onCreateConsolidate={(config) => handleCreateConsolidateImpl(dataToolsContext(), config)}
        onGetConsolidateDefault={() => consolidateDefaultReferenceImpl(dataToolsContext())}
        onApplyHeaderFooter={(result) => handleApplyHeaderFooterImpl(pageLayoutContext(), result)}
      />
      {openingWorkbook &&
        !awaitingEncryptedPassword &&
        (importProgress ? (
          <div className="workbook-opening-screen" role="status" aria-live="polite">
            <ImportProgressCard
              progress={importProgress}
              label={t('appOpeningWorkbook')}
              cancelLabel={t('appDialogCancel')}
              onCancel={() => {
                // the open ends with nothing opened, but it is the user's own
                // doing: it is not a failed open and not a cancelled selection
                importCancelledRef.current = true
                void window.desktopApi?.cancelImport?.()
              }}
            />
          </div>
        ) : openStalled ? (
          <div className="workbook-opening-screen" role="alert">
            <div className="workbook-opening-card workbook-opening-failed">
              <p>{t('appOpenStalled')}</p>
              <button type="button" className="primary-action" onClick={retryWorkbookOpen}>
                {t('appOpenRetry')}
              </button>
            </div>
          </div>
        ) : (
          <WorkbookOpeningScreen />
        ))}
      {encryptedPasswordPrompt && (
        <EncryptedWorkbookPasswordDialog
          failure={encryptedPasswordPrompt.failure}
          onSubmit={(password) => answerEncryptedWorkbookPassword(password)}
          onClose={() => answerEncryptedWorkbookPassword(null)}
        />
      )}
      {changeWorkbookPasswordOpen && (
        <ChangeWorkbookPasswordDialog
          onSubmit={updateWorkbookPassword}
          onClose={() => setChangeWorkbookPasswordOpen(false)}
        />
      )}
      <SheetsCommentsSurface getRuntime={getRuntime} file={workbookFile} onStatus={setMessage} />
      <NotePicturesPane
        file={workbookFile}
        pending={pendingNotePictures()}
        onRemove={(sheetId, row, column) =>
          handleRemoveNotePicture(ribbonContext(), sheetId, row, column)
        }
        getRuntime={getRuntime}
        readOnly={workbookFile?.readOnly === true || isViewOnly()}
      />
      <ThreadHoverCard hover={threadHover} />
      <NumberAsTextCard hover={numTextHover} raised={threadHover !== null} />
      <NotePictureHoverCard
        card={notePopupCard}
        sessionId={workbookFile?.sessionId}
        onRemove={(sheetId, row, column) => {
          handleRemoveNotePicture(ribbonContext(), sheetId, row, column)
          setNotePopupCard(null)
        }}
        readOnly={workbookFile?.readOnly === true || isViewOnly()}
      />
      {redactDialog && (
        <RedactDialog
          // the dialog makes its default from these names, never from a cell's value
          usedLabels={marksRef.current.labels()}
          selection={redactDialog.selection}
          onSubmit={onRedactConfirm}
          onCancel={() => {
            setRedactDialog(null)
            focusGrid()
          }}
        />
      )}
      {findReplaceService && (
        <FindReplacePanel
          service={findReplaceService}
          getWorkbook={() =>
            univerRef.current?.univer
              .__getInjector()
              .get(IUniverInstanceService)
              .getCurrentUnitOfType<Workbook>(UniverInstanceType.UNIVER_SHEET) ?? null
          }
          onJumpTo={(sheetId, bounds) =>
            void selectWorkbookRange(readContext(), sheetId, bounds, setMessage)
          }
          onClose={() =>
            univerRef.current?.univer.__getInjector().get(FindReplaceController).closePanel()
          }
          registerContainer={(element) => {
            const disposable = univerRef.current?.univer
              .__getInjector()
              .get(ILayoutService)
              .registerContainerElement(element)
            return () => disposable?.dispose()
          }}
        />
      )}
      {spellDialogOpen && (
        <SpellingDialog
          onClose={() => setSpellDialogOpen(false)}
          getWorkbook={() => univerRef.current?.univerAPI.getActiveWorkbook() ?? null}
          isWithheld={(sheetId, row, column) =>
            redactionIndexRef.current.labelAt(sheetId, row, column) !== null ||
            cellHoldsFileFormula(lazyWorkbookRef.current, sheetId, row, column)
          }
          onJumpTo={(sheetId, row, column) => {
            void selectWorkbookRange(
              readContext(),
              sheetId,
              { startRow: row, endRow: row, startColumn: column, endColumn: column },
              setMessage,
            )
          }}
          lazyNote={
            lazyWorkbookRef.current && !lazyWorkbookRef.current.flags.preloadComplete
              ? t('appLoadedRegionOnly')
              : ''
          }
          sessionIgnoredRef={spellSessionIgnoredRef}
          setMessage={setMessage}
        />
      )}
      {cellsDialog !== null && univerRef.current && (
        <InsertDeleteCellsDialog
          mode={cellsDialog}
          onApply={(choice) => {
            const runtime = univerRef.current
            if (runtime) runCellsChoice(runtime, cellsDialog, choice)
          }}
          onClose={() => setCellsDialog(null)}
        />
      )}
      {sortWarning !== null && (
        <SortWarningDialog onAnswer={sortWarning.answer} onClose={() => setSortWarning(null)} />
      )}
      {advancedFilterColumns !== null && (
        <AdvancedFilterDialog
          columns={advancedFilterColumns}
          onApply={(criteria) => handleApplyAdvancedFilterImpl(dataToolsContext(), criteria)}
          onClose={() => setAdvancedFilterColumns(null)}
        />
      )}
      {symbolDialogOpen && (
        <SymbolDialog
          onInsert={(char) => handleInsertSymbolImpl(dataToolsContext(), char)}
          onClose={() => setSymbolDialogOpen(false)}
        />
      )}
      {screenshotDialogOpen && (
        <ScreenshotDialog
          onInsert={(dataUrl, width, height) =>
            handleInsertScreenshot(visualContext(), dataUrl, width, height)
          }
          onClose={() => setScreenshotDialogOpen(false)}
        />
      )}
      {iconsDialogOpen && (
        <IconsDialog
          onInsert={(dataUrl, size, name) =>
            handleInsertIconImpl(visualContext(), dataUrl, size, name)
          }
          onClose={() => setIconsDialogOpen(false)}
        />
      )}
      {equationDialogOpen && (
        <EquationDialog
          onInsert={(dataUrl, width, height) =>
            handleInsertEquationImpl(visualContext(), dataUrl, width, height)
          }
          onClose={() => setEquationDialogOpen(false)}
        />
      )}
      {recommendedCharts !== null && (
        <RecommendedChartsDialog
          recommendations={recommendedCharts}
          onPick={(kind) => void whileWorking(() => handleInsertChartImpl(visualContext(), kind))}
          onClose={() => setRecommendedCharts(null)}
        />
      )}
      {slicerPicker !== null && (
        <SlicerFieldPicker
          fields={slicerPicker.fields}
          onPick={(field) => handleCreateSlicerImpl(pivotContext(), field)}
          onClose={() => setSlicerPicker(null)}
        />
      )}
      <SlicerPanels
        slicers={slicers}
        onToggle={(slicerId, member) => handleSlicerToggleImpl(pivotContext(), slicerId, member)}
        onSelectAll={(slicerId) => handleSlicerSelectAllImpl(pivotContext(), slicerId)}
        onRemove={(slicerId) => handleRemoveSlicerImpl(pivotContext(), slicerId)}
      />
      {timelinePicker !== null && (
        <TimelineFieldPicker
          fields={timelinePicker.fields}
          onPick={(field) => handleCreateTimelineImpl(pivotContext(), field)}
          onClose={() => setTimelinePicker(null)}
        />
      )}
      <TimelinePanels
        timelines={timelines}
        onRange={(timelineId, start, end) =>
          handleTimelineRangeImpl(pivotContext(), timelineId, { start, end })
        }
        onClear={(timelineId) => handleTimelineRangeImpl(pivotContext(), timelineId, null)}
        onRemove={(timelineId) => handleRemoveTimelineImpl(pivotContext(), timelineId)}
      />
      {watchOpen && (
        <WatchWindowPanel
          watches={watchCells}
          onResolve={resolveWatch}
          onAddSelection={addWatchSelection}
          onRemove={(key) => setWatchCells(watchCells.filter((cell) => watchKey(cell) !== key))}
          onClose={() => setWatchOpen(false)}
        />
      )}
      {linksOpen && (
        <ExternalLinksPanel
          links={linkStatuses}
          busy={linksBusy}
          readOnly={workbookFile?.readOnly === true || aiViewOnly || isViewOnly()}
          notice={linksNotice}
          onUpdate={() => {
            void (async () => {
              const file = lazyWorkbookRef.current?.file
              if (!file || file.needsSaveAs || linksBusy) return
              setLinksBusy(true)
              try {
                requireLinkOwner(file, file.sessionId)
                let updatingId: string | undefined
                await updateExternalLinksFlow({
                  // quiet: a no-op first save is expected here, not a toast.
                  // Real failures still land in the message bar. The update
                  // reads the session, so it must hold every edit.
                  save: () => {
                    const current = requireLinkOwner(file, updatingId)
                    return handleSave('save', !current.uniworkBound, undefined, undefined, 'reopen')
                  },
                  update: () => {
                    // the first save swaps the workbook session, so the id is
                    // read here rather than captured before the flow ran
                    const current = requireLinkOwner(file)
                    updatingId = current.sessionId
                    return window.desktopApi.updateExternalLinks({
                      sessionId: current.sessionId,
                    })
                  },
                  apply: (report) => {
                    requireLinkOwner(file, updatingId)
                    const linkRuntime = univerRef.current
                    const linkState = lazyWorkbookRef.current
                    if (linkRuntime && linkState) {
                      applyExternalLinkValues(linkState, linkRuntime, report)
                      setPendingEdits(journalSize(linkState.editJournal))
                    }
                  },
                  onStatuses: (report) => {
                    setLinksNotice(null)
                    setLinkStatuses(report.links)
                  },
                })
              } catch (error) {
                setMessage(error instanceof Error ? error.message : String(error))
              } finally {
                setLinksBusy(false)
              }
            })()
          }}
          onBreak={(index) => {
            void (async () => {
              const file = lazyWorkbookRef.current?.file
              const sessionId = file && !file.needsSaveAs ? file.sessionId : null
              if (!file || sessionId === null || linksBusy) return
              setLinksBusy(true)
              try {
                requireLinkOwner(file, sessionId)
                // Usage coordinates must reflect pending row shifts and formula replacements.
                const saved = await handleSave('save', !file.uniworkBound)
                if (!saved.ok && saved.reason !== 'no-edits') return
                const currentId = requireLinkOwner(file).sessionId
                await breakExternalLinkFlow({
                  index,
                  readUsage: () =>
                    window.desktopApi.readExternalLinkUsage({ sessionId: currentId }),
                  journal: async (cells) => {
                    requireLinkOwner(file, currentId)
                    const runtime = univerRef.current
                    const stateAtJournal = lazyWorkbookRef.current
                    if (!runtime || !stateAtJournal) return async () => {}
                    const { restore } = await journalExternalLinkLiterals(
                      runtime,
                      cells,
                      stateAtJournal.editJournal,
                    )
                    return async () => {
                      // a split save can land phase one (which carried the ops)
                      // and then fail phase two after reopening the workbook:
                      // the file has the break, so putting the formulas back
                      // would now contradict it. The workbook that stays open
                      // beside such a file keeps the break for its next save.
                      if (lazyWorkbookRef.current !== stateAtJournal) return
                      if (linkOpsWritten(stateAtJournal)) return
                      await restore()
                    }
                  },
                  queue: (ops) => {
                    requireLinkOwner(file, currentId)
                    setPendingLinkOps(ops)
                  },
                  clear: () => setPendingLinkOps(null),
                  save: () => handleSave('save'),
                })
              } catch (error) {
                setMessage(error instanceof Error ? error.message : String(error))
              } finally {
                setLinksBusy(false)
                refreshLinkStatuses()
              }
            })()
          }}
          onChangeSource={(index) => {
            void (async () => {
              const file = lazyWorkbookRef.current?.file
              const sessionId = file && !file.needsSaveAs ? file.sessionId : null
              if (!file || sessionId === null || linksBusy) return
              // a web source has no local file to point at
              if (linkStatuses.find((link) => link.index === index)?.source === null) return
              setLinksBusy(true)
              const left = workbookLeft()
              try {
                requireLinkOwner(file, sessionId)
                const picked = await window.desktopApi.selectExternalLinkSource()
                // a save meanwhile gives the same workbook another session, or another path
                const current = lazyWorkbookRef.current?.file
                if (left() || !current) return notChangedElsewhere()
                if (!picked) return
                requireLinkOwner(current)
                setPendingLinkOps({
                  broken: [],
                  retargets: [{ index, target: externalFileTarget(picked) }],
                })
                await handleSave('save')
              } catch (error) {
                setMessage(error instanceof Error ? error.message : String(error))
              } finally {
                setPendingLinkOps(null)
                setLinksBusy(false)
                refreshLinkStatuses()
              }
            })()
          }}
          onReveal={(index) => {
            const file = lazyWorkbookRef.current?.file
            if (file) window.desktopApi.revealLinkSource({ sessionId: file.sessionId, index })
          }}
          onClose={() => setLinksOpen(false)}
        />
      )}
      {/* last: the question can come while another dialog is open and lies over it */}
      {recoveryPrompt && (
        <RecoveryDialog
          prompt={recoveryPrompt}
          onChoose={(restore) => {
            setRecoveryPrompt(null)
            window.desktopApi?.replyRecoveryPrompt?.(restore)
          }}
        />
      )}
    </>
  )

  /** the active sheet laid out as printed pages, for View ▸ Page Layout */
  async function buildPageLayout(): Promise<PageLayoutResult> {
    const host = await openPrintPreviewHost(pageLayoutContext())
    if (!host) return { ok: false, message: t('appPageLayoutUnavailable') }
    try {
      const job = await host.buildJob('active', {})
      const document = job.documents[0]
      if (!document) return { ok: false, message: t('appPrintNothing') }
      return {
        ok: true,
        build: {
          html: assemblePrintHtml(job.documents).html,
          pages: document.pages.map((record) => record.page),
          paper: document.paper,
          margins: document.margins,
        },
      }
    } catch (error) {
      if (!(error instanceof PrintError)) console.error('Page Layout failed', error)
      return {
        ok: false,
        message: error instanceof PrintError ? error.message : t('appPageLayoutUnavailable'),
      }
    }
  }

  /** the grid canvas Page Layout covers (the formula bar and sheet tabs stay usable) */
  function gridCanvas(): HTMLElement | null {
    const runtime = univerRef.current
    const workbook = runtime?.univerAPI.getActiveWorkbook()
    if (!runtime || !workbook) return null
    try {
      return (
        runtime.univer
          .__getInjector()
          .get(PageLayoutRenderManager)
          .getRenderById(workbook.getId())
          ?.engine.getCanvasElement() ?? null
      )
    } catch {
      return null
    }
  }

  /** a Page Layout click: select the cell; a double-click edits it back in Normal view */
  function selectPageLayoutCell(row: number, column: number, open: boolean): void {
    const sheet = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()
    if (!sheet) return
    try {
      sheet.getRange(row, column, 1, 1).activate()
      setPageLayoutActiveCell({ row, column })
      if (open) setPageLayoutView(false)
    } catch (error) {
      console.error('Page Layout cell selection failed', error)
    }
  }

  function definedNameRows(): {
    names: DefinedNameRow[]
    sheets: { id: string; name: string }[]
    activeSheetId: string | null
  } {
    const workbook = univerRef.current?.univerAPI.getActiveWorkbook()
    const activeSheetId = workbook?.getActiveSheet()?.getSheetId() ?? null
    const sheets =
      workbook?.getSheets().map((sheet) => ({
        id: sheet.getSheetId(),
        name: sheet.getSheetName(),
      })) ?? []
    const sheetNames = new Map(sheets.map((sheet) => [sheet.id, sheet.name]))
    const names = univerDefinedNames(univerRef.current).map((defined) => {
      const localSheetId = defined.getLocalSheetId()
      const scoped = localSheetId !== undefined && localSheetId !== 'AllDefaultWorkbook'
      return {
        name: defined.getName(),
        ref: defined.getFormulaOrRefString(),
        scopeSheetId: scoped ? localSheetId : null,
        scopeLabel: scoped ? (sheetNames.get(localSheetId) ?? localSheetId) : t('appScopeWorkbook'),
      }
    })
    return { names, sheets, activeSheetId }
  }

  function handleDefinedNameAction(action: DefinedNameAction): DefinedNameFailure | null {
    const runtime = univerRef.current
    const workbook = runtime?.univerAPI.getActiveWorkbook()
    if (!workbook || !lazyWorkbookRef.current) {
      return { field: null, text: t('appNamesNeedFile') }
    }
    // the engine's own checks before it adds a name are all about the name
    const field: DefinedNameFailure['field'] = action.kind === 'add' ? 'name' : null
    if (action.kind !== 'remove' && action.ref.replace(/^=/, '').trim() === '')
      return { field: 'ref', text: t('dlgRangeRefInvalid') }
    const named =
      action.kind === 'add' || (action.kind === 'update' && action.name !== action.originalName)
    // The save refuses such a name, and by then the workbook has it.
    if (named && !isAllowedDefinedName(action.name))
      return { field: 'name', text: t('appNameInvalid') }
    try {
      if (action.kind === 'add') {
        const wb = workbook as unknown as {
          newDefinedNameBuilder(): {
            load(param: Record<string, unknown>): { build(): unknown }
          }
          insertDefinedNameBuilder(param: unknown): void
        }
        wb.insertDefinedNameBuilder(
          wb
            .newDefinedNameBuilder()
            .load({
              name: action.name,
              formulaOrRefString: action.ref.replace(/^=/, ''),
              localSheetId: action.sheetId ?? 'AllDefaultWorkbook',
            })
            .build(),
        )
      } else {
        const target = univerDefinedNames(runtime).find((defined) => {
          const localSheetId = defined.getLocalSheetId()
          const scoped = localSheetId !== undefined && localSheetId !== 'AllDefaultWorkbook'
          const scopeSheetId = scoped ? localSheetId : null
          const originalName = action.kind === 'update' ? action.originalName : action.name
          return defined.getName() === originalName && scopeSheetId === action.scopeSheetId
        })
        if (!target) return { field: null, text: t('appNameGone') }
        if (action.kind === 'remove') {
          target.delete()
        } else {
          if (action.name !== action.originalName) target.setName(action.name)
          target.setRef(action.ref.replace(/^=/, ''))
        }
      }
    } catch (error: unknown) {
      return { field, text: error instanceof Error ? error.message : t('appNameApplyFailed') }
    }
    setMessage(t('appNamesUpdated'))
    return null
  }

  /// Effective protection of the active sheet: journal override, else file
  /// state; null while unknown (still indexing) or in the demo workbook.
  function sheetProtectionEcho(): { protected: boolean; hasPassword: boolean } | null {
    const state = lazyWorkbookRef.current
    const sheetId = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
    if (!state || !sheetId) return null
    const info = effectiveSheetProtection(state, sheetId)
    return info ? { protected: info.protected, hasPassword: info.hasPassword } : null
  }

  async function protectActiveSheet(request: {
    password: string | null
    allow: SheetProtectionAllow
  }): Promise<string | null> {
    const sheetId = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
    if (!sheetId) return t('appProtectionNeedsFile')
    const outcome = await runUiOps(
      [
        {
          op: 'protect_sheet',
          sheetId,
          protected: true,
          allow: request.allow,
          ...(request.password ? { password: request.password } : {}),
        },
      ],
      t('appProtectionWillWrite'),
    )
    return outcome.ok ? null : (outcome.reason ?? t('appApplyTxFailed'))
  }

  async function unprotectActiveSheet(password: string): Promise<string | null> {
    const sheetId = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
    if (!sheetId) return t('appProtectionNeedsFile')
    const outcome = await runUiOps(
      [{ op: 'protect_sheet', sheetId, protected: false, password }],
      t('appProtectionWillRemove'),
    )
    return outcome.ok ? null : (outcome.reason ?? t('appApplyTxFailed'))
  }

  function workbookProtectionEcho(): boolean | null {
    const state = lazyWorkbookRef.current
    if (!state) return null
    return workbookStructureLocked(state)
  }

  /// The active sheet's allow-edit ranges, or an error the dialog surfaces.
  function protectedRangesSnapshot(): {
    ranges: readonly {
      name: string
      sqref: string
      hasPassword: boolean
      /** the hash, when this session computed it; a file's own hashes stay in the file */
      password?: SheetPasswordHash
    }[]
    error: string | null
  } {
    const state = lazyWorkbookRef.current
    const sheetId = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
    if (!state || !sheetId) return { ranges: [], error: t('appProtectionNeedsFile') }
    const file = state.sheetProtectedRanges.get(sheetId)
    if (!file && !state.editJournal.sheets.added.has(sheetId)) {
      return { ranges: [], error: t('appProtectionNeedsIndexed') }
    }
    return { ranges: file ?? [], error: null }
  }

  async function applyProtectedRanges(
    ranges: readonly { name: string; sqref: string; password?: string }[],
  ): Promise<string | null> {
    const state = lazyWorkbookRef.current
    const sheetId = univerRef.current?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
    if (!state || !sheetId) return t('appProtectionNeedsFile')
    const snapshot = protectedRangesSnapshot()
    if (snapshot.error !== null) return snapshot.error
    // A rewrite cannot preserve password hashes it does not know; fail closed.
    // A hash this session computed travels in the request and survives.
    if (snapshot.ranges.some((range) => range.hasPassword && range.password === undefined)) {
      return t('appRangesPasswordBlocked')
    }
    const kept = new Map(snapshot.ranges.map((range) => [range.name, range]))
    const hashed = await Promise.all(
      ranges.map(async (range) => {
        if (range.password) {
          return {
            name: range.name,
            sqref: range.sqref,
            hasPassword: true,
            password: await hashSheetPassword(range.password),
          }
        }
        const prior = kept.get(range.name)
        if (prior?.password !== undefined) {
          return {
            name: range.name,
            sqref: range.sqref,
            hasPassword: true,
            password: prior.password,
          }
        }
        return { name: range.name, sqref: range.sqref, hasPassword: false }
      }),
    )
    // another workbook was opened while the passwords were hashed
    if (lazyWorkbookRef.current !== state) return t('appApplyTxFailed')
    state.sheetProtectedRanges.set(sheetId, hashed)
    recordProtectedRangesChange(state.editJournal, sheetId)
    setPendingEdits(journalSize(state.editJournal))
    setMessage(t('appRangesRecorded', { count: ranges.length }))
    return null
  }
}
