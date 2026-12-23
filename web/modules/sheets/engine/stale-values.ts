/**
 * No stale cached values on save (UNI-1232, A2).
 *
 * A save patches only the cells the user edited; every other formula keeps the `<v>` it had in
 * the file. A formula that depends (directly or through other formulas, on any sheet) on an
 * edited cell would therefore be written back with the OLD result, and a reader that trusts
 * cached values (the streamed web grid, a preview, a CSV export, openpyxl data_only) shows a
 * number the sheet no longer computes. The gateway already sets `fullCalcOnLoad` and drops
 * `calcChain` on every save, so Excel and the desktop recalculate on open; this module covers
 * everything else.
 *
 * The rule, the SAFE one: a save that can change a value never leaves a cached `<v>` that was not
 * recomputed in that same save.
 *   1. refresh: when the engine can replay the save (no structural / sheet / pivot / name change,
 *      file <= 64 MB, <= 10 000 edits, IronCalc imports the workbook), every formula cell of the
 *      file is recalculated by `recalc_cells` and written with its new result (cached-values.ts).
 *      A formula the user did not touch keeps the cached value the file already holds (KEEP) unless
 *      the engine's answer really differs; an error the engine cannot be trusted with (IronCalc
 *      lacks a function Excel has) is written as no value instead of as a wrong error
 *      (cached-values.ts has the table).
 *   2. sweep: in every other case (structural change pending, a sheet added or removed this
 *      session, bulk fills, pivot output, defined-name change, > 64 MB, > 10 000 edits,
 *      > 200 000 formulas, strict importer failure, engine crash) the cached `<v>` of every
 *      formula cell is dropped from the saved file (`rewriteFormulaCachedValues`). The formulas stay
 *      verbatim, so the next open (Excel, the desktop, Univer where the closure fits) recomputes.
 *      The engine then calculates that saved file where it can, and its results are written in
 *      (wasm-transport.ts `withCalculatedValues`).
 * A save that cannot change a value (formatting, widths, tab colours, notes...) touches nothing.
 * Known limits: values spilled by a dynamic array are plain `<v>` cells (no `<f>`), they are not
 * recognised; SUBTOTAL over rows hidden by a filter is not treated as a value change.
 */
import type { WorkbookSaveRequest } from '../../../../apps/sheets/src/shared/desktop-api'
import { encodeXlsxEscapes } from '../../../../packages/xlsx-gateway/src/gateway/xlsx-escapes'

/** structural ops that change what a formula computes (sizes, styles and outline levels do not) */
const VALUE_STRUCTURAL_KINDS: ReadonlySet<string> = new Set([
  'insert-rows',
  'remove-rows',
  'insert-cols',
  'remove-cols',
  'move-rows',
  'merge-cells',
  // SUBTOTAL(1xx) and AGGREGATE skip hidden rows
  'set-rows-hidden',
  'set-cols-hidden',
])

/** can this save change the result of any formula? (false: leave every cached value alone) */
export function savedValuesMayChange(request: WorkbookSaveRequest): boolean {
  return (
    request.edits.some((edit) => edit.writeValue || edit.formula !== undefined) ||
    (request.bulkConstantFills?.length ?? 0) > 0 ||
    request.structuralOps.some((op) => VALUE_STRUCTURAL_KINDS.has(op.kind)) ||
    request.sheetOps.some((op) => op.kind === 'remove-sheet') ||
    request.pivotAdditions.length > 0 ||
    request.pivotRefreshUpdates.length > 0 ||
    request.definedNamesState !== null
  )
}

/**
 * Can the engine replay this save's edits? The recalc model is the file as opened plus the cell
 * edits, so anything that moves cells, adds or removes sheets, fills ranges, writes pivot output
 * or changes names makes its answers wrong for the saved file.
 */
export function engineCanReplaySave(request: WorkbookSaveRequest): boolean {
  return (
    request.structuralOps.every((op) => !VALUE_STRUCTURAL_KINDS.has(op.kind)) &&
    request.sheetOps.every((op) => op.kind === 'set-sheet-tab-color') &&
    (request.bulkConstantFills?.length ?? 0) === 0 &&
    request.pivotAdditions.length === 0 &&
    request.pivotRefreshUpdates.length === 0 &&
    request.pivotCacheRefreshPaths.length === 0 &&
    request.definedNamesState === null
  )
}

const entityText: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_m, entity: string) => {
    if (entity[0] !== '#') return entityText[entity.toLowerCase()] ?? _m
    const code =
      entity[1] === 'x' || entity[1] === 'X'
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10)
    return Number.isFinite(code) ? String.fromCodePoint(code) : _m
  })
}

function attr(tag: string, name: string): string | undefined {
  return new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1]
}

/** workbook sheet name -> its worksheet part (the gateway's resolveWorksheetPath for every sheet) */
export function worksheetPartsByName(workbookXml: string, relsXml: string): Map<string, string> {
  const targets = new Map<string, string>()
  for (const rel of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(rel[0], 'Id')
    const target = attr(rel[0], 'Target')
    if (id !== undefined && target !== undefined) targets.set(id, decodeXml(target))
  }
  const parts = new Map<string, string>()
  for (const sheet of workbookXml.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(sheet[0], 'name')
    const rid = /\br:id="([^"]*)"/.exec(sheet[0])?.[1]
    const target = rid === undefined ? undefined : targets.get(rid)
    if (name === undefined || target === undefined) continue
    parts.set(decodeXml(name), target.startsWith('/') ? target.slice(1) : `xl/${target}`)
  }
  return parts
}

/** `<c ...>` elements: group 1 = attributes, group 2 = body (undefined for `<c .../>`) */
const CELL = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g
const HAS_FORMULA = /<f[\s/>]/
const HAS_VALUE = /<v[\s/>]/
const VALUE_ELEMENT = /<v\b[^>]*\/>|<v\b[^>]*>[\s\S]*?<\/v>/g

function columnIndex(letters: string): number {
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** the `<v>` of a formula cell as the gateway types it, `undefined` when the cell holds no usable value */
function cachedValueOf(attrs: string, body: string): CachedValue | undefined {
  const text = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1]
  if (text === undefined || text.trim() === '') return undefined
  switch (attr(attrs, 't')) {
    case 'e':
      return { error: decodeXml(text) }
    case 'b':
      return text === '1' ? true : text === '0' ? false : undefined
    case 'str':
      return decodeXml(text)
    case undefined:
    case 'n': {
      const number = Number(text)
      return Number.isFinite(number) ? number : undefined
    }
    default:
      return undefined
  }
}

/**
 * 0-based row and column of every formula cell of a worksheet part (shared followers included),
 * with the cached value the file holds for it (`original`, absent when the cell has none)
 */
export function formulaCellsWithValues(
  worksheetXml: string,
): { row: number; column: number; original?: CachedValue }[] {
  const cells: { row: number; column: number; original?: CachedValue }[] = []
  for (const match of worksheetXml.matchAll(CELL)) {
    const body = match[2]
    if (body === undefined || !HAS_FORMULA.test(body)) continue
    const ref = /\br="([A-Z]{1,3})(\d+)"/.exec(match[1] ?? '')
    if (!ref) continue
    const original = cachedValueOf(match[1] ?? '', body)
    cells.push({
      row: Number(ref[2]) - 1,
      column: columnIndex(ref[1] ?? 'A'),
      ...(original === undefined ? {} : { original }),
    })
  }
  return cells
}

/**
 * For every formula cell ("row:column", 0-based) its formula without the cell addresses: the same
 * for a formula before and after its rows or columns moved. Shared followers take their master's.
 */
export function formulaShapes(worksheetXml: string): Map<string, string> {
  const shapes = new Map<string, string>()
  const masters = new Map<string, string>()
  const followers: [string, string][] = []
  for (const match of worksheetXml.matchAll(CELL)) {
    const formula = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(match[2] ?? '')
    const ref = /\br="([A-Z]{1,3})(\d+)"/.exec(match[1] ?? '')
    if (!formula || !ref) continue
    const key = `${Number(ref[2]) - 1}:${columnIndex(ref[1] ?? 'A')}`
    const si = attr(formula[1] ?? '', 'si')
    const text = formula[2] ?? ''
    if (text === '') {
      if (si !== undefined) followers.push([key, si])
      continue
    }
    const shape = text.replace(/\$?\b[A-Z]{1,3}\$?\d+\b(?!\()/g, '#').replace(/#(?::#)+/g, '#')
    shapes.set(key, shape)
    if (si !== undefined) masters.set(si, shape)
  }
  for (const [key, si] of followers) {
    const shape = masters.get(si)
    if (shape !== undefined) shapes.set(key, shape)
  }
  return shapes
}

/** names (lower case) of the tables with one data row, from their `xl/tables/*.xml` parts */
export function oneRowTables(tableXmls: readonly string[]): Set<string> {
  const names = new Set<string>()
  for (const xml of tableXmls) {
    const tag = /<table\b[^>]*>/.exec(xml)?.[0] ?? ''
    const name = attr(tag, 'displayName')
    const rows = /^[A-Z]+(\d+)(?::[A-Z]+(\d+))?$/.exec(attr(tag, 'ref') ?? '')
    if (name === undefined || !rows) continue
    const height = Number(rows[2] ?? rows[1]) - Number(rows[1]) + 1
    const outside =
      Number(attr(tag, 'headerRowCount') ?? 1) + Number(attr(tag, 'totalsRowCount') ?? 0)
    if (height - outside === 1) names.add(decodeXml(name).toLowerCase())
  }
  return names
}

const COLUMN = "\\[(?:'.|[^\\[\\]'#@])(?:'.|[^\\[\\]'])*\\]"
const TABLE_COLUMN = new RegExp(
  `"[^"]*"|([\\p{L}_\\\\][\\p{L}\\p{N}_.\\\\]*)(?:(${COLUMN})|\\[(\\[#Data\\],\\s*)?(${COLUMN})\\])`,
  'giu',
)

/**
 * IronCalc reads the column of a table with one data row as a cell, and COUNTIF, SUMIF, INDEX or
 * MATCH refuse a cell. `Table[[Column]:[Column]]` is the same reference and always a range.
 */
export function rangedTableColumns(formula: string, tables: ReadonlySet<string>): string {
  if (tables.size === 0) return formula
  return formula.replace(
    TABLE_COLUMN,
    (whole, name?: string, plain?: string, data?: string, nested?: string) => {
      if (name === undefined || !tables.has(name.toLowerCase())) return whole
      const column = plain ?? nested
      return `${name}[${data ?? ''}${column}:${column}]`
    },
  )
}

const every = () => true
const at =
  (...positions: number[]) =>
  (index: number) =>
    positions.includes(index)
const firstAndOdd = (index: number) => index === 0 || index % 2 === 1

/** functions IronCalc refuses a single cell in, with the argument positions that take a range */
const RANGE_ARGUMENTS: Readonly<Record<string, (index: number) => boolean>> = {
  COUNTIF: at(0),
  COUNTIFS: (index) => index % 2 === 0,
  SUMIF: at(0, 2),
  AVERAGEIF: at(0, 2),
  SUMIFS: firstAndOdd,
  AVERAGEIFS: firstAndOdd,
  MAXIFS: firstAndOdd,
  MINIFS: firstAndOdd,
  INDEX: at(0),
  MATCH: at(1),
  XMATCH: at(1),
  VLOOKUP: at(1),
  HLOOKUP: at(1),
  LOOKUP: at(1, 2),
  XLOOKUP: at(1, 2),
  LARGE: at(0),
  SMALL: at(0),
  RANK: at(1),
  'RANK.EQ': at(1),
  'RANK.AVG': at(1),
  CORREL: every,
  PEARSON: every,
  RSQ: every,
  SLOPE: every,
  INTERCEPT: every,
  STEYX: every,
  COVAR: every,
  'COVARIANCE.P': every,
  'COVARIANCE.S': every,
  SUMX2MY2: every,
  SUMX2PY2: every,
  SUMXMY2: every,
  FORECAST: at(1, 2),
  'FORECAST.LINEAR': at(1, 2),
}

const SINGLE_CELL = /^(?:(?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(\$?[A-Z]{1,3}\$?\d+)$/iu

/** index of the character closing the string, quoted name, bracket or brace opened at `from` */
function closingIndex(formula: string, from: number): number {
  const open = formula[from]
  if (open === '"' || open === "'") {
    const end = formula.indexOf(open, from + 1)
    return end < 0 ? formula.length : end
  }
  let depth = 0
  for (let i = from; i < formula.length; i += 1) {
    const ch = formula[i]
    if (open === '[' && ch === "'") i += 1
    else if (open === '{' && ch === '"') i = closingIndex(formula, i)
    else if (ch === open) depth += 1
    else if (ch === (open === '[' ? ']' : '}') && --depth === 0) return i
  }
  return formula.length
}

/**
 * IronCalc refuses a single cell where a function needs a range (`COUNTIF(A3,3)`): such an
 * argument becomes `A3:A3`. Criteria and scalar arguments stay as they are.
 */
export function rangedSingleCells(formula: string): string {
  const calls: {
    takesRange: ((index: number) => boolean) | undefined
    index: number
    start: number
  }[] = []
  let out = ''
  let copied = 0
  for (let i = 0; i < formula.length; i += 1) {
    const ch = formula[i]!
    if ('"\'[{'.includes(ch)) {
      i = closingIndex(formula, i)
    } else if (ch === '(') {
      const name = /[\p{L}\p{N}_.]*$/u.exec(formula.slice(0, i))![0].toUpperCase()
      const bare = name.replace(/^(?:_XLFN\.|_XLWS\.)+/, '')
      const takesRange = Object.hasOwn(RANGE_ARGUMENTS, bare) ? RANGE_ARGUMENTS[bare] : undefined
      calls.push({ takesRange, index: 0, start: i + 1 })
    } else if (ch === ',' || ch === ')') {
      const call = calls.at(-1)
      if (!call) continue
      if (call.takesRange?.(call.index)) {
        const argument = formula.slice(call.start, i).trimEnd()
        const cell = SINGLE_CELL.exec(argument.trimStart())?.[1]
        if (cell !== undefined) {
          const end = call.start + argument.length
          out += `${formula.slice(copied, end)}:${cell}`
          copied = end
        }
      }
      if (ch === ')') calls.pop()
      else {
        call.index += 1
        call.start = i + 1
      }
    }
  }
  return out + formula.slice(copied)
}

/** a formula as the engine is given it: every place that needs a range gets one */
export function engineFormula(formula: string, tables: ReadonlySet<string>): string {
  return rangedSingleCells(rangedTableColumns(formula, tables))
}

/**
 * The formulas to give the engine in place of the worksheet's own (the file keeps its text), see
 * `engineFormula`. A shared follower gets its master's formula moved to it (`translate`: the
 * gateway's translateSharedFormula). `input` null: the cell needs another text but cannot be given
 * one (an array formula), so the engine's answer for it must not be used.
 */
export function engineFormulas(
  worksheetXml: string,
  tables: ReadonlySet<string>,
  translate: (formula: string, rowDelta: number, columnDelta: number) => string | null,
): { row: number; column: number; input: string | null }[] {
  const formulas: { row: number; column: number; input: string | null }[] = []
  // shared groups whose master needs another text, by `si`
  const masters = new Map<string, { text: string; row: number; column: number }>()
  for (const match of worksheetXml.matchAll(CELL)) {
    const formula = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(match[2] ?? '')
    const ref = /\br="([A-Z]{1,3})(\d+)"/.exec(match[1] ?? '')
    if (!formula || !ref) continue
    const row = Number(ref[2]) - 1
    const column = columnIndex(ref[1] ?? 'A')
    const type = attr(formula[1] ?? '', 't')
    const si = type === 'shared' ? attr(formula[1] ?? '', 'si') : undefined
    let text: string | null = decodeXml(formula[2] ?? '')
    if (text === '') {
      const master = si === undefined ? undefined : masters.get(si)
      if (!master) continue
      text = translate(master.text, row - master.row, column - master.column)
    } else if (engineFormula(text, tables) === text) continue
    else if (si !== undefined) masters.set(si, { text, row, column })
    const given = type === undefined || type === 'normal' || type === 'shared'
    const input = given && text !== null ? `=${engineFormula(text, tables)}` : null
    formulas.push({ row, column, input })
  }
  return formulas
}

/** 0-based row and column of every formula cell of a worksheet part (shared followers included) */
export function formulaCells(worksheetXml: string): { row: number; column: number }[] {
  return formulaCellsWithValues(worksheetXml).map(({ row, column }) => ({ row, column }))
}

/** a formula's result as the gateway types it: number, text, boolean, `{ error }`, or null = none */
export type CachedValue = string | number | boolean | null | { readonly error: string }

/** leave the cell exactly as the file has it (cached value, type and attribute order) */
export const KEEP = Symbol('keep-cached')
/** what a save writes for one formula cell: a result, none (null) or KEEP */
export type CachedEntry = CachedValue | typeof KEEP

const escapeText = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** `t` attribute and `<v>` for a cached result, as the gateway's patchFormulaCachedValue writes them */
function serializeCached(value: CachedValue | undefined): { type: string; valueXml: string } {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { type: '', valueXml: `<v>${value}</v>` }
  }
  if (typeof value === 'boolean') return { type: ' t="b"', valueXml: `<v>${value ? 1 : 0}</v>` }
  if (typeof value === 'object' && value !== null) {
    return { type: ' t="e"', valueXml: `<v>${escapeText(value.error)}</v>` }
  }
  if (typeof value === 'string' && value !== '') {
    return { type: ' t="str"', valueXml: `<v>${escapeText(encodeXlsxEscapes(value))}</v>` }
  }
  return { type: '', valueXml: '' }
}

const FORMULA_ELEMENT = /<f\b[^>]*\/>|<f\b[^>]*>[\s\S]*?<\/f>/

/**
 * The worksheet with the cached value of every formula cell rewritten: `valueAt(row, column)`
 * (0-based) gives the result to write, anything else (undefined, null, empty text) removes the
 * `<v>` and the `t` attribute that typed it, KEEP leaves the whole cell as it is. The `<f>` stays
 * verbatim. Returns the input string itself when nothing changed.
 */
export function rewriteFormulaCachedValues(
  worksheetXml: string,
  valueAt?: (row: number, column: number) => CachedEntry | undefined,
): string {
  return worksheetXml.replace(CELL, (whole, attrs: string, body: string | undefined) => {
    if (body === undefined || !HAS_FORMULA.test(body)) return whole
    let value: CachedEntry | undefined
    if (valueAt) {
      const ref = /\br="([A-Z]{1,3})(\d+)"/.exec(attrs)
      if (ref) value = valueAt(Number(ref[2]) - 1, columnIndex(ref[1] ?? 'A'))
    }
    if (value === KEEP) return whole
    const { type, valueXml } = serializeCached(value)
    if (valueXml === '' && !HAS_VALUE.test(body)) return whole
    const kept = body.replace(VALUE_ELEMENT, '')
    const withValue =
      valueXml === '' ? kept : kept.replace(FORMULA_ELEMENT, (f) => `${f}${valueXml}`)
    return `<c${attrs.replace(/\st="[^"]*"/g, '')}${type}>${withValue}</c>`
  })
}
