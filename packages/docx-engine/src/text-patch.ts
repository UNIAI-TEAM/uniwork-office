import { decodeEntities } from './parse-xml-text'
import { withheldRuns } from './withheld'
import { escapeXmlText } from './xml-utils'

/**
 * Paragraph-level surgical text patch (saving edits to rich-text entries such as
 * comments/footnotes).
 *
 * Maps the edited plain text ('\n' between paragraphs, each paragraph = concatenated w:t)
 * back onto the original entry XML:
 * - Paragraphs whose text is unchanged keep their original bytes (inline formatting,
 *   hyperlinks, images, and fields are all preserved)
 * - Changed paragraphs get a minimal w:t replacement: only the w:t outside the common
 *   prefix/suffix are rewritten, other run bytes stay untouched
 * - If the paragraph count changed, or a changed paragraph has no w:t to anchor to,
 *   returns null and the caller falls back to rebuilding the whole entry
 *
 * stripFirstParaLeadingSpace: footnote/endnote first paragraphs start with a
 * self-reference mark + space run, which the plain-text model drops; when enabled,
 * that leading whitespace is treated as an immutable prefix.
 *
 * Words withheld from the AI keep their run: the text before, between and after them is patched
 * each in its own runs. `runs` (the new text of each paragraph, run by run) says which words
 * those are; without it they are looked up in the new text.
 */
export function patchParagraphTexts(
  entryXml: string,
  newText: string,
  opts: {
    stripFirstParaLeadingSpace?: boolean
    runs?: readonly (readonly PatchRun[])[] | undefined
  } = {},
): string | null {
  const paras = paragraphSlices(entryXml)
  if (paras.length === 0) return null
  const oldParaTexts = paras.map((p, i) =>
    i === 0 && opts.stripFirstParaLeadingSpace
      ? decodedTextOf(p.xml).replace(/^\s+/, '')
      : decodedTextOf(p.xml),
  )
  if (oldParaTexts.join('\n') === newText) return entryXml
  const newParaTexts = newText.split('\n')
  if (newParaTexts.length !== paras.length) return null

  let out = ''
  let cursor = 0
  for (let i = 0; i < paras.length; i++) {
    const para = paras[i]
    out += entryXml.slice(cursor, para.start)
    if (oldParaTexts[i] === newParaTexts[i]) {
      out += para.xml
    } else {
      const skipLeading = i === 0 && opts.stripFirstParaLeadingSpace === true
      const patched = patchOneParagraph(para.xml, newParaTexts[i], skipLeading, opts.runs?.[i])
      if (patched === null) return null
      out += patched
    }
    cursor = para.end
  }
  out += entryXml.slice(cursor)

  // Self-check: re-extracted text must match the target, otherwise abandon the surgical patch
  const check = paragraphSlices(out).map((p, i) =>
    i === 0 && opts.stripFirstParaLeadingSpace
      ? decodedTextOf(p.xml).replace(/^\s+/, '')
      : decodedTextOf(p.xml),
  )
  return check.join('\n') === newText ? out : null
}

/** one run of the new text; `withheld` = its words are withheld from the AI */
export interface PatchRun {
  text: string
  withheld: boolean
}

interface ParaSlice {
  start: number
  end: number
  xml: string
}

function paragraphSlices(xml: string): ParaSlice[] {
  // depth-aware scan: a paragraph may legally nest more <w:p> inside embedded
  // textbox content (w:txbxContent), so a lazy open-to-first-close match would
  // truncate the outer paragraph
  const out: ParaSlice[] = []
  const re = /<w:p(?:\s[^>]*)?\/>|<w:p(?:\s[^>]*)?>|<\/w:p>/g
  let m: RegExpExecArray | null
  let depth = 0
  let start = -1
  while ((m = re.exec(xml)) !== null) {
    const token = m[0]
    if (token === '</w:p>') {
      if (depth === 0) continue
      depth--
      if (depth === 0 && start !== -1) {
        const end = m.index + token.length
        out.push({ start, end, xml: xml.slice(start, end) })
        start = -1
      }
    } else if (token.endsWith('/>')) {
      if (depth === 0) out.push({ start: m.index, end: m.index + token.length, xml: token })
    } else {
      if (depth === 0) start = m.index
      depth++
    }
  }
  return out
}

interface TSlice {
  /** offsets of the inner content within the paragraph XML */
  innerStart: number
  innerEnd: number
  /** offset of the opening <w:t ...> tag */
  tagStart: number
  text: string
  /** in a run withheld from the AI */
  withheld: boolean
}

function tSlices(paraXml: string): TSlice[] {
  const out: TSlice[] = []
  const withheld = paraXml.includes('<go:redact') ? withheldRuns(paraXml) : []
  const re = /<w:t(\s[^>]*)?>([\s\S]*?)<\/w:t>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(paraXml)) !== null) {
    const inner = m[2]
    const innerStart = m.index + m[0].length - inner.length - '</w:t>'.length
    out.push({
      tagStart: m.index,
      innerStart,
      innerEnd: innerStart + inner.length,
      text: decodeEntities(inner),
      withheld: withheld.some((run) => m!.index > run.from && m!.index < run.to),
    })
  }
  return out
}

function decodedTextOf(paraXml: string): string {
  return tSlices(paraXml)
    .map((t) => t.text)
    .join('')
}

function patchOneParagraph(
  paraXml: string,
  newText: string,
  skipLeading: boolean,
  runs: readonly PatchRun[] | undefined,
): string | null {
  const slices = tSlices(paraXml)
  if (slices.length === 0) return null
  const raw = slices.map((t) => t.text).join('')
  // First paragraph's leading whitespace (spacer run after the self-reference mark) is
  // excluded from the diff and treated as an immutable prefix
  const lead = skipLeading ? raw.slice(0, raw.length - raw.replace(/^\s+/, '').length) : ''
  if (raw.slice(lead.length) === newText) return paraXml

  const next = new Map<TSlice, string>()
  const patched =
    patchBesideWithheld(slices, lead, newText, runs, next) ||
    patchSlices(slices, lead.length, newText, next)
  if (!patched) return null

  const parts: string[] = []
  let cursor = 0
  for (const s of slices) {
    const text = next.get(s)
    if (text === undefined) continue
    parts.push(
      paraXml.slice(cursor, s.tagStart),
      `<w:t xml:space="preserve">${escapeXmlText(text)}</w:t>`,
    )
    cursor = s.innerEnd + '</w:t>'.length
  }
  parts.push(paraXml.slice(cursor))
  return parts.join('')
}

/** One patch over the whole changed stretch; `next` takes the text of every w:t it rewrites. */
function patchSlices(
  slices: readonly TSlice[],
  lead: number,
  newText: string,
  next: Map<TSlice, string>,
): boolean {
  const oldText = slices
    .map((t) => t.text)
    .join('')
    .slice(lead)
  if (oldText === newText) return true
  const { prefix, suffix } = commonEnds(oldText, newText)
  // Changed range (relative to the full raw text)
  const changeStart = lead + prefix
  const changeEnd = lead + oldText.length - suffix
  const replacement = newText.slice(prefix, newText.length - suffix)

  // Find the w:t intersecting the changed range; for pure insertion (changeStart ===
  // changeEnd), take the slice covering that point
  let acc = 0
  let first = -1
  let last = -1
  let firstStart = 0
  let lastStart = 0
  for (let i = 0; i < slices.length; i++) {
    const start = acc
    const end = acc + slices[i].text.length
    const touches =
      changeStart === changeEnd
        ? start <= changeStart && changeStart <= end
        : start < changeEnd && end > changeStart
    if (touches) {
      if (first === -1) {
        first = i
        firstStart = start
      }
      last = i
      lastStart = start
    }
    acc = end
  }
  // Insertion point falls outside every w:t (in theory only an empty paragraph) —
  // no anchor, give up
  if (first === -1) return false

  // Rewrite [first..last]: first takes the prefix remainder + replacement text + last's
  // suffix remainder; the rest are emptied
  const head = slices[first].text.slice(0, changeStart - firstStart)
  const tail = slices[last].text.slice(changeEnd - lastStart)
  for (let i = first; i <= last; i++)
    next.set(slices[i], i === first ? head + replacement + tail : '')
  return true
}

function commonEnds(a: string, b: string): { prefix: number; suffix: number } {
  const max = Math.min(a.length, b.length)
  let prefix = 0
  while (prefix < max && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < max - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++
  return { prefix, suffix }
}

interface WithheldText {
  text: string
  /** offset in the paragraph's text */
  at: number
}

/** False when the paragraph withholds nothing, or its withheld words are not in the new text. */
function patchBesideWithheld(
  slices: readonly TSlice[],
  lead: string,
  newText: string,
  runs: readonly PatchRun[] | undefined,
  next: Map<TSlice, string>,
): boolean {
  if (!slices.some((s) => s.withheld)) return false
  /** the w:t of the text around the withheld words, and those words */
  const around: TSlice[][] = [[]]
  const words: WithheldText[] = []
  let at = 0
  slices.forEach((s, i) => {
    if (!s.withheld) around.at(-1)!.push(s)
    else if (slices[i - 1]?.withheld) words.at(-1)!.text += s.text
    else {
      words.push({ text: s.text, at })
      around.push([])
    }
    at += s.text.length
  })
  const texts =
    textsByRun(words, lead, newText, runs) ??
    textsBySearch(words, slices.map((s) => s.text).join(''), lead + newText)
  if (!texts) return false
  const rewritten = new Map<TSlice, string>()
  if (!around.every((own, i) => patchSlices(own, 0, texts[i]!, rewritten))) return false
  for (const [slice, text] of rewritten) next.set(slice, text)
  return true
}

/** the new text around the withheld words: before, between and after them */
function textsByRun(
  words: readonly WithheldText[],
  lead: string,
  newText: string,
  runs: readonly PatchRun[] | undefined,
): string[] | null {
  if (!runs || runs.map((r) => r.text).join('') !== newText) return null
  const texts = [lead]
  const found: string[] = []
  runs.forEach((run, i) => {
    if (!run.withheld) texts.push(texts.pop()! + run.text)
    else if (runs[i - 1]?.withheld) found.push(found.pop()! + run.text)
    else {
      found.push(run.text)
      texts.push('')
    }
  })
  return found.length === words.length && found.every((text, i) => text === words[i].text)
    ? texts
    : null
}

function textsBySearch(
  words: readonly WithheldText[],
  oldText: string,
  newText: string,
): string[] | null {
  const { prefix, suffix } = commonEnds(oldText, newText)
  const texts: string[] = []
  let cursor = 0
  for (const word of words) {
    const fromEnd = oldText.length - word.at
    const at =
      word.at + word.text.length <= prefix
        ? word.at
        : fromEnd <= suffix
          ? newText.length - fromEnd
          : newText.indexOf(word.text, cursor)
    if (at < cursor) return null
    texts.push(newText.slice(cursor, at))
    cursor = at + word.text.length
  }
  return [...texts, newText.slice(cursor)]
}
