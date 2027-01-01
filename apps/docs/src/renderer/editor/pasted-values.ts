/**
 * What a pasted element may decide. Anything on the clipboard can be written by
 * another page, and a save writes many attributes into the .docx as they are.
 */

/**
 * Model attributes: none is read from an element attribute of its name, which is
 * what TipTap does for a spec without `parseHTML`. A spec with its own keeps it,
 * and a parse rule's `getAttrs` still decides what it returns.
 */
export function modelAttrs<T extends object>(attrs: T): T {
  return Object.fromEntries(
    Object.entries(attrs).map(([name, spec]) => [
      name,
      { parseHTML: () => null, ...(spec as object) },
    ]),
  ) as T
}

/** the `align` HTML itself declares */
export function htmlAlign(el: HTMLElement): string | null {
  const align = el.getAttribute('align')?.toLowerCase() ?? ''
  return ['left', 'center', 'right', 'justify'].includes(align) ? align : null
}

const HTML_VALIGN = new Map([
  ['top', 'top'],
  ['middle', 'center'],
  ['bottom', 'bottom'],
])

export const htmlVAlign = (el: HTMLElement): string | null =>
  HTML_VALIGN.get(el.getAttribute('valign')?.toLowerCase() ?? '') ?? null

export const htmlSpan = (name: 'colspan' | 'rowspan') => (el: HTMLElement) => {
  const span = Number(el.getAttribute(name))
  return Number.isInteger(span) && span >= 1 ? span : null
}

const MARKUP = /[<>&"]/

/** a clipboard formatting value (JSON strings read through) with no markup in it: a save writes many between quotes as they are */
export function holdsNoMarkup(value: unknown): boolean {
  if (typeof value === 'string') {
    if (!MARKUP.test(value)) return true
    if (!/^\s*[[{]/.test(value)) return false
    try {
      return holdsNoMarkup(JSON.parse(value))
    } catch {
      return false
    }
  }
  if (Array.isArray(value)) return value.every(holdsNoMarkup)
  if (typeof value === 'object' && value !== null)
    return Object.entries(value).every(([key, held]) => !MARKUP.test(key) && holdsNoMarkup(held))
  return true
}

const FONT_KEYS = new Set(['font', 'fontAscii', 'eastAsiaFont', 'csFont', 'emptyRunFont'])

/** a face name may hold `&`, which every writer of one escapes */
export const isFontName = (value: unknown): boolean =>
  typeof value === 'string' && !/[<>"]/.test(value)

export function isPlainValue(key: string, value: unknown): boolean {
  // any text may name a style (`R&D`): every writer of one escapes it
  if (key === 'styleId') return true
  return FONT_KEYS.has(key) ? isFontName(value) : holdsNoMarkup(value)
}
