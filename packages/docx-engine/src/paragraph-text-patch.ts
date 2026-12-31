import { breakCharOf, wtText } from './parse'
import { rawPPrOf } from './parse-props'
import { decodeEntities } from './parse-xml-text'
import { sequenceMatches } from './sequence-matches'
import type { GeneratedBlock } from './types'
import { escapeXmlText } from './xml-utils'

/** a stretch of the text the model reads from the paragraph */
interface Slice {
  start: number
  text: string
  /** the w:t it comes from; absent for tabs, breaks and deleted text, which are never rewritten */
  t?: { tag: string; from: number; to: number }
}

interface Hunk {
  start: number
  end: number
  text: string
}

const TOKEN =
  /<(w:t|w:delText)(\s[^>]*)?>([^<]*)<\/\1>|<w:(tab|ptab|br|cr|noBreakHyphen|softHyphen)(\s[^>]*)?\/?>/g
const ELEMENT_TEXT: Record<string, string> = {
  tab: '\t',
  ptab: '\t',
  cr: '\n',
  noBreakHyphen: '\u2011',
  softHyphen: '\u00ad',
}
/** nested paragraphs, and markup a tag scan cannot read */
const UNREADABLE = /<w:p[\s>]|<w:txbxContent[\s>]|<mc:AlternateContent[\s>]|<!|<\?/
/** characters that are saved as elements, not as text; a clearing break (breakCharOf) is one more */
const ELEMENT_CHARS = /[\t\n\v\f\r\u2011\u00ad]/
/** Word replaces the text of such a control (from its store, or on the next click) */
const VOLATILE_CONTROL = /<w(?:1[0-9])?:dataBinding[\s/>]|<w:showingPlcHdr[\s/>]/
const PRESERVE = /\sxml:space\s*=\s*["']preserve["']/
const MAX_DIFF_CELLS = 1_000_000

/**
 * The stretches of `before` that differ in `after`; null when the texts are too long to align.
 * Compared by code point: a hunk that split a surrogate pair could leave its halves in two elements.
 */
function textHunks(before: string, after: string): Hunk[] | null {
  const source = [...before]
  const target = [...after]
  const shorter = Math.min(source.length, target.length)
  let head = 0
  while (head < shorter && source[head] === target[head]) head++
  let tail = 0
  while (tail < shorter - head && source.at(-1 - tail) === target.at(-1 - tail)) tail++
  const a = source.slice(head, source.length - tail)
  const b = target.slice(head, target.length - tail)
  let kept: Array<[number, number]> = []
  if (a.length === b.length) a.forEach((c, i) => c === b[i] && kept.push([i, i]))
  else if (a.length * b.length <= MAX_DIFF_CELLS) kept = sequenceMatches(a, b)
  else return null
  const hunks: Hunk[] = []
  let i = 0
  let j = 0
  let start = source.slice(0, head).join('').length
  kept.push([a.length, b.length])
  for (const [nextI, nextJ] of kept) {
    const end = start + a.slice(i, nextI).join('').length
    if (nextI > i || nextJ > j) hunks.push({ start, end, text: b.slice(j, nextJ).join('') })
    start = end + (a[nextI]?.length ?? 0)
    i = nextI + 1
    j = nextJ + 1
  }
  return hunks
}

function readSlices(content: string): Slice[] {
  const slices: Slice[] = []
  let at = 0
  for (const m of content.matchAll(TOKEN)) {
    let text: string
    if (m[1]) text = wtText(decodeEntities(m[3]!), PRESERVE.test(m[2] ?? ''))
    else if (m[4] === 'br') {
      const attr = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(m[5] ?? '')?.[1]
      text = breakCharOf({ 'w:type': attr('w:type'), 'w:clear': attr('w:clear') })
    } else text = ELEMENT_TEXT[m[4]!]!
    slices.push({
      start: at,
      text,
      ...(m[1] === 'w:t'
        ? { t: { tag: `<w:t${m[2] ?? ''}>`, from: m.index, to: m.index + m[0].length } }
        : {}),
    })
    at += text.length
  }
  return slices
}

const CONTROL_EDGE = /<\/?w:sdtContent[\s>]/
/**
 * The edge of anything that holds or marks a stretch of text. Proofing marks are left out: they
 * hold nothing of the user's, and the rebuild drops them.
 */
const RANGE_EDGE =
  /<\/?w:(?:sdtContent|hyperlink|fldSimple|smartTag|customXml|dir|bdo|ins|del|moveFrom|moveTo)[\s/>]|<w:(?:bookmark|commentRange|perm|moveFromRange|moveToRange|customXmlInsRange|customXmlDelRange|customXmlMoveFromRange|customXmlMoveToRange)(?:Start|End)[\s/>]|<w:fldChar[\s/>]/
/**
 * The edges typed text cannot be placed at. At a bookmark, comment or permission marker it
 * continues the text before it, as at a caret, and no text changes sides.
 */
const WRAPPER_EDGE =
  /<\/?w:(?:sdtContent|hyperlink|fldSimple|smartTag|customXml)[\s/>]|<w:fldChar[\s/>]/

/**
 * The model holds none of these edges, so it cannot say on which side of one an insertion
 * belongs.
 */
function atEdge(
  content: string,
  slices: Slice[],
  at: number,
  append: boolean,
  edge: RegExp,
): boolean {
  const t = slices[at]!.t!
  if (append) {
    const next = slices.find((s, i) => i > at && s.t)?.t
    return edge.test(content.slice(t.to, next?.from ?? content.length))
  }
  let from = 0
  for (let i = 0; i < at; i++) from = slices[i]!.t?.to ?? from
  return edge.test(content.slice(from, t.from))
}

/**
 * Change the text of a paragraph in place: only the w:t elements an edit touches are rewritten,
 * so run boundaries, comment anchors, revisions and proofing marks keep their bytes.
 * `edits` holds the text of every run of the paragraph in order, as parsed and as it is now.
 * Returns null when the edit is not plain text or the XML does not read as the `before` texts;
 * the caller then rebuilds the paragraph from the model.
 */
export function patchParagraphText(
  xml: string,
  edits: ReadonlyArray<{ before: string; after: string }>,
): NonNullable<GeneratedBlock['rawParagraph']> | null {
  const open = /^<w:p(?:\s[^>]*)?>/.exec(xml)?.[0]
  if (!open || open.endsWith('/>') || !xml.endsWith('</w:p>')) return null
  const pPr = rawPPrOf(xml)
  const contentStart = pPr === undefined ? open.length : xml.indexOf(pPr) + pPr.length
  const content = xml.slice(contentStart, -'</w:p>'.length)
  if (UNREADABLE.test(content) || VOLATILE_CONTROL.test(content)) return null
  const slices = readSlices(content)
  if (slices.map((s) => s.text).join('') !== edits.map((e) => e.before).join('')) return null

  const next = slices.map((s) => s.text)
  let runStart = 0
  const hunks: Array<Hunk & { runStart: number; runEnd: number; replaced: boolean }> = []
  for (const { before, after } of edits) {
    const found = textHunks(before, after)
    if (!found) return null
    // one replacement can align as a deletion here and an insertion there
    const replaced = found.some((h) => h.end > h.start) && found.some((h) => h.text)
    for (const h of found)
      hunks.push({
        start: runStart + h.start,
        end: runStart + h.end,
        text: h.text,
        runStart,
        runEnd: runStart + before.length,
        replaced,
      })
    runStart += before.length
  }
  // last first, so the offsets of the hunks still to come stay those of the source
  for (const hunk of hunks.reverse()) {
    if (ELEMENT_CHARS.test(hunk.text) || hunk.text.includes('\u001e')) return null
    let covered = slices.flatMap((s, i) =>
      s.start < hunk.end && s.start + s.text.length > hunk.start ? [i] : [],
    )
    if (hunk.start === hunk.end) {
      // an insertion continues the text before it, unless that belongs to another run
      const ending = slices.findIndex(
        (s) => s.t && s.start < hunk.start && s.start + s.text.length >= hunk.start,
      )
      // text typed after a tab or a break must not take the next run's formatting
      const starting = slices.findIndex(
        (s) => s.t && s.start === hunk.start && s.start < hunk.runEnd && s.text !== '',
      )
      const append = hunk.start > hunk.runStart && ending !== -1
      const target = append ? ending : starting
      covered = target === -1 ? [] : [target]
      const onSliceEdge =
        target !== -1 &&
        (!append || hunk.start === slices[target]!.start + slices[target]!.text.length)
      const edge = hunk.replaced ? RANGE_EDGE : WRAPPER_EDGE
      if (onSliceEdge && atEdge(content, slices, target, append, edge)) return null
    }
    if (covered.length === 0 || covered.some((i) => !slices[i]!.t)) return null
    // new text written over an edge would pull text into or out of what the edge bounds
    const first = slices[covered[0]!]!.t!
    const last = slices[covered.at(-1)!]!.t!
    if ((hunk.text ? RANGE_EDGE : CONTROL_EDGE).test(content.slice(first.to, last.from)))
      return null
    covered.forEach((i, n) => {
      const from = Math.max(0, hunk.start - slices[i]!.start)
      const to = Math.min(slices[i]!.text.length, hunk.end - slices[i]!.start)
      next[i] = next[i]!.slice(0, from) + (n === 0 ? hunk.text : '') + next[i]!.slice(to)
    })
  }

  let out = content
  for (let i = slices.length - 1; i >= 0; i--) {
    const { t, text } = slices[i]!
    const now = next[i]!
    if (!t || now === text) continue
    const tag = /^\s|\s$/.test(now) && !PRESERVE.test(t.tag) ? '<w:t xml:space="preserve">' : t.tag
    out = `${out.slice(0, t.from)}${tag}${escapeXmlText(now)}</w:t>${out.slice(t.to)}`
  }
  return { open, content: out }
}
