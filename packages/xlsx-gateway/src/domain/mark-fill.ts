/// The fill that says a cell is withheld from the model. The sheet editor, the
/// attachment reader and the command line all ask here, so they agree on it.
export const MARK_FILL = '#E8E1F5'

/** Whether a fill is the one a withheld cell carries, in any form it is written in. */
export function isMarkFill(color: unknown): boolean {
  return typeof color === 'string' && normalizeHexColor(color) === MARK_FILL
}

/// Univer colors arrive as #RRGGBB, #RRGGBBAA, or rgb()/rgba() strings; this is
/// the plain 6-digit hex that color inputs accept.
export function normalizeHexColor(color: string | null | undefined): string | null {
  if (!color) return null
  const value = color.trim()
  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value)) {
    return value.slice(0, 7).toUpperCase()
  }
  const rgb = /^rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)/.exec(value)
  if (!rgb) return null
  const hex = rgb
    .slice(1, 4)
    .map((channel) => Math.min(255, Number(channel)).toString(16).padStart(2, '0'))
    .join('')
  return `#${hex}`.toUpperCase()
}
