import JSZip from 'jszip'
import { assertZipInflatesWithinLimits } from '@genoffice/docx-engine'
import { XMLValidator } from 'fast-xml-parser'
import { sanitizeLabel, placeholderSource } from '@genoffice/agent-core/redact-core'
import { isMarkFill } from '@genoffice/xlsx-gateway/domain/mark-fill'
import { applyTint } from '@genoffice/xlsx-gateway/domain/style-color'
import {
  parseRedactionNameMirror,
  parseRedactionPart,
  REDACTION_MIRROR_PREFIX,
  REDACTION_PART_PATH,
  type RedactionMark,
} from '@genoffice/xlsx-gateway/gateway/xlsx-redaction'
import { parseSheetElements } from '@genoffice/xlsx-gateway/gateway/xlsx-sheets'
import {
  asArray,
  mainPartPath,
  manifestParser,
  officeXmlParser,
  readRelationships,
  relationshipId,
  resolveTarget,
  zipText,
} from './opc'

/** What the reader sees in a cell, or the marker that stands for it. */
export interface HiddenCells {
  /** `row` and `column` count from 0; `column` -1 when the file does not say where the cell is */
  marker(row: number, column: number, cellStyle: unknown, rowStyle: unknown): string | null
}

type Xml = Record<string, any>

/** cellXfs index → the xf has our fill, another one, or none of its own */
type Look = readonly (boolean | undefined)[]

/** What a reader gets in the place of a workbook whose hidden cells cannot be told from the others. */
export const PLACES_UNKNOWN =
  'This workbook has cells hidden from the AI, and after a change in another program it is no longer known which cells these are. None of its cells are given.'

/** the sign the editor leaves in a file whose hidden cells it does not know; any other program keeps it */
const PLACES_UNKNOWN_NAME = '_gxRedactionPlacesUnknown'

const PRIVATE = placeholderSource('')
const ALL: HiddenCells = { marker: () => PRIVATE }

/**
 * The cells of a workbook that are withheld from the model: those with a mark,
 * and those with the fill a mark gives its cells. Marks or styles that are there
 * and cannot be read withhold every cell. Null when it is not known where the
 * marks belong: then nothing of the workbook may be given.
 */
export async function readHiddenCells(
  zip: JSZip,
  workbookXml: string,
  stylesPath: string,
  sheetNames: readonly string[],
): Promise<((sheetName: string, worksheet: Xml | undefined) => HiddenCells) | null> {
  if (hasName(workbookXml, isPlacesUnknownName)) return null
  let marksOf: Map<string, readonly RedactionMark[]>
  let look: Look
  try {
    marksOf = await readMarks(zip, workbookXml, sheetNames)
    look = await readLook(zip, stylesPath)
    if (!(await placesKnown(zip, workbookXml, marksOf, look))) return null
  } catch {
    return () => ALL
  }
  return (sheetName, worksheet) => {
    const marks = marksOf.get(sheetName) ?? []
    const columns = (asArray(worksheet?.cols) as Xml[])
      .flatMap((cols) => asArray(cols.col) as Xml[])
      .filter((col) => look[Number(col['@_style'])])
      .map((col) => ({ from: Number(col['@_min']) - 1, to: Number(col['@_max']) - 1 }))
    return {
      marker(row, column, cellStyle, rowStyle) {
        const mark = markAt(marks, row, column)
        if (mark !== null) return mark
        // without a style of its own a cell may look like the row, the column or the default
        const own = cellStyle === undefined ? look[0] || undefined : look[Number(cellStyle)]
        const hidden =
          own ??
          (look[Number(rowStyle)] ||
            columns.some(({ from, to }) => column < 0 || (column >= from && column <= to)))
        return hidden ? PRIVATE : null
      },
    }
  }
}

/** What stands for a cell with a mark, or null. */
export function markAt(marks: readonly CellMark[], row: number, column: number): string | null {
  const mark = marks.find(
    (area) =>
      row >= area.startRow &&
      row <= area.endRow &&
      (column < 0 || (column >= area.startColumn && column <= area.endColumn)),
  )
  return mark ? placeholderSource(sanitizeLabel(mark.label, { forComment: true })) : null
}

/** An area hidden from the model, and the word that stands for it. */
export type CellMark = Omit<RedactionMark, 'previousFill'>

/** every cell there can be */
const WHOLE_SHEET: readonly CellMark[] = [
  { startRow: 0, endRow: 1_048_575, startColumn: 0, endColumn: 16_383, label: 'private' },
]

/**
 * The marks of a sheet alone, for a reader that has the styles from elsewhere.
 * A file that is no .xlsx package has none.
 */
export async function readMarkAreas(
  bytes: Uint8Array,
): Promise<(sheetName: string) => readonly CellMark[]> {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return () => []
  await assertZipInflatesWithinLimits(bytes)
  const zip = await JSZip.loadAsync(bytes)
  const part = await mainPartPath(zip, 'xl/workbook.xml')
  const workbookXml = await zipText(zip, part)
  if (workbookXml === undefined) return () => []
  if (hasName(workbookXml, isPlacesUnknownName)) return () => WHOLE_SHEET
  try {
    const names = parseSheetElements(workbookXml).map((sheet) => sheet.name)
    const marksOf = await readMarks(zip, workbookXml, names)
    if (marksOf.size > 0 && !zip.file(REDACTION_PART_PATH)) {
      const look = await readLook(zip, await stylesPathOf(zip, part))
      if (!(await placesKnown(zip, workbookXml, marksOf, look))) return () => WHOLE_SHEET
    }
    return (sheetName) => marksOf.get(sheetName) ?? []
  } catch {
    return () => WHOLE_SHEET
  }
}

/**
 * Whether a workbook may hide cells at all: it has marks, or a style with the
 * fill a mark gives. Marks or styles that cannot be read count.
 */
export async function mayHideCells(bytes: Uint8Array): Promise<boolean> {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false
  await assertZipInflatesWithinLimits(bytes)
  const zip = await JSZip.loadAsync(bytes)
  const part = await mainPartPath(zip, 'xl/workbook.xml')
  const workbookXml = await zipText(zip, part)
  if (workbookXml === undefined) return false
  if (hasName(workbookXml, isPlacesUnknownName)) return true
  try {
    const names = parseSheetElements(workbookXml).map((sheet) => sheet.name)
    if ((await readMarks(zip, workbookXml, names)).size > 0) return true
    return (await readLook(zip, await stylesPathOf(zip, part))).includes(true)
  } catch {
    return true
  }
}

/**
 * The cells of a workbook that no finding on it may quote, by sheet name and
 * the XML of that sheet; null when it hides none. Every cell when it is not
 * known which ones are hidden.
 */
export async function hiddenCellTest(
  bytes: Uint8Array,
): Promise<((sheetName: string, sheetXml: string) => (ref: string) => boolean) | null> {
  if (!(await mayHideCells(bytes))) return null
  const zip = await JSZip.loadAsync(bytes)
  const part = await mainPartPath(zip, 'xl/workbook.xml')
  const workbookXml = (await zipText(zip, part)) ?? ''
  const names = parseSheetElements(workbookXml).map((sheet) => sheet.name)
  const hiddenIn = await readHiddenCells(zip, workbookXml, await stylesPathOf(zip, part), names)
  if (!hiddenIn) return () => () => true
  return (sheetName, sheetXml) => {
    const col: Xml[] = []
    const cells: { ref: string; style?: string; rowStyle?: string }[] = []
    let rowStyle: string | undefined
    for (const [, name, tag] of sheetXml.matchAll(CELL_TAG_RE)) {
      if (name === 'col')
        col.push({
          '@_style': tagAttribute(tag!, 'style'),
          '@_min': tagAttribute(tag!, 'min'),
          '@_max': tagAttribute(tag!, 'max'),
        })
      else if (name === 'row') rowStyle = tagAttribute(tag!, 's')
      else if (name === 'c')
        cells.push({
          ref: tagAttribute(tag!, 'r') ?? '',
          style: tagAttribute(tag!, 's'),
          rowStyle,
        })
    }
    const hidden = hiddenIn(sheetName, { cols: { col } })
    const shown = new Set(
      cells
        .filter(({ ref, style, rowStyle }) => {
          const { row, column } = cellAt(ref)
          return hidden.marker(row, column, style, rowStyle) === null
        })
        .map(({ ref }) => ref),
    )
    return (ref) => !shown.has(ref)
  }
}

/** Row and column of an A1 reference, from 0; -1 for what it does not say. */
function cellAt(ref: string): { row: number; column: number } {
  const [, letters, digits] = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(ref) ?? []
  const column = [...(letters ?? '').toUpperCase()].reduce(
    (sum, c) => sum * 26 + c.charCodeAt(0) - 64,
    0,
  )
  return { row: Number(digits ?? 0) - 1, column: column - 1 }
}

/** The value of an attribute in the part of a start tag after its name. */
function tagAttribute(tag: string, name: string): string | undefined {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)
  return (found?.[1] ?? found?.[2])?.trim()
}

async function stylesPathOf(zip: JSZip, workbookPart: string): Promise<string> {
  const styles = ((await readRelationships(zip, workbookPart)) ?? []).find((rel) =>
    rel['@_Type']?.endsWith('/styles'),
  )
  return resolveTarget(workbookPart, styles?.['@_Target'] || 'styles.xml')
}

const isMirrorName = (name: string): boolean => name.includes(REDACTION_MIRROR_PREFIX)
const isPlacesUnknownName = (name: string): boolean =>
  name.toLowerCase().includes(PLACES_UNKNOWN_NAME.toLowerCase())

/** Whether a defined name is one of ours; a tag that cannot be read counts when ours is in it. */
function hasName(workbookXml: string, isOurs: (text: string) => boolean): boolean {
  const tags = [...workbookXml.matchAll(/<(?:[\w.-]+:)?definedName(?![\w.-])([^<]*)/g)]
  return tags.some(([, rest]) => {
    const tag = /^(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?>/.exec(rest!)?.[0]
    if (tag === undefined) return isOurs(rest!)
    const attributes = [...tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    return attributes.some(
      ([, key, double, single]) =>
        key === 'name' &&
        /^_gxRedaction/i.test((double ?? single)!.trim()) &&
        isOurs((double ?? single)!),
    )
  })
}

/**
 * Marks known by the defined names alone: another program dropped our record,
 * and a row or a sheet put in there can have left a name on the wrong cell. They
 * are trusted when every cell they name still has the fill of a hidden one.
 */
async function placesKnown(
  zip: JSZip,
  workbookXml: string,
  marksOf: ReadonlyMap<string, readonly RedactionMark[]>,
  look: Look,
): Promise<boolean> {
  if (marksOf.size === 0 || zip.file(REDACTION_PART_PATH)) return true
  const part = await mainPartPath(zip, 'xl/workbook.xml')
  const targets = new Map(
    ((await readRelationships(zip, part)) ?? []).map((rel) => [rel['@_Id'], rel['@_Target']]),
  )
  const workbook = (manifestParser.parse(workbookXml) as Xml).workbook
  const sheets = asArray(workbook?.sheets?.sheet) as Record<string, unknown>[]
  // in the order of the file, as the names count them
  const names = parseSheetElements(workbookXml).map((sheet) => sheet.name)
  for (const [sheetName, marks] of marksOf) {
    const sheet = sheets[names.indexOf(sheetName)]
    const target = sheet && targets.get(relationshipId(sheet))
    const xml = target && (await zipText(zip, resolveTarget(part, target)))
    if (!xml || !allLookHidden(xml, marks, look)) return false
  }
  return true
}

const CELL_TAG_RE =
  /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<(?:[\w.-]+:)?(row|c|col)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^>"'])*)>/g

/** Whether each cell of these areas has the fill, its own or that of its row, its column or the default. */
function allLookHidden(xml: string, areas: readonly CellMark[], look: Look): boolean {
  const attribute = (tag: string, name: string): string | undefined => {
    const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)
    return (found?.[1] ?? found?.[2])?.trim()
  }
  const columns: { from: number; to: number }[] = []
  /** the cells of an area that only their own style can colour, still to be seen */
  const open = areas.map(() => 0)
  let started = false
  const start = (): void => {
    started = true
    areas.forEach((area, i) => {
      let bare = 0
      for (let column = area.startColumn; column <= area.endColumn; column++)
        if (!look[0] && !columns.some(({ from, to }) => column >= from && column <= to)) bare++
      open[i] = bare * (area.endRow - area.startRow + 1)
    })
  }
  const inColumns = (column: number): boolean =>
    columns.some(({ from, to }) => column >= from && column <= to)
  let row = -1
  let column = -1
  let rowHidden = false
  for (const [, name, tag] of xml.matchAll(CELL_TAG_RE)) {
    if (name === undefined) continue
    if (name === 'col') {
      if (look[Number(attribute(tag!, 'style'))])
        columns.push({
          from: Number(attribute(tag!, 'min')) - 1,
          to: Number(attribute(tag!, 'max')) - 1,
        })
      continue
    }
    if (!started) start()
    if (name === 'row') {
      row = Number(attribute(tag!, 'r') ?? row + 2) - 1
      column = -1
      rowHidden =
        /^(1|true)$/.test(attribute(tag!, 'customFormat') ?? '') &&
        look[Number(attribute(tag!, 's'))] === true
      if (rowHidden && !look[0])
        areas.forEach((area, i) => {
          if (row < area.startRow || row > area.endRow) return
          for (let at = area.startColumn; at <= area.endColumn; at++) if (!inColumns(at)) open[i]!--
        })
      continue
    }
    const ref = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(attribute(tag!, 'r') ?? '')
    column = ref
      ? [...ref[1]!.toUpperCase()].reduce((sum, c) => sum * 26 + c.charCodeAt(0) - 64, 0) - 1
      : column + 1
    const at = ref ? Number(ref[2]) - 1 : row
    const style = attribute(tag!, 's')
    for (const [i, area] of areas.entries()) {
      if (at < area.startRow || at > area.endRow) continue
      if (column < area.startColumn || column > area.endColumn) continue
      const own = style === undefined ? look[0] || undefined : look[Number(style)]
      const around = rowHidden || inColumns(column)
      if (!(own ?? around)) return false
      if (!around && !look[0]) open[i]!--
    }
  }
  if (!started) start()
  return open.every((left) => left <= 0)
}

async function readMarks(
  zip: JSZip,
  workbookXml: string,
  sheetNames: readonly string[],
): Promise<Map<string, readonly RedactionMark[]>> {
  const part = await zipText(zip, REDACTION_PART_PATH)
  const states =
    part === undefined
      ? parseRedactionNameMirror(workbookXml, sheetNames)
      : parseRedactionPart(part)
  if (part === undefined && states.length === 0 && hasName(workbookXml, isMirrorName))
    throw new Error('the names that record the marks cannot be read')
  return new Map(states.map(({ sheetName, marks }) => [sheetName, marks]))
}

const orderedParser = officeXmlParser({
  ignoreAttributes: false,
  preserveOrder: true,
  removeNSPrefix: true,
})

type OrderedNode = Record<string, unknown>

const childrenNamed = (nodes: readonly OrderedNode[], name: string): OrderedNode[] =>
  nodes.filter((node) => Array.isArray(node[name]))
const inside = (nodes: readonly OrderedNode[], name: string): OrderedNode[] =>
  (childrenNamed(nodes, name)[0]?.[name] as OrderedNode[] | undefined) ?? []
const attributes = (node: OrderedNode | undefined): Record<string, string | undefined> =>
  (node?.[':@'] as Record<string, string> | undefined) ?? {}

/** The entries of a style list; an mc:AlternateContent is one of them, as the editor counts it. */
function entries(nodes: readonly OrderedNode[], name: string): OrderedNode[] {
  return nodes.flatMap((node) => {
    if (Array.isArray(node[name])) return [node]
    if (!Array.isArray(node.AlternateContent)) return []
    const branches = node.AlternateContent as OrderedNode[]
    const branch =
      childrenNamed(branches, 'Fallback').length > 0
        ? inside(branches, 'Fallback')
        : inside(branches, 'Choice')
    return entries(branch, name)
  })
}

async function readLook(zip: JSZip, stylesPath: string): Promise<Look> {
  const xml = await zipText(zip, stylesPath)
  if (!xml) return []
  if (XMLValidator.validate(xml) !== true) throw new Error('the cell styles cannot be read')
  const sheet = inside(orderedParser.parse(xml) as OrderedNode[], 'styleSheet')
  const palette = entries(inside(inside(sheet, 'colors'), 'indexedColors'), 'rgbColor').map(
    (color) => rgbOf(attributes(color)['@_rgb']),
  )
  const colors: Colors = { theme: await readTheme(zip), indexed: palette }
  const fills = entries(inside(sheet, 'fills'), 'fill').map((fill) =>
    fillColor(fill.fill as OrderedNode[], colors),
  )
  return entries(inside(sheet, 'cellXfs'), 'xf').map((xf) => {
    const color = fills[Number(attributes(xf)['@_fillId'])]
    return color === undefined ? undefined : isMarkFill(color)
  })
}

/* The colour of a fill, resolved as the native engine does (visuals/styles.rs, visuals/colors.rs). */

interface Colors {
  /** as the `theme` attribute counts them; empty when a slot is missing */
  theme: readonly string[]
  /** the workbook's own palette */
  indexed: readonly (string | undefined)[]
}

const THEME_SLOTS = [
  'lt1',
  'dk1',
  'lt2',
  'dk2',
  'accent1',
  'accent2',
  'accent3',
  'accent4',
  'accent5',
  'accent6',
  'hlink',
  'folHlink',
]

async function readTheme(zip: JSZip): Promise<string[]> {
  const xml = await zipText(zip, 'xl/theme/theme1.xml')
  const scheme = xml && (manifestParser.parse(xml) as Xml).theme?.themeElements?.clrScheme
  if (!scheme) return []
  const slots = THEME_SLOTS.map((name) =>
    rgbOf(scheme[name]?.srgbClr?.['@_val'] ?? scheme[name]?.sysClr?.['@_lastClr']),
  )
  return slots.every((color) => color !== undefined) ? (slots as string[]) : []
}

// prettier-ignore
const INDEXED_COLORS = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000',
  'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '800000', '008000',
  '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC',
  'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF', '000080', 'FF00FF', 'FFFF00', '00FFFF',
  '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF',
  'FF99CC', 'CC99FF', 'FFCC99', '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600',
  '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399',
  '333333', '000000', 'FFFFFF',
]

/** RRGGBB or AARRGGBB as #RRGGBB */
function rgbOf(value: string | undefined): string | undefined {
  const hex = value?.length === 8 ? value.slice(2) : value
  return hex && /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex.toUpperCase()}` : undefined
}

function colorOf(node: OrderedNode | undefined, colors: Colors): string | undefined {
  const { '@_theme': theme, '@_tint': tint, '@_rgb': rgb, '@_indexed': indexed } = attributes(node)
  const base = theme === undefined ? undefined : colors.theme[Number(theme)]
  if (base) return applyTint(base, Number(tint) || 0, Math.round)
  if (rgb !== undefined) return rgbOf(rgb)
  const index = Number(indexed ?? -1)
  return (index < 64 ? colors.indexed[index] : undefined) ?? rgbOf(INDEXED_COLORS[index])
}

function mix(first: string, second: string): string {
  const channel = (hex: string, at: number): number => parseInt(hex.slice(at, at + 2), 16)
  const mixed = [1, 3, 5].map((at) => (channel(first, at) + channel(second, at)) >> 1)
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

function fillColor(fill: readonly OrderedNode[], colors: Colors): string | undefined {
  const pattern = childrenNamed(fill, 'patternFill')[0]
  if (!pattern) return gradientColor(inside(fill, 'gradientFill'), colors)
  const type = attributes(pattern)['@_patternType']
  if (type === 'none') return undefined
  const parts = pattern.patternFill as OrderedNode[]
  const foreground = colorOf(childrenNamed(parts, 'fgColor')[0], colors)
  const background = colorOf(childrenNamed(parts, 'bgColor')[0], colors)
  if (type !== undefined && type !== 'solid' && foreground && background)
    return mix(foreground, background)
  return foreground ?? background
}

function gradientColor(gradient: readonly OrderedNode[], colors: Colors): string | undefined {
  const stops = childrenNamed(gradient, 'stop')
    .flatMap((stop) => {
      const position = parseFloat(attributes(stop)['@_position'] ?? '')
      const color = colorOf(childrenNamed(stop.stop as OrderedNode[], 'color')[0], colors)
      return color && !Number.isNaN(position) ? [{ position, color }] : []
    })
    .sort((left, right) => left.position - right.position)
  return stops.length > 0 ? mix(stops[0]!.color, stops.at(-1)!.color) : undefined
}
