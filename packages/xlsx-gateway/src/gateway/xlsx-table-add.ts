import { readAttribute } from './xlsx-sheets'
import { decodeXmlText, encodeXlsxEscapes } from './xlsx-escapes'
import { columnLabel } from '../domain/cell-address'
import { MAX_GRID_COLUMNS, MAX_GRID_ROWS } from '../shared/grid-bounds'
import { isValidDefinedName } from './xlsx-defined-names'
import {
  allocatePartPath,
  appendRelationship,
  registerContentTypeOverride,
  relativeTarget,
  relsPathFor,
  resolveRelTarget,
  type MutablePackage,
} from './xlsx-drawing-add'
import { ensureRelationshipNamespace } from './xlsx-namespace'
import { rootTail } from './xlsx-root-tail'

/// Persists tables (ListObjects) created in the editor as brand-new OOXML
/// parts: xl/tables/tableN.xml, the worksheet's <tableParts> element, the
/// worksheet→table relationship, and the [Content_Types].xml override.
/// Fail-closed: name collisions, overlaps with existing tables / the sheet
/// auto-filter / merged cells, and bad column names all abort the save.

export class TableAddError extends Error {}

export interface TableArea {
  readonly startRow: number
  readonly startColumn: number
  readonly endRow: number
  readonly endColumn: number
}

export interface TableAddition {
  readonly worksheetPath: string
  /// 0-based, header row included.
  readonly area: TableArea
  readonly name: string
  /// One per column, in order; must be non-blank and unique (the renderer
  /// sanitizes screen values before recording the add).
  readonly columnNames: readonly string[]
  /// Built-in style name; undefined = TableStyleMedium2.
  readonly style?: string | undefined
  readonly bandedRows: boolean
  readonly options?: TableStyleOptions | undefined
}

/// Excel's Table Style Options; every field defaults to Excel's own default.
export interface TableStyleOptions {
  readonly headerRow?: boolean | undefined
  readonly totalsRow?: boolean | undefined
  readonly firstColumn?: boolean | undefined
  readonly lastColumn?: boolean | undefined
  readonly bandedColumns?: boolean | undefined
  readonly filterButton?: boolean | undefined
}

export interface LocatedTable {
  readonly path: string
  readonly relId: string
  readonly xml: string
}

/// The table parts related from a worksheet, in relationship order. Shared
/// with the filter save path, which routes table-overlapping filters into
/// the table part instead of the worksheet.
export async function sheetTableParts(
  pkg: MutablePackage,
  worksheetPath: string,
): Promise<readonly LocatedTable[]> {
  const relsPath = relsPathFor(worksheetPath)
  if (!(await pkg.has(relsPath))) return []
  const relsXml = await pkg.readText(relsPath)
  const parts: LocatedTable[] = []
  for (const match of relsXml.matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const tag = match[0]
    if (!tag.includes(`Type="${TABLE_REL_TYPE}"`)) continue
    const target = /\bTarget="([^"]+)"/.exec(tag)?.[1]
    const relId = /\bId="([^"]+)"/.exec(tag)?.[1]
    if (!target || !relId) {
      throw new TableAddError(`Table relationship in "${relsPath}" has no target or id.`)
    }
    const path = resolveRelTarget(worksheetPath, target)
    if (!(await pkg.has(path))) continue
    parts.push({ path, relId, xml: await pkg.readText(path) })
  }
  return parts
}

export const TABLE_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/table'
const TABLE_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml'
const DEFAULT_TABLE_STYLE = 'TableStyleMedium2'

export async function applyTableAdditions(
  pkg: MutablePackage,
  additions: readonly TableAddition[],
  touchedEntries: Set<string>,
): Promise<void> {
  if (additions.length === 0) return
  const { names: reserved, maxId } = await tableInventory(pkg)
  let nextId = maxId
  const occupied = new Map<string, { ref: string; area: TableArea }[]>()
  for (const addition of additions) {
    validateAddition(addition)
    const lowerName = addition.name.toLowerCase()
    if (reserved.has(lowerName)) {
      throw new TableAddError(`Table name "${addition.name}" is already taken in this workbook.`)
    }
    reserved.add(lowerName)
    await assertNameNotDefined(pkg, addition.name)
    let onSheet = occupied.get(addition.worksheetPath)
    if (!onSheet) {
      onSheet = []
      for (const part of await sheetTableParts(pkg, addition.worksheetPath)) {
        const ref = /<table\b[^>]*\bref="([^"]+)"/.exec(part.xml)?.[1]
        if (ref) onSheet.push({ ref, area: parseRef(ref) })
      }
      occupied.set(addition.worksheetPath, onSheet)
    }
    const clash = onSheet.find((table) => areasOverlap(table.area, addition.area))
    if (clash)
      throw new TableAddError(`Table "${addition.name}" overlaps an existing table (${clash.ref}).`)
    onSheet.push({ ref: areaToRef(addition.area), area: addition.area })
    assertNoSheetConflicts(addition, await pkg.readText(addition.worksheetPath))

    nextId += 1
    const tablePath = await allocatePartPath(pkg, 'xl/tables/table', '.xml')
    pkg.add(tablePath, buildTableXml(nextId, addition))
    touchedEntries.add(tablePath)
    await registerContentTypeOverride(pkg, tablePath, TABLE_CONTENT_TYPE, touchedEntries)
    const relId = await appendRelationship(
      pkg,
      relsPathFor(addition.worksheetPath),
      TABLE_REL_TYPE,
      relativeTarget(addition.worksheetPath, tablePath),
    )
    touchedEntries.add(relsPathFor(addition.worksheetPath))
    pkg.write(
      addition.worksheetPath,
      appendTablePart(await pkg.readText(addition.worksheetPath), relId),
    )
    touchedEntries.add(addition.worksheetPath)
  }
}

function validateAddition(addition: TableAddition): void {
  const { area, columnNames } = addition
  if (!isValidDefinedName(addition.name)) {
    throw new TableAddError(`"${addition.name}" is not a valid table name.`)
  }
  if (
    area.startRow < 0 ||
    area.startColumn < 0 ||
    area.endRow < area.startRow ||
    area.endColumn < area.startColumn ||
    area.endRow >= MAX_GRID_ROWS ||
    area.endColumn >= MAX_GRID_COLUMNS
  ) {
    throw new TableAddError(`Table "${addition.name}" lies outside the worksheet grid.`)
  }
  const bandRows =
    (addition.options?.headerRow === false ? 0 : 1) + (addition.options?.totalsRow ? 1 : 0)
  if (area.endRow - area.startRow + 1 <= bandRows) {
    throw new TableAddError(
      `Table "${addition.name}" needs a header row plus at least one data row.`,
    )
  }
  const width = area.endColumn - area.startColumn + 1
  if (width !== columnNames.length) {
    throw new TableAddError(
      `Table "${addition.name}" spans ${width} columns but has ${columnNames.length} column names.`,
    )
  }
  validateTableColumns(columnNames, addition.name)
}

export function validateTableColumns(
  columnNames: readonly string[],
  tableName: string,
  ErrorType = TableAddError,
): void {
  const seen = new Set<string>()
  for (const name of columnNames) {
    const normalized = name.trim().toLowerCase()
    if (normalized.length === 0) {
      throw new ErrorType(`Table "${tableName}" has a blank column name.`)
    }
    if (seen.has(normalized)) {
      throw new ErrorType(`Table "${tableName}" has duplicate column name "${name}".`)
    }
    seen.add(normalized)
  }
}

/// name= and displayName= of every existing table part, lowercased.
export async function collectExistingTableNames(pkg: MutablePackage): Promise<Set<string>> {
  return (await tableInventory(pkg)).names
}

async function tableInventory(pkg: MutablePackage): Promise<{ names: Set<string>; maxId: number }> {
  const names = new Set<string>()
  let maxId = 0
  for (const path of await tablePartPaths(pkg)) {
    const open = /<table\b[^>]*>/.exec(await pkg.readText(path))?.[0] ?? ''
    for (const attribute of ['name', 'displayName']) {
      const value = readAttribute(open, attribute)
      if (value) names.add(decodeXmlText(value).toLowerCase())
    }
    const id = Number(readAttribute(open, 'id'))
    if (Number.isFinite(id)) maxId = Math.max(id, maxId)
  }
  return { names, maxId }
}

export async function tablePartPaths(pkg: MutablePackage): Promise<string[]> {
  return (await pkg.paths()).filter((path) => /^xl\/tables\/[^/]+\.xml$/.test(path))
}

/// Table names share Excel's defined-name namespace.
export async function assertNameNotDefined(pkg: MutablePackage, name: string): Promise<void> {
  const workbookXml = await pkg.readText('xl/workbook.xml')
  for (const match of workbookXml.matchAll(/<definedName\b[^>]*\bname="([^"]+)"/g)) {
    if (match[1]?.toLowerCase() === name.toLowerCase()) {
      throw new TableAddError(`Table name "${name}" collides with a defined name in the workbook.`)
    }
  }
}

/// Excel forbids a table overlapping the sheet auto-filter or merged cells.
export function assertNoSheetConflicts(
  addition: Pick<TableAddition, 'name' | 'area'>,
  worksheetXml: string,
  ErrorType = TableAddError,
  previous?: TableArea,
): void {
  const autoFilterRef = /<autoFilter\b[^>]*\bref="([^"]+)"/.exec(worksheetXml)?.[1]
  if (autoFilterRef) {
    const filter = parseRef(autoFilterRef)
    const area = addition.area
    // Some workbooks repeat a table's filter on the worksheet. Allow edits
    // that keep or shrink the existing intersection; refuse new overlap.
    if (
      areasOverlap(area, filter) &&
      (!previous ||
        Math.max(area.startRow, filter.startRow) < previous.startRow ||
        Math.max(area.startColumn, filter.startColumn) < previous.startColumn ||
        Math.min(area.endRow, filter.endRow) > previous.endRow ||
        Math.min(area.endColumn, filter.endColumn) > previous.endColumn)
    ) {
      throw new ErrorType(
        `Table "${addition.name}" overlaps the sheet auto-filter (${autoFilterRef}) — clear it first.`,
      )
    }
  }
  for (const match of worksheetXml.matchAll(/<mergeCell\b[^>]*\bref="([^"]+)"/g)) {
    const ref = match[1]
    if (ref && areasOverlap(addition.area, parseRef(ref))) {
      throw new ErrorType(
        `Table "${addition.name}" overlaps merged cells (${ref}) — unmerge them first.`,
      )
    }
  }
}

export function buildTableXml(id: number, addition: TableAddition): string {
  const ref = areaToRef(addition.area)
  const name = escapeAttribute(addition.name)
  const options = addition.options ?? {}
  const headerRows = options.headerRow === false ? 0 : 1
  const totalsRows = options.totalsRow ? 1 : 0
  const columns = addition.columnNames
    .map(
      (columnName, index) =>
        `<tableColumn id="${index + 1}" name="${escapeColumnName(columnName)}"/>`,
    )
    .join('')
  const style = escapeAttribute(addition.style ?? DEFAULT_TABLE_STYLE)
  const flag = (on: boolean | undefined): string => (on ? '1' : '0')
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    `id="${id}" name="${name}" displayName="${name}" ref="${ref}"` +
    (headerRows === 0 ? ' headerRowCount="0"' : '') +
    (totalsRows === 1 ? ' totalsRowCount="1" totalsRowShown="1"' : ' totalsRowShown="0"') +
    '>' +
    // Excel drops the filter row with the header; the button toggle hides it.
    (headerRows === 1 && options.filterButton !== false
      ? `<autoFilter ref="${autoFilterRef(addition.area, totalsRows)}"/>`
      : '') +
    `<tableColumns count="${addition.columnNames.length}">${columns}</tableColumns>` +
    `<tableStyleInfo name="${style}" showFirstColumn="${flag(options.firstColumn)}" ` +
    `showLastColumn="${flag(options.lastColumn)}" ` +
    `showRowStripes="${flag(addition.bandedRows)}" showColumnStripes="${flag(options.bandedColumns)}"/>` +
    '</table>'
  )
}

/// The filter range stops above the totals band.
export function autoFilterRef(area: TableArea, totalsRows: number): string {
  return areaToRef({ ...area, endRow: area.endRow - totalsRows })
}

/// Number of <tablePart> children the sheet already declares. `<tablePart\b`
/// does not match `<tableParts`, so the container opener is not counted.
function countTableParts(worksheetXml: string): number {
  return (worksheetXml.match(/<tablePart\b/g) ?? []).length
}

/// Appends (or extends) the worksheet's <tableParts> element. Schema order
/// puts tableParts after every print/drawing element, before extLst.
function appendTablePart(worksheetXml: string, relId: string): string {
  const xml = ensureRelationshipNamespace(worksheetXml)
  const part = `<tablePart r:id="${relId}"/>`
  const existing = /<tableParts\b[^>]*?(\/?)>/.exec(xml)
  if (existing) {
    const [opener, selfClosing] = existing
    // count is optional in CT_TableParts: when the opener omits it, count the
    // children instead — matching the attribute alone left the element behind
    // and a second <tableParts> was written before </worksheet>.
    const declared = /count="(\d+)"/.exec(opener)?.[1]
    const count = (declared === undefined ? countTableParts(xml) : Number(declared)) + 1
    if (selfClosing === '/') {
      return xml.replace(opener, `<tableParts count="${count}">${part}</tableParts>`)
    }
    const reopened =
      declared === undefined
        ? opener.replace(/>$/, ` count="${count}">`)
        : opener.replace(/count="\d+"/, `count="${count}"`)
    return xml.replace(opener, reopened).replace('</tableParts>', `${part}</tableParts>`)
  }
  const element = `<tableParts count="1">${part}</tableParts>`
  const anchor = worksheetTailOffset(xml)
  return xml.slice(0, anchor) + element + xml.slice(anchor)
}

/// Locate only the worksheet's own extension list or closing tag. A linked
/// conditional-formatting rule may carry an earlier, nested extLst.
function worksheetTailOffset(xml: string): number {
  const tail = rootTail(xml, 'worksheet')
  if (tail === null) throw new TableAddError('The worksheet part is malformed.')
  return tail.extLst === null ? tail.rootClose : tail.extLst.open
}

export function areaToRef(area: TableArea): string {
  return (
    `${columnLabel(area.startColumn)}${area.startRow + 1}` +
    `:${columnLabel(area.endColumn)}${area.endRow + 1}`
  )
}

export function parseRef(ref: string): TableArea {
  const match = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(ref.replace(/\$/g, ''))
  if (!match || !match[1] || !match[2]) {
    throw new TableAddError(`Unsupported range reference "${ref}" in the workbook.`)
  }
  const startColumn = labelToIndex(match[1])
  const startRow = Number(match[2]) - 1
  const endColumn = match[3] ? labelToIndex(match[3]) : startColumn
  const endRow = match[4] ? Number(match[4]) - 1 : startRow
  return { startRow, startColumn, endRow, endColumn }
}

function labelToIndex(label: string): number {
  let index = 0
  for (const char of label) index = index * 26 + (char.charCodeAt(0) - 64)
  return index - 1
}

export function areasOverlap(a: TableArea, b: TableArea): boolean {
  return (
    a.startRow <= b.endRow &&
    b.startRow <= a.endRow &&
    a.startColumn <= b.endColumn &&
    b.startColumn <= a.endColumn
  )
}

/// tableColumn@name is an ST_Xstring and has to spell its header cell. An XML
/// reader turns raw attribute whitespace into spaces, so it is escaped too.
export function escapeColumnName(name: string): string {
  return escapeAttribute(encodeXlsxEscapes(name))
    .replaceAll('\n', '_x000a_')
    .replaceAll('\t', '_x0009_')
}

export function escapeAttribute(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
