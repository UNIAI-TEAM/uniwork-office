import { placeholderSource } from '@genoffice/agent-core/redact-core'

/**
 * Withheld spans inside HTML the editor keeps as source (rawHtml.ts). No mark
 * can sit there, so the span is read from the text itself.
 */

export const RAW_HTML_BLOCK = 'rawHtmlBlock'
export const RAW_HTML_INLINE = 'rawHtmlInline'

interface SourceNode {
  type?: string | { name?: string }
  text?: string
  attrs?: Record<string, unknown>
  marks?: readonly { type?: string | { name?: string } }[]
}
const nameOf = ({ type }: Pick<SourceNode, 'type'>) =>
  typeof type === 'string' ? type : type?.name

/** The HTML source a node keeps. Null for any other text: a code block may show such a span. */
export function htmlSourceOf(node: SourceNode): string | null {
  const raw = nameOf(node) === RAW_HTML_BLOCK ? node.attrs?.raw : undefined
  if (typeof raw === 'string') return raw
  return node.text !== undefined && node.marks?.some((m) => nameOf(m) === RAW_HTML_INLINE)
    ? node.text
    : null
}

export interface HtmlSpan {
  from: number
  to: number
  label: string
  /** what it withholds */
  held: string
}

const OPEN_TAG_RE = /<([a-z][a-z0-9-]*)(?:"[^"]*"|'[^']*'|[^>"'])*(?:>|["'][^>]*$|$)/gi
const LABEL_RE = /\sdata-label\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i

/** attribute names only: the word in a value or in the text withholds nothing */
const withholds = (tag: string): boolean =>
  /\sdata-redaction(?=[\s=/>]|$)/i.test(tag.replace(/"[^"]*"|'[^']*'/g, '""'))

/** The spans in order; one that is not closed runs to the end. */
export function withheldInHtml(raw: string): HtmlSpan[] {
  if (!/data-redaction/i.test(raw)) return []
  const out: HtmlSpan[] = []
  OPEN_TAG_RE.lastIndex = 0
  for (let tag = OPEN_TAG_RE.exec(raw); tag; tag = OPEN_TAG_RE.exec(raw)) {
    if (!withholds(tag[0])) continue
    const start = tag.index + tag[0].length
    const same = new RegExp(`<(/?)${tag[1]}(?=[\\s/>])[^>]*>`, 'gi')
    same.lastIndex = start
    let depth = 1
    let end = raw.length
    let to = raw.length
    for (let m = same.exec(raw); m; m = same.exec(raw)) {
      depth += m[1] ? -1 : 1
      if (depth > 0) continue
      end = m.index
      to = same.lastIndex
      break
    }
    const label = LABEL_RE.exec(tag[0])
    out.push({
      from: tag.index,
      to,
      label: (label?.[1] ?? label?.[2] ?? label?.[3] ?? '').trim() || 'private',
      held: raw.slice(start, end),
    })
    OPEN_TAG_RE.lastIndex = to
  }
  return out
}

/** The part of the source between two offsets, every span in it as its marker. */
export function redactHtml(raw: string, from = 0, to = raw.length): string {
  let out = ''
  let at = from
  for (const span of withheldInHtml(raw)) {
    if (span.to <= from || span.from >= to) continue
    out += raw.slice(at, Math.max(at, span.from)) + placeholderSource(span.label)
    at = span.to
  }
  return out + raw.slice(at, Math.max(at, to))
}
