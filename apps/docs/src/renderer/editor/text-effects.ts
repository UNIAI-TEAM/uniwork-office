import type { TextEffect, TextFill, TextGlow, TextReflection } from '@genoffice/docx-engine'
import { textHasCjk } from '../line-metrics'

const TEXT_EFFECTS: ReadonlySet<string> = new Set(['outline', 'emboss', 'imprint', 'shadow'])

export function parseTextEffectAttr(raw: unknown): TextEffect | undefined {
  return typeof raw === 'string' && TEXT_EFFECTS.has(raw) ? (raw as TextEffect) : undefined
}

/** Word draws embossed/engraved glyphs in the paper colour: only the offset shadow shows */
export function paperColorEffect(effect: TextEffect | undefined): boolean {
  return effect === 'emboss' || effect === 'imprint'
}

export function textEffectDecls(effect: TextEffect): string[] {
  switch (effect) {
    case 'outline':
      return ['-webkit-text-stroke:0.5px currentColor', '-webkit-text-fill-color:transparent']
    case 'emboss':
      return ['color:var(--docs-paper)', 'text-shadow:1px 1px 0 var(--docs-paper-ink-mid)']
    case 'imprint':
      return ['color:var(--docs-paper)', 'text-shadow:-1px -1px 0 var(--docs-paper-ink-mid)']
    case 'shadow':
      return ['text-shadow:1px 1px 0 var(--docs-paper-ink-soft)']
  }
}

function cssColor(hex: string, alpha: number | undefined): string {
  const n = parseInt(hex, 16)
  return alpha !== undefined && alpha < 1
    ? `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
    : `#${hex}`
}

/** two blur layers: one Gaussian alone fades far below Word's dense halo */
export function glowDecl(glow: TextGlow): string {
  if (!(glow.radiusPt > 0)) return ''
  const c = cssColor(glow.color, glow.alpha)
  return `text-shadow:0 0 ${glow.radiusPt / 2}pt ${c},0 0 ${glow.radiusPt}pt ${c}`
}

export function doubleStrikeDecl(): string {
  return 'text-decoration:line-through double'
}

export function parseGlowAttr(raw: string): TextGlow | undefined {
  try {
    const g = JSON.parse(raw) as Partial<TextGlow>
    if (typeof g.color !== 'string' || typeof g.radiusPt !== 'number') return undefined
    return {
      color: g.color,
      radiusPt: g.radiusPt,
      ...(g.alpha !== undefined ? { alpha: g.alpha } : {}),
    }
  } catch {
    return undefined
  }
}

/**
 * w:position moves the run's box with its glyphs, so the line is the tallest
 * raised top plus the lowest lowered bottom (Word probe 2026-12-24). A
 * paragraph shifted as a whole keeps its pitch: its runs are measured from
 * --doc-pos-base, the shift most of its ink carries. `flat` moves the glyphs
 * alone, for a run whose vertical-align is taken (super / subscript).
 */
export function positionDecl(halfPoints: number, flat = false): string {
  const pt = halfPoints / 2
  return flat
    ? `--doc-pos:${pt}pt;position:relative;top:calc(var(--doc-pos-base,0pt) - ${pt}pt)`
    : `--doc-pos:${pt}pt;vertical-align:calc(${pt}pt - var(--doc-pos-base,0pt))`
}

/** w:w on a whitespace-free run: {s: scale factor, gapEm: estimated width change in em} */
export interface CharScaleX {
  s: number
  gapEm: number
}

/** East Asian text breaks between any two glyphs; one box that long overflows the line or strands the run */
const SCALE_X_MAX_BREAKABLE_CHARS = 8

/** the inline-block cannot wrap: only a run short of break opportunities takes it */
export function charScaleXFits(text: string): boolean {
  if (/\s/.test(text)) return false
  return [...text].length <= SCALE_X_MAX_BREAKABLE_CHARS || !textHasCjk(text)
}

export function charScaleXAttr(text: string, scalePct: number, perCharEm: number): string {
  const chars = [...text].length
  return JSON.stringify({
    s: scalePct / 100,
    gapEm: Math.round(perCharEm * chars * 1000) / 1000,
  })
}

/** glyphs compress like Word; the negative margin hands the saved width back to the line.
 *  text-indent:0 — the block would inherit a hanging indent and shrink-to-fit
 *  to zero width, piling every glyph onto one spot */
export function charScaleXDecls(json: string): string[] {
  let v: Partial<CharScaleX>
  try {
    v = JSON.parse(json) as Partial<CharScaleX>
  } catch {
    return []
  }
  if (typeof v.s !== 'number' || typeof v.gapEm !== 'number' || !(v.s > 0)) return []
  return [
    'display:inline-block',
    `transform:scaleX(${v.s})`,
    'transform-origin:0 50%',
    `margin-right:${v.gapEm}em`,
    'text-indent:0',
  ]
}

/** text-align for a paragraph w:jc; distribute spreads every line, the last one included */
export function textAlignDecl(align: string): string {
  return align === 'distribute'
    ? 'text-align:justify;text-align-last:justify;text-justify:distribute'
    : `text-align:${align}`
}

/** a gradient fill as a CSS image; OOXML turns clockwise from pointing right, CSS from pointing up */
export function textFillGradientCss(fill: Extract<TextFill, { kind: 'gradient' }>): string {
  const stops = fill.stops
    .map((stop) => `${cssColor(stop.color, stop.alpha)} ${Math.round(stop.pos * 1000) / 10}%`)
    .join(',')
  // one stop is one colour: CSS wants two to draw anything
  const list = fill.stops.length === 1 ? `${stops},${stops}` : stops
  if (!fill.path)
    return `linear-gradient(${Math.round((fill.angleDeg + 90) * 100) / 100}deg,${list})`
  // a rectangular or a path gradient is drawn as an ellipse: CSS has neither
  const shape = fill.path === 'circle' ? 'circle' : 'ellipse'
  const rect = fill.fillToRect
  const at = (near: number, far: number) => Math.round((near + 100000 - far) / 20) / 100
  const x = rect ? at(rect.l, rect.r) : 50
  const y = rect ? at(rect.t, rect.b) : 50
  return x === 50 && y === 50
    ? `radial-gradient(${shape},${list})`
    : `radial-gradient(${shape} at ${x}% ${y}%,${list})`
}

/**
 * The mirror image under the text. The mask is laid over the text's own box
 * before it is flipped, so its opaque end is the edge that touches the text.
 * The blur is not drawn.
 */
export function reflectionDecl(reflection: TextReflection): string {
  const clear = Math.round((1 - reflection.endPos) * 100)
  return (
    `-webkit-box-reflect:below ${reflection.distPt}pt ` +
    `linear-gradient(transparent ${clear}%,rgba(0,0,0,${reflection.startAlpha}))`
  )
}

export function parseReflectionAttr(raw: string): TextReflection | undefined {
  try {
    const r = JSON.parse(raw) as Partial<TextReflection>
    if (typeof r.startAlpha !== 'number' || typeof r.endPos !== 'number') return undefined
    return {
      startAlpha: r.startAlpha,
      endPos: r.endPos,
      ...(typeof r.endAlpha === 'number' ? { endAlpha: r.endAlpha } : {}),
      blurPt: typeof r.blurPt === 'number' ? r.blurPt : 0,
      distPt: typeof r.distPt === 'number' ? r.distPt : 0,
    }
  } catch {
    return undefined
  }
}
