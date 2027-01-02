import { placeholderSource } from '@genoffice/agent-core/redact-core'
import {
  collectWithheld,
  MARK_ATTR,
  MARK_ATTR_PREFIX,
  RedactionProjection,
  type WithheldSpan,
} from '../../../apps/html/src/renderer/ai/redact'
import {
  buildParseMap,
  type ElementEntry,
} from '../../../apps/html/src/renderer/document/parse-map'
import { decodeEntities } from './xml-entities'

/** A text file as the model reads it: Markdown and HTML can hide words from it. */
export function withholdInText(ext: string, source: string): string {
  if (ext === 'md' || ext === 'markdown') return withholdInMarkdown(source)
  return ext === 'html' || ext === 'htm' ? withholdInHtml(source) : source
}

const ATTR_VALUE = `(?:"[^"]*"|'[^']*'|[^>"'])*`
const SPAN_OPEN_RE = new RegExp(`<span\\b${ATTR_VALUE}>`, 'iy')
/** what decides where a span ends; a tag in a code span or a comment, or after a backslash, is text */
const SPAN_TOKEN_RE = new RegExp(
  `\\\\[^]|<!--[^]*?-->|(?<!\`)(\`+)(?!\`)(?:(?!\\n\\s*\\n)[^])*?(?<!\`)\\1(?!\`)|<span\\b${ATTR_VALUE}>|</span\\s*>`,
  'gi',
)
const MARK_NAME_RE = /(?<![\w-])data-redaction(?![\w-])/i

/**
 * A Markdown source as the model reads it: what a `<span data-redaction>` holds
 * becomes its `{{label}}`. A span that is never closed hides the rest of the
 * file. An example of such a span inside code is withheld too, rather than
 * guessing which backticks belong together.
 */
function withholdInMarkdown(source: string): string {
  if (!MARK_NAME_RE.test(source)) return source
  let out = ''
  let done = 0
  for (const { index } of source.matchAll(/<span\b/gi)) {
    if (index < done) continue
    SPAN_OPEN_RE.lastIndex = index
    const open = SPAN_OPEN_RE.exec(source)?.[0]
    if (open && !MARK_NAME_RE.test(open.replace(/"[^"]*"|'[^']*'/g, '""'))) continue
    if (!open && !MARK_NAME_RE.test(source.slice(index))) continue
    const label = open && /(?<![\w-])data-label\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(open)
    out +=
      source.slice(done, index) +
      placeholderSource(label ? decodeEntities(label[1] ?? label[2] ?? '') : '')
    done = open ? spanEnd(source, index + open.length) : source.length
  }
  return out + source.slice(done)
}

/** Past the `</span>` that closes a span whose content starts at `from`. */
function spanEnd(source: string, from: number): number {
  let depth = 1
  SPAN_TOKEN_RE.lastIndex = from
  for (let m = SPAN_TOKEN_RE.exec(source); m; m = SPAN_TOKEN_RE.exec(source)) {
    if (/^<span/i.test(m[0])) depth++
    else if (/^<\/span/i.test(m[0]) && --depth === 0) return SPAN_TOKEN_RE.lastIndex
  }
  return source.length
}

const HTML_MARK_RE = /data-gx-redact|gx:redact:/gi
const VOID_TAG_RE = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/
/** elements HTML lets end without an end tag, where the parser says they do */
const OPEN_ENDED_TAG_RE =
  /^(html|head|body|li|dt|dd|td|th|tr|thead|tbody|tfoot|colgroup|option|optgroup|rt|rp)$/
const SCRIPT_LITERAL_RE =
  /\/\*gx:redact:[^*]*\*\/\s*(?:"(?:[^"\\\n]|\\[^])*"|'(?:[^'\\\n]|\\[^])*'|`(?:[^`\\$]|\\[^]|\$(?!\{))*`)/y

/**
 * An HTML source as the model reads it, by the projection the page editor uses.
 * A mark that cannot be read for certain hides everything from its place on.
 */
function withholdInHtml(source: string): string {
  if (source.search(HTML_MARK_RE) < 0) return source
  const map = buildParseMap(source, 0)
  const { elements } = map
  const spans = collectWithheld(source, map)
  const toTheEnd = (rawFrom: number): WithheldSpan => ({
    rawFrom,
    rawTo: source.length,
    label: '',
    kind: 'content',
    where: 'the rest of the file',
  })

  const doubtful: WithheldSpan[] = []
  for (const mark of source.matchAll(HTML_MARK_RE)) {
    const at = mark.index
    if (spans.some((span) => at >= span.rawFrom && at < span.rawTo)) continue
    const element = elements.find(({ startTag }) => at >= startTag[0] && at < startTag[1])
    if (element) {
      const from = doubtfulFrom(source, element)
      if (from !== null) doubtful.push(toTheEnd(from))
      continue
    }
    SCRIPT_LITERAL_RE.lastIndex = at - 2
    const inScript = elements.some(
      ({ tag, inner }) => tag === 'script' && at >= inner[0] && at < inner[1],
    )
    if (inScript && SCRIPT_LITERAL_RE.test(source)) continue
    // the last place before the mark where the parser knew where it was
    const known = elements.flatMap(({ startTag, endTag }) => [startTag[1], endTag?.[1] ?? 0])
    doubtful.push(toTheEnd(Math.max(0, ...known.filter((offset) => offset <= at))))
  }

  return new RedactionProjection(source, merged([...spans, ...doubtful])).view
}

const ATTRIBUTE_RE = /([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g

/** Where the rest of the file has to go because of a mark in this start tag; null when the mark is clear. */
function doubtfulFrom(
  source: string,
  { tag, startTag, endTag, inner }: ElementEntry,
): number | null {
  const attributes = [
    ...source.slice(startTag[0] + 1 + tag.length, startTag[1]).matchAll(ATTRIBUTE_RE),
  ].map(([, name, value]) => ({ name: name!, value }))
  for (const { name, value } of attributes) {
    if (!name.toLowerCase().startsWith(MARK_ATTR)) continue
    if (name !== name.toLowerCase() || !value || /^(""|'')$/.test(value)) return startTag[0]
    if (name === MARK_ATTR) {
      if (!endTag && !VOID_TAG_RE.test(tag) && !OPEN_ENDED_TAG_RE.test(tag)) return inner[0]
      continue
    }
    const target = name.slice(MARK_ATTR_PREFIX.length)
    const targets = attributes.filter((other) => other.name.toLowerCase() === target)
    const clear = targets.every(
      (other) => other.name === target && /^["']/.test(other.value ?? '"'),
    )
    if (targets.length > 1 || !clear) return startTag[0]
  }
  return null
}

/** One span for each stretch of the file, whatever of it was marked more than once. */
function merged(spans: readonly WithheldSpan[]): WithheldSpan[] {
  const out: WithheldSpan[] = []
  for (const span of [...spans].sort((a, b) => a.rawFrom - b.rawFrom || b.rawTo - a.rawTo)) {
    const last = out.at(-1)
    if (!last || span.rawFrom >= last.rawTo) out.push({ ...span })
    else {
      last.rawTo = Math.max(last.rawTo, span.rawTo)
      last.label ||= span.label
    }
  }
  return out
}
