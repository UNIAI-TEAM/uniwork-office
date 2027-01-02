/**
 * Read-only workbook views for the AI skill layer (read_cells, read_formats,
 * sheet feature reports, and the active-sheet context block). Extracted from
 * App.tsx; the App component wires these into SheetsSkillDeps with a
 * WorkbookReadContext closing over its refs.
 */
import type { IRange } from '@univerjs/core'
import { columnLabel, parseAddress } from '@genoffice/xlsx-gateway/domain/cell-address'
import { MAX_PATCH_ENTRY_BYTES } from '../../shared/desktop-api'
import type { InMemoryWorkbookAdapter } from '@genoffice/xlsx-gateway/domain/in-memory-workbook'
import type { CellFormatState, CellScalar } from '@genoffice/xlsx-gateway/domain/workbook.types'
import { planFileTableRegistrations } from '../file-tables'
import { withCanonicalNumbers } from '../number-separators'
import { toSelectionFormat } from '../selection-format'
import { plainCellValue } from '../edit-journal'
import { lazyCellReader, modelCellValue, unsupportedFunctionNames } from '../univer-sync'
import {
  classifyCellType,
  formulaProvenance,
  isGeneralFormat,
  type CellRead,
  type FormulaProvenance,
} from './cell-read'
import { lazySheetScreenExtent, type LazyWorkbookState, type UniverRuntime } from '../univer-state'
import type { ActiveSheetInfo, FrozenSelection } from './tools'
import { NO_REDACTIONS, placeholderSource, type RedactionIndex } from './redact'

/** The App refs the readers need; passed per call so they never go stale. */
export interface WorkbookReadContext {
  univerRef: { readonly current: UniverRuntime | null }
  lazyWorkbookRef: { readonly current: LazyWorkbookState | null }
  adapterRef: { readonly current: InMemoryWorkbookAdapter }
  /**
   * The cells the reader withheld from the model. Optional so a workbook that
   * hides nothing costs nothing: `redactionsOf` falls back to NO_REDACTIONS and
   * every reader below behaves exactly as it did before the feature existed.
   */
  redactionIndexRef?: { readonly current: RedactionIndex | null } | undefined
}

/// The workbook's withheld cells, or the shared "nothing withheld" index.
export function redactionsOf(ctx: WorkbookReadContext): RedactionIndex {
  return ctx.redactionIndexRef?.current ?? NO_REDACTIONS
}

/// Feature-state report for the AI: what already exists before it edits.
/// Each section is independent so one facade failure never hides the rest.
export function readSheetFeatures(ctx: WorkbookReadContext, sheetIdInput?: string): string {
  const workbook = ctx.univerRef.current?.univerAPI.getActiveWorkbook()
  if (!workbook) return 'No workbook is currently open.'
  const worksheet =
    sheetIdInput === undefined
      ? workbook.getActiveSheet()
      : workbook.getSheetBySheetId(sheetIdInput)
  if (!worksheet) return `Unknown sheet: ${sheetIdInput}`
  const sheetId = worksheet.getSheetId()
  const redactions = redactionsOf(ctx)
  const state = ctx.lazyWorkbookRef.current
  const a1 = (range: IRange): string =>
    `${columnLabel(range.startColumn)}${range.startRow + 1}:${columnLabel(range.endColumn)}${range.endRow + 1}`
  const holdsWithheld = (range: IRange): boolean =>
    !redactions.isEmpty &&
    redactions
      .marksFor(sheetId)
      .some(
        (mark) =>
          mark.startRow <= range.endRow &&
          mark.endRow >= range.startRow &&
          mark.startColumn <= range.endColumn &&
          mark.endColumn >= range.startColumn,
      )
  const lines: string[] = [`Feature state of sheet ${worksheet.getSheetName()} (id=${sheetId}):`]

  const fileMeta = state?.file.sheets.find((sheet) => sheet.id === sheetId)
  const hidden = state?.editJournal.sheets.hidden.get(sheetId) ?? fileMeta?.hidden ?? false
  const isProtected =
    state?.editJournal.sheetProtection.get(sheetId) ??
    state?.sheetProtections.get(sheetId)?.protected ??
    false
  const status = [
    fileMeta?.veryHidden ? 'veryHidden (cannot be unhidden)' : hidden ? 'hidden' : 'visible',
    isProtected ? 'protected' : 'unprotected',
  ]
  try {
    const freeze = worksheet.getFreeze()
    if (freeze.ySplit > 0 || freeze.xSplit > 0) {
      status.push(`frozen: first ${freeze.ySplit} row(s), ${freeze.xSplit} column(s)`)
    }
  } catch {
    // freeze state unavailable
  }
  lines.push(`Status: ${status.join(', ')}`)

  // AutoFilter/DV install from the file only once the sheet finishes
  // indexing (captureSheetFileState marks that by filling sheetProtections),
  // so until then the grid-backed sections below under-report.
  if (fileMeta && state && !state.sheetProtections.has(sheetId)) {
    lines.push(
      '⚠️ This sheet is still indexing: the AutoFilter / conditional formatting / data validation ' +
        'sections below may be missing rules that exist in the file. Do NOT modify or clear those ' +
        'features based on this read — retry after indexing completes.',
    )
  }

  const tableLines: string[] = []
  if (state) {
    for (const table of planFileTableRegistrations(state.file.sheets)) {
      if (table.sheetId !== sheetId) continue
      tableLines.push(
        `- ${table.tableName}: ${a1(table.range)} columns[${(table.columns ?? []).join(', ')}] (from file; structure read-only)`,
      )
    }
    for (const table of state.editJournal.tableAdds) {
      if (table.sheetId !== sheetId) continue
      tableLines.push(
        `- ${table.name}: ${a1(table.area)} columns[${table.columnNames.join(', ')}] (added this session)`,
      )
    }
  }
  if (tableLines.length > 0) {
    lines.push('Tables (formulas may use TableName[Column] with this exact casing):', ...tableLines)
  }

  if (fileMeta && fileMeta.pivotTables.length > 0) {
    lines.push(
      `Pivot tables: ${fileMeta.pivotTables.length} (output region read-only; recompute from source data with refresh_pivot):`,
    )
    for (const pivot of fileMeta.pivotTables) {
      const definition = state?.pivotDefinitions.get(pivot.path)
      if (!definition) {
        lines.push(`- ${pivot.outputRef}: definition not loaded`)
        continue
      }
      const rows = definition.rowFields
        .filter((field) => field >= 0)
        .map((field) => definition.fields[field]?.name)
        .filter(Boolean)
      const cols = definition.colFields
        .filter((field) => field >= 0)
        .map((field) => definition.fields[field]?.name)
        .filter(Boolean)
      const values = definition.dataFields.map((dataField) => dataField.name)
      lines.push(
        `- ${pivot.outputRef}: rows[${rows.join(',')}] cols[${cols.join(',')}] values[${values.join(',')}]` +
          ` source=${definition.sourceSheet}!${definition.sourceRef}` +
          (definition.unsupported.length > 0
            ? ` (recompute unsupported: ${definition.unsupported.join('; ')})`
            : ' (recomputable)'),
      )
    }
  } else if (fileMeta && fileMeta.pivotRanges.length > 0) {
    lines.push(
      `Pivot table output regions (read-only, writes are rejected): ${fileMeta.pivotRanges.map(a1).join(', ')}`,
    )
  }

  try {
    const filter = worksheet.getFilter()
    if (filter) {
      const bounds = filter.getRange().getRange()
      const criteria: string[] = []
      for (let column = bounds.startColumn; column <= bounds.endColumn; column += 1) {
        const columnCriteria = filter.getColumnFilterCriteria(column)
        if (!columnCriteria) continue
        const values = (columnCriteria.filters?.filters ?? []) as string[]
        // the kept values are the cells' own
        const withheld = holdsWithheld({ ...bounds, startColumn: column, endColumn: column })
        criteria.push(
          values.length > 0 && withheld
            ? `${columnLabel(column)} keeps ${values.length} value(s) (withheld)`
            : values.length > 0
              ? `${columnLabel(column)} keeps [${values.slice(0, 10).join(', ')}${values.length > 10 ? ', …' : ''}]`
              : `${columnLabel(column)} has custom criteria`,
        )
      }
      lines.push(
        `AutoFilter: ${a1(bounds)}${criteria.length > 0 ? `;${criteria.join(';')}` : ' (no column criteria)'}`,
      )
    } else {
      lines.push('AutoFilter: none')
    }
  } catch {
    lines.push('AutoFilter: read failed')
  }

  try {
    const rules = worksheet.getConditionalFormattingRules()
    if (rules.length === 0) {
      lines.push('Conditional formatting: none')
    } else {
      lines.push(
        `Conditional formatting: ${rules.length} rule(s) (clear_conditional_formats removes them all):`,
      )
      for (const rule of rules.slice(0, 20)) {
        const detail = rule.rule as unknown as Record<string, unknown>
        // a rule can hold the value itself, as a validation can
        const withheld = (rule.ranges ?? []).some(holdsWithheld)
        const summary = ['type', 'subType', 'operator', ...(withheld ? [] : ['value'])]
          .filter((key) => detail[key] !== undefined)
          .map((key) => `${key}=${JSON.stringify(detail[key])}`)
          .join(' ')
        lines.push(
          `- ${(rule.ranges ?? []).map(a1).join(',')}: ${summary}${withheld && detail.value !== undefined ? ' (withheld)' : ''}`,
        )
      }
      if (rules.length > 20) lines.push(`- …${rules.length - 20} more`)
    }
  } catch {
    lines.push('Conditional formatting: read failed')
  }

  try {
    const validations = worksheet.getDataValidations()
    if (validations.length === 0) {
      lines.push('Data validation: none')
    } else {
      lines.push(`Data validation: ${validations.length} rule(s):`)
      for (const validation of validations.slice(0, 20)) {
        const rangeList = validation.getRanges()
        const ranges = rangeList.map((range) => range.getA1Notation()).join(',')
        const rule = validation.rule
        // A validation formula can carry the value itself — `cellIs equal
        // "13800138000"` is a rule that stores the secret. The rule still has
        // to be reported (the model must not break it), but on a range holding
        // withheld cells the formulas are dropped: their shape is the only part
        // that is not the reader's data.
        const covered = rangeList.some((range) =>
          holdsWithheld({
            startRow: range.getRow(),
            endRow: range.getLastRow(),
            startColumn: range.getColumn(),
            endColumn: range.getLastColumn(),
          }),
        )
        const parts = [rule.type, rule.operator, rule.formula1, rule.formula2].filter(
          (part) => part !== undefined && part !== '',
        )
        lines.push(
          covered
            ? `- ${ranges}: ${[rule.type, rule.operator, '(withheld)'].filter(Boolean).join(' ')}`
            : `- ${ranges}: ${parts.join(' ')}`,
        )
      }
    }
  } catch {
    lines.push('Data validation: read failed')
  }

  try {
    const names = workbook.getDefinedNames()
    lines.push(
      names.length === 0
        ? 'Defined names: none'
        : `Defined names: ${names
            .slice(0, 30)
            .map((name) => `${name.getName()} = ${name.getFormulaOrRefString()}`)
            .join('; ')}`,
    )
  } catch {
    lines.push('Defined names: read failed')
  }

  try {
    const notes = worksheet.getNotes()
    if (notes.length > 0) {
      lines.push(`Notes: ${notes.length}:`)
      for (const note of notes.slice(0, 20)) {
        // A note is cell-attached content, exactly like the cell's value, and
        // readers routinely write the same secret in both. Withholding the cell
        // without withholding its note would leak through the side door.
        const withheld = redactions.labelAt(sheetId, note.row, note.col)
        const text =
          withheld !== null
            ? placeholderSource(withheld)
            : note.note.length > 80
              ? `${note.note.slice(0, 80)}…`
              : note.note
        lines.push(`- ${columnLabel(note.col)}${note.row + 1}: ${text.replace(/\n/g, ' ')}`)
      }
    }
  } catch {
    // notes unavailable
  }

  if (state) {
    const visuals = [...state.file.visuals, ...state.editJournal.visualAdds].filter(
      (visual) => visual.sheetId === sheetId && visual.kind !== 'chart',
    )
    if (visuals.length > 0) {
      lines.push(`Shapes/images: ${visuals.length} (charts are listed in get_workbook_context):`)
      for (const visual of visuals.slice(0, 20)) {
        const origin = visual.id.startsWith('added-shape-')
          ? `id=${visual.id}, editable via edit_shape`
          : visual.id.startsWith('added-')
            ? 'added this session'
            : 'came with the file, not modifiable by the AI'
        const label =
          visual.kind === 'image'
            ? 'image'
            : visual.kind === 'ole'
              ? `embedded object ${visual.progId ?? ''}`
              : visual.kind === 'slicer'
                ? 'slicer'
                : `shape ${visual.shapeType ?? ''}`
        lines.push(
          `- ${label} @ ` +
            `${columnLabel(visual.anchor.fromColumn)}${visual.anchor.fromRow + 1}` +
            `${visual.text ? ` text "${visual.text}"` : ''} (${origin})`,
        )
      }
    }
    const pageSetup = state.editJournal.pageSetup.get(sheetId)
    if (pageSetup && Object.keys(pageSetup).length > 0) {
      lines.push(`Page setup pending save this session: ${JSON.stringify(pageSetup)}`)
    }
  }
  return lines.join('\n')
}

/// Explicit formatting only: cells whose merged style resolves to all
/// defaults are omitted, so the model sees a compact "what is styled" map.
export function readFormats(
  ctx: WorkbookReadContext,
  addresses: readonly string[],
  sheetId?: string,
): Record<string, CellFormatState> {
  const workbook = ctx.univerRef.current?.univerAPI.getActiveWorkbook()
  const worksheet =
    sheetId === undefined ? workbook?.getActiveSheet() : workbook?.getSheetBySheetId(sheetId)
  if (!worksheet) return {}
  const result: Record<string, CellFormatState> = {}
  for (const address of addresses) {
    const range = worksheet.getRange(address)
    let pattern = ''
    try {
      pattern = range.getNumberFormat()
    } catch {
      // number-format resolution can fail on never-touched cells; treat as General
    }
    const echo = toSelectionFormat(range.getCellStyleData() ?? {}, pattern)
    const format: Record<string, unknown> = {}
    if (echo.bold) format.bold = true
    if (echo.italic) format.italic = true
    if (echo.underline) format.underline = true
    if (echo.strike) format.strikethrough = true
    if (echo.fontFamily) format.fontFamily = echo.fontFamily
    if (echo.fontSize) format.fontSize = echo.fontSize
    if (echo.fontColor) format.fontColor = echo.fontColor
    if (echo.fillColor) format.fillColor = echo.fillColor
    if (echo.numberFormat && echo.numberFormat !== 'General')
      format.numberFormat = echo.numberFormat
    if (
      echo.horizontalAlignment === 'left' ||
      echo.horizontalAlignment === 'center' ||
      echo.horizontalAlignment === 'right'
    ) {
      format.horizontalAlign = echo.horizontalAlignment
    }
    if (
      echo.verticalAlignment === 'top' ||
      echo.verticalAlignment === 'center' ||
      echo.verticalAlignment === 'bottom'
    ) {
      format.verticalAlign = echo.verticalAlignment
    }
    if (echo.wrap) format.wrapText = true
    if (Object.keys(format).length > 0) result[address] = format as CellFormatState
  }
  return result
}

/**
 * `frozen` is the selection scope of the run in flight: `undefined` when no run
 * owns one (report the live grid selection), `null` when the user dropped the
 * scope off the composer chip, otherwise the send-time snapshot.
 */
export function getActiveSheetInfo(
  ctx: WorkbookReadContext,
  frozen?: FrozenSelection | null,
): ActiveSheetInfo {
  const workbook = ctx.univerRef.current?.univerAPI.getActiveWorkbook()
  const live = workbook?.getActiveRange()?.getA1Notation() ?? undefined
  // A frozen snapshot taken on another sheet has to carry its sheet name, or
  // the model reads a bare A1 as an address on whatever sheet is active now.
  const frozenLabel = frozen
    ? frozen.sheetId === workbook?.getActiveSheet()?.getSheetId()
      ? frozen.a1
      : `${workbook?.getSheetBySheetId(frozen.sheetId)?.getSheetName() ?? frozen.sheetId}!${frozen.a1}`
    : undefined
  const selection = frozen === undefined ? live : frozenLabel
  // the names are the cells of the first row, read when the columns were selected
  const headerHidden =
    frozen !== null &&
    frozen !== undefined &&
    redactionsOf(ctx)
      .marksFor(frozen.sheetId)
      .some((mark) => mark.startRow === 0)
  const frozenFields = frozenLabel
    ? {
        selectionFrozen: true,
        ...(frozen?.columns?.length && !headerHidden ? { selectionColumns: frozen.columns } : {}),
      }
    : {}
  const state = ctx.lazyWorkbookRef.current
  if (state) {
    const worksheet = workbook?.getActiveSheet()
    if (!workbook || !worksheet)
      return { mode: 'none', sheetId: '', sheetName: '', knownAddresses: [], sheets: [] }
    const sheetId = worksheet.getSheetId()
    const loaded = state.loadedRanges.get(sheetId)
    const loadedRange = loaded
      ? `${columnLabel(loaded.startColumn)}${loaded.startRow + 1}:` +
        `${columnLabel(loaded.endColumn)}${loaded.endRow + 1}`
      : undefined
    return {
      mode: 'lazy',
      streaming: !state.formulaMode,
      sheetId,
      sheetName: worksheet.getSheetName(),
      knownAddresses: [],
      loadedRange,
      sheets: workbook.getSheets().map((sheet) => {
        const extent = lazySheetScreenExtent(state, sheet.getSheetId())
        const meta = state.file.sheets.find((candidate) => candidate.id === sheet.getSheetId())
        const oversized = (meta?.sourceXmlBytes ?? 0) > MAX_PATCH_ENTRY_BYTES
        return {
          id: sheet.getSheetId(),
          name: sheet.getSheetName(),
          ...(extent ? { rows: extent.rows, columns: extent.columns } : {}),
          ...(oversized ? { readOnlyOversized: true } : {}),
        }
      }),
      selection,
      ...frozenFields,
      merges: worksheet.getMergedRanges().map((range) => range.getA1Notation()),
      // Session-added charts have no chart part yet; their visual id
      // doubles as the edit_chart path.
      charts: [...state.file.visuals, ...state.editJournal.visualAdds]
        .filter((visual) => visual.kind === 'chart' && (visual.chartPath || visual.chart))
        .map((visual) => ({
          path: visual.chartPath ?? visual.id,
          title: visual.chart?.title ?? '',
          types: visual.chart?.chartTypes.join('+') ?? '',
          sheetId: visual.sheetId,
        })),
    }
  }
  const snapshot = ctx.adapterRef.current.getSnapshot()
  // The adapter has no active-sheet notion — resolve it from the grid (demo
  // Univer sheets reuse the snapshot ids), falling back to the first sheet.
  const activeId = workbook?.getActiveSheet()?.getSheetId()
  const sheet = snapshot.sheets.find((entry) => entry.id === activeId) ?? snapshot.sheets[0]
  if (!sheet) return { mode: 'none', sheetId: '', sheetName: '', knownAddresses: [], sheets: [] }
  return {
    mode: 'demo',
    sheetId: sheet.id,
    sheetName: sheet.name,
    revision: snapshot.revision,
    knownAddresses: Object.keys(sheet.cells),
    sheets: snapshot.sheets.map((entry) => {
      let maxRow = -1
      let maxColumn = -1
      for (const address of Object.keys(entry.cells)) {
        const cell = parseAddress(address)
        if (cell.row > maxRow) maxRow = cell.row
        if (cell.column > maxColumn) maxColumn = cell.column
      }
      return {
        id: entry.id,
        name: entry.name,
        ...(maxRow >= 0 ? { rows: maxRow + 1, columns: maxColumn + 1 } : {}),
      }
    }),
    selection,
    ...frozenFields,
    merges: sheet.merges ?? [],
    charts: snapshot.sheets.flatMap((entry) =>
      (entry.visuals ?? []).map((visual) => ({
        path: visual.id,
        title: visual.chart.title,
        types: visual.chart.chartTypes.join('+'),
        sheetId: visual.sheetId,
      })),
    ),
  }
}

export type HiddenRowReason = 'hidden' | 'filtered'

/**
 * Row visibility of a sheet as the user sees it: rows the filter model hides
 * ('filtered') and rows hidden by hand or by the file ('hidden'). The filter
 * model lives on the workbook instance, so it answers for never-streamed rows
 * too; streamed file-hidden rows are also recorded in the lazy state. Returns
 * null when the sheet cannot be resolved.
 */
export function rowVisibilityProbe(
  ctx: WorkbookReadContext,
  sheetId?: string,
): ((row: number) => HiddenRowReason | null) | null {
  const workbook = ctx.univerRef.current?.univerAPI.getActiveWorkbook()
  const worksheet =
    sheetId === undefined ? workbook?.getActiveSheet() : workbook?.getSheetBySheetId(sheetId)
  if (!worksheet) return null
  let core: { getRowFiltered(row: number): boolean; getRowRawVisible(row: number): boolean } | null
  try {
    core = worksheet.getSheet()
  } catch {
    core = null
  }
  const fileHidden = ctx.lazyWorkbookRef.current?.hiddenFileRows?.get(worksheet.getSheetId())
  return (row) => {
    try {
      if (core?.getRowFiltered(row)) return 'filtered'
      if (core && !core.getRowRawVisible(row)) return 'hidden'
    } catch {
      // visibility unavailable for this row: fall through to the file record
    }
    return fileHidden?.has(row) ? 'hidden' : null
  }
}

/** Hidden/filtered rows inside a range, ascending (read_range marks them). */
export function readHiddenRows(
  ctx: WorkbookReadContext,
  bounds: { readonly startRow: number; readonly endRow: number },
  sheetId?: string,
): { row: number; reason: HiddenRowReason }[] {
  const probe = rowVisibilityProbe(ctx, sheetId)
  if (!probe) return []
  const rows: { row: number; reason: HiddenRowReason }[] = []
  for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
    const reason = probe(row)
    if (reason) rows.push({ row, reason })
  }
  return rows
}

type ReadRange = {
  getNumberFormat(): string
  getDisplayValue?(): string
  getValue(): unknown
  getCellDatas(): ({ v?: unknown; t?: unknown } | null | undefined)[][]
}

function numberFormatOf(range: ReadRange | undefined): string | undefined {
  try {
    const format = range?.getNumberFormat()
    return isGeneralFormat(format) ? undefined : format
  } catch {
    // number-format resolution can fail on never-touched cells; treat as General
    return undefined
  }
}

function typed(
  cell: { value: CellScalar; formula?: string | undefined; rawValue?: CellScalar | undefined },
  numberFormat: string | undefined,
): CellRead {
  const raw = modelCellValue(cell)
  return {
    value: cell.value,
    ...(cell.formula ? { formula: cell.formula } : {}),
    rawValue: cell.rawValue,
    type: classifyCellType(raw, numberFormat),
    ...(numberFormat ? { numberFormat } : {}),
  }
}

/** Name the functions the engine lacks, so #NAME?/blank results explain themselves. */
function withUnsupportedFunctions(read: CellRead): CellRead {
  if (!read.formula) return read
  const missing = unsupportedFunctionNames(read.formula)
  if (missing.length > 0) read.unsupportedFunctions = missing
  return read
}

/// One canonical read for the whole request: the AI and the MCP bridge get the
/// same text under every UI language and region.
export function readCells(
  ctx: WorkbookReadContext,
  addresses: readonly string[],
  sheetId?: string,
): Record<string, CellRead> {
  return withCanonicalNumbers(() => readCellsAsShown(ctx, addresses, sheetId))
}

function readCellsAsShown(
  ctx: WorkbookReadContext,
  addresses: readonly string[],
  sheetId?: string,
): Record<string, CellRead> {
  const result: Record<string, CellRead> = {}
  const workbook = ctx.univerRef.current?.univerAPI.getActiveWorkbook()
  const state = ctx.lazyWorkbookRef.current
  const redactions = redactionsOf(ctx)
  if (state) {
    const worksheet =
      sheetId === undefined ? workbook?.getActiveSheet() : workbook?.getSheetBySheetId(sheetId)
    if (!worksheet) return result
    const reader = lazyCellReader(worksheet)
    const targetSheetId = worksheet.getSheetId()
    for (const address of addresses) {
      // All three fields, not just the rendered value: `formula` is the cell's
      // own text and `rawValue` the model value behind it, so projecting only
      // `value` would hand over the very number the reader hid.
      const withheld = redactions.labelAt(
        targetSheetId,
        parseAddress(address).row,
        parseAddress(address).column,
      )
      if (withheld !== null) {
        result[address] = { value: placeholderSource(withheld) }
        continue
      }
      const cell = reader(address)
      const range = worksheet.getRange(address) as unknown as ReadRange
      // `value` is the rendered text and `rawValue` the model value behind it;
      // machine-facing callers (the MCP bridge, the save pipeline) need the
      // latter — see modelCellValue in univer-sync.ts.
      const read = typed(
        cell.formula
          ? { value: cell.value, formula: cell.formula, rawValue: cell.rawValue }
          : { value: cell.value, rawValue: cell.rawValue },
        numberFormatOf(range),
      )
      // Streamed cells may carry only the file's cached value: say where a
      // formula value came from so a stale cache is never read as the answer.
      let provenance: FormulaProvenance | null
      try {
        const position = parseAddress(address)
        const data = range.getCellDatas()[0]?.[0] as { f?: unknown; si?: unknown } | undefined
        provenance = formulaProvenance(state, targetSheetId, position.row, position.column, {
          formula: cell.formula,
          modelHasFormula: Boolean(data?.f || data?.si),
          value: cell.value,
          rawValue: cell.rawValue,
        })
      } catch {
        provenance = null
      }
      if (provenance) {
        read.formula = provenance.formula
        read.valueSource = provenance.source
        if (provenance.stale) read.staleCache = true
        if (provenance.engineResult !== undefined) read.engineResult = provenance.engineResult
      }
      result[address] = withUnsupportedFunctions(read)
    }
    return result
  }
  const sheets = ctx.adapterRef.current.getSnapshot().sheets
  const targetId = sheetId ?? workbook?.getActiveSheet()?.getSheetId()
  const sheet =
    sheets.find((s) => s.id === targetId) ?? (sheetId === undefined ? sheets[0] : undefined)
  if (!sheet) return result
  // The in-memory model stores only value:null for formula cells; computed
  // values live in Univer's formula engine, backfilled by reading the grid.
  // The grid also renders the display text, so demo reads take the lazy
  // shape: `value` as shown, `rawValue` the model value.
  const worksheet =
    sheetId === undefined ? workbook?.getActiveSheet() : workbook?.getSheetBySheetId(sheetId)
  for (const address of addresses) {
    const position = parseAddress(address)
    const withheld = redactions.labelAt(sheet.id, position.row, position.column)
    if (withheld !== null) {
      result[address] = { value: placeholderSource(withheld) }
      continue
    }
    const cell = sheet.cells[address] ?? { value: null }
    let range: ReadRange | undefined
    try {
      range = worksheet?.getRange(address) as unknown as ReadRange | undefined
    } catch {
      range = undefined
    }
    let raw: CellScalar = cell.value
    if (cell.formula && raw === null && range) {
      try {
        const data = range.getCellDatas()[0]?.[0]
        raw =
          (plainCellValue(data?.v, data?.t) as CellScalar | undefined) ??
          (range.getValue() as CellScalar | undefined) ??
          null
      } catch {
        /* fail-open */
      }
    }
    let display: CellScalar = raw
    if (raw !== null && range?.getDisplayValue) {
      try {
        const text = range.getDisplayValue()
        if (typeof text === 'string' && text !== '') display = text
      } catch {
        /* fail-open: show the raw value */
      }
    }
    result[address] = withUnsupportedFunctions(
      typed(
        cell.formula
          ? { value: display, formula: cell.formula, rawValue: raw }
          : { value: display, rawValue: raw },
        numberFormatOf(range),
      ),
    )
  }
  return result
}
