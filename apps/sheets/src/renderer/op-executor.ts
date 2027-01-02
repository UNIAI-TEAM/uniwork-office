/**
 * Applies a planned batch of workbook operations to the live Univer workbook:
 * prechecks, one undo item per batch, per-op facade calls and journal
 * records. Extracted from App.tsx so ribbon actions can run the same ops the
 * AI proposes; every function receives its App-scope context explicitly.
 */
import type { CellBounds } from '@genoffice/xlsx-gateway/domain/chart-visual'
import {
  columnIndex,
  columnLabel,
  formatAddress,
  parseAddress,
  parseRange,
} from '@genoffice/xlsx-gateway/domain/cell-address'
import { CellValueType, type IRange, type IUndoRedoItem } from '@univerjs/core'
import { SetRangeValuesMutation, type ISetRangeValuesMutationParams } from '@univerjs/sheets'
import { offsetFormulaRefs } from '@genoffice/xlsx-gateway/domain/formula-shift'
import { MAX_GRID_COLUMNS, MAX_GRID_ROWS } from '@genoffice/xlsx-gateway/shared/grid-bounds'
import { computeSortedRowOrder } from '@genoffice/xlsx-gateway/domain/sort-range'
import {
  copyTargetBounds,
  filteredCopySourceRows,
  MAX_EXPANDED_CELL_OPS,
  matchableCellText,
  replaceOccurrences,
  type WorkbookOperation,
} from '@genoffice/xlsx-gateway/domain/workbook-dsl'
import type {
  ApplyOutcome,
  ChangePlan,
  StructuralChange,
} from '@genoffice/xlsx-gateway/domain/workbook.types'
import { pushBulkFillUndo } from './bulk-fill-undo'
import { moveRange } from './move-range'
import { deletePlannedRows, planSheetRowDelete } from './table-row-actions'
import { tableAddDataRows } from './table-design'
import { filterCrossesTable, tablesOnScreen } from './table-row-guard'
import type { RedactionIndex } from './ai/redact'
import {
  journalCellContentAt,
  plainCellValue,
  journalSize,
  recordBulkConstantFill,
  recordPageSetup,
  recordSheetProtection,
  recordSparklineAdd,
  removeBulkConstantFill,
  removeTableAdd,
  restoreJournalCells,
  type HeaderFooterParts,
  type PageSetupJournalState,
} from './edit-journal'
import { indexedFormulaText } from './formula-view'
import { growSheetToFit } from './grid-growth'
import { buildLazyChangePlan } from './lazy-plan'
import { t } from './i18n/locale'
import type { PivotActionContext } from './pivot-actions'
import { refreshPivotTables } from './pivot-actions'
import {
  carryCopyFormulasPlan,
  collectStreamedFormulaPrecedents,
  lazyGateFailure,
  streamedRefSheetList,
  type StreamedRefSheet,
} from './plan-operations'
import { moveRefusalAfterWait } from './redact-move-gate'
import {
  beginUndoBatch,
  changeRunning,
  inBatchTurn,
  openUndoBatch,
  provenUndo,
  watchTyped,
  whileBatchWaits,
  whileBatchWrites,
  type TypedWatch,
  type UndoBatch,
} from './undo-batch'
import {
  journalSuppression,
  lazySheetScreenExtent,
  loadAutoHeightSuppression,
} from './univer-state'
import { isVeryHiddenSheet } from './very-hidden-sheets'
import { effectiveSheetProtection, mergeSheetProtectionAllow } from './sheet-protection'
import {
  hashSheetPassword,
  verifySheetPassword,
} from '@genoffice/xlsx-gateway/gateway/xlsx-protection-hash'
import type {
  ActiveWorkbook,
  LazyWorkbookState,
  UniverRuntime,
  UniverWorksheet,
} from './univer-state'
import {
  absRangeRef,
  applyAiConditionalFormat,
  applyAiDataValidation,
  applyAiHyperlink,
  applyFilterCriteria,
  applyFormatPatchToRange,
  applyJournalOverlay,
  applyRangeInLoadedChunks as applyChunksAsLoaded,
  ensureSheetFileState,
  lazyWorkbookCellReader,
  loadVisibleRange,
  measureImage,
  pinStreamedPrecedents,
  protectSheetGuard,
  pushVisualUndo,
  queueSparklineInstall,
  readCopySourceDirect,
  sniffImageMime,
  workbookStructureLocked,
} from './univer-sync'
import {
  applyAiShapeEdit,
  buildAiChartEdit,
  insertAiChartVisual,
  insertAiImageVisual,
  insertAiShapeVisual,
  type VisualActionContext,
} from './visual-actions'
import {
  applyAiPivotAdd,
  applyAiTableAdd,
  applyAiTableColumnAdd,
  applyAiTableColumnDelete,
  applyAiTableRowAdd,
} from './workbook-ops'
import type { ChartEditData, ShapeEditChanges } from './WorkbookVisuals'

export type PlannedOp = StructuralChange['op']

export interface LoadedImage {
  dataUrl: string
  mediaType: string
  width: number
  height: number
}

/** App-scope refs/state the executors need; built fresh per apply by App. */
export interface OpExecutorContext {
  getRedactions?: () => RedactionIndex | null
  runtime: UniverRuntime
  workbook: ActiveWorkbook
  state: LazyWorkbookState
  lazyWorkbookRef: { current: LazyWorkbookState | null }
  sparklineDisposablesRef: { current: { dispose(): void }[] }
  sparklineTimerRef: { current: ReturnType<typeof setTimeout> | null }
  shapeEditRef: { current: (visualId: string, changes: ShapeEditChanges) => void }
  chartEditRef: { current: (chartPath: string, edit: ChartEditData) => void }
  setMessage: (message: string) => void
  setPendingEdits: (count: number) => void
  visualContext: () => VisualActionContext
  pivotContext: () => PivotActionContext
  queueChartDataSync: (sheetId: string, bounds: CellBounds) => void
  /** another workbook was opened since: nothing more is written */
  left?: () => boolean
}

/** Per-batch scratch shared by the op executors. */
interface OpRun {
  readonly ctx: OpExecutorContext
  readonly workbook: ActiveWorkbook
  readonly sheetById: (id: string) => UniverWorksheet
  readonly plannedOps: readonly PlannedOp[]
  /// Previewed after-values of the batch's single-cell changes, keyed
  /// "sheetId:row:column" — a fill source may be one of them.
  readonly plannedCellContents: ReadonlyMap<
    string,
    { value: string | number | boolean | null; formula: string | null }
  >
  readonly imageData: ReadonlyMap<string, LoadedImage>
  readonly notices: string[]
  /// Asked after an op's own await, before it goes on: throws when another
  /// workbook was opened meanwhile.
  readonly ifStillHere: () => void
  readonly userFacing: boolean
  /** cells left to the person, who typed there while the change waited */
  readonly left: string[]
  /** throws when one of `ops` may not run now: cells may have been hidden while the change waited */
  readonly ifAllowed: (ops: readonly WorkbookOperation[]) => void
}

export interface ApplyPlanOptions {
  /** Runs after the async prechecks and right before the first mutation; a
   * non-null outcome aborts with that outcome untouched. */
  verifyBeforeApply?: () => ApplyOutcome | null
  /** For a change that is not the person's own: why `ops` may not run, null when they may. Asked
   * again after every wait, because cells can be hidden meanwhile. */
  refusal?: ((ops: readonly WorkbookOperation[]) => string | null) | undefined
  /** Plans that can only be built once the ones before them have applied (a
   * sheet they write to is added there); they apply in the same undo step.
   * `ops` are the whole batch as far as known ahead, the first plan's among
   * them: what does not depend on the workbook is checked on it before
   * anything applies. */
  then?: { ops: readonly WorkbookOperation[]; plans: ReadonlyArray<() => ChangePlan> }
  /** Status-bar text on success; null keeps the status bar as is. */
  successMessage?: string | null
  /** Ribbon/dialog caller: gate refusals show their localized string instead
   * of the model-facing reason. */
  userFacing?: boolean
}

export function richCellText(cell: unknown): string | null {
  const stream = (cell as { p?: { body?: { dataStream?: unknown } } } | null | undefined)?.p?.body
    ?.dataStream
  return typeof stream === 'string' ? stream.replace(/\r\n$/, '').replace(/\r/g, '\n') : null
}

const SHEET_LIFECYCLE_OPS = new Set([
  'add_sheet',
  'delete_sheet',
  'duplicate_sheet',
  'move_sheet',
  'set_sheet_hidden',
  'rename_sheet',
])

/** Ops that add, remove, move or rename rows, columns or sheets (see redact-move-gate.ts). */
const MOVING_OPS = new Set([
  'insert_rows',
  'delete_rows',
  'insert_cols',
  'delete_cols',
  'add_table_row',
  'delete_table_row',
  'add_table_column',
  'delete_table_column',
  'add_sheet',
  'delete_sheet',
  'duplicate_sheet',
  'move_sheet',
  'rename_sheet',
])

/**
 * A WebP drawn again as PNG, as much of the web's pictures are WebP and the xlsx holds PNG, JPEG or
 * GIF. Anything else, and a WebP that cannot be drawn, is returned as it came.
 */
async function webpAsPng(base64: string): Promise<string> {
  try {
    const head = atob(base64.slice(0, 16))
    if (!head.startsWith('RIFF') || head.slice(8, 12) !== 'WEBP') return base64
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }))
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
      const png = await canvas.convertToBlob({ type: 'image/png' })
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(png)
      })
      return url.slice(url.indexOf(',') + 1)
    } finally {
      bitmap.close()
    }
  } catch {
    return base64
  }
}

/**
 * A WebP drawn again as PNG, as much of the web's pictures are WebP and the xlsx holds PNG, JPEG or
 * GIF. Anything else, and a WebP that cannot be drawn, is returned as it came.
 */
async function webpAsPng(base64: string): Promise<string> {
  try {
    const head = atob(base64.slice(0, 16))
    if (!head.startsWith('RIFF') || head.slice(8, 12) !== 'WEBP') return base64
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }))
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
      const png = await canvas.convertToBlob({ type: 'image/png' })
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(png)
      })
      return url.slice(url.indexOf(',') + 1)
    } finally {
      bitmap.close()
    }
  } catch {
    return base64
  }
}

/**
 * Image bytes load BEFORE any drift check and the (synchronous) mutation
 * loop, so a slow disk read can never interleave with edits.
 */
export async function prefetchOpImages(
  ops: readonly (PlannedOp | WorkbookOperation)[],
): Promise<Map<string, LoadedImage>> {
  const imageData = new Map<string, LoadedImage>()
  for (const op of ops) {
    if (op.op !== 'add_image' || imageData.has(op.path)) continue
    let dataUrl: string
    let mediaType: string
    // file:// = a generated image in the local store (fetchImage resolves it); data: = a
    // generated image that holds its own bytes (the desktop's download takes web addresses only)
    if (/^(https?|file):\/\//i.test(op.path) || /^data:image\//i.test(op.path)) {
      const fetched = op.path.startsWith('data:')
        ? { base64: op.path.slice(op.path.indexOf(',') + 1) }
        : await window.desktopApi.fetchImage(op.path)
      if (!fetched) throw new Error(t('appCannotReadImage'))
      const base64 = await webpAsPng(fetched.base64)
      // Trust the bytes, not the Content-Type header the handler echoed
      const sniffed = sniffImageMime(base64)
      if (!sniffed) {
        throw new Error('The downloaded image is not PNG/JPEG/GIF — pick another image URL.')
      }
      dataUrl = `data:${sniffed};base64,${base64}`
      mediaType = sniffed
    } else {
      const image = await window.desktopApi.readLocalImage({ path: op.path })
      dataUrl = `data:${image.mediaType};base64,${image.base64}`
      mediaType = image.mediaType
    }
    const size = await measureImage(dataUrl)
    imageData.set(op.path, { dataUrl, mediaType, ...size })
  }
  return imageData
}

/**
 * The batch waits for each chunk to load; only the chunk's own write is the batch's. Given `left`,
 * the chunks leave out the cells the person typed into meanwhile, and `left` gets their addresses.
 * `ifAllowed` is asked before each chunk and throws when nothing more may be read or written.
 */
function applyRangeInLoadedChunks(
  runtime: UniverRuntime,
  lazyWorkbookRef: Parameters<typeof applyChunksAsLoaded>[1],
  worksheet: UniverWorksheet,
  bounds: IRange,
  applyChunk: (chunk: IRange) => void,
  setMessage: (message: string) => void,
  {
    left,
    ifAllowed,
    ...options
  }: { ifAllowed: () => void; neighborColumns?: boolean; left?: string[] },
): Promise<void> {
  return whileBatchWaits(
    applyChunksAsLoaded(
      runtime,
      lazyWorkbookRef,
      worksheet,
      bounds,
      (chunk) =>
        whileBatchWrites(() => {
          ifAllowed()
          const parts = left ? aroundTyped(worksheet.getSheetId(), chunk, left) : [chunk]
          parts.forEach(applyChunk)
        }),
      setMessage,
      options,
    ),
  )
}

/** Wraps ops the UI built (ribbon, dialogs) into the plan shape the AI path applies. */
export function planFromOps(
  ops: readonly WorkbookOperation[],
  workbook: ActiveWorkbook,
  summary: string,
): ChangePlan {
  return buildLazyChangePlan(
    {
      dslVersion: 1,
      transactionId: `ui-${Date.now().toString(36)}`,
      baseRevision: 0,
      summary,
      operations: [...ops],
    },
    lazyWorkbookCellReader(workbook),
    (id) => {
      const sheet = workbook.getSheetBySheetId(id)
      if (!sheet) throw new Error(`Unknown sheet: ${id}`)
      return sheet.getSheetName()
    },
  )
}

/** Excel-style default name for an inserted sheet: the lowest free SheetN. */
export function nextSheetName(taken: readonly string[]): string {
  const lower = new Set(taken.map((name) => name.toLowerCase()))
  for (let n = 1; ; n += 1) {
    const candidate = `Sheet${n}`
    if (!lower.has(candidate.toLowerCase())) return candidate
  }
}

function planTargetSheets(plan: ChangePlan): Set<string> {
  const sheets = new Set<string>()
  for (const structural of plan.structuralChanges) {
    const op = structural.op as {
      sheetId?: unknown
      targetSheetId?: unknown
      sourceSheetId?: unknown
    }
    if (typeof op.sheetId === 'string') sheets.add(op.sheetId)
    if (typeof op.targetSheetId === 'string') sheets.add(op.targetSheetId)
    if (structural.op.op === 'move_range' && typeof op.sourceSheetId === 'string')
      sheets.add(op.sourceSheetId)
  }
  for (const change of plan.cellChanges) sheets.add(change.sheetId)
  for (const change of plan.formatChanges) sheets.add(change.sheetId)
  return sheets
}

/** The ops of a plan that it writes cell by cell, after all others; the coming names first. */
function cellOps(plan: ChangePlan): WorkbookOperation[] {
  return [
    ...plan.sheetRenames.map(({ sheetId, after }): WorkbookOperation => ({
      op: 'rename_sheet',
      sheetId,
      name: after,
    })),
    ...plan.cellChanges.map(({ sheetId, address, after }): WorkbookOperation =>
      after.formula
        ? { op: 'set_formula', sheetId, address, formula: after.formula }
        : { op: 'set_cell', sheetId, address, value: after.value },
    ),
    ...plan.formatChanges.map(({ sheetId, range, format }): WorkbookOperation => ({
      op: 'format_range',
      sheetId,
      range,
      format,
    })),
  ]
}

/** What points at a row, a column or a table by its place. */
const PLACE_OPS: ReadonlySet<WorkbookOperation['op']> = new Set([
  'insert_rows',
  'delete_rows',
  'insert_cols',
  'delete_cols',
  'set_row_height',
  'set_col_width',
  'set_rows_hidden',
  'set_cols_hidden',
  'add_table',
  'delete_table',
  'add_table_row',
  'delete_table_row',
  'add_table_column',
  'delete_table_column',
])

/**
 * Applies a plan: prechecks, then every operation inside one undo batch —
 * range/structural ops first (so inserts establish the final coordinate
 * space), then cell, format and rename changes.
 */
export function applyChangePlan(
  plan: ChangePlan,
  ctx: OpExecutorContext,
  options: ApplyPlanOptions = {},
): Promise<ApplyOutcome> {
  if (
    options.userFacing &&
    changeRunning() &&
    [...plan.structuralChanges.map((change) => change.op), ...(options.then?.ops ?? [])].some(
      ({ op }) => PLACE_OPS.has(op),
    )
  ) {
    const reason = t('appChangeRunning')
    ctx.setMessage(reason)
    return Promise.resolve({ ok: false, reason })
  }
  // The async prechecks yield — a ribbon click landing during an AI apply must
  // wait its turn.
  // what is typed from now on is newer than this change, also while it waits for its turn
  const watch = watchTyped(ctx.runtime)
  return inBatchTurn(() => applyChangePlanNow(plan, ctx, options, watch)).finally(watch.dispose)
}

async function applyChangePlanNow(
  plan: ChangePlan,
  ctx: OpExecutorContext,
  options: ApplyPlanOptions,
  watch: TypedWatch,
): Promise<ApplyOutcome> {
  const { runtime, workbook, state, lazyWorkbookRef, setMessage, setPendingEdits } = ctx
  const notices: string[] = []
  const opsOf = (planned: ChangePlan) => planned.structuralChanges.map((change) => change.op)
  const precheck = async (planned: ChangePlan): Promise<void> => {
    for (const sheetId of planTargetSheets(planned)) {
      if (!(await ensureSheetFileState(state, sheetId, lazyWorkbookRef))) {
        throw new Error(t('appProtectionNeedsIndexed'))
      }
    }
  }
  const known = options.then?.ops.length ? [...options.then.ops] : opsOf(plan)
  if (
    known.some((op) => op.op === 'move_range') &&
    (known.length !== 1 ||
      plan.cellChanges.length ||
      plan.formatChanges.length ||
      plan.sheetRenames.length)
  ) {
    return {
      ok: false,
      reason: 'move_range must be its own batch so the entire move has one undo step.',
    }
  }
  let imageData: Map<string, LoadedImage>
  let undoBatch: UndoBatch
  try {
    if (workbookStructureLocked(state) && known.some((op) => SHEET_LIFECYCLE_OPS.has(op.op))) {
      throw new Error(t('appWorkbookStructureLocked'))
    }
    imageData = await prefetchOpImages(known)
    await precheck(plan)
    if (plan.sheetRenames.length > 0 || known.some((op) => MOVING_OPS.has(op.op))) {
      const reason = await moveRefusalAfterWait()
      if (reason !== null) return { ok: false, reason }
    }
    const stale = options.verifyBeforeApply?.()
    if (stale) return stale
    undoBatch = beginUndoBatch(runtime, watch)
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : t('appCannotReadImage')
    setMessage(reason)
    return { ok: false, reason }
  }
  /** cells the person typed into while the change waited, which it therefore did not write */
  const left: string[] = []
  /** the ops begun: the one that fails may have written part of itself */
  const ran = new Set<WorkbookOperation['op']>()
  try {
    // Structural and layout changes go through the same facade commands as
    // the ribbon, so BeforeCommandExecute gating and the edit journal apply.
    // Every operation routes to its own sheetId — the active sheet at
    // propose time has no special role.
    const sheetById = (id: string): UniverWorksheet => {
      const found = workbook.getSheetBySheetId(id)
      if (!found) throw new Error(`Unknown sheet: ${id}`)
      return found
    }
    const ifStillHere = () => {
      if (ctx.left?.()) throw new Error(t('appApplyTxFailed'))
    }
    const ifAllowed = (ops: readonly WorkbookOperation[]) => {
      const reason = options.refusal?.(ops)
      if (reason) throw new Error(reason)
    }
    const runPlan = async (plan: ChangePlan) => {
      const plannedOps = opsOf(plan)
      ifAllowed([...plannedOps, ...cellOps(plan)])
      // Range operations execute before cellChanges so structural inserts
      // establish the final coordinate space first. A fill source can itself
      // be one of those pending cell changes (for example CT2="north"
      // followed by fill CT2:CT88588), so make the previewed after-value
      // available before it has landed in Univer or the journal.
      const plannedCellContents = new Map<
        string,
        { value: string | number | boolean | null; formula: string | null }
      >()
      for (const change of plan.cellChanges) {
        const cell = parseRange(change.address)
        if (cell.startRow !== cell.endRow || cell.startColumn !== cell.endColumn) continue
        plannedCellContents.set(`${change.sheetId}:${cell.startRow}:${cell.startColumn}`, {
          value: change.after.value,
          formula: change.after.formula ?? null,
        })
      }
      const run: OpRun = {
        ctx,
        workbook,
        sheetById,
        plannedOps,
        plannedCellContents,
        imageData,
        notices,
        ifStillHere,
        userFacing: options.userFacing ?? false,
        left,
        ifAllowed,
      }
      // Checked for the whole batch BEFORE anything applies — a mid-loop
      // throw would leave earlier ops committed.
      if (
        workbookStructureLocked(state) &&
        plannedOps.some((op) => SHEET_LIFECYCLE_OPS.has(op.op))
      ) {
        throw new Error(t('appWorkbookStructureLocked'))
      }
      for (const op of plannedOps) {
        ifStillHere()
        ifAllowed([op])
        ran.add(op.op)
        await executeOp(op, run)
      }
      ifStillHere()
      setPendingEdits(journalSize(state.editJournal))
      // Grow each target worksheet inside the undo batch before any cellChanges
      // or formatChanges getRange call so writes past the initial 1000×26 grid
      // succeed and share the batch's single undo entry.
      const neededBySheet = new Map<string, { rowCount: number; columnCount: number }>()
      const recordNeeded = (sheetId: string, rowCount: number, columnCount: number) => {
        const prev = neededBySheet.get(sheetId)
        if (prev) {
          prev.rowCount = Math.max(prev.rowCount, rowCount)
          prev.columnCount = Math.max(prev.columnCount, columnCount)
        } else {
          neededBySheet.set(sheetId, { rowCount, columnCount })
        }
      }
      for (const change of plan.cellChanges) {
        const bounds = parseRange(change.address)
        recordNeeded(change.sheetId, bounds.endRow + 1, bounds.endColumn + 1)
      }
      for (const formatChange of plan.formatChanges) {
        const bounds = parseRange(formatChange.range)
        recordNeeded(formatChange.sheetId, bounds.endRow + 1, bounds.endColumn + 1)
      }
      for (const [sheetId, needed] of neededBySheet) {
        growSheetToFit(runtime, sheetById(sheetId), needed)
      }
      // Streaming mode: formulas in this batch may reference file cells the
      // engine does not hold — load & pin them first so the formulas compute
      // correctly and survive eviction (propose checked the session budget).
      if (!state.formulaMode) {
        const streamedNeeds = new Map<string, Set<number>>()
        let refSheets: StreamedRefSheet[] | undefined
        for (const change of plan.cellChanges) {
          if (!change.after.formula) continue
          refSheets ??= streamedRefSheetList(state, workbook)
          collectStreamedFormulaPrecedents(
            change.after.formula,
            change.sheetId,
            refSheets,
            streamedNeeds,
            state.closure.pinned,
          )
        }
        if (
          streamedNeeds.size > 0 &&
          !(await whileBatchWaits(pinStreamedPrecedents(runtime, lazyWorkbookRef, streamedNeeds)))
        ) {
          throw new Error(
            'The cells referenced by the formulas could not be loaded from the streamed workbook — ' +
              'the formulas were not written; retry in a moment.',
          )
        }
      }
      ifStillHere()
      ifAllowed(cellOps(plan))
      for (const change of plan.cellChanges) {
        const at = parseRange(change.address)
        if (undoBatch.typed.has(`${change.sheetId}:${at.startRow}:${at.startColumn}`)) {
          left.push(change.address)
          continue
        }
        const range = sheetById(change.sheetId).getRange(change.address)
        if (change.after.formula) range.setFormula(change.after.formula)
        else if (change.after.value === null) range.clearContent()
        else {
          // Explicit f/si null mirrors the cell editor: overwriting a formula
          // cell with a value must clear the formula (in Univer and journal).
          // A rich-text target also needs p cleared, or setValues merges and
          // the old document keeps rendering over the new value.
          const wasRich = range.getCellDatas()[0]?.[0]?.p != null
          range.setValues([
            wasRich
              ? [{ v: change.after.value, f: null, si: null, p: null }]
              : [{ v: change.after.value, f: null, si: null }],
          ])
        }
        ran.add('set_cell')
      }
      // Same facade setters as the ribbon, so the edit journal records them
      // (indent included — it lands as a pd patch in set-range-values).
      for (const formatChange of plan.formatChanges) {
        applyFormatPatchToRange(
          sheetById(formatChange.sheetId).getRange(formatChange.range),
          formatChange.format,
        )
        ran.add('format_range')
      }
      for (const rename of plan.sheetRenames) {
        sheetById(rename.sheetId).setName(rename.after)
        ran.add('rename_sheet')
      }
    }
    await runPlan(plan)
    for (const next of options.then?.plans ?? []) {
      ifStillHere()
      const later = next()
      await whileBatchWaits(precheck(later))
      await runPlan(later)
    }
    if (options.successMessage !== null) {
      setMessage(options.successMessage ?? t('appAppliedJournaled'))
    }
    if (undoBatch.dropped) notices.push('this change is too large for the undo history')
    if (left.length > 0) {
      const more = left.length > LEFT_NAMED ? ` and ${left.length - LEFT_NAMED} more` : ''
      notices.push(
        `not written, because the person typed there while this ran: ${left.slice(0, LEFT_NAMED).join(', ')}${more}`,
      )
    }
    const undoEntry = provenUndo(undoBatch, ran)
    return {
      ok: true,
      ...(notices.length > 0 ? { notices } : {}),
      ...(undoEntry ? { undoEntry } : {}),
    }
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : t('appApplyTxFailed')
    setMessage(reason)
    if (!undoBatch.wrote) return { ok: false, reason }
    const undoEntry = provenUndo(undoBatch, ran)
    return { ok: false, reason, partiallyApplied: true, ...(undoEntry ? { undoEntry } : {}) }
  } finally {
    undoBatch.settle()
  }
}

/** Sheet row, 0-based, of a data row of a table added this session. */
function sessionTableRow(
  state: LazyWorkbookState,
  sheetId: string,
  tableName: string,
  row: number,
): number {
  const table = state.editJournal.tableAdds.find(
    (add) => add.sheetId === sheetId && add.name.toLowerCase() === tableName.toLowerCase(),
  )
  if (!table) throw new Error(`Table "${tableName}" not found in session journal.`)
  return tableAddDataRows(table).start + row - 1
}

/** how many of the cells left to the person a notice names */
const LEFT_NAMED = 10

/** The rectangles left of `area` without the cells the person typed into while the change waited. */
function aroundTyped(sheetId: string, area: IRange, left: string[] = []): IRange[] {
  const kept = new Map<number, number[]>()
  const prefix = `${sheetId}:`
  for (const key of openUndoBatch()?.typed.keys() ?? []) {
    if (!key.startsWith(prefix)) continue
    const [row, column] = key.slice(prefix.length).split(':').map(Number) as [number, number]
    if (row < area.startRow || row > area.endRow) continue
    if (column < area.startColumn || column > area.endColumn) continue
    left.push(formatAddress(row, column))
    const columns = kept.get(row)
    if (columns) columns.push(column)
    else kept.set(row, [column])
  }
  if (kept.size === 0) return [area]
  const parts: IRange[] = []
  const add = (part: Partial<IRange>): void => {
    const rect = { ...area, ...part }
    if (rect.startRow <= rect.endRow && rect.startColumn <= rect.endColumn) parts.push(rect)
  }
  const rows = [...kept].sort(([a], [b]) => a - b)
  rows.forEach(([, columns]) => columns.sort((a, b) => a - b))
  let next = area.startRow
  for (let at = 0; at < rows.length;) {
    const [startRow, columns] = rows[at]!
    let endRow = startRow
    // a block that was pasted: its rows go together
    for (at += 1; rows[at]?.[0] === endRow + 1; at += 1, endRow += 1) {
      if (rows[at]![1].join() !== columns.join()) break
    }
    add({ startRow: next, endRow: startRow - 1 })
    let startColumn = area.startColumn
    for (const column of columns) {
      add({ startRow, endRow, startColumn, endColumn: column - 1 })
      startColumn = column + 1
    }
    add({ startRow, endRow, startColumn })
    next = endRow + 1
  }
  add({ startRow: next })
  return parts
}

/** One structural / layout / range-level op against the live workbook. */
async function executeOp(op: PlannedOp, run: OpRun): Promise<void> {
  const { ctx, workbook, sheetById, plannedCellContents, imageData, notices } = run
  const { runtime, state, lazyWorkbookRef, setMessage, setPendingEdits } = ctx
  const ifAllowed = () => run.ifAllowed([op])
  /** Asks for `area` as if each formula that is moved there were written by itself. Not for a
   * large one: that would ask cell by cell at every part. */
  const ifFormulasAllowed = (
    sheetId: string,
    area: IRange,
    formulaAt: (row: number, column: number) => string | null,
  ): void => {
    ifAllowed()
    const rows = area.endRow - area.startRow + 1
    if (rows * (area.endColumn - area.startColumn + 1) > MAX_EXPANDED_CELL_OPS) return
    const moved: WorkbookOperation[] = []
    for (let row = area.startRow; row <= area.endRow; row += 1)
      for (let column = area.startColumn; column <= area.endColumn; column += 1) {
        const formula = formulaAt(row, column)
        if (formula)
          moved.push({ op: 'set_formula', sheetId, address: formatAddress(row, column), formula })
      }
    run.ifAllowed(moved)
  }
  // BeforeCommandExecute gates cancel commands silently; re-check them
  // here so a gated op fails loud instead of reporting success.
  const gate = lazyGateFailure(state, op)
  if (gate) throw new Error(run.userFacing && gate.messageKey ? t(gate.messageKey) : gate.reason)
  growForPlannedOp(runtime, sheetById, op)
  if (op.op === 'insert_rows') sheetById(op.sheetId).insertRowsBefore(op.row - 1, op.count)
  else if (op.op === 'delete_rows' || op.op === 'delete_table_row') {
    const sheet = sheetById(op.sheetId)
    const start =
      op.op === 'delete_rows'
        ? op.row - 1
        : sessionTableRow(state, op.sheetId, op.tableName, op.row)
    const count = op.count ?? 1
    const plan = planSheetRowDelete(state, sheet, { start, end: start + count - 1 })
    if (plan.kind === 'plain') sheet.deleteRows(start, count)
    else {
      const refusal =
        plan.kind === 'refuse' ? plan.messageKey : await deletePlannedRows(ctx, sheet, plan)
      if (refusal !== null) throw new Error(t(refusal))
    }
  } else if (op.op === 'insert_cols')
    sheetById(op.sheetId).insertColumnsBefore(columnIndex(op.column), op.count)
  else if (op.op === 'delete_cols')
    sheetById(op.sheetId).deleteColumns(columnIndex(op.column), op.count)
  else if (op.op === 'add_sheet') {
    // A UI caller picks its SheetN before the queue turn; re-derive against
    // the live list so two quick clicks cannot collide.
    const taken = workbook.getSheets().map((sheet) => sheet.getSheetName())
    const name =
      run.userFacing && taken.some((existing) => existing.toLowerCase() === op.name.toLowerCase())
        ? nextSheetName(taken)
        : op.name
    workbook.insertSheet(
      name,
      op.rows !== undefined || op.columns !== undefined
        ? {
            sheet: {
              ...(op.rows !== undefined ? { rowCount: op.rows } : {}),
              ...(op.columns !== undefined ? { columnCount: op.columns } : {}),
            },
          }
        : undefined,
    )
  } else if (op.op === 'delete_sheet') workbook.deleteSheet(op.sheetId)
  else if (op.op === 'merge_cells') {
    const bounds = parseRange(op.range)
    if (bounds.startRow !== bounds.endRow || bounds.startColumn !== bounds.endColumn) {
      sheetById(op.sheetId)
        .getRange(op.range)
        .merge(run.userFacing ? { isForceMerge: true } : undefined)
    }
  } else if (op.op === 'unmerge_cells') sheetById(op.sheetId).getRange(op.range).breakApart()
  else if (op.op === 'set_row_height') {
    sheetById(op.sheetId).setRowHeights(
      op.row - 1,
      op.count,
      Math.round((op.heightPoints * 96) / 72),
    )
  } else if (op.op === 'set_col_width') {
    sheetById(op.sheetId).setColumnWidths(columnIndex(op.column), op.count, Math.round(op.widthPx))
  } else if (op.op === 'set_rows_hidden') {
    if (op.hidden) sheetById(op.sheetId).hideRows(op.row - 1, op.count)
    else sheetById(op.sheetId).showRows(op.row - 1, op.count)
  } else if (op.op === 'set_cols_hidden') {
    if (op.hidden) sheetById(op.sheetId).hideColumns(columnIndex(op.column), op.count)
    else sheetById(op.sheetId).showColumns(columnIndex(op.column), op.count)
  } else if (op.op === 'duplicate_sheet') {
    if (!workbook) throw new Error(t('appNoWorkbookOpen'))
    const copy = workbook.duplicateSheet(sheetById(op.sheetId))
    if (op.name) copy.setName(op.name)
  } else if (op.op === 'set_sheet_hidden') {
    if (op.hidden) sheetById(op.sheetId).hideSheet()
    else if (isVeryHiddenSheet(lazyWorkbookRef.current?.file, op.sheetId)) {
      throw new Error(`Sheet ${op.sheetId} is veryHidden and cannot be unhidden.`)
    } else sheetById(op.sheetId).showSheet()
  } else if (op.op === 'move_sheet') {
    if (!workbook) throw new Error(t('appNoWorkbookOpen'))
    workbook.moveSheet(sheetById(op.sheetId), op.position - 1)
  } else if (op.op === 'add_sparkline') {
    const target = workbook?.getSheetBySheetId(op.sheetId)
    if (!target) throw new Error(`Unknown sheet: ${op.sheetId}`)
    const bounds = parseRange(op.dataRange)
    const rows = Math.min(bounds.endRow - bounds.startRow + 1, 200)
    const base =
      op.targetCell === undefined
        ? { row: bounds.startRow, column: bounds.endColumn + 1 }
        : parseAddress(op.targetCell)
    if (base.column >= MAX_GRID_COLUMNS || base.row + rows > MAX_GRID_ROWS) {
      throw new Error(t('appSparklineOutsideGrid'))
    }
    const sheetName = target.getSheetName()
    const cells = Array.from({ length: rows }, (_, offset) => ({
      cell: `${columnLabel(base.column)}${base.row + offset + 1}`,
      sourceRef: absRangeRef(
        sheetName,
        `${columnLabel(bounds.startColumn)}${bounds.startRow + offset + 1}` +
          `:${columnLabel(bounds.endColumn)}${bounds.startRow + offset + 1}`,
      ),
    }))
    recordSparklineAdd(state.editJournal, {
      id: `sparkline-${Date.now().toString(36)}-${state.editJournal.sparklineAdds.length + 1}`,
      sheetId: op.sheetId,
      type: op.type,
      ...(op.color === undefined ? {} : { color: op.color }),
      cells,
    })
    setPendingEdits(journalSize(state.editJournal))
    queueSparklineInstall(
      runtime,
      lazyWorkbookRef,
      ctx.sparklineDisposablesRef,
      ctx.sparklineTimerRef,
    )
  } else if (op.op === 'delete_visual') {
    const visual = [...state.file.visuals, ...state.editJournal.visualAdds].find(
      (candidate) => candidate.id === op.visualId || candidate.chartPath === op.visualId,
    )
    if (!visual) throw new Error(`Unknown visual: ${op.visualId}`)
    ctx.shapeEditRef.current(visual.id, { remove: true })
  } else if (op.op === 'delete_table') {
    if (!removeTableAdd(state.editJournal, op.sheetId, op.tableName)) {
      throw new Error(t('appTableNotDeletable', { name: op.tableName }))
    }
    setPendingEdits(journalSize(state.editJournal))
  } else if (op.op === 'add_chart') {
    await insertAiChartVisual(ctx.visualContext(), runtime, state, op, run.ifStillHere)
  } else if (op.op === 'add_shape') {
    insertAiShapeVisual(ctx.visualContext(), runtime, state, op)
  } else if (op.op === 'edit_shape') {
    applyAiShapeEdit(ctx.visualContext(), runtime, state, op)
  } else if (op.op === 'add_image') {
    const image = imageData.get(op.path)
    if (!image) throw new Error(t('appImageNotLoaded', { path: op.path }))
    insertAiImageVisual(ctx.visualContext(), runtime, state, op, image)
  } else if (op.op === 'add_table') {
    applyAiTableAdd(runtime, state, op)
  } else if (op.op === 'add_table_row') {
    applyAiTableRowAdd(runtime, state, op)
  } else if (op.op === 'add_table_column') {
    applyAiTableColumnAdd(runtime, state, op)
  } else if (op.op === 'delete_table_column') {
    applyAiTableColumnDelete(runtime, state, op)
  } else if (op.op === 'add_pivot') {
    applyAiPivotAdd(runtime, state, op)
  } else if (op.op === 'set_hyperlink') {
    applyAiHyperlink(state, sheetById(op.sheetId), op)
  } else if (op.op === 'protect_sheet') {
    const guard = protectSheetGuard(state, op.sheetId, op.protected, op.password !== undefined)
    if (guard) throw new Error(guard)
    const current = effectiveSheetProtection(state, op.sheetId)
    if (!op.protected && current?.hasPassword) {
      // A stale sidecar may report a password without its hash: fail closed.
      if (!current.password) throw new Error(t('appProtectedWithPassword'))
      if (!(await whileBatchWaits(verifySheetPassword(op.password ?? '', current.password)))) {
        throw new Error(t('appProtectionWrongPassword'))
      }
    }
    // Re-protecting an already protected sheet keeps its password unless a
    // new one is given; only a verified unprotect clears it.
    const password = !op.protected
      ? null
      : op.password
        ? await whileBatchWaits(hashSheetPassword(op.password))
        : current?.protected
          ? current.password
          : null
    recordSheetProtection(
      state.editJournal,
      op.sheetId,
      {
        protected: op.protected,
        hasPassword: password !== null,
        allow: mergeSheetProtectionAllow(op.allow),
        password,
      },
      state.sheetProtections.get(op.sheetId),
    )
  } else if (op.op === 'set_filter') {
    const target = sheetById(op.sheetId)
    if (filterCrossesTable(tablesOnScreen(state, op.sheetId), parseRange(op.range))) {
      throw new Error(t('appTableFilterRange'))
    }
    const existing = target.getFilter()
    if (existing) {
      existing.remove()
      // The remove command can be cancelled by an edit gate.
      if (target.getFilter()) throw new Error(t('appAutoFilterRemoveFailed'))
    }
    if (!target.getRange(op.range).createFilter()) {
      throw new Error(t('appAutoFilterCreateFailed'))
    }
  } else if (op.op === 'clear_filter') {
    const target = sheetById(op.sheetId)
    target.getFilter()?.remove()
    if (target.getFilter()) {
      throw new Error(t('appAutoFilterRemoveFailed'))
    }
  } else if (op.op === 'set_filter_criteria') {
    applyFilterCriteria(
      sheetById(op.sheetId),
      op.column,
      op.values === null ? null : { values: op.values },
    )
  } else if (op.op === 'add_conditional_format') {
    applyAiConditionalFormat(sheetById(op.sheetId), op)
  } else if (op.op === 'clear_conditional_formats') {
    const target = sheetById(op.sheetId)
    for (const rule of target.getConditionalFormattingRules()) {
      if (rule.cfId) target.deleteConditionalFormattingRule(rule.cfId)
    }
  } else if (op.op === 'set_data_validation') {
    applyAiDataValidation(runtime, sheetById(op.sheetId), op)
  } else if (op.op === 'add_defined_name') {
    if (!workbook) throw new Error(t('appNoWorkbookOpen'))
    workbook.insertDefinedName(op.name, op.ref)
  } else if (op.op === 'delete_defined_name') {
    if (!workbook) throw new Error(t('appNoWorkbookOpen'))
    workbook.deleteDefinedName(op.name)
  } else if (op.op === 'set_page_setup') {
    sheetById(op.sheetId)
    const prior = state.editJournal.pageSetup.get(op.sheetId) ?? {}
    const patch: PageSetupJournalState = {}
    if (op.orientation !== undefined) patch.orientation = op.orientation
    if (op.paperSize !== undefined) patch.paperSize = op.paperSize
    if (op.margins !== undefined) patch.margins = op.margins
    if (op.printGridlines !== undefined) patch.printGridlines = op.printGridlines
    if (op.printHeadings !== undefined) patch.printHeadings = op.printHeadings
    if (op.printArea !== undefined) patch.printArea = op.printArea
    if (op.printTitles !== undefined) patch.printTitles = op.printTitles
    if (op.header !== undefined) patch.header = headerFooterParts(op.header)
    if (op.footer !== undefined) patch.footer = headerFooterParts(op.footer)
    if (op.rowBreaks !== undefined) patch.rowBreaks = op.rowBreaks
    if (op.colBreaks !== undefined) patch.colBreaks = op.colBreaks
    // Scale and fit-to-page are exclusive; whichever the op sets wins,
    // and a fit on one axis keeps the other axis' prior value.
    if (op.scale !== undefined) {
      patch.scale = op.scale
      patch.fitToPage = false
    } else if (op.fitToWidth !== undefined || op.fitToHeight !== undefined) {
      patch.fitToWidth = op.fitToWidth ?? prior.fitToWidth ?? 0
      patch.fitToHeight = op.fitToHeight ?? prior.fitToHeight ?? 0
      patch.fitToPage = patch.fitToWidth > 0 || patch.fitToHeight > 0
    }
    recordPageSetup(state.editJournal, op.sheetId, patch)
  } else if (op.op === 'set_freeze') {
    // Journaled by the set-frozen mutation listener.
    const target = sheetById(op.sheetId)
    if (op.rows === 0 && op.columns === 0) {
      target.cancelFreeze()
    } else {
      target.setFreeze({
        startRow: op.rows > 0 ? op.rows : -1,
        startColumn: op.columns > 0 ? op.columns : -1,
        xSplit: op.columns,
        ySplit: op.rows,
      })
    }
  } else if (op.op === 'refresh_pivot') {
    refreshPivotTables(ctx.pivotContext(), op.sheetId)
  } else if (op.op === 'clear_range') {
    // Range-level clear (>2000 cells). On streamed workbooks each chunk
    // is loaded first so the clear lands on real cells and the edit
    // journal records it; preloaded workbooks clear in one command.
    const targetSheet = sheetById(op.sheetId)
    await applyRangeInLoadedChunks(
      runtime,
      lazyWorkbookRef,
      targetSheet,
      parseRange(op.range),
      (chunk) => {
        targetSheet
          .getRange(
            chunk.startRow,
            chunk.startColumn,
            chunk.endRow - chunk.startRow + 1,
            chunk.endColumn - chunk.startColumn + 1,
          )
          .clearContent()
      },
      setMessage,
      // Clearing writes no formulas; neighbor columns are irrelevant.
      { ifAllowed, neighborColumns: false, left: run.left },
    )
  } else if (op.op === 'fill_range') {
    // Fill/copy: tile the source block across the target with bulk
    // setValues (chunked on streamed workbooks). Relative formula
    // references shift per copy, exactly like Excel's fill handle;
    // validation (geometry, source loaded, cost) ran at propose time.
    const targetSheet = sheetById(op.sheetId)
    const sourceSheet = sheetById(op.sourceSheetId ?? op.sheetId)
    const src = parseRange(op.source)
    const dst = parseRange(op.target)
    const sourceRows = src.endRow - src.startRow + 1
    const sourceColumns = src.endColumn - src.startColumn + 1
    type FillSourceCell = {
      value: string | number | boolean | null
      formula: string | null
      t: number | null
      s: Record<string, unknown> | null
    }
    // Source contents are captured up front: chunk loading evicts the
    // current window, so later reads from the grid could see blanks.
    const lazyState = lazyWorkbookRef.current
    const sourceSheetId = op.sourceSheetId ?? op.sheetId
    // Raw model values and resolved styles, like copy_range: the view
    // model's getValue() returns display text for dates/formatted
    // numbers, and style-pool id strings save without their format.
    const fillStyles = runtime.univerAPI.getActiveWorkbook()?.getWorkbook().getStyles()
    const sourceCells: FillSourceCell[][] = []
    for (let row = 0; row < sourceRows; row += 1) {
      const rowCells: FillSourceCell[] = []
      for (let column = 0; column < sourceColumns; column += 1) {
        const sourceRow = src.startRow + row
        const sourceColumn = src.startColumn + column
        const cell = sourceSheet.getRange(formatAddress(sourceRow, sourceColumn))
        const plannedCell = plannedCellContents.get(`${sourceSheetId}:${sourceRow}:${sourceColumn}`)
        const journalCell = lazyState
          ? journalCellContentAt(lazyState.editJournal, sourceSheetId, sourceRow, sourceColumn)
          : { found: false as const }
        const raw = cell.getCellDatas()[0]?.[0]
        const style = raw?.s ? (fillStyles?.getStyleByCell(raw) ?? null) : null
        rowCells.push({
          value:
            plannedCell !== undefined
              ? plannedCell.value
              : journalCell.found
                ? journalCell.value
                : ((plainCellValue(raw?.v, raw?.t) ??
                    cell.getValue() ??
                    null) as FillSourceCell['value']),
          formula:
            plannedCell !== undefined
              ? plannedCell.formula
              : journalCell.found
                ? journalCell.formula
                : cell.getFormula() || null,
          // Overlays supply value/formula (grid may lag the journal),
          // but the resident grid cell still holds the latest applied
          // style — session-formatted sources must not go out bare.
          t: raw?.t ?? null,
          s: style ? (style as Record<string, unknown>) : null,
        })
      }
      sourceCells.push(rowCells)
    }
    type FillMatrixCell = {
      v: string | number | boolean | null
      f: string | null
      si: null
      t?: number
      s?: Record<string, unknown>
    }
    // Constant fills skip neighbor-column loads entirely: a target in a
    // freshly inserted column is then journal-owned and applies without
    // waiting for background indexing. Formula fills still need real
    // neighbor values to compute against.
    const fillWritesFormulas = sourceCells.some((row) => row.some((cell) => cell.formula !== null))
    // The journal fast path records a bare value — a styled source
    // (e.g. a date) would save without its number format, showing raw
    // serials. Those fills take the chunked path, which carries t/s.
    const fillCarriesStyle = sourceCells[0]?.[0]?.s != null
    if (
      lazyState &&
      !fillWritesFormulas &&
      !fillCarriesStyle &&
      // the fast path fills the whole area, and again on redo
      aroundTyped(op.sheetId, dst)[0] === dst &&
      sourceRows === 1 &&
      sourceColumns === 1
    ) {
      const { fill, purgedCells } = recordBulkConstantFill(lazyState.editJournal, {
        sheetId: op.sheetId,
        startRow: dst.startRow,
        endRow: dst.endRow,
        startColumn: dst.startColumn,
        endColumn: dst.endColumn,
        value: sourceCells[0]?.[0]?.value ?? null,
      })
      const targetIsInsertedThisSession =
        run.plannedOps.some((plannedOp) => {
          if (plannedOp.op !== 'insert_cols' || plannedOp.sheetId !== op.sheetId) return false
          const index = columnIndex(plannedOp.column)
          return dst.startColumn >= index && dst.endColumn < index + plannedOp.count
        }) ||
        (lazyState.editJournal.structuralOps.get(op.sheetId) ?? []).some(
          (structuralOp) =>
            structuralOp.kind === 'insert-cols' &&
            dst.startColumn >= structuralOp.index &&
            dst.endColumn < structuralOp.index + structuralOp.count,
        )
      const refresh = (direction: 'apply' | 'undo' = 'apply') => {
        const current = lazyWorkbookRef.current
        if (!current) return
        setPendingEdits(journalSize(current.editJournal))
        const active = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()
        if (active?.getSheetId() !== op.sheetId) return
        const paintCells = (
          startRow: number,
          endRow: number,
          startColumn: number,
          endColumn: number,
        ) => {
          const value = direction === 'undo' ? null : fill.value
          const matrix = Array.from({ length: endRow - startRow + 1 }, () =>
            Array.from({ length: endColumn - startColumn + 1 }, () => ({
              v: value,
              f: null,
              si: null,
            })),
          )
          journalSuppression.active = true
          try {
            active
              .getRange(startRow, startColumn, endRow - startRow + 1, endColumn - startColumn + 1)
              .setValues(matrix)
            // Undo may have reinstated purged pre-fill entries (a
            // clear, a copy — possibly formulas or rich text); replay
            // them with the same overlay full reloads use.
            if (direction === 'undo') {
              applyJournalOverlay(active, current.editJournal, {
                startRow,
                endRow,
                startColumn,
                endColumn,
              })
            }
          } finally {
            journalSuppression.active = false
          }
        }
        if (targetIsInsertedThisSession) {
          // The inserted column has no underlying file cells to restore.
          // Update only the resident intersection; evicting the whole
          // viewport made unrelated A:J data flash blank while a CT fill
          // reloaded asynchronously.
          const loaded = current.loadedRanges.get(op.sheetId)
          if (!loaded) return
          const startRow = Math.max(loaded.startRow, fill.startRow)
          const endRow = Math.min(loaded.endRow, fill.endRow)
          const startColumn = Math.max(loaded.startColumn, fill.startColumn)
          const endColumn = Math.min(loaded.endColumn, fill.endColumn, active.getMaxColumns() - 1)
          if (startRow > endRow || startColumn > endColumn) return
          paintCells(startRow, endRow, startColumn, endColumn)
          return
        }
        // Columns the grid grew to past the file extent (this batch or an
        // earlier scroll) are journal-owned like inserted columns: the
        // reload's window is clamped to the file's screen extent and the
        // journal overlay never reaches them, so a fill landing there would
        // show blank until save/reopen. Paint them directly, then let the
        // evict + reload repaint the file-backed part of the range.
        const extentColumns = lazySheetScreenExtent(current, op.sheetId)?.columns
        const grownStartColumn = Math.max(fill.startColumn, extentColumns ?? fill.endColumn + 1)
        const grownEndColumn = Math.min(fill.endColumn, active.getMaxColumns() - 1)
        if (grownStartColumn <= grownEndColumn && fill.startRow <= fill.endRow) {
          paintCells(fill.startRow, fill.endRow, grownStartColumn, grownEndColumn)
        }
        current.loadedRanges.delete(op.sheetId)
        void loadVisibleRange(runtime, lazyWorkbookRef, active, setMessage)
      }
      if (targetIsInsertedThisSession) {
        pushBulkFillUndo(
          runtime,
          fill,
          purgedCells,
          ({ fill: carriedFill, purgedCells: carriedPurged, direction }) => {
            const current = lazyWorkbookRef.current
            if (!current) return false
            if (direction === 'undo') {
              removeBulkConstantFill(current.editJournal, carriedFill)
              restoreJournalCells(current.editJournal, carriedFill.sheetId, carriedPurged)
            } else {
              recordBulkConstantFill(current.editJournal, carriedFill)
            }
            refresh(direction === 'undo' ? 'undo' : 'apply')
            return true
          },
        )
      } else {
        // Existing columns need their prior values to undo. Keep the
        // in-session closure path; undo-carry intentionally truncates it
        // at Save rather than pretending the old values are recoverable.
        pushVisualUndo(runtime, {
          undo: () => {
            removeBulkConstantFill(lazyState.editJournal, fill)
            restoreJournalCells(lazyState.editJournal, fill.sheetId, purgedCells)
            refresh('undo')
          },
          redo: () => {
            recordBulkConstantFill(lazyState.editJournal, fill)
            refresh()
          },
        })
      }
      ctx.queueChartDataSync(op.sheetId, dst)
      refresh()
      return
    }
    const fillSourceAt = (row: number, column: number) =>
      sourceCells[(row - dst.startRow) % sourceRows]?.[(column - dst.startColumn) % sourceColumns]
    const fillFormulaAt = (row: number, column: number): string | null => {
      const formula = fillSourceAt(row, column)?.formula
      if (!formula) return null
      const rowDelta = row - (src.startRow + ((row - dst.startRow) % sourceRows))
      const columnDelta = column - (src.startColumn + ((column - dst.startColumn) % sourceColumns))
      return offsetFormulaRefs(formula, rowDelta, columnDelta)
    }
    await applyRangeInLoadedChunks(
      runtime,
      lazyWorkbookRef,
      targetSheet,
      dst,
      (chunk) => {
        const matrix: FillMatrixCell[][] = []
        for (let row = chunk.startRow; row <= chunk.endRow; row += 1) {
          const matrixRow: FillMatrixCell[] = []
          for (let column = chunk.startColumn; column <= chunk.endColumn; column += 1) {
            const source = fillSourceAt(row, column)
            if (source?.formula) {
              matrixRow.push({
                v: null,
                f: fillFormulaAt(row, column),
                si: null,
                ...(source.s ? { s: source.s } : {}),
              })
            } else {
              matrixRow.push({
                v: source?.value ?? null,
                f: null,
                si: null,
                ...(source?.t != null ? { t: source.t } : {}),
                ...(source?.s ? { s: source.s } : {}),
              })
            }
          }
          matrix.push(matrixRow)
        }
        targetSheet
          .getRange(
            chunk.startRow,
            chunk.startColumn,
            chunk.endRow - chunk.startRow + 1,
            chunk.endColumn - chunk.startColumn + 1,
          )
          .setValues(matrix)
      },
      setMessage,
      {
        ifAllowed: () => ifFormulasAllowed(op.sheetId, dst, fillFormulaAt),
        neighborColumns: fillWritesFormulas,
        left: run.left,
      },
    )
  } else if (op.op === 'move_range') {
    await moveRange(runtime, state, op, ctx.getRedactions?.() ?? null)
  } else if (op.op === 'copy_range') {
    // Copy one block once: the source is read chunk by chunk (loading
    // streamed regions first, so cached file values are real), then the
    // target is written the same way. Relative formula references shift
    // by the block offset, exactly like Excel paste; geometry/overlap
    // were validated at propose time, so read-then-write is safe.
    const targetSheet = sheetById(op.sheetId)
    const sourceSheet = sheetById(op.sourceSheetId ?? op.sheetId)
    const src = parseRange(op.source)
    const dst = copyTargetBounds(op)
    const rowDelta = dst.startRow - src.startRow
    const columnDelta = dst.startColumn - src.startColumn
    // v/t/s come from the raw cell model: getValues() reads the view
    // model, where the numfmt interceptor has already replaced dates
    // and formatted numbers with their display strings — copying that
    // turns a date serial into text. The display string is still kept,
    // but only for filter matching (its long-standing semantics).
    type CopyCell = {
      v: string | number | boolean | null
      t: number | null
      s: Record<string, unknown> | null
      display: string | number | boolean | null
      f: string | null
    }
    // Styles resolve to objects up front: the edit journal ignores
    // style-pool id strings, so ids would save without their number
    // format.
    const workbookStyles = runtime.univerAPI.getActiveWorkbook()?.getWorkbook().getStyles()
    const sourceCells: CopyCell[][] = []
    // Streamed unfiltered copies read the sidecar payload directly —
    // installing every source chunk into the grid and reading it back
    // dominated bulk-copy time and transient memory. Filter matching
    // needs the grid's display text, so filtered copies keep the grid
    // path; so does full-load mode (already resident, no load cost).
    const directSource =
      op.filterColumn === undefined &&
      lazyWorkbookRef.current &&
      !lazyWorkbookRef.current.formulaMode
        ? await whileBatchWaits(
            readCopySourceDirect(lazyWorkbookRef, op.sourceSheetId ?? op.sheetId, src, setMessage),
          )
        : null
    run.ifStillHere()
    if (directSource) {
      for (let row = 0; row < directSource.length; row += 1) {
        const rowIn = directSource[row]
        if (!rowIn) continue
        sourceCells[row] = rowIn.map((cell) => ({
          v: cell.v,
          t: cell.t,
          s: cell.s,
          display: cell.v,
          f: cell.f,
        }))
      }
    }
    if (!directSource)
      await applyRangeInLoadedChunks(
        runtime,
        lazyWorkbookRef,
        sourceSheet,
        src,
        (chunk) => {
          const chunkRange = sourceSheet.getRange(
            chunk.startRow,
            chunk.startColumn,
            chunk.endRow - chunk.startRow + 1,
            chunk.endColumn - chunk.startColumn + 1,
          )
          const values = chunkRange.getValues() as (string | number | boolean | null)[][]
          const rawCells = chunkRange.getCellDatas()
          const formulas = chunkRange.getFormulas()
          for (let row = chunk.startRow; row <= chunk.endRow; row += 1) {
            const rowCells: CopyCell[] = []
            for (let column = chunk.startColumn; column <= chunk.endColumn; column += 1) {
              const display = values[row - chunk.startRow]?.[column - chunk.startColumn] ?? null
              const raw = rawCells[row - chunk.startRow]?.[column - chunk.startColumn]
              const style = raw?.s ? (workbookStyles?.getStyleByCell(raw) ?? null) : null
              rowCells.push({
                // rich-text cells have no plain v anywhere (display
                // included); degrade to their dataStream text
                v: (raw?.v as CopyCell['v']) ?? richCellText(raw) ?? display,
                t: raw?.t ?? null,
                s: style ? (style as Record<string, unknown>) : null,
                display,
                f: formulas[row - chunk.startRow]?.[column - chunk.startColumn] || null,
              })
            }
            sourceCells[row - src.startRow] = rowCells
          }
        },
        setMessage,
        // Reading source values/formula text never needs neighbor columns.
        { ifAllowed, neighborColumns: false },
      )
    // A filtered copy keeps only the matching source rows, compacted at
    // the target, as static values (per-row formula reference shifts
    // would be irregular under compaction, and extraction wants data).
    const filtered = op.filterColumn !== undefined
    const sourceRows = filteredCopySourceRows(op, (row, column) => {
      const cell = sourceCells[row - src.startRow]?.[column - src.startColumn]
      return matchableCellText(cell?.display ?? null)
    })
    if (sourceRows === null) {
      throw new Error(
        `copy_range filter matched no source rows — no ${op.filterColumn} cell in ${op.source} equals ` +
          `${(op.filterValues ?? []).join(', ')} (matching is trimmed and case-insensitive). ` +
          'Read the column to check the actual values.',
      )
    }
    const writeBounds = filtered
      ? { ...dst, endRow: dst.startRow + sourceRows.length - 1 }
      : { ...dst }
    if (filtered && writeBounds.endRow >= MAX_GRID_ROWS) {
      throw new Error(
        `copy_range filter matched ${sourceRows.length} rows, which would reach row ${writeBounds.endRow + 1} ` +
          `beyond the sheet grid limit (${MAX_GRID_ROWS} rows).`,
      )
    }
    if (filtered) {
      growSheetToFit(runtime, targetSheet, {
        rowCount: writeBounds.endRow + 1,
        columnCount: writeBounds.endColumn + 1,
      })
    }
    // Streamed (cached-value) mode never installs `f` into the grid; the
    // harvested formula index recovers the source formulas so an
    // unfiltered copy carries them live — their referenced file cells
    // are loaded & pinned into the engine like any streamed formula
    // write. Over the shared session pin budget (or an over-expensive
    // formula, or a failed pin read) the copy falls back to the source
    // cells' current values and says so in the tool result.
    const carriedFormulas = new Map<string, string>()
    if (!filtered) {
      const lazy = lazyWorkbookRef.current
      if (lazy && !lazy.formulaMode) {
        const copySourceSheetId = op.sourceSheetId ?? op.sheetId
        for (let row = src.startRow; row <= src.endRow; row += 1) {
          for (let column = src.startColumn; column <= src.endColumn; column += 1) {
            const cell = sourceCells[row - src.startRow]?.[column - src.startColumn]
            if (!cell || cell.f !== null) continue
            // The direct read carries the file's formula text per cell;
            // the grid path recovers it from the harvested index.
            const text = directSource
              ? directSource[row - src.startRow]?.[column - src.startColumn]?.fileFormula
              : indexedFormulaText(lazy, copySourceSheetId, row, column)
            if (text) carriedFormulas.set(`${row}:${column}`, text)
          }
        }
        if (carriedFormulas.size > 0 && workbook) {
          const freezeAll = (reason: string): void => {
            notices.push(
              `copy_range ${op.source}: ${carriedFormulas.size} formula cell(s) were ` +
                `copied as their current values — ${reason}.`,
            )
            carriedFormulas.clear()
          }
          const carryPlan = carryCopyFormulasPlan(
            lazy,
            workbook,
            op.sheetId,
            targetSheet.getSheetName(),
            carriedFormulas,
            rowDelta,
            columnDelta,
          )
          if (!carryPlan.ok) {
            freezeAll(carryPlan.reason)
          } else if (
            carryPlan.needs.size > 0 &&
            !(await whileBatchWaits(
              pinStreamedPrecedents(runtime, lazyWorkbookRef, carryPlan.needs),
            ))
          ) {
            freezeAll(
              'the cells they reference could not be loaded right now; ' +
                'retry the copy in a moment to carry them live',
            )
          }
        }
      }
    }
    run.ifStillHere()
    // Copied formulas need real neighbor values at the target to
    // compute against; value-only copies load just the target columns.
    const copyWritesFormulas =
      carriedFormulas.size > 0 ||
      (!filtered && sourceCells.some((row) => row?.some((cell) => cell.f !== null)))
    const copyFormulaAt = (row: number, column: number): string | null => {
      if (filtered) return null
      const [sourceRow, sourceColumn] = [row - rowDelta, column - columnDelta]
      const cell = sourceCells[sourceRow - src.startRow]?.[sourceColumn - src.startColumn]
      const formula = cell && (cell.f ?? carriedFormulas.get(`${sourceRow}:${sourceColumn}`))
      return formula ? offsetFormulaRefs(formula, rowDelta, columnDelta) : null
    }
    await applyRangeInLoadedChunks(
      runtime,
      lazyWorkbookRef,
      targetSheet,
      writeBounds,
      (chunk) => {
        const matrix: {
          v: string | number | boolean | null
          f: string | null
          si: null
          t?: number
          s?: Record<string, unknown>
        }[][] = []
        for (let row = chunk.startRow; row <= chunk.endRow; row += 1) {
          const matrixRow: (typeof matrix)[number] = []
          const sourceRow = sourceRows[row - dst.startRow]
          for (let column = chunk.startColumn; column <= chunk.endColumn; column += 1) {
            const cell =
              sourceRow === undefined
                ? undefined
                : sourceCells[sourceRow - src.startRow]?.[column - dst.startColumn]
            const formulaText = copyFormulaAt(row, column)
            if (formulaText && cell) {
              matrixRow.push({
                v: null,
                f: formulaText,
                si: null,
                ...(cell.s ? { s: cell.s } : {}),
              })
            } else {
              matrixRow.push({
                v: cell?.v ?? null,
                f: null,
                si: null,
                ...(cell?.t != null ? { t: cell.t } : {}),
                ...(cell?.s ? { s: cell.s } : {}),
              })
            }
          }
          matrix.push(matrixRow)
        }
        targetSheet
          .getRange(
            chunk.startRow,
            chunk.startColumn,
            chunk.endRow - chunk.startRow + 1,
            chunk.endColumn - chunk.startColumn + 1,
          )
          .setValues(matrix)
      },
      setMessage,
      {
        ifAllowed: () => ifFormulasAllowed(op.sheetId, writeBounds, copyFormulaAt),
        neighborColumns: copyWritesFormulas,
        left: run.left,
      },
    )
  } else if (op.op === 'convert_to_values') {
    // Freeze formulas into their computed values, chunk by chunk. The
    // write is a sparse object matrix (absolute row/column keys) with
    // only the formula cells, one command per chunk — non-formula
    // cells, including rich text, are never touched.
    const targetSheet = sheetById(op.sheetId)
    await applyRangeInLoadedChunks(
      runtime,
      lazyWorkbookRef,
      targetSheet,
      parseRange(op.range),
      (chunk) => {
        const chunkRange = targetSheet.getRange(
          chunk.startRow,
          chunk.startColumn,
          chunk.endRow - chunk.startRow + 1,
          chunk.endColumn - chunk.startColumn + 1,
        )
        // Raw model values: getValues() reads the view model, where the
        // numfmt interceptor rewrote formatted results into display
        // strings — freezing those would turn dates/percentages into
        // text (the cell keeps its number format, so the raw value
        // still renders identically). Formulas the engine cannot
        // compute still SHOW the file's cached result via a
        // display-only interceptor while the model holds an error —
        // freezing that error would lose the visible value, so those
        // fall back to the display text.
        const rawCells = chunkRange.getCellDatas()
        const displays = chunkRange.getValues() as (string | number | boolean | null)[][]
        const formulas = chunkRange.getFormulas()
        const updates: Record<
          number,
          Record<number, { v: string | number | boolean | null; t?: number; f: null; si: null }>
        > = {}
        let touched = 0
        for (let row = chunk.startRow; row <= chunk.endRow; row += 1) {
          for (let column = chunk.startColumn; column <= chunk.endColumn; column += 1) {
            if (!formulas[row - chunk.startRow]?.[column - chunk.startColumn]) continue
            const raw = rawCells[row - chunk.startRow]?.[column - chunk.startColumn]
            const display = displays[row - chunk.startRow]?.[column - chunk.startColumn] ?? null
            let value = (raw?.v as string | number | boolean | null | undefined) ?? null
            let keepType = true
            const engineError = typeof value === 'string' && value.startsWith('#')
            if ((value === null || engineError) && display !== null && display !== value) {
              value = display
              keepType = false
            }
            ;(updates[row] ??= {})[column] = {
              v: value,
              f: null,
              si: null,
              ...(keepType && raw?.t != null ? { t: raw.t } : {}),
            }
            touched += 1
          }
        }
        if (touched > 0) chunkRange.setValues(updates)
      },
      setMessage,
      { ifAllowed, left: run.left },
    )
  } else if (op.op === 'find_replace') {
    // Range-level replace (>MAX_EXPANDED_CELL_OPS cells): scan loaded
    // chunks and rewrite only the matching text cells with a sparse
    // object-matrix write (one command per chunk). Formula cells and
    // non-string values are skipped, matching the per-cell path.
    const targetSheet = sheetById(op.sheetId)
    const matchCase = op.matchCase ?? false
    const needle = matchCase ? op.find : op.find.toLowerCase()
    // Spaces trimmed, line breaks kept — same convention as the find
    // dialog (lazy-find.ts) so chunk replaces agree with per-cell ones.
    const trimSpaces = (s: string): string => s.replace(/^ +/g, '').replace(/ +$/g, '')
    await applyRangeInLoadedChunks(
      runtime,
      lazyWorkbookRef,
      targetSheet,
      parseRange(op.range),
      (chunk) => {
        const chunkRange = targetSheet.getRange(
          chunk.startRow,
          chunk.startColumn,
          chunk.endRow - chunk.startRow + 1,
          chunk.endColumn - chunk.startColumn + 1,
        )
        // Raw model values: the view model shows formatted numbers and
        // dates as strings, so matching on it would overwrite them with
        // replacement text (type corruption). Mirrors the per-cell path.
        // Rich-text cells have no plain v — degrade them to display
        // text, like copy_range, so they still participate.
        const rawCells = chunkRange.getCellDatas()
        const formulas = chunkRange.getFormulas()
        const updates: Record<
          number,
          Record<number, { v: string; f: null; si: null; p?: null }>
        > = {}
        let touched = 0
        for (let row = chunk.startRow; row <= chunk.endRow; row += 1) {
          for (let column = chunk.startColumn; column <= chunk.endColumn; column += 1) {
            if (formulas[row - chunk.startRow]?.[column - chunk.startColumn]) continue
            const raw = rawCells[row - chunk.startRow]?.[column - chunk.startColumn]
            const isRich = raw?.p != null && raw?.v == null
            // rich cells materialize no v anywhere (display included) —
            // their text lives in the p dataStream
            const value = raw?.v ?? (isRich ? richCellText(raw) : null)
            if (typeof value !== 'string') continue
            const haystack = matchCase ? value : value.toLowerCase()
            let next: string | null = null
            if (op.wholeCell) {
              if (trimSpaces(haystack) === needle.trim()) next = op.replace
            } else if (haystack.includes(needle)) {
              next = replaceOccurrences(value, op.find, op.replace, matchCase)
            }
            if (next === null || next === value) continue
            // rich-text matches must clear the document, or setValues
            // merges and the old rich text keeps rendering
            ;(updates[row] ??= {})[column] = isRich
              ? { v: next, f: null, si: null, p: null }
              : { v: next, f: null, si: null }
            touched += 1
          }
        }
        if (touched > 0) chunkRange.setValues(updates)
      },
      setMessage,
      // Replacing text in value cells never involves formulas.
      { ifAllowed, neighborColumns: false, left: run.left },
    )
  } else if (op.op === 'sort_range') {
    // Range-level sort (>MAX_EXPANDED_CELL_OPS cells). Pass 1 loads
    // every chunk and copies the raw cell payloads out (formulas reject
    // loud — moving formula text re-targets relative references); the
    // row order comes from the same comparator as the per-cell path;
    // then the moved rows are written, carrying each value's own t
    // (forced-text cells must not re-infer as numbers). Values move,
    // formats stay, like the per-cell path — the value-only write keeps
    // the target cell's existing style.
    const targetSheet = sheetById(op.sheetId)
    const bounds = parseRange(op.range)
    const sortWidth = bounds.endColumn - bounds.startColumn + 1
    const sortHeight = bounds.endRow - bounds.startRow + 1
    const headerRows = (op.hasHeader ?? false) ? 1 : 0
    type SortCell = {
      v: string | number | boolean | null
      t: number | null
      /** the document of a rich-text cell, for the undo */
      p: unknown
    }
    const sortCells: SortCell[][] = Array.from({ length: sortHeight }, () =>
      Array.from({ length: sortWidth }, (): SortCell => ({ v: null, t: null, p: null })),
    )
    await applyRangeInLoadedChunks(
      runtime,
      lazyWorkbookRef,
      targetSheet,
      bounds,
      (chunk) => {
        const chunkRange = targetSheet.getRange(
          chunk.startRow,
          chunk.startColumn,
          chunk.endRow - chunk.startRow + 1,
          chunk.endColumn - chunk.startColumn + 1,
        )
        const rawCells = chunkRange.getCellDatas()
        const formulas = chunkRange.getFormulas()
        for (let row = chunk.startRow; row <= chunk.endRow; row += 1) {
          for (let column = chunk.startColumn; column <= chunk.endColumn; column += 1) {
            // Header cells never move, so a formula there is fine —
            // the per-cell path only reads from the first data row too.
            const isHeader = row < bounds.startRow + headerRows
            if (!isHeader && formulas[row - chunk.startRow]?.[column - chunk.startColumn]) {
              throw new Error(
                `The sort range contains a formula at ${formatAddress(row, column)} — ` +
                  'sorting would silently re-target its references. Sort values only, ' +
                  'or convert formulas to values first.',
              )
            }
            const raw = rawCells[row - chunk.startRow]?.[column - chunk.startColumn]
            // formatted text is what the cell shows and what is saved of it; a plain
            // value beside it is the one it had before
            const text = richCellText(raw)
            sortCells[row - bounds.startRow]![column - bounds.startColumn] = {
              v: text ?? (raw?.v as string | number | boolean | null | undefined) ?? null,
              // it stays text where it lands: without a type 0123 would become 123
              t: text === null ? (raw?.t ?? null) : CellValueType.FORCE_STRING,
              p: raw?.p ?? null,
            }
          }
        }
      },
      setMessage,
      // Sorting only moves plain values; formulas are rejected above.
      { ifAllowed, neighborColumns: false },
    )
    run.ifStillHere()
    // the rows were read before or after that change: moving them would lose a value
    if (aroundTyped(op.sheetId, bounds)[0] !== bounds) {
      throw new Error('The range was changed while it was read — nothing was sorted; sort again.')
    }
    const dataRows = sortCells.slice(headerRows)
    const order = computeSortedRowOrder(
      dataRows.map((row) => row.map((cell) => cell.v)),
      columnIndex(op.byColumn) - bounds.startColumn,
      op.order === 'asc',
    )
    // No row may be left out of a sort, so the whole order is written in one go, without a
    // wait that lets something be typed between two parts of it. Rows that are not loaded
    // hold nothing in the grid: the undo gets what was read above.
    type SortMatrix = Record<
      number,
      Record<number, { v: SortCell['v']; t: SortCell['t']; f: null; si: null; p?: unknown }>
    >
    const before: SortMatrix = {}
    const after: SortMatrix = {}
    order.forEach((sourceIndex, target) => {
      if (sourceIndex === target) return
      const row = bounds.startRow + headerRows + target
      const rowBefore = (before[row] ??= {})
      const rowAfter = (after[row] ??= {})
      for (let offset = 0; offset < sortWidth; offset += 1) {
        const was = dataRows[target]![offset]!
        const next = dataRows[sourceIndex]![offset]!
        const column = bounds.startColumn + offset
        // `t` is always written: a patch merges into the cell, which would keep its old type
        // (a number on a forced-text cell would stay text). Old rich text is cleared: it would
        // keep rendering over the new value.
        rowBefore[column] = { v: was.v, t: was.t, f: null, si: null }
        rowAfter[column] = { v: next.v, t: next.t, f: null, si: null }
        if (was.p) {
          rowBefore[column] = { v: null, t: null, f: null, si: null, p: was.p }
          rowAfter[column]!.p = null
        }
      }
    })
    if (Object.keys(after).length > 0) {
      const measured = loadAutoHeightSuppression.active
      if (!state.flags.preloadComplete) {
        // rows that are not loaded have no style to measure; they are measured when they load
        loadAutoHeightSuppression.active = true
        state.measuredWrapRows.delete(op.sheetId)
      }
      try {
        targetSheet
          .getRange(bounds.startRow, bounds.startColumn, sortHeight, sortWidth)
          .setValues(after as never)
      } finally {
        loadAutoHeightSuppression.active = measured
      }
      const entry = openUndoBatch()?.entries.at(-1) as IUndoRedoItem | undefined
      const undo = entry?.undoMutations.find(({ id }) => id === SetRangeValuesMutation.id)
      if (undo) (undo.params as ISetRangeValuesMutationParams).cellValue = before as never
    }
  } else if (op.op === 'set_note') {
    const target = sheetById(op.sheetId)
    const noteRange = target.getRange(op.address)
    if (op.text === null) {
      noteRange.deleteNote()
    } else {
      const cell = parseAddress(op.address)
      // an empty text only makes sure there is a note, as for a picture: one written meanwhile stays
      if (
        op.text === '' &&
        target.getNotes().some((note) => note.row === cell.row && note.col === cell.column)
      ) {
        return
      }
      noteRange.createOrUpdateNote({
        id: `note-${op.sheetId}-${cell.row}-${cell.column}`,
        row: cell.row,
        col: cell.column,
        width: 220,
        height: 90,
        note: op.text,
      })
    }
  } else {
    const edit = await whileBatchWaits(buildAiChartEdit(ctx.visualContext(), state, workbook, op))
    run.ifStillHere()
    ctx.chartEditRef.current(op.chartPath, edit)
  }
}

/**
 * Grows the target worksheet(s) for a structural/layout/range-level op before
 * it calls `getRange`, keeping pure row/column insert and delete anchors on the
 * caller's existing grid checks.
 */
function growForPlannedOp(
  runtime: UniverRuntime,
  sheetById: (id: string) => UniverWorksheet,
  op: PlannedOp,
): void {
  const growRange = (sheetId: string, range: string) => {
    const bounds = parseRange(range)
    growSheetToFit(runtime, sheetById(sheetId), {
      rowCount: bounds.endRow + 1,
      columnCount: bounds.endColumn + 1,
    })
  }
  const growAddress = (sheetId: string, address: string) => {
    const cell = parseAddress(address)
    growSheetToFit(runtime, sheetById(sheetId), {
      rowCount: cell.row + 1,
      columnCount: cell.column + 1,
    })
  }
  if (
    op.op === 'merge_cells' ||
    op.op === 'unmerge_cells' ||
    op.op === 'clear_range' ||
    op.op === 'convert_to_values' ||
    op.op === 'find_replace' ||
    op.op === 'sort_range' ||
    op.op === 'set_filter' ||
    op.op === 'add_conditional_format' ||
    op.op === 'add_table'
  ) {
    growRange(op.sheetId, op.range)
  } else if (op.op === 'set_data_validation') {
    growRange(op.sheetId, op.range)
    if (op.validation?.kind === 'listRef') {
      growRange(op.sheetId, op.validation.range)
    }
  } else if (op.op === 'fill_range') {
    growRange(op.sheetId, op.target)
  } else if (op.op === 'copy_range') {
    const dst = copyTargetBounds(op)
    const endRow = op.filterColumn !== undefined ? dst.startRow : dst.endRow
    growSheetToFit(runtime, sheetById(op.sheetId), {
      rowCount: endRow + 1,
      columnCount: dst.endColumn + 1,
    })
  } else if (op.op === 'set_hyperlink' || op.op === 'set_note') {
    growAddress(op.sheetId, op.address)
  } else if (op.op === 'set_row_height' || op.op === 'set_rows_hidden') {
    growSheetToFit(runtime, sheetById(op.sheetId), { rowCount: op.row - 1 + op.count })
  } else if (op.op === 'set_col_width' || op.op === 'set_cols_hidden') {
    growSheetToFit(runtime, sheetById(op.sheetId), {
      columnCount: columnIndex(op.column) + op.count,
    })
  } else if (op.op === 'add_chart') {
    growRange(op.sheetId, op.dataRange)
    if (op.anchorCell) growAddress(op.sheetId, op.anchorCell)
  } else if (op.op === 'add_shape' || op.op === 'add_image') {
    if (op.anchorCell) growAddress(op.sheetId, op.anchorCell)
  } else if (op.op === 'add_sparkline') {
    growRange(op.sheetId, op.dataRange)
    if (op.targetCell) growAddress(op.sheetId, op.targetCell)
  }
}

function headerFooterParts(
  parts: {
    left?: string | undefined
    center?: string | undefined
    right?: string | undefined
  } | null,
): HeaderFooterParts | null {
  if (parts === null) return null
  return {
    ...(parts.left === undefined ? {} : { left: parts.left }),
    ...(parts.center === undefined ? {} : { center: parts.center }),
    ...(parts.right === undefined ? {} : { right: parts.right }),
  }
}
