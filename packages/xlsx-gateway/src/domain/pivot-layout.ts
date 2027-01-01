import {
  pivotCaption,
  pivotMemberKey,
  uniqueCaptionIndex,
  type PivotNumberCaptions,
} from './pivot-members'
import { allowedByValueFilter, matchesLabelFilter, type PivotFilterDef } from './pivot-filters'
import { evaluatePivotFormula, parsePivotFormula } from './pivot-formula'
import { groupValue, type PivotFieldGrouping } from './pivot-grouping'
import { pivotRowLookup } from './pivot-row-index'
import {
  defaultDataFieldCaption,
  normalizePivotPageFields,
  showDataAsIsPercent,
  showDataAsNeedsBaseField,
  showDataAsNeedsBaseItem,
  showDataAsReadsEmptyAsZero,
  type PivotAggregation,
  type PivotShowDataAs,
} from './pivot-value-modes'
import type { AddPivotOperation } from './workbook-dsl'

export type PivotScalar = string | number | boolean | null

/// Mirror pivot-engine's numeric coercion so the grid baked here and a later
/// refresh total the same thing. A cell holding the text "42" is a number to
/// both; blank, empty and unparseable cells are not.
function numericValue(value: PivotScalar): number | null {
  if (value === null) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const text = String(value).trim()
  // Number('') is 0: whitespace-only text is a string cell, not the number zero.
  if (text === '') return null
  const numeric = Number(text)
  return Number.isFinite(numeric) ? numeric : null
}

export type PivotLayoutErrorCode =
  | 'sourceNeedsRows'
  | 'sourceRowLimit'
  | 'sourceColLimit'
  | 'headerBlank'
  | 'headerDuplicate'
  | 'fieldNotHeader'
  | 'calcFieldNameClash'
  | 'calcFieldNameDuplicate'
  | 'valueFilterFieldMissing'
  | 'tooManyRowItems'
  | 'tooManyColItems'
  | 'tooManyColLines'
  | 'tooManyRowLines'
  | 'needsValues'
  | 'pageItemMissing'
  | 'baseFieldMissing'
  | 'baseFieldNotAxis'
  | 'baseItemMissing'

const MESSAGES: Record<PivotLayoutErrorCode, string> = {
  sourceNeedsRows: 'The pivot source needs a header row plus data rows.',
  sourceRowLimit: 'The pivot source is limited to 10,000 data rows.',
  sourceColLimit: 'The pivot source is limited to 200 columns.',
  headerBlank: 'Every source header cell must be non-blank.',
  headerDuplicate: 'Source header names must be unique.',
  fieldNotHeader: 'Field "{label}" is not a source header.',
  calcFieldNameClash: 'The calculated field "{name}" cannot share a name with a source header.',
  calcFieldNameDuplicate: 'Calculated field names must be unique.',
  valueFilterFieldMissing: 'The value filter references value field {index}, which does not exist.',
  tooManyRowItems: 'The pivot has more than 10,000 row items.',
  tooManyColItems: 'The pivot has more than 1,000 column items.',
  tooManyColLines: 'The pivot has more than 1,000 column lines.',
  tooManyRowLines: 'The pivot has more than 20,000 row lines.',
  needsValues: 'The pivot needs one values entry.',
  pageItemMissing: 'Report filter item "{item}" is not a member of field "{label}".',
  baseFieldMissing: 'The "show values as" mode of a value field needs a base field.',
  baseFieldNotAxis: 'Base field "{label}" must sit on the pivot rows or columns.',
  baseItemMissing: 'Base item "{item}" is not a member of field "{label}".',
}

export class PivotLayoutError extends Error {
  constructor(
    readonly code: PivotLayoutErrorCode,
    readonly params: Record<string, string | number> = {},
  ) {
    super(
      MESSAGES[code].replace(/\{(\w+)\}/g, (_, key: string) => String(params[key] ?? `{${key}}`)),
    )
    this.name = 'PivotLayoutError'
  }
}

export interface PivotLayoutLabels {
  readonly subtotal: string
  readonly grandTotal: string
}

export interface PivotLayoutValue {
  fieldIndex: number
  agg: PivotAggregation
  numFmt?: string | undefined
  showDataAs?: PivotShowDataAs | undefined
  /** "show values as" base field (a row/column dimension field index) */
  baseFieldIndex?: number | undefined
  /** base item's index within the base field's member list */
  baseItemIndex?: number | undefined
  /** custom caption; absent = "Sum of <field>" */
  name?: string | undefined
  formula?: string | undefined
  calcName?: string | undefined
}

export interface PivotLayoutLine {
  t: 'data' | 'default'
  members: number[]
}

/** The sheet-independent part of a pivot addition: what the OOXML definition needs. Mutable so it feeds the app's journal as-is. */
export interface PivotLayoutDefinition {
  axisMembers: { field: number; values: PivotScalar[] }[]
  fieldNames: string[]
  rowFieldIndices: number[]
  columnFieldIndex?: number | undefined
  pageFieldIndices?: number[] | undefined
  /** member lists per page field (sharedItems order), parallel to pageFieldIndices */
  pageLevelItems?: string[][] | undefined
  /** selected member per page field (index into pageLevelItems[p]); null = (All) */
  pageItems?: (number | null)[] | undefined
  rowItems: string[]
  rowLevelItems: string[][]
  rowLines: PivotLayoutLine[]
  columnItems?: string[] | undefined
  columnFieldIndices?: number[] | undefined
  colLevelItems?: string[][] | undefined
  colLines?: PivotLayoutLine[] | undefined
  groupings?: ({ fieldIndex: number } & PivotFieldGrouping)[] | undefined
  filters?: PivotFilterDef[] | undefined
  rowHiddenItems?: number[][] | undefined
  colHiddenItems?: number[][] | undefined
  values: PivotLayoutValue[]
}

export interface PivotLayout {
  readonly definition: PivotLayoutDefinition
  /** baked output grid, header rows first, grand total last */
  readonly matrix: readonly (readonly (string | number | null)[])[]
  readonly width: number
  readonly height: number
  /** number formats for value columns (offset from the anchor column); only without column dimensions */
  readonly numberFormats: readonly { readonly columnOffset: number; readonly format: string }[]
}

export type PivotLayoutSpec = Pick<
  AddPivotOperation,
  'rowFields' | 'columnField' | 'pageFields' | 'values' | 'groupings' | 'filters'
>

/// Resolved "show values as" base field: which axis level it lives on, that
/// level's members, the visible member indexes (display order, filter-hidden
/// members excluded), and the base item for the difference/percent modes.
export interface ResolvedShowAsBase {
  readonly axis: 'row' | 'column'
  readonly level: number
  readonly items: readonly string[]
  readonly visible: readonly number[]
  /** visible member label -> its position in `visible` */
  readonly visiblePositions: ReadonlyMap<string, number>
  readonly baseItemIndex: number | undefined
}

export { AGG_CAPTIONS } from './pivot-value-modes'

export const PIVOT_SOURCE_ROW_LIMIT = 10_001
export const PIVOT_SOURCE_COL_LIMIT = 200

/**
 * Computes the pivot output the app bakes into cells and the definition the
 * gateway writes as OOXML, from the source grid (header row first). Pure: the
 * app and the CLI both call it, then place the result on a sheet.
 */
export function buildPivotLayout(
  grid: readonly (readonly PivotScalar[])[],
  op: PivotLayoutSpec,
  labels: PivotLayoutLabels = { subtotal: 'Subtotal', grandTotal: 'Grand Total' },
  numberCaptions?: PivotNumberCaptions,
): PivotLayout {
  if (grid.length < 2) throw new PivotLayoutError('sourceNeedsRows')
  if (grid.length > PIVOT_SOURCE_ROW_LIMIT) throw new PivotLayoutError('sourceRowLimit')
  if ((grid[0]?.length ?? 0) > PIVOT_SOURCE_COL_LIMIT) throw new PivotLayoutError('sourceColLimit')

  const fieldNames = (grid[0] ?? []).map((value) => String(value ?? '').trim())
  if (fieldNames.some((name) => name.length === 0)) throw new PivotLayoutError('headerBlank')
  if (new Set(fieldNames.map((name) => name.toLowerCase())).size !== fieldNames.length) {
    throw new PivotLayoutError('headerDuplicate')
  }
  const fieldIndex = (label: string): number => {
    const index = fieldNames.indexOf(label)
    if (index < 0) throw new PivotLayoutError('fieldNotHeader', { label })
    return index
  }
  const rowFieldsArray = Array.isArray(op.rowFields) ? op.rowFields : [op.rowFields]
  const rowFieldIndices = rowFieldsArray.map(fieldIndex)
  const levels = rowFieldIndices.length
  const columnFieldsArray =
    op.columnField === undefined
      ? []
      : Array.isArray(op.columnField)
        ? op.columnField
        : [op.columnField]
  const columnFieldIndices = columnFieldsArray.map(fieldIndex)
  const colLevels = columnFieldIndices.length
  const pageSpecs = normalizePivotPageFields(op.pageFields)
  const pageFieldIndices = pageSpecs.map((page) => fieldIndex(page.field))
  const groupings = (op.groupings ?? []).map(({ field, ...rule }) => ({
    fieldIndex: fieldIndex(field),
    ...rule,
  }))
  const groupingByField = new Map<number, PivotFieldGrouping>()
  for (const { fieldIndex: groupedField, ...rule } of groupings) {
    groupingByField.set(groupedField, rule)
  }
  const dimGroupValue = (
    fieldIdx: number,
    row: readonly PivotScalar[],
  ): { label: string; sort: number | null } => {
    const grouping = groupingByField.get(fieldIdx)
    if (!grouping) return { label: pivotMemberKey(row[fieldIdx]), sort: null }
    const group = groupValue(grouping, row[fieldIdx])
    return { ...group, label: pivotMemberKey(group.label) }
  }
  const dimValue = (fieldIdx: number, row: readonly PivotScalar[]): string =>
    dimGroupValue(fieldIdx, row).label

  const caption = (field: number, key: string): string => {
    const value: PivotScalar = JSON.parse(key)
    return (
      (typeof value === 'number' ? numberCaptions?.get(field)?.get(value) : undefined) ??
      pivotCaption(value)
    )
  }
  const captionsOf = (field: number, keys: readonly string[]): string[] =>
    keys.map((key) => caption(field, key))

  const valueSpecs = op.values.map((value) => {
    const isCalc = value.formula !== undefined
    if (
      isCalc &&
      fieldNames.some((name) => name.toLowerCase() === value.field.trim().toLowerCase())
    ) {
      throw new PivotLayoutError('calcFieldNameClash', { name: value.field })
    }
    return {
      fieldIndex: isCalc ? -1 : fieldIndex(value.field),
      agg: value.agg,
      // percent modes default to 0.00%, matching dataField numFmtId=10
      numFmt: value.numFmt ?? (showDataAsIsPercent(value.showDataAs) ? '0.00%' : undefined),
      showDataAs: value.showDataAs,
      baseFieldLabel: value.baseField,
      baseItemLabel: value.baseItem,
      base: undefined as ResolvedShowAsBase | undefined,
      name: value.name?.trim() || undefined,
      ...(isCalc ? { formula: value.formula, calcName: value.field } : {}),
      caption: value.name?.trim() || defaultDataFieldCaption(value.agg, value.field),
      ast: isCalc ? parsePivotFormula(value.formula!, fieldNames) : null,
    }
  })
  // Data-field captions must be unique; repeats get Excel's numeric suffix,
  // carried as the explicit name so the OOXML writer agrees with the grid.
  const seenCaptions = new Map<string, number>()
  for (const spec of valueSpecs) {
    const key = spec.caption.toLowerCase()
    const seen = seenCaptions.get(key) ?? 0
    seenCaptions.set(key, seen + 1)
    if (seen > 0) {
      spec.caption = `${spec.caption}${seen + 1}`
      spec.name = spec.caption
    }
  }
  const calcNameKeys = valueSpecs
    .filter((spec) => spec.calcName !== undefined)
    .map((spec) => spec.calcName!.trim().toLowerCase())
  if (new Set(calcNameKeys).size !== calcNameKeys.length) {
    throw new PivotLayoutError('calcFieldNameDuplicate')
  }

  const allDataRows = grid.slice(1)
  // Page (report filter) members come from every source row; a selected item
  // then narrows the rows the rest of the report sees, as in Excel.
  const pageLevelItems: string[][] = pageFieldIndices.map((fieldIdx) => {
    return [...new Set(allDataRows.map((row) => dimValue(fieldIdx, row)))]
  })
  const pageItems: (number | null)[] = pageSpecs.map((page, index) => {
    if (page.item === undefined) return null
    const at = uniqueCaptionIndex(
      captionsOf(pageFieldIndices[index]!, pageLevelItems[index]!),
      page.item,
    )
    if (at < 0)
      throw new PivotLayoutError('pageItemMissing', { item: page.item, label: page.field })
    return at
  })
  const dataRows = allDataRows.filter((row) =>
    pageItems.every(
      (item, index) =>
        item === null || dimValue(pageFieldIndices[index]!, row) === pageLevelItems[index]![item],
    ),
  )
  // Cache lists include filtered members; grouped labels sort by bucket, with
  // ungrouped members and equal sort keys retaining first appearance.
  const membersOf = (field: number): string[] => {
    const seen = new Map<string, number | null>()
    for (const row of allDataRows) {
      const { label, sort } = dimGroupValue(field, row)
      if (!seen.has(label)) seen.set(label, sort)
    }
    const items = [...seen.keys()]
    return groupingByField.has(field)
      ? items.sort((a, b) => {
          const x = seen.get(a) ?? null
          const y = seen.get(b) ?? null
          return x === null ? (y === null ? 0 : 1) : y === null ? -1 : x - y
        })
      : items
  }
  const levelItems = rowFieldIndices.map(membersOf)
  const colLevelItems = columnFieldIndices.map(membersOf)
  const rowItems = levelItems[0] ?? []
  if (levelItems.some((items) => items.length > 10_000)) {
    throw new PivotLayoutError('tooManyRowItems')
  }
  if (colLevelItems.some((items) => items.length > 1_000)) {
    throw new PivotLayoutError('tooManyColItems')
  }

  const aggregate = (
    rows: readonly (readonly PivotScalar[])[],
    spec: (typeof valueSpecs)[number],
  ): number | null => {
    if (spec.ast) {
      return evaluatePivotFormula(spec.ast, (name) => {
        const refIndex = fieldIndex(name)
        return rows
          .map((row) => numericValue(row[refIndex] ?? null))
          .filter((value): value is number => value !== null)
          .reduce((total, value) => total + value, 0)
      })
    }
    if (spec.agg === 'count') {
      return rows.filter((row) => row[spec.fieldIndex] != null && row[spec.fieldIndex] !== '')
        .length
    }
    const numbers = rows
      .map((row) => numericValue(row[spec.fieldIndex] ?? null))
      .filter((value): value is number => value !== null)
    if (spec.agg === 'countNums') return numbers.length
    if (numbers.length === 0) return null
    switch (spec.agg) {
      case 'sum':
        return numbers.reduce((total, value) => total + value, 0)
      case 'product':
        return numbers.reduce((total, value) => total * value, 1)
      case 'average':
        return numbers.reduce((total, value) => total + value, 0) / numbers.length
      case 'max':
        return numbers.reduce((max, value) => (value > max ? value : max))
      case 'min':
        return numbers.reduce((min, value) => (value < min ? value : min))
      case 'var':
      case 'stdDev': {
        // sample statistics (n-1), matching the refresh engine; a one-value
        // bucket is blank here where Excel shows #DIV/0!
        if (numbers.length < 2) return null
        const mean = numbers.reduce((t, v) => t + v, 0) / numbers.length
        const variance =
          numbers.reduce((t, v) => t + (v - mean) * (v - mean), 0) / (numbers.length - 1)
        return spec.agg === 'var' ? variance : Math.sqrt(variance)
      }
      case 'varp':
      case 'stdDevp': {
        if (numbers.length === 0) return null
        const mean = numbers.reduce((t, v) => t + v, 0) / numbers.length
        const variance = numbers.reduce((t, v) => t + (v - mean) * (v - mean), 0) / numbers.length
        return spec.agg === 'varp' ? variance : Math.sqrt(variance)
      }
    }
  }

  const filterEntries: PivotFilterDef[] = (op.filters ?? []).map((filter) =>
    filter.kind === 'label'
      ? { kind: 'label', field: fieldIndex(filter.field), op: filter.op, value: filter.value }
      : {
          kind: 'value',
          field: fieldIndex(filter.field),
          dataField: filter.valueIndex,
          op: filter.op,
          ...(filter.count !== undefined ? { count: filter.count } : {}),
          ...(filter.from !== undefined ? { from: filter.from } : {}),
          ...(filter.to !== undefined ? { to: filter.to } : {}),
        },
  )
  // label filters pick members; value filters aggregate each candidate over the label-filtered rows
  const membersOfField = (fieldIdx: number): string[] => {
    const rowLevel = rowFieldIndices.indexOf(fieldIdx)
    if (rowLevel >= 0) return levelItems[rowLevel]!
    const colLevel = columnFieldIndices.indexOf(fieldIdx)
    return colLevel >= 0 ? colLevelItems[colLevel]! : []
  }
  const hiddenByField = new Map<number, Set<string>>()
  for (const filter of filterEntries) {
    if (filter.kind !== 'label') continue
    const hidden = hiddenByField.get(filter.field) ?? new Set<string>()
    for (const member of membersOfField(filter.field)) {
      if (!matchesLabelFilter(filter, caption(filter.field, member))) hidden.add(member)
    }
    hiddenByField.set(filter.field, hidden)
  }
  const rowVisible = (row: readonly PivotScalar[]): boolean => {
    for (const [fieldIdx, hidden] of hiddenByField) {
      if (hidden.has(dimValue(fieldIdx, row))) return false
    }
    return true
  }
  for (const filter of filterEntries) {
    if (filter.kind !== 'value') continue
    const spec = valueSpecs[filter.dataField]
    if (!spec)
      throw new PivotLayoutError('valueFilterFieldMissing', { index: filter.dataField + 1 })
    const labelRows = dataRows.filter(rowVisible)
    const hidden = hiddenByField.get(filter.field) ?? new Set<string>()
    const candidates = membersOfField(filter.field).filter((member) => !hidden.has(member))
    const rowsByMember = new Map<string, (readonly PivotScalar[])[]>()
    for (const row of labelRows) {
      const member = dimValue(filter.field, row)
      const group = rowsByMember.get(member)
      if (group) group.push(row)
      else rowsByMember.set(member, [row])
    }
    const totals = candidates.map((member) => ({
      key: member,
      total: aggregate(rowsByMember.get(member) ?? [], spec),
    }))
    const kept = allowedByValueFilter(filter, totals)
    for (const member of candidates) {
      if (!kept.has(member)) hidden.add(member)
    }
    hiddenByField.set(filter.field, hidden)
  }
  const visibleRows = dataRows.filter(rowVisible)
  const hiddenIndexesOf = (
    fieldIndices: readonly number[],
    items: readonly (readonly string[])[],
  ): number[][] =>
    fieldIndices.map((fieldIdx, level) => {
      const hidden = hiddenByField.get(fieldIdx)
      if (!hidden) return []
      return (items[level] ?? []).flatMap((member, index) => (hidden.has(member) ? [index] : []))
    })
  const rowHiddenItems = hiddenIndexesOf(rowFieldIndices, levelItems)
  const colHiddenItems = hiddenIndexesOf(columnFieldIndices, colLevelItems)

  // "Show values as" base fields: resolved against the axis levels once member
  // lists and filter-hidden items are known. A base field outside the axes, or
  // a base item outside the base field's members, fails closed.
  for (const spec of valueSpecs) {
    const mode = spec.showDataAs
    if (mode === undefined || !showDataAsNeedsBaseField(mode)) continue
    const label = spec.baseFieldLabel
    if (label === undefined) throw new PivotLayoutError('baseFieldMissing')
    const fieldIdx = fieldIndex(label)
    const rowLevel = rowFieldIndices.indexOf(fieldIdx)
    const columnLevel = columnFieldIndices.indexOf(fieldIdx)
    if (rowLevel < 0 && columnLevel < 0) {
      throw new PivotLayoutError('baseFieldNotAxis', { label })
    }
    const axis: 'row' | 'column' = rowLevel >= 0 ? 'row' : 'column'
    const level = rowLevel >= 0 ? rowLevel : columnLevel
    const items = axis === 'row' ? levelItems[level]! : colLevelItems[level]!
    const hidden = new Set(axis === 'row' ? rowHiddenItems[level]! : colHiddenItems[level]!)
    let baseItemIndex: number | undefined
    if (showDataAsNeedsBaseItem(mode)) {
      const itemLabel = spec.baseItemLabel ?? ''
      baseItemIndex = uniqueCaptionIndex(captionsOf(fieldIdx, items), itemLabel)
      if (baseItemIndex < 0) {
        throw new PivotLayoutError('baseItemMissing', { item: itemLabel, label })
      }
    }
    const visible = items.flatMap((_, index) => (hidden.has(index) ? [] : [index]))
    spec.base = {
      axis,
      level,
      items,
      visible,
      visiblePositions: new Map(visible.map((index, position) => [items[index]!, position])),
      baseItemIndex,
    }
  }

  // Sort only observed tuples, by the cache's per-level member order.
  // Emit subtotals when a prefix ends, without enumerating absent combinations.
  const axisLines = (
    fields: number[],
    items: string[][],
    limit: number,
    error: PivotLayoutErrorCode,
  ): PivotLayoutLine[] => {
    if (!fields.length) return []
    const ordinals = items.map((members) => new Map(members.map((label, i) => [label, i])))
    const seen = new Map<string, number[]>()
    for (const row of visibleRows) {
      const tuple = fields.map((field, i) => ordinals[i]!.get(dimValue(field, row))!)
      seen.set(tuple.join(','), tuple)
    }
    const tuples = [...seen.values()].sort((a, b) => {
      for (let i = 0; i < fields.length; i++) {
        if (a[i] !== b[i]) return a[i]! - b[i]!
      }
      return 0
    })
    const lines: PivotLayoutLine[] = []
    tuples.forEach((members, i) => {
      lines.push({ t: 'data', members })
      const next = tuples[i + 1]
      let common = 0
      while (next && common < members.length && next[common] === members[common]) common++
      for (let n = members.length - 1; n > common; n--) {
        lines.push({ t: 'default', members: members.slice(0, n) })
      }
      if (lines.length > limit) throw new PivotLayoutError(error)
    })
    return lines
  }
  const labelsOf = (line: PivotLayoutLine, items: string[][]) =>
    line.members.map((member, i) => items[i]![member]!)
  const colLines = axisLines(columnFieldIndices, colLevelItems, 1_000, 'tooManyColLines')
  const colLinePaths = colLines.map((line) => labelsOf(line, colLevelItems))
  const rowLines = axisLines(rowFieldIndices, levelItems, 20_000, 'tooManyRowLines')

  const lookup = pivotRowLookup(visibleRows, dimValue)
  const bucketRows = (prefix: readonly string[], colPrefix: readonly string[]) =>
    lookup([
      ...prefix.map((key, level) => ({ field: rowFieldIndices[level]!, key })),
      ...colPrefix.map((key, level) => ({ field: columnFieldIndices[level]!, key })),
    ])

  /// For a bucket that aggregates to null: 0 when it holds no numbers, null when
  /// the result cannot be calculated (one-value sample variance, a formula
  /// dividing by 0). Keep in sync with pivot-engine's emptyAsZero.
  const emptyAsZero = (
    prefix: readonly string[],
    colPrefix: readonly string[],
    spec: (typeof valueSpecs)[number],
  ): 0 | null => {
    if (spec.ast) return null
    const hasNumber = bucketRows(prefix, colPrefix).some(
      (row) => numericValue(row[spec.fieldIndex] ?? null) !== null,
    )
    return hasNumber ? null : 0
  }

  // "Show values as" cells share denominators, so each bucket is totalled once per value.
  const bucketTotals = new Map(
    valueSpecs.map((spec) => [spec, new Map<readonly unknown[], number | null>()]),
  )
  const aggregateBucket = (
    prefix: readonly string[],
    colPrefix: readonly string[],
    spec: (typeof valueSpecs)[number],
  ): number | null => {
    const rows = bucketRows(prefix, colPrefix)
    if (spec.showDataAs === undefined || rows.length === 0) return aggregate(rows, spec)
    const totals = bucketTotals.get(spec)!
    let total = totals.get(rows)
    if (total === undefined) {
      total = aggregate(rows, spec)
      totals.set(rows, total)
    }
    return total
  }

  // Running-total / rank accumulations per (value spec × group): the group is
  // every coordinate except the base-field level, so the cumulative restarts
  // for each new outer member of the base axis and each other-axis group —
  // Excel's reset rule.
  const showAsAccumulations = new Map<
    string,
    { cum: number[]; values: (number | null)[]; sorted?: number[] }
  >()
  const axisAggregate = (
    spec: (typeof valueSpecs)[number],
    ownPrefix: readonly string[],
    otherPrefix: readonly string[],
  ): number | null =>
    spec.base?.axis === 'row'
      ? aggregateBucket(ownPrefix, otherPrefix, spec)
      : aggregateBucket(otherPrefix, ownPrefix, spec)

  const applyShowDataAs = (
    value: number | null,
    spec: (typeof valueSpecs)[number],
    prefix: readonly string[],
    colPrefix: readonly string[],
  ): number | null => {
    const mode = spec.showDataAs
    if (mode === undefined) return value
    const raw =
      value ?? (showDataAsReadsEmptyAsZero(mode) ? emptyAsZero(prefix, colPrefix, spec) : null)
    if (raw === null) return null
    const ratio = (base: number | null): number | null =>
      base === null || base === 0 ? null : raw / base
    const base = spec.base
    // Per-axis prefixes of the base-field modes: `own` is the axis holding the
    // base field; a cell whose own prefix does not fix the base level (a
    // subtotal or grand total spanning it) shows blank, as in Excel.
    const ownPrefix = base?.axis === 'column' ? colPrefix : prefix
    const otherPrefix = base?.axis === 'column' ? prefix : colPrefix
    const ownFixed = base !== undefined && ownPrefix.length > base.level
    const replaceItem = (item: string): readonly string[] => {
      const at = base!.level
      return [...ownPrefix.slice(0, at), item, ...ownPrefix.slice(at + 1)]
    }
    const parentScope = (): readonly string[] => ownPrefix.slice(0, base!.level)
    switch (mode) {
      case 'percentOfTotal':
        return ratio(aggregateBucket([], [], spec))
      case 'percentOfRow':
        return ratio(aggregateBucket(prefix, [], spec))
      case 'percentOfCol':
        return ratio(aggregateBucket([], colPrefix, spec))
      case 'percentOfParentRow':
        return ratio(aggregateBucket(prefix.slice(0, -1), colPrefix, spec))
      case 'percentOfParentCol':
        return ratio(aggregateBucket(prefix, colPrefix.slice(0, -1), spec))
      case 'index': {
        const grand = aggregateBucket([], [], spec)
        const rowTotal = aggregateBucket(prefix, [], spec)
        const colTotal = aggregateBucket([], colPrefix, spec)
        if (grand === null || rowTotal === null || colTotal === null) return null
        const denominator = rowTotal * colTotal
        return denominator === 0 ? null : (raw * grand) / denominator
      }
      case 'difference':
      case 'percentDiff':
      case 'percentOf': {
        if (!base || !ownFixed || base.baseItemIndex === undefined) return null
        const baseItem = base.items[base.baseItemIndex]!
        // Difference and % difference are blank for the base item itself;
        // "% Of" shows the natural raw/raw = 100%.
        if (mode !== 'percentOf' && ownPrefix[base.level] === baseItem) return null
        const basePrefix = replaceItem(baseItem)
        const baseRow = base.axis === 'row' ? basePrefix : otherPrefix
        const baseCol = base.axis === 'row' ? otherPrefix : basePrefix
        let baseValue = aggregate(bucketRows(baseRow, baseCol), spec)
        if (baseValue === null) {
          // An empty base cell is 0; a base item without any rows (filtered
          // out, or never paired with these outer/inner members) stays blank.
          const baseLine =
            base.axis === 'row' ? bucketRows(basePrefix, []) : bucketRows([], basePrefix)
          if (baseLine.length > 0) baseValue = emptyAsZero(baseRow, baseCol, spec)
        }
        if (baseValue === null) return null
        if (mode === 'difference') return raw - baseValue
        if (baseValue === 0) return null
        return mode === 'percentOf' ? raw / baseValue : (raw - baseValue) / baseValue
      }
      case 'percentOfParent': {
        if (!base) return null
        return ratio(axisAggregate(spec, parentScope(), otherPrefix))
      }
      case 'runTotal':
      case 'percentOfRunningTotal':
      case 'rankAscending':
      case 'rankDescending': {
        if (!base || !ownFixed) return null
        const groupKey = JSON.stringify([
          valueSpecs.indexOf(spec),
          otherPrefix,
          ownPrefix.slice(0, base.level),
          ownPrefix.slice(base.level + 1),
        ])
        let acc = showAsAccumulations.get(groupKey)
        if (acc === undefined) {
          // Values per visible base item (item display order), then cumulative.
          const values = base.visible.map((index) =>
            axisAggregate(spec, replaceItem(base.items[index]!), otherPrefix),
          )
          let sum = 0
          const cum = values.map((value) => (sum += value ?? 0))
          acc = { cum, values }
          showAsAccumulations.set(groupKey, acc)
        }
        const at = base.visiblePositions.get(ownPrefix[base.level]!)
        if (at === undefined) return null
        if (mode === 'runTotal') return acc.cum[at] ?? null
        if (mode === 'percentOfRunningTotal') {
          const denominator = axisAggregate(spec, parentScope(), otherPrefix)
          return denominator === null || denominator === 0 ? null : acc.cum[at]! / denominator
        }
        // RANK.EQ-style ties: equal values share the smaller rank.
        const ascending = mode === 'rankAscending'
        const isBetter = (value: number): boolean => (ascending ? value < raw : value > raw)
        acc.sorted ??= acc.values
          .filter((value): value is number => value !== null && !Number.isNaN(value))
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        const { sorted } = acc
        // binary search for the edge of the better values
        let low = 0
        let high = sorted.length
        while (low < high) {
          const middle = (low + high) >> 1
          if (isBetter(sorted[middle]!) === ascending) low = middle + 1
          else high = middle
        }
        const own = acc.values[at]
        const better = ascending ? low : sorted.length - low
        return better + (own != null && isBetter(own) ? 0 : 1)
      }
    }
  }

  const valueCells = (prefix: readonly string[]): (number | null)[] => {
    if (colLevels === 0) {
      return valueSpecs.map((spec) =>
        applyShowDataAs(aggregateBucket(prefix, [], spec), spec, prefix, []),
      )
    }
    const spec = valueSpecs[0]
    if (!spec) throw new PivotLayoutError('needsValues')
    return [
      ...colLinePaths.map((colPrefix) =>
        applyShowDataAs(aggregateBucket(prefix, colPrefix, spec), spec, prefix, colPrefix),
      ),
      applyShowDataAs(aggregateBucket(prefix, [], spec), spec, prefix, []),
    ]
  }

  const matrix: (string | number | null)[][] = []
  if (colLevels === 0) {
    matrix.push([...rowFieldsArray, ...valueSpecs.map((spec) => spec.caption)])
  } else {
    const totalWidth = levels + colLines.length + 1
    const headers: (string | number | null)[][] = Array.from({ length: colLevels }, () =>
      new Array<string | number | null>(totalWidth).fill(null),
    )
    rowFieldsArray.forEach((name, level) => {
      headers[colLevels - 1]![level] = name
    })
    let previousColPath: readonly string[] | null = null
    colLines.forEach((line, index) => {
      const colOffset = levels + index
      const path = colLinePaths[index]!
      if (line.t === 'default') {
        path.forEach((member, level) => {
          headers[level]![colOffset] = caption(columnFieldIndices[level]!, member)
        })
        if (path.length < colLevels) headers[path.length]![colOffset] = labels.subtotal
        previousColPath = null
      } else {
        path.forEach((member, level) => {
          if (previousColPath !== null && level < path.length - 1) {
            let samePrefix = true
            for (let k = 0; k <= level; k += 1) {
              if (previousColPath[k] !== path[k]) {
                samePrefix = false
                break
              }
            }
            if (samePrefix) return
          }
          headers[level]![colOffset] = caption(columnFieldIndices[level]!, member)
        })
        previousColPath = path
      }
    })
    headers[0]![levels + colLines.length] = labels.grandTotal
    matrix.push(...headers)
  }
  let previous: number[] = []
  for (const line of rowLines) {
    const path = labelsOf(line, levelItems)
    const rowLabels: (string | null)[] = new Array(levels).fill(null)
    let repeated = line.t === 'data'
    path.forEach((label, i) => {
      repeated = repeated && previous[i] === line.members[i] && i < levels - 1
      if (!repeated) rowLabels[i] = caption(rowFieldIndices[i]!, label)
    })
    if (line.t === 'default') rowLabels[path.length] = labels.subtotal
    else previous = line.members
    matrix.push([...rowLabels, ...valueCells(path)])
  }
  matrix.push([
    ...rowFieldsArray.map((_, i) => (i === 0 ? labels.grandTotal : '')),
    ...valueCells([]),
  ])

  const height = matrix.length
  const width = matrix[0]?.length ?? 0
  const numberFormats =
    colLevels === 0
      ? valueSpecs.flatMap((spec, vi) =>
          spec.numFmt ? [{ columnOffset: levels + vi, format: spec.numFmt }] : [],
        )
      : []

  const valuesOf = (keys: readonly string[]): PivotScalar[] => keys.map((key) => JSON.parse(key))
  const axisMembers = new Map<number, PivotScalar[]>()
  for (const [fields, levels] of [
    [rowFieldIndices, levelItems],
    [columnFieldIndices, colLevelItems],
    [pageFieldIndices, pageLevelItems],
  ] as const) {
    fields.forEach((field, level) => axisMembers.set(field, valuesOf(levels[level]!)))
  }
  return {
    matrix,
    width,
    height,
    numberFormats,
    definition: {
      axisMembers: [...axisMembers].map(([field, values]) => ({ field, values })),
      fieldNames,
      rowFieldIndices,
      ...(colLevels === 1 ? { columnFieldIndex: columnFieldIndices[0]! } : {}),
      ...(pageFieldIndices.length > 0
        ? {
            pageFieldIndices,
            pageLevelItems: pageLevelItems.map((items, i) =>
              captionsOf(pageFieldIndices[i]!, items),
            ),
            pageItems,
          }
        : {}),
      rowItems: captionsOf(rowFieldIndices[0]!, rowItems),
      rowLevelItems: levelItems.map((items, i) => captionsOf(rowFieldIndices[i]!, items)),
      rowLines,
      ...(colLevels === 1
        ? { columnItems: captionsOf(columnFieldIndices[0]!, colLevelItems[0]!) }
        : {}),
      ...(colLevels >= 2
        ? {
            columnFieldIndices,
            colLevelItems: colLevelItems.map((items, i) =>
              captionsOf(columnFieldIndices[i]!, items),
            ),
            colLines,
          }
        : {}),
      ...(groupings.length > 0 ? { groupings } : {}),
      ...(filterEntries.length > 0
        ? { filters: filterEntries, rowHiddenItems, colHiddenItems }
        : {}),
      values: valueSpecs.map((spec) => {
        const baseFieldIndex =
          spec.base === undefined
            ? undefined
            : spec.base.axis === 'row'
              ? rowFieldIndices[spec.base.level]!
              : columnFieldIndices[spec.base.level]!
        return {
          fieldIndex: spec.fieldIndex,
          agg: spec.agg,
          ...(spec.numFmt ? { numFmt: spec.numFmt } : {}),
          ...(spec.showDataAs ? { showDataAs: spec.showDataAs } : {}),
          ...(baseFieldIndex !== undefined ? { baseFieldIndex } : {}),
          ...(spec.base?.baseItemIndex !== undefined
            ? { baseItemIndex: spec.base.baseItemIndex }
            : {}),
          ...(spec.name !== undefined ? { name: spec.name } : {}),
          ...(spec.formula !== undefined
            ? { formula: spec.formula, calcName: spec.calcName! }
            : {}),
        }
      }),
    },
  }
}

export interface PivotArea {
  readonly startRow: number
  readonly startColumn: number
  readonly endRow: number
  readonly endColumn: number
}

export function pivotOutputArea(
  anchor: { row: number; column: number },
  layout: PivotLayout,
): PivotArea {
  return {
    startRow: anchor.row,
    startColumn: anchor.column,
    endRow: anchor.row + layout.height - 1,
    endColumn: anchor.column + layout.width - 1,
  }
}

export function areasOverlap(a: PivotArea, b: PivotArea): boolean {
  return (
    a.startRow <= b.endRow &&
    b.startRow <= a.endRow &&
    a.startColumn <= b.endColumn &&
    b.startColumn <= a.endColumn
  )
}
