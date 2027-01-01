import { loadDesignDefault, withDesignDefault } from './design-default'
import { twipsToPx } from './units'
/**
 * Document lifecycle: open/new (full state reset from a parsed docx), the
 * save pipeline (PM doc → save plan → docx bytes → reparse), and PDF export.
 * Extracted from App.tsx; the App component passes a FileActionContext built
 * fresh per call (wrapped in useCallback with the original dependency lists)
 * so state never goes stale.
 */
import {
  appRootEl,
  firstPaperOnScreen,
  previewIsOpen,
  previewPageEls,
  sectionContentWidthPx,
} from './preview-canvas-snapshot'
import { flushSync } from 'react-dom'
import { createDocument, type Editor } from '@tiptap/core'
import { rebaseSavedContent } from './editor/saved-content'
import { keepLayoutOnAnchorRebase } from './editor/pagination-gaps'
import { history } from '@tiptap/pm/history'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { canvasColumnMode, readModeColumnFlow } from './pagination-sections'
import {
  applyPageNumType,
  applySectionSettings,
  applyTitlePg,
  applySectionStartType,
  BLANK_BULLET_NUM_ID,
  BLANK_ORDERED_NUM_ID,
  buildBlankDocx,
  paperSizeForLocale,
  findChartWorkbookPath,
  parseChartPartXml,
  parseDocx,
  patchChartPartXml,
  rebuildChartPart,
  scatterXValues,
  buildChartWorkbookXlsxBase64,
  patchChartWorkbookXlsxBase64,
  readDocxPartBase64,
  readPageColor,
  readSections,
  readSectionSettings,
  saveDocx,
  templateAsDocx,
  type Block,
  type CommentInfo,
  type DocProtection,
  type DefaultFonts,
  type HeaderFooter,
  type NoteInfo,
  type ParsedDocFull,
  type SectionInfo,
  type SectionSettings,
  type SourceInfo,
  type StyleUpsert,
  type ThemeColors,
  type ThemeFonts,
  type ThemeFormat,
  type WriteProtection,
  type PictureWatermarkSpec,
  type WatermarkSpec,
} from '@genoffice/docx-engine'
import type { Dispatch, SetStateAction } from 'react'
import type { AiDocContent, OpenDocxResult, PdfExportResult } from '../shared/ipc'
import {
  hfVariantsFromParsed,
  openedFileStartsDirty,
  type DocState,
  type HfVariantKey,
  type HfVariantsState,
  type PendingNumbering,
} from './doc-state'
import { hfSaveOptions, withHfFieldResults } from './hf-sections'
import { fetchDocBytes } from './doc-bytes'
import { parseDocxOffThread } from './parse-off-thread'
import { PHASED_APPEND } from './editor/streaming-tail-guard'
import { hfEditorOpen } from './editor/hf-editor'
import { PERM_REGIONS_LOAD } from './editor/perm-regions'
import { SAME_DOCUMENT_RELOAD } from './editor/table-border-painter'
import {
  docParagraphCount,
  docTextLength,
  docWeight,
  docTextWeight,
  openTierFor,
  refusalMeasureFor,
} from './large-document'
import { tableStylesInUse } from './table-style-use'
import { documentToMarkdown } from './export-markdown'
import { collectPdfInternalLinks } from './pdf-internal-links'
import type { PdfInternalLink } from '../shared/ipc'
import { docStyleCss } from './doc-style-css'
import { documentTextContext } from './text-layout/document-context'
import { setOpenDocumentText } from './text-layout/open-document'
import { setNoteProps, sectionNotePropsOf, setFootnotePages } from './note-format'
import type { CompareEntry } from './editor/compare'
import {
  allocateAnchorEpoch,
  anchorEpochOf,
  blocksToPmDoc,
  pmDocOptions,
  pmDocToSavePlan,
  setAnchorEpoch,
  stampAnchorEpoch,
  type PmNode,
} from './editor/convert'
import {
  ANCHOR_REBASE_META,
  type AnchorCarry,
  BatchTopLevelAttrStep,
  buildRebaseIndexMap,
  buildRebaseTableSignatures,
  droppedProtectedAnchor,
  inferDocEpoch,
  lineageAfterRewrite,
  planAnchorRebase,
  type AnchorRebaseState,
  type AnchorRebaseTransition,
  type TopLevelAttrPatch,
} from './editor/anchor-rebase'
import { TABLE_TRAILING_SKIP, setLazyMediaHashes } from './editor/extensions'
import { setStaticAsciiResolver } from './editor/protected-render'
import { FORMAT_MARKS, serializeMarks } from './editor/caret-marks'
import { TRACK_IGNORE } from './editor/revisions'
import {
  cancelPhasedContent,
  isPhasedContentPending,
  setContentPhased,
  waitForFullContent,
  type PhasedContentHost,
} from './phased-content'
import {
  annotationsFromParsed,
  buildInkImages,
  type InkAnnotation,
  type InkTool,
} from './editor/ink'
import { t, getLang, statusText, type StatusLine } from './i18n/locale'
import { isBlankDocument, parseHtmlFragment, replaceBlockRange } from './ai/protocol'
import { carryDocSeen } from './ai/tools'
import { isDocDirty, resetCrossDocEditState } from './doc-dirty'
import { clearCommentHistory } from './editor/comments'
import { pruneUnreferencedNumbering } from './numbering-actions'
import { applySectPrRewrites, type SectPrRewrite } from './sectpr-rewrite'
import { createSaveSerializer } from './save-until-persisted'
import { checkMissingFonts, collectDocFonts, collectDocTextFonts } from './font-check'
import { loadBundledStandIns } from './line-metrics'
import { isBundledFont, isFontAvailable, setDocFontTable } from './text-layout/font-rules'
import { loadSystemFontFamilies, resolveFontAliases } from './system-fonts'
import { adoptEmbeddedFonts } from './embedded-fonts'
import { prefetchFaces } from './font-resolve'
import { defaultEastAsiaFontFor } from './font-list'
import {
  exportCancelRequested,
  exportProgress,
  setExportBackdrop,
  setExportProgress,
} from './export-progress'
import { clearPrintZoom, setPrintZoom } from './print-zoom'
import type { SaveAsExportFormat } from '../shared/save-as-format'
import { isNarrowStatusFrame, showToast } from './components/toast-bus'
import { cap } from './capabilities'
import { isEncryptedPackage } from './encrypted-package'
import { buildStandaloneHtml } from './html-export'
import { carryAiMarks, sameDocIgnoringAiMarks } from './editor/ai-marker'
import {
  aiPanelInitiallyOpen,
  isWriteRefused,
  SAVE_REFUSED_LABELS,
  shortFileError,
} from '@genoffice/ui'
import { isNarrowViewport } from './narrow-viewport'

/** An export waiting for the pagination preview to mount; resolve settles the caller's exportPdf promise. */
export type PendingPdfExport = {
  outPath?: string
  resolve: (ok: boolean) => void
  /** the export opened the preview itself and closes it once the PDF is written */
  closePreview: boolean
}

/** The App state the file actions need; built fresh per call. */
export interface FileActionContext {
  hfPage?: (
    sectionEnd: number,
    variant: 'default' | 'first' | 'even',
  ) => { display: string; sectionPages: number } | null
  editor: Editor | null
  doc: DocState | null
  dirtyRef: { current: boolean }
  saveInFlightRef: { current: boolean }
  saveIncompleteRef: { current: boolean }
  pendingMixedExportRef: { current: PendingPdfExport | false }
  /** re-arms the deferred-export effect even when the preview is already open */
  bumpPendingExportTick: () => void
  /** the print dialog auto-opened the pagination preview: closing the dialog closes it again */
  printAutoOpenedPreviewRef: { current: boolean }
  setShowPrintDialog: (show: boolean) => void
  setStatus: (status: StatusLine) => void
  refusedMessage?: StatusLine
  setRefusedMessage?: (msg: StatusLine) => void
  setRecent: (paths: string[]) => void
  setShowAi: (show: boolean) => void
  setDoc: Dispatch<SetStateAction<DocState | null>>
  setAiPanelKey: Dispatch<SetStateAction<number>>
  setDocCss: (css: string) => void
  /** true while a phased open streams the document tail (editor stays read-only) */
  setDocLoading: (loading: boolean) => void
  /** Read Mode toggle: a very large document opens in it */
  setReadMode: (readMode: boolean) => void
  /** a large document opens with check-as-you-type spelling off */
  setLargeDocSpellOff: (off: boolean) => void
  setShowPagePreview: (show: boolean) => void
  section: SectionSettings | null
  sectionDirty: boolean
  sections: SectionInfo[]
  sectionsDirty: number[]
  trailingStartType: SectionInfo['startType'] | null
  setSection: (value: SectionSettings | null) => void
  setSections: (value: SectionInfo[]) => void
  setSectionDirty: (dirty: boolean) => void
  setSectionsDirty: (value: number[]) => void
  setTrailingStartType: (value: SectionInfo['startType'] | null) => void
  pageColor: string | null
  pageColorDirty: boolean
  setPageColor: (value: string | null) => void
  setPageColorDirty: (dirty: boolean) => void
  header: HeaderFooter | null
  headerDirty: boolean
  footer: HeaderFooter | null
  footerDirty: boolean
  setHeader: (value: HeaderFooter | null) => void
  setHeaderDirty: (dirty: boolean) => void
  setFooter: (value: HeaderFooter | null) => void
  setFooterDirty: (dirty: boolean) => void
  hfVariants: HfVariantsState
  hfVariantsDirty: HfVariantKey[]
  setHfVariants: (value: HfVariantsState) => void
  setHfVariantsDirty: (value: HfVariantKey[]) => void
  sectionHfEdits: Record<string, HeaderFooter>
  setSectionHfEdits: (value: Record<string, HeaderFooter>) => void
  /** laid-out page total, written as the cached NUMPAGES result */
  pageCount?: number
  /** Link to Previous switched on per `${sectionIdx}:${kind}` */
  hfLinks: Record<string, true>
  setHfLinks: (value: Record<string, true>) => void
  titlePg: boolean
  titlePgDirty: boolean
  evenOddHf: boolean
  evenOddHfDirty: boolean
  mirrorMargins: boolean
  mirrorMarginsDirty: boolean
  setTitlePg: (value: boolean) => void
  setTitlePgDirty: (dirty: boolean) => void
  setEvenOddHf: (value: boolean) => void
  setEvenOddHfDirty: (dirty: boolean) => void
  setMirrorMargins: (on: boolean) => void
  setMirrorMarginsDirty: (dirty: boolean) => void
  pgNumEdit: { fmt?: string; start?: number } | null
  pgNumDirtySections: number[]
  setPgNumEdit: (value: { fmt?: string; start?: number } | null) => void
  setPgNumDirtySections: (value: number[]) => void
  pendingNumbering: PendingNumbering
  numberingDirty: boolean
  setPendingNumbering: (value: PendingNumbering) => void
  defaultFonts?: DefaultFonts
  setDefaultFonts?: (fonts: DefaultFonts | undefined) => void
  fontSettingsVersionRef?: { current: number }
  settleFontSettings?: () => Promise<FileActionContext>
  styleUpserts: Record<string, StyleUpsert>
  setStyleUpserts: (value: Record<string, StyleUpsert>) => void
  comments: CommentInfo[]
  commentsDirty: boolean
  setComments: (value: CommentInfo[]) => void
  setCommentsDirty: (dirty: boolean) => void
  setShowComments: (show: boolean) => void
  /** Contextual mode: the panel hosts threads the margin cannot (unanchored comments) */
  setCommentPanelOpen: (open: boolean) => void
  setCommentPopup: (id: string | null) => void
  setCommentComposing: (composing: boolean) => void
  watermark: string | null
  watermarkDirty: boolean
  setWatermark: (value: string | null) => void
  setWatermarkDirty: (dirty: boolean) => void
  /** face/color/layout of an AI-set watermark (null = Word's default look); text lives in `watermark` */
  watermarkStyle: Omit<WatermarkSpec, 'text'> | null
  setWatermarkStyle: (value: Omit<WatermarkSpec, 'text'> | null) => void
  /** pending picture watermark (AI-set); replaces any text watermark on save */
  watermarkPicture: PictureWatermarkSpec | null
  setWatermarkPicture: (value: PictureWatermarkSpec | null) => void
  inkAnnotations: InkAnnotation[]
  inksDirty: boolean
  setInkAnnotations: (value: InkAnnotation[]) => void
  setInksDirty: (dirty: boolean) => void
  setInkTool: (tool: InkTool) => void
  footnotes: NoteInfo[]
  endnotes: NoteInfo[]
  notesDirty: boolean
  setFootnotes: (value: NoteInfo[]) => void
  setEndnotes: (value: NoteInfo[]) => void
  setNotesDirty: (dirty: boolean) => void
  sources: SourceInfo[]
  sourcesDirty: boolean
  setSources: (value: SourceInfo[]) => void
  setSourcesDirty: (dirty: boolean) => void
  zoteroDocumentData: string
  zoteroDocumentDataDirty: boolean
  setZoteroDocumentData: (value: string) => void
  setZoteroDocumentDataDirty: (dirty: boolean) => void
  themeFormat: ThemeFormat | null
  themeFormatDirty: boolean
  setThemeFormat: (value: ThemeFormat | null) => void
  setThemeFormatDirty: (dirty: boolean) => void
  themeFonts: ThemeFonts | null
  themeFontsDirty: boolean
  themeColors: ThemeColors | null
  themeColorsDirty: boolean
  setThemeFonts: (value: ThemeFonts | null) => void
  setThemeFontsDirty: (dirty: boolean) => void
  setThemeColors: (value: ThemeColors | null) => void
  setThemeColorsDirty: (dirty: boolean) => void
  trackChanges: boolean
  setTrackChanges: (on: boolean) => void
  trackRevisionsDirty: boolean
  setTrackRevisionsDirty: (dirty: boolean) => void
  protection: DocProtection | null
  protectionDirty: boolean
  setProtection: (value: DocProtection | null) => void
  setProtectionDirty: (dirty: boolean) => void
  writeProtection: WriteProtection | null
  writeProtectionDirty: boolean
  setWriteProtection: (value: WriteProtection | null) => void
  setWriteProtectionDirty: (dirty: boolean) => void
  removePersonalInfo: boolean
  removePersonalInfoDirty: boolean
  setRemovePersonalInfo: (value: boolean) => void
  setRemovePersonalInfoDirty: (dirty: boolean) => void
  /** document (re)loaded: App resets the modify-password session state and prompts when one is set */
  onWriteProtectionLoaded: (wp: WriteProtection | null) => void
  setCompareResult: (value: { otherName: string; entries: CompareEntry[] } | null) => void
  /** password-protected docx: open the password prompt (decrypt-retry loop lives in App) */
  promptDocxPassword: (info: { path: string; name: string; template?: boolean }) => void
  /** web: the document is a password-protected package the web build cannot decrypt ("use the app") */
  promptAppOnlyEncrypted: (info: { name: string }) => void
}

/** Report an actual I/O failure; callers handle declined dialogs and managed-file conflicts first. */
function reportFileFailure(
  ctx: Pick<FileActionContext, 'setStatus'>,
  key: 'appOpenFailed' | 'appNewFailed' | 'appSaveFailed',
  error: unknown,
  toast: boolean,
): void {
  console.error('[docs]', key, error)
  const message = t(key, { error: shortFileError(error) })
  ctx.setStatus(message)
  if (toast) showToast(message, 'error')
}

/** A refused write says what to do next; any other failure keeps its code. */
function reportSaveFailure(
  ctx: Pick<FileActionContext, 'setStatus'>,
  error: unknown,
  toast: boolean,
  request: SaveRequest | undefined,
): void {
  const refused = isWriteRefused(error)
  if (request) request.refused = refused
  if (!refused) {
    reportFileFailure(ctx, 'appSaveFailed', error, toast)
    return
  }
  console.error('[docs] save refused', error)
  const message = SAVE_REFUSED_LABELS[getLang()]
  ctx.setStatus(message)
  if (toast) showToast(message, 'error')
}

/**
 * Comments with no anchor anywhere in the body (no marked run, no range
 * markers, no reference in any block's XML) have neither a click target nor a
 * margin bubble; open the panel so they are visible at all.
 */
export function hasUnanchoredComments(comments: CommentInfo[], blocks: Block[]): boolean {
  if (comments.length === 0) return false
  const anchored = new Set<string>()
  for (const b of blocks) {
    for (const id of [...(b.commentStarts ?? []), ...(b.commentEnds ?? [])]) anchored.add(id)
    for (const r of b.runs ?? []) for (const id of r.commentIds ?? []) anchored.add(id)
    for (const row of b.table?.rows ?? [])
      for (const cell of row)
        for (const p of cell.richParas ?? []) {
          for (const id of [...(p.commentStarts ?? []), ...(p.commentEnds ?? [])]) anchored.add(id)
          for (const r of p.runs) for (const id of r.commentIds ?? []) anchored.add(id)
        }
    // bare w:commentReference on a text-less run never becomes a mark, but the
    // margin bubble overlay anchors it to the block (margin-annotations.ts)
    if (b.originalXml) {
      for (const m of b.originalXml.matchAll(
        /<w:comment(?:Reference|RangeStart)\b[^>]*w:id="([^"]+)"/g,
      ))
        anchored.add(m[1])
    }
  }
  return comments.some(
    (c) => !c.done && !anchored.has(c.id) && !(c.parentId && anchored.has(c.parentId)),
  )
}

function inferPmEpoch(doc: PmNode): number | null {
  for (const node of doc.content ?? []) {
    const ep = node.attrs?.docxEpoch
    if (typeof ep === 'number') return ep
  }
  return null
}

/** Where each block went in a save that rewrites the document, when the saved file reads
 *  block for block as the document it was saved from; nothing otherwise. */
function rewriteCarry(
  live: ProseMirrorNode,
  saved: ProseMirrorNode,
  fromEpoch: number | null,
): AnchorCarry | undefined {
  if (live.childCount !== saved.childCount) return undefined
  for (let i = 0; i < live.childCount; i++) {
    if (live.child(i).type !== saved.child(i).type) return undefined
  }
  return { fromEpoch, indexMap: buildRebaseIndexMap(live, saved, fromEpoch) }
}

/**
 * Does the Comments pane start open for a document just opened? Only for comments that would
 * otherwise be invisible, and never on a narrow viewport: there the pane overlays the page (a phone
 * showed about 60 px of the document), so it stays closed until the user opens it from the ribbon.
 */
export function commentsPaneOpensOnLoad(
  comments: CommentInfo[],
  blocks: Block[],
  narrow: boolean = isNarrowViewport(),
): boolean {
  return !narrow && hasUnanchoredComments(comments, blocks)
}

/**
 * Drop the undo stack: undo across an open/reload boundary or after deleting a
 * non-regenerable protected block would resurrect the wrong document or a
 * hollow anchor. Normal saves protect history via `docxEpoch` + in-place rebase.
 */
function resetEditorHistory(
  editor: Editor,
  epoch: number | null = inferDocEpoch(editor.state.doc),
  transitions?: AnchorRebaseState['transitions'],
): void {
  clearCommentHistory(editor)
  const plugin = editor.state.plugins.find((p) =>
    String((p as unknown as { key: string }).key).startsWith('history$'),
  )
  if (plugin) {
    editor.unregisterPlugin('history')
    editor.registerPlugin(history((plugin.spec as { config?: object }).config))
  }
  editor.view.dispatch(
    editor.state.tr
      .setMeta('addToHistory', false)
      .setMeta(ANCHOR_REBASE_META, { kind: 'reset', epoch, transitions }),
  )
}

function applyAnchorRebase(
  editor: Editor,
  patches: readonly TopLevelAttrPatch[],
  transition: AnchorRebaseTransition,
): void {
  const tr = editor.state.tr
    .setMeta('addToHistory', false)
    .setMeta(ANCHOR_REBASE_META, { kind: 'transition', ...transition })
    .setMeta(TRACK_IGNORE, true)
    .setMeta(SAME_DOCUMENT_RELOAD, true)
    .setMeta(PERM_REGIONS_LOAD, true)
  if (patches.length > 0) {
    tr.step(new BatchTopLevelAttrStep(patches))
    // Step sets docChanged, which would otherwise clear storedMarks (genoffice#2004).
    if (editor.state.storedMarks !== null) {
      tr.setStoredMarks(editor.state.storedMarks)
    }
  }
  keepLayoutOnAnchorRebase(editor.state, tr)
  editor.view.dispatch(tr)
}

/**
 * The formatting marks that would apply to text typed at the caret right now:
 * the selection's storedMarks when set, else the marks before it. Tiptap's
 * setMark() stores its result here on a collapsed cursor, which is how the
 * ribbon's font and size keep applying to the next keystroke.
 *
 * Snapshot as a serializeMarks() string rather than live Mark instances: a
 * save's setContent() swaps the document out from under them. FORMAT_MARKS
 * keeps annotation marks (comments, links, revisions) out — restoring those
 * would extend a comment or a revision onto text the user never marked.
 *
 * CaretMarksMemory (caret-marks.ts) already re-materializes marks on an EMPTY
 * block, stamped into the block's attrs. It deliberately skips a block that has
 * content, so a font picked mid-paragraph had no memory to fall back on.
 */
function caretMarksSnapshot(editor: Editor): string | null {
  const { state } = editor
  const { $from } = state.selection
  // an explicit empty list is "user cleared the formatting" and must survive
  // as such, or the caret inherits the surrounding text again after the rewrite
  if (state.storedMarks) return serializeMarks(state.storedMarks) ?? '[]'
  return serializeMarks($from.marks())
}

/**
 * Put the caret's formatting back after the document was rewritten.
 *
 * Returns false when there was nothing to restore, or when the snapshot does
 * not parse (a schema change between the snapshot and the restore) — the
 * caret is then left exactly as setContent left it rather than half-formatted.
 */
export function restoreMarksAfterDocRewrite(editor: Editor, snapshot: string | null): boolean {
  if (!snapshot) return false
  let entries: Array<{ type: string; attrs: Record<string, unknown> }>
  try {
    entries = JSON.parse(snapshot) as typeof entries
  } catch {
    return false
  }
  const marks = entries.flatMap((entry) => {
    const type = editor.schema.marks[entry.type]
    return type && FORMAT_MARKS.has(entry.type) ? [type.create(entry.attrs)] : []
  })
  if (marks.length === 0 && entries.length > 0) return false
  editor.view.dispatch(editor.state.tr.setStoredMarks(marks))
  return true
}

/** doc-level layout inputs living outside CSS: default tab grid + hyphenation lang */
function applyDocLayoutSettings(editor: Editor, parsed: ParsedDocFull): void {
  setNoteProps(
    sectionNotePropsOf(
      { footnote: parsed.footnoteProps, endnote: parsed.endnoteProps },
      readSections(parsed).map((s) => s.settings),
    ),
    readSections(parsed),
  )
  setFootnotePages(new Map())
  editor.storage.tabStops.defaultTabStopTwips = parsed.defaultTabStopTwips ?? null
  editor.storage.listNumbering.defaultTabTwips = parsed.defaultTabStopTwips ?? 720
  editor.storage.listNumbering.indentNotTabStop = parsed.indentNotNumberingTabStop === true
  // Word 2013+ justified lines pull words up by shrinking spaces; legacy
  // compatibility modes (and new blank docs) never do
  editor.storage.justifyShrink.enabled = (parsed.compatibilityMode ?? 0) >= 15
  // Word stretches a justified line that ends in a line break (w:br / w:cr)
  // unless the document opts out with doNotExpandShiftReturn
  editor.storage.justifyShrink.expandBreakLines = parsed.doNotExpandShiftReturn !== true
  editor.storage.cjkPunctShrink.enabled = parsed.compressPunctuation === true
  editor.storage.cjkPunctShrink.hangPunct = parsed.compressPunctuation !== true
  editor.storage.cjkPunctShrink.legacyLayout = (parsed.compatibilityMode ?? 0) < 15
  editor.storage.cjkPunctShrink.docEastAsiaLang = parsed.docDefaults?.eastAsiaLang ?? null
  setOpenDocumentText(documentTextContext(parsed))
  setStaticAsciiResolver(() => editor.storage.listNumbering)
  // Chromium only hyphenates under an explicit lang (the app shell is zh-CN);
  // scoped to autoHyphenation docs so CJK font fallback is untouched elsewhere
  const lang = parsed.autoHyphenation ? parsed.docDefaults?.lang : undefined
  if (lang) editor.view.dom.setAttribute('lang', lang)
  else editor.view.dom.removeAttribute('lang')
}

/**
 * 'ok' loaded; 'canceled' dialog dismissed / no editor; 'password' the password
 * prompt took over (App resumes via loadFile once decrypted); 'refused' size,
 * complexity, or OOM gate tripped — stays on a read-only refused state instead
 * of mounting an editable blank fallback document; 'failed' parse or load error —
 * the boot path falls back to a blank document instead of leaving the tab on
 * "Opening…" forever.
 */
export type LoadFileOutcome = 'ok' | 'canceled' | 'password' | 'refused' | 'failed' | 'superseded'

/** appends a streamed tail chunk at the document end, outside undo history and the AI freshness baseline */
export function appendStreamedNodes(editor: Editor, nodes: PmNode[]): void {
  const before = editor.state.doc
  const tr = editor.state.tr.insert(
    before.content.size,
    nodes.map((n) => editor.schema.nodeFromJSON(n)),
  )
  tr.setMeta('addToHistory', false)
  tr.setMeta(PHASED_APPEND, true)
  // forced Track Changes must not record the streamed tail as insertions
  tr.setMeta(TRACK_IGNORE, true)
  tr.setMeta(TABLE_TRAILING_SKIP, true)
  editor.view.dispatch(tr)
  carryDocSeen(editor, before)
}

/** binds the phased content streamer to the editor and App state behind ctx */
export function phasedHostFor(
  ctx: Pick<FileActionContext, 'editor' | 'dirtyRef' | 'setDocLoading'>,
): PhasedContentHost {
  return {
    flushPendingInput: () => {
      // The browser can move the caret or type before ProseMirror's observer
      // runs. Appending with the old state would put the old caret back.
      const view = ctx.editor?.view as unknown as { domObserver: { flush(): void } } | undefined
      view?.domObserver.flush()
    },
    // the remount after a refused chunk replaces the whole document: it must
    // pass the streaming tail guard like the appends do, and like them it is
    // not an edit to undo
    setContent: (doc) =>
      ctx.editor
        ?.chain()
        .setMeta('addToHistory', false)
        .setMeta(ANCHOR_REBASE_META, { kind: 'reset', epoch: null })
        .setMeta(TRACK_IGNORE, true)
        .setMeta(TABLE_TRAILING_SKIP, true)
        .setMeta(PHASED_APPEND, true)
        .setMeta(PERM_REGIONS_LOAD, true)
        .setContent(doc as never)
        .run(),
    appendNodes: (nodes) => {
      if (ctx.editor) appendStreamedNodes(ctx.editor, nodes)
    },
    isDestroyed: () => !ctx.editor || ctx.editor.isDestroyed,
    resetHistory: () => {
      if (ctx.editor) resetEditorHistory(ctx.editor)
    },
    setLoading: ctx.setDocLoading,
    getDirty: () => ctx.dirtyRef.current,
    setDirty: (dirty) => {
      ctx.dirtyRef.current = dirty
    },
  }
}

/** Word parity: a freshly opened or created document starts with the caret at
 *  its beginning — typing must work without a click into the page.
 *  Skipped when something else in this webContents already holds keyboard
 *  focus (e.g. the user clicked into the AI composer while the file parsed). */
function focusDocumentStart(editor: Editor): void {
  const startedAt = performance.now()
  const attempt = (): void => {
    if (editor.isDestroyed) return
    const active = document.activeElement
    if (active && active !== document.body) return
    const dom = editor.view.dom as HTMLElement
    // behind the opening screen the editor is display:none and DOM focus
    // silently drops — wait for it to be laid out, then focus once
    if (dom.isConnected && dom.offsetParent !== null) {
      editor.commands.focus('start', { scrollIntoView: false })
      if (document.activeElement !== document.body) return
    }
    if (performance.now() - startedAt < 10_000) requestAnimationFrame(attempt)
  }
  attempt()
}

/** the web frame bridge installs `reportOpenRefused`; the desktop app has no host to tell */
function isWebFrame(): boolean {
  return typeof window.desktop?.reportOpenRefused === 'function'
}

/** size / complexity / out-of-memory failures of the open path that count as a refusal */
function classifyOpenRefusal(msg: string): {
  reason: 'too_large_to_open' | 'too_complex' | 'engine_out_of_memory'
  measure?: { kind: 'zip_parts'; value: number; limit: number }
} | null {
  const parts = /(?:zip|docx) rejected:\s*(\d+)\s*parts exceeds the\s*(\d+)\s*limit/i.exec(msg)
  if (parts) {
    return {
      reason: 'too_complex',
      measure: { kind: 'zip_parts', value: Number(parts[1]), limit: Number(parts[2]) },
    }
  }
  if (
    /out of memory|Array buffer allocation failed|Invalid string length|Invalid array length|Invalid typed array length/i.test(
      msg,
    )
  ) {
    return { reason: 'engine_out_of_memory' }
  }
  if (
    /(?:zip|docx) rejected:.*(?:declares\s+\d+\s+uncompressed bytes|total uncompressed size)/i.test(
      msg,
    )
  ) {
    return { reason: 'too_large_to_open' }
  }
  return null
}

function refuseOpen(
  ctx: FileActionContext,
  msg: StatusLine,
  report: Parameters<NonNullable<typeof window.desktop.reportOpenRefused>>[0],
): 'refused' {
  window.desktop?.reportOpenRefused?.(report)
  cancelPhasedContent()
  if (ctx.editor && !ctx.editor.isDestroyed) {
    ctx.editor
      .chain()
      .setMeta('addToHistory', false)
      .setMeta(TRACK_IGNORE, true)
      .setMeta(TABLE_TRAILING_SKIP, true)
      .setMeta(PHASED_APPEND, true)
      .clearContent()
      .run()
    resetEditorHistory(ctx.editor)
    ctx.editor.setEditable(false)
  }
  noteDocumentSwapped()
  discardStalePasswordIntents()
  resetCrossDocEditState(ctx)
  ctx.dirtyRef.current = false
  ctx.setDoc(null)
  ctx.setReadMode(false)
  ctx.setLargeDocSpellOff(false)
  ctx.setShowComments(false)
  ctx.setComments([])
  ctx.setCommentsDirty(false)
  ctx.setCompareResult(null)
  ctx.setRefusedMessage?.(msg)
  ctx.setStatus(msg)
  return 'refused'
}

/** bumped when a document replacement starts; a slower one still parsing must not land */
let openGeneration = 0

/**
 * The declared fonts this browser cannot resolve: the installed face behind
 * them may be known under another spelling (a CJK font declared by its
 * localized name needs the English one the browser takes). The main process
 * reads the name tables of the installed faces, so the answer needs no user
 * activation; it lands over IPC and never blocks the open (genoffice#2449).
 */
function requestFontAliases(declared: readonly string[]): void {
  void resolveFontAliases(declared.filter((name) => !isBundledFont(name) && !isFontAvailable(name)))
}

export async function loadFile(
  ctx: FileActionContext,
  result: OpenDocxResult,
): Promise<LoadFileOutcome> {
  if (!result || !ctx.editor) return 'canceled'
  if ('needsPassword' in result) {
    ctx.promptDocxPassword({ path: result.path, name: result.name, template: result.template })
    return 'password'
  }
  const generation = ++openGeneration
  let loadedBytesLength = 0
  try {
    const fetched = await fetchDocBytes(result.dataUrl)
    const bytes = result.template ? await templateAsDocx(fetched) : fetched
    loadedBytesLength = bytes.byteLength
    // web: no decrypt engine here; say so instead of failing in the zip parser with a raw error
    if (!cap('docPassword') && isEncryptedPackage(bytes)) {
      ctx.promptAppOnlyEncrypted({ name: result.name })
      return 'canceled'
    }
    // a 0-byte .docx (touch, failed download) is not a corrupt archive but an
    // empty document: open the blank template under the file's own path
    const parsed = await parseDocxOffThread(
      bytes.byteLength === 0 ? await blankDocxBytes() : bytes,
      { owned: true },
    )
    if (generation !== openGeneration) return 'superseded'
    const tier = openTierFor(docWeight(parsed.blocks), docTextWeight(parsed.blocks))
    if (tier === 'refuse') {
      const chars = docTextLength(parsed.blocks)
      const statusMsg: StatusLine = {
        key: 'appDocTooLargeBlocks',
        params: {
          name: result.name,
          blocks: docParagraphCount(parsed.blocks),
          chars,
        },
      }
      const msg = statusText(statusMsg, t)
      // the web frame keeps a read-only refused state and tells the host (open_refused)
      if (isWebFrame()) {
        return refuseOpen(ctx, statusMsg, {
          path: result.path,
          reason: 'too_large_to_open',
          bytes: loadedBytesLength,
          measure: refusalMeasureFor(parsed.blocks),
          message: msg,
        })
      }
      ctx.setStatus(statusMsg)
      showToast(msg, 'error')
      // like a parse failure: a tab with no document falls back to a blank one
      return 'failed'
    }
    setLazyMediaHashes(parsed.extras.lazyMediaHashes)
    // before setContent: blockAttrs/marks bake fontTable-driven factors and chains into the DOM
    const adopted = await adoptEmbeddedFonts(parsed.embeddedFonts)
    if (!adopted || generation !== openGeneration) return 'superseded'
    setDocFontTable(parsed.fontTable)
    // the font picker's family list needs the Local Font Access query, which
    // wants transient user activation: an open often has none (window boot, a
    // native open dialog, an AI-created document), so it never blocks the
    // open and a rejected query is not cached (genoffice#2449)
    void loadSystemFontFamilies()
    // the localized-name aliases come from the main process, which reads the
    // installed faces' name tables: no user activation needed, and the answer
    // lands over IPC (the document re-styles when it does)
    const declaredFonts = collectDocFonts(parsed)
    requestFontAliases(declaredFonts)
    await prefetchFaces(declaredFonts)
    await loadBundledStandIns(declaredFonts)
    if (generation !== openGeneration) return 'superseded'
    ctx.editor.storage.listNumbering.styles = parsed.styles
    ctx.editor.storage.listNumbering.docDefaults = parsed.docDefaults
    ctx.editor.storage.listNumbering.defs = parsed.numbering
    applyDocLayoutSettings(ctx.editor, parsed)
    setContentPhased(
      phasedHostFor(ctx),
      blocksToPmDoc(parsed.blocks, readSections(parsed), pmDocOptions(parsed)),
    )
    resetEditorHistory(ctx.editor, anchorEpochOf(parsed.blocks))
    if (tier !== 'readOnly') focusDocumentStart(ctx.editor)
    noteDocumentSwapped()
    ctx.setRefusedMessage?.('')
    ctx.setDoc({
      parsed,
      filePath: result.template ? null : result.path,
      fileName: result.template ? t('appUntitledDocx') : result.name,
      hash: result.hash,
      emptyOnDisk: !result.template && loadedBytesLength === 0,
      encrypted: result.template ? false : result.encrypted,
      suggestSaveAs: result.suggestSaveAs,
    })
    // this tab's document was replaced: a password parked for the previous
    // unsaved draft is stale and must not encrypt this document's saves.
    // Done here, not in the main process's loadDocx — Review > Compare also
    // opens files without replacing the current document.
    discardStalePasswordIntents()
    ctx.setAiPanelKey((k) => k + 1)
    ctx.setDocCss(docStyleCss(parsed, { tableStyles: tableStylesInUse(parsed) }))
    ctx.setSection(readSectionSettings(parsed))
    ctx.setSections(readSections(parsed))
    ctx.setSectionDirty(false)
    ctx.setPageColor(readPageColor(parsed))
    ctx.setPageColorDirty(false)
    ctx.setHeader(
      parsed.headerText || parsed.headerHasPageNumber || parsed.headerParas?.length
        ? {
            text: parsed.headerText ?? '',
            pageNumber: parsed.headerHasPageNumber,
            paras: parsed.headerParas ?? undefined,
          }
        : null,
    )
    ctx.setHeaderDirty(false)
    ctx.setFooter(
      parsed.footerText || parsed.footerHasPageNumber || parsed.footerParas?.length
        ? {
            text: parsed.footerText ?? '',
            pageNumber: parsed.footerHasPageNumber,
            paras: parsed.footerParas ?? undefined,
          }
        : null,
    )
    ctx.setFooterDirty(false)
    ctx.setHfVariants(hfVariantsFromParsed(parsed))
    ctx.setHfVariantsDirty([])
    resetCrossDocEditState(ctx)
    ctx.setTitlePg(parsed.titlePg ?? false)
    ctx.setTitlePgDirty(false)
    ctx.setEvenOddHf(parsed.evenAndOddHeaders ?? false)
    ctx.setEvenOddHfDirty(false)
    ctx.setMirrorMargins(parsed.mirrorMargins ?? false)
    ctx.setMirrorMarginsDirty(false)
    ctx.setShowComments(true)
    ctx.setCommentPanelOpen(commentsPaneOpensOnLoad(parsed.comments, parsed.blocks))
    ctx.setCommentPopup(null)
    ctx.setReadMode(tier === 'readOnly')
    ctx.setLargeDocSpellOff(tier !== 'normal')
    ctx.setComments(parsed.comments)
    ctx.setCommentsDirty(false)
    ctx.setWatermark(parsed.watermarkText ?? null)
    ctx.setWatermarkDirty(false)
    ctx.setWatermarkStyle(null)
    ctx.setWatermarkPicture(null)
    ctx.setInkAnnotations(annotationsFromParsed(parsed.inks))
    ctx.setInksDirty(false)
    ctx.setInkTool('select')
    ctx.setFootnotes(parsed.footnotes)
    ctx.setEndnotes(parsed.endnotes)
    ctx.setNotesDirty(false)
    ctx.setSources(parsed.sources)
    ctx.setSourcesDirty(false)
    ctx.setZoteroDocumentData(parsed.zoteroDocumentData)
    ctx.setZoteroDocumentDataDirty(false)
    ctx.setThemeFonts(parsed.themeFonts ?? null)
    ctx.setThemeFontsDirty(false)
    ctx.setThemeFormat(null)
    ctx.setThemeFormatDirty(false)
    ctx.setThemeColors(parsed.themeColors ?? null)
    ctx.setThemeColorsDirty(false)
    ctx.setCommentComposing(false)
    ctx.setTrackChanges(parsed.trackRevisions ?? false)
    ctx.setTrackRevisionsDirty(false)
    ctx.setProtection(parsed.protection)
    ctx.setProtectionDirty(false)
    ctx.setWriteProtection(parsed.writeProtection)
    ctx.setWriteProtectionDirty(false)
    ctx.setRemovePersonalInfo(parsed.removePersonalInfo)
    ctx.setRemovePersonalInfoDirty(false)
    ctx.onWriteProtectionLoaded(parsed.writeProtection)
    ctx.setCompareResult(null)
    // Recovery content still only exists in the autosave copy. Keep it dirty
    // until an explicit/automatic save lands it on the original path.
    ctx.dirtyRef.current = openedFileStartsDirty(result)
    const missing = checkMissingFonts(collectDocTextFonts(parsed))
    // one status line per open: the Read Mode explanation outranks the rest
    if (tier === 'readOnly') {
      ctx.setStatus(t('appDocLargeReadOnly', { blocks: docParagraphCount(parsed.blocks) }))
    } else if (tier === 'lite') {
      ctx.setStatus(t('appDocLargeSpellOff', { blocks: docParagraphCount(parsed.blocks) }))
    } else if (missing.length > 0) {
      const names = missing
        .slice(0, 3)
        .map((m) => (m.substitute ? `${m.name} → ${m.substitute}` : m.name))
        .join(', ')
      ctx.setStatus(t('appFontsMissing', { names: missing.length > 3 ? `${names}…` : names }))
    } else {
      ctx.setStatus({ key: 'appOpenedFile', params: { name: result.name } })
    }
    if (cap('recents')) void window.desktop.getRecentFiles().then(ctx.setRecent)
    return 'ok'
  } catch (err) {
    if (generation !== openGeneration) return 'superseded'
    const errMsg = err instanceof Error ? err.message : String(err)
    const refusal = isWebFrame() ? classifyOpenRefusal(errMsg) : null
    if (refusal) {
      const refusalMsg: StatusLine =
        refusal.reason === 'too_complex' && refusal.measure
          ? {
              key: 'appDocTooComplexParts',
              params: {
                name: result.name,
                parts: refusal.measure.value,
                limit: refusal.measure.limit,
              },
            }
          : refusal.reason === 'engine_out_of_memory'
            ? { key: 'appDocOpenOutOfMemory', params: { name: result.name } }
            : { key: 'appDocTooLargeUncompressed', params: { name: result.name } }
      return refuseOpen(ctx, refusalMsg, {
        path: result.path,
        reason: refusal.reason,
        bytes: loadedBytesLength,
        ...(refusal.measure ? { measure: refusal.measure } : {}),
        message: statusText(refusalMsg, t),
      })
    }
    // visible failure: the status-bar line alone is easy to miss under the start screen
    reportFileFailure(ctx, 'appOpenFailed', err, true)
    return 'failed'
  }
}

async function systemLocale(): Promise<string> {
  try {
    return (await window.desktop.getSystemLocale?.()) || navigator.language
  } catch {
    return navigator.language
  }
}

async function blankDocxBytes(): Promise<Uint8Array> {
  const blank = await buildBlankDocx({
    eastAsiaFont: defaultEastAsiaFontFor(getLang()),
    paperSize: paperSizeForLocale(await systemLocale()),
    wordDefaults: true,
  })
  return withDesignDefault(blank, loadDesignDefault())
}

/** new document from the built-in blank template (AI can then generate into it) */
export async function newFile(ctx: FileActionContext): Promise<boolean | undefined> {
  if (!ctx.editor) return
  if (
    isWebFrame() &&
    (ctx.refusedMessage ||
      (!ctx.dirtyRef.current && (await window.desktop?.confirmDocumentReplace?.()) === false))
  ) {
    return false
  }
  const generation = ++openGeneration
  try {
    const bytes = await blankDocxBytes()
    const parsed = await parseDocx(bytes)
    if (generation !== openGeneration) return
    setLazyMediaHashes([])
    const adopted = await adoptEmbeddedFonts(parsed.embeddedFonts)
    if (!adopted || generation !== openGeneration) return
    setDocFontTable(parsed.fontTable)
    // the font picker's family list needs the Local Font Access query, which
    // wants transient user activation: an open often has none (window boot, a
    // native open dialog, an AI-created document), so it never blocks the
    // open and a rejected query is not cached (genoffice#2449)
    void loadSystemFontFamilies()
    // the localized-name aliases come from the main process, which reads the
    // installed faces' name tables: no user activation needed, and the answer
    // lands over IPC (the document re-styles when it does)
    const declaredFonts = collectDocFonts(parsed)
    requestFontAliases(declaredFonts)
    await prefetchFaces(declaredFonts)
    await loadBundledStandIns(declaredFonts)
    if (generation !== openGeneration) return
    ctx.editor.storage.listNumbering.styles = parsed.styles
    ctx.editor.storage.listNumbering.docDefaults = parsed.docDefaults
    ctx.editor.storage.listNumbering.defs = parsed.numbering
    applyDocLayoutSettings(ctx.editor, parsed)
    // a tail still streaming for the previous document must never land in this one
    cancelPhasedContent()
    ctx.editor
      .chain()
      .setMeta(ANCHOR_REBASE_META, { kind: 'reset', epoch: null })
      .setMeta(PERM_REGIONS_LOAD, true)
      .setContent(blocksToPmDoc(parsed.blocks, readSections(parsed), pmDocOptions(parsed)) as never)
      .run()
    resetEditorHistory(ctx.editor, anchorEpochOf(parsed.blocks))
    focusDocumentStart(ctx.editor)
    noteDocumentSwapped()
    ctx.setRefusedMessage?.('')
    ctx.setDoc({ parsed, filePath: null, fileName: t('appUntitledDocx'), hash: '', isBlank: true })
    // a very large document opened in Read Mode must not leave it on for the new one
    ctx.setReadMode(false)
    ctx.setLargeDocSpellOff(false)
    // a fresh blank draft starts unencrypted: drop any pending password left by
    // the previous draft (its DocState, including the encrypted flag, is gone)
    discardStalePasswordIntents()
    ctx.setAiPanelKey((k) => k + 1)
    ctx.setDocCss(docStyleCss(parsed, { tableStyles: tableStylesInUse(parsed) }))
    ctx.setSection(readSectionSettings(parsed))
    ctx.setSections(readSections(parsed))
    ctx.setSectionDirty(false)
    ctx.setPageColor(readPageColor(parsed))
    ctx.setPageColorDirty(false)
    ctx.setHeader(null)
    ctx.setHeaderDirty(false)
    ctx.setFooter(null)
    ctx.setFooterDirty(false)
    ctx.setHfVariants(hfVariantsFromParsed(parsed))
    ctx.setHfVariantsDirty([])
    resetCrossDocEditState(ctx)
    ctx.setShowComments(true)
    ctx.setCommentPanelOpen(false)
    ctx.setCommentPopup(null)
    ctx.setComments([])
    ctx.setCommentsDirty(false)
    ctx.setWatermark(null)
    ctx.setWatermarkDirty(false)
    ctx.setWatermarkPicture(null)
    ctx.setInkAnnotations([])
    ctx.setInksDirty(false)
    ctx.setInkTool('select')
    ctx.setFootnotes(parsed.footnotes)
    ctx.setEndnotes(parsed.endnotes)
    ctx.setNotesDirty(false)
    ctx.setSources([])
    ctx.setSourcesDirty(false)
    ctx.setZoteroDocumentData(parsed.zoteroDocumentData)
    ctx.setZoteroDocumentDataDirty(false)
    ctx.setThemeFonts(parsed.themeFonts ?? null)
    ctx.setThemeFontsDirty(false)
    ctx.setThemeFormat(null)
    ctx.setThemeFormatDirty(false)
    ctx.setThemeColors(parsed.themeColors ?? null)
    ctx.setThemeColorsDirty(false)
    ctx.setCommentComposing(false)
    ctx.setTrackChanges(false)
    ctx.setTrackRevisionsDirty(false)
    ctx.setProtection(null)
    ctx.setProtectionDirty(false)
    ctx.setWriteProtection(null)
    ctx.setWriteProtectionDirty(false)
    ctx.setRemovePersonalInfo(false)
    ctx.setRemovePersonalInfoDirty(false)
    ctx.onWriteProtectionLoaded(null)
    ctx.setCompareResult(null)
    ctx.dirtyRef.current = false
    // same rule as the first render, so the "open in new documents" setting holds for Cmd+N too
    ctx.setShowAi(aiPanelInitiallyOpen('aidocs.showAi'))
    ctx.setStatus(t('appNewDocCreated'))
    return true
  } catch (err) {
    if (generation !== openGeneration) return
    reportFileFailure(ctx, 'appNewFailed', err, false)
    return false
  }
}

/** Plain text of a PM node's inline content. */
function pmNodeText(node: PmNode): string {
  if (node.text) return node.text
  return (node.content ?? []).map(pmNodeText).join('')
}

/** Sanitize a heading into a safe filename base: strip illegal path chars, collapse whitespace, cap length; null if invalid. (Mirrors slides' draft naming.) */
export function sanitizeFileBaseName(raw: string): string | null {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex -- stripping control chars is the point here
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Strip leading/trailing dots (Windows disallows a trailing dot; a hidden-file prefix is meaningless here)
    .replace(/^\.+|\.+$/g, '')
    .trim()
  if (!cleaned) return null
  // Windows device names stay reserved with an extension (CON.docx is still
  // CON): decline them so the first save keeps the Untitled name instead of
  // proposing a file Windows cannot create (same family as the pdf/shell guards).
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) return null
  return cleaned.length > 40 ? cleaned.slice(0, 40).trim() : cleaned
}

/**
 * Docs' analog of slides' deckName: a still-untitled document takes its file name
 * from the first heading, so the first silent save (and with it the shell tab
 * title) picks up a content-derived name instead of "Untitled.docx".
 */
function deriveAutoFileName(editor: Editor): string | null {
  const body = (editor.getJSON() as PmNode).content ?? []
  for (const node of body) {
    if (node.type !== 'docHeading') continue
    const base = sanitizeFileBaseName(pmNodeText(node))
    if (base) return `${base}.docx`
  }
  return null
}

/**
 * The name a never-saved document's first save writes under (the first heading while it is
 * still "Untitled", else its current name); null once the document has a file. The AI panel's
 * ask-before-saving card shows it and the Save it hands back passes it on, so both agree.
 */
export function firstSaveName(ctx: FileActionContext): string | null {
  const { doc, editor } = ctx
  if (!doc || !editor || doc.filePath) return null
  return (doc.fileName === t('appUntitledDocx') ? deriveAutoFileName(editor) : null) ?? doc.fileName
}

/**
 * Serialize the current editor/document state to .docx bytes — the shared
 * serialization half of save(); no dialogs, no state changes. Also used for
 * crash-recovery copies.
 *
 * `pmOverride` serializes a document of the caller's making instead of the
 * live one: the mail merge writes the template with one record's values in it,
 * and the rest of the save (the sections, the headers, the pictures) is the
 * save the document would get anyway.
 */
export async function buildDocBytes(
  ctx: FileActionContext,
  pmOverride?: PmNode,
  /** filled with the XML the file got for each anchored block, keyed by its docxIndex */
  writtenXml?: Map<number, string>,
): Promise<Uint8Array | null> {
  const generation = docGeneration
  if (ctx.settleFontSettings) ctx = await ctx.settleFontSettings()
  if (docGeneration !== generation) return null
  const { doc, editor } = ctx
  if (!doc || !editor) return null
  const pmJson = pmOverride ?? (editor.getJSON() as PmNode)
  const plan = pmDocToSavePlan(pmJson, doc.parsed.blocks)
  // chart data edits patch the chart's own zip part, not the body XML
  const partXml: Record<string, string> = {}
  const partBinary: Record<string, string> = {}
  for (const { partPath, patch, rebuild } of plan.chartPatches) {
    const originalPart = doc.parsed.extras.chartParts[partPath]
    if (originalPart && rebuild) {
      const read = parseChartPartXml(originalPart, partPath)
      const built = read && rebuildChartPart(originalPart, read, rebuild)
      if (!built) throw new Error(`chart part ${partPath} cannot be rebuilt`)
      partXml[partPath] = built.xml
      const wbPath = await findChartWorkbookPath(doc.parsed.internal.originalBytes, partPath)
      if (wbPath) {
        const { kind, categories, series } = built.chart
        partBinary[wbPath] = await buildChartWorkbookXlsxBase64(
          categories,
          series,
          kind === 'scatter' ? scatterXValues(categories) : undefined,
        )
      }
    } else if (originalPart) {
      const patchedXml = patchChartPartXml(originalPart, patch)
      partXml[partPath] = patchedXml
      // Also update the embedded workbook so Word's "Edit Data" shows correct data
      const wbPath = await findChartWorkbookPath(doc.parsed.internal.originalBytes, partPath)
      if (wbPath) {
        const existingBase64 = await readDocxPartBase64(doc.parsed.internal.originalBytes, wbPath)
        if (existingBase64) {
          const display = parseChartPartXml(patchedXml, partPath)
          if (display) {
            const namedSeries = display.series.map((s, i) => ({
              name: s.name ?? `Series${i + 1}`,
              values: s.values as (number | null)[],
            }))
            const updated = await patchChartWorkbookXlsxBase64(
              existingBase64,
              display.categories,
              namedSeries,
            )
            if (updated) partBinary[wbPath] = updated
          }
        }
      }
    }
  }
  // Ink must be passed whenever any annotation exists (not only when
  // dirty): a regenerated anchor paragraph loses its ink run, and the
  // engine re-injects the full layer from this list.
  const inks =
    ctx.inksDirty || ctx.inkAnnotations.length > 0
      ? buildInkImages(ctx.inkAnnotations, plan.saveBlockIndexByDocx)
      : undefined
  // page-setup edits for non-final sections: rewrite the sectPr inside their section-break paragraphs (the final section uses options.section)
  let saveBlocks = plan.saveBlocks
  const dirtySectionIdxs = [...new Set([...ctx.sectionsDirty, ...ctx.pgNumDirtySections])]
  if (dirtySectionIdxs.length > 0) {
    const rewrites = new Map<number, SectPrRewrite>()
    for (const si of dirtySectionIdxs) {
      const sec = ctx.sections[si]
      // an unsaved break's sectPr is edited in its own generated paragraph
      if (!sec || sec.pendingBreak || si === ctx.sections.length - 1) continue
      const blk = doc.parsed.blocks.find((b) => b.docxIndex === sec.lastBlockIndex)
      if (!blk?.originalXml || !sec.sectPrXml) continue
      let sectPr = applySectionSettings(sec.sectPrXml, sec.settings)
      sectPr = applySectionStartType(sectPr, sec.startType)
      sectPr = applyTitlePg(sectPr, sec.titlePg)
      // touch w:pgNumType only when the page-number format was edited (avoids dropping unmodeled attrs like chapStyle)
      if (ctx.pgNumDirtySections.includes(si)) {
        sectPr = applyPageNumType(sectPr, sec.pageNumberFmt, sec.pageNumberStart)
      }
      rewrites.set(sec.lastBlockIndex, {
        from: sec.sectPrXml,
        to: sectPr,
        originalXml: blk.originalXml,
      })
    }
    saveBlocks = applySectPrRewrites(saveBlocks, plan.saveBlockIndexByDocx, rewrites)
  }
  const hfOptions = withHfFieldResults(
    hfSaveOptions({
      sections: ctx.sections,
      edits: ctx.sectionHfEdits,
      links: ctx.hfLinks,
    }),
    ctx.sections.at(-1)?.lastBlockIndex,
    ctx.hfPage,
  )
  const blockXml: string[] = []
  const bytes = await saveDocx(doc.parsed, saveBlocks, {
    onBlockXml: (index, xml) => {
      blockXml[index] = xml
    },
    pageCount: ctx.pageCount,
    newPictures: Object.keys(plan.newPictures).length > 0 ? plan.newPictures : undefined,
    trailingSectPrChange: plan.trailingSectPrChange,
    section: ctx.sectionDirty && ctx.section ? ctx.section : undefined,
    sectionStartType: ctx.trailingStartType ?? undefined,
    pgNumType: ctx.pgNumEdit ?? undefined,
    ...hfOptions,
    numbering: ctx.numberingDirty
      ? pruneUnreferencedNumbering(ctx.pendingNumbering, pmJson)
      : undefined,
    defaultFonts: ctx.defaultFonts,
    styleUpserts:
      Object.keys(ctx.styleUpserts).length > 0 ? Object.values(ctx.styleUpserts) : undefined,
    pageColor: ctx.pageColorDirty ? ctx.pageColor : undefined,
    titlePg: ctx.titlePgDirty ? ctx.titlePg : undefined,
    evenAndOddHeaders: ctx.evenOddHfDirty ? ctx.evenOddHf : undefined,
    mirrorMargins: ctx.mirrorMarginsDirty ? ctx.mirrorMargins : undefined,
    trackRevisions: ctx.trackRevisionsDirty ? ctx.trackChanges : undefined,
    partXml: Object.keys(partXml).length > 0 ? partXml : undefined,
    partBinary: Object.keys(partBinary).length > 0 ? partBinary : undefined,
    comments: ctx.commentsDirty ? ctx.comments : undefined,
    protection: ctx.protectionDirty ? ctx.protection : undefined,
    writeProtection: ctx.writeProtectionDirty ? ctx.writeProtection : undefined,
    removePersonalInfo: ctx.removePersonalInfoDirty ? ctx.removePersonalInfo : undefined,
    inks,
    watermark: ctx.watermarkDirty
      ? (ctx.watermarkPicture ??
        (ctx.watermark ? { text: ctx.watermark, ...(ctx.watermarkStyle ?? {}) } : null))
      : undefined,
    footnotes: ctx.notesDirty ? ctx.footnotes : undefined,
    endnotes: ctx.notesDirty ? ctx.endnotes : undefined,
    sources: ctx.sourcesDirty ? ctx.sources : undefined,
    zoteroDocumentData: ctx.zoteroDocumentDataDirty ? ctx.zoteroDocumentData : undefined,
    themeFormat: ctx.themeFormatDirty && ctx.themeFormat ? ctx.themeFormat : undefined,
    themeFonts: ctx.themeFontsDirty && ctx.themeFonts ? ctx.themeFonts : undefined,
    themeColors: ctx.themeColorsDirty && ctx.themeColors ? ctx.themeColors : undefined,
  })
  for (const [docxIndex, at] of plan.saveBlockIndexByDocx) {
    if (blockXml[at] !== undefined) writtenXml?.set(docxIndex, blockXml[at])
  }
  return bytes
}

/**
 * Crash-recovery copy: serialize the dirty document and hand the
 * bytes to the main process, which stores them under userData. Best-effort —
 * a failure only means this tick's copy is skipped.
 *
 * A dirty document that never got a path can't have a recovery copy (the main
 * process only accepts allowlisted paths), so it is silently persisted into the
 * default folder first (same save-new path as the first manual save); every
 * later tick then covers it like any opened file.
 */
export async function writeRecoveryCopy(ctx: FileActionContext): Promise<void> {
  const { doc, editor } = ctx
  if (!doc || !editor || ctx.saveInFlightRef.current || !isDocDirty(ctx)) return
  // an edit during a phased open marks the document dirty while the tail is
  // still streaming: a snapshot now would persist a truncated document. The
  // next tick covers it.
  if (isPhasedContentPending()) return
  if (!doc.filePath) {
    if (isBlankDocument(editor)) return
    if (editor.view.composing) return
    const active = document.activeElement as HTMLElement | null
    if (active?.closest('td[contenteditable], .doc-textbox')) return
    await save(ctx, false, true)
    return
  }
  try {
    const bytes = await buildDocBytes(ctx)
    if (!bytes) return
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
    await window.desktop.writeRecoveryCopy(doc.filePath, buffer)
  } catch {
    /* best-effort */
  }
}

const THUMBNAIL_WIDTH_PX = 320

/** The first page as the print preview prints it, as a small JPEG; null when it cannot be taken. */
async function printedFirstPageJpeg(ctx: FileActionContext): Promise<ArrayBuffer | null> {
  if (printJobActive || ctx.pendingMixedExportRef.current) return null
  const generation = currentDocGeneration()
  printJobActive = true
  const opened = !previewIsOpen()
  const appRoot = appRootEl()
  let pages: HTMLElement[] = []
  try {
    if (opened) ctx.setShowPagePreview(true)
    // the sheets mount asynchronously, as the PDF export waits for them
    await new Promise((r) => window.setTimeout(r, opened ? 1200 : 0))
    for (
      let i = 0;
      i < 40 && generation === currentDocGeneration() && previewPageEls().length === 0;
      i++
    ) {
      await new Promise((r) => window.setTimeout(r, 250))
    }
    if (generation !== currentDocGeneration() || !cap('saveAs')) return null
    pages = previewPageEls()
    const sheet = pages[0]
    if (!sheet) return null
    const toTwips = (px: number) => Math.round((px / 96) * 1440)
    const scale = setPrintZoom()
    appRoot?.classList.add('pv-exporting')
    pages.forEach((page, i) => {
      page.classList.toggle('pv-print-skip', i > 0)
      page.classList.toggle('pv-print-tail', i === 0)
    })
    const pdf = await window.desktop.printPdfBuffer(
      toTwips(parseFloat(sheet.style.width)),
      toTwips(parseFloat(sheet.style.height)),
      scale,
    )
    if (!pdf.ok || !pdf.base64) return null
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const { default: workerUrl } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    const task = pdfjs.getDocument({
      data: Uint8Array.from(atob(pdf.base64), (c) => c.charCodeAt(0)),
      useWasm: false,
    })
    try {
      const page = await (await task.promise).getPage(1)
      const viewport = page.getViewport({
        scale: THUMBNAIL_WIDTH_PX / page.getViewport({ scale: 1 }).width,
      })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      await page.render({ canvas, viewport }).promise
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82))
      return blob ? await blob.arrayBuffer() : null
    } finally {
      await task.destroy()
    }
  } catch {
    return null
  } finally {
    appRoot?.classList.remove('pv-exporting')
    pages.forEach((page) => page.classList.remove('pv-print-skip', 'pv-print-tail'))
    clearPrintZoom()
    printJobActive = false
    if (opened && generation === currentDocGeneration()) ctx.setShowPagePreview(false)
  }
}

/**
 * Hands over what is being typed in place. Table cells and text boxes write it into the PM
 * doc, but an open header or footer writes it into React state: the context has that only
 * after a render, and the save reads the context at once.
 */
function commitOpenEdits(): void {
  flushSync(() => window.dispatchEvent(new Event('ai-docs-commit-tables')))
}

/** Save a template copy without adopting its path or clearing the document's dirty/password state. */
export async function saveAsTemplate(ctx: FileActionContext): Promise<void> {
  if (!ctx.doc || !ctx.editor || !cap('saveAs') || !window.desktop.saveTemplate) return
  const generation = currentDocGeneration()
  try {
    await waitForFullContent()
    if (generation !== currentDocGeneration()) return
    // flushSync: an open header writes into React state, drawn before the context is read
    flushSync(() => window.dispatchEvent(new Event('ai-docs-commit-tables')))
    const bytes = await buildDocBytes(ctx)
    if (!bytes || generation !== currentDocGeneration() || !cap('saveAs')) return
    const preview = firstPaperOnScreen(
      twipsToPx((ctx.sections[0]?.settings ?? ctx.section)?.pageHeight ?? 15840),
    )
    const printed = preview ? null : await printedFirstPageJpeg(ctx)
    if (generation !== currentDocGeneration() || !cap('saveAs')) return
    const result = await window.desktop.saveTemplate(
      ctx.doc.fileName,
      bytes.slice().buffer as ArrayBuffer,
      ctx.doc.filePath,
      preview,
      printed,
    )
    if (result.ok && result.path) ctx.setStatus(t('appTemplateSaved', { path: result.path }))
    else if (result.error) reportFileFailure(ctx, 'appSaveFailed', result.error, true)
  } catch (error) {
    reportFileFailure(ctx, 'appSaveFailed', String(error), true)
  }
}

const runSerializedSave = createSaveSerializer()

/**
 * Drop unsaved password intents left by a replaced document — queued behind any
 * in-flight save: writeRecoveryCopy silently save-new's a dirty pathless
 * draft, and that save must still consume the draft's desired password (the
 * draft stays protected on disk) before the swap-triggered clear lands.
 */
function discardStalePasswordIntents(): void {
  // Start the IPC now, before the replacement document can record a password.
  // The destructive half stays serialized behind an old in-flight save.
  const throughRevision = window.desktop.docPasswordIntentRevision()
  void runSerializedSave(
    async () => {
      await window.desktop.discardDocPasswordIntents(await throughRevision)
      return false // not a save: a queued save pass must never reuse this result
    },
    () => false,
  )
}

/**
 * Where the last save put the document, and the paths a ctx snapshot older than that save
 * still gives it (null: never saved). Without it a queued pass whose snapshot predates a
 * first save creates a duplicate file, and one that predates a Save As writes over the
 * original and asks for the original's password. Reset when another document is loaded.
 */
let landed: { from: Array<string | null>; to: string } | null = null

const currentPath = (filePath: string | null): string | null =>
  landed?.from.includes(filePath) ? landed.to : filePath

/** the open document's file was renamed on disk */
export function noteDocumentRenamed(oldPath: string, newPath: string): void {
  if (landed?.to !== oldPath) return
  landed = { from: [...landed.from.filter((p) => p !== newPath), oldPath], to: newPath }
}

/** bumps on every document replacement: a save that awaited across it belongs to the old document */
let docGeneration = 0

/**
 * Whether anything outside the text changed between two contexts: a header, the margins, the
 * answer to a comment... Such edits live in the app's state, which every context hands on.
 */
function editedBetween(before: FileActionContext, after: FileActionContext): boolean {
  return Object.entries(before).some(
    ([key, value]) =>
      // the file name and the number of pages change by themselves
      key !== 'doc' &&
      key !== 'pageCount' &&
      typeof value !== 'function' &&
      value !== after[key as keyof FileActionContext],
  )
}

export function noteDocumentSwapped(): void {
  landed = null
  docGeneration++
}

export function currentDocGeneration(): number {
  return docGeneration
}

/**
 * A converted legacy .doc is held as a temp .docx: an explicit Save of it is a
 * Save As next to the original, never a write into the temp copy. The shell's own
 * flush for the UniWork first save (`inPlace`) does write the temp copy; an MCP
 * explicit target keeps its own path. An auto save never reaches either (see
 * `refusesConvertedAutoSave`).
 */
export function savesAsConvertedCopy(
  doc: FileActionContext['doc'],
  auto: boolean,
  inPlace: boolean,
  explicitTarget: ExplicitSaveTarget | undefined,
): boolean {
  return !!doc?.suggestSaveAs && !auto && !inPlace && !explicitTarget
}

/**
 * An auto save of a converted copy is refused at the common save boundary, whatever
 * trigger asked for it (AutoSave timer, blur, close, section-break insertion): the
 * temp file is swept when the tab closes, so a silent write would clear the dirty
 * state while the edits live nowhere. The caller stays dirty.
 */
export function refusesConvertedAutoSave(
  doc: FileActionContext['doc'],
  auto: boolean,
  inPlace: boolean,
  explicitTarget: ExplicitSaveTarget | undefined,
): boolean {
  return !!doc?.suggestSaveAs && auto && !inPlace && !explicitTarget
}

/**
 * AutoSave as it actually runs: the pref, off for a UniWork working copy and for a
 * converted legacy copy (its temp file is swept when the tab closes, so a silent
 * write would leave the edits nowhere).
 */
export function autoSavesDocument(
  pref: boolean,
  uniworkBound: boolean,
  doc: FileActionContext['doc'],
): boolean {
  return pref && !uniworkBound && !autoSaveNeedsFirstSave(doc)
}

/**
 * A converted legacy copy has no file of its own until its first Save As, so the AutoSave switch
 * is shown disabled (with a tip saying why) instead of looking enabled and doing nothing.
 */
export function autoSaveNeedsFirstSave(doc: FileActionContext['doc']): boolean {
  return !!doc?.suggestSaveAs
}

/**
 * May a save that waited behind another pass reuse that pass's success? Only for a
 * plain Save with nothing left to persist. Never for Save As, an MCP explicit target
 * or a converted copy's Save As, and never for the shell's in-place flush: it needs
 * its own successful user-save notification even when an AutoSave just left the file clean.
 */
export function canReuseSavePass(p: {
  saveAs: boolean
  inPlace: boolean
  explicitTarget: ExplicitSaveTarget | undefined
  convertedSaveAs: boolean
  incomplete: boolean
  dirty: boolean
}): boolean {
  return (
    !p.saveAs && !p.inPlace && !p.explicitTarget && !p.convertedSaveAs && !p.incomplete && !p.dirty
  )
}

/**
 * The name a Save As dialog opens on.
 *
 * A name the caller proposed for this pass leads, then the name derived from
 * the document's own first heading, then the name the document already has.
 */
export function dialogNameFor(
  proposed: string | undefined,
  derived: string | null,
  current: string,
): string {
  return proposed ?? derived ?? current
}

export function save(
  ctx: FileActionContext,
  saveAs: boolean,
  auto = false,
  newDocName?: string,
  explicitTarget?: ExplicitSaveTarget,
  inPlace = false,
  request: SaveRequest = {},
): Promise<boolean> {
  if (refusesConvertedAutoSave(ctx.doc, auto, inPlace, explicitTarget))
    return Promise.resolve(false)
  // A save arriving mid-flight waits for the current one instead of failing.
  // Reuse the finished pass only when it left nothing behind — judged by the
  // composite dirty check (header/section/theme edits do not set dirtyRef), plus
  // in-flight edit/password races. A pass that left anything runs its own pass;
  // saveOnce resolves a snapshot with a stale path via currentPath, so
  // the retry can no longer create a duplicate file.
  const generation = docGeneration
  return runSerializedSave(
    async () => {
      const settled = ctx.settleFontSettings ? await ctx.settleFontSettings() : ctx
      if (docGeneration !== generation) return false
      return saveOnce(settled, saveAs, auto, newDocName, explicitTarget, inPlace, request)
    },
    () =>
      docGeneration === generation &&
      canReuseSavePass({
        saveAs,
        inPlace,
        explicitTarget,
        convertedSaveAs: savesAsConvertedCopy(ctx.doc, auto, inPlace, explicitTarget),
        incomplete: ctx.saveIncompleteRef.current,
        dirty: isDocDirty(ctx),
      }),
  ).then(async (saved) => {
    const { target } = request
    if (!target || docGeneration !== generation) return saved
    // The dialog's blur queued an autosave: let it land first, its reload must not
    // run under the export. The export itself stays outside the queue, a PDF one
    // may park until the page preview mounts.
    await runSerializedSave(
      async () => false,
      () => false,
    )
    if (docGeneration !== generation) return false
    const exportTo =
      target.format === 'html' ? exportHtml : target.format === 'md' ? exportMarkdown : exportPdf
    await exportTo(ctx, target.path)
    return false // an exported copy: the document itself was not saved
  })
}

/** what one save call learns from its own pass, beyond yes or no */
export interface SaveRequest {
  /** a Save As whose dialog picked an export format instead of .docx */
  target?: { format: SaveAsExportFormat; path: string }
  /** the file or its folder refused the write */
  refused?: boolean
}

/** an MCP-driven explicit output target: write to this absolute path, no dialog */
export interface ExplicitSaveTarget {
  path: string
  overwrite: boolean
  /** receives the main process's reason when the write is refused */
  onError?: (message: string) => void
}

/** the parsed fragment flags every node aiChanged (yellow highlight); a boot-time fill is not a reviewable AI edit */
function stripAiChanged(node: PmNode): PmNode {
  const next: PmNode = { ...node }
  if (next.attrs && 'aiChanged' in next.attrs) next.attrs = { ...next.attrs, aiChanged: false }
  if (next.content) next.content = next.content.map(stripAiChanged)
  return next
}

/**
 * Parse queued create_document content into blocks. The docs chat validates
 * the fragment before queueing, but the pdf chat cannot (the parser lives
 * here), so unparseable HTML falls back to plain-text paragraphs instead of
 * silently dropping the content.
 */
export function aiDocContentNodes(html: string): PmNode[] {
  const numIds = { bullet: BLANK_BULLET_NUM_ID, ordered: BLANK_ORDERED_NUM_ID }
  try {
    const nodes = parseHtmlFragment(html, numIds)
    if (nodes.length > 0) return nodes.map(stripAiChanged)
  } catch {
    /* fall through to the plain-text salvage */
  }
  try {
    // textContent glues adjacent blocks in minified markup — reinsert the
    // block structure as blank lines (and cell gaps as spaces) before parsing
    const spaced = html
      .replace(/<\/(?:td|th)>/gi, ' $&')
      .replace(/<\/(?:p|h[1-6]|li|div|pre|blockquote|tr)>/gi, '$&\n\n')
    const text = new DOMParser().parseFromString(spaced, 'text/html').body.textContent ?? ''
    if (!text.trim()) return []
    return parseHtmlFragment(text, numIds).map(stripAiChanged)
  } catch {
    return []
  }
}

/**
 * Boot-time half of the AI create_document tool: fill the fresh blank
 * document with the queued content (same restricted-HTML pipeline as
 * insert_content), then silently save it under the tool-provided title.
 * The save runs even when nothing could be parsed — the tool already
 * reported the document as created, so an unsaved untitled tab would lie.
 */
export async function applyAiDocContent(
  ctx: FileActionContext,
  content: AiDocContent,
): Promise<void> {
  const { editor, doc } = ctx
  if (!editor || !doc) return
  const nodes = aiDocContentNodes(content.html)
  if (nodes.length > 0) {
    replaceBlockRange(editor, 0, editor.state.doc.childCount - 1, nodes)
    // the document is born with this content: undo must not reach back to empty
    resetEditorHistory(editor)
  }
  await save(ctx, false, true, `${content.title}.docx`)
}

/** what a complete save puts back from the file, next to the body text */
const SAVED_BESIDE_BODY = [
  'section',
  'sections',
  'trailingStartType',
  'pageColor',
  'header',
  'footer',
  'hfVariants',
  'sectionHfEdits',
  'hfLinks',
  'titlePg',
  'evenOddHf',
  'mirrorMargins',
  'pgNumEdit',
  'pendingNumbering',
  'styleUpserts',
  'trackChanges',
  'comments',
  'watermark',
  // removing the picture the file came with changes nothing but this flag
  'watermarkDirty',
  'watermarkStyle',
  'watermarkPicture',
  'inkAnnotations',
  'footnotes',
  'endnotes',
  'sources',
  'zoteroDocumentData',
  'themeFonts',
  'themeFormat',
  'themeColors',
  'protection',
  'writeProtection',
  'removePersonalInfo',
] as const satisfies ReadonlyArray<keyof FileActionContext>

async function saveOnce(
  ctx: FileActionContext,
  saveAsRequested: boolean,
  auto: boolean,
  newDocName?: string,
  explicitTarget?: ExplicitSaveTarget,
  inPlace = false,
  request?: SaveRequest,
): Promise<boolean> {
  const { doc, editor } = ctx
  if (!doc || !editor) return false
  const saveAs = saveAsRequested || savesAsConvertedCopy(doc, auto, inPlace, explicitTarget)
  ctx.saveInFlightRef.current = true
  ctx.saveIncompleteRef.current = false
  // visible progress for a manual save (Save As can wait on a dialog and an upload); every
  // outcome below replaces it, and an outcome without a message of its own clears it
  const progress: StatusLine | null = auto ? null : { key: saveAs ? 'appSavingAs' : 'appSaving' }
  if (progress) ctx.setStatus(progress)
  const dropProgress = () => {
    if (progress) ctx.setStatus('')
  }
  const generation = docGeneration
  try {
    // a mid-stream save would serialize (and write) a truncated document
    await waitForFullContent()
    // the wait ended because another document replaced this one: nothing to write
    if (docGeneration !== generation) return false
    // flush pending in-place table cell / textbox edits into the PM doc first
    // `auto` tells the AI panel an autosave must not clear its change marker
    // flushSync: a header typed just now is React state, and must be drawn before the
    // context is read for the bytes
    flushSync(() =>
      window.dispatchEvent(new CustomEvent('ai-docs-commit-tables', { detail: { auto } })),
    )
    // identity snapshot: detects edits that arrive while the save is in flight
    const fontSettingsVersion = ctx.fontSettingsVersionRef?.current
    const docSnapshot = editor.state.doc
    // the very state the bytes are built from; `ctx` can be older (a font settle, or a
    // header editor that the event above made commit)
    const written = ctx.settleFontSettings
      ? { ...(await ctx.settleFontSettings()), settleFontSettings: undefined }
      : ctx
    if (docGeneration !== generation) return false
    const writtenXml = new Map<number, string>()
    const bytes = await buildDocBytes(written, undefined, writtenXml)
    if (docGeneration !== generation) return false
    if (!bytes) {
      dropProgress()
      return false
    }
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
    // a pathless snapshot may belong to a document that an earlier queued pass
    // already landed on disk — overwrite that file instead of creating another
    const source = currentPath(doc.filePath)
    let savedPath = source
    let passwordIntentPending = false
    let readBack: string | undefined
    if (explicitTarget) {
      // MCP-driven explicit output: no dialog, no derived name — always write to
      // the caller's path (overwrite policy is enforced in the main process).
      const result = await window.desktop.saveDocxTo(
        explicitTarget.path,
        buffer,
        explicitTarget.overwrite,
        source,
      )
      if (docGeneration !== generation) return false
      if (!result.ok) {
        reportSaveFailure(ctx, result.error ?? '', true, request)
        explicitTarget.onError?.(result.error ?? '')
        return false
      }
      savedPath = result.path!
      passwordIntentPending = result.passwordIntentPending === true
      readBack = result.dataUrl
    } else if (saveAs || !savedPath) {
      // A never-saved document still called "Untitled" gets a name derived from its
      // first heading. The model is not asked here: a name the reader never saw is
      // hard to trust, and a save must not wait on a model round-trip.
      //
      // A caller that already carries a name — the AI's create_document writing a
      // document under the title it was given — asks no question either: the name
      // is settled, and a model call here would only be a second opinion nobody
      // asked for.
      const autoName =
        !newDocName && !doc.filePath && doc.fileName === t('appUntitledDocx') && ctx.editor
          ? deriveAutoFileName(ctx.editor)
          : null
      // Save As keeps the dialog; a new document's first save lands silently in the default
      // folder. The source path identifies the desired password state to snapshot.
      // `newDocName` is a name the caller proposed for this pass — the manual
      // trigger's model stem — so it leads the dialog's default on both
      // branches. It is a proposal, not a decision: the dialog is the
      // confirmation, and nothing is renamed on disk behind the reader.
      const result = saveAs
        ? await window.desktop.saveDocxAs(
            dialogNameFor(newDocName, autoName, doc.fileName),
            buffer,
            source,
          )
        : await window.desktop.saveDocxNew(
            dialogNameFor(newDocName, autoName, doc.fileName),
            buffer,
          )
      if (docGeneration !== generation) return false
      if (!result.ok) {
        const exportAs = (result as Awaited<ReturnType<typeof window.desktop.saveDocxAs>>).exportAs
        if (exportAs && result.path && request) {
          request.target = { format: exportAs, path: result.path }
        } else if (result.error) {
          reportSaveFailure(ctx, result.error, !auto, request)
        } else dropProgress()
        return false
      }
      savedPath = result.path!
      passwordIntentPending = result.passwordIntentPending === true
      readBack = result.dataUrl
    } else {
      const result = await window.desktop.saveDocx(savedPath, buffer, auto)
      if (docGeneration !== generation) return false
      if (!result.ok) {
        // external-modified: the main process already prompted (or the autosave
        // deferred to a manual save) — stay dirty, no second dialog/error banner.
        // uniwork-*: a UniWork document refused an autosave / a view-only write;
        // cancelled: the host declined the save to run its own dialog (web frame).
        if (!result.reason) {
          reportSaveFailure(ctx, result.error ?? '', !auto, request)
        } else dropProgress()
        return false
      }
      passwordIntentPending = result.passwordIntentPending === true
      readBack = result.dataUrl
    }
    // not for a document that was opened in the meantime: it has a file of its own to get
    // The write can succeed after a replacement. Its path and receipt belong only to the old draft.
    if (docGeneration !== generation) return false
    if (savedPath && savedPath !== source)
      landed = { from: [doc.filePath, source].filter((p) => p !== savedPath), to: savedPath }
    // The file is written: the document is that file from here on, also when reading it
    // back fails below.
    if (saveAs || savedPath !== source) {
      ctx.setDoc((prev) =>
        // S01B-V1 (UNI-1909): a rename landing mid-save moved prev's path; the captured save
        // path must not push it back. A Save As instead adopts the new file's path (the
        // rename then belongs to the copy's source, not to this document).
        prev && (saveAs || prev.filePath === source)
          ? {
              ...prev,
              filePath: savedPath,
              fileName: savedPath?.split(/[\\/]/).pop() ?? prev.fileName,
              // the copy has its real home now
              ...(saveAs ? { suggestSaveAs: undefined } : {}),
            }
          : prev,
      )
    }
    const fullBytes = readBack ? await fetchDocBytes(readBack) : undefined
    const reparsed = await parseDocxOffThread(fullBytes ?? bytes)
    const live = ctx.settleFontSettings ? await ctx.settleFontSettings() : written
    if (docGeneration !== generation) return false
    if (
      editor.state.doc !== docSnapshot ||
      passwordIntentPending ||
      ctx.fontSettingsVersionRef?.current !== fontSettingsVersion ||
      SAVED_BESIDE_BODY.some((key) => live[key] !== written[key])
    ) {
      // the window shows another document by now, which keeps its own path and state
      if (docGeneration !== generation) return true
      // The user kept editing (the text or what is beside it) or chose another
      // password after the main process captured this save. Keep the live state
      // dirty; replacing it with the saved snapshot or marking it clean would
      // consume the newer intent.
      if (passwordIntentPending) ctx.dirtyRef.current = true
      ctx.saveIncompleteRef.current = true
      ctx.setDoc((prev) => (prev ? { ...prev, emptyOnDisk: false } : prev))
      // a manual save leaves no message: the status bar's save state says it
      ctx.setStatus(
        auto ? { key: 'appAutoSavedAt', params: { time: new Date().toLocaleTimeString() } } : '',
      )
      // No success toast: the doc is still dirty (state raced the save), and the
      // close-guard's saveUntilPersisted retries would repeat it on every pass —
      // the converging complete save below toasts once.
      return true
    }
    // Reload from saved bytes so docxIndex anchors point at the new file.
    setLazyMediaHashes(reparsed.extras.lazyMediaHashes)
    setDocFontTable(reparsed.fontTable)
    editor.storage.listNumbering.styles = reparsed.styles
    editor.storage.listNumbering.docDefaults = reparsed.docDefaults
    editor.storage.listNumbering.defs = reparsed.numbering
    applyDocLayoutSettings(editor, reparsed)
    const previousEpoch = anchorEpochOf(doc.parsed.blocks)
    // a protected block the save pruned cannot be undone back to: its XML is gone
    const droppedProtected = droppedProtectedAnchor(
      doc.parsed.blocks,
      editor.state.doc,
      previousEpoch,
    )
    const visibleCount = (blocks: Block[]) => blocks.filter((b) => !b.hidden).length
    const blocksShrank = visibleCount(reparsed.blocks) < visibleCount(doc.parsed.blocks)
    const rebasedPm = carryAiMarks(
      editor.state.doc,
      blocksToPmDoc(reparsed.blocks, readSections(reparsed), {
        ...pmDocOptions(reparsed),
        anchorEpoch: previousEpoch,
      }),
    )
    const toDoc = (json: PmNode) =>
      createDocument(
        json,
        editor.schema,
        {},
        { errorOnInvalidContent: editor.options.enableContentCheck },
      )
    let savedDoc = toDoc(rebasedPm)
    // The AI marker is not file content: a marked doc is still the saved doc.
    let unchanged = !droppedProtected && sameDocIgnoringAiMarks(editor.state.doc, savedDoc)
    if (unchanged && !blocksShrank) {
      if (previousEpoch !== null) setAnchorEpoch(reparsed.blocks, previousEpoch)
    } else {
      // new anchors: tag them so undo cannot bring a stale one back, and when
      // nothing but anchors moved, patch them in place and keep the history
      const nextEpoch = allocateAnchorEpoch(reparsed.blocks)
      savedDoc = toDoc(stampAnchorEpoch(rebasedPm, nextEpoch))
      const patches = droppedProtected ? null : planAnchorRebase(editor.state.doc, savedDoc)
      if (patches) {
        applyAnchorRebase(editor, patches, {
          fromEpoch: previousEpoch,
          toEpoch: nextEpoch,
          indexMap: buildRebaseIndexMap(editor.state.doc, savedDoc, previousEpoch),
          tableSignatures: buildRebaseTableSignatures(savedDoc, nextEpoch),
        })
      }
      unchanged = patches !== null
    }
    // Equal doc (or anchors patched in place): skip the rewrite so undo history,
    // caret and scroll survive.
    if (!unchanged) {
      // The caret's marks — the ribbon's font/size live here as storedMarks and
      // apply to whatever is typed next. setContent replaces the doc, so they
      // have to travel with the selection or an autosave silently drops the
      // font the user just picked (genoffice#2004). Both are read live, not
      // before the await: a font chosen or a caret moved during the save must
      // win, and the marks must belong to the position they are restored at.
      const { selection } = editor.state
      const range =
        selection instanceof TextSelection
          ? { from: selection.anchor, to: selection.head }
          : { from: selection.from, to: selection.from }
      const caretMarks =
        range.from === range.to || editor.state.storedMarks ? caretMarksSnapshot(editor) : null
      const savedEpoch = anchorEpochOf(reparsed.blocks)
      const lineage =
        savedEpoch === null
          ? undefined
          : lineageAfterRewrite(
              editor.state,
              writtenXml,
              doc.parsed.blocks,
              reparsed.blocks,
              previousEpoch,
              savedEpoch,
            )
      // Rebase saved anchors without recording the reload as a user edit.
      editor.view.dispatch(
        rebaseSavedContent(editor.state, savedDoc)
          .setMeta(TRACK_IGNORE, true)
          .setMeta(PERM_REGIONS_LOAD, true)
          .setMeta(SAME_DOCUMENT_RELOAD, true),
      )
      resetEditorHistory(editor, savedEpoch, lineage)
      editor.commands.setTextSelection(range)
      restoreMarksAfterDocRewrite(editor, caretMarks)
    }
    // flushSync: the editor already has the new indexes, and the next queued save reads
    // the parsed document they belong to from the last render
    flushSync(() => {
      ctx.setDocCss(docStyleCss(reparsed, { tableStyles: tableStylesInUse(reparsed) }))
      ctx.setDoc((prev) =>
        prev
          ? {
              ...prev,
              parsed: reparsed,
              emptyOnDisk: false,
            }
          : prev,
      )
      ctx.setSection(readSectionSettings(reparsed))
      ctx.setSections(readSections(reparsed))
      ctx.setSectionDirty(false)
      ctx.setPageColor(readPageColor(reparsed))
      ctx.setPageColorDirty(false)
      ctx.setHeader(
        reparsed.headerText || reparsed.headerHasPageNumber || reparsed.headerParas?.length
          ? {
              text: reparsed.headerText ?? '',
              pageNumber: reparsed.headerHasPageNumber,
              paras: reparsed.headerParas ?? undefined,
            }
          : null,
      )
      ctx.setHeaderDirty(false)
      ctx.setFooter(
        reparsed.footerText || reparsed.footerHasPageNumber || reparsed.footerParas?.length
          ? {
              text: reparsed.footerText ?? '',
              pageNumber: reparsed.footerHasPageNumber,
              paras: reparsed.footerParas ?? undefined,
            }
          : null,
      )
      ctx.setFooterDirty(false)
      ctx.setHfVariants(hfVariantsFromParsed(reparsed))
      resetCrossDocEditState(ctx)
      ctx.setHfVariantsDirty([])
      ctx.setTitlePg(reparsed.titlePg ?? false)
      ctx.setTitlePgDirty(false)
      ctx.setEvenOddHf(reparsed.evenAndOddHeaders ?? false)
      ctx.setEvenOddHfDirty(false)
      ctx.setMirrorMargins(reparsed.mirrorMargins ?? false)
      ctx.setMirrorMarginsDirty(false)
      ctx.setTrackRevisionsDirty(false)
      ctx.setComments(reparsed.comments)
      ctx.setCommentsDirty(false)
      ctx.setWatermark(reparsed.watermarkText ?? null)
      ctx.setWatermarkDirty(false)
      ctx.setWatermarkStyle(null)
      ctx.setWatermarkPicture(null)
      ctx.setInkAnnotations(annotationsFromParsed(reparsed.inks))
      ctx.setInksDirty(false)
      ctx.setFootnotes(reparsed.footnotes)
      ctx.setEndnotes(reparsed.endnotes)
      ctx.setNotesDirty(false)
      ctx.setSources(reparsed.sources)
      ctx.setSourcesDirty(false)
      ctx.setZoteroDocumentData(reparsed.zoteroDocumentData)
      ctx.setZoteroDocumentDataDirty(false)
      ctx.setThemeFonts(reparsed.themeFonts ?? null)
      ctx.setThemeFontsDirty(false)
      ctx.setThemeFormat(null)
      ctx.setThemeFormatDirty(false)
      ctx.setThemeColors(reparsed.themeColors ?? null)
      ctx.setThemeColorsDirty(false)
      ctx.setProtection(reparsed.protection)
      ctx.setProtectionDirty(false)
      // no onWriteProtectionLoaded here: saving must not re-lock the session
      ctx.setWriteProtection(reparsed.writeProtection)
      ctx.setWriteProtectionDirty(false)
      ctx.setRemovePersonalInfo(reparsed.removePersonalInfo)
      ctx.setRemovePersonalInfoDirty(false)
      ctx.dirtyRef.current = false
      ctx.setStatus(
        auto ? { key: 'appAutoSavedAt', params: { time: new Date().toLocaleTimeString() } } : '',
      )
    })
    if (!auto) showToast(t('appSaved'))
    return true
  } catch (err) {
    if (docGeneration !== generation) return false
    reportSaveFailure(ctx, err, !auto, request)
    return false
  } finally {
    ctx.saveInFlightRef.current = false
  }
}

/**
 * Print via the pagination preview so each printed sheet is exactly one editor page
 * (WYSIWYG). Printing the continuous canvas instead would let Chromium auto-paginate:
 * middle pages lose the per-page top/bottom margins and the breaks drift from the
 * editor. Opens the Word-style print dialog (preview + range); the pagination
 * preview is mounted (visually hidden behind the dialog) as its print source.
 */
export function printDoc(ctx: FileActionContext): void {
  if (!ctx.doc) {
    // Ctrl/Cmd+P with nothing open: say what to do instead of swallowing the shortcut
    const msg = t('appPrintNoDocument')
    ctx.setStatus(msg)
    // a repeat sets the identical status, which does not re-render, so App's status toast would
    // stay silent the second time: toast here (phone width, where the bar hides its message, and
    // the open-refused screen, which hides it at every width; the bar shows it otherwise).
    // The same text just toasted keeps App's own status toast from doubling it.
    if (isNarrowStatusFrame() || ctx.refusedMessage) showToast(msg, 'info')
    return
  }
  // the print sheet prints the live preview pages: needs the whole document mounted
  if (isPhasedContentPending()) {
    void waitForFullContent().then(() => printDoc(ctx))
    return
  }
  if (!previewIsOpen()) {
    ctx.printAutoOpenedPreviewRef.current = true
    ctx.setShowPagePreview(true)
  }
  ctx.setShowPrintDialog(true)
}

type PrintGroup = { w: number; h: number; from: number; to: number }

function chunkPrintGroups(groups: PrintGroup[], size: number): PrintGroup[] {
  const chunked: PrintGroup[] = []
  for (const g of groups) {
    for (let s = g.from; s <= g.to; s += size) {
      chunked.push({ w: g.w, h: g.h, from: s, to: Math.min(s + size - 1, g.to) })
    }
  }
  return chunked
}

async function printGroupsMerged(
  ctx: FileActionContext,
  fileName: string,
  pvPages: HTMLElement[],
  groups: PrintGroup[],
  scale: number,
  outPath: string | undefined,
  links: PdfInternalLink[],
  keepParked: boolean,
): Promise<boolean> {
  const parts: string[] = []
  // every printToPDF flips the whole document between print and screen media;
  // pv-exporting parks the covered editor's subtree layout for the export's
  // duration so each flip only relays out the group's own pages (hundreds of
  // table-heavy pages otherwise stall Chromium's print for minutes per chunk)
  const appRoot = appRootEl()
  appRoot?.classList.add('pv-exporting')
  // a retry of a failed single job arrives here past cancelling
  setExportProgress({ done: 0, total: pvPages.length, overEditor: keepParked })
  try {
    const queue = [...groups]
    let done = 0
    while (queue.length > 0) {
      if (exportCancelRequested()) {
        ctx.setStatus(t('appExportPdfCanceled'))
        return false
      }
      const g = queue.shift() as PrintGroup
      pvPages.forEach((page, i) => {
        page.classList.toggle('pv-print-skip', i < g.from || i > g.to)
        page.classList.toggle('pv-print-tail', i === g.to)
      })
      const part = await window.desktop.printPdfBuffer(g.w, g.h, scale)
      await window.desktop.collectPrintGarbage?.()
      if (part.ok && part.base64) {
        parts.push(part.base64)
        done += g.to - g.from + 1
        setExportProgress({ done, total: pvPages.length, overEditor: keepParked })
        continue
      }
      if (g.to > g.from) {
        // Chromium rejects heavy print jobs non-deterministically; bisect the
        // failed range so each retry carries fewer pages
        const mid = Math.floor((g.from + g.to) / 2)
        queue.unshift({ ...g, to: mid }, { ...g, from: mid + 1 })
        continue
      }
      ctx.setStatus(t('appExportPdfFailed', { error: part.error ?? t('appPrintGroupFailed') }))
      return false
    }
    if (exportCancelRequested()) {
      ctx.setStatus(t('appExportPdfCanceled'))
      return false
    }
    // the save dialog and the write are one call: past cancelling
    setExportProgress({
      done: pvPages.length,
      total: pvPages.length,
      overEditor: keepParked,
      cancelable: false,
    })
  } finally {
    if (!keepParked) unparkLayout()
  }
  const result = await window.desktop.saveMergedPdf(fileName, parts, outPath, links)
  if (!keepParked) await collectAfterLayout()
  const mixed = groups.some((g) => g.w !== groups[0].w || g.h !== groups[0].h)
  ctx.setStatus(
    result.ok
      ? result.printDialog
        ? t('appPdfPrintFallback')
        : mixed
          ? t('appExportedPdfMixed', { path: result.path ?? '', n: parts.length })
          : t('appExportedPdf', { path: result.path ?? '' })
      : result.error
        ? t('appExportPdfFailed', { error: result.error })
        : t('appExportPdfCanceled'),
  )
  return result.ok
}

function unparkLayout(): void {
  appRootEl()?.classList.remove('pv-exporting')
  previewPageEls().forEach((page) => page.classList.remove('pv-print-skip', 'pv-print-tail'))
}

async function collectAfterLayout(): Promise<void> {
  // a hidden window paints no frame
  await Promise.race([
    new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    new Promise((r) => window.setTimeout(r, 300)),
  ])
  await window.desktop.collectPrintGarbage?.()
}

/**
 * Ends an export that kept its layout parked (exportPdf's closingPreview). The
 * caller closes the preview first: unparked while still mounted, every skipped
 * sheet lays out again only to be thrown away (2.3 GB on a 381-page document).
 */
export async function unparkPrintLayout(): Promise<void> {
  unparkLayout()
  await collectAfterLayout()
}

// an occluded window may never answer a capture: the export does not wait on it
function windowPicture(): Promise<string | null> {
  return Promise.race([
    window.desktop.captureWindow?.().catch(() => null) ?? null,
    new Promise<null>((r) => window.setTimeout(() => r(null), 1500)),
  ])
}

/** Park the export until the preview mounts; the App effect re-runs it and settles the promise. */
function deferExportToPreview(ctx: FileActionContext, outPath?: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const closePreview = !previewIsOpen()
    setExportProgress({ done: 0, total: 0, overEditor: closePreview })
    const settle = (ok: boolean) => {
      setExportProgress(null)
      resolve(ok)
    }
    ctx.pendingMixedExportRef.current = { outPath, resolve: settle, closePreview }
    const open = () => {
      ctx.setShowPagePreview(true)
      ctx.bumpPendingExportTick()
    }
    if (!closePreview) return open()
    void windowPicture().then((shot) => {
      if (shot) setExportBackdrop(shot)
      open()
    })
  })
}

// Concurrent exports would trample each other's pv-print-skip classes and
// interleave print jobs; while one is printing, further calls report busy.
// A parked deferral cannot hold the flag (its resume call has to get
// through), so the defer path returns without await and the flag clears
// while the export is parked; the pending ref keeps the export exclusive
// in the meantime, and the resume call claims (clears) it before re-entering.
let printJobActive = false

/** Resolves true only when a PDF was written to disk. */
/** status line for a successful exportPdf: the web's print-dialog fallback wrote no file */
function exportedPdfStatus(result: PdfExportResult): string {
  return result.printDialog
    ? t('appPdfPrintFallback')
    : t('appExportedPdf', { path: result.path ?? '' })
}

export async function exportPdf(
  ctx: FileActionContext,
  outPath?: string,
  closingPreview = false,
): Promise<boolean> {
  const { doc } = ctx
  if (!doc) return false
  await waitForFullContent()
  if (printJobActive || ctx.pendingMixedExportRef.current) {
    ctx.setStatus({ key: 'appExportingPdf' })
    return false
  }
  printJobActive = true
  try {
    ctx.setStatus({ key: 'appExportingPdf' })
    // with the pagination preview open: group by actual pv-page size. Mixed paper →
    // print group by group (other pages hidden for printing), then merge in page order
    // with pdf-lib; each page keeps its section's paper size
    let pvPages = previewPageEls()
    if (pvPages.length > 0) {
      // taken before the dialog mounts: the export parks what the window shows
      const shot = exportProgress() ? null : await windowPicture()
      // read again: the preview may have rebuilt its sheets during the capture,
      // and has none left when it was closed
      pvPages = previewPageEls()
      if (pvPages.length === 0) {
        ctx.setStatus(t('appExportPdfCanceled'))
        return false
      }
      setExportProgress({ done: 0, total: pvPages.length, overEditor: closingPreview })
      if (shot) setExportBackdrop(shot)
      if (exportCancelRequested()) {
        ctx.setStatus(t('appExportPdfCanceled'))
        return false
      }
      // measured before the print zoom: fractions of each page box
      const links = collectPdfInternalLinks(pvPages, doc.parsed.blocks)
      const scale = setPrintZoom()
      const pxToTwips = (px: number) => Math.round((px / 96) * 1440)
      let groups: PrintGroup[] = []
      pvPages.forEach((page, i) => {
        const w = pxToTwips(parseFloat(page.style.width))
        const h = pxToTwips(parseFloat(page.style.height))
        const last = groups[groups.length - 1]
        if (last && last.w === w && last.h === h) last.to = i
        else groups.push({ w, h, from: i, to: i })
      })
      // Chromium's printToPDF can fail outright or paint later pages blank when
      // one job carries many heavy pages (40 table-heavy pages fail reliably;
      // repeated failed jobs can take down the renderer). Chunk through the
      // group-merge path so each print job stays small.
      const PRINT_CHUNK = 10
      if (pvPages.length > PRINT_CHUNK) groups = chunkPrintGroups(groups, PRINT_CHUNK)
      if (groups.length > 1) {
        return await printGroupsMerged(
          ctx,
          doc.fileName,
          pvPages,
          groups,
          scale,
          outPath,
          links,
          closingPreview,
        )
      }
      // preview open but uniform paper: single export at the preview size
      const g = groups[0]
      if (g) {
        setExportProgress({
          done: 0,
          total: pvPages.length,
          overEditor: closingPreview,
          cancelable: false,
        })
        const result = await window.desktop.exportPdf(doc.fileName, g.w, g.h, outPath, scale, links)
        if (result.ok) {
          ctx.setStatus(exportedPdfStatus(result))
          return true
        }
        if (!result.error) {
          ctx.setStatus(t('appExportPdfCanceled'))
          return false
        }
        // whole-document print job failed: retry the same pages in smaller jobs
        // and merge (the failed attempt already authorized result.path)
        const retryPath = outPath ?? result.path
        if (pvPages.length > 1 && retryPath) {
          ctx.setStatus({ key: 'appExportingPdf' })
          return await printGroupsMerged(
            ctx,
            doc.fileName,
            pvPages,
            chunkPrintGroups([g], PRINT_CHUNK / 2),
            scale,
            retryPath,
            links,
            closingPreview,
          )
        }
        ctx.setStatus(t('appExportPdfFailed', { error: result.error }))
        return false
      }
    }
    // Preview closed: open it and export its per-page sheets. Printing the
    // edit canvas directly hands Chromium one padded box to auto-paginate, so
    // only the first sheet gets a top margin, the bottom margin is ignored and
    // the trailing padding spills onto a blank last page.
    const sizes = new Set(
      (ctx.sections.length > 0
        ? ctx.sections.map((sec) => sec.settings)
        : ctx.section
          ? [ctx.section]
          : []
      ).map((st) => `${st.pageWidth}x${st.pageHeight}`),
    )
    if (sizes.size > 1) ctx.setStatus({ key: 'appMixedExportOpening' })
    return deferExportToPreview(ctx, outPath)
  } finally {
    clearPrintZoom()
    printJobActive = false
    // a parked export is still running: the preview it opened resumes it, and
    // the one that closes its preview keeps the dialog up until that is done
    if (!ctx.pendingMixedExportRef.current && !closingPreview) setExportProgress(null)
  }
}

/** PNG resolution of "Export as Images" (2x the 96 dpi screen page) */
const IMAGE_EXPORT_DPI = 192

/** Export as images: the PDF export (same pagination, mixed paper and chunking)
    runs against a temp file, which pdf.js then rasterizes one page per PNG into
    the picked folder. Resolves true only when every page was written. */
export async function exportImages(ctx: FileActionContext): Promise<boolean> {
  const { doc } = ctx
  if (!doc) return false
  const target = await window.desktop.pickExportImagesTarget()
  if (!target) return false
  ctx.setStatus({ key: 'appExportingImages' })
  const fail = (error: string) => {
    ctx.setStatus(t('appExportImagesFailed', { error }))
    return false
  }
  // The PDF stage keeps its own status lines (progress, busy, cancel, failure
  // already say what happened); only its two success lines are hidden, the
  // image stage replaces them
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pdfDone = [
    new RegExp(`^${esc(t('appExportedPdf', { path: target.pdfPath }))}$`),
    new RegExp(
      `^${esc(t('appExportedPdfMixed', { path: target.pdfPath, n: '@N@' })).replace('@N@', '\\d+')}$`,
    ),
  ]
  const staged: FileActionContext = {
    ...ctx,
    setStatus: (s) => {
      if (typeof s !== 'string' || !pdfDone.some((re) => re.test(s))) ctx.setStatus(s)
    },
  }
  if (!(await exportPdf(staged, target.pdfPath))) {
    void window.desktop.takeExportPdf(target.pdfPath)
    return false
  }
  const pdf = await window.desktop.takeExportPdf(target.pdfPath)
  if (!pdf.ok || !pdf.base64) return fail(pdf.error ?? '')
  const baseName = doc.fileName.replace(/\.docx$/i, '')
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const { default: workerUrl } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    const bytes = Uint8Array.from(atob(pdf.base64), (c) => c.charCodeAt(0))
    const task = pdfjs.getDocument({ data: bytes, useWasm: false })
    const pdfDoc = await task.promise
    try {
      const count = pdfDoc.numPages
      ctx.setStatus({ key: 'appExportImagesProgress', params: { count } })
      const pad = count >= 100 ? 3 : 2
      const canvas = document.createElement('canvas')
      for (let i = 1; i <= count; i++) {
        const page = await pdfDoc.getPage(i)
        const viewport = page.getViewport({ scale: IMAGE_EXPORT_DPI / 72 })
        canvas.width = Math.round(viewport.width)
        canvas.height = Math.round(viewport.height)
        await page.render({ canvas, viewport }).promise
        page.cleanup()
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
        if (!blob) return fail('PNG encoding failed')
        const png = await blob.arrayBuffer()
        let b64 = ''
        const u8 = new Uint8Array(png)
        for (let o = 0; o < u8.length; o += 0x8000) {
          b64 += String.fromCharCode(...u8.subarray(o, o + 0x8000))
        }
        const r = await window.desktop.writeExportImage(
          target.dir,
          `${baseName}-${String(i).padStart(pad, '0')}.png`,
          btoa(b64),
        )
        if (!r.ok) return fail(r.error ?? '')
      }
      ctx.setStatus(t('appExportImagesDone', { count, dir: target.dir }))
      return true
    } finally {
      await task.destroy()
    }
  } catch (err) {
    return fail(String(err))
  }
}

/** Resolves true only when an HTML file was written to disk. */
export async function exportHtml(ctx: FileActionContext, outPath?: string): Promise<boolean> {
  const { doc, editor } = ctx
  if (!doc || !editor) return false
  await waitForFullContent()
  ctx.setStatus({ key: 'appExportingHtml' })
  const root = editor.view.dom as HTMLElement
  const textWidthPx = sectionContentWidthPx(root)
  const flow = readModeColumnFlow(ctx.sections)
  const html = buildStandaloneHtml(root, {
    title: doc.fileName.replace(/\.docx$/i, ''),
    lang: getLang(),
    textWidthPx: Number.isFinite(textWidthPx) ? textWidthPx : root.clientWidth,
    paintedColumns: canvasColumnMode(ctx.sections) !== 'none',
    columns: flow ? { count: flow.cols, gapPx: flow.gapPx } : null,
  })
  const result = await window.desktop.exportHtml(doc.fileName, html, outPath)
  ctx.setStatus(
    result.ok
      ? t('appExportedHtml', { path: result.path ?? '' })
      : result.error
        ? t('appExportHtmlFailed', { error: result.error })
        : t('appExportHtmlCanceled'),
  )
  return result.ok
}

/** Resolves true only when a Markdown file was written to disk. */
export async function exportMarkdown(ctx: FileActionContext, outPath?: string): Promise<boolean> {
  const { doc, editor } = ctx
  if (!doc || !editor) return false
  await waitForFullContent()
  ctx.setStatus(t('appExportingMarkdown'))
  const { markdown, images } = documentToMarkdown(editor, {
    footnote: ctx.footnotes,
    endnote: ctx.endnotes,
  })
  const result = await window.desktop.exportMarkdown(doc.fileName, markdown, images, outPath)
  const dropped = result.imagesDropped ?? 0
  ctx.setStatus(
    result.ok
      ? t('appExportedMarkdown', { path: result.path ?? '' }) +
          (dropped > 0 ? ` ${t('appExportMarkdownImagesDropped', { count: dropped })}` : '')
      : result.error
        ? t('appExportMarkdownFailed', { error: result.error })
        : t('appExportMarkdownCanceled'),
  )
  return result.ok
}
