import { placeholderSource } from '@genoffice/agent-core/redact-core'
import { decodeEntities } from './inlineTokens'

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
  /** false when the source ends before its `</span>` */
  closed: boolean
  /** an example: the reader sees nothing of an HTML comment */
  inComment: boolean
}

const TAG_REST = `(?:"[^"]*"|'[^']*'|[^>"'])*`
const COMMENT = '<!--[^]*?-->'
/** what can open a span; a tag in the quotes of another one is no tag */
const OPENING_RE = new RegExp(`${COMMENT}|<[a-z][a-z0-9-]*(?:${TAG_REST}>|([^]*$))`, 'gi')
/** what decides where it ends; a tag in a code span or a comment, or after a backslash, is text */
const ENDING_RE = new RegExp(
  `\\\\[^]|${COMMENT}|(?<!\`)(\`+)(?!\`)(?:(?!\\n\\s*\\n)[^])*?(?<!\`)\\1(?!\`)|<span\\b${TAG_REST}>|</span\\s*>`,
  'gi',
)
const LABEL_RE = /\sdata-label\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i

/** attribute names only: the word in a value or in the text withholds nothing */
const withholds = (tag: string): boolean =>
  /^<span\s/i.test(tag) &&
  /\sdata-redaction(?=[\s=/>]|$)/i.test(tag.replace(/"[^"]*"|'[^']*'/g, '""'))

/**
 * The spans in order, by the rule the reader of attached files keeps: one that
 * is never closed runs to the end, and so does one whose tag is cut off.
 */
export function withheldInHtml(raw: string): HtmlSpan[] {
  if (!/data-redaction/i.test(raw)) return []
  const out: HtmlSpan[] = []
  let commentEnd = 0
  OPENING_RE.lastIndex = 0
  for (let tag = OPENING_RE.exec(raw); tag; tag = OPENING_RE.exec(raw)) {
    if (!withholds(tag[0])) {
      // look at the tags inside a comment, and after the start of one that is cut off
      const isComment = tag[0].startsWith('<!--')
      if (isComment) commentEnd = tag.index + tag[0].length
      if (isComment || tag[1] !== undefined) OPENING_RE.lastIndex = tag.index + 1
      continue
    }
    const start = tag.index + tag[0].length
    const { end, to } = endOf(raw, start)
    const label = LABEL_RE.exec(tag[0])
    out.push({
      from: tag.index,
      to,
      label: decodeEntities(label?.[1] ?? label?.[2] ?? label?.[3] ?? '').trim() || 'private',
      held: raw.slice(start, end),
      closed: to > end,
      inComment: to <= commentEnd,
    })
    OPENING_RE.lastIndex = to
  }
  return out
}

/** Where the content that starts at `from` ends, and where its `</span>` does. */
function endOf(raw: string, from: number): { end: number; to: number } {
  let depth = 1
  ENDING_RE.lastIndex = from
  for (let m = ENDING_RE.exec(raw); m; m = ENDING_RE.exec(raw)) {
    if (/^<span/i.test(m[0])) depth++
    else if (/^<\/span/i.test(m[0]) && --depth === 0)
      return { end: m.index, to: ENDING_RE.lastIndex }
  }
  return { end: raw.length, to: raw.length }
}

interface BlockToken {
  type: string
  raw?: string
  text?: string
  block?: boolean
}

/**
 * A span that does not end in the paragraph it starts in cannot become a mark,
 * and the words after it would be read in clear. The blocks it runs over stay
 * source instead, as one piece, with their bytes as they are.
 */
export function keepOpenSpans<T extends BlockToken>(tokens: T[]): T[] {
  const first = tokens.findIndex(hasOpenSpan)
  if (first < 0) return tokens
  const rest = tokens.slice(first).map((token) => token.raw ?? '')
  const source = rest.join('')
  let to = 0
  for (const span of withheldInHtml(source)) if (span.from < rest[0]!.length) to = span.to
  let count = 0
  let length = 0
  while (count === 0 || (length < to && count < rest.length)) length += rest[count++]!.length
  const raw = source.slice(0, length)
  const kept = { type: 'html', block: true, raw, text: raw } as T
  return [...tokens.slice(0, first), kept, ...keepOpenSpans(tokens.slice(first + count))]
}

function hasOpenSpan(token: unknown): boolean {
  if (Array.isArray(token)) return token.some(hasOpenSpan)
  if (!token || typeof token !== 'object') return false
  const { type, raw, text } = token as BlockToken
  if (type === 'code' || type === 'codespan') return false
  const html = type === 'html' || type === RAW_HTML_INLINE ? raw : type === 'text' ? text : null
  if (html && withheldInHtml(html).some((span) => !span.closed)) return true
  return Object.values(token).some((part) => typeof part === 'object' && hasOpenSpan(part))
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
