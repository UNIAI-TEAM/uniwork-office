// one definition, in the package both carriers and both apps can reach
export { REDACT_EL, REDACT_NS, REDACT_PREFIX } from '@genoffice/agent-core/redact-range'
export {
  DEFAULT_REDACT_LABEL,
  isRedactBorder,
  isRedactBorderTag,
  redactProps,
  REDACT_BDR,
  restoreRedactMarks,
} from './redact-marks'
export * from './types'
export {
  listStylesXml,
  readDocxStylesXml,
  styleCopyUpserts,
  STYLE_SET_IDS,
  styleSetUpserts,
  styleSetXmlOf,
  customStyleSetUpserts,
  styleRestoreUpserts,
  writeDocxStyles,
  type OrganizerStyle,
  type StyleSetId,
} from './style-organizer'
export { dropStyleRefsXml, styleRemovalIds, upsertStyleXml } from './style-upsert'
export { buildChartexPartXml } from './chartex-build'
export {
  deobfuscateOdttf,
  isSfnt,
  parseFontTable,
  readEmbeddedFonts,
  sfntCodePoints,
  sfntLineMetrics,
} from './font-table'
export { decodeEntities } from './parse-xml-text'
export { withheldInXml, withholdWords, type WithheldPart, type WithheldWords } from './withheld'
export { UNDRAWABLE_FRAME_COLOR } from './parse-vml'
export { sdtCheckboxGlyphs, sdtCheckboxIsChecked } from './checkbox-control'
export {
  buildContentControlXml,
  isContentControlLock,
  nextContentControlId,
  CONTENT_CONTROL_LOCKS,
  type ContentControlLock,
  type ContentControlShell,
  type ContentControlSpec,
} from './content-control'
export { reconcileGridColumns } from './table-widths'
export {
  effectiveCellBorders,
  effectiveCellFill,
  styledCell,
  type StyledCell,
  type StyledCellAt,
} from './table-style-cells'
export {
  parseDocx,
  paraCsFormat,
  styleRunFormat,
  type ParseExtras,
  type ParseOptions,
} from './parse'
export {
  compareOperands,
  conditionHolds,
  controlEffect,
  ifBranch,
  mergeBlockTree,
  mergeDataFromRows,
  mergeFieldInstruction,
  mergeFieldName,
  mergeFieldSwitches,
  mergeFieldText,
  mergeOutputFileName,
  mergeRecords,
  placeholderText,
  splitInstruction,
  valueOf,
  type ControlEffect,
  type MergeCursorState,
  type MergeData,
  type MergeFieldSwitches,
  type MergeRecord,
} from './mail-merge'
export {
  assertZipInflatesWithinLimits,
  assertZipWithinLimits,
  DOCX_ZIP_LIMITS,
  loadDocxZip,
} from './zip-load'
export { LAZY_MEDIA_SCHEME, isLazyMediaPart, lazyMediaUrl, parseLazyMediaUrl } from './lazy-media'
export { tiffToDataUrlAsync } from './tiff'
export { pictureCropOf, type PictureCrop } from './picture-crop'
export { setAltChunkHtmlConverter, type AltChunkHtmlConverter } from './alt-chunk'
export { tocLevelOf } from './parse-fields'
export {
  EMPTY_EA_THEME_FONT,
  mergeStyleBorders,
  rawPPrOf,
  themeLangEaSlotFont,
} from './parse-props'
export {
  APP_PROPERTIES_PATH,
  APP_PROPERTY_KEYS,
  CORE_PROPERTIES_PATH,
  CORE_PROPERTY_KEYS,
  NEW_DOCUMENT_APPLICATION,
  NEW_DOCUMENT_APP_VERSION,
  NEW_DOCUMENT_TEMPLATE,
  applyPropertyChanges,
  emptyDocumentProperties,
  newDocumentAppPropertiesXml,
  newDocumentCorePropertiesXml,
  parseAppPropertiesXml,
  parseCorePropertiesXml,
  parseCustomPropertiesXml,
  parseCustomPropertyTypesXml,
  parsePropertyChanges,
  patchAppPropertiesXml,
  patchCorePropertiesXml,
  patchCustomPropertiesXml,
  readDocumentProperties,
  w3cdtfStamp,
  type DocumentProperties,
  type PropertyChanges,
  type PropertyValue,
} from './doc-properties'
export {
  saveDocx,
  retargetImageBlip,
  findChartWorkbookPath,
  missingHeadingLevels,
  nextBookmarkIdAllocator,
  readDocxPartBase64,
  type SaveBlock,
  type SaveOptions,
  type StyleUpsert,
  type ParsedDocFull,
} from './patch'
export {
  REMOVE_PARTS_KINDS,
  applyRemoveParts,
  planRemoveParts,
  removePartsRefusalMessage,
  removePartsRefusalMessageFor,
  type RemovePartsKind,
  type RemovePartsOptions,
  type RemovePartsPlan,
  type RemovedPartBinding,
} from './remove-parts'
export { anchorWrapOf } from './anchor-wrap'
export {
  TABLE_HEADER_FILL,
  applyImageWrap,
  applyImageZOrder,
  anchorFramesOf,
  setAnchorWrapDistances,
  swapAnchorWrap,
  applyShapeWrapAt,
  applyShapeZOrderAt,
  moveShapeAnchorAt,
  type ShapeAnchorMove,
  type ShapeDrawingLocation,
  buildAnchoredTextboxParagraphXml,
  buildShapeParagraphXml,
  NEW_SHAPE_OUTLINE_EMU,
  buildTextboxParagraphXml,
  buildWordArtParagraphXml,
  type AnchoredTextboxOptions,
  type TextboxContentParagraph,
  generateCaptionXml,
  generateIndexFieldXml,
  generateParagraphXml,
  generateRubyXml,
  setRubyReadingXml,
  setRubyBaseXml,
  setRubyAlignXml,
  rubyAlignOf,
  rubyReadingStyleOf,
  setRubyReadingStyleXml,
  type RubyReadingStyle,
  RUBY_ALIGNS,
  type RubyAlign,
  mergeRPrModel,
  generateTableModelXml,
  generateTableXml,
  generateTocFieldXml,
  mergePPrFormat,
  setPPrChange,
  stripPPrChange,
  paraMarkRevisionXml,
  setParaMarkRevision,
  stripParaMarkRevision,
  resolveParaMarkRPrChange,
  paraMarkColor,
  stripParaMarkColor,
  patchFieldParagraphXml,
  patchImageParagraphXml,
  patchMathTokens,
  patchTableCellTexts,
  patchTextboxHeights,
  patchTextboxParas,
  textboxParaTexts,
  patchTextboxSizes,
  patchShapeStyles,
  type ShapeStylePatch,
  patchDrawingExtent,
  buildLineParagraphXml,
  LINE_KINDS,
  type TextboxSizePatch,
  type CellParaPatch,
  type CellTextsPatch,
  type FieldTextPatch,
  type GenerateContext,
  type ImagePatch,
  type TextboxParaPatch,
  type TextboxParasPatchSet,
  inlinePictureDrawingXml,
  resizeInlinePictureXml,
  setPictureCrop,
  NEW_PICTURE_SVG_SUFFIX,
  NEW_PICTURE_TOKEN_PREFIX,
  type InlinePictureXmlOptions,
  type TableGenOptions,
  type TocEntry,
} from './generate'
export {
  scatterXValues,
  buildChartPartXml,
  buildChartWorkbookXlsxBase64,
  patchChartWorkbookXlsxBase64,
  parseChartPartXml,
  patchChartPartXml,
  lumHex,
  colLetter,
  CHART_WORKBOOK_REL_TYPE,
  type ChartPatch,
  type ChartSeriesPatch,
} from './chart'
export {
  latexToOmml,
  mathParagraphXml,
  mathTokensOf,
  ommlFragmentsOf,
  ommlToLatex,
  ommlToMathML,
} from './math'
export { extractEquationNativeStream, isMathTypeProgId, mtefToOmml, oleBytesToOmml } from './mtef'
export { turnedBoxOf } from './picture-turn'
export {
  patchHfPicturesXml,
  patchRunPictureXml,
  runPictureAltOf,
  setRunPictureAlt,
  type RunPictureGeometry,
} from './run-picture'
export {
  pictureHyperlinkOf,
  pictureHyperlinkToken,
  samePictureHyperlink,
  setPictureHyperlink,
  type PictureHyperlink,
} from './picture-hyperlink'
export { scanBody, type BodyElement, type BodyScan } from './scan'
export {
  BLANK_BULLET_NUM_ID,
  BLANK_ORDERED_NUM_ID,
  BLANK_STYLES_BY_NAME,
  BLANK_STYLE_ON_TOGGLES_BY_ID,
  buildBlankDocx,
  customLevelFromNumberingLevel,
  customLevelXml,
  mergeLevelXml,
  numberingLevelFromCustom,
  paperSizeForLocale,
  paperSizeForRegion,
  type BlankDocxOptions,
  type BlankPaperSize,
  type BlankStyleToggles,
  type CustomNumberingLevel,
} from './blank'
export {
  BUILT_IN_TABLE_NORMAL_XML,
  BUILT_IN_TABLE_STYLES,
  builtInTableStyle,
  type BuiltInTableStyle,
  type BuiltInTableStyleGroup,
} from './builtin-table-styles'
export { builtInTableStyleInfos } from './builtin-table-style-infos'
export {
  DEFAULT_SECTION,
  applySectionSettings,
  applyPageNumType,
  applySectionStartType,
  applyTitlePg,
  sectionFromSectPr,
  readPageColor,
  readSections,
  readSectionSettings,
  sectionSettingsFromXml,
  gutterSide,
  pageBordersXml,
  LINE_BORDER_VALS,
  notePropsFromXml,
  xmlFlagOn,
} from './section'
export { nextNoteId, parseNoteSeparator, parseNotesXml, type NoteKind } from './notes'
export {
  isPictureWatermark,
  pictureWatermarkPreviewImage,
  textWatermarkPreviewImage,
  textWatermarkBoxPt,
  readPictureWatermark,
  readWatermarkText,
  type PictureWatermarkInfo,
  type PictureWatermarkSpec,
  type Watermark,
  type WatermarkSpec,
} from './watermark'
export {
  builtInHeadingStyleUpsert,
  builtInQuickStyleInfos,
  builtInQuickStyleUpsert,
} from './builtin-quick-styles'
export {
  BUILT_IN_HF_TAB_STOPS,
  mergeStyleXml,
  mergeDefaultFontsXml,
  type DefaultFonts,
  pendingHeadingLevel,
  type StyleHeadingInfo,
  type StyleParaProps,
  type StyleRunProps,
} from './style-upsert'
export {
  INK_NAME_PREFIX,
  anchoredInkRunXml,
  findInkRuns,
  injectInkRunsIntoParagraph,
  stripInkRuns,
} from './ink'
export { bibliographyLine, citationText, parseSourcesXml } from './sources'
export { parseZoteroDocumentDataXml, patchZoteroDocumentDataXml } from './zotero-doc-props'
export { glowPresetColor } from './parse-drawing-geometry'
export {
  DEFAULT_THEME_COLORS,
  readThemeColors,
  readThemeFonts,
  readThemeFormat,
  type ThemeFormat,
} from './theme'
export {
  DEFAULT_SPIN_COUNT,
  MAX_SPIN_COUNT,
  hashProtectionPassword,
  resolveSpinCount,
  verifyProtectionPassword,
} from './protection'
export {
  decodeSymbolChar,
  decodeSymbolText,
  isSymbolFont,
  symbolGlyph,
  symbolPuaChar,
  toSymbolPua,
} from './symbol-fonts'
export {
  type BulletSubstitute,
  substituteBullet,
  markerFallbackFace,
  SEGOE_UI_SYMBOL_RE,
  computeListMarkerInfos,
  computeListMarkers,
  computeListNumberSites,
  paragraphNumberText,
  type ListNumberSite,
  type ParagraphNumberContext,
  computeListValues,
  customEnumItems,
  formatNumber,
  markerTabAdvance,
  type ListItemRef,
  type ListMarkerInfo,
} from './list-markers'

export { previewFontSettings, readDocxThemeFormat } from './font-settings'
export {
  applyRevisionResolutions,
  applyTrackedChangesXml,
  cleanMoveRangeMarkers,
  countTrackedChangesXml,
  isWhollyDeletedParagraph,
  unwrapBlockRevision,
  dropStoryOwnedRecords,
  readPropChangeXml,
  readTrackedChangeRecords,
  resolvePropChangeXml,
  type PropChangeRecord,
  type RevisionResolution,
  type CellParagraphPropertiesPatch,
  type RevisionXmlFilter,
  type RevisionXmlMode,
  type RevisionXmlResult,
  type RevisionXmlType,
  type TrackedChangeRecord,
  liveTextOfDeletedBlock,
} from './revision-xml'
export { patchParagraphText } from './paragraph-text-patch'
export { findReplaceStoryXml, type StoryFindReplaceResult } from './story-find-replace'
export {
  mapParagraphText,
  type ParagraphTextEdit,
  type ParagraphTextMap,
  type ParagraphTextPiece,
} from './paragraph-text-map'
export {
  resolveParagraphProps,
  resolveCtxOf,
  resolveParagraphPropsXml,
  resolveRunProps,
  unstatedParaSpacing,
  shadowCompare,
  type EffectivePPr,
  type EffectiveRPr,
  type PropSource,
  type ResolveCompat,
  type ResolveCtx,
  type ResolveDiff,
  type TableCond,
} from './resolve-props'
export {
  alignTexts,
  diffText,
  diffTrackedText,
  type TextAlignment,
  type TextChunk,
  type TextCompareIgnore,
  type TrackedState,
  compareBlocks,
  compareDocuments,
  DEFAULT_COMPARE_AUTHOR,
  DEFAULT_COMPARE_SETTINGS,
  type CompareSettings,
  type CompareGranularity,
  type CompareIgnore,
  type CompareOptions,
  type CompareResult,
  type CompareSummary,
} from './compare'
export {
  hasTrackedRevisions,
  labelUnattributedRevisions,
  labelUnattributedRevisionsXml,
} from './revision-label'
export { keepsHangulKanaSingle } from './parse-block-passes'
export { sequenceMatches } from './sequence-matches'
export {
  charClass,
  isCjkLetterChar,
  isDoubleByteChar,
  isEastAsianChar,
  isEastAsianLangTag,
  isHangulChar,
  isLatinAlnumChar,
  textHasEastAsian,
  textHasHangulChars,
  type CharClass,
} from './char-class'
export * from './table-width-thresholds'

export {
  LINK_FIELD_RE,
  blockLinkFields,
  breakBlockLinkField,
  applyLinkFieldEdits,
  editBlockLinkField,
  editedBlockLinkFields,
  includeTextInstruction,
  isWordDocumentLink,
  LINK_SOURCE_PREFIX,
  linkResultIsPlain,
  parseLinkInstruction,
  wordLinkInstruction,
  pendingPictureLink,
  pictureLinkToken,
  withLinkAutomatic,
  withLinkSource,
  withPictureLink,
  type BlockLinkField,
  type LinkFieldEdit,
  type LinkFieldEdits,
  type LinkFieldInfo,
  type LinkFieldKind,
} from './link-fields'
export { docxBookmarkNames, docxBookmarkRange, type BookmarkRange } from './bookmark-range'
export { docxRootNamespaces, carriableBlockXml, carriableSectionBreakXml } from './carry-block'

export {
  docxAsTemplate,
  templateAsDocx,
  templateThumbnail,
  withTemplateThumbnail,
} from './template'
export { docxAutoTextEntries, docxAutoTextBody, type GlossaryAutoText } from './glossary-autotext'
export { fieldNumberText, isFieldNumberFormat } from './field-number-format'

export { rebuildChartPart } from './chart-rebuild'
export {
  themeOfXml,
  themeXmlOf,
  readThemeFileXml,
  readThemeFile,
  readDocxThemeXml,
  readDocxThemeFile,
  buildThmx,
  type ThemeFileTheme,
  type ThemeFileData,
} from './theme-file'
export { validateThemeResources, type ThemeResource } from './theme-resources'
export { fieldBookmarksOfXml } from './field-bookmarks'

export {
  SeqCounter,
  parseSeqInstruction,
  parseStyleRefInstruction,
  styleRefResult,
  seqFieldsOfXml,
  numberingEventsOfXml,
  rewriteSeqResultsXml,
  type StyledParagraph,
} from './seq-fields'
export {
  dropPictureParagraphRevision,
  pictureParagraphRevision,
  type PictureParagraphRevision,
} from './picture-paragraph-revision'
export { hfLineSlots } from './hf-source'
export {
  groupAnchoredDrawings,
  hasOwnTextOrLink,
  maxDrawingId,
  regroupDrawings,
  splitGroupParagraph,
  ungroupAnchoredDrawing,
  type DrawingGroup,
  type GroupMember,
  type SplitGroupParagraph,
  type GroupCorner,
  type UngroupedMember,
} from './group-drawings'
