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

interface Attribute {
  name: string
  /** as written, quotes included */
  value: string | undefined
  /** of its name, in the text given */
  at: number
}

const ATTRIBUTE_RE = /([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g

/** The attributes in the part of a start tag that follows its name. */
function attributesIn(text: string): Attribute[] {
  return [...text.matchAll(ATTRIBUTE_RE)].map((m) => ({ name: m[1]!, value: m[2], at: m.index }))
}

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
    const attributes = open ? attributesIn(open.slice('<span'.length, -1)) : []
    const named = (wanted: string) => attributes.find(({ name }) => name.toLowerCase() === wanted)
    if (open ? !named('data-redaction') : !MARK_NAME_RE.test(source.slice(index))) continue
    const label = named('data-label')?.value?.replace(/^(["'])([^]*)\1$/, '$2')
    out += source.slice(done, index) + placeholderSource(decodeEntities(label ?? ''))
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

  const from = doubtfulPlace(source, elements, spans)
  const doubtful = from === null ? [] : [toTheEnd(from)]
  return new RedactionProjection(source, merged([...spans, ...doubtful])).view
}

/**
 * Where the first mark that cannot be read for certain hides the rest of the
 * file from; null without one. The name of a mark is one only as an attribute
 * of a tag, or in our comment in a script or a style: in the text of the page
 * or in a value it is a word like any other.
 */
function doubtfulPlace(
  source: string,
  elements: readonly ElementEntry[],
  spans: readonly WithheldSpan[],
): number | null {
  const ends = elements
    .flatMap(({ startTag, endTag }) => (endTag ? [startTag[1], endTag[1]] : [startTag[1]]))
    .sort((a, b) => a - b)
  let element = -1
  let span = 0
  let end = 0
  /** the last place before the mark where the parser knew where it was */
  let known = 0
  let hiddenTo = 0
  let read = 0
  for (const mark of source.matchAll(HTML_MARK_RE)) {
    const at = mark.index
    while (span < spans.length && spans[span]!.rawFrom <= at)
      hiddenTo = Math.max(hiddenTo, spans[span++]!.rawTo)
    while (element + 1 < elements.length && elements[element + 1]!.startTag[0] <= at) element++
    while (end < ends.length && ends[end]! <= at) known = ends[end++]!
    if (at < hiddenTo) continue
    const before = elements[element]
    if (before && at < before.startTag[1]) {
      const from = doubtfulFrom(source, before, spans)
      if (from !== null) return from
      continue
    }
    if (before && /^(script|style)$/.test(before.tag) && at < (before.endTag?.[0] ?? Infinity)) {
      if (!source.startsWith('/*gx:redact:', at - 2)) continue
      SCRIPT_LITERAL_RE.lastIndex = at - 2
      if (before.tag !== 'script' || !SCRIPT_LITERAL_RE.test(source)) return known
      continue
    }
    // text to the parser, which also leaves out a tag that is cut off or not allowed in its place
    for (read = Math.max(read, known); ;) {
      const open = source.slice(read, at).search(/<[a-z]/i)
      if (open < 0) {
        read = at
        break
      }
      const tag = read + open
      const close = tagEnd(source, tag)
      if (close === null) return known
      if (close <= at) {
        read = close
        continue
      }
      const attributes = attributesIn(source.slice(tag + 1, close))
      if (attributes.some((other) => tag + 1 + other.at === at)) return known
      break
    }
  }
  return null
}

/** Past the `>` of the tag that starts at `from`; null when it is cut off. */
function tagEnd(source: string, from: number): number | null {
  const token = />|=\s*(?:"[^"]*"|'[^']*'|["'])|=/g
  token.lastIndex = from
  for (let m = token.exec(source); m; m = token.exec(source)) {
    if (m[0] === '>') return token.lastIndex
    if (/^=\s*["']$/.test(m[0])) return null
  }
  return null
}

/** Where the rest of the file has to go because of a mark in this start tag; null when the mark is clear. */
function doubtfulFrom(
  source: string,
  { tag, startTag, endTag, inner }: ElementEntry,
  spans: readonly WithheldSpan[],
): number | null {
  const base = startTag[0] + 1 + tag.length
  const attributes = attributesIn(source.slice(base, startTag[1]))
  /** without quotes the value ends where the browser ends it only if the piece taken out does */
  const covered = ({ name: of, value = '', at }: Attribute): boolean => {
    const from = source.indexOf(value, base + at + of.length)
    return spans.some((span) => span.rawFrom === from && span.rawTo === from + value.length)
  }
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
      (other) => other.name === target && (/^["']/.test(other.value ?? '"') || covered(other)),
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
