/// Structural row/column transforms for worksheet XML. Operations replay in
/// order; each rewrites row/cell addresses, same-sheet formula references,
/// merges, and range-scoped features (hyperlinks, autoFilter, data
/// validations, conditional formatting). Anything that cannot be shifted
/// safely throws — the save must fail closed rather than corrupt references.

import { columnToLetters, formatRangeRef, lettersToColumn } from '../domain/cell-address'
import {
  deleteTableRows,
  moveTableRows,
  undoTableRowMove,
  type TableRowOutcome,
  type TableRowRefusal,
} from './table-rows'
import type { WorkbookStyleEdit } from '../shared/edit-schemas'
import {
  areaOnGrid,
  GRID_COLUMN,
  GRID_ROW,
  MAX_GRID_COLUMNS,
  MAX_GRID_ROWS,
} from '../shared/grid-bounds'
import { decodeXmlText } from './xlsx-escapes'

export type StructuralOp =
  | {
      readonly kind: 'insert-rows' | 'remove-rows' | 'insert-cols' | 'remove-cols'
      readonly index: number
      readonly count: number
      /// An undone row delete: the start columns of the tables it shortened,
      /// which take the rows back in at their edge too.
      readonly undo?: readonly number[]
    }
  /// Whole-row move: rows [index, index+count) relocate to sit before the
  /// pre-move row `before`. A bijection (nothing is deleted), so row
  /// attributes travel with their rows and references never turn into #REF!.
  | {
      readonly kind: 'move-rows'
      readonly index: number
      readonly count: number
      readonly before: number
      /// An undo, which takes rows back out of a table they had joined: the
      /// start columns of those tables, or true when that is not known.
      readonly undo?: true | readonly number[]
    }
  | { readonly kind: 'merge-cells' | 'unmerge-cells'; readonly range: CellArea }
  /// size: points for rows, character width for columns; null = sheet default.
  | {
      readonly kind: 'set-row-size' | 'set-col-size'
      readonly start: number
      readonly end: number
      readonly size: number | null
      /// Rows only: the size is an auto-fit result, stored as Excel stores it
      /// (ht without customHeight) so the row stays in auto mode.
      readonly fitted?: boolean
    }
  | {
      readonly kind: 'set-rows-hidden' | 'set-cols-hidden'
      readonly start: number
      readonly end: number
      readonly hidden: boolean
    }
  /// Column default format (Excel select-all/full-column semantics): resolved
  /// against each existing <col>'s style so widths/outline attrs survive.
  | {
      readonly kind: 'set-col-style'
      readonly start: number
      readonly end: number
      readonly style: WorkbookStyleEdit
    }
  /// level: absolute outline level 0-7 (0 removes the attribute); an omitted
  /// collapsed leaves the file's collapsed flag untouched.
  | {
      readonly kind: 'set-rows-outline' | 'set-cols-outline'
      readonly start: number
      readonly end: number
      readonly level: number
      readonly collapsed?: boolean
    }
  /// sheetPr/outlinePr summary placement; true is the schema default and
  /// drops the attribute.
  | {
      readonly kind: 'set-outline-pr'
      readonly summaryBelow: boolean
      readonly summaryRight: boolean
    }

export type AxisAttributeOp = Extract<StructuralOp, { start: number }>

/// True for operations that shift coordinates or reshape merges — the ones
/// whose sibling parts (drawing anchors, table ranges, calcChain) must move
/// with the sheet. Sizing and visibility changes don't move anything.
export function isShiftingOp(op: StructuralOp): boolean {
  return 'index' in op || 'range' in op
}

export interface CellArea {
  readonly startRow: number
  readonly endRow: number
  readonly startColumn: number
  readonly endColumn: number
}

export type RowColumnOp = Extract<StructuralOp, { index: number }>

export class StructuralShiftError extends Error {}

export function inferWorksheetAddresses(worksheetXml: string): string {
  const sheetDataOpen = /<sheetData\b[^>]*>/.exec(worksheetXml)
  const closeIndex = worksheetXml.lastIndexOf('</sheetData>')
  if (!sheetDataOpen || closeIndex < sheetDataOpen.index + sheetDataOpen[0].length) {
    return worksheetXml
  }

  const bodyStart = sheetDataOpen.index + sheetDataOpen[0].length
  const body = worksheetXml.slice(bodyStart, closeIndex)
  let currentRow = 0
  let firstRow = true
  let changed = false
  const normalizedBody = body.replace(/<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g, (rowXml) => {
    const rowOpenEnd = rowXml.indexOf('>')
    if (rowOpenEnd === -1) return rowXml
    // The open tag keeps its closing `>` (or `/>`) so a self-closing row is
    // re-emitted as-is instead of gaining a stray `</row>`.
    const rowOpen = rowXml.slice(0, rowOpenEnd + 1)
    const selfClosing = rowOpen.endsWith('/>')
    const rowBody = selfClosing ? '' : rowXml.slice(rowOpenEnd + 1, rowXml.length - '</row>'.length)
    const explicitRow = readPositiveInteger(readTagAttribute(rowOpen, 'r'))
    const rowNumber = explicitRow ?? (firstRow ? 1 : currentRow + 1)
    firstRow = false
    currentRow = rowNumber
    let nextColumn = 0
    const rowAttributeMissing = readTagAttribute(rowOpen, 'r') === undefined
    let rowChanged = rowAttributeMissing
    const normalizedCells = rowBody.replace(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g, (cellXml) => {
      const cellOpenEnd = cellXml.indexOf('>')
      if (cellOpenEnd === -1) return cellXml
      const cellOpen = cellXml.slice(0, cellOpenEnd + 1)
      const cellSelfClosing = cellOpen.endsWith('/>')
      const cellBody = cellSelfClosing
        ? ''
        : cellXml.slice(cellOpenEnd + 1, cellXml.length - '</c>'.length)
      const explicitAddress = readTagAttribute(cellOpen, 'r')
      const parsed = explicitAddress === undefined ? null : parseA1(explicitAddress)
      nextColumn = parsed === null ? nextColumn + 1 : parsed.column + 1
      if (explicitAddress !== undefined) return cellXml
      rowChanged = true
      const address = `${columnToLetters(nextColumn - 1)}${rowNumber}`
      const normalizedOpen = addTagAttribute(cellOpen, 'r', address)
      return cellSelfClosing ? normalizedOpen : `${normalizedOpen}${cellBody}</c>`
    })
    const normalizedOpen = rowAttributeMissing
      ? addTagAttribute(rowOpen, 'r', String(rowNumber))
      : rowOpen
    changed ||= rowChanged
    return selfClosing
      ? `${normalizedOpen}${normalizedCells}`
      : `${normalizedOpen}${normalizedCells}</row>`
  })

  return changed
    ? worksheetXml.slice(0, bodyStart) + normalizedBody + worksheetXml.slice(closeIndex)
    : worksheetXml
}

function readTagAttribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)
  return match?.[1] ?? match?.[2]
}

function setTagAttribute(tag: string, name: string, value: string): string {
  const pattern = new RegExp(`((?:^|\\s)${name}\\s*=\\s*)(?:"[^"]*"|'[^']*')`)
  if (!pattern.test(tag)) return addTagAttribute(tag, name, value)
  return tag.replace(pattern, (_match, prefix: string) => `${prefix}"${value}"`)
}

function addTagAttribute(tag: string, name: string, value: string): string {
  const nameEnd = /^<[^ \t\r\n/>]+/.exec(tag)?.[0].length ?? 1
  return `${tag.slice(0, nameEnd)} ${name}="${value}"${tag.slice(nameEnd)}`
}

function readPositiveInteger(value: string | undefined): number | undefined {
  if (value === undefined || !/^[0-9]+$/.test(value)) return undefined
  const number = Number(value)
  return number > 0 && Number.isSafeInteger(number) ? number : undefined
}

export function applyStructuralOps(
  worksheetXml: string,
  ops: readonly StructuralOp[],
  sheetName: string,
  /// Interns base-xf + delta into cellXfs and returns the new index; required
  /// for 'set-col-style' ops (undefined drops them — caller must supply it
  /// whenever such ops exist).
  resolveColStyle?: (baseXfIndex: number, delta: WorkbookStyleEdit) => number,
): string {
  let xml = ops.length === 0 ? worksheetXml : inferWorksheetAddresses(worksheetXml)
  let outlineTouched = false
  for (const op of mergeRowBlocks(ops)) {
    if ('blocks' in op) {
      xml = transformRows(xml, sheetName, op)
      continue
    }
    if ('start' in op) {
      outlineTouched ||= 'level' in op
      xml =
        op.kind === 'set-row-size' ||
        op.kind === 'set-rows-hidden' ||
        op.kind === 'set-rows-outline'
          ? applyRowAttributeOp(xml, op)
          : applyColAttributeOp(xml, op, resolveColStyle)
      continue
    }
    if ('summaryBelow' in op) {
      xml = applyOutlinePr(xml, op)
      continue
    }
    if (!('index' in op)) {
      xml = applyMergeOp(xml, op)
      continue
    }
    const shift = toShift(op)
    if (axisOf(op) === 'column') {
      xml = shift.swap
        ? materializeSharedGroupsTheMoveTouches(xml, sheetName, shift.swap, true)
        : materializeSharedGroupsTheShiftBreaks(xml, sheetName, shift, 'column', true)
      xml = transformColumnOperation(xml, sheetName, shift)
    } else {
      xml = transformRows(xml, sheetName, shift)
    }
  }
  if (outlineTouched) xml = syncOutlineSummaryLevels(xml)
  return shiftThresholds(shiftOleObjectAnchors(xml, ops), sheetName, ops)
}

function transformRows(worksheetXml: string, sheetName: string, shift: Shift): string {
  let xml = worksheetXml
  xml = shift.swap
    ? materializeSharedGroupsTheMoveTouches(xml, sheetName, shift.swap, true)
    : materializeSharedGroupsTheShiftBreaks(xml, sheetName, shift, 'row', true)
  xml = transformSheetRows(xml, shift)
  xml = transformFormulas(xml, sheetName, shift, 'row')
  return transformRangedFeatures(xml, sheetName, shift, 'row')
}

/// Embedded OLE objects anchor through the worksheet's own `<oleObjects>`
/// (`objectPr/anchor` with drawing-style from/to markers), not the drawing
/// part, so `shiftDrawingAnchors` never sees them. The renderer shifts the
/// in-memory `ole` visual on inserts/deletes; the saved anchor has to follow
/// or the object jumps back over the wrong cells on reopen.
export function shiftOleObjectAnchors(worksheetXml: string, ops: readonly StructuralOp[]): string {
  if (!worksheetXml.includes('<oleObjects')) return worksheetXml
  return worksheetXml.replace(/<oleObjects\b[\s\S]*?<\/oleObjects>/g, (block) =>
    shiftDrawingAnchors(block, ops),
  )
}

/// A note may belong to an otherwise blank cell. An insert must not silently
/// push it off the sheet, whereas deleting its cell removes the note too.
function moveNoteCell(
  row: number,
  column: number,
  shifts: ReturnType<typeof rowColumnShifts>,
): { row: number; column: number } | null {
  const cell = { row, column }
  for (const { shift, axis } of shifts) {
    const moved = movePosition(cell[axis], shift)
    if (moved === null) return null
    if (moved > lastIndex(axis)) {
      throw new StructuralShiftError('The insert would push a comment off the end of the sheet.')
    }
    cell[axis] = moved
  }
  return cell
}

/// A threaded comment has a legacy mirror and one entry per reply. Patch
/// just their addresses so rich text, identities and mentions survive.
export function shiftCommentReferences(xml: string, ops: readonly StructuralOp[]): string {
  const shifts = rowColumnShifts(ops)
  return xml.replace(
    /<((?:[\w.-]+:)?(?:comment|threadedComment))\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g,
    (entry) => {
      const open = entry.slice(0, entry.indexOf('>') + 1)
      const cell = parseA1(readTagAttribute(open, 'ref') ?? '')
      if (!cell) return entry
      const moved = moveNoteCell(cell.row, cell.column, shifts)
      if (!moved) return ''
      if (moved.row === cell.row && moved.column === cell.column) return entry
      const ref = `${columnToLetters(moved.column)}${moved.row + 1}`
      return setTagAttribute(open, 'ref', ref) + entry.slice(open.length)
    },
  )
}

/// VML stores the owning cell separately from the box. Move the box by
/// the cell's displacement, even when the box starts above the inserted row.
export function shiftVmlNoteShapes(xml: string, ops: readonly StructuralOp[]): string {
  const shifts = rowColumnShifts(ops)
  return xml.replace(/<((?:[\w.-]+:)?shape)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g, (shape) => {
    if (!/<(?:[\w.-]+:)?ClientData\b[^>]*\bObjectType\s*=\s*["']Note["']/.test(shape)) return shape
    const row = /(<(?:[\w.-]+:)?Row>\s*)(\d+)/.exec(shape)
    const column = /(<(?:[\w.-]+:)?Column>\s*)(\d+)/.exec(shape)
    if (!row || !column) return shape
    const moved = moveNoteCell(Number(row[2]), Number(column[2]), shifts)
    if (!moved) return ''
    const rowDelta = moved.row - Number(row[2])
    const columnDelta = moved.column - Number(column[2])
    if (!rowDelta && !columnDelta) return shape
    return shape
      .replace(row[0], () => `${row[1]}${moved.row}`)
      .replace(column[0], () => `${column[1]}${moved.column}`)
      .replace(/(<(?:[\w.-]+:)?Anchor>)([^<]+)/, (full, open: string, body: string) => {
        const marks = body.split(',')
        if (marks.length !== 8) return full
        // Keep the box the same size at the edges. Odd entries are pixel offsets.
        for (const i of [0, 2]) {
          const delta = i === 0 ? columnDelta : rowDelta
          if (!delta) continue
          const limit = lastIndex(i === 0 ? 'column' : 'row')
          const offset = Math.max(-Number(marks[i]), Math.min(delta, limit - Number(marks[i + 4])))
          if (!Number.isInteger(offset)) return full
          for (const at of [i, i + 4]) {
            marks[at] = marks[at]!.replace(/\d+/, (n) => String(Number(n) + offset))
          }
        }
        return open + marks.join(',')
      })
  })
}

/// Legacy VML shapes carry an `<x:Anchor>` of eight comma-separated values:
/// col, colOff(px), row, rowOff(px), col2, colOff2, row2, rowOff2. Only the
/// OLE object shapes (`ObjectType="Pict"`) shift here — the renderer places
/// the object by that anchor when the x14 `objectPr` has none. Note shapes
/// and their owning cells shift separately with the comments part.
export function shiftVmlObjectAnchors(vmlXml: string, ops: readonly StructuralOp[]): string {
  const shifting = rowColumnOps(ops)
  if (shifting.length === 0 || !vmlXml.includes('ObjectType="Pict"')) return vmlXml
  return vmlXml.replace(/<v:shape\b[\s\S]*?<\/v:shape>/g, (shape) => {
    if (!/<x:ClientData\b[^>]*\bObjectType="Pict"/.test(shape)) return shape
    return shape.replace(
      /(<x:Anchor>)([^<]*)(<\/x:Anchor>)/,
      (_m, open: string, inner: string, close: string) => {
        const values = inner.split(',').map((part) => Number(part.trim()))
        if (values.length !== 8 || values.some((value) => !Number.isFinite(value))) return _m
        return `${open}${shiftVmlAnchorValues(values, shifting).join(', ')}${close}`
      },
    )
  })
}

/// Mirrors the drawing-anchor rules: swaps judge from/to as a pair, deletes
/// clamp marks inside the span to its start with a zeroed pixel offset.
function shiftVmlAnchorValues(values: readonly number[], ops: readonly RowColumnOp[]): number[] {
  const next = [...values]
  for (const op of ops) {
    const shift = toShift(op)
    // [col, colOff, row, rowOff, col2, colOff2, row2, rowOff2]
    const from = axisOf(op) === 'row' ? 2 : 0
    const to = from + 4
    if (shift.swap) {
      const moved = moveObjectRange(next[from]!, next[to]!, shift)
      if (moved) {
        next[from] = moved.start
        next[to] = moved.end
      }
      continue
    }
    for (const at of [from, to]) {
      const moved = moveAnchorMark(next[at]!, shift)
      next[at] = Math.min(moved.position, lastIndex(axisOf(op)))
      if (moved.clamped) next[at + 1] = 0
    }
  }
  return next
}

const SHEET_PR_PATTERN = /<sheetPr\b[^>]*\/>|<sheetPr\b[^>]*>[\s\S]*?<\/sheetPr>/
const OUTLINE_PR_PATTERN = /<outlinePr\b[^>]*\/>|<outlinePr\b[^>]*>[\s\S]*?<\/outlinePr>/

export function applyOutlinePr(
  xml: string,
  op: Extract<StructuralOp, { summaryBelow: boolean }>,
): string {
  const attributes =
    (op.summaryBelow ? '' : ' summaryBelow="0"') + (op.summaryRight ? '' : ' summaryRight="0"')
  const existing = SHEET_PR_PATTERN.exec(xml)
  const sheetPr = existing?.[0]
  const current = sheetPr === undefined ? undefined : OUTLINE_PR_PATTERN.exec(sheetPr)?.[0]
  // Other outlinePr attributes (applyStyles, showOutlineSymbols) stay verbatim.
  const kept = (current ?? '')
    .replace(/^<outlinePr\b|\/?>$|<\/outlinePr>$/g, '')
    .replace(/\s+summary(?:Below|Right)="[^"]*"/g, '')
    .replace(/>.*$/s, '')
    .trim()
  const element =
    kept === '' && attributes === '' ? '' : `<outlinePr${kept ? ` ${kept}` : ''}${attributes}/>`
  if (sheetPr === undefined) {
    if (element === '') return xml
    return xml.replace(
      /(<worksheet\b[^>]*>)/,
      (_full, open: string) => `${open}<sheetPr>${element}</sheetPr>`,
    )
  }
  let next: string
  if (current !== undefined) {
    next = sheetPr.replace(OUTLINE_PR_PATTERN, () => element)
  } else if (element === '') {
    next = sheetPr
  } else if (sheetPr.endsWith('/>')) {
    next = `${sheetPr.slice(0, -2)}>${element}</sheetPr>`
  } else {
    // Schema order: tabColor, outlinePr, pageSetUpPr.
    const pageSetUp = /<pageSetUpPr\b/.exec(sheetPr)
    next = pageSetUp
      ? `${sheetPr.slice(0, pageSetUp.index)}${element}${sheetPr.slice(pageSetUp.index)}`
      : sheetPr.replace(/<\/sheetPr>$/, `${element}</sheetPr>`)
  }
  const emptied = /^<sheetPr\b([^>]*)>\s*<\/sheetPr>$/.exec(next)
  if (emptied && emptied[1]!.trim() === '') next = ''
  return xml.replace(SHEET_PR_PATTERN, () => next)
}

/// Excel sizes the outline gutter from sheetFormatPr's outlineLevelRow/Col;
/// recompute both maxima after outline edits so the bars actually show.
function syncOutlineSummaryLevels(xml: string): string {
  let maxRow = 0
  for (const match of xml.matchAll(/<row\b[^>]*?\boutlineLevel="([0-9]+)"/g)) {
    maxRow = Math.max(maxRow, Number(match[1]))
  }
  let maxCol = 0
  for (const match of xml.matchAll(/<col\b[^>]*?\boutlineLevel="([0-9]+)"/g)) {
    maxCol = Math.max(maxCol, Number(match[1]))
  }
  const attributes =
    (maxRow > 0 ? ` outlineLevelRow="${maxRow}"` : '') +
    (maxCol > 0 ? ` outlineLevelCol="${maxCol}"` : '')
  const existing = /<sheetFormatPr\b([^>]*?)(\/?)>/.exec(xml)
  if (existing) {
    const kept = existing[1]!
      .replace(/\s+outlineLevelRow="[^"]*"/g, '')
      .replace(/\s+outlineLevelCol="[^"]*"/g, '')
    return (
      xml.slice(0, existing.index) +
      `<sheetFormatPr${kept}${attributes}${existing[2]}>` +
      xml.slice(existing.index + existing[0].length)
    )
  }
  if (!attributes) return xml
  const anchor = /<cols\b|<sheetData\b/.exec(xml)
  if (!anchor) return xml
  return (
    xml.slice(0, anchor.index) +
    `<sheetFormatPr defaultRowHeight="15"${attributes}/>` +
    xml.slice(anchor.index)
  )
}

function parseMergeArea(ref: string): CellArea | null {
  const [startRef, endRef] = ref.split(':')
  const start = parseA1(startRef ?? '')
  const end = parseA1(endRef ?? startRef ?? '')
  if (!start || !end) return null
  return {
    startRow: Math.min(start.row, end.row),
    endRow: Math.max(start.row, end.row),
    startColumn: Math.min(start.column, end.column),
    endColumn: Math.max(start.column, end.column),
  }
}

function removeIntersectingMergeCells(xml: string, area: CellArea): string {
  const without = xml.replace(/<mergeCell\b[^>]*\bref="([^"]+)"[^>]*\/>/g, (full, ref: string) => {
    const existing = parseMergeArea(ref)
    return existing && areasOverlap(existing, area) ? '' : full
  })
  return refreshMergeCount(without)
}

function applyMergeOp(xml: string, op: Extract<StructuralOp, { range: CellArea }>): string {
  const ref = formatRangeRef(areaOnGrid(op.range), 'explicit')
  if (op.kind === 'unmerge-cells') {
    return removeIntersectingMergeCells(xml, op.range)
  }
  // Never emit degenerate 1x1 <mergeCell> entries.
  if (op.range.startRow === op.range.endRow && op.range.startColumn === op.range.endColumn) {
    return xml
  }
  const cleaned = removeIntersectingMergeCells(xml, op.range)
  const element = `<mergeCell ref="${ref}"/>`
  if (cleaned.includes('</mergeCells>')) {
    return refreshMergeCount(cleaned.replace('</mergeCells>', () => `${element}</mergeCells>`))
  }
  // Schema order places mergeCells after autoFilter (when present), which in
  // turn follows sheetData.
  const section = `<mergeCells count="1">${element}</mergeCells>`
  const autoFilter = /<autoFilter\b[^>]*\/>|<autoFilter\b[^>]*>[\s\S]*?<\/autoFilter>/.exec(cleaned)
  if (autoFilter) {
    const insertAt = autoFilter.index + autoFilter[0].length
    return cleaned.slice(0, insertAt) + section + cleaned.slice(insertAt)
  }
  if (cleaned.includes('</sheetData>')) {
    return cleaned.replace('</sheetData>', () => `</sheetData>${section}`)
  }
  const emptySheetData = /<sheetData\s*\/>/
  if (emptySheetData.test(cleaned)) {
    return cleaned.replace(emptySheetData, (match) => `${match}${section}`)
  }
  throw new StructuralShiftError('Worksheet has no sheetData element.')
}

function formatSize(size: number): string {
  return String(Math.round(size * 100) / 100)
}

/// Sets `ht`/`customHeight` or `hidden` on every row in the span. Rows the
/// file never materialized are created in order — but only when the op sets
/// something (a default-reset on a missing row is already the default).
function applyRowAttributeOp(xml: string, op: AxisAttributeOp): string {
  // col-only op: never dispatched here, but narrow the union for the checks below
  if ('style' in op) return xml
  // start/end are 0-based. The op schema caps `row`, but a direct caller need
  // not, and an uncapped span materialises <row r="5000000">. Clamp the tail;
  // a span starting outside the grid is dropped rather than written onto the
  // last row in its place.
  const start = op.start
  const end = Math.min(op.end, MAX_GRID_ROWS - 1)
  if (start > end) return xml
  const customHeight = 'size' in op && op.fitted ? '' : ' customHeight="1"'
  const seen = new Set<number>()
  let result = xml.replace(/<row\b([^>]*?)(\/>|>)/g, (full, attributes: string, close: string) => {
    const rowNumber = /(?:^|\s)r="([0-9]+)"/.exec(attributes)?.[1]
    if (rowNumber === undefined) return full
    const rowIndex = Number(rowNumber) - 1
    if (rowIndex < start || rowIndex > end) return full
    seen.add(rowIndex)
    let patched = attributes
    if ('size' in op) {
      // Require leading whitespace: `\s*ht=` would match the tail of
      // `customHeight=` and leave a malformed bare `customHeig` attribute.
      patched = patched.replace(/\s+ht="[^"]*"/, '').replace(/\s+customHeight="[^"]*"/, '')
      if (op.size !== null) patched += ` ht="${formatSize(op.size)}"${customHeight}`
    } else if ('level' in op) {
      patched = patched.replace(/\s*outlineLevel="[^"]*"/, '')
      if (op.level > 0) patched += ` outlineLevel="${op.level}"`
      if (op.collapsed !== undefined) {
        patched = patched.replace(/\s*collapsed="[^"]*"/, '')
        if (op.collapsed) patched += ' collapsed="1"'
      }
    } else {
      patched = patched.replace(/\s*hidden="[^"]*"/, '')
      if (op.hidden) patched += ' hidden="1"'
    }
    return `<row${patched}${close}`
  })
  const setsSomething =
    'size' in op
      ? op.size !== null
      : 'level' in op
        ? op.level > 0 || op.collapsed === true
        : op.hidden
  if (!setsSomething) return result
  const newAttributes =
    'size' in op
      ? ` ht="${formatSize(op.size ?? 0)}"${customHeight}`
      : 'level' in op
        ? (op.level > 0 ? ` outlineLevel="${op.level}"` : '') +
          (op.collapsed ? ' collapsed="1"' : '')
        : ' hidden="1"'
  const missing: number[] = []
  for (let rowIndex = start; rowIndex <= end; rowIndex += 1) {
    if (!seen.has(rowIndex)) missing.push(rowIndex + 1)
  }
  if (missing.length > 0) result = insertEmptyRows(result, missing, newAttributes)
  return result
}

/// Inserts one empty row per number, each before the first row in document
/// order with a greater number, else at the end of sheetData. `rowNumbers`
/// ascends, so an inserted row never decides where a later one goes and one
/// pass over the original row tags places them all.
function insertEmptyRows(
  worksheetXml: string,
  rowNumbers: readonly number[],
  attributes: string,
): string {
  let next = 0
  const takeRowsBelow = (limit: number): string => {
    let rows = ''
    for (; next < rowNumbers.length && rowNumbers[next]! < limit; next += 1) {
      rows += `<row r="${rowNumbers[next]}"${attributes}/>`
    }
    return rows
  }
  let result = ''
  let copied = 0
  for (const match of worksheetXml.matchAll(/<row\b[^>]*?\br="([1-9][0-9]*)"/g)) {
    const rows = takeRowsBelow(Number(match[1]))
    if (rows === '') continue
    result += worksheetXml.slice(copied, match.index) + rows
    copied = match.index
    if (next === rowNumbers.length) break
  }
  result += worksheetXml.slice(copied)
  if (next === rowNumbers.length) return result
  const tail = takeRowsBelow(Infinity)
  if (result.includes('</sheetData>')) {
    return result.replace('</sheetData>', () => `${tail}</sheetData>`)
  }
  const emptySheetData = /<sheetData\s*\/>/
  if (emptySheetData.test(result)) {
    return result.replace(emptySheetData, () => `<sheetData>${tail}</sheetData>`)
  }
  throw new StructuralShiftError('Worksheet has no sheetData element.')
}

interface ColDefinition {
  min: number
  max: number
  /// Attributes other than min/max, in original order.
  attrs: Map<string, string>
}

/// Rewrites the `<cols>` section for a width or visibility change. Existing
/// `<col>` ranges overlapping the span are split so untouched columns keep
/// their exact attributes.
function applyColAttributeOp(
  xml: string,
  op: AxisAttributeOp,
  resolveColStyle?: (baseXfIndex: number, delta: WorkbookStyleEdit) => number,
): string {
  if ('style' in op && resolveColStyle === undefined) return xml
  const existing: ColDefinition[] = []
  const section = /<cols\b[^>]*>([\s\S]*?)<\/cols>/.exec(xml)
  if (section?.[1]) {
    for (const element of section[1].matchAll(/<col\b([^>]*?)\/>/g)) {
      const attrs = new Map<string, string>()
      for (const attribute of (element[1] ?? '').matchAll(/([\w:]+)="([^"]*)"/g)) {
        if (attribute[1] && attribute[2] !== undefined) attrs.set(attribute[1], attribute[2])
      }
      const min = Number(attrs.get('min'))
      const max = Number(attrs.get('max'))
      if (!Number.isInteger(min) || !Number.isInteger(max)) continue
      attrs.delete('min')
      attrs.delete('max')
      existing.push({ min: min - 1, max: max - 1, attrs })
    }
  }

  const patch = (attrs: Map<string, string>): Map<string, string> => {
    const next = new Map(attrs)
    if ('style' in op) {
      const base = Number(next.get('style') ?? 0)
      next.set('style', String(resolveColStyle!(Number.isInteger(base) ? base : 0, op.style)))
    } else if ('size' in op) {
      next.delete('width')
      next.delete('customWidth')
      next.delete('bestFit')
      if (op.size !== null) {
        next.set('width', String(op.size))
        next.set('customWidth', '1')
      }
    } else if ('level' in op) {
      next.delete('outlineLevel')
      if (op.level > 0) next.set('outlineLevel', String(op.level))
      if (op.collapsed !== undefined) {
        next.delete('collapsed')
        if (op.collapsed) next.set('collapsed', '1')
      }
    } else {
      next.delete('hidden')
      if (op.hidden) next.set('hidden', '1')
    }
    return next
  }

  const result: ColDefinition[] = []
  for (const col of existing) {
    if (col.max < op.start || col.min > op.end) {
      result.push(col)
      continue
    }
    if (col.min < op.start)
      result.push({ min: col.min, max: op.start - 1, attrs: new Map(col.attrs) })
    result.push({
      min: Math.max(col.min, op.start),
      max: Math.min(col.max, op.end),
      attrs: patch(col.attrs),
    })
    if (col.max > op.end) result.push({ min: op.end + 1, max: col.max, attrs: new Map(col.attrs) })
  }
  // Span parts no existing <col> covered get an element carrying only the
  // change (unless the change is a reset back to the default).
  const setsSomething =
    'style' in op
      ? true
      : 'size' in op
        ? op.size !== null
        : 'level' in op
          ? op.level > 0 || op.collapsed === true
          : op.hidden
  if (setsSomething) {
    const covered = result
      .filter((col) => col.max >= op.start && col.min <= op.end)
      .sort((left, right) => left.min - right.min)
    let cursor = op.start
    const gaps: Array<{ min: number; max: number }> = []
    for (const col of covered) {
      if (col.min > cursor) gaps.push({ min: cursor, max: col.min - 1 })
      cursor = Math.max(cursor, col.max + 1)
    }
    if (cursor <= op.end) gaps.push({ min: cursor, max: op.end })
    for (const gap of gaps) {
      result.push({ min: gap.min, max: gap.max, attrs: patch(new Map()) })
    }
  }

  const kept = result
    .filter((col) => col.attrs.size > 0)
    .sort((left, right) => left.min - right.min)
  const serialized = kept
    .map((col) => {
      const attributes = [...col.attrs].map(([name, value]) => ` ${name}="${value}"`).join('')
      return `<col min="${col.min + 1}" max="${col.max + 1}"${attributes}/>`
    })
    .join('')
  const newSection = kept.length === 0 ? '' : `<cols>${serialized}</cols>`
  if (section) {
    return xml.replace(/<cols\b[^>]*>[\s\S]*?<\/cols>/, () => newSection)
  }
  if (newSection === '') return xml
  // Schema order places cols immediately before sheetData.
  const sheetData = /<sheetData\s*\/>|<sheetData\b[^>]*>/.exec(xml)
  if (!sheetData) throw new StructuralShiftError('Worksheet has no sheetData element.')
  return xml.slice(0, sheetData.index) + newSection + xml.slice(sheetData.index)
}

function refreshMergeCount(xml: string): string {
  return xml.replace(/<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>/, (full, inner: string) => {
    const count = (inner.match(/<mergeCell\b/g) ?? []).length
    if (count === 0) return ''
    return full.replace(
      /(<mergeCells\b[^>]*\bcount=")[0-9]+(")/,
      (_m, prefix: string, suffix: string) => `${prefix}${count}${suffix}`,
    )
  })
}

/// Rewrites references to the edited sheet inside another sheet's formulas
/// (only tokens qualified with the edited sheet's name shift).
export function shiftCrossSheetFormulas(
  otherWorksheetXml: string,
  editedSheetName: string,
  ops: readonly StructuralOp[],
): string {
  let xml = otherWorksheetXml
  for (const { shift, axis } of rowColumnShifts(ops)) {
    xml = shift.swap
      ? materializeSharedGroupsTheMoveTouches(xml, editedSheetName, shift.swap, false)
      : materializeSharedGroupsTheShiftBreaks(xml, editedSheetName, shift, axis, false)
    const rewrite = (body: string, firstCell?: number): string =>
      escapeXmlText(
        shiftFormulaText(decodeXmlText(body), editedSheetName, shift, axis, true, firstCell),
      )
    // The attribute part must not end with '/': a self-closing shared
    // formula (`<f t="shared" si="0"/>`) is not an opening tag, and matching
    // it would swallow real XML up to the next `</f>` as a "formula body".
    xml = xml.replace(
      /<f\b([^>]*[^/>])?>([\s\S]*?)<\/f>/g,
      (_full, attributes: string | undefined, body: string) =>
        `<f${attributes ?? ''}>${rewrite(body)}</f>`,
    )
    xml = xml.replace(
      /<(formula[12]?)>([\s\S]*?)<\/\1>/g,
      (_full, tag: string, body: string) => `<${tag}>${rewrite(body, STAYS)}</${tag}>`,
    )
    // Attribute value: `"` must stay `&quot;` (a quoted sheet name may carry one).
    xml = xml.replace(
      /(<hyperlink\b[^>]*?\blocation=")([^"]+)(")/g,
      (_full, prefix: string, location: string, suffix: string) =>
        `${prefix}${escapeXmlAttribute(
          shiftFormulaText(decodeXmlText(location), editedSheetName, shift, axis, true, STAYS),
        )}${suffix}`,
    )
  }
  return shiftThresholds(xml, editedSheetName, ops, true)
}

/// The same for the column formulas of a table on another sheet.
export function shiftCrossSheetTableFormulas(
  tableXml: string,
  editedSheetName: string,
  ops: readonly StructuralOp[],
): string {
  return tableXml.replace(
    /(<(calculatedColumnFormula|totalsRowFormula)\b(?:[^>]*[^/>])?>)([\s\S]*?)(<\/\2>)/g,
    (full, open: string, _tag: string, body: string, close: string) => {
      const text = decodeXmlText(body)
      const shifted = rowColumnOps(ops).reduce(
        (formula, op) => shiftFormulaText(formula, editedSheetName, toShift(op), axisOf(op), true),
        text,
      )
      return shifted === text ? full : `${open}${escapeXmlText(shifted)}${close}`
    },
  )
}

/// Rewrites qualified references in workbook definedNames the same way.
export function shiftDefinedNames(
  workbookXml: string,
  editedSheetName: string,
  ops: readonly StructuralOp[],
): string {
  let xml = workbookXml
  for (const { shift, axis } of rowColumnShifts(ops)) {
    xml = xml.replace(
      /(<definedName\b[^>]*>)([\s\S]*?)(<\/definedName>)/g,
      (full, open: string, body: string, close: string) => {
        const text = decodeXmlText(body)
        const shifted = shiftFormulaText(text, editedSheetName, shift, axis, true, STAYS)
        if (shifted === text) return full
        // A print area or title whose cells are gone goes with them.
        if (/\sname="_xlnm\./.test(open) && shifted.includes('#REF!')) return ''
        return `${open}${escapeXmlText(shifted)}${close}`
      },
    )
  }
  return xml.replace(/<definedNames\b[^>]*>\s*<\/definedNames>/, '')
}

/// Rewrites chart series references (`<c:f>` elements) to the edited sheet.
export function shiftChartReferences(
  chartXml: string,
  editedSheetName: string,
  ops: readonly StructuralOp[],
): string {
  let xml = chartXml
  for (const { shift, axis } of rowColumnShifts(ops)) {
    xml = xml.replace(
      /(<c:f>)([\s\S]*?)(<\/c:f>)/g,
      (_full, open: string, body: string, close: string) =>
        `${open}${escapeXmlText(
          shiftFormulaText(decodeXmlText(body), editedSheetName, shift, axis, true, STAYS),
        )}${close}`,
    )
  }
  return xml
}

function rowColumnOps(ops: readonly StructuralOp[]): RowColumnOp[] {
  return ops.filter((op): op is RowColumnOp => 'index' in op)
}

function rowColumnShifts(ops: readonly StructuralOp[]): { shift: Shift; axis: Axis }[] {
  return mergeRowBlocks(rowColumnOps(ops)).flatMap((op): { shift: Shift; axis: Axis }[] => {
    if ('blocks' in op) return [{ shift: op, axis: 'row' }]
    return 'index' in op ? [{ shift: toShift(op), axis: axisOf(op) }] : []
  })
}

/// Shifts twoCellAnchor/oneCellAnchor from/to markers in a drawing part along
/// the same op stream. Markers inside a deleted span clamp to its start (with
/// a zeroed offset) — objects are never dropped, only compressed.
/// absoluteAnchor is EMU-positioned and unaffected.
export function shiftDrawingAnchors(drawingXml: string, ops: readonly StructuralOp[]): string {
  let xml = drawingXml
  for (const { shift, axis } of rowColumnShifts(ops)) {
    const tag = axis === 'row' ? 'row' : 'col'
    if (shift.swap) {
      xml = swapDrawingAnchors(xml, shift, tag)
      continue
    }
    xml = xml.replace(
      /<((?:\w+:)?)(from|to)>([\s\S]*?)<\/\1\2>/g,
      (_full, ns: string, kind: string, inner: string) => {
        let clamped = false
        let patched = inner.replace(
          new RegExp(`(<(?:\\w+:)?${tag}>)([0-9]+)(</(?:\\w+:)?${tag}>)`),
          (_m, open: string, value: string, close: string) => {
            const moved = moveAnchorMark(Number(value), shift)
            clamped = moved.clamped
            return `${open}${Math.min(moved.position, lastIndex(axis))}${close}`
          },
        )
        if (clamped) {
          patched = patched.replace(
            new RegExp(`(<(?:\\w+:)?${tag}Off>)-?[0-9]+(</(?:\\w+:)?${tag}Off>)`),
            (_m, open: string, close: string) => `${open}0${close}`,
          )
        }
        return `<${ns}${kind}>${patched}</${ns}${kind}>`
      },
    )
  }
  return xml
}

/// Swap-shift pass over a drawing part: from/to marks are judged as a PAIR
/// (independent remapping could turn an anchor whose ends straddle a block
/// boundary inside out): anchors outside or spanning the swapped blocks stay
/// put and anchors inside one block move with it. A worksheet `oleObjects` `<anchor>` is
/// the same from/to pair under another name.
function swapDrawingAnchors(xml: string, shift: BlockSwap, tag: string): string {
  const markPattern = (kind: string): RegExp =>
    new RegExp(`(<(?:\\w+:)?${kind}>[\\s\\S]*?<(?:\\w+:)?${tag}>)([0-9]+)(</(?:\\w+:)?${tag}>)`)
  const result = xml.replace(/<((?:\w+:)?)(twoCellAnchor|anchor)\b[\s\S]*?<\/\1\2>/g, (block) => {
    const from = markPattern('from').exec(block)
    const to = markPattern('to').exec(block)
    if (!from?.[2] || !to?.[2]) return block
    const moved = moveObjectRange(Number(from[2]), Number(to[2]), shift)
    if (moved.start === Number(from[2]) && moved.end === Number(to[2])) return block
    return block
      .replace(
        markPattern('from'),
        (_m, open: string, _v, close: string) => `${open}${moved.start}${close}`,
      )
      .replace(
        markPattern('to'),
        (_m, open: string, _v, close: string) => `${open}${moved.end}${close}`,
      )
  })
  // oneCellAnchor is extent-based; its single mark remaps freely.
  return result.replace(/<((?:\w+:)?)oneCellAnchor\b[\s\S]*?<\/\1oneCellAnchor>/g, (block) => {
    const from = markPattern('from').exec(block)
    if (!from?.[2]) return block
    const moved = movePosition(Number(from[2]), shift)
    if (moved === null || moved === Number(from[2])) return block
    return block.replace(
      markPattern('from'),
      (_m, open: string, _v, close: string) => `${open}${moved}${close}`,
    )
  })
}

function moveAnchorMark(
  position: number,
  shift: LinearShift | RowBlocks,
): { position: number; clamped: boolean } {
  if (shift.blocks) {
    const block = blockAbove(position, shift)
    if (!block) return { position, clamped: false }
    const clamped = position <= block.end
    return { position: (clamped ? block.end + 1 : position) + block.delta, clamped }
  }
  if (shift.deleted) {
    if (position > shift.deleted.end) return { position: position + shift.delta, clamped: false }
    if (position >= shift.deleted.start) return { position: shift.deleted.start, clamped: true }
    return { position, clamped: false }
  }
  return {
    position: position >= shift.boundary ? position + shift.delta : position,
    clamped: false,
  }
}

export interface InsertedTableColumn {
  /// 0-based sheet column of the new table column, post-shift.
  column: number
  /// tableColumn/@id assigned to the new element.
  id: number
  /// Generated unique column name written into the part.
  name: string
}

export interface TableColumnInsertion {
  /// 0-based sheet row of the table header, post-shift; null without a header.
  headerRow: number | null
  columns: InsertedTableColumn[]
}

/// A Table Design change made after `after` inserts, deletes and moves of the
/// sheet; `apply` gives the changed part, null once the table is a plain range.
export interface TableResizeStep {
  readonly after: number
  readonly apply: (tableXml: string) => string | null
}

/// Shifts a table part's ref/autoFilter/sortState ranges along the op stream,
/// with the resizes at their place in it.
/// Column inserts and deletes inside the table reshape its tableColumns list
/// the way Excel does; each insertion is reported through `insertions` so the
/// caller can reconcile header cells, each deleted column's name through
/// `removedColumns` so it can drop references to it. Null when the operations delete the
/// table with its rows or columns. Fail-closed cases are the ones Excel
/// refuses too (see table-rows.ts), and merging over the table.
export function shiftTablePart(
  tableXml: string,
  ops: readonly StructuralOp[],
  insertions?: TableColumnInsertion[],
  removedColumns?: string[],
  sheetName = '',
  resizes: readonly TableResizeStep[] = [],
): string | null {
  let xml = tableXml
  const records: TableColumnInsertion[] = []
  const due = [...resizes]
  let replayed = 0
  /// Applies the resizes made at this point; false once the table is a range.
  const resize = (): boolean => {
    while (due[0] !== undefined && due[0].after <= replayed) {
      const resized = due.shift()!.apply(xml)
      if (resized === null) return false
      xml = resized
      followResizedColumns(records, xml)
    }
    return true
  }
  for (const op of ops) {
    if ('start' in op || 'summaryBelow' in op) continue
    if (!resize()) return xml
    const table = parseTablePart(xml)
    if ('range' in op) {
      if (op.kind === 'merge-cells' && areasOverlap(op.range, table)) {
        throw new StructuralShiftError(`Merging cells over table "${table.name}" is not supported.`)
      }
      continue
    }
    const axis: Axis = axisOf(op)
    const shift = toShift(op)
    const shifted = shiftTableBands(table, op)
    if (shifted === null) return null
    remapInsertionRecords(records, shift, axis)
    if (axis === 'column') xml = reshapeTableColumns(xml, table, shift, records, removedColumns)
    xml = xml.replace(
      /(<(?:table|autoFilter|sortState|sortCondition)\b[^>]*?\bref=")([^"]+)(")/g,
      (full, prefix: string, ref: string, suffix: string) => {
        const moved = moveRefRange(ref, shift, axis)
        return moved === null ? full : `${prefix}${moved}${suffix}`
      },
    )
    xml = shiftTableFormulas(xml, table, shifted, shift, axis, sheetName)
    if (axis === 'row') xml = settleTableBands(xml, table, shifted)
    replayed += 1
  }
  replayed = Infinity
  if (!resize()) return xml
  insertions?.push(...records)
  return xml
}

export interface TableBands extends CellArea {
  readonly headerRows: number
  readonly totalsRows: number
}

const TABLE_REFUSALS: Record<TableRowRefusal, (name: string) => string> = {
  'header-deleted': (name) => `Deleting the header row of table "${name}" is not supported.`,
  'no-data-rows': (name) =>
    `Deleting these rows would leave table "${name}" without data rows — not supported.`,
  'header-moved': (name) => `Moving the header row of table "${name}" is not supported.`,
  'totals-moved': (name) => `Moving the totals row of table "${name}" is not supported.`,
  'data-moved-out': (name) => `Moving rows out of table "${name}" is not supported.`,
}

/// One operation's effect on a table; null when it deletes the whole table.
function shiftTableBands<T extends TableBands>(table: T, op: RowColumnOp): T | null {
  if (axisOf(op) === 'column') {
    const area = moveArea(table, toShift(op), 'column')
    return area === null ? null : { ...table, ...area }
  }
  let outcome: TableRowOutcome
  if (op.kind === 'move-rows') {
    toShift(op) // rejects a target inside the moved block
    // Rows that joined at the table's edge go back by what also is a legal
    // move inside it, so only the undo can tell which tables they joined.
    const joined = Array.isArray(op.undo) && op.undo.includes(table.startColumn)
    outcome = (joined ? undoTableRowMove : moveTableRows)(table, op.index, op.count, op.before)
    if ('refusal' in outcome && op.undo) {
      outcome = undoTableRowMove(table, op.index, op.count, op.before)
    }
  } else if (op.kind === 'remove-rows') {
    outcome = deleteTableRows(table, op.index, op.index + op.count - 1)
  } else {
    const { startRow, endRow, headerRows, startColumn } = table
    const atEdge = op.index === endRow + 1 || (op.index === startRow && headerRows === 0)
    if (atEdge && op.undo?.includes(startColumn)) return { ...table, endRow: endRow + op.count }
    return { ...table, ...moveArea(table, toShift(op), 'row') }
  }
  if ('refusal' in outcome) {
    const name = (table as { name?: string }).name ?? 'Table'
    throw new StructuralShiftError(TABLE_REFUSALS[outcome.refusal](name))
  }
  return outcome.table === null ? null : { ...table, ...outcome.table }
}

/// Where a file table sits after the journaled ops, header and totals rows
/// included, by the rule the save applies to its part; null when deleted.
export function shiftTableArea(table: TableBands, ops: readonly StructuralOp[]): TableBands | null {
  let current: TableBands | null = table
  for (const op of rowColumnOps(ops)) {
    if (current === null) return null
    current = shiftTableBands(current, op)
  }
  return current
}

/// The formula new rows of a calculated column take is written for the first
/// data row.
function shiftTableFormulas(
  tableXml: string,
  before: TablePartArea,
  after: TablePartArea,
  shift: OpShift,
  axis: Axis,
  sheetName: string,
): string {
  const oldFirst = before.startRow + before.headerRows
  const first =
    axis === 'row' && !shift.swap && shift.deleted && movePosition(oldFirst, shift) === null
      ? shift.deleted.end + 1
      : oldFirst
  return tableXml.replace(
    /(<(calculatedColumnFormula|totalsRowFormula)\b(?:[^>]*[^/>])?>)([\s\S]*?)(<\/\2>)/g,
    (full, open: string, tag: string, body: string, close: string) => {
      const text = decodeXmlText(body)
      const shifted =
        axis === 'column' || tag === 'totalsRowFormula'
          ? shiftFormulaText(text, sheetName, shift, axis)
          : reanchorFormula(
              translateSharedFormula(text, first - oldFirst, 0) ?? text,
              sheetName,
              shift,
              first,
              after.startRow + after.headerRows,
            )
      return shifted === text ? full : `${open}${escapeXmlText(shifted)}${close}`
    },
  )
}

/// The table's own ref follows the row rules; the filter ends above the
/// totals row, and a deleted totals row turns the totals off.
function settleTableBands(tableXml: string, before: TablePartArea, after: TablePartArea): string {
  const refOf = (area: CellArea): string =>
    `${columnToLetters(area.startColumn)}${area.startRow + 1}:` +
    `${columnToLetters(area.endColumn)}${area.endRow + 1}`
  let xml = tableXml.replace(/<table\b[^>]*>/, (open) => {
    const placed = open.replace(/(\sref=")[^"]*(")/, `$1${refOf(after)}$2`)
    if (after.totalsRows === before.totalsRows) return placed
    if (after.totalsRows > 0) {
      return placed.replace(/(\stotalsRowCount=")[^"]*(")/, `$1${after.totalsRows}$2`)
    }
    const cleared = placed.replace(/\stotalsRow(?:Count|Shown)="[^"]*"/g, '')
    return cleared.replace(/\/?>$/, (close) => ` totalsRowShown="0"${close}`)
  })
  if (after.headerRows > 0) {
    const filter = { ...after, endRow: after.endRow - after.totalsRows }
    xml = xml.replace(/(<autoFilter\b[^>]*?\bref=")[^"]*(")/, `$1${refOf(filter)}$2`)
  }
  return xml
}

/// Earlier insertions recorded post-op coordinates; later ops in the same
/// batch move them along.
function remapInsertionRecords(records: TableColumnInsertion[], shift: Shift, axis: Axis): void {
  for (const record of records) {
    if (axis === 'row') {
      if (record.headerRow === null) continue
      record.headerRow = movePosition(record.headerRow, shift) ?? record.headerRow
      continue
    }
    record.columns = record.columns.flatMap((column) => {
      const moved = movePosition(column.column, shift)
      return moved === null ? [] : [{ ...column, column: moved }]
    })
  }
}

/// A resize may drop, rename or re-head the columns inserted before it.
function followResizedColumns(records: TableColumnInsertion[], tableXml: string): void {
  const names = new Map(listTableColumns(tableXml).map((column) => [column.id, column.name]))
  const table = parseTablePart(tableXml)
  for (const record of records) {
    record.headerRow = table.headerRows > 0 ? table.startRow : null
    record.columns = record.columns.flatMap((column) => {
      const name = names.get(column.id)
      return name === undefined ? [] : [{ ...column, name }]
    })
  }
}

interface TableColumnElement {
  readonly start: number
  readonly end: number
  readonly id: number
  readonly name: string
}

function listTableColumns(tableXml: string): TableColumnElement[] {
  const elements: TableColumnElement[] = []
  const pattern = /<tableColumn\b[^>]*?(?:\/>|>[\s\S]*?<\/tableColumn>)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(tableXml)) !== null) {
    const open = /^<tableColumn\b[^>]*/.exec(match[0])?.[0] ?? ''
    elements.push({
      start: match.index,
      end: match.index + match[0].length,
      id: Number(/\bid="([0-9]+)"/.exec(open)?.[1] ?? '0'),
      name: decodeXmlText(/\bname="([^"]*)"/.exec(open)?.[1] ?? ''),
    })
  }
  return elements
}

/// Excel semantics for column inserts/deletes overlapping the table: the ref
/// grows or shrinks (done by the caller's ref pass), new plain tableColumn
/// elements appear at the insertion point with unique "ColumnN" names, deleted
/// columns disappear with their filter criteria, and filterColumn/@colId
/// (table-relative) follows the reshaped list.
function reshapeTableColumns(
  tableXml: string,
  table: TablePartArea,
  shift: OpShift,
  records: TableColumnInsertion[],
  removedColumns: string[] | undefined,
): string {
  if (shift.swap) return tableXml
  const width = table.endColumn - table.startColumn + 1
  if (shift.deleted) {
    const { start, end } = shift.deleted
    if (!spansOverlap(start, end, table.startColumn, table.endColumn)) return tableXml
    const first = Math.max(start, table.startColumn) - table.startColumn
    const last = Math.min(end, table.endColumn) - table.startColumn
    const gone = tableColumnsOrAbort(tableXml, table, width).slice(first, last + 1)
    removedColumns?.push(...gone.map((column) => column.name))
    return removeTableColumns(tableXml, table, width, first, last)
  }
  if (shift.boundary <= table.startColumn || shift.boundary > table.endColumn) return tableXml
  return insertTableColumns(tableXml, table, width, shift.boundary, shift.delta, records)
}

function tableColumnsOrAbort(
  tableXml: string,
  table: TablePartArea,
  width: number,
): TableColumnElement[] {
  const columns = listTableColumns(tableXml)
  if (columns.length !== width) {
    throw new StructuralShiftError(
      `Table "${table.name}" has ${columns.length} column entries for ${width} columns — aborted.`,
    )
  }
  return columns
}

function insertTableColumns(
  tableXml: string,
  table: TablePartArea,
  width: number,
  boundary: number,
  count: number,
  records: TableColumnInsertion[],
): string {
  const columns = tableColumnsOrAbort(tableXml, table, width)
  const position = boundary - table.startColumn
  const taken = new Set(columns.map((column) => column.name.toLowerCase()))
  let nextId = Math.max(0, ...columns.map((column) => column.id)) + 1
  let seed = 1
  const record: TableColumnInsertion = {
    headerRow: table.headerRows > 0 ? table.startRow : null,
    columns: [],
  }
  let inserted = ''
  for (let offset = 0; offset < count; offset += 1) {
    let name = `Column${seed}`
    while (taken.has(name.toLowerCase())) {
      seed += 1
      name = `Column${seed}`
    }
    taken.add(name.toLowerCase())
    inserted += `<tableColumn id="${nextId}" name="${name}"/>`
    record.columns.push({ column: boundary + offset, id: nextId, name })
    nextId += 1
  }
  records.push(record)
  const at = columns[position]!.start
  let xml = tableXml.slice(0, at) + inserted + tableXml.slice(at)
  xml = setTableColumnsCount(xml, width + count)
  return xml.replace(
    /(<filterColumn\b[^>]*?\bcolId=")([0-9]+)(")/g,
    (full, prefix: string, colId: string, suffix: string) =>
      Number(colId) >= position ? `${prefix}${Number(colId) + count}${suffix}` : full,
  )
}

function removeTableColumns(
  tableXml: string,
  table: TablePartArea,
  width: number,
  first: number,
  last: number,
): string {
  const columns = tableColumnsOrAbort(tableXml, table, width)
  const removed = last - first + 1
  let xml = tableXml.slice(0, columns[first]!.start) + tableXml.slice(columns[last]!.end)
  xml = setTableColumnsCount(xml, width - removed)
  xml = xml.replace(
    /<filterColumn\b[^>]*?\bcolId="([0-9]+)"[^>]*?(?:\/>|>[\s\S]*?<\/filterColumn>)/g,
    (full, colId: string) => {
      const id = Number(colId)
      if (id >= first && id <= last) return ''
      if (id > last) {
        return full.replace(
          /(\bcolId=")[0-9]+(")/,
          (_m, prefix: string, suffix: string) => `${prefix}${id - removed}${suffix}`,
        )
      }
      return full
    },
  )
  // Sort conditions on removed columns would keep a stale ref (the shared ref
  // pass leaves unmappable ranges alone) — drop them, and an emptied sortState.
  const deletedStart = table.startColumn + first
  const deletedEnd = table.startColumn + last
  xml = xml.replace(/<sortCondition\b[^>]*?\bref="([^"]+)"[^>]*?\/>/g, (full, ref: string) => {
    const parts = ref.split(':')
    const startRef = parseA1(parts[0] ?? '')
    const endRef = parseA1(parts[1] ?? parts[0] ?? '')
    if (!startRef || !endRef) return full
    return startRef.column >= deletedStart && endRef.column <= deletedEnd ? '' : full
  })
  return xml.replace(/<sortState\b[^>]*>\s*<\/sortState>/g, '')
}

function setTableColumnsCount(tableXml: string, count: number): string {
  return tableXml.replace(
    /(<tableColumns\b[^>]*?\bcount=")[0-9]+(")/,
    (_m, prefix: string, suffix: string) => `${prefix}${count}${suffix}`,
  )
}

interface TablePartArea extends CellArea {
  readonly name: string
  readonly headerRows: number
  readonly totalsRows: number
}

function parseTablePart(tableXml: string): TablePartArea {
  const open = /<table\b[^>]*>/.exec(tableXml)?.[0]
  const ref = open === undefined ? undefined : /\bref="([^"]+)"/.exec(open)?.[1]
  const [startRef, endRef] = (ref ?? '').split(':')
  const start = parseA1(startRef ?? '')
  const end = parseA1(endRef ?? startRef ?? '')
  if (!open || !start || !end) {
    throw new StructuralShiftError('An Excel table part has no readable ref — aborted.')
  }
  return {
    name: /\bname="([^"]*)"/.exec(open)?.[1] ?? 'Table',
    startRow: start.row,
    endRow: end.row,
    startColumn: start.column,
    endColumn: end.column,
    headerRows: Number(/\bheaderRowCount="([0-9]+)"/.exec(open)?.[1] ?? '1'),
    totalsRows: Number(/\btotalsRowCount="([0-9]+)"/.exec(open)?.[1] ?? '0'),
  }
}

function spansOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd
}

function areasOverlap(a: CellArea, b: CellArea): boolean {
  return (
    spansOverlap(a.startRow, a.endRow, b.startRow, b.endRow) &&
    spansOverlap(a.startColumn, a.endColumn, b.startColumn, b.endColumn)
  )
}

type Axis = 'row' | 'column'

interface Span {
  readonly start: number
  readonly end: number
}

interface LinearShift {
  readonly swap?: undefined
  readonly blocks?: undefined
  /// 0-based first affected index on the op's axis.
  readonly boundary: number
  /// positive for insert, negative for delete
  readonly delta: number
  /// inclusive deleted index range in the pre-op space, or null for inserts
  readonly deleted: { start: number; end: number } | null
}

/// A whole-row move expressed as two adjacent index blocks swapping places —
/// a bijection over the axis, so positions never map to null.
interface BlockSwap {
  readonly swap: {
    readonly first: Span
    readonly second: Span
    /// The block the user moved; the other one only makes room.
    readonly moved: 'first' | 'second'
  }
  readonly blocks?: undefined
}

/// Many blocks of rows deleted, or many inserted, as one shift.
interface RowBlocks {
  readonly swap?: undefined
  /// By their rows before the change, from the top. `start` to `end` are deleted;
  /// for an insert, `end` is `start - 1`. `delta` is how far the rows between
  /// this block and the next one move.
  readonly blocks: readonly (Span & { readonly delta: number })[]
}

/// What one insert, delete or move does.
type OpShift = LinearShift | BlockSwap
type Shift = OpShift | RowBlocks

/// Deleting the rows that a filter shows is one op for each block of them, from
/// the bottom up, and its undo inserts them from the top down. Every shift is a
/// pass over the whole sheet, so such a run becomes one.
function mergeRowBlocks(ops: readonly StructuralOp[]): (StructuralOp | RowBlocks)[] {
  const merged: (StructuralOp | RowBlocks)[] = []
  let run: RowColumnOp[] = []
  const endRun = (): void => {
    if (run.length > 0) merged.push(run.length === 1 ? run[0]! : rowBlocks(run))
    run = []
  }
  for (const op of ops) {
    if (op.kind !== 'remove-rows' && op.kind !== 'insert-rows') {
      endRun()
      merged.push(op)
      continue
    }
    const last = run[run.length - 1]
    const follows =
      last?.kind === op.kind &&
      (op.kind === 'remove-rows'
        ? op.index + op.count < last.index
        : op.index > last.index + last.count)
    if (!follows) endRun()
    run.push(op)
  }
  endRun()
  return merged
}

function rowBlocks(ops: readonly RowColumnOp[]): RowBlocks {
  const removing = ops[0]!.kind === 'remove-rows'
  let delta = 0
  return {
    blocks: (removing ? [...ops].reverse() : ops).map(({ index, count }) => {
      const start = removing ? index : index - delta
      delta += removing ? -count : count
      return { start, end: removing ? index + count - 1 : start - 1, delta }
    }),
  }
}

/// The last block that starts at or above a row.
function blockAbove(row: number, { blocks }: RowBlocks): RowBlocks['blocks'][number] | undefined {
  let low = 0
  let high = blocks.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (blocks[middle]!.start <= row) low = middle + 1
    else high = middle
  }
  return blocks[low - 1]
}

/// The inserts of a shift, in the order in which they were made.
function insertsOf(shift: Shift): { index: number; count: number }[] {
  if (shift.swap) return []
  if (!shift.blocks) return [{ index: shift.boundary, count: shift.delta }]
  let before = 0
  return shift.blocks.map(({ start, delta }) => {
    const insert = { index: start + before, count: delta - before }
    before = delta
    return insert
  })
}

function axisOf(op: RowColumnOp): Axis {
  return op.kind === 'insert-cols' || op.kind === 'remove-cols' ? 'column' : 'row'
}

function toShift(op: RowColumnOp): OpShift {
  if (op.kind === 'move-rows') {
    if (op.before >= op.index && op.before <= op.index + op.count) {
      throw new StructuralShiftError('A row move has a target inside the moved block — aborted.')
    }
    return op.before > op.index
      ? {
          swap: {
            first: { start: op.index, end: op.index + op.count - 1 },
            second: { start: op.index + op.count, end: op.before - 1 },
            moved: 'first',
          },
        }
      : {
          swap: {
            first: { start: op.before, end: op.index - 1 },
            second: { start: op.index, end: op.index + op.count - 1 },
            moved: 'second',
          },
        }
  }
  if (op.kind === 'insert-rows' || op.kind === 'insert-cols') {
    return { boundary: op.index, delta: op.count, deleted: null }
  }
  return {
    boundary: op.index,
    delta: -op.count,
    deleted: { start: op.index, end: op.index + op.count - 1 },
  }
}

function materializeSharedGroupsTheShiftBreaks(
  xml: string,
  shiftedSheetName: string,
  shift: LinearShift | RowBlocks,
  axis: Axis,
  cellsMove: boolean,
): string {
  const along = (cell: SharedFormulaCell) => (axis === 'row' ? cell.row : cell.column)
  const moved = (cell: SharedFormulaCell) =>
    cellsMove ? positionOnSheet(along(cell), shift, axis) : along(cell)
  const maximum = lastIndex(axis)
  return materializeSharedFormulaGroups(
    xml,
    ({ anchor, formula, followers }) => {
      const anchorTo = moved(anchor)
      if (anchorTo === null) return true
      const references = axisReferences(formula, shiftedSheetName, axis, !cellsMove)
      return followers.some((follower) => {
        const to = moved(follower)
        if (to === null) return false
        const offset = along(follower) - along(anchor)
        const movedOffset = to - anchorTo
        return !references.every((reference) => {
          const start = reference.start + (reference.startRelative ? offset : 0)
          const end = reference.end + (reference.endRelative ? offset : 0)
          if (start < 0 || start > maximum || end < 0 || end > maximum) return false
          if (!reference.range) {
            const place = (position: number) =>
              reference.shifts ? positionOnSheet(position, shift, axis) : position
            const before = place(reference.start)
            const after = place(start)
            return before !== null && after === before + (reference.startRelative ? movedOffset : 0)
          }
          const span = (first: number, last: number) =>
            reference.shifts ? rangeOnSheet(first, last, shift, axis) : { start: first, end: last }
          const before = span(reference.start, reference.end)
          const after = span(start, end)
          return (
            before !== null &&
            after !== null &&
            after.start === before.start + (reference.startRelative ? movedOffset : 0) &&
            after.end === before.end + (reference.endRelative ? movedOffset : 0)
          )
        })
      })
    },
    (cell) => moved(cell) === null,
    'throw',
  )
}

/// A row move reorders cells, so a shared formula whose cells or references
/// meet the moved rows no longer reads the same from cell to cell: each cell
/// gets its own text first.
function materializeSharedGroupsTheMoveTouches(
  xml: string,
  movedSheetName: string,
  swap: BlockSwap['swap'],
  cellsMove: boolean,
): string {
  const meets = (start: number, end: number): boolean =>
    spansOverlap(start, end, swap.first.start, swap.second.end)
  return materializeSharedFormulaGroups(
    xml,
    ({ anchor, formula, followers }) => {
      const cells = [anchor, ...followers]
      const rows = cells.map((cell) => cell.row)
      const top = rows.reduce((a, b) => Math.min(a, b), anchor.row)
      const bottom = rows.reduce((a, b) => Math.max(a, b), anchor.row)
      if (cellsMove && meets(top, bottom)) return true
      return axisReferences(formula, movedSheetName, 'row', !cellsMove).some(
        (reference) =>
          reference.shifts &&
          meets(
            reference.start + (reference.startRelative ? top - anchor.row : 0),
            reference.end + (reference.endRelative ? bottom - anchor.row : 0),
          ),
      )
    },
    () => false,
    'throw',
  )
}

interface AxisReference {
  readonly shifts: boolean
  readonly range: boolean
  readonly start: number
  readonly startRelative: boolean
  readonly end: number
  readonly endRelative: boolean
}

function axisReferences(
  formula: string,
  sheetName: string,
  axis: Axis,
  qualifiedOnly: boolean,
): AxisReference[] {
  const references: AxisReference[] = []
  mapReferenceText(formula, (segment) => {
    for (const match of segment.matchAll(FORMULA_REFERENCE_PATTERN)) {
      const qualifier = match[2]
      const parts = (match[3] ?? '').split(':').map((part) => axisOrdinal(part, axis))
      const first = parts[0]
      const last = parts[parts.length - 1]
      if (!first || !last) continue
      references.push({
        shifts: qualifier === undefined ? !qualifiedOnly : qualifierMatches(qualifier, sheetName),
        range: parts.length > 1,
        start: first.value,
        startRelative: first.relative,
        end: last.value,
        endRelative: last.relative,
      })
    }
    return segment
  })
  return references
}

function axisOrdinal(part: string, axis: Axis): { value: number; relative: boolean } | null {
  const cell = /^(\$?)([A-Z]{1,3})(\$?)([0-9]+)$/.exec(part)
  if (cell) {
    return axis === 'row'
      ? { value: Number(cell[4]) - 1, relative: cell[3] !== '$' }
      : { value: lettersToColumn(cell[2] ?? 'A'), relative: cell[1] !== '$' }
  }
  const column = /^(\$?)([A-Z]{1,3})$/.exec(part)
  if (column) {
    return axis === 'column'
      ? { value: lettersToColumn(column[2] ?? 'A'), relative: column[1] !== '$' }
      : null
  }
  const row = /^(\$?)([0-9]+)$/.exec(part)
  if (row) return axis === 'row' ? { value: Number(row[2]) - 1, relative: row[1] !== '$' } : null
  return null
}

export interface SharedFormulaCell {
  readonly row: number
  readonly column: number
}

export interface SharedFormulaGroup {
  readonly anchor: SharedFormulaCell
  readonly formula: string
  readonly followers: readonly SharedFormulaCell[]
}

export function materializeSharedFormulaGroups(
  xml: string,
  breaks: (group: SharedFormulaGroup) => boolean,
  keeps: (cell: SharedFormulaCell) => boolean,
  untranslatable: 'cached-value' | 'throw',
): string {
  if (!xml.includes('t="shared"')) return xml
  interface Fragment extends SharedFormulaCell {
    start: number
    end: number
    openTag: string
    si: string
    isAnchor: boolean
    body: string
  }
  const fragments: Fragment[] = []
  // The open tag is matched alone so a self-closing follower never pairs
  // with a later </f>.
  const sharedOpen = /<f\b[^>]*?\bt="shared"[^>]*?(\/?)>/g
  let match: RegExpExecArray | null
  while ((match = sharedOpen.exec(xml)) !== null) {
    const openTag = match[0]
    const si = /\bsi="([^"]+)"/.exec(openTag)?.[1]
    if (si === undefined) continue
    const openEnd = match.index + openTag.length
    let end = openEnd
    let body = ''
    if (match[1] !== '/') {
      const close = xml.indexOf('</f>', openEnd)
      if (close === -1) continue
      body = xml.slice(openEnd, close)
      end = close + '</f>'.length
    }
    const cellOpen = xml.lastIndexOf('<c', match.index)
    const address = /\br="([A-Z]{1,3})([0-9]+)"/.exec(xml.slice(cellOpen, match.index))
    if (!address) continue
    fragments.push({
      start: match.index,
      end,
      openTag,
      row: Number(address[2]) - 1,
      column: lettersToColumn(address[1] ?? 'A'),
      si,
      isAnchor: /\bref="/.test(openTag),
      body,
    })
  }
  const groups = new Map<string, { anchor: Fragment; followers: Fragment[] }>()
  for (const fragment of fragments) {
    if (fragment.isAnchor && fragment.body !== '') {
      groups.set(fragment.si, { anchor: fragment, followers: [] })
    }
  }
  for (const fragment of fragments) {
    if (!fragment.isAnchor && fragment.body === '') {
      groups.get(fragment.si)?.followers.push(fragment)
    }
  }
  const broken = new Map<string, string>()
  for (const [si, { anchor, followers }] of groups) {
    const formula = decodeXmlText(anchor.body)
    if (breaks({ anchor, formula, followers })) broken.set(si, formula)
  }
  if (broken.size === 0) return xml
  const parts: string[] = []
  let cursor = 0
  for (const fragment of fragments) {
    const group = groups.get(fragment.si)
    const formula = broken.get(fragment.si)
    if (group === undefined || formula === undefined || keeps(fragment)) continue
    let replacement: string
    if (fragment === group.anchor) {
      replacement = `<f${plainFormulaAttributes(fragment.openTag)}>${fragment.body}</f>`
    } else if (!fragment.isAnchor && fragment.body === '') {
      const translated = translateSharedFormula(
        formula,
        fragment.row - group.anchor.row,
        fragment.column - group.anchor.column,
      )
      if (translated === null && untranslatable === 'throw') {
        throw new StructuralShiftError(
          `The shared formula in ${columnToLetters(fragment.column)}${fragment.row + 1} ` +
            'would reference cells outside the sheet — aborted.',
        )
      }
      replacement =
        translated === null
          ? ''
          : `<f${plainFormulaAttributes(fragment.openTag)}>${escapeXmlText(translated)}</f>`
    } else {
      continue
    }
    parts.push(xml.slice(cursor, fragment.start), replacement)
    cursor = fragment.end
  }
  if (parts.length === 0) return xml
  parts.push(xml.slice(cursor))
  return parts.join('')
}

function plainFormulaAttributes(openTag: string): string {
  return openTag.slice(2, openTag.endsWith('/>') ? -2 : -1).replace(/\s+(?:t|ref|si)="[^"]*"/g, '')
}

/// Shifts a single 0-based position; null means it was deleted.
function movePosition(position: number, shift: Shift): number | null {
  if (shift.swap) {
    const { first, second } = shift.swap
    if (position >= first.start && position <= first.end) {
      return position + (second.end - second.start + 1)
    }
    if (position >= second.start && position <= second.end) {
      return position - (first.end - first.start + 1)
    }
    return position
  }
  if (shift.blocks) {
    const block = blockAbove(position, shift)
    if (!block) return position
    return position <= block.end ? null : position + block.delta
  }
  if (shift.deleted) {
    if (position >= shift.deleted.start && position <= shift.deleted.end) return null
    return position > shift.deleted.end ? position + shift.delta : position
  }
  return position >= shift.boundary ? position + shift.delta : position
}

/// Shifts an inclusive 0-based range. Deleting part of it shrinks it (Excel
/// semantics for merges, scoped ranges, and SUM-style range references);
/// null only when the whole range is deleted. Inserting inside expands it.
function moveRange(
  start: number,
  end: number,
  shift: Shift,
): { start: number; end: number } | null {
  // B10:B2 is the same rows as B2:B10, and stays written from the bottom up
  if (start > end) {
    const moved = moveRange(end, start, shift)
    return moved && { start: moved.end, end: moved.start }
  }
  if (shift.swap) return moveRangeAroundRows(start, end, shift.swap)
  if (shift.blocks) {
    const above = blockAbove(start, shift)
    const below = blockAbove(end, shift)
    const first = above && start <= above.end ? above.end + 1 : start
    const last = below && end <= below.end ? below.start - 1 : end
    const newStart = movePosition(first, shift)
    const newEnd = movePosition(last, shift)
    return last < first || newStart === null || newEnd === null
      ? null
      : { start: newStart, end: newEnd }
  }
  if (shift.deleted) {
    const { start: ds, end: de } = shift.deleted
    if (start >= ds && end <= de) return null
    const newStart = start > de ? start + shift.delta : start >= ds ? ds : start
    const newEnd = end > de ? end + shift.delta : end >= ds ? ds - 1 : end
    return { start: newStart, end: newEnd }
  }
  return {
    start: start >= shift.boundary ? start + shift.delta : start,
    end: end >= shift.boundary ? end + shift.delta : end,
  }
}

/// Excel moves rows by opening a gap at the target, carrying the cells over and
/// closing the old place, and a range follows its two edge cells: a carried edge
/// takes the range along unless that would turn it inside out, and rows dropped
/// inside a range join it.
function moveRangeAroundRows(start: number, end: number, swap: BlockSwap['swap']): Span {
  const block = swap[swap.moved]
  const count = block.end - block.start + 1
  const target = swap.moved === 'first' ? swap.second.end + 1 : swap.first.start
  const open = (position: number): number => (position >= target ? position + count : position)
  const from = { start: open(block.start), end: open(block.end) }
  const carry = target - from.start
  const carried = (position: number): boolean => position >= from.start && position <= from.end
  let top = open(start)
  let bottom = open(end)
  if (carried(top) && carried(bottom)) {
    top += carry
    bottom += carry
  } else if (carried(top)) {
    const landed = top + carry
    if (landed > bottom) top = from.end + 1
    else if (landed < top || from.start < top) top = landed
  } else if (carried(bottom)) {
    const landed = bottom + carry
    if (landed < top) bottom = from.start - 1
    else if (landed > bottom || from.end > bottom) bottom = landed
  }
  return {
    start: top > from.end ? top - count : Math.min(top, from.start),
    end: bottom > from.end ? bottom - count : Math.min(bottom, from.start - 1),
  }
}

/// Merges and objects are one piece: they move whole or stay, and rows dropped
/// inside stretch them. Null when the move takes only part of one.
function moveSolidRange(start: number, end: number, swap: BlockSwap['swap']): Span | null {
  const { first, second } = swap
  if (end < first.start || start > second.end) return { start, end }
  if (start <= first.start && end >= second.end) return { start, end }
  const block = swap[swap.moved]
  const torn = start <= block.end && end >= block.start && (start < block.start || end > block.end)
  return torn ? null : moveRangeAroundRows(start, end, swap)
}

/// An object the move cuts through keeps its size and goes with its top edge.
function moveObjectRange(start: number, end: number, shift: BlockSwap): Span {
  const moved = moveSolidRange(start, end, shift.swap)
  if (moved !== null) return moved
  const top = movePosition(start, shift) ?? start
  return { start: top, end: top + end - start }
}

/// A validation or conditional format stays with its own rows, in as many
/// pieces as the move leaves; rows from elsewhere dropped into it take it on.
function moveRuleRef(ref: string, shift: Shift, axis: Axis): string[] {
  const [from = '', to] = ref.split(':')
  const start = parseA1(from)
  const end = parseA1(to ?? '')
  if (!shift.swap || axis !== 'row' || !start || !end) {
    const moved = moveRefRange(ref, shift, axis)
    return moved === null ? [] : [moved]
  }
  const { first, second } = shift.swap
  const block = shift.swap[shift.swap.moved]
  const target = shift.swap.moved === 'first' ? second.end + 1 : first.start
  const joins =
    (block.end < start.row || block.start > end.row) && target > start.row && target <= end.row + 1
  const cuts = [first, second, { start: 0, end: first.start - 1 }]
  cuts.push({ start: second.end + 1, end: Math.max(end.row, second.end) })
  const pieces = cuts
    .filter((cut) =>
      joins && cut.start === block.start ? true : cut.start <= end.row && cut.end >= start.row,
    )
    .map((cut) => {
      const whole = joins && cut.start === block.start
      const top = whole ? cut.start : Math.max(cut.start, start.row)
      const bottom = whole ? cut.end : Math.min(cut.end, end.row)
      return { start: movePosition(top, shift) ?? top, end: movePosition(bottom, shift) ?? bottom }
    })
    .sort((a, b) => a.start - b.start)
  const joined: { start: number; end: number }[] = []
  for (const piece of pieces) {
    const last = joined[joined.length - 1]
    if (last && piece.start <= last.end + 1) last.end = Math.max(last.end, piece.end)
    else joined.push({ ...piece })
  }
  const left = columnToLetters(start.column)
  const right = columnToLetters(end.column)
  return joined.map((piece) =>
    left === right && piece.start === piece.end
      ? `${left}${piece.start + 1}`
      : `${left}${piece.start + 1}:${right}${piece.end + 1}`,
  )
}

function hullOfRefs(refs: readonly string[]): string {
  const cells = refs.flatMap((ref) => ref.split(':')).flatMap((ref) => parseA1(ref) ?? [])
  const rows = cells.map((cell) => cell.row)
  const columns = cells.map((cell) => cell.column)
  return (
    `${columnToLetters(Math.min(...columns))}${Math.min(...rows) + 1}:` +
    `${columnToLetters(Math.max(...columns))}${Math.max(...rows) + 1}`
  )
}

function lastIndex(axis: Axis): number {
  return (axis === 'row' ? MAX_GRID_ROWS : MAX_GRID_COLUMNS) - 1
}

/// Whether a shift moves the last row or column off the sheet, as an insert does.
function pushesOff(shift: Shift, axis: Axis): boolean {
  return (movePosition(lastIndex(axis), shift) ?? 0) > lastIndex(axis)
}

/// movePosition on a sheet that an insert doesn't make any longer: null when it
/// was deleted or pushed off the end.
function positionOnSheet(position: number, shift: Shift, axis: Axis): number | null {
  const moved = movePosition(position, shift)
  return moved !== null && moved > lastIndex(axis) ? null : moved
}

/// moveRange on such a sheet: B2:B1048576 becomes B3:B1048576.
function rangeOnSheet(start: number, end: number, shift: Shift, axis: Axis): Span | null {
  const moved = moveRange(start, end, shift)
  const last = lastIndex(axis)
  if (moved === null || (moved.start > last && moved.end > last)) return null
  return { start: Math.min(moved.start, last), end: Math.min(moved.end, last) }
}

/// A deletion takes its cells along with whatever they hold. An insert may only
/// push blank ones off the end of the sheet.
function assertNoContentPushedOff(cells: string, shift: Shift, axis: Axis): void {
  if (!pushesOff(shift, axis)) return
  const content =
    /<c\b[^>]*?\br="([A-Z]+[0-9]+)"(?:[^>]*[^/>])?>\s*<(?:f\b|is\b|v\b[^>/]*>[^<])/.exec(cells)
  if (!content) return
  throw new StructuralShiftError(
    `The insert would push ${content[1]} off the end of the sheet, and that cell isn't blank. Undo the insert to save.`,
  )
}

function transformSheetRows(xml: string, shift: Shift): string {
  const renumbered = xml.replace(
    /<row\b[^>]*?\br="([0-9]+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g,
    (full, rowNumber: string) => {
      const moved = positionOnSheet(Number(rowNumber) - 1, shift, 'row')
      if (moved === null) {
        assertNoContentPushedOff(full, shift, 'row')
        return ''
      }
      if (moved === Number(rowNumber) - 1) return full
      const patched = full.replace(
        /(<row\b[^>]*?\br=")[0-9]+(")/,
        (_m, prefix: string, suffix: string) => `${prefix}${moved + 1}${suffix}`,
      )
      // Cell addresses inside the row carry the row number too.
      return patched.replace(
        /(<c\b[^>]*?\br="[A-Z]{1,3})[0-9]+(")/g,
        (_m, prefix: string, suffix: string) => `${prefix}${moved + 1}${suffix}`,
      )
    },
  )
  // Inserts and deletes renumber monotonically, so document order survives;
  // a swap does not — Excel requires sheetData rows in ascending order.
  return shift.swap ? sortSheetDataRows(renumbered) : renumbered
}

function sortSheetDataRows(xml: string): string {
  const section = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)
  if (!section?.[1]) return xml
  const rows: { index: number; text: string }[] = []
  const leftover = section[1].replace(
    /<row\b[^>]*?\br="([0-9]+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g,
    (full, rowNumber: string) => {
      rows.push({ index: Number(rowNumber), text: full })
      return ''
    },
  )
  if (leftover.trim() !== '') {
    throw new StructuralShiftError('sheetData holds content other than rows — move aborted.')
  }
  rows.sort((a, b) => a.index - b.index)
  const body = rows.map((row) => row.text).join('')
  return (
    xml.slice(0, section.index) +
    `${section[0].slice(0, section[0].indexOf('>') + 1)}${body}</sheetData>` +
    xml.slice(section.index + section[0].length)
  )
}

/**
 * A column operation used to run four whole-worksheet replacements in
 * sequence (row spans/cells, formulas, ranged features, and <col> metadata).
 * A dense 300MB worksheet retained several generations of those strings and
 * exhausted Electron's V8 heap. Split around sheetData so all row/cell work
 * happens in one pass while the small prefix/suffix carry the metadata work.
 */
function transformColumnOperation(xml: string, sheetName: string, shift: OpShift): string {
  const sheetDataOpen = /<sheetData\b[^>]*>/.exec(xml)
  const closeIndex = xml.lastIndexOf('</sheetData>')
  if (!sheetDataOpen || closeIndex < sheetDataOpen.index) {
    let fallback = transformSheetColumns(xml, shift)
    fallback = transformFormulas(fallback, sheetName, shift, 'column')
    fallback = transformRangedFeatures(fallback, sheetName, shift, 'column')
    return transformColDefinitions(fallback, shift)
  }
  const bodyStart = sheetDataOpen.index + sheetDataOpen[0].length
  const originalPrefix = xml.slice(0, bodyStart)
  const body = xml.slice(bodyStart, closeIndex)
  const originalSuffix = xml.slice(closeIndex)

  let prefix = transformFormulas(originalPrefix, sheetName, shift, 'column')
  prefix = transformRangedFeatures(prefix, sheetName, shift, 'column')
  prefix = transformColDefinitions(prefix, shift)
  let suffix = transformFormulas(originalSuffix, sheetName, shift, 'column')
  suffix = transformRangedFeatures(suffix, sheetName, shift, 'column')

  // Cursor walk with a per-row early exit: a row whose rightmost cell sits
  // left of the shift and that holds no formulas cannot change, so it stays
  // inside a contiguous zero-copy slice of the original body (and keeps its
  // still-accurate spans hint). Appending a column to an 88k-row sheet used
  // to rebuild all 300MB of rows for nothing.
  const affectsFrom = shift.swap
    ? Math.min(shift.swap.first.start, shift.swap.second.start)
    : shift.deleted
      ? shift.deleted.start
      : shift.boundary
  const rowOpenPattern = /<row\b[^>]*>/g
  const parts: string[] = []
  let cursor = 0
  // Rolling occurrence pointers: every '<f' and ' r="' position in the body
  // is visited once across all rows, keeping the per-row skip test O(1)
  // amortized (a bounded indexOf per row would rescan to the end of a 300MB
  // body on every formula-free row).
  let formulaAt = body.indexOf('<f')
  let referenceAt = body.indexOf(' r="')
  let openMatch: RegExpExecArray | null
  while ((openMatch = rowOpenPattern.exec(body)) !== null) {
    const openTag = openMatch[0]
    const rowStart = openMatch.index
    let rowEnd: number
    if (openTag.endsWith('/>')) {
      rowEnd = rowStart + openTag.length
    } else {
      const closePosition = body.indexOf('</row>', rowStart + openTag.length)
      if (closePosition === -1) break
      rowEnd = closePosition + '</row>'.length
      rowOpenPattern.lastIndex = rowEnd
    }
    while (formulaAt !== -1 && formulaAt < rowStart) formulaAt = body.indexOf('<f', formulaAt + 2)
    let lastReference = -1
    while (referenceAt !== -1 && referenceAt < rowEnd) {
      if (referenceAt >= rowStart) lastReference = referenceAt
      referenceAt = body.indexOf(' r="', referenceAt + 4)
    }
    const hasFormula = formulaAt !== -1 && formulaAt < rowEnd
    if (!hasFormula && columnShiftSkipsRow(body, lastReference, rowEnd, affectsFrom)) continue
    const full = body.slice(rowStart, rowEnd)
    let row = full.replace(/(<row\b[^>]*?)\s+spans="[^"]*"/, (_match, start: string) => start)
    row = row.replace(
      /<c\b[^>]*?\br="([A-Z]{1,3})[0-9]+"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g,
      (cell, letters: string) => {
        const column = lettersToColumn(letters)
        const moved = positionOnSheet(column, shift, 'column')
        if (moved === null) {
          assertNoContentPushedOff(cell, shift, 'column')
          return ''
        }
        if (moved === column) return cell
        return cell.replace(
          /(<c\b[^>]*?\br=")[A-Z]{1,3}([0-9]+")/,
          (_match, start: string, end: string) => `${start}${columnToLetters(moved)}${end}`,
        )
      },
    )
    row = transformFormulas(row, sheetName, shift, 'column')
    if (row === full) continue
    parts.push(body.slice(cursor, openMatch.index), row)
    cursor = rowEnd
  }
  // Full identity: hand back the original string so downstream regex passes
  // never flatten a rope into one more full-size generation.
  if (parts.length === 0 && prefix === originalPrefix && suffix === originalSuffix) return xml
  const transformedBody = parts.length === 0 ? body : parts.join('') + body.slice(cursor)
  return `${prefix}${transformedBody}${suffix}`
}

/// True when a column shift provably cannot alter the formula-free row whose
/// rightmost ' r="' occurrence starts at lastReference: that reference is
/// left of every shifted column. Works on the parent string with index
/// arithmetic so a skipped row allocates nothing. Conservative — any doubt
/// returns false and the row takes the full transform.
function columnShiftSkipsRow(
  body: string,
  lastReference: number,
  end: number,
  affectsFrom: number,
): boolean {
  // No reference at all: a row with no addressed cells.
  if (lastReference === -1) return true
  let index = lastReference + 4
  let column = 0
  let sawLetter = false
  while (index < end) {
    const code = body.charCodeAt(index)
    if (code < 65 || code > 90) break
    column = column * 26 + (code - 64)
    sawLetter = true
    index += 1
  }
  // Letterless r= is the row's own number attribute: a row with no cells.
  if (!sawLetter) return true
  return column - 1 < affectsFrom
}

function transformSheetColumns(xml: string, shift: Shift): string {
  // Row span hints go stale after a column shift; Excel rebuilds them.
  let result = xml.replace(/(<row\b[^>]*?)\s+spans="[^"]*"/g, (_m, prefix: string) => prefix)
  result = result.replace(
    /<c\b[^>]*?\br="([A-Z]{1,3})[0-9]+"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g,
    (full, letters: string) => {
      const moved = positionOnSheet(lettersToColumn(letters), shift, 'column')
      if (moved === null) {
        assertNoContentPushedOff(full, shift, 'column')
        return ''
      }
      if (moved === lettersToColumn(letters)) return full
      return full.replace(
        /(<c\b[^>]*?\br=")[A-Z]{1,3}([0-9]+")/,
        (_m, prefix: string, suffix: string) => `${prefix}${columnToLetters(moved)}${suffix}`,
      )
    },
  )
  return result
}

function transformColDefinitions(xml: string, shift: Shift): string {
  // Attribute order carries no meaning in XML, so read min/max by name rather
  // than assuming min comes first: the old pattern only matched the schema
  // order, and a <col> written max-before-min was left unshifted, stranding
  // its width on the wrong columns after an insert or delete.
  const result = xml.replace(/<col\b([^>]*?)\/>/g, (full, attributes: string) => {
    const min = readPositiveInteger(readTagAttribute(attributes, 'min'))
    const max = readPositiveInteger(readTagAttribute(attributes, 'max'))
    if (min === undefined || max === undefined) return full
    const moved = rangeOnSheet(min - 1, max - 1, shift, 'column')
    if (moved === null) return ''
    return setTagAttribute(
      setTagAttribute(full, 'min', String(moved.start + 1)),
      'max',
      String(moved.end + 1),
    )
  })
  // Excel calls a file with an empty <cols> damaged.
  return result.replace(/<cols\b[^>]*>\s*<\/cols>/, '')
}

/// Rewrites `<f>` bodies plus shared/array formula `ref` attributes.
function transformFormulas(xml: string, sheetName: string, shift: Shift, axis: Axis): string {
  // Self-closing `<f .../>` must not match — see shiftCrossSheetFormulas.
  return xml.replace(
    /<f\b([^>]*[^/>])?>([\s\S]*?)<\/f>/g,
    (_full, rawAttributes: string | undefined, body: string) => {
      const attributes = rawAttributes ?? ''
      const rewritten = escapeXmlText(shiftFormulaText(decodeXmlText(body), sheetName, shift, axis))
      const newAttributes = attributes.replace(
        /(\bref=")([^"]*)(")/,
        (_m, prefix: string, ref: string, suffix: string) => {
          // A shared/array anchor spanning the swapped blocks would have its
          // si expansion reordered underneath it — only wholesale moves of
          // the anchor (or no contact at all) are safe.
          if (shift.swap && axis === 'row') assertSwapKeepsAnchorIntact(ref, shift.swap)
          const moved = moveRefRange(ref, shift, axis)
          if (moved === null) {
            throw new StructuralShiftError(
              'Deletion would remove a shared formula anchor — aborted.',
            )
          }
          return `${prefix}${moved}${suffix}`
        },
      )
      return `<f${newAttributes}>${rewritten}</f>`
    },
  )
}

function topRow(refs: readonly string[]): number {
  return refs.reduce(
    (top, ref) => Math.min(top, parseA1(ref.split(':')[0] ?? '')?.row ?? top),
    Number.MAX_SAFE_INTEGER,
  )
}

/// A formula written for row `from`, after the rows shift, written for `to`.
function reanchorFormula(
  text: string,
  sheetName: string,
  shift: Shift,
  from: number,
  to: number,
): string {
  const shifted = shiftFormulaText(text, sheetName, shift, 'row')
  const landed = movePosition(from, shift)
  if (landed === null || landed === to) return shifted
  return translateSharedFormula(shifted, to - landed, 0) ?? shifted
}

interface CellPosition {
  readonly row: number
  readonly column: number
}

/// The top left and the bottom right cell of a ref like A2:C20, A:C or 2:20.
function refCorners(ref: string): CellPosition[] {
  const parts = ref.split(':')
  const end = { row: MAX_GRID_ROWS - 1, column: MAX_GRID_COLUMNS - 1 }
  const ends = [parts[0]!, parts.at(-1)!].map((part, last) => {
    const [, letters, digits] = /^\$?([A-Z]*)\$?([0-9]*)$/.exec(part) ?? []
    return {
      row: digits ? Number(digits) - 1 : last * end.row,
      column: letters ? lettersToColumn(letters) : last * end.column,
    }
  })
  return [Math.min, Math.max].map((corner) => ({
    row: corner(...ends.map((cell) => cell.row)),
    column: corner(...ends.map((cell) => cell.column)),
  }))
}

/// The cell that the formulas of a rule are written for: the top left one of a
/// conditional format, the first one of a validation.
function formulaCell(tag: string, refs: readonly string[]): CellPosition {
  return refs
    .map((ref) => refCorners(ref)[0]!)
    .reduce((first, cell) =>
      tag === 'conditionalFormatting' &&
      (cell.row < first.row || (cell.row === first.row && cell.column < first.column))
        ? cell
        : first,
    )
}

/// A rule's formula as another one of its cells has it: relative references go
/// along, and around the end of the sheet (see wrapReference).
function seenFrom(formula: string, from: CellPosition, to: CellPosition): string {
  const rows = to.row - from.row
  const columns = to.column - from.column
  if (rows === 0 && columns === 0) return formula
  const around = (position: number, size: number): number => (position + size) % size
  return mapReferenceText(formula, (segment) =>
    segment.replace(
      FORMULA_REFERENCE_PATTERN,
      (full: string, _lead, _qualifier, token: string) =>
        full.slice(0, -token.length) +
        token
          .replace(/(?<!\$)\b[A-Z]+/g, (letters) =>
            columnToLetters(around(lettersToColumn(letters) + columns, MAX_GRID_COLUMNS)),
          )
          .replace(/(?<![$0-9])[0-9]+/g, (digits) =>
            String(around(Number(digits) - 1 + rows, MAX_GRID_ROWS) + 1),
          ),
    ),
  )
}

/// A formula of the rule that has the cells `refs` before the shift. It is written
/// for one of them. If a deletion takes away that cell, or one that it refers to,
/// it becomes the formula that most of the other cells have.
function shiftRuleFormula(
  formula: string,
  tag: string,
  refs: readonly string[],
  sheetName: string,
  shift: Shift,
  axis: Axis,
): string {
  // A rule's formula is written for the top cell of its ranges, which a move may replace.
  if (shift.swap) {
    if (axis !== 'row') return shiftFormulaText(formula, sheetName, shift, axis)
    const newTop = topRow(refs.flatMap((ref) => moveRuleRef(ref, shift, axis)))
    return reanchorFormula(formula, sheetName, shift, topRow(refs), newTop)
  }
  const from = formulaCell(tag, refs)
  const losses = (text: string): number => text.split('#REF!').length
  const own = shiftFormulaText(formula, sheetName, shift, axis, false, from[axis])
  const isLeft = movePosition(from[axis], shift) !== null
  if (isLeft && losses(own) === losses(formula)) return own

  if (shift.blocks) {
    // As if they were deleted one at a time, from the bottom up. A half that leaves
    // the first cell alone is done at once.
    const { blocks } = shift
    if (blocks.length > 1) {
      const middle = blocks.length >> 1
      const { delta } = blocks[middle - 1]!
      const below = {
        blocks: blocks.slice(middle).map((block) => ({ ...block, delta: block.delta - delta })),
      }
      const above = { blocks: blocks.slice(0, middle) }
      const text = shiftRuleFormula(formula, tag, refs, sheetName, below, axis)
      return shiftRuleFormula(
        text,
        tag,
        refs.flatMap((ref) => moveRuleRef(ref, below, axis)),
        sheetName,
        above,
        axis,
      )
    }
    const { start, end, delta } = blocks[0]!
    const deletion = { boundary: start, delta, deleted: { start, end } }
    return shiftRuleFormula(formula, tag, refs, sheetName, deletion, axis)
  }

  const left = refs.flatMap((ref) => moveRuleRef(ref, shift, axis))
  const to = formulaCell(tag, left)
  const votes = new Map<string, number>()
  for (const ref of left) {
    const [first, last] = refCorners(ref) as [CellPosition, CellPosition]
    const cells = (last.row - first.row + 1) * (last.column - first.column + 1)
    const steps = Math.min(last[axis] - first[axis], Math.ceil(24 / left.length))
    for (let i = 0; i <= steps; i += 1) {
      const line = first[axis] + Math.round((i * (last[axis] - first[axis])) / (steps || 1))
      const was = line < shift.boundary ? line : line - shift.delta
      const before = seenFrom(formula, from, { ...to, [axis]: was })
      const after = shiftFormulaText(before, sheetName, shift, axis, false, was)
      const text = seenFrom(after, { ...to, [axis]: line }, to)
      votes.set(text, (votes.get(text) ?? 0) + cells / (steps + 1))
    }
  }
  return [...votes].sort(([a, m], [b, n]) => n - m || losses(a) - losses(b))[0]![0]
}

function moveRefs(refs: readonly string[], shift: Shift, axis: Axis): string[] {
  return refs
    .map((ref) => moveRefRange(ref, shift, axis))
    .filter((ref): ref is string => ref !== null)
}

/// Shifts merges and range-scoped feature elements, with the formulas of rules.
/// Elements whose every range is deleted are removed outright, whatever their
/// formulas refer to.
function transformRangedFeatures(xml: string, sheetName: string, shift: Shift, axis: Axis): string {
  let result = xml.replace(/<mergeCell\b[^>]*\bref="([^"]+)"[^>]*\/>/g, (full, ref: string) => {
    const moved = shift.swap ? moveMergeRef(ref, shift.swap) : moveRefRange(ref, shift, axis)
    return moved === null ? '' : full.replace(/ref="[^"]+"/, () => `ref="${moved}"`)
  })
  result = result.replace(
    /<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>|<mergeCells\b[^>]*\/>/g,
    (full, inner: string | undefined) => {
      const count = ((inner ?? '').match(/<mergeCell\b/g) ?? []).length
      if (count === 0) return ''
      return full.replace(
        /(<mergeCells\b[^>]*\bcount=")[0-9]+(")/,
        (_m, prefix: string, suffix: string) => `${prefix}${count}${suffix}`,
      )
    },
  )
  // dimension shifts in place (kept even when degenerate).
  result = result.replace(
    /(<dimension\b[^>]*?\bref=")([^"]+)(")/g,
    (full, prefix: string, ref: string, suffix: string) => {
      const moved = shift.swap
        ? hullOfRefs(moveRuleRef(ref, shift, axis))
        : moveRefRange(ref, shift, axis)
      return moved === null ? full : `${prefix}${moved}${suffix}`
    },
  )
  result = result.replace(
    /<autoFilter\b[^>]*\/>|<autoFilter\b[^>]*>[\s\S]*?<\/autoFilter>/g,
    (element) => shiftAutoFilterCriteria(element, shift, axis),
  )
  for (const tag of ['hyperlink', 'dataValidation', 'conditionalFormatting']) {
    const attribute = tag === 'hyperlink' ? 'ref' : 'sqref'
    result = result.replace(
      new RegExp(`<${tag}\\b[^>]*/>|<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, 'g'),
      (element) => {
        const refs = new RegExp(`\\b${attribute}="([^"]+)"`).exec(element)?.[1]?.trim().split(/\s+/)
        if (!refs) return element
        const moved = refs.flatMap((ref) => moveRuleRef(ref, shift, axis))
        // A rule without cells left goes, whatever its formula refers to.
        if (moved.length === 0) return ''
        const shifted = element.replace(
          /<(formula[12]?)>([\s\S]*?)<\/\1>/g,
          (_full, name: string, body: string) =>
            `<${name}>${escapeXmlText(
              shiftRuleFormula(decodeXmlText(body), tag, refs, sheetName, shift, axis),
            )}</${name}>`,
        )
        const placed = (to: string): string =>
          shifted.replace(new RegExp(`\\b${attribute}="[^"]+"`), () => `${attribute}="${to}"`)
        // A hyperlink covers one range; a rule may list several.
        return tag === 'hyperlink' ? moved.map(placed).join('') : placed(moved.join(' '))
      },
    )
  }
  result = result.replace(
    /(<dataValidations\b[^>]*\bcount=")[0-9]+("[^>]*>)([\s\S]*?)(<\/dataValidations>)/g,
    (_full, prefix: string, mid: string, inner: string, close: string) => {
      const count = (inner.match(/<dataValidation\b/g) ?? []).length
      return count === 0 ? '' : `${prefix}${count}${mid}${inner}${close}`
    },
  )
  // Excel calls a file with an empty list damaged.
  return result.replace(/<(hyperlinks|dataValidations)\b[^>]*>\s*<\/\1>/g, '')
}

/// The thresholds of color scales, data bars and icon sets can be formulas, too:
/// `<cfvo type="formula" val="$H$1"/>`.
export function rewriteThresholds(xml: string, rewrite: (formula: string) => string): string {
  return xml.replace(/(<cfvo\b[^>]*?\sval=")([^"]*)/g, (full, open: string, value: string) => {
    const formula = decodeXmlText(value)
    const rewritten = rewrite(formula)
    return rewritten === formula ? full : `${open}${escapeXmlAttribute(rewritten)}`
  })
}

/// A threshold is the same for all cells of its rule, so it only follows the cells
/// that it refers to. It is #REF! once they are deleted.
function shiftThresholds(
  worksheetXml: string,
  sheetName: string,
  ops: readonly StructuralOp[],
  qualifiedOnly = false,
): string {
  const shifts = rowColumnShifts(ops)
  // The rules come after the cells, and those can be hundreds of megabytes.
  const start = Math.max(worksheetXml.lastIndexOf('</sheetData>'), 0)
  const rules = worksheetXml.slice(start)
  const shifted = rewriteThresholds(rules, (threshold) =>
    shifts.reduce(
      (formula, { shift, axis }) =>
        shiftFormulaText(formula, sheetName, shift, axis, qualifiedOnly, STAYS),
      threshold,
    ),
  )
  return shifted === rules ? worksheetXml : worksheetXml.slice(0, start) + shifted
}

function shiftAutoFilterCriteria(element: string, shift: Shift, axis: Axis): string {
  const ref = /\bref="([^"]+)"/.exec(element)?.[1]
  if (ref === undefined) return element
  const movedRef = moveRefRange(ref, shift, axis)
  if (movedRef === null) return ''
  let result = element.replace(/\bref="[^"]+"/, () => `ref="${movedRef}"`)
  if (result.endsWith('/>')) return result

  const from = refFirstColumn(ref)
  const to = refFirstColumn(movedRef)
  if (from === null || to === null) return result
  result = result.replace(
    /<filterColumn\b[^>]*?\bcolId="([0-9]+)"[^>]*?(?:\/>|>[\s\S]*?<\/filterColumn>)/g,
    (full, colId: string) => {
      if (axis !== 'column') return full
      const column = positionOnSheet(from + Number(colId), shift, axis)
      if (column === null) return ''
      return full.replace(/\bcolId="[0-9]+"/, () => `colId="${column - to}"`)
    },
  )
  result = result.replace(
    /<sortCondition\b[^>]*?\bref="([^"]+)"[^>]*?\/>/g,
    (full, conditionRef: string) => {
      const moved = moveRefRange(conditionRef, shift, axis)
      return moved === null ? '' : full.replace(/\bref="[^"]+"/, () => `ref="${moved}"`)
    },
  )
  result = result.replace(
    /(<sortState\b[^>]*?\bref=")([^"]+)(")/g,
    (full, prefix: string, stateRef: string, suffix: string) => {
      const moved = moveRefRange(stateRef, shift, axis)
      return moved === null ? full : `${prefix}${moved}${suffix}`
    },
  )
  return result.replace(/<sortState\b[^>]*>\s*<\/sortState>/g, '')
}

function refFirstColumn(ref: string): number | null {
  const first = ref.split(':')[0] ?? ''
  const cell = parseA1(first)
  if (cell) return cell.column
  // whole columns (A:C) start at their first one, whole rows (2:20) at column A
  const [, letters, digits] = /^\$?([A-Z]*)\$?([0-9]*)$/.exec(first) ?? []
  if (letters) return lettersToColumn(letters)
  return digits ? 0 : null
}

function assertSwapKeepsAnchorIntact(ref: string, swap: BlockSwap['swap']): void {
  const parts = ref.split(':')
  const start = parseA1(parts[0] ?? '')
  const end = parseA1(parts[1] ?? parts[0] ?? '')
  if (!start || !end) return
  const outside = end.row < swap.first.start || start.row > swap.second.end
  const insideFirst = start.row >= swap.first.start && end.row <= swap.first.end
  const insideSecond = start.row >= swap.second.start && end.row <= swap.second.end
  if (outside || insideFirst || insideSecond) return
  throw new StructuralShiftError(
    'A shared formula anchor overlaps the moved rows — the move cannot be saved.',
  )
}

function moveMergeRef(ref: string, swap: BlockSwap['swap']): string {
  const [from = '', to = from] = ref.split(':')
  const start = parseA1(from)
  const end = parseA1(to)
  if (!start || !end) return ref
  const moved = moveSolidRange(start.row, end.row, swap)
  if (moved === null) {
    throw new StructuralShiftError(
      'Merged cells partially overlap the moved rows — the move cannot be saved.',
    )
  }
  return `${columnToLetters(start.column)}${moved.start + 1}:${columnToLetters(end.column)}${moved.end + 1}`
}

function moveRefRange(ref: string, shift: Shift, axis: Axis): string | null {
  const parts = ref.split(':')
  const start = parseA1(parts[0] ?? '')
  if (!start) return moveWholeLines(ref, shift, axis)
  if (parts.length === 1) {
    const moved = positionOnSheet(axis === 'row' ? start.row : start.column, shift, axis)
    if (moved === null) return null
    return axis === 'row'
      ? `${columnToLetters(start.column)}${moved + 1}`
      : `${columnToLetters(moved)}${start.row + 1}`
  }
  const end = parseA1(parts[1] ?? '')
  if (!end) return ref
  const moved = moveArea(
    { startRow: start.row, endRow: end.row, startColumn: start.column, endColumn: end.column },
    shift,
    axis,
  )
  if (moved === null) return null
  return formatRangeRef(moved, 'explicit')
}

/// Whole columns (A:C) or rows (2:20). Only a shift along them moves them.
function moveWholeLines(ref: string, shift: Shift, axis: Axis): string | null {
  const [, from, to] = /^\$?([A-Z]+|[0-9]+):\$?([A-Z]+|[0-9]+)$/.exec(ref) ?? []
  if (from === undefined || to === undefined) return ref
  const columns = /[A-Z]/.test(from)
  if (columns !== /[A-Z]/.test(to) || columns !== (axis === 'column')) return ref
  const index = (line: string): number => (columns ? lettersToColumn(line) : Number(line) - 1)
  const moved = rangeOnSheet(index(from), index(to), shift, axis)
  if (moved === null) return null
  const name = (line: number): string => (columns ? columnToLetters(line) : String(line + 1))
  return `${name(moved.start)}:${name(moved.end)}`
}

function moveArea(area: CellArea, shift: Shift, axis: Axis): CellArea | null {
  const moved =
    axis === 'row'
      ? rangeOnSheet(area.startRow, area.endRow, shift, axis)
      : rangeOnSheet(area.startColumn, area.endColumn, shift, axis)
  if (moved === null) return null
  return axis === 'row'
    ? { ...area, startRow: moved.start, endRow: moved.end }
    : { ...area, startColumn: moved.start, endColumn: moved.end }
}

/// Where a file range lands after the journaled ops, by the rule shiftTablePart
/// applies to a table's ref at save (interior inserts grow it, deletes shrink
/// it); null when it is deleted outright.
export function shiftCellArea(area: CellArea, ops: readonly StructuralOp[]): CellArea | null {
  let current: CellArea | null = area
  for (const op of rowColumnOps(ops)) {
    if (current === null) return null
    current = moveArea(current, toShift(op), axisOf(op))
  }
  return current
}

// A1-style token, optionally sheet-qualified: cell, cell range, whole-column
// range, or whole-row range. The guards at both ends keep defined-name characters
// from being misread as references (FY24.Budget). The unquoted sheet qualifier
// accepts any Unicode letter — Excel allows unquoted non-ASCII sheet names
// (Arabic, CJK), and an ASCII-only qualifier made such references invisible to
// every consumer (the formula closure then never loaded their precedents). It
// can also be [1]Data, a sheet of another workbook, or JAN:DEC, all sheets from
// JAN to DEC. Neither is the name of a sheet, so qualifierMatches says no.
const SHEET_NAME = '[\\p{L}_][\\p{L}\\p{N}_.]*'
const referencePattern = (column: string, row: string): RegExp =>
  new RegExp(
    "(^|[^\\p{L}\\p{N}_.\\\\$'!:])" +
      `(?:('(?:[^']|'')+'|(?:\\[[^[\\]]+\\])?${SHEET_NAME}(?::${SHEET_NAME})?)!)?` +
      `(\\$?${column}\\$?${row}(?::\\$?${column}\\$?${row})?` +
      `|\\$?${column}:\\$?${column}` +
      `|\\$?${row}:\\$?${row})` +
      '(?![\\p{L}\\p{N}_.\\\\(!])',
    'gu',
  )
export const FORMULA_REFERENCE_PATTERN = referencePattern(GRID_COLUMN, GRID_ROW)

/// A formula's text after rows move, read off desktop Excel.
export function moveFormulaRows(
  formula: string,
  sheetName: string,
  move: Extract<RowColumnOp, { kind: 'move-rows' }>,
  qualifiedOnly: boolean,
): string {
  return shiftFormulaText(formula, sheetName, toShift(move), 'row', qualifiedOnly)
}

/// A formula's text after one row or column op.
export function shiftFormulaForOp(
  formula: string,
  sheetName: string,
  op: RowColumnOp,
  qualifiedOnly: boolean,
): string {
  return shiftFormulaText(formula, sheetName, toShift(op), axisOf(op), qualifiedOnly)
}

/// A table's column specifier: `[Amount]`, `[[#This Row],[Q2]]`.
export const BRACKETS = "\\[(?:'.|[^\\[\\]']|\\[(?:'.|[^\\[\\]'])*\\])*\\]"
/// A reference into another workbook, whole: `[1]Data!A3`, `[1]!Name`,
/// `'C:\dir\[Book.xlsx]A b'!C3`. `(?!!)` keeps a quoted name's closing quote
/// from opening a match.
const EXTERNAL_REFERENCE =
  "(?:'(?!!)(?:[^']|'')*\\[(?:[^']|'')*'" +
  '|\\[[^\\[\\]]*\\](?:[\\p{L}\\p{N}_.]+(?::[\\p{L}\\p{N}_.]+)?)?)' +
  '![$\\p{L}\\p{N}_.#]*(?::[$\\p{L}\\p{N}_.]+)*'
const NOT_REFERENCES = new RegExp(`("[^"]*"|${EXTERNAL_REFERENCE}|${BRACKETS})`, 'u')

/// Shifts A1 references in a formula, preserving `$` markers and other
/// sheets' qualified references. String literals and bracketed column names are
/// left untouched. A reference fully inside a deleted range becomes #REF!.
/// With qualifiedOnly, only references explicitly qualified with sheetName
/// shift — the mode for rewriting OTHER sheets' formulas. firstCell is for
/// everything but the formulas of cells: rules, names, charts and links. A
/// deleted reference becomes #REF! there, and see wrapReference.
export function shiftFormulaText(
  formula: string,
  sheetName: string,
  shift: Shift,
  axis: Axis,
  qualifiedOnly = false,
  firstCell?: number,
): string {
  // Formula string literals use "" escaping, so splitting on `"` leaves
  // literal content in the odd-indexed segments.
  return mapReferenceText(formula, (segment) =>
    shiftFormulaSegment(segment, sheetName, shift, axis, qualifiedOnly, firstCell),
  )
}

/// Rewrites the parts of a formula that can hold cell references: not its
/// string literals, references into other workbooks, nor the bracketed column
/// names of a table (`Sales[Q2]`).
function mapReferenceText(
  formula: string,
  rewrite: (text: string) => string,
  rewriteExternal: (text: string) => string = (text) => text,
): string {
  return formula
    .split(NOT_REFERENCES)
    .map((segment, index) => {
      if (index % 2 === 0) return rewrite(segment)
      return /^"|\]$/.test(segment) ? segment : rewriteExternal(segment)
    })
    .join('')
}

function shiftFormulaSegment(
  segment: string,
  sheetName: string,
  shift: Shift,
  axis: Axis,
  qualifiedOnly: boolean,
  firstCell: number | undefined,
): string {
  return segment.replace(
    FORMULA_REFERENCE_PATTERN,
    (full, lead: string, qualifier: string | undefined, token: string) => {
      if (qualifier === undefined && qualifiedOnly) return full
      if (qualifier !== undefined && !qualifierMatches(qualifier, sheetName)) return full
      const shifted =
        shiftReferenceToken(token, shift, axis) ??
        (firstCell === undefined ? null : wrapReference(token, shift, axis, firstCell))
      // In a rule, name, chart or link a lost reference is written without the
      // sheet, which could be renamed later.
      if (shifted === null && firstCell !== undefined) return `${lead}#REF!`
      return `${lead}${qualifier === undefined ? '' : `${qualifier}!`}${shifted ?? '#REF!'}`
    },
  )
}

/// The first cell of a name, a chart or a link, or of a rule on another sheet: no
/// insert moves it.
const STAYS = -1

/// In a rule or a name, a relative reference counts from the rule's first cell
/// and goes around the end of the sheet: for A1, A1048576 is the cell above. An
/// insert doesn't push that off, it moves along with the first cell. `firstCell`
/// is the row or column of that cell before the shift.
function wrapReference(token: string, shift: Shift, axis: Axis, firstCell: number): string | null {
  if (!pushesOff(shift, axis)) return null
  const [, column = '', row = ''] = /^(\$?[A-Z]+)(\$?[0-9]+)$/.exec(token) ?? []
  const around = (position: number): number => {
    let at = position
    let first = firstCell
    // One by one: a reference that has gone around the end moves like any other
    // with the next insert.
    for (const { index, count } of insertsOf(shift)) {
      const moves = first >= index ? count : 0
      if (at >= index) at = at + count > lastIndex(axis) ? at + moves : at + count
      at %= lastIndex(axis) + 1
      first += moves
    }
    return at
  }
  if (axis === 'row') {
    return /^[0-9]/.test(row) ? `${column}${around(Number(row) - 1) + 1}` : null
  }
  return /^[A-Z]/.test(column) ? `${columnToLetters(around(lettersToColumn(column)))}${row}` : null
}

function shiftReferenceToken(token: string, shift: Shift, axis: Axis): string | null {
  const wholeColumn = /^(\$?)([A-Z]{1,3}):(\$?)([A-Z]{1,3})$/.exec(token)
  if (wholeColumn) {
    if (axis === 'row') return token
    const moved = rangeOnSheet(
      lettersToColumn(wholeColumn[2] ?? 'A'),
      lettersToColumn(wholeColumn[4] ?? 'A'),
      shift,
      axis,
    )
    if (moved === null) return null
    return `${wholeColumn[1]}${columnToLetters(moved.start)}:${wholeColumn[3]}${columnToLetters(moved.end)}`
  }
  const wholeRow = /^(\$?)([0-9]+):(\$?)([0-9]+)$/.exec(token)
  if (wholeRow) {
    if (axis === 'column') return token
    const moved = rangeOnSheet(Number(wholeRow[2]) - 1, Number(wholeRow[4]) - 1, shift, axis)
    if (moved === null) return null
    return `${wholeRow[1]}${moved.start + 1}:${wholeRow[3]}${moved.end + 1}`
  }
  const parts = token.split(':')
  const cells = parts.map((part) => /^(\$?)([A-Z]{1,3})(\$?)([0-9]+)$/.exec(part))
  if (cells.some((cell) => cell === null)) return token
  const parsed = cells.map((cell) => ({
    colDollar: cell?.[1] ?? '',
    column: lettersToColumn(cell?.[2] ?? 'A'),
    rowDollar: cell?.[3] ?? '',
    row: Number(cell?.[4]) - 1,
  }))
  const first = parsed[0]
  if (!first) return token
  if (parsed.length === 1) {
    const moved = positionOnSheet(axis === 'row' ? first.row : first.column, shift, axis)
    if (moved === null) return null
    const row = axis === 'row' ? moved : first.row
    const column = axis === 'column' ? moved : first.column
    return `${first.colDollar}${columnToLetters(column)}${first.rowDollar}${row + 1}`
  }
  const second = parsed[1]
  if (!second) return token
  const moved =
    axis === 'row'
      ? rangeOnSheet(first.row, second.row, shift, axis)
      : rangeOnSheet(first.column, second.column, shift, axis)
  if (moved === null) return null
  const startRow = axis === 'row' ? moved.start : first.row
  const endRow = axis === 'row' ? moved.end : second.row
  const startColumn = axis === 'column' ? moved.start : first.column
  const endColumn = axis === 'column' ? moved.end : second.column
  return (
    `${first.colDollar}${columnToLetters(startColumn)}${first.rowDollar}${startRow + 1}` +
    `:${second.colDollar}${columnToLetters(endColumn)}${second.rowDollar}${endRow + 1}`
  )
}

/// After an insert, the end of a range in the app's model can be past the grid.
const REFERENCE_PAST_GRID = referencePattern('[A-Z]{1,3}', '[0-9]+')

/// The same as areaOnGrid for the ranges in a formula.
export function formulaOnGrid(formula: string): string {
  // most formulas name no row of seven digits and no column past XFD
  if (!/[0-9]{7}|X(?:F[E-Z]|[G-Z][A-Z])|[YZ][A-Z]{2}/.test(formula)) return formula
  return mapReferenceText(formula, (segment) =>
    segment.replace(REFERENCE_PAST_GRID, (full: string) =>
      full.replace(/[$A-Z0-9]+:[$A-Z0-9]+$/, rangeOnGrid),
    ),
  )
}

function rangeOnGrid(range: string): string {
  const ends = range.split(':')
  const rows = ends.map((end) => Number(/[0-9]+$/.exec(end)?.[0] ?? 0))
  const columns = ends.map((end) => lettersToColumn(/[A-Z]+/.exec(end)?.[0] ?? 'A'))
  // a range that is off the sheet altogether has no end to pull back
  if (Math.min(...rows) > MAX_GRID_ROWS || Math.min(...columns) >= MAX_GRID_COLUMNS) return range
  return ends
    .map((end) =>
      end
        .replace(/[0-9]+$/, (row) => String(Math.min(Number(row), MAX_GRID_ROWS)))
        .replace(/[A-Z]+/, (letters) =>
          columnToLetters(Math.min(lettersToColumn(letters), MAX_GRID_COLUMNS - 1)),
        ),
    )
    .join(':')
}

/// Shared-formula expansion (OOXML 18.3.1.40): the master's relative
/// references shift by the follower's (row, column) offset; `$`-anchored
/// components stay put. Null when a shifted reference leaves the sheet.
export function translateSharedFormula(
  formula: string,
  rowDelta: number,
  columnDelta: number,
): string | null {
  if (rowDelta === 0 && columnDelta === 0) return formula
  let failed = false
  const translate = (segment: string): string =>
    segment.replace(
      FORMULA_REFERENCE_PATTERN,
      (full, lead: string, qualifier: string | undefined, token: string) => {
        const moved = translateSharedToken(token, rowDelta, columnDelta)
        if (moved === null) {
          failed = true
          return full
        }
        return `${lead}${qualifier === undefined ? '' : `${qualifier}!`}${moved}`
      },
    )
  // Another workbook's cells do not move with this one's rows, but a copied
  // formula reads its own cell there like anywhere else.
  const translated = mapReferenceText(formula, translate, (reference) => {
    const cells = reference.lastIndexOf('!') + 1
    return reference.slice(0, cells) + translate(reference.slice(cells))
  })
  return failed ? null : translated
}

function translateSharedToken(token: string, rowDelta: number, columnDelta: number): string | null {
  const parts = token.split(':').map((part) => {
    const cell = /^(\$?)([A-Z]{1,3})(\$?)([0-9]+)$/.exec(part)
    if (cell) {
      const column = translateOrdinal(
        lettersToColumn(cell[2] ?? 'A'),
        cell[1] === '$' ? 0 : columnDelta,
        MAX_GRID_COLUMNS - 1,
      )
      const row = translateOrdinal(
        Number(cell[4]) - 1,
        cell[3] === '$' ? 0 : rowDelta,
        MAX_GRID_ROWS - 1,
      )
      if (column === null || row === null) return null
      return `${cell[1]}${columnToLetters(column)}${cell[3]}${row + 1}`
    }
    const wholeColumn = /^(\$?)([A-Z]{1,3})$/.exec(part)
    if (wholeColumn) {
      const column = translateOrdinal(
        lettersToColumn(wholeColumn[2] ?? 'A'),
        wholeColumn[1] === '$' ? 0 : columnDelta,
        MAX_GRID_COLUMNS - 1,
      )
      if (column === null) return null
      return `${wholeColumn[1]}${columnToLetters(column)}`
    }
    const wholeRow = /^(\$?)([0-9]+)$/.exec(part)
    if (wholeRow) {
      const row = translateOrdinal(
        Number(wholeRow[2]) - 1,
        wholeRow[1] === '$' ? 0 : rowDelta,
        MAX_GRID_ROWS - 1,
      )
      if (row === null) return null
      return `${wholeRow[1]}${row + 1}`
    }
    return part
  })
  if (parts.some((part) => part === null)) return null
  return parts.join(':')
}

function translateOrdinal(value: number, delta: number, maximum: number): number | null {
  const moved = value + delta
  return moved < 0 || moved > maximum ? null : moved
}

export function unquoteSheetQualifier(qualifier: string): string {
  return qualifier.startsWith("'") ? qualifier.slice(1, -1).replaceAll("''", "'") : qualifier
}

export function qualifierMatches(qualifier: string, sheetName: string): boolean {
  return unquoteSheetQualifier(qualifier).toLowerCase() === sheetName.toLowerCase()
}

function parseA1(ref: string): { row: number; column: number } | null {
  const match = /^\$?([A-Z]{1,3})\$?([0-9]+)$/.exec(ref)
  if (!match?.[1] || !match[2]) return null
  return { row: Number(match[2]) - 1, column: lettersToColumn(match[1]) }
}

function escapeXmlText(input: string): string {
  return input.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function escapeXmlAttribute(input: string): string {
  return escapeXmlText(input).replaceAll('"', '&quot;')
}
