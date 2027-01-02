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
import { asArray, mainPartPath, manifestParser, officeXmlParser, zipText } from './opc'

/** What the reader sees in a cell, or the marker that stands for it. */
export interface HiddenCells {
  /** `row` and `column` count from 0; `column` -1 when the file does not say where the cell is */
  marker(row: number, column: number, cellStyle: unknown, rowStyle: unknown): string | null
}

type Xml = Record<string, any>

/** cellXfs index → the xf has our fill, another one, or none of its own */
type Look = readonly (boolean | undefined)[]

const PRIVATE = placeholderSource('')
const ALL: HiddenCells = { marker: () => PRIVATE }

/**
 * The cells of a workbook that are withheld from the model: those with a mark,
 * and those with the fill a mark gives its cells. Marks or styles that are there
 * and cannot be read withhold every cell.
 */
export async function readHiddenCells(
  zip: JSZip,
  workbookXml: string,
  stylesPath: string,
  sheetNames: readonly string[],
): Promise<(sheetName: string, worksheet: Xml | undefined) => HiddenCells> {
  let marksOf: Map<string, readonly RedactionMark[]>
  let look: Look
  try {
    marksOf = await readMarks(zip, workbookXml, sheetNames)
    look = await readLook(zip, stylesPath)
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

function markAt(marks: readonly RedactionMark[], row: number, column: number): string | null {
  const mark = marks.find(
    (area) =>
      row >= area.startRow &&
      row <= area.endRow &&
      (column < 0 || (column >= area.startColumn && column <= area.endColumn)),
  )
  return mark ? placeholderSource(sanitizeLabel(mark.label, { forComment: true })) : null
}

/**
 * The marks alone, for a reader that has the styles from elsewhere: what stands
 * for a cell, or null. A file that is no .xlsx package has none.
 */
export async function readCellMarks(
  bytes: Uint8Array,
): Promise<(sheetName: string, row: number, column: number) => string | null> {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return () => null
  await assertZipInflatesWithinLimits(bytes)
  const zip = await JSZip.loadAsync(bytes)
  const workbookXml = await zipText(zip, await mainPartPath(zip, 'xl/workbook.xml'))
  if (workbookXml === undefined) return () => null
  try {
    const names = parseSheetElements(workbookXml).map((sheet) => sheet.name)
    const marksOf = await readMarks(zip, workbookXml, names)
    return (sheetName, row, column) => markAt(marksOf.get(sheetName) ?? [], row, column)
  } catch {
    return () => PRIVATE
  }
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
  if (part === undefined && states.length === 0 && workbookXml.includes(REDACTION_MIRROR_PREFIX))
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
