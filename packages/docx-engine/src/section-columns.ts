import type { SectionSettings } from './types'
import { readXmlAttribute } from './xml-attributes'
import { xmlTagEnd } from './xml-boundaries'

// A cols declaration holds only empty w:col elements. Keep the original strings
// so width edits don't discard producer attributes, paired tags, or an unused final gap.
export const COLS_ELEMENT =
  /<w:cols(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*(?:\/>|>[\s\S]*?<\/w:cols>)/
const COL = /<w:col(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*(?:\/>|>\s*<\/w:col>)/g
const attr = (xml: string, name: string) => readXmlAttribute(xml, 'w:' + name)
function twips(xml: string, name: string): number | null {
  const raw = attr(xml, name)
  return raw && /^\d+(?:\.\d+)?$/.test(raw) ? Math.round(Number(raw)) : null
}
function flag(xml: string, name: string): boolean | undefined {
  const raw = attr(xml, name)
  if (raw === '1' || raw === 'true' || raw === 'on') return true
  if (raw === '0' || raw === 'false' || raw === 'off') return false
  return undefined
}

export function columnSettings(cols: string) {
  const children = flag(cols, 'equalWidth') === false ? (cols.match(COL) ?? []) : []
  const widths = children.map((c) => twips(c, 'w') ?? 0)
  const sep = flag(cols, 'sep')
  return {
    columns: children.length || twips(cols, 'num') || 1,
    colSpace: twips(cols, 'space') ?? 720,
    ...(widths.length >= 2 && widths.every((w) => w > 0)
      ? {
          colWidths: widths,
          colSpaces: children.slice(0, -1).map((c) => twips(c, 'space')),
        }
      : {}),
    ...(sep !== undefined ? { colSep: sep } : {}),
  }
}

/** Set/remove one attribute of the opening tag, leaving every other byte alone. */
function setAttr(xml: string, name: string, value: number | null): string {
  const end = xmlTagEnd(xml, 0)
  let found = false
  let tag = xml
    .slice(0, end)
    .replace(/(\s+)([^\s=/<>"']+)(\s*=\s*)(["'])(.*?)\4/gs, (all, space, key, eq, quote) => {
      if (key !== 'w:' + name) return all
      found = true
      return value === null ? '' : space + key + eq + quote + value + quote
    })
  if (!found && value !== null) tag = tag.replace(/\/?>$/, ' w:' + name + '="' + value + '"$&')
  return tag + xml.slice(end)
}

export function editColumns(original: string, s: SectionSettings): string {
  if (!original && s.columns <= 1 && s.colSep === undefined) return ''
  const count = s.columns
  const old = columnSettings(original)
  let cols = original || '<w:cols/>'
  if (count !== old.columns) cols = setAttr(cols, 'num', count > 1 ? count : null)
  // Retain absent defaults in a loaded section; use the legacy defaults for new layouts.
  const gaps = s.colSpaces?.length === count - 1 ? s.colSpaces : undefined
  const requestedWidths = s.colWidths ?? (gaps ? old.colWidths : undefined)
  const widths = count > 1 && requestedWidths?.length === count ? requestedWidths : undefined
  const space = s.colSpace ?? (original ? old.colSpace : widths ? 720 : 425)
  if ((!original && count > 1) || (s.colSpace !== undefined && s.colSpace !== old.colSpace))
    cols = setAttr(cols, 'space', space)
  if (s.colSep !== undefined && s.colSep !== old.colSep)
    cols = setAttr(cols, 'sep', s.colSep ? 1 : 0)

  const children = cols.match(COL) ?? []
  if (widths) {
    if (flag(cols, 'equalWidth') !== false) cols = setAttr(cols, 'equalWidth', 0)
    const column = (child: string, i: number) => {
      const width = widths[i]!
      let next = twips(child, 'w') === width ? child : setAttr(child, 'w', width)
      if (i < count - 1) {
        const gap = gaps ? gaps[i]! : !children[i] ? space : undefined
        if (gap !== undefined && twips(next, 'space') !== gap) next = setAttr(next, 'space', gap)
      }
      return next
    }
    let i = 0
    cols = cols.replace(COL, (child) => (i < count ? column(child, i++) : ''))
    if (i < count) {
      if (cols.endsWith('/>')) cols = cols.slice(0, -2) + '></w:cols>'
      let added = ''
      for (; i < count; i++) added += column('<w:col/>', i)
      cols = cols.replace('</w:cols>', added + '</w:cols>')
    }
  } else if (count !== old.columns) {
    cols = cols.replace(COL, '')
    if (flag(cols, 'equalWidth') === false) cols = setAttr(cols, 'equalWidth', null)
  }
  // Fractional converter inputs must save as schema-valid integer twips.
  return cols.replace(/<w:cols?(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>/g, (tag) => {
    for (const key of ['num', 'w', 'space']) {
      const raw = attr(tag, key)
      if (raw && /^\d+\.\d+$/.test(raw)) tag = setAttr(tag, key, Math.round(Number(raw)))
    }
    return tag
  })
}
