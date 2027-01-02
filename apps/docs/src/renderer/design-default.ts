import {
  customStyleSetUpserts,
  parseDocx,
  readDocxStylesXml,
  readSectionSettings,
  saveDocx,
} from '@genoffice/docx-engine'
import { defaultParagraphStyleId } from './style-gallery'
import { marginsFitPage } from './components/MarginDialog'
import type {
  DrawingGrid,
  SectionSettings,
  StyleParaProps,
  ThemeColors,
  ThemeFonts,
  ThemeFormat,
} from '@genoffice/docx-engine'

/** Format > Document > Default…: the page setup new blank documents start with */
export interface PageDefault {
  /** margins as the layout uses them (the gutter folded in), twips */
  section: Pick<
    SectionSettings,
    | 'marginTop'
    | 'marginRight'
    | 'marginBottom'
    | 'marginLeft'
    | 'headerDist'
    | 'footerDist'
    | 'gutter'
    | 'gutterAtTop'
    | 'vAlign'
    | 'columns'
  >
  mirror: boolean
  titlePg: boolean
  evenOdd: boolean
}

/** Format > Font > Default…: the font the default paragraph style of new blank documents carries */
export interface FontDefault {
  latin?: string
  eastAsia?: string
  sizeHalfPoints?: number
  bold?: boolean
  italic?: boolean
  /** hex without '#' */
  color?: string
}

/** Design > Set as Default: the look new blank documents start with */
export interface DesignDefault {
  fonts?: ThemeFonts
  colors?: ThemeColors
  /** the theme's name and format scheme, when the look came from a whole theme */
  format?: ThemeFormat
  /** the document's styles as a style set: the w:style elements new documents take */
  styles?: string
  /** the default paragraph style's spacing */
  spacing?: { beforeTwips?: number; afterTwips: number; line: number }
  page?: PageDefault
  font?: FontDefault
  /** Paragraph > Set as Default: what the default paragraph style of new blank documents takes */
  paragraph?: StyleParaProps
  /** Drawing Grid > Default…: the grid new blank documents carry */
  drawingGrid?: DrawingGrid
}

const KEY = 'uniwork.docs.designDefault'
const LEGACY_FONT_KEY = 'uniwork.docs.fontDefault'

function cleanFont(value: unknown): FontDefault | null {
  if (!value || typeof value !== 'object') return null
  const font = value as FontDefault
  return {
    ...(typeof font.latin === 'string' && font.latin ? { latin: font.latin } : {}),
    ...(typeof font.eastAsia === 'string' && font.eastAsia ? { eastAsia: font.eastAsia } : {}),
    ...(typeof font.sizeHalfPoints === 'number' &&
    Number.isFinite(font.sizeHalfPoints) &&
    font.sizeHalfPoints > 0 &&
    font.sizeHalfPoints <= 3276
      ? { sizeHalfPoints: Math.round(font.sizeHalfPoints) }
      : {}),
    ...(typeof font.bold === 'boolean' ? { bold: font.bold } : {}),
    ...(typeof font.italic === 'boolean' ? { italic: font.italic } : {}),
    ...(typeof font.color === 'string' && /^[0-9a-f]{6}$/i.test(font.color)
      ? { color: font.color }
      : {}),
  }
}

export function loadDesignDefault(): DesignDefault | null {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as DesignDefault
    const font = cleanFont(JSON.parse(localStorage.getItem(LEGACY_FONT_KEY) ?? 'null'))
    return font ? { font } : null
  } catch {
    return null
  }
}

function store(value: DesignDefault): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(value))
  } catch {
    /* storage unavailable: the default just does not stick */
  }
}

/** the look replaces the kept one; the kept page setup, font, paragraph and drawing grid stay */
export function saveDesignDefault(
  look: Omit<DesignDefault, 'page' | 'font' | 'paragraph' | 'drawingGrid'>,
): void {
  const kept = loadDesignDefault()
  store({
    ...look,
    ...(kept?.page ? { page: kept.page } : {}),
    ...(kept?.font ? { font: kept.font } : {}),
    ...(kept?.paragraph ? { paragraph: kept.paragraph } : {}),
    ...(kept?.drawingGrid ? { drawingGrid: kept.drawingGrid } : {}),
  })
}

/** the page setup replaces the kept one; the kept look stays */
export function savePageDefault(page: PageDefault): void {
  store({ ...loadDesignDefault(), page })
}

export function saveDrawingGridDefault(drawingGrid: DrawingGrid): void {
  store({ ...loadDesignDefault(), drawingGrid })
}

/** the font replaces the kept one; the kept look and page setup stay */
export function saveFontDefault(font: FontDefault): void {
  store({ ...loadDesignDefault(), font: cleanFont(font) ?? {} })
}

/**
 * Design > Set as Default: the blank document with the kept look written into
 * it, so a new document starts with that look and with nothing to save.
 */
export async function withDesignDefault(
  blank: Uint8Array,
  look: DesignDefault | null,
): Promise<Uint8Array> {
  if (
    !look?.format &&
    !look?.fonts &&
    !look?.colors &&
    !look?.spacing &&
    !look?.page &&
    !look?.font &&
    !look?.styles &&
    !look?.drawingGrid
  )
    return blank
  const parsed = await parseDocx(blank)
  const { page } = look
  // margins kept on another paper size may not leave room for text on this one
  const section = page && { ...readSectionSettings(parsed), ...page.section }
  const fits =
    !!section &&
    [section.marginTop, section.marginRight, section.marginBottom, section.marginLeft].every(
      (v) => Number.isFinite(v) && v >= 0,
    ) &&
    marginsFitPage(
      {
        top: section.marginTop,
        right: section.marginRight,
        bottom: section.marginBottom,
        left: section.marginLeft,
      },
      section.pageWidth,
      section.pageHeight,
    )
  const styleId = defaultParagraphStyleId(parsed.styles) ?? 'Normal'
  const untouched = parsed.blocks.flatMap((block) =>
    block.hidden || block.docxIndex === null
      ? []
      : [{ kind: 'original' as const, docxIndex: block.docxIndex }],
  )
  // the kept style set goes in first: the kept spacing and font are said on top of it
  const setUpserts = look.styles
    ? customStyleSetUpserts(look.styles, await readDocxStylesXml(blank))
    : []
  return saveDocx(parsed, untouched, {
    themeFonts: look.fonts,
    themeColors: look.colors,
    themeFormat: look.format,
    drawingGrid: look.drawingGrid,
    ...(page && section && fits
      ? {
          section,
          mirrorMargins: page.mirror || undefined,
          titlePg: page.titlePg || undefined,
          evenAndOddHeaders: page.evenOdd || undefined,
          gutterAtTop: page.section.gutterAtTop || undefined,
        }
      : {}),
    styleUpserts:
      look.spacing || look.font || setUpserts.length > 0
        ? [
            ...setUpserts,
            ...(look.spacing || look.font
              ? [
                  {
                    styleId,
                    ...(parsed.styles.has(styleId) ? {} : { builtIn: true }),
                    ...(look.spacing
                      ? {
                          pPr: {
                            spaceBeforeTwips: look.spacing.beforeTwips ?? 0,
                            spaceAfterTwips: look.spacing.afterTwips,
                            lineSpacing: look.spacing.line,
                          },
                        }
                      : {}),
                    ...(look.font
                      ? {
                          rPr: {
                            ...(look.font.latin ? { font: look.font.latin } : {}),
                            ...(look.font.eastAsia ? { eastAsiaFont: look.font.eastAsia } : {}),
                            ...(look.font.sizeHalfPoints
                              ? { sizeHalfPoints: look.font.sizeHalfPoints }
                              : {}),
                            ...(typeof look.font.bold === 'boolean'
                              ? { bold: look.font.bold }
                              : {}),
                            ...(typeof look.font.italic === 'boolean'
                              ? { italic: look.font.italic }
                              : {}),
                            ...(look.font.color ? { color: look.font.color } : {}),
                          },
                        }
                      : {}),
                  },
                ]
              : []),
          ]
        : undefined,
  })
}

/**
 * The settings are laid over the kept ones, so a later default for the spacing
 * keeps an earlier direction. A cleared value (null, left-to-right) drops out:
 * the blank document has nothing there to remove. A kept w:jc right was the end
 * side of the right-to-left default, and goes with that direction.
 */
export function mergeParagraphDefault(
  kept: StyleParaProps | undefined,
  next: StyleParaProps,
): StyleParaProps {
  const merged: Record<string, unknown> = { ...kept, ...next }
  if (kept?.bidi && next.bidi === false && next.align === undefined && kept.align === 'right')
    delete merged.align
  if (next.lineSpacing !== undefined) delete merged.lineFixed
  else if (next.lineFixed) delete merged.lineSpacing
  for (const [key, value] of Object.entries(merged))
    if (value == null || (key === 'bidi' && value === false)) delete merged[key]
  return merged as StyleParaProps
}

export function saveParagraphDefault(next: StyleParaProps): void {
  const kept = loadDesignDefault()
  const paragraph = mergeParagraphDefault(kept?.paragraph, next)
  const { paragraph: _dropped, ...rest } = kept ?? {}
  store(Object.keys(paragraph).length > 0 ? { ...rest, paragraph } : rest)
}
