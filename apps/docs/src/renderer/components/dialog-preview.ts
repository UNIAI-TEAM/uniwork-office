import type { CSSProperties } from 'react'

const finite = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

/* ---- Paragraph, Style ---- */

/** the sample is set smaller than the page: 11pt text comes out at 10px */
const PX_PER_PT = 0.9
/** room a line takes over its font size when single-spaced */
const LEADING = 1.4
const MAX_LINE_PX = 36
/** a wider gap would push the paragraph out of its short sheet */
const MAX_SPACE_PX = 20
/** percent of the text width: how far a negative indent reaches, and what a line keeps at least */
const REACH = 4
const MIN_LINE = 15
/** the paragraph above ends in its second line, the one below fills the sheet;
 *  a wide character counts one, any other half */
export const NEIGHBOUR_LENGTH = { above: 115, below: 520 }
const UNSPACED = /[\u3040-\u30ff\u4e00-\u9fff]/

export interface ParagraphSample {
  /** visual, as the dialog lists it */
  align: 'left' | 'center' | 'right' | 'justify' | null
  rtl?: boolean
  /** twips; left and right are the start and end sides, as w:ind reads them */
  indentLeft?: number
  indentRight?: number
  /** twips, negative when hanging */
  firstLine?: number
  /** points */
  sizePt: number | null
  spaceBefore: number | null
  spaceAfter: number | null
  lineSpacing: number | null
  lineRule?: 'exact' | 'atLeast' | null
  lineRawTwips?: number | null
  /** twips */
  pageWidth?: number
}

/** a phrase repeated as Word fills its sample, until it is `length` wide */
export function repeatPhrase(phrase: string, length: number): string {
  const wide = UNSPACED.test(phrase)
  const one = wide ? phrase.length : (phrase.length + 1) / 2
  return Array(Math.max(1, Math.ceil(length / Math.max(1, one))))
    .fill(phrase)
    .join(wide ? '' : ' ')
}

/** the paragraph's settings on the scale of the sheet; indents are shares of the text width */
export function paragraphSampleStyle(p: ParagraphSample): CSSProperties {
  const fontSize = clamp((finite(p.sizePt) || 11) * PX_PER_PT, 7, 24)
  const single = fontSize * LEADING
  const exact = (finite(p.lineRawTwips) / 20) * PX_PER_PT
  const line =
    p.lineRule === 'exact'
      ? exact
      : p.lineRule === 'atLeast'
        ? Math.max(exact, single)
        : (finite(p.lineSpacing) || 1) * single
  const share = 100 / Math.max(1440, (finite(p.pageWidth) || 12240) - 2880)
  const start = clamp(finite(p.indentLeft) * share, -REACH, 100 - MIN_LINE)
  const end = clamp(finite(p.indentRight) * share, -REACH, 100 - MIN_LINE - start)
  const first = clamp(finite(p.firstLine) * share, -REACH - start, 100 - start - end - MIN_LINE)
  const space = (pt: number | null) => clamp(finite(pt) * PX_PER_PT, 0, MAX_SPACE_PX)
  return {
    fontSize,
    lineHeight: `${clamp(line, 5, MAX_LINE_PX)}px`,
    textAlign: p.align ?? undefined,
    textIndent: `${first}%`,
    marginInlineStart: `${start}%`,
    marginInlineEnd: `${end}%`,
    marginTop: space(p.spaceBefore),
    marginBottom: space(p.spaceAfter),
  }
}

/* ---- Document, Columns, Page Numbers ---- */
