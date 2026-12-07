import { opaqueMarkupEnd } from './xml-boundaries'

interface ElementSpan {
  name: string
  start: number
  openEnd: number
  end: number
}

// Consume quoted attributes as units; comments, CDATA and PIs are opaque even if they contain tags.
const markupTags = () => /<[!?]|<(\/?)([^\s/>]+)(?:[^"'<>]|"[^"]*"|'[^']*')*>/g

function* elementTags(xml: string, tags = markupTags()) {
  let tag: RegExpExecArray | null
  while ((tag = tags.exec(xml)) !== null) {
    if (tag[2] === undefined) {
      tags.lastIndex = opaqueMarkupEnd(xml, tag.index) ?? tags.lastIndex
    } else yield tag
  }
}

// Large table styles contain thousands of ordinary formatting tags. When only the direct
// children matter, advance past such a subtree if its first same-name tag is its close.
// Opaque markup or nesting falls back to the ordinary depth walk.
const subtreeEnds = new Map(
  ['w:style', 'w:tblStylePr', 'w:pPr', 'w:rPr', 'w:tblPr', 'w:latentStyles', 'w:docDefaults'].map(
    (name) => [name, new RegExp('<[!?]|<(/?)' + name + '(?=[\\s/>])', 'g')] as const,
  ),
)

/** Outermost matching elements. Offsets let edits keep intervening bytes, including comments. */
export function* styleElements(
  xml: string,
  names: RegExp,
  atDepth?: number,
): Generator<ElementSpan> {
  let depth = 0
  let pending: ElementSpan | undefined
  let pendingDepth = -1
  const tags = markupTags()
  for (const tag of elementTags(xml, tags)) {
    const start = tag.index
    const pos = start + tag[0].length
    if (tag[1] === '/') {
      depth--
      if (pending && depth === pendingDepth) {
        pending.end = pos
        yield pending
        pending = undefined
      }
      continue
    }
    const empty = xml[pos - 2] === '/'
    if (!pending && (atDepth === undefined || atDepth === depth)) {
      const name = tag[2]!
      const selected = names.test(name)
      const boundary = !empty && atDepth === depth ? subtreeEnds.get(name) : undefined
      if (boundary) {
        boundary.lastIndex = pos
        const next = boundary.exec(xml)
        if (next?.[1] === '/') {
          tags.lastIndex = xml.indexOf('>', boundary.lastIndex) + 1
          if (tags.lastIndex === 0) break
          if (selected) yield { name, start, openEnd: pos, end: tags.lastIndex }
          continue
        }
      }
      if (selected) {
        const span = { name, start, openEnd: pos, end: pos }
        if (empty) yield span
        else {
          pending = span
          pendingDepth = depth
        }
      }
    }
    if (!empty) depth++
  }
}

export function mapStyleElements(
  xml: string,
  names: RegExp,
  atDepth: number | undefined,
  edit: (name: string, head: string) => string | undefined,
): string {
  const parts: string[] = []
  let from = 0
  for (const { start, openEnd, end, name } of styleElements(xml, names, atDepth)) {
    const next = edit(name, xml.slice(start, openEnd))
    if (next === undefined) continue
    parts.push(xml.slice(from, start), next)
    from = end
  }
  return from ? parts.join('') + xml.slice(from) : xml
}

/** Strip only real attributes, never attribute-looking text inside a value or comment. */
export function portableStyleAttributes(xml: string): string {
  const parts: string[] = []
  let cursor = 0
  for (const tag of elementTags(xml)) {
    if (tag[1] === '/') continue
    const head = tag[0].replace(
      /\s+([^\s=/>]+)\s*=\s*(?:"[^"]*"|'[^']*')/g,
      (attr, name: string) =>
        (name === 'w:default' && tag.index === 0) ||
        (name.includes(':') && !name.startsWith('w:') && !name.startsWith('w14:'))
          ? ''
          : attr,
    )
    if (head !== tag[0]) {
      parts.push(xml.slice(cursor, tag.index), head)
      cursor = tag.index + tag[0].length
    }
  }
  return parts.length ? parts.join('') + xml.slice(cursor) : xml
}
