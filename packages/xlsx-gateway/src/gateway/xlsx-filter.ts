import { formatRangeRef, parseRange } from '../domain/cell-address'
import { rowsFromFilterMask, validFilterRowMask } from '../shared/filter-row-mask'
import { areaOnGrid } from '../shared/grid-bounds'
import { readAttribute } from './xlsx-sheets'

/// Writes a declarative filter snapshot into worksheet XML: the
/// `<autoFilter>` element (with per-column value / custom criteria) plus row
/// visibility inside the filter's row span. Unsupported criteria fail closed.
/// A filter whose range sits inside an Excel table is routed into the table
/// part instead (Excel stores table filters there, never on the worksheet) —
/// see `applyTableFilterState` and `applyRowVisibilityState`.

export class FilterEditError extends Error {}

interface CellArea {
  readonly startRow: number
  readonly endRow: number
  readonly startColumn: number
  readonly endColumn: number
}

export interface FilterColumnState {
  readonly colId: number
  readonly values?: readonly string[] | undefined
  readonly blank?: boolean | undefined
  readonly customs?:
    | {
        readonly and?: boolean | undefined
        readonly filters: readonly {
          readonly val: string | number
          readonly operator?: string | undefined
        }[]
      }
    | undefined
}

export interface SheetFilterState {
  readonly sheetName: string
  readonly filter: {
    readonly range: CellArea
    readonly columns: readonly FilterColumnState[]
  } | null
  readonly hiddenRows: readonly number[]
  readonly hiddenRowMask?: readonly number[] | undefined
  readonly visibilityRange: CellArea
}

const CUSTOM_OPERATORS = new Set([
  'equal',
  'notEqual',
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
])

const AUTO_FILTER = /<autoFilter\b[^>]*\/>|<autoFilter\b[^>]*>[\s\S]*?<\/autoFilter>/

/// Criteria the reader leaves out of the snapshot (table_styles.rs and
/// worksheet.rs): the grid cannot show them, so the user cannot have removed them.
const UNREAD_CRITERIA = /<(?:\w+:)?(?:dateGroupItem|dynamicFilter|top10|colorFilter|iconFilter)\b/

/// The columns of the saved filter, with the file's own XML for those the
/// snapshot cannot carry. A snapshot without any criteria is Clear Filter and
/// clears those too.
function serializeColumns(
  columns: readonly FilterColumnState[],
  offset: number,
  width: number,
  existing: string | undefined,
): string {
  const written = columns
    .map((column) => ({
      colId: column.colId + offset,
      xml: serializeFilterColumn(column, offset),
    }))
    .filter(({ xml }) => xml !== '')
  if (written.length === 0) return ''
  const edited = new Set(written.map(({ colId }) => colId))
  for (const [xml] of (existing ?? '').matchAll(
    /<filterColumn\b[^>]*?(?:\/>|>[\s\S]*?<\/filterColumn>)/g,
  )) {
    const colId = Number(readAttribute(xml, 'colId') ?? NaN)
    if (colId < width && !edited.has(colId) && UNREAD_CRITERIA.test(xml))
      written.push({ colId, xml })
  }
  return written
    .sort((left, right) => left.colId - right.colId)
    .map(({ xml }) => xml)
    .join('')
}

export function applyFilterState(worksheetXml: string, state: SheetFilterState): string {
  const existing = AUTO_FILTER.exec(worksheetXml)
  const element = state.filter === null ? '' : serializeAutoFilter(state.filter, existing?.[0])
  let xml = worksheetXml
  if (existing) {
    xml =
      worksheetXml.slice(0, existing.index) +
      element +
      worksheetXml.slice(existing.index + existing[0].length)
  } else if (element !== '') {
    xml = insertAfterSheetData(worksheetXml, element)
  }
  return applyRowVisibilityState(xml, state)
}

/// The worksheet half of a table-routed filter: row visibility only. The
/// `<autoFilter>` element itself lives in the table part, and a worksheet
/// element overlapping a table is invalid OOXML that Excel repairs away.
export function applyRowVisibilityState(worksheetXml: string, state: SheetFilterState): string {
  const range = state.visibilityRange
  if (state.hiddenRowMask !== undefined) {
    if (state.hiddenRows.length || !state.filter || !validFilterRowMask(state.hiddenRowMask, range))
      throw new FilterEditError('Invalid workbook filter row mask.')
    return applyRowVisibility(
      worksheetXml,
      range,
      rowsFromFilterMask(state.hiddenRowMask, range.startRow),
    )
  }
  const rows = [...new Set(state.hiddenRows)]
    .filter((row) => row > range.startRow && row <= range.endRow)
    .sort((a, b) => a - b)
  return applyRowVisibility(worksheetXml, range, rows.values())
}

/// Geometry of the table part a filter routed into, in final (post-shift)
/// coordinates: the full table ref including the totals band.
export interface TableFilterRoute {
  readonly area: CellArea
  /// headerRowCount/@headerRowCount of the table part (Excel default 1).
  readonly headerRowCount: number
  /// totalsRowCount/@totalsRowCount of the table part (Excel default 0).
  readonly totalsRowCount: number
}

/// Rewrites the `<autoFilter>` element inside a table part from the
/// declarative snapshot. Excel keeps the table's filter here, spanning the
/// header row through the last data row (the totals band is excluded), with
/// filterColumn/@colId offsets from the table's left edge. `filter: null`
/// (or a snapshot without criteria) leaves the bare element — Clear Filter
/// semantics; a headerless table cannot carry filter buttons, so its element
/// is dropped like the table-add/table-edit paths do.
export function applyTableFilterState(
  tableXml: string,
  route: TableFilterRoute,
  filter: SheetFilterState['filter'],
): string {
  if (route.headerRowCount === 0) {
    return tableXml.replace(AUTO_FILTER, '')
  }
  const ref = formatRangeRef(
    { ...route.area, endRow: route.area.endRow - route.totalsRowCount },
    'explicit',
  )
  let element = `<autoFilter ref="${ref}"/>`
  if (filter !== null) {
    const offset = filter.range.startColumn - route.area.startColumn
    const width = route.area.endColumn - route.area.startColumn + 1
    for (const column of filter.columns) {
      const colId = column.colId + offset
      if (colId < 0 || colId > width - 1) {
        throw new FilterEditError('A filter column falls outside its table and cannot be saved.')
      }
    }
    const columns = serializeColumns(filter.columns, offset, width, AUTO_FILTER.exec(tableXml)?.[0])
    if (columns !== '') element = `<autoFilter ref="${ref}">${columns}</autoFilter>`
  }
  if (AUTO_FILTER.test(tableXml)) {
    return tableXml.replace(AUTO_FILTER, () => element)
  }
  return tableXml.replace(/<table\b[^>]*>/, (open) => `${open}${element}`)
}

function serializeAutoFilter(
  filter: NonNullable<SheetFilterState['filter']>,
  existing: string | undefined,
): string {
  const ref = formatRangeRef(areaOnGrid(filter.range), 'explicit')
  // colIds count from the left edge: another corner is another filter
  const existingRef = existing && readAttribute(existing, 'ref')?.replaceAll('$', '')
  const corner = existingRef ? parseRange(existingRef) : undefined
  const sameFilter =
    corner?.startRow === filter.range.startRow && corner.startColumn === filter.range.startColumn
  const width = filter.range.endColumn - filter.range.startColumn + 1
  const columns = serializeColumns(filter.columns, 0, width, sameFilter ? existing : undefined)
  return columns === ''
    ? `<autoFilter ref="${ref}"/>`
    : `<autoFilter ref="${ref}">${columns}</autoFilter>`
}

/// `columnOffset` re-bases wire colIds (relative to the snapshot range's
/// first column) onto the element's own left edge; worksheet snapshots pass 0.
function serializeFilterColumn(column: FilterColumnState, columnOffset: number): string {
  const colId = column.colId + columnOffset
  if (colId < 0) {
    throw new FilterEditError('A filter column falls outside its range and cannot be saved.')
  }
  const parts: string[] = []
  if (column.values !== undefined || column.blank) {
    const blank = column.blank ? ' blank="1"' : ''
    const values = (column.values ?? [])
      .map((value) => `<filter val="${escapeXmlAttribute(value)}"/>`)
      .join('')
    parts.push(`<filters${blank}>${values}</filters>`)
  }
  if (column.customs) {
    for (const custom of column.customs.filters) {
      if (custom.operator !== undefined && !CUSTOM_OPERATORS.has(custom.operator)) {
        throw new FilterEditError(
          `Filter condition "${custom.operator}" cannot be saved as XLSX yet.`,
        )
      }
    }
    const and = column.customs.and ? ' and="1"' : ''
    const filters = column.customs.filters
      .map((custom) => {
        const operator =
          custom.operator === undefined || custom.operator === 'equal'
            ? ''
            : ` operator="${custom.operator}"`
        return `<customFilter${operator} val="${escapeXmlAttribute(String(custom.val))}"/>`
      })
      .join('')
    parts.push(`<customFilters${and}>${filters}</customFilters>`)
  }
  if (parts.length === 0) return ''
  return `<filterColumn colId="${colId}">${parts.join('')}</filterColumn>`
}

/// Schema order places autoFilter after sheetData (and after the protection
/// block when present).
function insertAfterSheetData(worksheetXml: string, element: string): string {
  let insertAt = -1
  for (const pattern of [
    /<sheetData\s*\/>|<\/sheetData>/,
    /<sheetProtection\b[^>]*\/>/,
    /<protectedRanges\b[^>]*\/>|<\/protectedRanges>/,
    /<\/scenarios>/,
  ]) {
    const match = pattern.exec(worksheetXml)
    if (match) insertAt = Math.max(insertAt, match.index + match[0].length)
  }
  if (insertAt < 0) throw new FilterEditError('Worksheet has no sheetData element.')
  return worksheetXml.slice(0, insertAt) + element + worksheetXml.slice(insertAt)
}

/// Declarative row visibility inside the filter's data rows: listed rows are
/// hidden, every other row in the span is unhidden (matching how Excel
/// re-evaluates a filter). The header row is never touched.
function applyRowVisibility(
  worksheetXml: string,
  range: CellArea,
  hiddenRows: Iterator<number>,
): string {
  // Merge ordered hidden rows with sheetData once. Re-scanning the growing XML
  // for every absent (blank) row makes saving a sparse filtered sheet quadratic.
  let next = hiddenRows.next()
  const before = (exclusive: number): string => {
    let xml = ''
    while (!next.done && next.value < exclusive) {
      xml += `<row r="${next.value + 1}" hidden="1"/>`
      next = hiddenRows.next()
    }
    return xml
  }
  const xml = worksheetXml.replace(
    /<row\b([^>]*?)(\/>|>)|<\/sheetData>|<sheetData\s*\/>/g,
    (full, attributes?: string, close?: string) => {
      if (attributes === undefined) {
        const tail = before(Infinity)
        return full === '</sheetData>'
          ? tail + full
          : tail
            ? `<sheetData>${tail}</sheetData>`
            : full
      }
      const number = /(?:^|\s)r="([0-9]+)"/.exec(attributes)?.[1]
      if (number === undefined) return full
      const row = Number(number) - 1
      const missing = before(row)
      if (row <= range.startRow || row > range.endRow) return missing + full
      const hidden = !next.done && next.value === row
      if (hidden) next = hiddenRows.next()
      const rest = attributes.replace(/\s*hidden="[^"]*"/, '')
      return `${missing}<row${rest}${hidden ? ' hidden="1"' : ''}${close}`
    },
  )
  if (!next.done) throw new FilterEditError('Worksheet has no sheetData element.')
  return xml
}

function escapeXmlAttribute(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}
