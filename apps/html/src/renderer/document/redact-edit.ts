import { MARK_ATTR, MARK_ATTR_PREFIX, collectWithheld, sanitizeLabel } from '../ai/redact'
import { compileOps, rawToDecoded, type HtmlOp } from './ops'
import {
  addedWrappers,
  buildParseMap,
  elementCovering,
  type ElementEntry,
  type ParseMap,
} from './parse-map'
import { applyPatches, type Patch } from './patch'

/**
 * Turning a source selection into the mark that withholds it.
 *
 * `ai/redact.ts` owns the question "what does the model not get to see"; this file
 * owns the other half — "given the characters the reader selected, which of the
 * three marks describes them, and what is the smallest edit that writes it". The
 * split matters: whether a selection is withheld is decided by that module's
 * projection, so the plan produced here is checked against it rather than
 * reimplementing it.
 *
 * ## Why the source view and not the preview
 *
 * A page's secrets are usually not selectable text. They sit in `<script>`
 * strings, in `content=` / `src=` / `onclick=` values, and in comments — none of
 * which a rendered page can put a caret in. The source pane can select all of
 * them, so the menu lives there and the preview is deliberately not offered.
 *
 * ## The three marks, and which selection reaches which
 *
 * | the selection is in | mark | how it is written |
 * |---|---|---|
 * | one attribute's value in a start tag | `data-gx-redact-<name>` | `set_attr` |
 * | a string literal in a `<script>` | `/*gx:redact:label*\/` | a zero-width `Patch` |
 * | one text node | `data-gx-redact` on a new `<span>` | `wrap_text` |
 * | anything else inside one element | `data-gx-redact` on it | `set_attr` |
 *
 * The first three are the shapes the engine can describe. The fourth is the
 * honest fallback for a selection that crosses markup: it withholds more than was
 * selected, so it is only reached when no finer mark fits.
 *
 * ## Why one of the four is a patch and not an op
 *
 * Every op addresses an element by sid — through its start tag, its content, one
 * of its attributes, one of its text nodes. None of them can insert at an
 * arbitrary source offset, and the `<script>` mark has to land in front of one
 * specific literal: inside the quotes the engine's own scan would find the closing
 * quote first and withhold nothing at all. So that one edit is a character-range
 * splice, the same `Patch` primitive the op layer compiles down to, applied
 * through the same door.
 */

/** what to run, once the label is known (or, for a clear, immediately) */
export interface RedactPlan {
  mode: 'mark' | 'clear'
  /** ops for the marks the op vocabulary can express; empty when `patches` carries the edit */
  ops: HtmlOp[]
  /** character-range edits for the one insertion no op addresses */
  patches: Patch[]
}

function plan(mode: 'mark' | 'clear', ops: HtmlOp[] = [], patches: Patch[] = []): RedactPlan {
  return { mode, ops, patches }
}

// ── start tags ──────────────────────────────────────────────────────────────────

interface AttrHit {
  name: string
  /** the whole attribute, leading whitespace included, in source coordinates */
  from: number
  to: number
  /** the value without its quotes; equal to from/to when the attribute has none */
  valueFrom: number
  valueTo: number
  hasValue: boolean
}

/**
 * Every attribute in a start tag, with exact source ranges.
 *
 * The `d` flag is what makes this exact: a value's own capture group reports its
 * indices, whereas deriving them from the match length counts the quote
 * characters and lands a character or two off. `set_attr` writes with the same
 * regex, so reading and writing agree by construction.
 */
const ATTR_SCAN = /(\s+)([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/dgy

function startTagAttrs(xml: string, tagStart: number): AttrHit[] {
  const tagName = /^<[^\s/>]+/.exec(xml)
  if (!tagName) return []
  ATTR_SCAN.lastIndex = tagName[0].length
  const out: AttrHit[] = []
  let m: RegExpExecArray | null
  while ((m = ATTR_SCAN.exec(xml))) {
    const at = m.indices!
    const whole = at[0]!
    // the value groups in the order the pattern lists them: 3 = "…", 4 = '…', 5 = bare.
    // Each one captures the value *without* its quotes, so its own indices are
    // already the value's range — no padding, and no counting the match length.
    const group = m[3] !== undefined ? 3 : m[4] !== undefined ? 4 : m[5] !== undefined ? 5 : 0
    const hasValue = group !== 0
    const value = hasValue ? (at[group] as [number, number]) : whole
    out.push({
      name: m[2]!,
      from: tagStart + whole[0],
      to: tagStart + whole[1],
      valueFrom: tagStart + value[0],
      valueTo: tagStart + value[1],
      hasValue,
    })
  }
  ATTR_SCAN.lastIndex = 0
  return out
}

function attrsOf(source: string, e: ElementEntry): AttrHit[] {
  return startTagAttrs(source.slice(e.startTag[0], e.startTag[1]), e.startTag[0])
}

/** the innermost start tag holding the whole selection */
function startTagAt(map: ParseMap, from: number, to: number): ElementEntry | null {
  let best: ElementEntry | null = null
  for (const e of map.elements) {
    if (e.startTag[0] > from || to > e.startTag[1]) continue
    if (!best || e.startTag[1] - e.startTag[0] < best.startTag[1] - best.startTag[0]) best = e
  }
  return best
}

function scriptAt(map: ParseMap, from: number, to: number): ElementEntry | null {
  return (
    map.elements.find((e) => e.tag === 'script' && e.inner[0] <= from && to <= e.inner[1]) ?? null
  )
}

/**
 * Elements whose text is not markup: a `<span>` written inside one of them is
 * shown to the reader as text, or breaks the script outright. They never get the
 * wrapping mark; the element-level mark is the honest one.
 */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title'])

function textNodeAt(
  map: ParseMap,
  from: number,
  to: number,
): { el: ElementEntry; index: number; node: [number, number] } | null {
  for (const e of map.elements) {
    for (let index = 0; index < e.textNodes.length; index++) {
      const node = e.textNodes[index]!
      if (node[0] <= from && to <= node[1]) return { el: e, index, node }
    }
  }
  return null
}

// ── <script> bodies ────────────────────────────────────────────────────────────

interface ScriptLiteral {
  /** the opening quote: where the mark goes, so the engine's scan finds this literal */
  quote: number
  /** the closing quote, inclusive */
  close: number
  valueFrom: number
  valueTo: number
}

/**
 * Every string literal in a `<script>` body, in order.
 *
 * Same rule the engine reads them back with: a quote opens and closes, a
 * backslash escapes the next character, and a bare newline ends a `'…'` or
 * `"…"` literal but not a template one.
 */
function scriptLiterals(src: string, from: number, to: number): ScriptLiteral[] {
  const out: ScriptLiteral[] = []
  let i = from
  while (i < to) {
    const c = src[i]!
    if (c !== '"' && c !== "'" && c !== '`') {
      i++
      continue
    }
    let j = i + 1
    for (; j < to; j++) {
      if (src[j] === '\\') {
        j++
        continue
      }
      if (src[j] === c) break
      if (src[j] === '\n' && c !== '`') break
    }
    // unterminated: nothing after this point can be read back as a literal
    if (j >= to) break
    out.push({ quote: i, close: j, valueFrom: i + 1, valueTo: j })
    i = j + 1
  }
  return out
}

const SCRIPT_MARK = /\/\*gx:redact:[^]*?\*\//g

function scriptMarks(src: string, from: number, to: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = []
  SCRIPT_MARK.lastIndex = from
  for (let m = SCRIPT_MARK.exec(src); m && m.index < to; m = SCRIPT_MARK.exec(src)) {
    out.push({ start: m.index, end: m.index + m[0].length })
  }
  SCRIPT_MARK.lastIndex = 0
  return out
}

/**
 * The label as it can live inside a JavaScript comment.
 *
 * `sanitizeLabel` makes a label safe to store in an attribute, which is not the
 * same job: one `*` or `/` next to the closing `*\/` would end the comment early
 * and turn the rest of the label into code. A label is the reader's own typing, so
 * it is reduced rather than refused.
 */
// sanitizeLabel already strips the characters that could close a comment, so a
// label is safe in both carriers. Re-reducing it here would be a second rule to
// keep in step with the sanitizer.
const commentLabel = (label: string): string => label

// ── the plan ───────────────────────────────────────────────────────────────────

/**
 * The edit that withholds `[from, to)`, or null when no mark describes it.
 *
 * The two fallbacks both withhold *more* than was selected — the element's whole
 * content, or the whole `<script>` when the selection was code with no literal to
 * anchor to — and both are deliberate. The reader asked for these characters not
 * to reach a model, and quietly handing them over because the ideal mark was not
 * available is the one failure this feature exists to prevent. A null is
 * reserved for the case where nothing at all can be written: a void element, which
 * has no content, and a label that sanitizes away.
 */
export function redactMarkPlan(
  source: string,
  map: ParseMap,
  from: number,
  to: number,
  rawLabel: string,
): RedactPlan | null {
  const label = sanitizeLabel(rawLabel)
  if (!label || to <= from) return null
  const { hidden, open } = openIn(source, map, from, to)
  if (hidden && open.length === 0) return null

  const read = reader()
  const whole = (made: RedactPlan | null): RedactPlan | null =>
    made && hidesAll(source, map, made, from, to, read) ? made : null
  // hidden only in part: what is still open gets a mark, what has one keeps it
  const rest = hidden ? whole(marksFor(source, map, open, label, read)) : null
  if (rest) return rest
  const script = scriptAt(map, from, to)
  const strings =
    script && !startTagAt(map, from, to) ? stringMarks(source, map, script, from, to, label) : null
  if (strings) return strings
  const first = whole(markPlan(source, map, from, to, label, read))
  const words = openPieces(source, map, from, to)
  if (first || words.length === 0) return first
  // the nearest element that can hide all of it
  let e = elementCovering(map, from, to)
  while (e) {
    const made = covers(e, from, to) ? whole(elementMark(source, e, from, to, label)) : null
    if (made) return made
    e = map.bySid.get(e.parentSid ?? -1) ?? null
  }
  // no element is around all of it: each piece by itself, or nothing at all
  return whole(marksFor(source, map, words, label, read))
}

/** `buildParseMap` for the sources one plan tries; the last one is kept, it is asked for again */
function reader(): (text: string) => ParseMap {
  let last: { text: string; map: ParseMap } | undefined
  return (text) => {
    if (last?.text !== text) last = { text, map: buildParseMap(text, 0, null) }
    return last.map
  }
}

/**
 * Whether `made` hides every word of `[from, to)` from the model, and leaves the page as
 * it is. Asked of the edited source, by what the model is given of it.
 */
function hidesAll(
  source: string,
  map: ParseMap,
  made: RedactPlan,
  from: number,
  to: number,
  read: (text: string) => ParseMap,
): boolean {
  const compiled = compileOps(source, map, made.ops)
  if (compiled.errors.length > 0) return false
  const patches = [...compiled.patches, ...made.patches]
  const after = applyPatches(source, patches)
  const page = read(after)
  if (addedWrappers(map, page, MARK_ATTR) === null) return false
  // a mark only adds to the source, so the selection is found again by what went in before it
  const moved = (at: number, along: boolean): number =>
    patches.reduce((n, p) => (p.from < at || (along && p.from === at) ? n + p.text.length : n), at)
  return openPieces(after, page, moved(from, false), moved(to, true)).length === 0
}

function markPlan(
  source: string,
  map: ParseMap,
  from: number,
  to: number,
  label: string,
  read: (text: string) => ParseMap,
): RedactPlan | null {
  // 1. a value inside a start tag — `src=`, `content=`, `onclick=`, `data-*=`.
  // The whole attribute counts, not only its value: in the source the natural
  // gesture is to drag over `src="…"`, name and quotes included.
  const owner = startTagAt(map, from, to)
  if (owner) {
    // a mark of ours is no value of the page, and gets no mark of its own
    const hit = attrsOf(source, owner).find(
      (a) => a.hasValue && !a.name.startsWith(MARK_ATTR) && a.from <= from && to <= a.to,
    )
    if (hit) return plan('mark', [attrMark(owner.sid, hit, label)])
    // the tag itself rather than one of its values: withhold the element's content.
    if (owner.inner[0] === owner.inner[1]) {
      // A void element has no content, and a mark on an empty range is inert —
      // the projection drops it. What a void element *does* carry is its
      // attributes, and for an `<img>` that is the whole payload. Returning
      // null here would make the command look like it did nothing, so a
      // selection covering the whole tag withholds every value on it instead.
      const valued = openValues(source, owner)
      if (valued.length === 0) return null
      return plan(
        'mark',
        valued.map((a) => attrMark(owner.sid, a, label)),
      )
    }
    return elementMark(source, owner, from, to, label)
  }

  // 2. one text node: wrap the range, addressed in decoded offsets
  const tn = textNodeAt(map, from, to)
  if (tn && !RAW_TEXT.has(tn.el.tag) && !takesInTag(map, from, to))
    return textMarks(source, map, [{ ...tn, from, to }], [], label, read)

  // 3. anything else inside a single element: withhold its content, and the values
  // of its own tag that are selected with it
  const covering = elementCovering(map, from, to)
  return covering ? elementMark(source, covering, from, to, label) : null
}

/** Whether a tag lies in `[from, to)`: words around a table can be one text node with it. */
const takesInTag = (map: ParseMap, from: number, to: number): boolean =>
  map.elements.some(
    ({ range, inner }) =>
      (range[0] < to && from < inner[0]) ||
      (inner[1] < range[1] && inner[1] < to && from < range[1]),
  )

/**
 * A value inside a <script>: the comment goes in front of the literal. Code beside the
 * strings stays as it is; null when there is no open string, then the whole script goes.
 */
function stringMarks(
  source: string,
  map: ParseMap,
  script: ElementEntry,
  from: number,
  to: number,
  label: string,
): RedactPlan | null {
  const lits = scriptLiterals(source, script.inner[0], script.inner[1])
  const spans = collectWithheld(source, map)
  const isOpen = (l: ScriptLiteral): boolean =>
    l.valueFrom < l.valueTo && !spans.some((s) => s.rawFrom <= l.valueFrom && l.valueTo <= s.rawTo)
  // every string the selection touches, or the next one when it touches none
  const touched = lits.filter((l) => l.quote < to && from <= l.close)
  const next = touched.length > 0 ? null : lits.find((l) => l.quote >= from)
  const strings = (next ? [next] : touched).filter(isOpen)
  if (strings.length === 0) return null
  return plan(
    'mark',
    [],
    strings.map(({ quote }) => ({
      from: quote,
      to: quote,
      text: `/*gx:redact:${commentLabel(label)}*/`,
    })),
  )
}

/** the values of a start tag that no mark hides; a mark of ours is no value of the page */
function openValues(source: string, e: ElementEntry): AttrHit[] {
  const attrs = attrsOf(source, e)
  const names = new Set(attrs.map((a) => a.name))
  return attrs.filter(
    (a) =>
      a.hasValue &&
      a.valueFrom < a.valueTo &&
      !a.name.startsWith(MARK_ATTR) &&
      !names.has(MARK_ATTR_PREFIX + a.name),
  )
}

const attrMark = (sid: number, attr: AttrHit, label: string): HtmlOp => ({
  op: 'set_attr',
  sid,
  name: MARK_ATTR_PREFIX + attr.name,
  value: label,
})

/** some words of one text node */
interface Words extends NonNullable<ReturnType<typeof textNodeAt>> {
  from: number
  to: number
}

function textMark(source: string, { el, index, node, from, to }: Words, label: string): HtmlOp {
  const raw = source.slice(node[0], node[1])
  return {
    op: 'wrap_text',
    sid: el.sid,
    index,
    // an entity that is selected in part goes whole
    start: rawToDecoded(raw, from - node[0], true),
    end: rawToDecoded(raw, to - node[0]),
    tag: 'span',
    attrs: { [MARK_ATTR]: label },
  }
}

/**
 * A mark around each of the `words`. Where the page would be read differently with a
 * span there, as in a list, a drawing or a table outside its cells, the element that
 * holds the words gets the mark instead: the parser drops the span, or ends the
 * drawing at it. That is asked of the parser and not of a list of tags.
 */
function textMarks(
  source: string,
  map: ParseMap,
  words: readonly Words[],
  values: readonly HtmlOp[],
  label: string,
  read: (text: string) => ParseMap,
): RedactPlan {
  const wraps = (some: readonly Words[]): HtmlOp[] => some.map((w) => textMark(source, w, label))
  const fits = (some: readonly Words[]): boolean => {
    if (some.length === 0) return true
    const { patches, errors } = compileOps(source, map, wraps(some))
    if (errors.length > 0) return false
    const added = addedWrappers(map, read(applyPatches(source, patches)), MARK_ATTR)
    return added === some.length
  }
  const plain = words.filter(({ el }) => !RAW_TEXT.has(el.tag))
  let wrapped = plain
  if (!fits(plain)) {
    // the tags around the words decide, so one look for each kind of place is enough
    const kinds = new Map<string, Words[]>()
    for (const w of plain) {
      const kind = w.el.path.replace(/:nth-of-type\(\d+\)/g, '')
      kinds.set(kind, [...(kinds.get(kind) ?? []), w])
    }
    const good = kinds.size > 1 ? [...kinds.values()].filter(fits) : []
    wrapped = good.flat()
    if (good.length > 1 && !fits(wrapped)) wrapped = []
  }
  const around = new Set(wrapped)
  const holders = new Set<ElementEntry>()
  for (const w of words) {
    if (around.has(w)) continue
    // by the source: the parser moves words in a table outside its cells further out
    const holder = elementCovering(map, w.from, w.to)
    if (holder) holders.add(holder)
  }
  const ops = [...values, ...wraps(wrapped)]
  const inside: Patch[] = []
  for (const e of holders) {
    if (isBareSpan(source, e)) inside.push(...innerWrap(e, label))
    else ops.push({ op: 'set_attr', sid: e.sid, name: MARK_ATTR, value: label })
  }
  if (inside.length === 0) return plan('mark', ops)
  // both kinds in one edit; what does not compile is no plan
  const { patches, errors } = compileOps(source, map, ops)
  return plan('mark', [], errors.length > 0 ? [] : [...patches, ...inside])
}

/**
 * A span of the author's without attributes. With our mark on it nobody could tell it
 * from a wrapper of ours, and showing the words again would take it away.
 */
const isBareSpan = (source: string, e: ElementEntry): boolean =>
  e.tag === 'span' && attrsOf(source, e).length === 0

/** A wrapper of ours around all that such a span holds. */
const innerWrap = ({ inner }: ElementEntry, label: string): Patch[] => [
  {
    from: inner[0],
    to: inner[0],
    text: `<span ${MARK_ATTR}="${label.replace(/&/g, '&amp;')}">`,
  },
  { from: inner[1], to: inner[1], text: '</span>' },
]

const covers = ({ range }: ElementEntry, from: number, to: number): boolean =>
  range[0] <= from && to <= range[1]

/** Withholds an element's content, and the values of its start tag the selection takes in. */
function elementMark(
  source: string,
  e: ElementEntry,
  from: number,
  to: number,
  label: string,
): RedactPlan | null {
  if (isBareSpan(source, e)) return plan('mark', [], innerWrap(e, label))
  const ops = openValues(source, e)
    .filter((a) => a.from < to && from < a.to)
    .map((a) => attrMark(e.sid, a, label))
  if (!attrsOf(source, e).some((a) => a.name === MARK_ATTR))
    ops.push({ op: 'set_attr', sid: e.sid, name: MARK_ATTR, value: label })
  return ops.length > 0 ? plan('mark', ops) : null
}

/** Code between two strings that says nothing: commas, brackets, strings without a letter in them. */
const SEPARATORS = /^(?:[\s,;:+()[\]{}]|""|''|``)*$/

/**
 * What of `[from, to)` the model still reads, in order, and whether anything there is
 * `hidden`. Tags, the marks themselves and blanks say nothing, so a whole element is
 * hidden when its content and its values are.
 */
function openIn(
  source: string,
  map: ParseMap,
  from: number,
  to: number,
): { hidden: boolean; open: [number, number][] } {
  const spans = collectWithheld(source, map).filter((s) => s.rawFrom < to && from < s.rawTo)
  return spans.length > 0
    ? { hidden: true, open: openPieces(source, map, from, to, spans) }
    : { hidden: false, open: [[from, to]] }
}

/** What of `[from, to)` the model still reads, in order. */
function openPieces(
  source: string,
  map: ParseMap,
  from: number,
  to: number,
  spans = collectWithheld(source, map),
): [number, number][] {
  const touches = ([a, b]: readonly [number, number]): boolean => a < to && from < b
  const closed: [number, number][] = spans.map(({ kind, rawFrom, rawTo }) =>
    // the quotes of a string go with it
    kind === 'literal' ? [rawFrom - 1, rawTo + 1] : [rawFrom, rawTo],
  )
  const scripts: [number, number][] = []
  for (const e of map.elements) {
    if (!touches(e.range)) continue
    let at = e.startTag[0]
    for (const attr of attrsOf(source, e)) {
      if (!attr.hasValue || attr.name.startsWith(MARK_ATTR)) continue
      closed.push([at, attr.valueFrom])
      at = attr.valueTo
    }
    closed.push([at, e.startTag[1]], [e.inner[1], e.range[1]])
    if (e.tag === 'script') {
      scripts.push(e.inner)
      for (const mark of scriptMarks(source, e.inner[0], e.inner[1]))
        closed.push([mark.start, mark.end])
    }
  }
  const open: [number, number][] = []
  const piece = (a: number, b: number): void => {
    const text = source.slice(a, b)
    const inScript = scripts.some((s) => s[0] <= a && b <= s[1])
    if (inScript ? !SEPARATORS.test(text) : text.trim()) open.push([a, b])
  }
  let at = from
  for (const [a, b] of closed.sort((x, y) => x[0] - y[0])) {
    if (a >= to) break
    if (a > at) piece(at, a)
    at = Math.max(at, b)
  }
  if (at < to) piece(at, to)
  return open
}

/** Whether `[from, to)` is withheld from edge to edge. */
export function isWithheld(source: string, map: ParseMap, from: number, to: number): boolean {
  const { hidden, open } = openIn(source, map, from, to)
  return hidden && open.length === 0
}

/**
 * A mark for each of the `open` pieces, or null when one of them is no value and no
 * plain words: a comment, a piece of a script.
 */
function marksFor(
  source: string,
  map: ParseMap,
  open: readonly (readonly [number, number])[],
  label: string,
  read: (text: string) => ParseMap,
): RedactPlan | null {
  const first = open[0]?.[0] ?? 0
  const last = open.at(-1)?.[1] ?? 0
  // what can take a mark there, in the order of the file, as the pieces are
  const ops: HtmlOp[] = []
  const words: Words[] = []
  const places: { from: number; to: number; take: (a: number, b: number) => void }[] = []
  for (const el of map.elements) {
    if (el.range[0] >= last || first >= el.range[1]) continue
    for (const a of openValues(source, el))
      places.push({
        from: a.valueFrom,
        to: a.valueTo,
        take: () => ops.push(attrMark(el.sid, a, label)),
      })
    if (el.tag === 'script') continue
    el.textNodes.forEach((node, index) =>
      places.push({
        from: node[0],
        to: node[1],
        take: (a, b) => words.push({ el, index, node, from: a, to: b }),
      }),
    )
  }
  // words around a table can be one text node with it, so the smaller place comes first
  places.sort((x, y) => x.to - y.to || y.from - x.from)
  let at = 0
  for (const [a, b] of open) {
    while (at < places.length && places[at]!.to < b) at++
    const place = places[at]
    if (!place || place.from > a) return null
    place.take(a, b)
  }
  return textMarks(source, map, words, ops, label, read)
}

/**
 * The edit that *un*-withholds everything `[from, to)` touches, or null when nothing
 * is withheld there.
 *
 * It goes by the marks and not by what the projection withholds: a mark inside
 * another one says nothing there, and would still hide its words when the outer one
 * is gone. The test is overlap, not containment, so selecting the wrapper the mark
 * came with clears it too — but a selection that stops at the start tag is left alone.
 */
export function redactClearPlan(
  source: string,
  map: ParseMap,
  from: number,
  to: number,
): RedactPlan | null {
  if (to <= from) return null
  const touches = (a: number, b: number): boolean => from < b && a < to
  const ops: HtmlOp[] = []
  // a <script> string: the comment is the mark, so the comment is what goes
  const patches: Patch[] = []
  for (const e of map.elements) {
    if (!touches(e.range[0], e.range[1])) continue
    const attrs = attrsOf(source, e)
    const own = attrs.some((a) => a.name === MARK_ATTR) && touches(e.inner[0], e.inner[1])
    // A wrapper this feature created goes away whole, so the source is what it was.
    // An element with anything of the author's on it stays, and only loses its marks.
    if (own && e.tag === 'span' && attrs.length === 1) {
      ops.push({ op: 'unwrap', sid: e.sid })
      continue
    }
    if (own) ops.push({ op: 'set_attr', sid: e.sid, name: MARK_ATTR, value: null })
    for (const mark of attrs) {
      if (!mark.name.startsWith(MARK_ATTR_PREFIX)) continue
      const target = attrs.find((a) => a.name === mark.name.slice(MARK_ATTR_PREFIX.length))
      if (target?.hasValue && touches(target.valueFrom, target.valueTo))
        ops.push({ op: 'set_attr', sid: e.sid, name: mark.name, value: null })
    }
    if (e.tag !== 'script') continue
    const lits = scriptLiterals(source, e.inner[0], e.inner[1])
    for (const mark of scriptMarks(source, e.inner[0], e.inner[1])) {
      const lit = lits.find((l) => l.quote >= mark.end)
      // loose about the quotes: a string with them is the same gesture as the words in it
      if (lit && lit.quote < to && from <= lit.close)
        patches.push({ from: mark.start, to: mark.end, text: '' })
    }
  }
  if (patches.length === 0) return ops.length > 0 ? plan('clear', ops) : null
  // both kinds in one edit, so that one undo brings them back
  const compiled = compileOps(source, map, ops)
  return compiled.errors.length > 0
    ? plan('clear', ops)
    : plan('clear', [], [...compiled.patches, ...patches])
}
