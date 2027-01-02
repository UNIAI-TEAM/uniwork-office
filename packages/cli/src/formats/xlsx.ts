import { NOTE_PREVIEW_CHARS, type ReadWhere } from '../document-options'
import { approvedLinkSources } from '../../../../apps/sheets/src/main/external-link-sources'
import { assertAllowed, assertLocalLinkPath, extension } from '../fs'
import { assertPackageWithinLimits } from '../limits'
import { clipText } from '../preview'
import { csvField } from '@genoffice/xlsx-gateway/domain/csv-field'
import { isMarkFill } from '@genoffice/xlsx-gateway/domain/mark-fill'
import { markAt, mayHideCells, readMarkAreas } from '@genoffice/file-parse/xlsx-hidden'
import JSZip from 'jszip'
import * as numfmt from 'numfmt'
import {
  decodeCsvBuffer,
  isNumericCell,
  parseCsv,
} from '@genoffice/xlsx-gateway/gateway/csv-import'
import { blankXlsxBuffer } from '@genoffice/xlsx-gateway/gateway/csv-import-xlsx'
import { placeholderSource } from '@genoffice/agent-core/redact-core'
import { columnLabel, parseAddress } from '@genoffice/xlsx-gateway/domain/cell-address'
import {
  assembleWithJsZip,
  loadSafeZip,
  createBufferEntrySource,
  planCellEditsToXlsx,
  resolveWorksheetPath,
  toA1Address,
  type CellEdit,
  type FormulaCachedValue,
  type SheetFormulaValues,
  type SheetStructuralOps,
  type XlsxMutation,
} from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'
import {
  nextFreeRelationshipId,
  parseSheetElements,
  type SheetEditPlan,
} from '@genoffice/xlsx-gateway/gateway/xlsx-sheets'
import { REDACTION_PART_PATH } from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'
import {
  savesSameCells,
  withRedactionNote,
} from '@genoffice/xlsx-gateway/gateway/xlsx-redaction-note'
import { EMPTY_PAYLOADS, parseGatewayOp, type GatewayPayloads } from './xlsx-gateway-ops'
import type { WorkbookStyleEdit } from '@genoffice/xlsx-gateway/shared/edit-schemas'
import {
  echoStyleColor,
  fillDisplayColor,
  isGradientFill,
  isThemeColor,
  resolveStyleColor,
  type StyleColor,
  type StyleColorEcho,
} from '@genoffice/xlsx-gateway/domain/style-color'
import {
  parseStylesheetFormats,
  type StylesheetFormats,
} from '@genoffice/xlsx-gateway/gateway/xlsx-style-read'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  externalLinksUpdateResultSchema,
  externalLinkStatusesSchema,
  externalLinkCacheValue,
} from '@genoffice/xlsx-gateway/shared/external-link-report'
import { decodeXmlText, decodeXlsxEscapes } from '@genoffice/xlsx-gateway/gateway/xlsx-escapes'
import { atomicWriteFile } from '../../../../apps/sheets/src/main/atomic-write'
import { atomicCopyFileExclusive } from '@genoffice/electron-utils/atomic-write'
import {
  WorkbookPasswordError,
  XlsxSidecarClient,
} from '../../../../apps/sheets/src/main/xlsx-sidecar-client'
import { planExternalLinkBreak } from '@genoffice/xlsx-gateway/gateway/xlsx-external-links'
import { CliError, EXIT } from '../result'
import { sheetNotFoundHints } from '../suggest'
import { xlsxSidecarPath } from '../resources'
import {
  calledFunctions,
  ENGINE_FAILURES,
  isPlainRange,
  readsAnotherWorkbook,
  usedNames,
  withoutErrorTraps,
} from './xlsx-recalc'

export type Scalar = string | number | boolean | null

interface CellArea {
  startRow: number
  endRow: number
  startColumn: number
  endColumn: number
}

/** The subset of the sidecar's workbook file model (apps/sheets desktop-api) the CLI reads. */
interface OpenedWorkbook {
  sessionId: string
  sheets: {
    id: string
    name: string
    rowCount: number
    columnCount: number
    columnWidths?: {
      startColumn: number
      endColumn: number
      width?: number
      hidden: boolean
      styleIndex?: number
    }[]
    freeze?: { frozenRows: number; frozenColumns: number } | null
    hidden?: boolean
    tables?: { range: CellArea; name?: string }[]
    comments?: OpenedNote[]
    pivotTables?: { path: string; outputRef: string }[]
  }[]
  activeTab: number
  definedNames?: { name: string; formula: string }[]
  styles?: CellStyle[]
  /** #RRGGBB in theme index order [lt1, dk1, lt2, dk2, accent1-6, hlink, folHlink] */
  themeColors?: string[]
  visuals?: {
    id: string
    sheetId: string
    kind: string
    anchor: { fromRow: number; fromColumn: number }
    chart?: { chartTypes: string[]; title: string; series: unknown[] }
  }[]
  date1904?: boolean
}

interface OpenedNoteThreadReply {
  id: string
  author: string
  dT: string
  text: string
}

interface OpenedNoteThread {
  id: string
  author: string
  dT: string
  done: boolean
  text: string
  replies: OpenedNoteThreadReply[]
}

/** A cell note or threaded comment as the sidecar's workbook model carries it. */
interface OpenedNote {
  row: number
  column: number
  author: string
  text: string
  thread?: OpenedNoteThread
}

interface CellStyle {
  fontFamily?: string
  fontSize?: number
  bold: boolean
  italic: boolean
  underline: boolean
  strikethrough: boolean
  wrapText: boolean
  fontColor?: string
  fillColor?: string
  horizontalAlignment?: string
  verticalAlignment?: string
  numberFormat?: string
}

interface RangeResult {
  cells: { row: number; column: number; value?: Scalar; formula?: string; styleIndex?: number }[]
  rows?: { row: number; styleIndex?: number; height?: number; hidden?: boolean }[]
  merges?: CellArea[]
  hyperlinks?: unknown[]
  conditionalRules?: unknown[]
  autoFilter?: CellArea | null
  dataValidations?: unknown[]
  /** the sidecar indexes worksheets in the background and answers with what is ready so far */
  indexingComplete?: boolean
  indexedThroughRow?: number | null
}

const INDEXING_DEADLINE_MS = 120_000

/**
 * read_range answers after at most 750ms of indexing and expects the caller
 * to poll (the app's merge-workbooks loop); a band read once could come back
 * with rows still missing and no error.
 */
async function readRangeIndexed(
  client: XlsxSidecarClient,
  sessionId: string,
  sheetId: string,
  range: Bounds,
  /** sheet-wide features (filter, rules, links) arrive only with the finished index */
  complete = false,
): Promise<RangeResult> {
  const deadline = Date.now() + INDEXING_DEADLINE_MS
  for (;;) {
    const r = (await client.readRange({ sessionId, sheetId, range })) as RangeResult
    if (
      r.indexingComplete ||
      r.indexedThroughRow === undefined ||
      (!complete && r.indexedThroughRow !== null && r.indexedThroughRow >= range.endRow)
    ) {
      return r
    }
    if (Date.now() > deadline) {
      throw new CliError(EXIT.conversion, 'the workbook did not finish indexing in time', {
        indexed_through_row: r.indexedThroughRow,
        wanted_through_row: range.endRow,
      })
    }
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
}

type SheetMeta = OpenedWorkbook['sheets'][number]

function pickSheet(wb: OpenedWorkbook, name: string | undefined): SheetMeta {
  const meta = name
    ? wb.sheets.find((s) => s.name === name)
    : (wb.sheets[wb.activeTab] ?? wb.sheets[0])
  if (!meta) {
    throw new CliError(
      EXIT.usage,
      `sheet not found: ${name}`,
      { sheets: wb.sheets.map((s) => s.name) },
      sheetNotFoundHints(
        name ?? '',
        wb.sheets.map((s) => s.name),
      ),
    )
  }
  return meta
}

interface RecalcCell {
  sheet: string
  row: number
  column: number
  formatted: string
  number?: number
  boolean?: boolean
  isError?: boolean
  /** false for a cell the engine read as a plain value, also one it pinned to the file's */
  isFormula?: boolean
}

/** Why the engine skipped a requested stale-cache audit (recalc.rs `AuditSkipReason`). */
type RecalcAuditSkip = 'date1904'

interface RecalcResult {
  cells: RecalcCell[]
  /** formula cells whose cached `<v>` disagreed with the engine (reportStale) */
  stale?: RecalcCell[]
  /**
   * Array-formula spill cells whose cached `<v>` disagreed with the engine.
   * They carry no formula of their own, so the cached-value save cannot
   * rewrite them; the caller reports them instead of claiming success.
   */
  staleSpillCells?: RecalcCell[]
  /**
   * Cells whose cache the audit kept although the engine now computes an
   * error (a changed input turned the dependent into `#DIV/0!`, or the engine
   * errs where Excel does not). They were not refreshed, so they must be
   * reported rather than counted as current.
   */
  staleUnrefreshed?: RecalcCell[]
  /** set when the engine declined the audit; `stale` is then absent */
  auditSkipped?: RecalcAuditSkip
}

/** One short-lived sidecar process per call; the CLI has no session to keep alive. */
async function withSidecar<T>(fn: (client: XlsxSidecarClient) => Promise<T>): Promise<T> {
  const binary = xlsxSidecarPath()
  if (!binary) {
    throw new CliError(EXIT.conversion, 'xlsx engine (xlsx-sidecar) not found', {
      hint: 'set XLSX_SIDECAR_PATH or run a packaged UniWork Office',
    })
  }
  const client = new XlsxSidecarClient(binary)
  try {
    return await fn(client)
  } finally {
    client.stop()
  }
}

async function withOpenWorkbook<T>(
  path: string,
  fn: (client: XlsxSidecarClient, wb: OpenedWorkbook) => Promise<T>,
): Promise<T> {
  return withSidecar(async (client) => {
    const wb = (await client.open(path, 'en')) as OpenedWorkbook
    try {
      return await fn(client, wb)
    } finally {
      await client.close(wb.sessionId)
    }
  })
}

export interface SheetSummary {
  name: string
  rows: number
  columns: number
}

export interface WorkbookSummary {
  sheets: SheetSummary[]
  definedNames: number
  activeSheet: string | null
}

export async function workbookSummary(path: string): Promise<WorkbookSummary> {
  return withOpenWorkbook(path, async (_client, wb) => ({
    sheets: wb.sheets.map((s) => ({ name: s.name, rows: s.rowCount, columns: s.columnCount })),
    definedNames: wb.definedNames?.length ?? 0,
    activeSheet: wb.sheets[wb.activeTab]?.name ?? null,
  }))
}

/** Legacy spreadsheet formats (xls, xlsb, ods) → xlsx with values and formulas. */
export async function convertLegacyWorkbook(
  path: string,
  targetPath: string,
  password?: string,
): Promise<{ sheets: number; cells: number }> {
  return withSidecar(async (client) => {
    try {
      return (await client.convertWorkbook({ path, targetPath, password })) as {
        sheets: number
        cells: number
      }
    } catch (error) {
      if (!(error instanceof WorkbookPasswordError)) throw error
      throw password === undefined
        ? new CliError(EXIT.usage, 'the workbook is encrypted', undefined, {
            reason: 'missing_argument',
            suggestion: 'pass --password <pw>',
          })
        : new CliError(EXIT.usage, 'wrong password for this workbook', undefined, {
            reason: 'invalid_argument',
            suggestion: 'check the --password value',
          })
    }
  })
}

// ── reading ────────────────────────────────────────────────────────────

const READ_ROW_CAP = 500
const READ_COL_CAP = 100

export interface SheetFeatures {
  frozen: { rows: number; columns: number } | null
  filter: string | null
  /** merged ranges that touch the read range */
  merges: string[]
  charts: { id: string; title: string; types: string[]; series: number; anchor: string }[]
  tables: { name: string | null; range: string }[]
  /** output ranges of the sheet's pivot tables */
  pivots: string[]
  conditionalFormats: number
  dataValidations: number
  /** links on cells of the read range */
  hyperlinks: number
  notes: number
  hiddenColumns: number
  hiddenSheet: boolean
}

export interface CellFormat {
  bold?: true
  italic?: true
  underline?: true
  strikethrough?: true
  wrapText?: true
  fontFamily?: string
  fontSize?: number
  fontColor?: string
  /** when the font color is a theme slot: the slot and tint behind `fontColor` */
  fontColorTheme?: { theme: string; tint?: number }
  fillColor?: string
  /** pattern / gradient / theme-slot fills as stored, with each color resolved to rgb */
  fill?: FillEcho
  horizontalAlign?: string
  verticalAlign?: string
  numberFormat?: string
}

export type FillEcho =
  | { pattern: string; fg: StyleColorEcho; bg?: StyleColorEcho }
  | {
      gradient: {
        type?: 'linear' | 'path'
        angle?: number
        left?: number
        right?: number
        top?: number
        bottom?: number
        stops: { position: number; color: StyleColorEcho }[]
      }
    }
export { READ_WHERE, type ReadWhere } from '../document-options'

const ERROR_VALUE = /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|SPILL!|CALC!|GETTING_DATA)$/

export interface ReadOptions {
  sheet?: string
  range?: string
  formats?: boolean
  /** columns to keep, `A,C,E:G` */
  cols?: string
  /** stop after this many rows of the range */
  maxRows?: number
  where?: ReadWhere
  stats?: boolean
  notes?: boolean
  /** give cells hidden from the model their value: for a command that fills in the file, not one that shows it */
  includeHidden?: boolean
  /** with `notes`: preview length per note text */
  maxChars?: number
}

export interface MatchedCell {
  ref: string
  value: Scalar
  formula?: string
}

export interface SheetStats {
  sheets: { name: string; rows: number; columns: number }[]
  usedRange: string | null
  rows: number
  columns: number
  /** the range the counts below were taken over (the whole used area unless capped or --range) */
  scanned: string
  nonEmpty: number
  formulas: number
  errors: number
  numbers: number
  text: number
  booleans: number
  merges: number
}

export interface SheetRead {
  sheet: string
  range: string
  rows: Scalar[][]
  formulas: Record<string, string>
  truncated: boolean
  rowsShown: number
  rowsTotal: number
  /** with `cols`: the column of each entry of every row */
  columns?: string[]
  /** with `where`: only the matching cells */
  cells?: MatchedCell[]
  matches?: number
  stats?: SheetStats
  features: SheetFeatures
  /** some of the cells read came as `{{label}}` */
  hidden: boolean
  /** with `formats`: styled cells of the range, by A1 address */
  formats?: Record<string, CellFormat>
  /** with `formats`: column widths in px (Calibri 11 characters × 7) for columns the file sizes */
  columnWidths?: Record<string, number>
  /** with `formats`: row heights in points for rows the file sizes */
  rowHeights?: Record<string, number>
  /** with `notes`: the notes on the cells read, threads flattened to a root entry plus reply entries */
  notes?: SheetNoteInfo[]
  /** with `notes`, when some were left out: all entries of the sheet, and those on the cells read */
  notesOmitted?: { onSheet: number; onCellsRead: number }
}

/** A note or threaded-comment entry as `sheet read --notes` reports it (fields shared with docs_read comments). */
export interface SheetNoteInfo {
  sheet: string
  address: string
  author: string
  text: string
  /** the text was clipped to the preview length; `--full` or `--max-chars` returns the rest */
  truncated?: true
  /** threaded comments and their replies: the comment id (the reply's own id on a reply) */
  id?: string
  /** replies: the id of the thread root */
  parentId?: string
  date?: string
  /** threaded comments: whether the thread is resolved */
  done?: boolean
}

/** Excel's sheet limits; the gateway would write anything beyond them into a file no reader accepts. */
const MAX_ROWS = 1_048_576
const MAX_COLUMNS = 16_384

export function parseAddressChecked(
  address: string,
  what = 'cell',
): { row: number; column: number } {
  let parsed: { row: number; column: number }
  try {
    parsed = parseAddress(address.toUpperCase())
  } catch {
    throw new CliError(EXIT.usage, `invalid ${what} address: ${address}`, undefined, {
      reason: 'invalid_argument',
    })
  }
  if (parsed.row >= MAX_ROWS || parsed.column >= MAX_COLUMNS) {
    throw new CliError(
      EXIT.usage,
      `${what} address outside the sheet limits (XFD1048576): ${address}`,
    )
  }
  return parsed
}

const MATCH_CAP = 1000
const NOTE_CAP = 1000

function parseCols(spec: string): number[] {
  const bad = (): CliError =>
    new CliError(EXIT.usage, `--cols must look like A,C,E:G (got ${spec})`, undefined, {
      reason: 'invalid_argument',
    })
  const out = new Set<number>()
  for (const part of spec.split(',')) {
    const m = /^([A-Za-z]{1,3})(?::([A-Za-z]{1,3}))?$/.exec(part.trim())
    if (!m) throw bad()
    const a = parseAddressChecked(`${m[1]}1`, 'column').column
    const b = m[2] ? parseAddressChecked(`${m[2]}1`, 'column').column : a
    for (let c = Math.min(a, b); c <= Math.max(a, b); c++) out.add(c)
  }
  if (!out.size) throw bad()
  return [...out].sort((x, y) => x - y)
}

function parseRangeChecked(range: string): Bounds {
  const parts = range.split(':')
  if (parts.length > 2 || !parts[0])
    throw new CliError(EXIT.usage, `invalid range: ${range}`, undefined, {
      reason: 'invalid_argument',
    })
  const first = parseAddressChecked(parts[0], 'range')
  const second = parts[1] ? parseAddressChecked(parts[1], 'range') : first
  return {
    startRow: Math.min(first.row, second.row),
    startColumn: Math.min(first.column, second.column),
    endRow: Math.max(first.row, second.row),
    endColumn: Math.max(first.column, second.column),
  }
}

/**
 * What stands for a cell hidden from the model, or null: a cell with a mark, or
 * with the fill a mark gives its cells.
 */
async function hiddenCells(
  path: string,
  wb: OpenedWorkbook,
  meta: SheetMeta,
): Promise<(cell: RangeResult['cells'][number], rowStyle: number | undefined) => string | null> {
  const marks = (await readMarkAreas(await readFile(path)))(meta.name)
  const fills = (wb.styles ?? []).map((style) => style.fillColor)
  const columns = (meta.columnWidths ?? []).filter(
    ({ styleIndex }) => styleIndex !== undefined && isMarkFill(fills[styleIndex]),
  )
  return ({ row, column, styleIndex }, rowStyle) => {
    const mark = markAt(marks, row, column)
    if (mark !== null) return mark
    const own = styleIndex === undefined ? undefined : fills[styleIndex]
    const hidden = own
      ? isMarkFill(own)
      : isMarkFill(rowStyle === undefined ? undefined : fills[rowStyle]) ||
        columns.some((span) => column >= span.startColumn && column <= span.endColumn)
    return hidden ? placeholderSource('') : null
  }
}

/**
 * The cells hidden from the model, by sheet, and the defined names of the
 * workbook; null when none is hidden.
 */
export async function hiddenAreas(path: string): Promise<{
  areas: Map<string, HiddenArea[]>
  names: { name: string; ref: string }[]
} | null> {
  const source = await readFile(path)
  // the engine is only needed to find the cells, and a file that hides none goes without it
  if (!(await mayHideCells(source))) return null
  const marksOf = await readMarkAreas(source)
  return withOpenWorkbook(path, async (client, wb) => {
    const areas = new Map<string, HiddenArea[]>()
    const filled = (wb.styles ?? []).map((style) => isMarkFill(style.fillColor))
    for (const meta of wb.sheets) {
      const found: HiddenArea[] = [...marksOf(meta.name)]
      if (filled.includes(true)) {
        for (const { startColumn, endColumn, styleIndex } of meta.columnWidths ?? [])
          if (styleIndex !== undefined && filled[styleIndex])
            found.push({ startRow: 0, endRow: LAST_ROW, startColumn, endColumn, label: 'private' })
        found.push(...(await filledCells(client, wb, meta, filled)))
      }
      if (found.length > 0) areas.set(meta.name, found)
    }
    const names = (wb.definedNames ?? []).map(({ name, formula }) => ({ name, ref: formula }))
    return areas.size > 0 ? { areas, names } : null
  })
}

const LAST_ROW = 1_048_575
const LAST_COLUMN = 16_383

interface HiddenArea extends CellArea {
  label: string
}

/** The rows and the cells of a sheet with a style of those `filled`, a column of them as one area. */
async function filledCells(
  client: XlsxSidecarClient,
  wb: OpenedWorkbook,
  meta: SheetMeta,
  filled: readonly boolean[],
): Promise<HiddenArea[]> {
  if (meta.rowCount === 0 || meta.columnCount === 0) return []
  const whole = {
    startRow: 0,
    endRow: meta.rowCount - 1,
    startColumn: 0,
    endColumn: meta.columnCount - 1,
  }
  const out: HiddenArea[] = []
  for (const band of recalcBands(whole, RANGE_CELL_CAP)) {
    const { cells, rows } = await readRangeIndexed(client, wb.sessionId, meta.id, band)
    for (const { row, styleIndex } of rows ?? [])
      if (styleIndex !== undefined && filled[styleIndex])
        out.push({
          startRow: row,
          endRow: row,
          startColumn: 0,
          endColumn: LAST_COLUMN,
          label: 'private',
        })
    const above = new Map<number, HiddenArea>()
    for (const { row, column, styleIndex } of cells) {
      if (styleIndex === undefined || !filled[styleIndex]) continue
      const area = above.get(column)
      if (area?.endRow === row - 1) area.endRow = row
      else {
        const started = {
          startRow: row,
          endRow: row,
          startColumn: column,
          endColumn: column,
          label: 'private',
        }
        above.set(column, started)
        out.push(started)
      }
    }
  }
  return out
}

export async function readSheet(path: string, opts: ReadOptions): Promise<SheetRead> {
  const cols = opts.cols ? parseCols(opts.cols) : undefined
  return withOpenWorkbook(path, async (client, wb) => {
    const meta = pickSheet(wb, opts.sheet)
    const bounds = opts.range
      ? parseRangeChecked(opts.range)
      : {
          startRow: 0,
          startColumn: 0,
          endRow: Math.max(0, Math.min(meta.rowCount, READ_ROW_CAP) - 1),
          endColumn: Math.max(0, Math.min(meta.columnCount, READ_COL_CAP) - 1),
        }
    const truncated =
      !opts.range && (meta.rowCount > READ_ROW_CAP || meta.columnCount > READ_COL_CAP)
    // a range beyond the used area is simply empty, not an error; the sheet-wide
    // features still come with the read, so the request is clamped, not skipped
    const empty =
      meta.rowCount === 0 ||
      meta.columnCount === 0 ||
      bounds.startRow >= meta.rowCount ||
      bounds.startColumn >= meta.columnCount
    const result: RangeResult = await readRangeIndexed(
      client,
      wb.sessionId,
      meta.id,
      empty
        ? { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }
        : {
            startRow: bounds.startRow,
            endRow: Math.min(bounds.endRow, Math.max(meta.rowCount - 1, bounds.startRow)),
            startColumn: bounds.startColumn,
            endColumn: Math.min(
              bounds.endColumn,
              Math.max(meta.columnCount - 1, bounds.startColumn),
            ),
          },
      true,
    )
    if (empty) {
      // the A1 probe only serves the sheet-wide fields; nothing per-range belongs to the asked area
      result.cells = []
      result.rows = []
      result.merges = []
      result.hyperlinks = []
    }
    const height = bounds.endRow - bounds.startRow + 1
    const width = bounds.endColumn - bounds.startColumn + 1
    const rows: Scalar[][] = Array.from({ length: height }, () => Array<Scalar>(width).fill(null))
    const formulas: Record<string, string> = {}
    const pending: { row: number; column: number }[] = []
    const hidden = opts.includeHidden ? undefined : await hiddenCells(path, wb, meta)
    let withheld = false
    const rowStyles = new Map((result.rows ?? []).map((row) => [row.row, row.styleIndex]))
    for (const c of result.cells) {
      const r = c.row - bounds.startRow
      const k = c.column - bounds.startColumn
      if (r < 0 || k < 0 || r >= height || k >= width) continue
      if (!c.formula && (c.value === undefined || c.value === null)) continue
      const marker = hidden?.(c, rowStyles.get(c.row))
      if (marker) {
        withheld = true
        rows[r]![k] = marker
        continue
      }
      rows[r]![k] = c.value ?? null
      if (c.formula) {
        formulas[`${columnLabel(c.column)}${c.row + 1}`] = c.formula.startsWith('=')
          ? c.formula
          : `=${c.formula}`
        if (c.value === undefined || c.value === null)
          pending.push({ row: c.row, column: c.column })
      }
    }
    // formulas written without a cached value (e.g. by genoffice itself) are evaluated on the fly
    if (pending.length) {
      const box = boundingBox(pending)
      const { cells } = await recalcRange(client, path, meta.name, box)
      for (const cell of cells) {
        const r = cell.row - bounds.startRow
        const k = cell.column - bounds.startColumn
        if (r < 0 || k < 0 || r >= height || k >= width) continue
        if (rows[r]![k] === null && cell.formatted !== '')
          rows[r]![k] = cell.boolean ?? cell.number ?? cell.formatted
      }
    }
    const rangeLabel = `${columnLabel(bounds.startColumn)}${bounds.startRow + 1}:${columnLabel(bounds.endColumn)}${bounds.endRow + 1}`
    const stats = opts.stats ? sheetStats(wb, meta, result, rows, formulas, rangeLabel) : undefined
    const rowsTotal = opts.range ? height : Math.max(meta.rowCount, height)
    const shownRows =
      opts.maxRows !== undefined && opts.maxRows < rows.length ? rows.slice(0, opts.maxRows) : rows
    const lastRow = bounds.startRow + Math.max(shownRows.length, 1) - 1
    const keptColumns = cols?.filter((c) => c >= bounds.startColumn && c <= bounds.endColumn)
    if (keptColumns && !keptColumns.length) {
      throw new CliError(
        EXIT.usage,
        `--cols ${opts.cols} lies outside ${rangeLabel}`,
        { valid_range: rangeLabel },
        { reason: 'out_of_range', suggestion: 'widen --range or drop --cols' },
      )
    }
    const inScope = (address: string): boolean => {
      const a = parseAddress(address)
      return a.row <= lastRow && (!keptColumns || keptColumns.includes(a.column))
    }
    const pick = <T>(byAddress: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(byAddress).filter(([k]) => inScope(k)))
    const read: SheetRead = {
      sheet: meta.name,
      range:
        shownRows.length < rows.length
          ? `${columnLabel(bounds.startColumn)}${bounds.startRow + 1}:${columnLabel(bounds.endColumn)}${lastRow + 1}`
          : rangeLabel,
      rows: keptColumns
        ? shownRows.map((r) => keptColumns.map((c) => r[c - bounds.startColumn] ?? null))
        : shownRows,
      formulas: pick(formulas),
      truncated: truncated || shownRows.length < rowsTotal,
      rowsShown: shownRows.length,
      rowsTotal,
      ...(keptColumns ? { columns: keptColumns.map(columnLabel) } : {}),
      features: sheetFeatures(wb, meta, result),
      hidden: withheld,
    }
    if (opts.notes) {
      // without a range the window is the default read's, so a note past the last value still shows
      const endRow = Math.min(
        opts.range ? bounds.endRow : READ_ROW_CAP - 1,
        opts.maxRows === undefined ? Infinity : bounds.startRow + opts.maxRows - 1,
      )
      const endColumn = opts.range ? bounds.endColumn : READ_COL_CAP - 1
      const inside = (meta.comments ?? []).filter(
        (n) =>
          n.row >= bounds.startRow &&
          n.row <= endRow &&
          n.column >= bounds.startColumn &&
          n.column <= endColumn &&
          (!cols || cols.includes(n.column)),
      )
      const entries = sheetNoteEntries(meta.name, inside)
      // one cell cannot be narrowed further: its whole thread is listed
      const oneCell = !!opts.range && bounds.startRow === endRow && bounds.startColumn === endColumn
      const listed = oneCell ? entries : entries.slice(0, NOTE_CAP)
      read.notes = listed.map((entry) => {
        const { text, truncated } = clipText(entry.text, opts.maxChars ?? NOTE_PREVIEW_CHARS)
        return truncated ? { ...entry, text, truncated } : entry
      })
      const onSheet = sheetNoteEntries(meta.name, meta.comments).length
      if (read.notes.length < onSheet) read.notesOmitted = { onSheet, onCellsRead: entries.length }
    }
    if (opts.where) {
      const cells: MatchedCell[] = []
      const columns = keptColumns ?? Array.from({ length: width }, (_, k) => bounds.startColumn + k)
      let matches = 0
      shownRows.forEach((r, i) => {
        columns.forEach((c) => {
          const value = r[c - bounds.startColumn] ?? null
          const ref = `${columnLabel(c)}${bounds.startRow + i + 1}`
          const formula = formulas[ref]
          if (!cellMatches(opts.where!, value, formula)) return
          matches++
          if (cells.length < MATCH_CAP) cells.push({ ref, value, ...(formula ? { formula } : {}) })
        })
      })
      read.cells = cells
      read.matches = matches
    }
    if (stats) read.stats = stats
    if (opts.formats) {
      const formats: Record<string, CellFormat> = {}
      // xf 0 is the workbook default; a style only counts where it differs from it
      const base = wb.styles?.[0]
      const stored = await storedFormats(path)
      for (const c of result.cells) {
        if (!c.styleIndex) continue
        const style = wb.styles?.[c.styleIndex]
        const format = style ? cellFormat(style, base) : undefined
        const echoed = withStoredColors(format, stored, c.styleIndex, wb.themeColors)
        if (echoed) formats[`${columnLabel(c.column)}${c.row + 1}`] = echoed
      }
      read.formats = pick(formats)
      read.columnWidths = Object.fromEntries(
        (meta.columnWidths ?? [])
          .filter((w) => w.width !== undefined)
          .flatMap((w) => {
            const out: [string, number][] = []
            for (let c = w.startColumn; c <= Math.min(w.endColumn, bounds.endColumn); c++) {
              if (c >= bounds.startColumn && (!keptColumns || keptColumns.includes(c)))
                out.push([columnLabel(c), Math.round(w.width! * PX_PER_CHAR)])
            }
            return out
          }),
      )
      read.rowHeights = Object.fromEntries(
        (result.rows ?? [])
          .filter((r) => r.height !== undefined && r.row <= lastRow)
          .map((r) => [String(r.row + 1), r.height!]),
      )
    }
    return read
  })
}

async function hasThemePart(source: Buffer): Promise<boolean> {
  const zip = await loadSafeZip(source)
  return zip.file('xl/theme/theme1.xml') !== null
}

function styleHasThemeColor(style: WorkbookStyleEdit): boolean {
  const colors: unknown[] = [style.fontColor, style.fillColor]
  for (const edge of [style.borderTop, style.borderBottom, style.borderLeft, style.borderRight]) {
    if (edge) colors.push(edge.color)
  }
  if (style.fill) {
    if ('gradient' in style.fill) colors.push(...style.fill.gradient.stops.map((s) => s.color))
    else colors.push(style.fill.fg, style.fill.bg)
  }
  return colors.some((c) => isThemeColor(c as StyleColor | null | undefined))
}

function flattenThemeColors(style: WorkbookStyleEdit): WorkbookStyleEdit {
  const rgb = <T extends StyleColor | null | undefined>(c: T): string | T =>
    isThemeColor(c) ? resolveStyleColor(c) : c
  const out: WorkbookStyleEdit = { ...style }
  if (out.fontColor !== undefined) out.fontColor = rgb(out.fontColor)
  if (out.fillColor !== undefined) out.fillColor = rgb(out.fillColor)
  for (const key of ['borderTop', 'borderBottom', 'borderLeft', 'borderRight'] as const) {
    const edge = out[key]
    if (edge && edge.color !== undefined) out[key] = { ...edge, color: rgb(edge.color) }
  }
  if (out.fill) {
    out.fill =
      'gradient' in out.fill
        ? {
            gradient: {
              ...out.fill.gradient,
              stops: out.fill.gradient.stops.map((s) => ({ ...s, color: rgb(s.color) })),
            },
          }
        : {
            ...out.fill,
            fg: rgb(out.fill.fg),
            ...(out.fill.bg === undefined ? {} : { bg: rgb(out.fill.bg) }),
          }
  }
  return out
}

function sameStyleColor(a: StyleColor | undefined, b: StyleColor | undefined): boolean {
  if (typeof a === 'string' || typeof b === 'string' || !a || !b) return a === b
  return a.theme === b.theme && (a.tint ?? 0) === (b.tint ?? 0)
}

async function storedFormats(path: string): Promise<StylesheetFormats | undefined> {
  try {
    const zip = await loadSafeZip(await readFile(path))
    const xml = await zip.file('xl/styles.xml')?.async('string')
    return xml === undefined ? undefined : parseStylesheetFormats(xml)
  } catch {
    return undefined
  }
}

/** the sidecar resolves every color to rgb; styles.xml still knows the theme slot and the pattern */
function withStoredColors(
  format: CellFormat | undefined,
  stored: StylesheetFormats | undefined,
  styleIndex: number,
  palette: readonly string[] | undefined,
): CellFormat | undefined {
  const xf = stored?.xfs[styleIndex]
  if (!stored || !xf) return format
  const out: CellFormat = { ...format }
  // the Normal font is usually theme="1": only a font the cell chose over it is a format
  const baseFont = stored.fontColors[stored.xfs[0]?.fontId ?? 0]
  const fontColor = stored.fontColors[xf.fontId]
  if (isThemeColor(fontColor) && !sameStyleColor(fontColor, baseFont)) {
    const echo = echoStyleColor(fontColor, palette)
    out.fontColor = echo.rgb
    out.fontColorTheme = { theme: echo.theme!, ...(echo.tint ? { tint: echo.tint } : {}) }
  }
  const fill = stored.fills[xf.fillId]
  if (fill) {
    // theme slots resolve here so fillColor and fill.fg.rgb agree byte for byte
    const display = fillDisplayColor(fill)
    if (display && (!out.fillColor || isThemeColor(display))) {
      out.fillColor = echoStyleColor(display, palette).rgb
    }
    if (isGradientFill(fill)) {
      const g = fill.gradient
      out.fill = {
        gradient: {
          ...(g.type ? { type: g.type } : {}),
          ...(g.angle !== undefined ? { angle: g.angle } : {}),
          ...(g.left !== undefined ? { left: g.left } : {}),
          ...(g.right !== undefined ? { right: g.right } : {}),
          ...(g.top !== undefined ? { top: g.top } : {}),
          ...(g.bottom !== undefined ? { bottom: g.bottom } : {}),
          stops: g.stops.map((stop) => ({
            position: stop.position,
            color: echoStyleColor(stop.color, palette),
          })),
        },
      }
    } else if (fill.pattern !== 'solid' || isThemeColor(fill.fg)) {
      out.fill = {
        pattern: fill.pattern,
        fg: echoStyleColor(fill.fg, palette),
        ...(fill.bg === undefined ? {} : { bg: echoStyleColor(fill.bg, palette) }),
      }
    }
  }
  return Object.keys(out).length ? out : undefined
}

function cellMatches(where: ReadWhere, value: Scalar, formula: string | undefined): boolean {
  switch (where) {
    case 'formula':
      return formula !== undefined
    case 'error':
      return typeof value === 'string' && ERROR_VALUE.test(value)
    case 'empty':
      return value === null && formula === undefined
    case 'number':
      return typeof value === 'number'
    case 'text':
      return typeof value === 'string' && !ERROR_VALUE.test(value)
  }
}

function sheetStats(
  wb: OpenedWorkbook,
  meta: SheetMeta,
  result: RangeResult,
  rows: Scalar[][],
  formulas: Record<string, string>,
  scanned: string,
): SheetStats {
  const stats: SheetStats = {
    sheets: wb.sheets.map((s) => ({ name: s.name, rows: s.rowCount, columns: s.columnCount })),
    usedRange:
      meta.rowCount && meta.columnCount
        ? `A1:${columnLabel(meta.columnCount - 1)}${meta.rowCount}`
        : null,
    rows: meta.rowCount,
    columns: meta.columnCount,
    scanned,
    nonEmpty: 0,
    formulas: Object.keys(formulas).length,
    errors: 0,
    numbers: 0,
    text: 0,
    booleans: 0,
    merges: result.merges?.length ?? 0,
  }
  for (const row of rows) {
    for (const v of row) {
      if (v === null) continue
      stats.nonEmpty++
      if (typeof v === 'number') stats.numbers++
      else if (typeof v === 'boolean') stats.booleans++
      else if (ERROR_VALUE.test(v)) stats.errors++
      else stats.text++
    }
  }
  return stats
}

/** OOXML column widths are in characters of the default font; 7 px per character is Calibri 11. */
const PX_PER_CHAR = 7

function areaLabel(a: CellArea): string {
  return `${columnLabel(a.startColumn)}${a.startRow + 1}:${columnLabel(a.endColumn)}${a.endRow + 1}`
}

/** Notes of one sheet as read rows: a legacy note is one entry, a threaded comment adds its replies as parentId entries. */
function sheetNoteEntries(
  sheet: string,
  comments: readonly OpenedNote[] | undefined,
): SheetNoteInfo[] {
  const out: SheetNoteInfo[] = []
  for (const note of comments ?? []) {
    const address = `${columnLabel(note.column)}${note.row + 1}`
    const thread = note.thread
    if (!thread) {
      out.push({ sheet, address, author: note.author, text: note.text })
      continue
    }
    out.push({
      sheet,
      address,
      id: thread.id,
      author: thread.author,
      ...(thread.dT ? { date: thread.dT } : {}),
      text: thread.text,
      done: thread.done,
    })
    for (const reply of thread.replies) {
      out.push({
        sheet,
        address,
        id: reply.id,
        parentId: thread.id,
        author: reply.author,
        ...(reply.dT ? { date: reply.dT } : {}),
        text: reply.text,
        done: false,
      })
    }
  }
  return out
}

/** Structure the values alone do not show: panes, filter, visuals and rule counts for the sheet; merges and links for the range. */
function sheetFeatures(wb: OpenedWorkbook, meta: SheetMeta, result: RangeResult): SheetFeatures {
  return {
    frozen: meta.freeze
      ? { rows: meta.freeze.frozenRows, columns: meta.freeze.frozenColumns }
      : null,
    filter: result.autoFilter ? areaLabel(result.autoFilter) : null,
    merges: (result.merges ?? []).map(areaLabel),
    charts: (wb.visuals ?? [])
      .filter((v) => v.sheetId === meta.id && v.kind === 'chart' && v.chart)
      .map((v) => ({
        id: v.id,
        title: v.chart!.title,
        types: v.chart!.chartTypes,
        series: v.chart!.series.length,
        anchor: `${columnLabel(v.anchor.fromColumn)}${v.anchor.fromRow + 1}`,
      })),
    tables: (meta.tables ?? []).map((t) => ({ name: t.name ?? null, range: areaLabel(t.range) })),
    pivots: (meta.pivotTables ?? []).map((p) => p.outputRef),
    conditionalFormats: result.conditionalRules?.length ?? 0,
    dataValidations: result.dataValidations?.length ?? 0,
    hyperlinks: result.hyperlinks?.length ?? 0,
    notes: meta.comments?.length ?? 0,
    hiddenColumns: (meta.columnWidths ?? [])
      .filter((w) => w.hidden)
      .reduce((n, w) => n + (w.endColumn - w.startColumn + 1), 0),
    hiddenSheet: meta.hidden === true,
  }
}

function cellFormat(style: CellStyle, base: CellStyle | undefined): CellFormat | undefined {
  const out: CellFormat = {}
  if (style.bold) out.bold = true
  if (style.italic) out.italic = true
  if (style.underline) out.underline = true
  if (style.strikethrough) out.strikethrough = true
  if (style.wrapText) out.wrapText = true
  if (style.fontFamily && style.fontFamily !== base?.fontFamily) out.fontFamily = style.fontFamily
  if (style.fontSize !== undefined && style.fontSize !== base?.fontSize)
    out.fontSize = style.fontSize
  if (style.fontColor) out.fontColor = style.fontColor
  if (style.fillColor) out.fillColor = style.fillColor
  if (style.horizontalAlignment) out.horizontalAlign = style.horizontalAlignment
  if (style.verticalAlignment) out.verticalAlign = style.verticalAlignment
  if (style.numberFormat && style.numberFormat !== 'General') out.numberFormat = style.numberFormat
  return Object.keys(out).length ? out : undefined
}

// ── csv ────────────────────────────────────────────────────────────────

/** The sidecar rejects a read_range above this many cells per request (lib.rs MAX_RANGE_CELLS). */
const RANGE_CELL_CAP = 100_000
/** Same ceiling as the app's Export as CSV (MAX_CSV_EXPORT_CHARS in apps/sheets/src/shared/ipc-channels.ts). */
const MAX_CSV_CHARS = 64_000_000

export interface SheetCsv {
  sheet: string
  sheets: number
  rows: number
  columns: number
  formulas: number
  /** cells written as `{{label}}` because they are hidden from the model */
  hidden: number
  csv: string
}

/**
 * One worksheet as CSV, cell text formatted the way the grid shows it (number
 * formats applied, formulas by their cached or freshly evaluated value); the
 * same shape the app's Export as CSV writes. Rows are produced band by band so
 * a wide, sparse used range never needs a dense grid of the whole sheet.
 */
export async function sheetToCsv(
  path: string,
  opts: { sheet?: string; neutralizeFormulas?: boolean },
): Promise<SheetCsv> {
  return withOpenWorkbook(path, async (client, wb) => {
    const meta = pickSheet(wb, opts.sheet) as SheetMeta
    const styles = wb.styles ?? []
    const date1904 = wb.date1904 === true
    const columnStyles = new Map<number, number>()
    for (const span of meta.columnWidths ?? []) {
      if (span.styleIndex === undefined) continue
      for (let c = span.startColumn; c <= span.endColumn && c < meta.columnCount; c++) {
        columnStyles.set(c, span.styleIndex)
      }
    }
    const lines: string[] = []
    let chars = 0
    let formulas = 0
    let withheld = 0
    const hidden = await hiddenCells(path, wb, meta)
    if (meta.rowCount > 0 && meta.columnCount > 0) {
      const whole = {
        startRow: 0,
        endRow: meta.rowCount - 1,
        startColumn: 0,
        endColumn: meta.columnCount - 1,
      }
      for (const band of recalcBands(whole, RANGE_CELL_CAP)) {
        const r = await readRangeIndexed(client, wb.sessionId, meta.id, band)
        const height = band.endRow - band.startRow + 1
        // A ragged row retains its column indices. Escape only values that
        // exist and emit missing trailing columns as separators below.
        const grid = Array.from({ length: height }, (): string[] => [])
        // OOXML precedence: the cell's own xf, then the row default, then the column default
        const rowStyles = new Map((r.rows ?? []).map((row) => [row.row, row.styleIndex]))
        const pending: { row: number; column: number }[] = []
        for (const c of r.cells) {
          if (c.formula) formulas++
          const filled = c.formula || (c.value !== undefined && c.value !== null)
          const marker = filled ? hidden(c, rowStyles.get(c.row)) : null
          if (marker) {
            withheld++
            grid[c.row - band.startRow]![c.column] = csvField(marker, opts.neutralizeFormulas)
            continue
          }
          if (c.value === undefined || c.value === null) {
            if (c.formula) pending.push({ row: c.row, column: c.column })
            continue
          }
          const styleIndex = c.styleIndex ?? rowStyles.get(c.row) ?? columnStyles.get(c.column)
          const format = styleIndex === undefined ? undefined : styles[styleIndex]?.numberFormat
          grid[c.row - band.startRow]![c.column] = csvField(
            displayText(c.value, format, date1904),
            opts.neutralizeFormulas,
          )
        }
        if (pending.length) {
          const evaluated = await recalcRange(client, path, meta.name, boundingBox(pending))
          for (const cell of evaluated.cells) {
            const row = grid[cell.row - band.startRow]
            if (row && !row[cell.column]) {
              row[cell.column] = csvField(cell.formatted, opts.neutralizeFormulas)
            }
          }
        }
        for (const row of grid) {
          const padding = meta.columnCount - Math.max(row.length, 1)
          const line = row.join(',') + ','.repeat(Math.max(padding, 0)) + '\r\n'
          chars += line.length
          if (chars > MAX_CSV_CHARS) {
            throw new CliError(EXIT.conversion, 'sheet is too large to export as CSV', {
              limit_chars: MAX_CSV_CHARS,
            })
          }
          lines.push(line)
        }
      }
    }
    return {
      sheet: meta.name,
      sheets: wb.sheets.length,
      rows: meta.rowCount,
      columns: meta.columnCount,
      formulas,
      hidden: withheld,
      csv: lines.join(''),
    }
  })
}

/** Grid text for one value; `format` is the cell's resolved number format. */
export function displayText(value: Scalar, format: string | undefined, date1904: boolean): string {
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (value === null) return ''
  const pattern = format || 'General'
  // 1904-system workbooks store calendar dates 1462 days lower; time-only and
  // elapsed patterns ([h]:mm) show the serial's magnitude and must not shift
  const serial = date1904 && isCalendarDatePattern(pattern) ? value + 1462 : value
  return numfmt.format(pattern, serial, { throws: false })
}

function isCalendarDatePattern(pattern: string): boolean {
  try {
    const type = (numfmt.getFormatInfo(pattern) as { type?: string }).type
    return type === 'date' || type === 'datetime'
  } catch {
    return false
  }
}

// ── writing ────────────────────────────────────────────────────────────

export interface CellInput {
  sheet?: string
  cell: string
  value?: Scalar
  formula?: string
  style?: WorkbookStyleEdit
}

export interface TableInput {
  name: string
  rows: Scalar[][]
  /** `row:column` → number format for cells whose value was typed on import (ISO dates) */
  formats?: Record<string, string>
}

export interface CsvTableOptions {
  /** decimal separator used by the file; `,` also accepts `.` as a thousands separator */
  decimal?: '.' | ','
}

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30)
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/

/** Serial day number Excel stores for an ISO date or date-time; undefined for anything else. */
export function isoDateSerial(value: string): { serial: number; format: string } | undefined {
  const m = ISO_DATE.exec(value.trim())
  if (!m) return undefined
  const [y, mo, d, hh, mm, ss] = m
    .slice(1)
    .map((part) => (part === undefined ? undefined : Number(part)))
  // Keep earlier dates as CSV text. Excel's 1900 date system starts at serial 1.
  if (y === undefined || y < 1900) return undefined
  const utc = Date.UTC(y, mo! - 1, d!, hh ?? 0, mm ?? 0, ss ?? 0)
  const date = new Date(utc)
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo! - 1 || date.getUTCDate() !== d) {
    return undefined
  }
  if ((hh ?? 0) > 23 || (mm ?? 0) > 59 || (ss ?? 0) > 59) return undefined
  const days = (utc - EXCEL_EPOCH_UTC) / 86_400_000
  // Excel's 1900 date system counts a phantom 1900-02-29 (serial 60), so real
  // dates before 1900-03-01 sit one serial higher in plain-epoch arithmetic —
  // shift them back to what Excel stores, mirroring serialDateText's read side
  const serial = days - (utc < Date.UTC(1900, 2, 1) ? 1 : 0)
  const format =
    hh === undefined ? 'yyyy-mm-dd' : ss === undefined ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd hh:mm:ss'
  return { serial, format }
}

/** `1.234,5` → 1234.5 under a comma decimal; plain `1234,5` too. Leading zeros stay text as in isNumericCell. */
function commaDecimalNumber(value: string): number | undefined {
  if (!/^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(value)) return undefined
  const normalized = value.replace(/\./g, '').replace(',', '.')
  return isNumericCell(normalized) ? Number(normalized) : undefined
}

const STYLES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>'

const STYLES_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles'
const STYLES_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml'

/**
 * The blank workbook normally ships a stylesheet of its own; this tops one up for a
 * blank that does not, because the formula engine refuses to import such a package.
 * Every part is added only when missing — a second styles Override or Relationship
 * would duplicate a PartName and a Relationship Id, which makes Excel repair the file.
 */
export async function blankWorkbook(sheetName = 'Sheet1'): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await blankXlsxBuffer(sheetName))
  if (!zip.file('xl/styles.xml')) zip.file('xl/styles.xml', STYLES_XML)
  const types = await zip.file('[Content_Types].xml')!.async('string')
  if (!types.includes('PartName="/xl/styles.xml"')) {
    zip.file(
      '[Content_Types].xml',
      types.replace(
        '</Types>',
        `<Override PartName="/xl/styles.xml" ContentType="${STYLES_CONTENT_TYPE}"/></Types>`,
      ),
    )
  }
  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string')
  if (!rels.includes(`Type="${STYLES_REL_TYPE}"`)) {
    zip.file(
      'xl/_rels/workbook.xml.rels',
      rels.replace(
        '</Relationships>',
        `<Relationship Id="${nextFreeRelationshipId(rels)}" ` +
          `Type="${STYLES_REL_TYPE}" Target="styles.xml"/></Relationships>`,
      ),
    )
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

/** CSV → table; numeric-looking cells become numbers like the app's importer. */
export function csvTable(bytes: Uint8Array, name: string, opts: CsvTableOptions = {}): TableInput {
  const formats: Record<string, string> = {}
  const rows = parseCsv(decodeCsvBuffer(bytes)).map((r, rowIndex) =>
    r.map((v, columnIndex) => {
      if (opts.decimal === ',') {
        const n = commaDecimalNumber(v)
        if (n !== undefined) return n
      } else if (isNumericCell(v)) {
        return Number(v)
      }
      const date = isoDateSerial(v)
      if (!date) return v
      formats[`${rowIndex}:${columnIndex}`] = date.format
      return date.serial
    }),
  )
  return Object.keys(formats).length ? { name, rows, formats } : { name, rows }
}

/** Headers of newly imported sheets can be saved with their cells, before publishing the file. */
export function tableHeaders(tables: readonly TableInput[]): GatewayPayloads {
  const headers: GatewayPayloads = { ...EMPTY_PAYLOADS, pageSetupStates: [], filterStates: [] }
  for (const { name: sheetName, rows } of tables) {
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
    if (!width) continue
    const lastRow = Math.max(2, rows.length)
    const address = `A1:${columnLabel(width - 1)}${lastRow}`
    // Keep the same DSL validation and error index as the freeze/filter pair it replaces.
    parseGatewayOp(
      { op: 'set_filter', sheetId: sheetName, range: address },
      headers.filterStates.length * 2 + 1,
    )
    const range = { startRow: 0, startColumn: 0, endRow: lastRow - 1, endColumn: width - 1 }
    headers.pageSetupStates.push({ sheetName, frozenRows: 1, frozenColumns: 0 })
    headers.filterStates.push({
      sheetName,
      filter: { range, columns: [] },
      hiddenRows: [],
      visibilityRange: range,
    })
  }
  return headers
}

export function cellEditsFromTable(
  sheet: string,
  rows: Scalar[][],
  formats: Record<string, string> = {},
): CellEdit[] {
  const edits: CellEdit[] = []
  rows.forEach((row, r) => {
    row.forEach((raw, c) => {
      if (raw === null || raw === undefined || raw === '') return
      const numberFormat = formats[`${r}:${c}`]
      edits.push(cellEdit(sheet, r, c, raw, numberFormat ? { numberFormat } : undefined))
    })
  })
  return edits
}

function cellEdit(
  sheet: string,
  row: number,
  column: number,
  raw: Scalar,
  style?: WorkbookStyleEdit,
): CellEdit {
  const formula = typeof raw === 'string' && raw.startsWith('=') ? raw : undefined
  return {
    sheetName: sheet,
    row,
    column,
    writeValue: true,
    cell: formula ? { value: null, formula } : { value: raw },
    ...(style ? { style } : {}),
  }
}

export function cellEditsFromInputs(inputs: CellInput[], defaultSheet: string): CellEdit[] {
  return inputs.map((input, i) => {
    if (typeof input.cell !== 'string') {
      throw new CliError(EXIT.usage, `cells[${i}]: missing "cell" address (e.g. "B2")`, undefined, {
        reason: 'invalid_argument',
      })
    }
    let coords: { row: number; column: number }
    try {
      coords = parseAddressChecked(input.cell)
    } catch {
      throw new CliError(EXIT.usage, `cells[${i}]: invalid address "${input.cell}"`, undefined, {
        reason: 'invalid_argument',
      })
    }
    const raw: Scalar =
      input.formula !== undefined
        ? input.formula.startsWith('=')
          ? input.formula
          : `=${input.formula}`
        : (input.value ?? null)
    const styleOnly = input.value === undefined && input.formula === undefined
    const edit = cellEdit(input.sheet ?? defaultSheet, coords.row, coords.column, raw, input.style)
    return styleOnly ? { ...edit, writeValue: false } : edit
  })
}

export interface WriteOutcome {
  cells: number
  formulas: number
  /** false when formulas were written but the engine could not fill their cached values */
  cachedValues: boolean
  /** `Sheet!A1` of formulas left without a cached value on purpose */
  uncached?: string[]
  /** `Sheet!A1` of formulas the engine could not parse (a reference it cannot read) */
  unparsed?: string[]
  warning?: string
  /** formulas the engine could not parse — reported apart from `warning`, which is about missing functions */
  formulaError?: string
  /**
   * Formula cells that depend on the edited cells and whose cached value the
   * engine could not refresh; they keep their previous cache and recalculate
   * when the file opens in Excel.
   */
  dependentsWarning?: string
  /** side effects a program should know about that are not formula related */
  notes?: { code: string; message: string }[]
}

/**
 * Writes the edits, then evaluates the formulas on the written file and
 * re-applies the same edits with the results as cached values, so readers
 * that trust <v> (openpyxl, pandas, quick previews) see numbers too. The
 * file is complete after the first write; the cached-value pass is best
 * effort and never turns a finished write into a failure.
 */
export async function writeWorkbook(
  source: Buffer,
  edits: readonly CellEdit[],
  outputPath: string,
  opts: {
    plan?: SheetEditPlan
    structuralOps?: readonly SheetStructuralOps[]
    /** original → new sheet names applied by `plan`; the written file carries the new ones */
    renames?: Record<string, string>
    /** the declarative save payloads of the DSL ops the in-memory workbook cannot hold */
    gateway?: GatewayPayloads
    /** cached formula results to write as `<v>` (formulas untouched) */
    formulaValues?: readonly SheetFormulaValues[]
  } = {},
): Promise<WriteOutcome> {
  const { plan, structuralOps = [], renames = {}, gateway = EMPTY_PAYLOADS } = opts
  const notes: { code: string; message: string }[] = []
  // same rule as the app: a picture placed in a cell is that cell's content
  for (const image of gateway.cellImageAdditions) {
    const replaced = edits.some(
      (e) =>
        e.writeValue &&
        e.row === image.row &&
        e.column === image.column &&
        (e.sheetName === image.sheetName || renames[e.sheetName] === image.sheetName),
    )
    if (!replaced) continue
    notes.push({
      code: 'cell_value_replaced_by_picture',
      message: `${image.sheetName}!${columnLabel(image.column)}${image.row + 1} holds the in-cell picture; the value this batch wrote there was not kept`,
    })
  }
  if (edits.some((e) => e.style && styleHasThemeColor(e.style)) && !(await hasThemePart(source))) {
    // without xl/theme/theme1.xml Excel has no palette to resolve a slot against
    edits = edits.map((e) => (e.style ? { ...e, style: flattenThemeColors(e.style) } : e))
    notes.push({
      code: 'theme_colors_flattened',
      message:
        'the workbook has no theme part, so theme colors were written as their Office-theme rgb values',
    })
  }
  const save = async (formulaValues: readonly SheetFormulaValues[]): Promise<XlsxMutation> => {
    const entries = await createBufferEntrySource(source)
    const mutation = await planCellEditsToXlsx(
      entries,
      edits,
      structuralOps,
      gateway.chartEdits,
      plan,
      gateway.filterStates,
      gateway.hyperlinkEdits,
      gateway.cfStates,
      gateway.dvStates,
      gateway.sheetProtections,
      gateway.definedNamesState,
      gateway.visualAdditions,
      gateway.pageSetupStates,
      gateway.noteStates,
      gateway.tableAdditions,
      gateway.pivotAdditions,
      [],
      [],
      [],
      gateway.sparklineAdditions,
      formulaValues,
      null,
      null,
      [],
      [],
      [],
      [],
      gateway.cellImageAdditions,
    )
    if (!(await entries.has(REDACTION_PART_PATH))) return assembleWithJsZip(source, mutation)
    // the record of hidden cells fits the sheets it was written with: say so again
    const { files } = await loadSafeZip(source)
    const crcOf = (part: string) =>
      (files[part] as { _data?: { crc32?: number } } | undefined)?._data?.crc32
    return assembleWithJsZip(
      source,
      await withRedactionNote(mutation, { ...entries, crcOf }, savesSameCells(structuralOps, plan)),
    )
  }
  let first: XlsxMutation
  try {
    first = await save(opts.formulaValues ?? [])
  } catch (err) {
    // the gateway fails closed with a sentence about the file (x14 rules, name clashes, table overlaps)
    throw new CliError(
      EXIT.usage,
      `ops rejected by the workbook writer: ${(err as Error).message}`,
      undefined,
      { reason: 'op_rejected' },
    )
  }
  await atomicWriteFile(outputPath, first.buffer)
  const formulaCells = edits.filter((e) => e.cell.formula)
  const base = {
    cells: edits.length,
    formulas: formulaCells.length,
    ...(notes.length ? { notes } : {}),
  }
  // Style-only edits (and the other value-free payloads) cannot make a
  // formula cache stale; do not start the engine for them.
  const changesCellValues =
    edits.some((e) => e.writeValue) ||
    structuralOps.length > 0 ||
    // a picture placed in a cell takes the place of its value
    gateway.cellImageAdditions.length > 0
  if (!changesCellValues) return { ...base, cachedValues: true }
  if (!xlsxSidecarPath()) {
    // Without the engine a value-only edit cannot refresh formula caches.
    // Only a workbook that has formulas carries caches that can go stale;
    // claiming `cached_values: true` unseen would be a guess.
    if (formulaCells.length === 0 && !(await workbookHasFormulas(first.buffer))) {
      return { ...base, cachedValues: true }
    }
    return {
      ...base,
      cachedValues: false,
      ...(formulaCells.length === 0
        ? { dependentsWarning: DEPENDENTS_WITHOUT_ENGINE }
        : { warning: 'xlsx engine not found; formulas recalculate on open' }),
    }
  }
  try {
    const { values, uncached, unparsed, dependents, batchValues, auditSkipped } =
      await evaluateFormulas(outputPath, formulaCells, renames)
    if (values.length) {
      const second = await save(values)
      await atomicWriteFile(outputPath, second.buffer)
    }
    // A skipped audit (the engine has no 1904 date system support) means no
    // cache was compared, so no cache may be claimed current.
    const dependentsWarning = auditSkipped
      ? DEPENDENTS_NOT_AUDITED_1904
      : dependents.length
        ? `${dependents.length} formula(s) that depend on the edited cells could not be recalculated (${list(dependents)}); they keep their previous cached values and recalculate on open`
        : undefined
    if (formulaCells.length === 0) {
      return {
        ...base,
        cachedValues: !auditSkipped && dependents.length === 0,
        ...(dependentsWarning ? { dependentsWarning } : {}),
      }
    }
    if (batchValues === 0) {
      return {
        ...base,
        cachedValues: false,
        warning:
          'the engine returned no results for the written formulas; the file recalculates on open',
        ...(dependentsWarning ? { dependentsWarning } : {}),
      }
    }
    if (
      !auditSkipped &&
      uncached.length === 0 &&
      unparsed.length === 0 &&
      dependents.length === 0
    ) {
      return { ...base, cachedValues: true }
    }
    const skipped = uncached.length + unparsed.length
    return {
      ...base,
      cachedValues: !auditSkipped && skipped < formulaCells.length && dependents.length === 0,
      ...(uncached.length ? { uncached } : {}),
      ...(unparsed.length ? { unparsed } : {}),
      ...(uncached.length
        ? {
            warning: `${uncached.length} formula(s) use functions the local engine does not evaluate (${list(uncached)}); they have no cached value and recalculate on open`,
          }
        : {}),
      ...(unparsed.length
        ? {
            formulaError: `${unparsed.length} formula(s) the local engine could not parse (${list(unparsed)}); check their references — they have no cached value and recalculate on open`,
          }
        : {}),
      ...(dependentsWarning ? { dependentsWarning } : {}),
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (formulaCells.length > 0) {
      return {
        ...base,
        cachedValues: false,
        warning: `formula results not cached (${message}); the file is complete and recalculates on open`,
      }
    }
    // A value-only edit can still leave formula caches stale; without the
    // engine's answer that is only knowable from the saved package.
    if (!(await workbookHasFormulas(first.buffer))) return { ...base, cachedValues: true }
    return {
      ...base,
      cachedValues: false,
      dependentsWarning: `formula caches were not refreshed (${message}); formula cells that depend on the edited cells keep their previous cached values and recalculate on open`,
    }
  }
}

// ── external links (genoffice#2109) ────────────────────────────────────

/** The cached <v> of one formula cell: its type attribute and raw (still escaped) text. */
interface CachedFormulaValue {
  type: string | undefined
  text: string | undefined
}

/** File caches for comparison; changed types and values must both reach disk. */
async function cachedFormulaValues(
  source: Buffer,
  cells: readonly { sheet: string; row: number; column: number }[],
): Promise<Map<string, CachedFormulaValue>> {
  const out = new Map<string, CachedFormulaValue>()
  if (cells.length === 0) return out
  const wantedBySheet = new Map<string, Map<string, string>>()
  for (const cell of cells) {
    const wanted = wantedBySheet.get(cell.sheet) ?? new Map<string, string>()
    wanted.set(toA1Address(cell.row, cell.column), cell.sheet + '|' + cell.row + '|' + cell.column)
    wantedBySheet.set(cell.sheet, wanted)
  }
  const reader = await createBufferEntrySource(source)
  const cellPattern = /<c\b[^>]*?(?:\/>|>(?:(?!<\/c>)[\s\S])*<\/c>)/g
  for (const [sheet, wanted] of wantedBySheet) {
    const xml = await reader.readText(await resolveWorksheetPath(reader, sheet))
    for (const match of xml.matchAll(cellPattern)) {
      const opening = /^<c\b([^>]*)>/.exec(match[0])?.[1] ?? ''
      const address = /\br="([^"]+)"/.exec(opening)?.[1]
      const key = address === undefined ? undefined : wanted.get(address)
      if (key === undefined) continue
      out.set(key, {
        type: /\bt="(\w+)"/.exec(opening)?.[1],
        text: /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(match[0])?.[1],
      })
    }
  }
  return out
}

/** True when the file already caches exactly what the report computed. */
function cacheMatches(
  value: FormulaCachedValue,
  existing: CachedFormulaValue | undefined,
): boolean {
  if (existing === undefined || existing.text === undefined) return false
  if (typeof value === 'number') {
    if (existing.type !== undefined && existing.type !== 'n') return false
    const previous = Number(existing.text)
    // the engine and Excel agree to the precision a cached <v> carries; do not
    // rewrite a cell over the last bits of a double
    return (
      existing.text.trim() !== '' &&
      Number.isFinite(previous) &&
      Math.abs(previous - value) <= Math.max(Math.abs(previous), Math.abs(value), 1) * 1e-13
    )
  }
  if (typeof value === 'boolean') return existing.type === 'b' && (existing.text === '1') === value
  if (value !== null && typeof value === 'object') {
    return existing.type === 'e' && decodeXmlText(existing.text) === value.error
  }
  return existing.type === 'str' && decodeXlsxEscapes(decodeXmlText(existing.text)) === value
}

/** The workbook's external links, as the file stores them: index (the [n]
 * formulas use), the stored source path, the resolved local path, whether
 * that file exists, and the source's sheet names. No source is opened. */
async function cliLinkSources(client: XlsxSidecarClient, path: string, env: NodeJS.ProcessEnv) {
  const { links } = await client.listExternalLinks({ path })
  return approvedLinkSources(
    links,
    (source) => {
      assertAllowed(source, env, 'read')
      assertLocalLinkPath(source, env)
      return true
    },
    (source) => assertPackageWithinLimits(source, extension(source)),
  )
}

export async function readExternalLinks(path: string, env: NodeJS.ProcessEnv = process.env) {
  // only the existence gate is local: the sidecar reads the package
  await access(path)
  return withSidecar(async (client) => {
    // the sidecar's read command answers the link array itself (the update
    // command is the one that wraps its cells in a report object)
    return externalLinkStatusesSchema.parse(
      await client.readExternalLinks({
        path,
        allowedSources: await cliLinkSources(client, path, env),
      }),
    )
  })
}

/** Re-reads every reachable source and writes the computed values as the
 * formulas' cached <v> — formula text untouched, unreachable links keep their
 * cache. Returns what changed and what stayed behind. */
export async function updateExternalLinkCaches(
  path: string,
  outputPath: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{
  updated: number
  kept: number
  reachable: number
  broken: number
}> {
  const source = await readFile(path)
  const report = await withSidecar(async (client) =>
    externalLinksUpdateResultSchema.parse(
      await client.updateExternalLinks({
        path,
        allowedSources: await cliLinkSources(client, path, env),
      }),
    ),
  )
  const cached = await cachedFormulaValues(source, report.cells)
  const bySheet = new Map<string, { row: number; column: number; value: FormulaCachedValue }[]>()
  let kept = 0
  for (const cell of report.cells) {
    const existing = cached.get(cell.sheet + '|' + cell.row + '|' + cell.column)
    const value = externalLinkCacheValue(cell)
    // an update only rewrites what actually changed; a live value equal to the
    // cache, and a value that could not go live, both leave the cell alone
    if (value === null || cacheMatches(value, existing)) {
      kept += 1
      continue
    }
    const list = bySheet.get(cell.sheet) ?? []
    list.push({ row: cell.row, column: cell.column, value })
    bySheet.set(cell.sheet, list)
  }
  const formulaValues = [...bySheet].map(([sheetName, cells]) => ({ sheetName, cells }))
  if (formulaValues.length > 0) {
    await writeWorkbook(source, [], outputPath, { formulaValues })
  } else if (outputPath !== path) {
    // --out still gets a copy; there is just nothing to recompute in it
    await atomicWriteFile(outputPath, source)
  }
  return {
    updated: report.cells.length - kept,
    kept,
    reachable: report.links.filter((link) => link.reachable).length,
    broken: report.links.filter((link) => !link.reachable).length,
  }
}

/** What a whole-workbook recalculation did, and what it found in the result. */
export interface RecalcReport {
  /** formula cells in the workbook */
  formulas: number
  /** formula cells whose cached value was written */
  recalculated: number
  /** formula cells that cache an error after the recalculation, by error, as Sheet!A1 */
  errors: Record<string, string[]>
  /** cells where the engine computes an error but the file caches a value: the file's is kept */
  disagreed: string[]
  /** formulas that read another workbook: their last stored value is kept, as Excel does offline */
  external: string[]
}

/** Stands in for a missing cached value, so that the engine lists the formula whatever it computes. */
const UNCACHED_MARK = '__uniwork_uncached__'

/**
 * Recalculates every formula in the workbook with the local engine and writes
 * the results as the formulas' cached values, formula text untouched, through
 * the same writer the app saves with: what a workbook made without cached
 * values (by a library, by hand) needs before it is read or sent. It is all or
 * nothing: a formula the engine cannot compute leaves the file unwritten, since
 * other formulas may have turned that failure into an ordinary value, and so
 * does a changed array result, which cannot be rewritten. All values come from
 * one evaluation, so random numbers and the formulas that read them agree. A
 * formula with no cached value takes whatever Excel error the engine computes;
 * one that caches a value the engine turns into an error keeps the file's, and
 * then nothing else may be written either. With `fresh` the output is a new
 * file: one that appeared since the command started is left alone.
 */
export async function recalcWorkbook(
  path: string,
  outputPath: string,
  opts: { fresh?: boolean } = {},
): Promise<RecalcReport> {
  const source = await readFile(path)
  if (!xlsxSidecarPath()) {
    throw new CliError(EXIT.app, 'the xlsx formula engine was not found', {
      hint: 'install UniWork Office, or set XLSX_SIDECAR_PATH to the xlsx-sidecar executable',
    })
  }
  const scratch = await mkdtemp(join(tmpdir(), 'uniwork-recalc-'))
  try {
    // the engine reads this copy, never the live file, which may change meanwhile
    const snapshot = join(scratch, 'source.xlsx')
    await writeFile(snapshot, source)
    const marked = join(scratch, 'marked.xlsx')
    const audited = (await rewriteFormulaCells(source, marked, markUncached)) ? marked : snapshot
    const r = await withSidecar(
      async (client) =>
        (await client.recalcCells({
          path: audited,
          edits: [],
          reads: [],
          reportStale: true,
        })) as RecalcResult,
    )
    if (r.auditSkipped) {
      throw new CliError(
        EXIT.conversion,
        'this workbook uses the 1904 date system, which the local formula engine does not implement; nothing was recalculated',
        undefined,
        { reason: 'unsupported' },
      )
    }
    const formulas = await readFormulaCells(source)
    const external = await assertComputable(snapshot, source, formulas, scratch)
    const address = (cell: { sheet: string; row: number; column: number }) =>
      `${cell.sheet}!${toA1Address(cell.row, cell.column)}`
    const spills = (r.staleSpillCells ?? []).map(address)
    if (spills.length > 0) throw arraysChanged(spills)

    const unrefreshed = r.staleUnrefreshed ?? []
    // The checks above ran evaluations of their own: with random numbers this one
    // can take a branch they did not.
    const failures = [...(r.stale ?? []), ...unrefreshed]
      .filter((cell) => cell.isError && ENGINE_FAILURES.has(cell.formatted))
      .map(address)
    if (failures.length > 0) throw uncomputable(failures)
    const cached = await cachedFormulaValues(source, unrefreshed)
    const bySheet = new Map<string, { row: number; column: number; value: FormulaCachedValue }[]>()
    const write = (cell: RecalcCell) => {
      const list = bySheet.get(cell.sheet) ?? []
      // a formula that computes the empty string (IF(A1="","",…)) caches it as text, not as
      // nothing: an uncached cell is one the engine left without an answer
      const empty =
        !cell.isError && cell.boolean === undefined && cell.number == null && cell.formatted === ''
      list.push({ row: cell.row, column: cell.column, value: empty ? '' : cachedValueFor(cell) })
      bySheet.set(cell.sheet, list)
    }
    const disagreed: string[] = []
    for (const cell of r.stale ?? []) write(cell)
    for (const cell of unrefreshed) {
      const existing = cached.get(cell.sheet + '|' + cell.row + '|' + cell.column)
      // with no cache of its own there is no value Excel computed to protect
      if (holdsValue(existing)) disagreed.push(address(cell))
      else write(cell)
    }
    const values = [...bySheet].map(([sheetName, cells]) => ({ sheetName, cells }))
    if (disagreed.length > 0 && values.length > 0) {
      throw new CliError(
        EXIT.conversion,
        `the local engine computes an error where the file caches a value (${list(disagreed)}), so other results cannot be trusted; nothing was written`,
        { disagreed },
        { reason: 'unsupported' },
      )
    }
    let written = source
    let result = formulas
    if (values.length > 0) {
      const draft = join(scratch, 'draft.xlsx')
      await writeWorkbook(source, [], draft, { formulaValues: values })
      written = await readFile(draft)
      result = await readFormulaCells(written)
    }
    const uncached = result
      .filter((cell) => !holdsValue(cell.cached))
      .map((cell) => `${cell.sheet}!${cell.a1}`)
    if (uncached.length > 0) throw uncomputable(uncached)
    if (written !== source || outputPath !== path) {
      if (!(await readFile(path)).equals(source)) {
        throw new CliError(
          EXIT.file,
          'the workbook changed while it was being recalculated; nothing was written',
          undefined,
          { suggestion: 'run the command again' },
        )
      }
      if (opts.fresh) await publishNew(outputPath, written, scratch)
      else await atomicWriteFile(outputPath, written)
    }
    const errors: Record<string, string[]> = {}
    for (const cell of result) {
      if (cell.cached.type !== 'e') continue
      ;(errors[decodeXmlText(cell.cached.text!)] ??= []).push(`${cell.sheet}!${cell.a1}`)
    }
    return {
      formulas: formulas.length,
      recalculated: values.reduce((sum, sheet) => sum + sheet.cells.length, 0),
      errors,
      disagreed,
      external,
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** Writes a new file; refuses, as at the start of the command, one that is there by now. */
async function publishNew(outputPath: string, bytes: Buffer, scratch: string): Promise<void> {
  const staged = join(scratch, 'output.xlsx')
  await writeFile(staged, bytes)
  try {
    await atomicCopyFileExclusive(staged, outputPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    throw new CliError(
      EXIT.file,
      `output exists: ${outputPath} (use --force to overwrite)`,
      undefined,
      {
        reason: 'output_exists',
        suggestion: 'pass --force to overwrite, or choose another --out',
      },
    )
  }
}

/**
 * Whether a formula's cached <v> holds a value. A library that writes formulas
 * without computing them leaves an empty <v></v>: that is no value, unless the
 * cell says it is a string, whose result may be the empty string.
 */
function holdsValue(cached: CachedFormulaValue | undefined): boolean {
  if (cached?.text === undefined) return false
  return cached.text !== '' || cached.type === 'str'
}

interface FormulaCell {
  sheet: string
  a1: string
  /** formula text; the first cell's for the followers of a shared formula */
  formula: string
  /** the range an array formula fills, as written */
  array: string | undefined
  cached: CachedFormulaValue
}

const CELL_PATTERN = /<c\b[^>]*?(?:\/>|>(?:(?!<\/c>)[\s\S])*<\/c>)/g

function cachedIn(cell: string): CachedFormulaValue {
  return {
    type: /^<c\b[^>]*?\st="(\w+)"/.exec(cell)?.[1],
    text: /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cell)?.[1],
  }
}

/** Every formula cell of the workbook as the file stores it. */
async function readFormulaCells(source: Buffer): Promise<FormulaCell[]> {
  const reader = await createBufferEntrySource(source)
  const out: FormulaCell[] = []
  for (const { name } of parseSheetElements(await reader.readText('xl/workbook.xml'))) {
    const xml = await reader.readText(await resolveWorksheetPath(reader, name))
    const shared = new Map<string, string>()
    for (const [cell] of xml.matchAll(CELL_PATTERN)) {
      const element = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(cell)
      if (!element) continue
      const attributes = element[1]!
      let formula = decodeXmlText(element[2] ?? '')
      const group = /\bsi="(\d+)"/.exec(attributes)?.[1]
      if (group !== undefined) {
        if (formula) shared.set(group, formula)
        else formula = shared.get(group) ?? ''
      }
      out.push({
        sheet: name,
        a1: /^<c\b[^>]*?\sr="([^"]+)"/.exec(cell)?.[1] ?? '?',
        formula,
        array: /\bt="array"/.test(attributes) ? /\bref="([^"]+)"/.exec(attributes)?.[1] : undefined,
        cached: cachedIn(cell),
      })
    }
  }
  return out
}

/** Puts the mark where a formula cell has no value; other cells pass unchanged. */
function markUncached(cell: string): string {
  if (holdsValue(cachedIn(cell))) return cell
  return cell
    .replace(/^<c\b[^>]*>/, (open) => open.replace(/\st="\w*"/, '').replace(/^<c/, '<c t="str"'))
    .replace(/<v\b[^>]*?(?:\/>|>[\s\S]*?<\/v>)/, '')
    .replace(/<\/c>$/, `<v>${UNCACHED_MARK}</v></c>`)
}

/** A copy of the workbook with its formula cells rewritten; false, and no copy, when none changed. */
async function rewriteFormulaCells(
  source: Buffer,
  target: string,
  rewrite: (cell: string) => string,
): Promise<boolean> {
  const reader = await createBufferEntrySource(source)
  const zip = await loadSafeZip(source)
  let changed = false
  for (const { name } of parseSheetElements(await reader.readText('xl/workbook.xml'))) {
    const part = await resolveWorksheetPath(reader, name)
    const xml = await reader.readText(part)
    const next = xml.replace(CELL_PATTERN, (cell) => (/<f\b/.test(cell) ? rewrite(cell) : cell))
    if (next === xml) continue
    zip.file(part, next)
    changed = true
  }
  if (changed) await writeFile(target, await zip.generateAsync({ type: 'nodebuffer' }))
  return changed
}

/** The cell with every error trap of its formula replaced by one that passes the error through. */
function openErrorTraps(cell: string): string {
  return cell.replace(
    /(<f\b[^>]*?(?<!\/)>)([\s\S]*?)(<\/f>)/,
    (match, open: string, body: string, close: string) => {
      const formula = decodeXmlText(body)
      const bare = withoutErrorTraps(formula)
      if (bare === formula) return match
      const escaped = bare.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      return open + escaped + close
    },
  )
}

const uncomputable = (cells: readonly string[]) =>
  new CliError(
    EXIT.conversion,
    `the local engine cannot compute ${cells.length} formula(s) (${list(cells)}): a function, name or reference it does not support; nothing was written`,
    { uncomputed: cells },
    { reason: 'unsupported', suggestion: 'open the file in Excel, which computes them' },
  )

const arraysChanged = (cells: readonly string[]) =>
  new CliError(
    EXIT.conversion,
    `${cells.length} cell(s) filled by an array formula need a new value (${list(cells)}), which only Excel can write; nothing was written`,
    { arrays: cells },
    { reason: 'unsupported', suggestion: 'open the file in Excel and save it' },
  )

/**
 * Throws unless the engine can compute every formula: none calls a function or
 * uses a name it does not have, none fails when read, with or without its error
 * traps, and every array result is in the file. Returns the formulas that read
 * another workbook, whose stored value the engine keeps.
 */
async function assertComputable(
  path: string,
  source: Buffer,
  formulas: readonly FormulaCell[],
  scratch: string,
): Promise<string[]> {
  const address = (cell: FormulaCell) => `${cell.sheet}!${cell.a1}`
  const unknown = await unknownFunctions(formulas, scratch)
  const names = await unsupportedNames(source)
  const failed = new Set(
    formulas
      .filter(
        (cell) =>
          calledFunctions(cell.formula).some((n) => unknown.has(n.toLowerCase())) ||
          (names.size > 0 && usedNames(cell.formula).some((n) => names.has(n.toLowerCase()))),
      )
      .map(address),
  )
  const external: string[] = []
  const files = [path]
  const untrapped = join(scratch, 'untrapped.xlsx')
  if (await rewriteFormulaCells(source, untrapped, openErrorTraps)) files.push(untrapped)
  for (const file of files) {
    const read = await readCells(file, formulas)
    for (const cell of formulas) {
      const result = read.get(address(cell))
      // no answer at all, or one the engine took from the file instead of computing it
      if (!result?.isFormula) {
        if (!result || !readsAnotherWorkbook(cell.formula) || !holdsValue(cell.cached))
          failed.add(address(cell))
        else if (file === path) external.push(address(cell))
      } else if (result.isError && ENGINE_FAILURES.has(result.formatted)) {
        failed.add(address(cell))
      }
    }
  }
  if (failed.size > 0) throw uncomputable([...failed])
  const incomplete = await incompleteArrays(source, formulas)
  if (incomplete.length > 0) throw arraysChanged(incomplete)
  return external
}

/** What the engine makes of each given cell, keyed Sheet!A1, from one evaluation of the file. */
async function readCells(
  file: string,
  cells: readonly FormulaCell[],
): Promise<Map<string, RecalcCell>> {
  const out = new Map<string, RecalcCell>()
  await withSidecar(async (client) => {
    for (const reads of recalcReads(cells)) {
      const r = (await client.recalcCells({ path: file, edits: [], reads })) as RecalcResult
      for (const cell of r.cells)
        out.set(`${cell.sheet}!${toA1Address(cell.row, cell.column)}`, cell)
    }
  })
  return out
}

/**
 * The read requests for scattered cells: runs down each column, as many per
 * request as its cell limit allows. A box around the cells would read the whole
 * grid for two formulas in opposite corners.
 */
export function recalcReads(
  cells: readonly { sheet: string; a1: string }[],
  cap = RECALC_CELL_CAP,
): { sheet: string; range: Bounds }[][] {
  const points = cells
    .map((cell) => ({ sheet: cell.sheet, ...parseAddress(cell.a1) }))
    .sort((a, b) => a.sheet.localeCompare(b.sheet) || a.column - b.column || a.row - b.row)
  const requests: { sheet: string; range: Bounds }[][] = []
  let size = cap
  for (const { sheet, row, column } of points) {
    const last = requests.at(-1)?.at(-1)
    if (size < cap && last?.sheet === sheet && last.range.startColumn === column) {
      if (last.range.endRow === row) continue
      if (last.range.endRow === row - 1) {
        last.range.endRow = row
        size += 1
        continue
      }
    }
    if (size >= cap) {
      requests.push([])
      size = 0
    }
    const range = { startRow: row, endRow: row, startColumn: column, endColumn: column }
    requests.at(-1)!.push({ sheet, range })
    size += 1
  }
  return requests
}

/** Array formulas with a cell in their range that holds no value: a new one cannot be written there. */
async function incompleteArrays(
  source: Buffer,
  formulas: readonly FormulaCell[],
): Promise<string[]> {
  const arrays = formulas.filter((cell) => cell.array?.includes(':'))
  if (arrays.length === 0) return []
  const reader = await createBufferEntrySource(source)
  const valued = new Map<string, { row: number; column: number }[]>()
  for (const sheet of new Set(arrays.map((cell) => cell.sheet))) {
    const xml = await reader.readText(await resolveWorksheetPath(reader, sheet))
    const cells: { row: number; column: number }[] = []
    for (const [cell] of xml.matchAll(CELL_PATTERN)) {
      const a1 = /^<c\b[^>]*?\sr="([^"]+)"/.exec(cell)?.[1]
      if (a1 && (/<f\b/.test(cell) || holdsValue(cachedIn(cell)))) cells.push(parseAddress(a1))
    }
    valued.set(sheet, cells)
  }
  return arrays
    .filter((cell) => {
      const [from, to] = cell.array!.split(':').map((a1) => parseAddress(a1))
      const area = (to!.row - from!.row + 1) * (to!.column - from!.column + 1)
      let held = 0
      for (const { row, column } of valued.get(cell.sheet)!) {
        if (row >= from!.row && row <= to!.row && column >= from!.column && column <= to!.column)
          held += 1
      }
      return held < area
    })
    .map((cell) => `${cell.sheet}!${cell.a1}`)
}

/** The defined names (lower case) that stand for anything but one plain range of this workbook. */
async function unsupportedNames(source: Buffer): Promise<Set<string>> {
  const reader = await createBufferEntrySource(source)
  const xml = await reader.readText('xl/workbook.xml')
  const out = new Set<string>()
  for (const match of xml.matchAll(/<definedName\b([^>]*?)(?:\/>|>([\s\S]*?)<\/definedName>)/g)) {
    const name = /\bname="([^"]*)"/.exec(match[1]!)?.[1]
    if (name && !isPlainRange(decodeXmlText(match[2] ?? '')))
      out.add(decodeXmlText(name).toLowerCase())
  }
  return out
}

/** The called names (lower case) the engine does not know: each is asked as `NAME()`. */
async function unknownFunctions(
  formulas: readonly FormulaCell[],
  scratch: string,
): Promise<Set<string>> {
  const names = new Map<string, string>()
  for (const cell of formulas) {
    for (const name of calledFunctions(cell.formula)) names.set(name.toLowerCase(), name)
  }
  const unknown = new Set<string>()
  if (names.size === 0) return unknown
  const blank = await blankWorkbook('Probe')
  let probes = 0
  const ask = async (batch: readonly string[]): Promise<void> => {
    const zip = await loadSafeZip(blank)
    const part = await resolveWorksheetPath(await createBufferEntrySource(blank), 'Probe')
    const rows = batch
      .map((name, i) => `<row r="${i + 1}"><c r="A${i + 1}"><f>${name}()</f></c></row>`)
      .join('')
    const xml = await zip.file(part)!.async('string')
    zip.file(
      part,
      xml.replace(
        /<sheetData\s*\/>|<sheetData>[\s\S]*?<\/sheetData>/,
        () => `<sheetData>${rows}</sheetData>`,
      ),
    )
    const file = join(scratch, `functions-${probes++}.xlsx`)
    await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }))
    let values: Awaited<ReturnType<typeof computedValues>>
    try {
      const bounds = { startRow: 0, endRow: batch.length - 1, startColumn: 0, endColumn: 0 }
      values = await computedValues(file, 'Probe', bounds)
    } catch {
      // Some known functions crash the engine when called empty (LARGE, SMALL), and one
      // crash fails the whole request: halve until it stands alone. A name the engine
      // does not know only ever answers #NAME?, so the one that crashed is known.
      if (batch.length === 1) return
      const half = batch.length >> 1
      await ask(batch.slice(0, half))
      await ask(batch.slice(half))
      return
    }
    batch.forEach((name, i) => {
      if (values.get(`${i}|0`)?.value === '#NAME?') unknown.add(name.toLowerCase())
    })
  }
  await ask([...names.values()])
  return unknown
}

/** Breaks the given 1-based link indices: every formula referencing them
 * becomes the literal its cached value holds, the links' parts disappear,
 * and the surviving [m] indices renumber. */
export async function breakExternalLinks(
  path: string,
  outputPath: string,
  rawIndices: readonly number[],
): Promise<{ removedLinks: number }> {
  // --break 1,1 is one link, not two
  const indices = [...new Set(rawIndices)]
  const source = await readFile(path)
  const mutation = await planExternalLinkBreak(await createBufferEntrySource(source), indices)
  const result = await assembleWithJsZip(source, mutation)
  await atomicWriteFile(outputPath, result.buffer)
  return { removedLinks: indices.length }
}

/**
 * `#NAME?` from the local engine means "a function it does not implement" at
 * least as often as a typo, and `#ERROR!` is the engine's own failure, not an
 * Excel error: neither result is cached. The cell keeps its formula and no
 * <v>, and Excel computes it on open (fullCalcOnLoad).
 */
/** The engine knows the syntax but not the function: Excel computes it on open. */
const UNKNOWN_FUNCTION_RESULT = '#NAME?'
/** The engine could not parse the formula at all — a reference it cannot read, not a missing function. */
const UNPARSED_RESULT = '#ERROR!'
/** Value edit without the engine: formula caches it depends on stay as they are. */
const DEPENDENTS_WITHOUT_ENGINE =
  'the xlsx engine was not found, so formula cells that depend on the edited cells keep their previous cached values; they recalculate when the file opens in Excel'
/**
 * The engine has no 1904 date system support, so it cannot tell whether this
 * workbook's caches are stale: the audit is skipped and nothing is claimed.
 */
const DEPENDENTS_NOT_AUDITED_1904 =
  'this workbook uses the 1904 date system, which the local formula engine does not implement, so it cannot tell which formula caches the edits left stale; cells that depend on the edited cells keep their previous cached values and recalculate when the file opens in Excel'
const list = (cells: readonly string[]) =>
  cells.slice(0, 3).join(', ') + (cells.length > 3 ? ', …' : '')

interface FormulaEvaluation {
  /** cached values to write back: the batch's formulas plus stale dependents */
  values: SheetFormulaValues[]
  uncached: string[]
  unparsed: string[]
  /** `Sheet!A1` of formula cells whose stale cache the engine could not refresh */
  dependents: string[]
  /** how many of the formulas written in this batch produced a value */
  batchValues: number
  /** set when the engine declined the stale-cache audit (see RecalcResult) */
  auditSkipped?: RecalcAuditSkip
}

/**
 * The cached value a cell's result becomes in the `<v>` patch: typed when the
 * engine typed the result (error → `t="e"`, boolean → `t="b"` with the
 * numeric 0/1, number as is), the display string otherwise. A boolean typed
 * as text would cache `TRUE`/`FALSE` as `t="str"`, which Excel shows
 * left-aligned until it recalculates.
 */
function cachedValueFor(cell: RecalcCell): FormulaCachedValue {
  if (cell.isError) return { error: cell.formatted }
  if (cell.boolean !== undefined) return cell.boolean
  return cell.number ?? (cell.formatted === '' ? null : cell.formatted)
}

/**
 * One sidecar process per call: read the batch formulas' results and, from the
 * same import, every other formula cell whose cached `<v>` the edits left
 * stale. The engine evaluates the whole workbook, so dependents are found
 * without walking a reference graph — indirect and cross-sheet references
 * included. Cells whose result the engine cannot express (#NAME?/#ERROR!),
 * exactly like the batch path, keep the file's cached value.
 */
async function evaluateFormulas(
  path: string,
  formulaCells: readonly CellEdit[],
  renames: Record<string, string>,
): Promise<FormulaEvaluation> {
  const bySheet = new Map<string, CellEdit[]>()
  for (const e of formulaCells) {
    const cells = bySheet.get(e.sheetName)
    if (cells) cells.push(e)
    else bySheet.set(e.sheetName, [e])
  }
  // edits carry the file's original sheet names; the written file has the renamed ones
  const cellKey = (sheet: string, cell: { row: number; column: number }) =>
    sheet + ' ' + cell.row + ' ' + cell.column
  const wanted = new Set(formulaCells.map((c) => cellKey(c.sheetName, c)))
  const originalName = (written: string) =>
    Object.entries(renames).find(([, after]) => after === written)?.[0] ?? written
  return withSidecar(async (client) => {
    const out: SheetFormulaValues[] = []
    const uncached: string[] = []
    const unparsed: string[] = []
    const dependents: string[] = []
    let audit: RecalcResult | undefined
    let batchValues = 0
    if (bySheet.size === 0) {
      audit = (await client.recalcCells({
        path,
        edits: [],
        reads: [],
        reportStale: true,
      })) as RecalcResult
    }
    for (const [sheet, cells] of bySheet) {
      const evaluated = await recalcRange(
        client,
        path,
        renames[sheet] ?? sheet,
        boundingBox(cells),
        !audit,
      )
      audit ??= evaluated
      const values = evaluated.cells
        .filter((cell) => wanted.has(cellKey(originalName(cell.sheet), cell)))
        .map((cell) => {
          // Both leave the cell without a cached value — the file is correct
          // and Excel recomputes on open — but they have different causes and
          // the caller reports them apart.
          if (cell.isError && cell.formatted === UNKNOWN_FUNCTION_RESULT) {
            uncached.push(`${sheet}!${toA1Address(cell.row, cell.column)}`)
            return { row: cell.row, column: cell.column, value: null }
          }
          if (cell.isError && cell.formatted === UNPARSED_RESULT) {
            unparsed.push(`${sheet}!${toA1Address(cell.row, cell.column)}`)
            return { row: cell.row, column: cell.column, value: null }
          }
          return { row: cell.row, column: cell.column, value: cachedValueFor(cell) }
        })
      // the refresh is keyed like the edits, by the file's original sheet name
      if (values.length) {
        out.push({ sheetName: sheet, cells: values })
        batchValues += values.length
      }
    }
    const { stale, staleSpillCells, staleUnrefreshed, auditSkipped } = audit ?? {}
    // A skipped audit is a normal answer — the engine cannot judge this
    // workbook (a date system it does not implement) — while a missing answer
    // after asking for one is a contract violation.
    if (auditSkipped) {
      return { values: out, uncached, unparsed, dependents, batchValues, auditSkipped }
    }
    if (stale === undefined) throw new Error('the xlsx engine did not report stale formulas')
    // Every other formula cell the import found stale is a dependent of the
    // edit. Refresh the ones with a usable result; report the rest honestly.
    const dependentsBySheet = new Map<string, SheetFormulaValues['cells'][number][]>()
    for (const cell of stale) {
      const sheet = originalName(cell.sheet)
      if (wanted.has(cellKey(sheet, cell))) continue
      if (
        cell.isError &&
        (cell.formatted === UNKNOWN_FUNCTION_RESULT || cell.formatted === UNPARSED_RESULT)
      ) {
        dependents.push(`${sheet}!${toA1Address(cell.row, cell.column)}`)
        continue
      }
      const value: FormulaCachedValue = cachedValueFor(cell)
      const cells = dependentsBySheet.get(sheet) ?? []
      cells.push({ row: cell.row, column: cell.column, value })
      dependentsBySheet.set(sheet, cells)
    }
    for (const [sheet, cells] of dependentsBySheet) out.push({ sheetName: sheet, cells })
    // Spill cells belong to an array formula but carry no formula of their
    // own, so the cached-value patch cannot rewrite them. Report them through
    // the same path as the other unrefreshable dependents.
    for (const group of [staleSpillCells, staleUnrefreshed]) {
      for (const cell of group ?? []) {
        const sheet = originalName(cell.sheet)
        if (!wanted.has(cellKey(sheet, cell)))
          dependents.push(sheet + '!' + toA1Address(cell.row, cell.column))
      }
    }
    return { values: out, uncached, unparsed, dependents, batchValues }
  })
}

interface Bounds {
  startRow: number
  endRow: number
  startColumn: number
  endColumn: number
}

function boundingBox(cells: readonly { row: number; column: number }[]): Bounds {
  // a loop, not Math.min(...spread): a large uncached window would overflow the call stack
  const box = { startRow: Infinity, endRow: -Infinity, startColumn: Infinity, endColumn: -Infinity }
  for (const c of cells) {
    if (c.row < box.startRow) box.startRow = c.row
    if (c.row > box.endRow) box.endRow = c.row
    if (c.column < box.startColumn) box.startColumn = c.column
    if (c.column > box.endColumn) box.endColumn = c.column
  }
  return box
}

/** The sidecar rejects a recalc read above this many cells per request (recalc.rs MAX_RECALC_READ_CELLS). */
export const RECALC_CELL_CAP = 20_000

/** Splits a rectangle into row (and, for very wide ranges, column) bands that each fit the cap. */
export function recalcBands(bounds: Bounds, cap = RECALC_CELL_CAP): Bounds[] {
  const width = bounds.endColumn - bounds.startColumn + 1
  const bands: Bounds[] = []
  const colStep = Math.min(width, cap)
  for (let c0 = bounds.startColumn; c0 <= bounds.endColumn; c0 += colStep) {
    const c1 = Math.min(bounds.endColumn, c0 + colStep - 1)
    const rowStep = Math.max(1, Math.floor(cap / (c1 - c0 + 1)))
    for (let r0 = bounds.startRow; r0 <= bounds.endRow; r0 += rowStep) {
      bands.push({
        startRow: r0,
        endRow: Math.min(bounds.endRow, r0 + rowStep - 1),
        startColumn: c0,
        endColumn: c1,
      })
    }
  }
  return bands
}

async function recalcRange(
  client: XlsxSidecarClient,
  path: string,
  sheet: string,
  bounds: Bounds,
  reportStale = false,
): Promise<RecalcResult> {
  let result: RecalcResult | undefined
  // one band per request: the recalc worker is single-flight
  for (const range of recalcBands(bounds)) {
    const r = (await client.recalcCells({
      path,
      edits: [],
      reads: [{ sheet, range }],
      // the audit compares against the caches a fresh import staged, so only
      // the first request of the sidecar process can carry it
      ...(reportStale && !result ? { reportStale: true } : {}),
    })) as RecalcResult
    if (!result) result = r
    else for (const cell of r.cells) result.cells.push(cell)
  }
  return result ?? { cells: [] }
}

/**
 * Whether the saved package carries any formula at all. Used only when the
 * engine is missing or failed: without it a value-only edit cannot know
 * whether dependent caches may be stale. JSZip is already the writer, so this
 * decompresses the worksheet parts rather than trusting a guess.
 */
async function workbookHasFormulas(buffer: Buffer): Promise<boolean> {
  const zip = await loadSafeZip(buffer)
  for (const name of Object.keys(zip.files)) {
    if (!name.startsWith('xl/worksheets/') || !name.endsWith('.xml')) continue
    const part = zip.file(name)
    if (part && /<f[\s/>]/.test(await part.async('string'))) return true
  }
  return false
}

/** What the workbook engine computes for a range of the file on disk, keyed `row|column` (0-based). */
export async function computedValues(
  path: string,
  sheet: string,
  bounds: Bounds,
): Promise<Map<string, { value: Scalar; isError: boolean }>> {
  const out = new Map<string, { value: Scalar; isError: boolean }>()
  await withSidecar(async (client) => {
    const { cells } = await recalcRange(client, path, sheet, bounds)
    for (const cell of cells) {
      out.set(`${cell.row}|${cell.column}`, {
        value: cell.boolean ?? cell.number ?? (cell.formatted === '' ? null : cell.formatted),
        isError: cell.isError === true,
      })
    }
  })
  return out
}

/** Multi-sheet plan for a fresh workbook whose blank already carries `first`. */
export function additionPlan(first: string, others: readonly string[]): SheetEditPlan | undefined {
  if (others.length === 0) return undefined
  return {
    renames: [],
    additions: others.map((name) => ({ name })),
    removals: [],
    order: [first, ...others],
  }
}
