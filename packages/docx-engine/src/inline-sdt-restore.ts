/**
 * Run-level (inline) content controls of an edited paragraph.
 *
 * The editor does not model a w:sdt that sits inside a paragraph (a dropdown,
 * a date picker, a plain-text field of a form template, Google Docs' empty
 * goog_rdk tags): parse only reports them, and their bytes live on in the
 * paragraph's original xml. When the user edits that paragraph it is written
 * again from the model, and the controls used to vanish — their text stayed,
 * but a dropdown became plain text. After assembly, each control the
 * rewritten paragraph lost is put back around the same text, where the text
 * edit took it. That counts only when the characters on both sides of it are
 * the ones that stood beside the control (or the paragraph's edge, if the
 * control sat there), and when no control already put back holds any of it.
 * So a control whose text the user changed (`Bob` typed on to `Bobby`) or
 * removed, one holding no text (a picture), and a paragraph the edit split in
 * two are left alone: wrapping part of a value, other text or another control
 * would be worse than losing the control.
 */
import { fieldCharsBalanced } from './parse-props'
import { sdtRanges } from './parse-sdt'
import { sequenceMatchesWithin } from './sequence-matches'

interface LostControl {
  /** <w:sdtPr>…</w:sdtPr> (and w:sdtEndPr) bytes of the original control */
  props: string
  /** plain text inside the control */
  text: string
  /** the original bytes inside the control, which may hold further controls */
  content: string
  /** plain-text offset of the control's start in the original paragraph */
  offset: number
  /** w:id of the control, '' when it has none */
  id: string
  /** the character just before / after the control's text, '' at the paragraph's edge */
  before: string
  after: string
}

interface Child {
  start: number
  end: number
  /** text offset range inside the paragraph */
  textStart: number
  textEnd: number
  /** a w:r holding only (w:rPr and) one w:t: can be cut at any character */
  simpleRun: boolean
  /** an inline content control (w:sdt) */
  sdt: boolean
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) =>
    e.startsWith('#x')
      ? String.fromCodePoint(parseInt(e.slice(2), 16))
      : e.startsWith('#')
        ? String.fromCodePoint(parseInt(e.slice(1), 10))
        : ENTITIES[e]!,
  )
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** visible text of a fragment: w:t only (deleted text sits in w:delText) */
function textOf(xml: string): string {
  let out = ''
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) out += unescapeXml(m[1]!)
  return out
}

/** the inline controls of an original paragraph, with their text offsets */
function inlineControls(pXml: string): LostControl[] {
  const out: LostControl[] = []
  const ranges = sdtRanges(pXml)
  const all = textOf(pXml)
  for (const r of ranges) {
    // nested inside another inline control: the outer one carries it
    if (ranges.some((o) => o !== r && o.openStart < r.openStart && o.closeEnd > r.closeEnd))
      continue
    const content = pXml.slice(r.openEnd, r.closeStart)
    if (/<w:p[\s/>]|<w:tbl[\s>]/.test(content)) continue
    const shell = pXml.slice(r.openStart, r.openEnd)
    const props = (shell.match(/<w:sdtPr\b[\s\S]*?<\/w:sdtPr>|<w:sdtPr\s*\/>/) ?? [''])[0]
    const endProps = (shell.match(/<w:sdtEndPr\b[\s\S]*?<\/w:sdtEndPr>|<w:sdtEndPr\s*\/>/) ?? [
      '',
    ])[0]
    const text = textOf(content)
    // a picture or other text-less content cannot be found again by its text
    if (text === '' && /<w:r[\s>]/.test(content)) continue
    const offset = textOf(pXml.slice(0, r.openStart)).length
    out.push({
      props: props + endProps,
      text,
      content,
      offset,
      id: (props.match(/<w:id\s+w:val="(-?\d+)"/) ?? ['', ''])[1]!,
      before: all.charAt(offset - 1),
      after: all.charAt(offset + text.length),
    })
  }
  return out
}

/**
 * How the paragraph's old text reads in its new one. Counted in code points, so no position
 * falls inside a surrogate pair.
 */
interface TextEdit {
  old: string[]
  now: string[]
  /**
   * [old, new] pairs of the surviving characters, aligned from the start and from the end: the
   * two differ where repeated text leaves it open which copy survived
   */
  readings: Array<Array<[number, number]>>
  /** characters the search for other copies may still compare; past them it is left open */
  steps: number
}

/** cells one alignment may take; a larger rewrite keeps only the ends it has in common */
const EDIT_CELLS = 8_000_000

function textEdit(before: string, after: string): TextEdit {
  const old = [...before]
  const now = [...after]
  const mirrored = (pairs: Array<[number, number]>) =>
    pairs.map(([i, j]): [number, number] => [old.length - 1 - i, now.length - 1 - j]).reverse()
  const oldBack = [...old].reverse()
  const nowBack = [...now].reverse()
  const forward = sequenceMatchesWithin(old, now, EDIT_CELLS)
  const backward = forward && sequenceMatchesWithin(oldBack, nowBack, EDIT_CELLS)
  const readings = backward
    ? [forward, mirrored(backward)]
    : [commonEnds(old, now), mirrored(commonEnds(oldBack, nowBack))]
  return { old, now, readings, steps: EDIT_CELLS }
}

/** the pairs of the equal start, then those of the equal end of what is left */
function commonEnds(old: string[], now: string[]): Array<[number, number]> {
  const most = Math.min(old.length, now.length)
  let head = 0
  while (head < most && old[head] === now[head]) head++
  let tail = 0
  while (tail < most - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++
  return [
    ...Array.from({ length: head }, (_, i): [number, number] => [i, i]),
    ...Array.from({ length: tail }, (_, i): [number, number] => [
      old.length - tail + i,
      now.length - tail + i,
    ]),
  ]
}

/** the UTF-16 offset where the text between old position `offset` and its neighbours went */
function follow(edit: TextEdit, offset: number): number {
  const at = [...edit.old.join('').slice(0, offset)].length
  if (at === 0) return 0
  const pairs = edit.readings[0]!
  const kept = new Map(pairs)
  const previous = kept.get(at - 1)
  const to =
    kept.get(at) ??
    (previous === undefined ? undefined : previous + 1) ??
    pairs.find(([i]) => i > at)?.[1] ??
    (pairs.at(-1)?.[1] ?? -1) + 1
  return edit.now.slice(0, to).join('').length
}

/** direct children of a <w:p> (pPr excluded) with their text ranges */
function children(pXml: string): Child[] {
  const out: Child[] = []
  const open = pXml.indexOf('>') + 1
  const close = pXml.lastIndexOf('</w:p>')
  const tagRe = /<(\/?)([A-Za-z0-9:._-]+)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g
  tagRe.lastIndex = open
  let depth = 0
  let childStart = -1
  let childName = ''
  let text = 0
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(pXml)) !== null && m.index < close) {
    const closing = m[1] === '/'
    const selfClosing = m[3]!.endsWith('/')
    if (depth === 0 && !closing) {
      childStart = m.index
      childName = m[2]!
      if (selfClosing) {
        out.push({
          start: m.index,
          end: m.index + m[0].length,
          textStart: text,
          textEnd: text,
          simpleRun: false,
          sdt: childName === 'w:sdt',
        })
        continue
      }
      depth = 1
      continue
    }
    if (!closing && !selfClosing) depth++
    else if (closing) depth--
    if (depth === 0) {
      const end = m.index + m[0].length
      const xml = pXml.slice(childStart, end)
      const t = textOf(xml).length
      if (childName !== 'w:pPr') {
        const simpleRun =
          childName === 'w:r' &&
          /^<w:r(?:\s[^>]*)?>(?:<w:rPr>[\s\S]*?<\/w:rPr>)?<w:t(?:\s[^>]*)?>[^<]*<\/w:t><\/w:r>$/.test(
            xml,
          )
        out.push({
          start: childStart,
          end,
          textStart: text,
          textEnd: text + t,
          simpleRun,
          sdt: childName === 'w:sdt',
        })
      }
      text += t
    }
  }
  return out
}

/** cut a simple run at a text offset into two runs with the same properties */
function splitRun(runXml: string, at: number): string {
  const m =
    /^(<w:r(?:\s[^>]*)?>)(<w:rPr>[\s\S]*?<\/w:rPr>)?<w:t(?:\s[^>]*)?>([^<]*)<\/w:t><\/w:r>$/.exec(
      runXml,
    )!
  const text = unescapeXml(m[3]!)
  const run = (t: string) =>
    `${m[1]}${m[2] ?? ''}<w:t xml:space="preserve">${escapeXml(t)}</w:t></w:r>`
  return run(text.slice(0, at)) + run(text.slice(at))
}

/** make a text offset fall on a child boundary; null when it would cut a non-run */
function boundary(pXml: string, offset: number): { xml: string; index: number } | null {
  const kids = children(pXml)
  for (const k of kids) {
    if (offset === k.textStart) return { xml: pXml, index: k.start }
    if (offset > k.textStart && offset < k.textEnd) {
      if (!k.simpleRun) return null
      const cut = splitRun(pXml.slice(k.start, k.end), offset - k.textStart)
      const xml = pXml.slice(0, k.start) + cut + pXml.slice(k.end)
      return boundary(xml, offset)
    }
  }
  // past the last child: before </w:p>
  const close = pXml.lastIndexOf('</w:p>')
  return { xml: pXml, index: close }
}

/** put one control back around [from, to) of the paragraph text; null when it cannot */
function wrap(pXml: string, ctl: LostControl, from: number, to: number): string | null {
  const left = boundary(pXml, from)
  if (!left) return null
  // the right cut is taken on the already cut xml; its index never precedes the left one
  const right = boundary(left.xml, to)
  if (!right) return null
  const xml = right.xml
  let startIdx = boundary(xml, from)!.index
  // an empty control already standing at `from` stays outside this one
  for (const k of children(xml)) {
    if (k.start === startIdx && k.sdt && k.textStart === from && k.textEnd === from)
      startIdx = k.end
  }
  const endIdx = from === to ? startIdx : right.index
  let inner = xml.slice(startIdx, endIdx)
  // the cut may fall between a field's begin and end: a control holding half a field is corrupt
  if (!fieldCharsBalanced(inner)) return null
  // the controls nested in this one go back inside it
  const nested = restoreParagraphControls(`<w:p>${ctl.content}</w:p>`, `<w:p>${inner}</w:p>`)
  inner = nested.slice('<w:p>'.length, -'</w:p>'.length)
  const shell = `<w:sdt>${ctl.props}<w:sdtContent>${inner}</w:sdtContent></w:sdt>`
  return (
    xml.slice(0, startIdx) +
    (inner ? shell : `<w:sdt>${ctl.props}<w:sdtContent/></w:sdt>`) +
    xml.slice(endIdx)
  )
}

/**
 * Where `ctl`'s text stands in the rewritten paragraph: where the edit took its characters,
 * between the old neighbours and held by no control yet. -1 when the edit changed or removed
 * them, or it is open whether the text there is a control's or plain text. `starts` has the old
 * position, in code points, of every control that holds this same text.
 */
function findText(
  xml: string,
  ctl: LostControl,
  edit: TextEdit,
  starts: ReadonlySet<number>,
): number {
  const text = textOf(xml)
  const len = ctl.text.length
  const held = children(xml).filter((k) => k.sdt)
  // [i, i + len) takes text of a control, or has an empty one strictly inside it
  const taken = (i: number) =>
    held.some((k) =>
      k.textStart === k.textEnd
        ? i < k.textStart && k.textStart < i + len
        : i < k.textEnd && i + len > k.textStart,
    )
  const first = [...edit.old.join('').slice(0, ctl.offset)].length
  const wanted = [...ctl.text]
  const size = wanted.length
  const sources = edit.readings.map((pairs) => new Map(pairs.map(([i, j]) => [j, i])))
  for (const pairs of edit.readings) {
    const kept = new Map(pairs)
    const start = kept.get(first)
    if (start === undefined) continue
    let whole = true
    for (let k = 0; whole && k < size; k++) whole = kept.get(first + k) === start + k
    if (!whole) continue
    // Either reading may be the true one, and so may any copy between the two:
    // all of them have to be controls.
    const from = sources.map((source) => source.get(start) ?? -1)
    let sure = sources.every((source, r) => {
      if (from[r] === -1) return false
      for (let k = 1; k < size; k++) if (source.get(start + k) !== from[r]! + k) return false
      return true
    })
    for (let at = Math.min(...from); sure && at <= Math.max(...from); at++) {
      if (starts.has(at)) continue
      let same = 0
      while (same < size && edit.old[at + same] === wanted[same]) same++
      edit.steps -= same + 1
      sure = same < size && edit.steps > 0
    }
    if (!sure) continue
    const i = edit.now.slice(0, start).join('').length
    if (text.charAt(i - 1) !== ctl.before || text.charAt(i + len) !== ctl.after) continue
    if (!taken(i)) return i
  }
  return -1
}

/** restore the inline controls one rewritten paragraph lost */
export function restoreParagraphControls(originalXml: string, newXml: string): string {
  if (!originalXml.includes('<w:sdt') || newXml === originalXml) return newXml
  let xml = newXml
  const original = textOf(originalXml)
  const controls = inlineControls(originalXml)
  const stands = (ctl: LostControl) => !!ctl.id && xml.includes(`<w:id w:val="${ctl.id}"/>`)
  if (controls.every(stands)) return xml
  const edit = textEdit(original, textOf(newXml))
  // where each control's text started, in code points, by that text
  const starts = new Map<string, Set<number>>()
  for (const { offset, text } of controls)
    starts.set(
      text,
      (starts.get(text) ?? new Set<number>()).add([...original.slice(0, offset)].length),
    )
  for (const ctl of controls) {
    if (stands(ctl)) continue
    const from =
      ctl.text === '' ? follow(edit, ctl.offset) : findText(xml, ctl, edit, starts.get(ctl.text)!)
    if (from === -1) continue
    const next = wrap(xml, ctl, from, from + ctl.text.length)
    if (next) xml = next
  }
  return xml
}

/**
 * Where the one paragraph of a block sits, inside whatever content controls
 * wrap it; null when the slice holds several paragraphs, or a table
 */
function loneParagraph(xml: string): { start: number; end: number } | null {
  let depth = 0
  let start = -1
  let found: { start: number; end: number } | null = null
  for (const m of xml.matchAll(/<(\/?)w:p(?=[\s/>])[^>]*?(\/?)>/g)) {
    if (m[1]) {
      if (--depth !== 0) continue
      if (found) return null
      found = { start, end: m.index + m[0].length }
    } else if (!m[2] && depth++ === 0) start = m.index
  }
  if (!found) return null
  const around = xml.slice(0, found.start) + xml.slice(found.end)
  return /<w:tbl[\s>]/.test(around) ? null : found
}

/**
 * Every paragraph written again from the model gets back the inline controls
 * its original xml held, also one inside a block-level control. Only a
 * paragraph that maps to exactly one written paragraph is touched (an edit
 * that split it leaves no single home).
 */
export function restoreLostInlineControls(
  parts: string[],
  placed: ReadonlyArray<{ part: number; docxIndex: number | undefined }>,
  elements: ReadonlyArray<{ name: string; start: number; end: number }>,
  documentXml: string,
): void {
  const byIndex = new Map<number, number[]>()
  for (const p of placed) {
    if (p.docxIndex === undefined) continue
    byIndex.set(p.docxIndex, [...(byIndex.get(p.docxIndex) ?? []), p.part])
  }
  for (const [index, homes] of byIndex) {
    if (homes.length !== 1) continue
    const el = elements[index]
    if (!el || (el.name !== 'w:p' && el.name !== 'w:sdt')) continue
    const part = homes[0]!
    const xml = parts[part]!
    const original = documentXml.slice(el.start, el.end)
    const was = loneParagraph(original)
    const now = loneParagraph(xml)
    if (!was || !now) continue
    const restored = restoreParagraphControls(
      original.slice(was.start, was.end),
      xml.slice(now.start, now.end),
    )
    parts[part] = xml.slice(0, now.start) + restored + xml.slice(now.end)
  }
}
