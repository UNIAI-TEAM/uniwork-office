/**
 * ODF style index: every `style:style` from content.xml's automatic styles and
 * styles.xml's named styles, resolved along `style:parent-style-name` chains
 * onto the flat text/paragraph property sets the two converters consume.
 * Anything the chain cannot prove (a missing parent, a cycle) degrades to the
 * properties gathered so far — an import filter never guesses.
 */

import { XNode, attr, firstChild, nodeAttrs, nodeChildren, nodeName } from './xml'
import { emuToPt, emuToTwips, odfColorToHex, odfLengthToEmu } from './units'

export type CellSide = 'top' | 'left' | 'bottom' | 'right'
const CELL_SIDES: readonly CellSide[] = ['top', 'left', 'bottom', 'right']

/** one cell edge in docx terms: w:val, w:sz (eighths of a point), w:color */
export interface CellBorder {
  val: 'single' | 'double' | 'dashed' | 'dotted'
  sz: number
  color: string
}

/** `fo:border` ("0.05pt solid #b2b2b2", "none") as a docx edge; null for none */
export function odfBorder(text: string): CellBorder | null {
  const parts = text.trim().split(/\s+/)
  if (parts.length === 0 || parts[0] === 'none' || parts.includes('none')) return null
  let widthPt = 0.5
  let val: CellBorder['val'] = 'single'
  let color = '000000'
  for (const part of parts) {
    const width = odfLengthToEmu(part)
    if (width !== null) widthPt = width / 12_700
    else if (part === 'double') val = 'double'
    else if (part === 'dashed') val = 'dashed'
    else if (part === 'dotted') val = 'dotted'
    else if (part.startsWith('#')) color = odfColorToHex(part) ?? color
  }
  if (widthPt <= 0) return null
  // w:sz is eighths of a point, 2 (a quarter point) the thinnest Word draws
  return { val, sz: Math.max(2, Math.min(96, Math.round(widthPt * 8))), color }
}

export interface OdfTextProps {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  sizePt?: number
  /** hex without '#' */
  color?: string
  font?: string
  vertAlign?: 'superscript' | 'subscript'
  caps?: 'all' | 'small'
  resetUppercase?: boolean
  resetSmallCaps?: boolean
  /** run shading fill, hex without '#' */
  shading?: string
  /** `fo:letter-spacing` as docx's w:spacing, twips (negative when condensed) */
  letterSpacingTw?: number
  /** `style:text-scale` as docx's w:w, percent in 1..600 */
  scalePct?: number
}

export interface OdfParaProps {
  align?: 'left' | 'center' | 'right' | 'justify'
  spaceBeforeTw?: number
  spaceAfterTw?: number
  /** multiple of single spacing (lineRule auto) */
  lineSpacing?: number
  /** fixed/at-least line height in twips */
  lineAtLeastTw?: number
  lineExactTw?: number
  indentLeftTw?: number
  indentRightTw?: number
  indentFirstLineTw?: number
  pageBreakBefore?: boolean
  /** `fo:background-color` of the paragraph, hex without '#' */
  background?: string
  /** `fo:keep-with-next="always"` — keep the paragraph on the same page as the next */
  keepNext?: boolean
  /** `fo:keep-together="always"` — never split the paragraph across pages */
  keepLines?: boolean
  /** `style:contextual-spacing` (LibreOffice: `loext:contextual-spacing`):
   *  drop the space between paragraphs of the same style */
  contextualSpacing?: boolean
  /** `fo:widows` / `fo:orphans`: at least two lines kept together at a page
   *  turn (docx widow control); false when the style asks for fewer */
  widowControl?: boolean
}

export interface OdfListLevel {
  kind: 'bullet' | 'ordered'
  bulletChar?: string
  numFormat?: string
  numPrefix?: string
  numSuffix?: string
  start?: number
  indentLeftTw?: number
  hangingTw?: number
}

interface StyleProps {
  text?: OdfTextProps
  para?: OdfParaProps
  table?: {
    width?: number
    fill?: string | null
    align?: 'center' | 'right' | null
    vertical?: 'center' | 'bottom' | null
    /** the edges the cell style states (`null`: none) */
    borders?: Partial<Record<CellSide, CellBorder | null>>
    /** the padding the cell style states, twips */
    padding?: Partial<Record<CellSide, number>>
  }
}

interface StyleDef extends StyleProps {
  family: string
  fontSizePercent?: number
  parent?: string
  /** the page style a paragraph or table of this style starts on */
  masterPage?: string
}

export class OdfStyles {
  private defs = new Map<string, StyleDef>()
  private fonts = new Map<string, string>()
  private lists = new Map<string, Map<number, OdfListLevel>>()
  private common = new Map<string, StyleDef>()
  private defaults: StyleProps = {}
  private resolved = new WeakMap<StyleDef, StyleProps>()
  private explicit = new WeakMap<StyleDef, StyleProps>()

  constructor(contentRoots: XNode[] | null, stylesRoots: XNode[] | null) {
    // named styles first, then automatic ones (later index wins on name clash —
    // automatic styles are the ones the body actually references)
    if (stylesRoots) this.collect(stylesRoots)
    if (contentRoots) this.collect(contentRoots)
  }

  private collect(roots: XNode[]): void {
    for (const root of roots) this.walkCollect(root)
  }

  private walkCollect(node: XNode, common = false): void {
    const name = nodeName(node)
    if (name === 'style:style') {
      this.addStyle(node, common)
    } else if (name === 'style:default-style') {
      const family = attr(node, 'style:family')
      if (family === 'paragraph' || family === 'text') {
        const props = this.readProps(node)
        if (family === 'text' && props.text)
          this.defaults.text = { ...this.defaults.text, ...props.text }
        if (family === 'paragraph' && props.para)
          this.defaults.para = { ...this.defaults.para, ...props.para }
        if (family === 'paragraph' && props.text)
          this.defaults.text = { ...this.defaults.text, ...props.text }
      }
    } else if (name === 'text:list-style') {
      this.addListStyle(node)
    } else if (name === 'style:font-face') {
      const declName = attr(node, 'style:name')
      const family = attr(node, 'svg:font-family')
      if (declName && family) {
        this.fonts.set(declName, family.replace(/^['"]|['"]$/g, ''))
      }
    }
    for (const child of nodeChildren(node)) this.walkCollect(child, name === 'office:styles')
  }

  private addStyle(node: XNode, common: boolean): void {
    const name = attr(node, 'style:name')
    const family = attr(node, 'style:family')
    if (!name || !family) return
    const key = `${family}:${name}`
    const def: StyleDef = { family, parent: attr(node, 'style:parent-style-name') }
    def.masterPage = attr(node, 'style:master-page-name') || undefined
    this.defs.set(key, def)
    if (common) this.common.set(key, def)
    if (family === 'table-column') {
      const properties =
        firstChild(node, 'style:table-column-properties') ??
        firstChild(node, 'style:column-properties')
      const width = properties && odfLengthToEmu(attr(properties, 'style:column-width'))
      if (width != null && width > 0) def.table = { width }
    } else if (family === 'table-cell') {
      const properties = firstChild(node, 'style:table-cell-properties')
      if (!properties) return
      const background = attr(properties, 'fo:background-color')
      const fill = odfColorToHex(background)
      const vertical = attr(properties, 'style:vertical-align')
      def.table = {}
      if (fill || background === 'transparent') def.table.fill = fill
      if (vertical)
        def.table.vertical =
          vertical === 'middle' ? 'center' : vertical === 'bottom' ? 'bottom' : null
      const borders: Partial<Record<CellSide, CellBorder | null>> = {}
      const padding: Partial<Record<CellSide, number>> = {}
      for (const side of CELL_SIDES) {
        const border = attr(properties, `fo:border-${side}`) ?? attr(properties, 'fo:border')
        if (border !== undefined) borders[side] = odfBorder(border)
        const pad = odfLengthToEmu(
          attr(properties, `fo:padding-${side}`) ?? attr(properties, 'fo:padding'),
        )
        if (pad !== null && pad >= 0) padding[side] = emuToTwips(pad)
      }
      if (Object.keys(borders).length > 0) def.table.borders = borders
      if (Object.keys(padding).length > 0) def.table.padding = padding
    } else if (family === 'table') {
      const props = firstChild(node, 'style:table-properties')
      const align = props && attr(props, 'table:align')
      if (align) def.table = { align: align === 'center' || align === 'right' ? align : null }
    } else {
      Object.assign(def, this.readProps(node))
      const props = firstChild(node, 'style:text-properties')
      const size = props && attr(props, 'fo:font-size')
      const percent = size && /^(\d+(?:\.\d+)?)%$/.exec(size.trim())
      if (percent) def.fontSizePercent = Number(percent[1])
    }
  }

  /** the page style this style, or one it inherits from, asks for */
  masterPageName(name: string | undefined, family: string): string | undefined {
    const seen = new Set<StyleDef>()
    let def = name ? this.defs.get(`${family}:${name}`) : undefined
    while (def && !seen.has(def)) {
      if (def.masterPage) return def.masterPage
      seen.add(def)
      // the common parent first, as for the other inherited properties
      const key: string | undefined = def.parent && `${family}:${def.parent}`
      def = key ? (this.common.get(key) ?? this.defs.get(key)) : undefined
    }
    return undefined
  }

  columnWidthEmu(name: string | undefined): number | null {
    return this.resolve(name, ['table-column'], false).table?.width ?? null
  }

  cellFill(name: string | undefined): string | null {
    return this.resolve(name, ['table-cell'], false).table?.fill ?? null
  }

  tableAlign(name: string | undefined): 'center' | 'right' | null {
    return this.resolve(name, ['table'], false).table?.align ?? null
  }

  cellAlign(name: string | undefined): 'center' | 'bottom' | null {
    return this.resolve(name, ['table-cell'], false).table?.vertical ?? null
  }

  /** a table-cell style's four edges (`null`: none), resolved along its
   *  parents; null when no style in the chain says anything about borders */
  cellBorders(name: string | undefined): Record<CellSide, CellBorder | null> | null {
    return everySide(this.resolve(name, ['table-cell'], false).table?.borders, null)
  }

  /** a table-cell style's padding per edge in twips, resolved along its parents */
  cellPadding(name: string | undefined): Record<CellSide, number> | null {
    return everySide(this.resolve(name, ['table-cell'], false).table?.padding, 0)
  }

  private readProps(node: XNode): { text?: OdfTextProps; para?: OdfParaProps } {
    let text: OdfTextProps | undefined
    let para: OdfParaProps | undefined
    for (const child of nodeChildren(node)) {
      const childName = nodeName(child)
      if (childName === 'style:text-properties') text = this.readTextProps(child)
      else if (childName === 'style:paragraph-properties') para = this.readParaProps(child)
    }
    return { text, para }
  }

  private readTextProps(node: XNode): OdfTextProps | undefined {
    const a = nodeAttrs(node)
    const out: OdfTextProps = {}
    if (a['fo:font-weight'] === 'bold' || a['fo:font-weight'] === 'normal')
      out.bold = a['fo:font-weight'] === 'bold'
    else if (/^[1-9]00$/.test(a['fo:font-weight'] ?? ''))
      out.bold = Number(a['fo:font-weight']) >= 600
    if (['italic', 'oblique', 'normal'].includes(a['fo:font-style']))
      out.italic = a['fo:font-style'] !== 'normal'
    if (a['style:text-underline-type'] !== undefined) {
      out.underline = a['style:text-underline-type'] !== 'none'
    } else if (a['style:text-underline-style'] !== undefined) {
      out.underline = a['style:text-underline-style'] !== 'none'
    }
    const strike =
      a['style:text-line-through-type'] ??
      a['fo:text-line-through-type'] ??
      a['style:text-line-through-style']
    if (strike !== undefined) out.strike = strike !== 'none'
    const size = odfLengthToEmu(a['fo:font-size'])
    if (size !== null && size > 0) out.sizePt = Math.round(emuToPt(size) * 10) / 10
    const color = odfColorToHex(a['fo:color'])
    if (color) out.color = color
    const shading = odfColorToHex(a['fo:background-color'])
    if (shading) out.shading = shading
    else if (a['fo:background-color'] === 'transparent') out.shading = undefined
    const fontName = a['style:font-name']
    if (fontName) out.font = this.fonts.get(fontName) ?? fontName
    else if (a['fo:font-family']) out.font = a['fo:font-family'].replace(/^['"]|['"]$/g, '')
    const position = a['style:text-position']
    if (position) {
      if (/^super/i.test(position.trim())) out.vertAlign = 'superscript'
      else if (/^sub/i.test(position.trim())) out.vertAlign = 'subscript'
      else if (/^0%(?:\s|$)/.test(position.trim())) out.vertAlign = undefined
    }
    const transform = a['style:text-transform'] ?? a['fo:text-transform']
    if (transform === 'uppercase') out.caps = 'all'
    else if (transform === 'lowercase') out.caps = undefined
    else if (transform === 'capitalize') out.caps = undefined
    if (transform === 'none') out.resetUppercase = true
    if (a['fo:font-variant'] === 'normal') out.resetSmallCaps = true
    if (a['fo:font-variant'] === 'small-caps') out.caps = 'small'
    const letter = odfLengthToEmu(a['fo:letter-spacing'])
    // 0 is kept: an explicit reset inside a spaced span has to override it
    if (letter !== null) out.letterSpacingTw = emuToTwips(letter)
    const scale = textScalePercent(a['style:text-scale'])
    if (scale !== undefined) out.scalePct = scale
    return Object.keys(out).length > 0 ? out : undefined
  }

  private readParaProps(node: XNode): OdfParaProps | undefined {
    const a = nodeAttrs(node)
    const out: OdfParaProps = {}
    const align = a['fo:text-align']
    if (align === 'start' || align === 'left') out.align = 'left'
    else if (align === 'center') out.align = 'center'
    else if (align === 'end' || align === 'right') out.align = 'right'
    else if (align === 'justify') out.align = 'justify'
    const before = odfLengthToEmu(a['fo:margin-top'] ?? a['fo:margin'])
    if (before !== null) out.spaceBeforeTw = emuToTwips(before)
    const after = odfLengthToEmu(a['fo:margin-bottom'] ?? a['fo:margin'])
    if (after !== null) out.spaceAfterTw = emuToTwips(after)
    const lineHeight = a['fo:line-height']
    if (lineHeight) {
      const percent = /^(\d+(?:\.\d+)?)%$/.exec(lineHeight.trim())
      if (percent) {
        const multiple = Number(percent[1]) / 100
        // 1000% is already beyond what a consumer honors; anything larger is
        // malformed input and would render as exponent notation in w:line
        if (multiple > 0 && multiple <= 10) {
          out.lineSpacing = multiple
          out.lineExactTw = undefined
        }
      } else {
        const fixed = odfLengthToEmu(lineHeight)
        if (fixed !== null) {
          out.lineExactTw = emuToTwips(fixed)
          out.lineSpacing = undefined
        }
      }
    }
    const atLeast = odfLengthToEmu(a['style:line-height-at-least'])
    if (atLeast !== null) out.lineAtLeastTw = emuToTwips(atLeast)
    const exact = odfLengthToEmu(a['style:line-spacing'])
    if (exact !== null) out.lineExactTw = emuToTwips(exact)
    if (lineHeight?.trim() === 'normal') {
      out.lineSpacing = 1
      out.lineExactTw = undefined
      out.lineAtLeastTw = undefined
    }
    const left = odfLengthToEmu(a['fo:margin-left'] ?? a['fo:margin'])
    if (left !== null) out.indentLeftTw = emuToTwips(left)
    const right = odfLengthToEmu(a['fo:margin-right'] ?? a['fo:margin'])
    if (right !== null) out.indentRightTw = emuToTwips(right)
    const first = odfLengthToEmu(a['fo:text-indent'])
    if (first !== null) out.indentFirstLineTw = emuToTwips(first)
    if (a['fo:break-before'] === 'page' || a['fo:break-before'] === 'auto')
      out.pageBreakBefore = a['fo:break-before'] === 'page'
    const background = odfColorToHex(a['fo:background-color'])
    if (background) out.background = background
    else if (a['fo:background-color'] === 'transparent') out.background = undefined
    // ODF spells both as auto/always; "auto" is the default, so it only has to
    // cancel a value an ancestor style set
    const contextual = a['style:contextual-spacing'] ?? a['loext:contextual-spacing']
    if (contextual === 'true' || contextual === 'false')
      out.contextualSpacing = contextual === 'true'
    const lines = [a['fo:widows'], a['fo:orphans']].filter((v) => v !== undefined).map(Number)
    if (lines.length > 0 && lines.every(Number.isFinite))
      out.widowControl = lines.some((n) => n >= 2)
    const keepNext = a['fo:keep-with-next']
    if (keepNext !== undefined) out.keepNext = keepNext === 'always'
    const keepTogether = a['fo:keep-together']
    if (keepTogether !== undefined) out.keepLines = keepTogether === 'always'
    return Object.keys(out).length > 0 ? out : undefined
  }

  private addListStyle(node: XNode): void {
    const name = attr(node, 'style:name')
    if (!name) return
    const levels = new Map<number, OdfListLevel>()
    for (const child of nodeChildren(node)) {
      const childName = nodeName(child)
      const level = Number(attr(child, 'text:level'))
      if (!Number.isInteger(level) || level < 1 || level > 10) continue
      if (childName === 'text:list-level-style-bullet') {
        levels.set(level, {
          kind: 'bullet',
          bulletChar: attr(child, 'text:bullet-char') ?? attr(child, 'style:bullet-char') ?? '•',
          ...listLevelIndent(child),
        })
      } else if (
        childName === 'text:list-level-style-number' ||
        childName === 'text:list-level-style-roman'
      ) {
        const start = Number(attr(child, 'text:start-value') ?? '1')
        levels.set(level, {
          kind: 'ordered',
          ...(Number.isSafeInteger(start) && start >= 0 ? { start } : {}),
          numFormat: attr(child, 'style:num-format') ?? '1',
          numPrefix: attr(child, 'style:num-prefix'),
          numSuffix: attr(child, 'style:num-suffix'),
          ...listLevelIndent(child),
        })
      }
    }
    // lists defined without level entries still name a style; give them the
    // default bullet shape so the structure survives
    this.lists.set(name, levels)
  }

  /** text/paragraph props for a style name, resolved along the parent chain. */
  textProps(
    styleName: string | undefined,
    families: readonly string[],
    includeDefaults = true,
  ): OdfTextProps | null {
    const props = this.resolve(styleName, families, includeDefaults).text
    return props ? { ...props } : null
  }

  paraProps(styleName: string | undefined, families: readonly string[]): OdfParaProps | null {
    const props = this.resolve(styleName, families).para
    return props ? { ...props } : null
  }

  private resolve(
    styleName: string | undefined,
    families: readonly string[],
    includeDefaults = true,
  ): StyleProps {
    const base = includeDefaults ? this.defaults : {}
    if (!styleName) return base
    let first: StyleDef | undefined
    for (const family of families) {
      first = this.defs.get(`${family}:${styleName}`)
      if (first) break
    }
    if (!first) return base
    const cache = includeDefaults ? this.resolved : this.explicit
    const known = cache.get(first)
    if (known) return known
    const chain = new Set<StyleDef>()
    let current: StyleDef | undefined = first
    while (current && !chain.has(current)) {
      chain.add(current)
      // ODF parents are common styles of the same family. Some producers
      // supply only automatic definitions: use those when the common parent is absent.
      const key: string | undefined = current.parent && `${current.family}:${current.parent}`
      current = key ? (this.common.get(key) ?? this.defs.get(key)) : undefined
    }
    const result: StyleProps = { ...base }
    for (const def of [...chain].reverse()) {
      const inheritedSize = result.text?.sizePt
      if (def.text) result.text = mergeTextProps(result.text ?? {}, def.text)
      if (def.fontSizePercent !== undefined && inheritedSize !== undefined) {
        const size = (inheritedSize * def.fontSizePercent) / 100
        if (size > 0 && odfLengthToEmu(`${size}pt`) !== null)
          result.text = { ...result.text, sizePt: size }
      }
      if (def.para) result.para = { ...result.para, ...def.para }
      if (def.table) {
        const inherited = result.table
        result.table = { ...inherited, ...def.table }
        if (def.table.borders)
          result.table.borders = { ...inherited?.borders, ...def.table.borders }
        if (def.table.padding)
          result.table.padding = { ...inherited?.padding, ...def.table.padding }
      }
    }
    cache.set(first, result)
    return result
  }

  /** Levels of a `text:list-style`; null when the style is unknown. */
  listLevels(styleName: string | undefined): Map<number, OdfListLevel> | null {
    if (!styleName) return null
    return this.lists.get(styleName) ?? null
  }

  /** Page geometry of the first master page: width/height/margins in twips. */
  pageSetup(stylesRoots: XNode[] | null): {
    widthTw: number
    heightTw: number
    marginTopTw: number
    marginRightTw: number
    marginBottomTw: number
    marginLeftTw: number
  } | null {
    const properties = this.pageLayoutProperties(stylesRoots)
    if (!properties) return null
    const a = nodeAttrs(properties)
    const width = odfLengthToEmu(a['fo:page-width'])
    const height = odfLengthToEmu(a['fo:page-height'])
    if (width === null || height === null || width <= 0 || height <= 0) return null
    const margin = (key: string, fallback: string | undefined): number => {
      const value = odfLengthToEmu(a[key] ?? fallback)
      return value === null ? 0 : emuToTwips(Math.max(0, value))
    }
    return {
      widthTw: emuToTwips(width),
      heightTw: emuToTwips(height),
      marginTopTw: margin('fo:margin-top', a['fo:margin']),
      marginRightTw: margin('fo:margin-right', a['fo:margin']),
      marginBottomTw: margin('fo:margin-bottom', a['fo:margin']),
      marginLeftTw: margin('fo:margin-left', a['fo:margin']),
    }
  }

  /** Page size of the first master page in EMU — the deck's slide size. */
  pageSizeEmu(stylesRoots: XNode[] | null): { widthEmu: number; heightEmu: number } | null {
    const properties = this.pageLayoutProperties(stylesRoots)
    if (!properties) return null
    const a = nodeAttrs(properties)
    const width = odfLengthToEmu(a['fo:page-width'])
    const height = odfLengthToEmu(a['fo:page-height'])
    if (width === null || height === null || width <= 0 || height <= 0) return null
    return { widthEmu: width, heightEmu: height }
  }

  private pageLayoutProperties(stylesRoots: XNode[] | null): XNode | null {
    if (!stylesRoots) return null
    let layoutName: string | null = null
    const walk = (node: XNode): void => {
      if (layoutName) return
      if (nodeName(node) === 'style:master-page') {
        layoutName = attr(node, 'style:page-layout-name') ?? null
        return
      }
      for (const child of nodeChildren(node)) walk(child)
    }
    for (const root of stylesRoots) walk(root)
    if (!layoutName) return null
    let properties: XNode | null = null
    const findLayout = (node: XNode): void => {
      if (properties) return
      if (nodeName(node) === 'style:page-layout' && attr(node, 'style:name') === layoutName) {
        properties = firstChild(node, 'style:page-layout-properties')
        return
      }
      for (const child of nodeChildren(node)) findLayout(child)
    }
    for (const root of stylesRoots) findLayout(root)
    return properties
  }
}

function everySide<T>(
  stated: Partial<Record<CellSide, T>> | undefined,
  unset: T,
): Record<CellSide, T> | null {
  if (!stated) return null
  const sides = {} as Record<CellSide, T>
  for (const side of CELL_SIDES) sides[side] = side in stated ? (stated[side] as T) : unset
  return sides
}

export function mergeTextProps(base: OdfTextProps, override: OdfTextProps): OdfTextProps {
  const out = { ...base, ...override }
  if (
    override.caps === undefined &&
    ((override.resetUppercase && base.caps === 'all') ||
      (override.resetSmallCaps && base.caps === 'small'))
  )
    out.caps = undefined
  return out
}

/** label-alignment indents of a list level (space-before + min-label-width). */
function listLevelIndent(node: XNode): { indentLeftTw?: number; hangingTw?: number } {
  const properties = firstChild(node, 'style:list-level-properties')
  if (!properties) return {}
  const alignment = firstChild(properties, 'style:list-level-label-alignment')
  if (
    attr(properties, 'text:list-level-position-and-space-mode') === 'label-alignment' &&
    alignment
  ) {
    const left = odfLengthToEmu(attr(alignment, 'fo:margin-left'))
    const first = odfLengthToEmu(attr(alignment, 'fo:text-indent'))
    return {
      ...(left !== null ? { indentLeftTw: emuToTwips(left) } : {}),
      ...(first !== null && first <= 0 ? { hangingTw: emuToTwips(-first) } : {}),
    }
  }
  const a = nodeAttrs(properties)
  const spaceBefore = odfLengthToEmu(a['text:space-before'])
  const minWidth = odfLengthToEmu(a['text:min-label-width'])
  const indent = a['fo:text-indent']
  const out: { indentLeftTw?: number; hangingTw?: number } = {}
  if (spaceBefore !== null || minWidth !== null) {
    const left = (spaceBefore ?? 0) + (minWidth ?? 0)
    out.indentLeftTw = emuToTwips(left)
  }
  if (minWidth !== null) out.hangingTw = emuToTwips(minWidth)
  if (indent !== undefined) {
    const value = odfLengthToEmu(indent)
    // ODF expresses the hanging as a negative first-line indent
    if (value !== null && value < 0) out.hangingTw = emuToTwips(-value)
  }
  return out
}

/**
 * `style:text-scale` is a percentage of the character width (20.417 in ODF's
 * vocabulary); docx spells the same thing as `w:w` in 1..600, so wider values
 * clamp there instead of writing a value no consumer accepts.
 */
function textScalePercent(text: string | undefined): number | undefined {
  if (!text) return undefined
  const match = /^(\d+(?:\.\d+)?)%?$/.exec(text.trim())
  if (!match) return undefined
  const value = Math.round(Number(match[1]))
  if (!Number.isFinite(value) || value < 1) return undefined
  return Math.min(value, 600)
}
