/**
 * Find & Replace engine: query compilation (literal / Word wildcards / regex),
 * width and case folding, document scanning and replacement expansion. Pure
 * functions over ProseMirror documents so the panel stays thin and testable.
 */
import type { Node as PmNode } from '@tiptap/pm/model'

export type FindMode = 'literal' | 'wildcard' | 'regex'

export interface FindOptions {
  matchCase: boolean
  wholeWord: boolean
  mode?: FindMode
  /** Word's "match byte": half- and full-width forms are distinct only when on */
  matchWidth?: boolean
}

export interface FindMatch {
  from: number
  to: number
  /** matched text as it appears in the document */
  text: string
  /** capture groups (regex / wildcard modes) */
  groups: string[] | null
  /** flattened text of the owning block, for result previews */
  blockText: string
  /** match offset inside blockText */
  offset: number
}

export interface CompiledQuery {
  mode: FindMode
  /** null only for the plain literal fast path */
  re: RegExp | null
  needle: string
  /** true when the pattern must sit at the start / end of a paragraph (^p anchors) */
  anchorStart: boolean
  anchorEnd: boolean
}

export type CompileResult = { ok: true; query: CompiledQuery } | { ok: false; error: string }

/** how many matches the results list renders before it says "showing first N" */
export const RESULTS_LIST_CAP = 500
/** above this many hits only the active one is decorated (decorating thousands of ranges stalls typing) */
export const HIGHLIGHT_CAP = 2000

const WORD_CHAR = '[\\p{L}\\p{N}_]'
/** flattened stand-in for a non-text leaf (image, field, note mark): never part of a match */
export const LEAF_CHAR = '\u0000'
/** flattened stand-in for a hard break; `^l` finds it, `?` / `*` do not */
export const BREAK_CHAR = '\n'
/** wildcard `?`: any character that is not a leaf or a break */
const ANY_CHAR = '[^\\u0000\\n]'
const wordBefore = /[\p{L}\p{N}_]$/u
const wordAfter = /^[\p{L}\p{N}_]/u

/** length-preserving lowercase: chars whose lowercase grows ('İ' → 'i̇') stay as-is so match offsets never shift */
export function foldCase(s: string): string {
  if (!/[^\p{ASCII}]/u.test(s)) return s.toLowerCase()
  return s.replace(/\p{Changes_When_Lowercased}/gu, (ch) => {
    const lower = ch.toLowerCase()
    return lower.length === ch.length ? lower : ch
  })
}

/** Retain contextual lowercase (e.g. Greek final sigma) for operations that
 * historically use it, but never return offsets into an expanded character. */
export function lowerForSourceOffsets(s: string): string {
  const lower = s.toLowerCase()
  if (lower.length === s.length) return lower
  let offset = 0
  let out = ''
  for (const ch of s) {
    const width = ch.toLowerCase().length
    out += width === ch.length ? lower.slice(offset, offset + width) : ch
    offset += width
  }
  return out
}

/**
 * Length-preserving width folding (Word's "match byte" off): full-width ASCII
 * and the ideographic space become their half-width forms, half-width katakana
 * their full-width base letters. Voiced-sound marks stay separate characters so
 * offsets never shift (a half-width GA folds to KA + mark, not to one GA).
 */
export function foldWidth(s: string): string {
  return s.replace(/[\u3000\uff01-\uff5e\uff66-\uff9f]/g, (ch) => {
    const c = ch.charCodeAt(0)
    if (c === 0x3000) return ' '
    if (c <= 0xff5e) return String.fromCharCode(c - 0xfee0)
    if (c >= 0xff9e) return String.fromCharCode(0x309b + c - 0xff9e)
    return ch.normalize('NFKC')
  })
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/**
 * Word special codes shared by all modes (`^t` tab, `^#` digit, …). `^p` is
 * returned as the marker 'P' so the caller can turn it into a paragraph anchor.
 */
function caretCode(code: string): string | 'P' | null {
  switch (code) {
    case 'p':
    case '13':
      return 'P'
    case 't':
    case '9':
      return '\\t'
    case 'l':
    case '11':
      return '\\n'
    case 's':
      return '\\u00a0'
    case '~':
      return '\\u2011'
    case '-':
      return '\\u00ad'
    case '^':
      return '\\^'
    case '#':
      return '\\d'
    case '$':
      return '\\p{L}'
    case 'w':
      return '[ \\t\\u00a0]+'
    case '?':
      return ANY_CHAR
    default: {
      if (/^\d{1,4}$/.test(code)) return `\\u{${Number(code).toString(16)}}`
      return null
    }
  }
}

/** reads a `^` code at index i (after the caret); returns [translation, consumed] */
function readCaret(src: string, i: number): [string | 'P' | null, number] {
  const digits = /^\d{1,4}/.exec(src.slice(i))
  if (digits) {
    const t = caretCode(digits[0])
    if (t) return [t, digits[0].length]
  }
  const one = src[i]
  if (one === undefined) return [null, 0]
  return [caretCode(one), 1]
}

interface Translated {
  source: string
  anchorStart: boolean
  anchorEnd: boolean
}

/**
 * Word wildcard syntax → JS regex source. `?` any character, `*` any run
 * (shortest, like Word), `[a-z]` sets, `[!x]` negation, `<` `>` word start /
 * end, `@` one or more, `{n,m}` repeats, `(…)` groups, `\x` literal.
 */
export function wildcardToRegExp(
  pattern: string,
  fold: (ch: string) => string = (ch) => ch,
): Translated | { error: string } {
  let out = ''
  let anchorStart = false
  let anchorEnd = false
  let depth = 0
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    switch (ch) {
      case '\\': {
        const next = pattern[i + 1]
        if (next === undefined) return { error: 'trailing-backslash' }
        out += escapeRe(next)
        i++
        break
      }
      case '?':
        out += ANY_CHAR
        break
      case '*':
        out += `${ANY_CHAR}*?`
        break
      case '@':
        if (!out) return { error: 'nothing-to-repeat' }
        out += '+'
        break
      case '<':
        out += `(?<!${WORD_CHAR})(?=${WORD_CHAR})`
        break
      case '>':
        out += `(?<=${WORD_CHAR})(?!${WORD_CHAR})`
        break
      case '(':
        depth++
        out += '('
        break
      case ')':
        if (depth === 0) return { error: 'unbalanced-paren' }
        depth--
        out += ')'
        break
      case '[': {
        const close = pattern.indexOf(']', i + 2)
        if (close === -1) return { error: 'unbalanced-bracket' }
        let body = pattern.slice(i + 1, close)
        let negate = false
        if (body.startsWith('!')) {
          negate = true
          body = body.slice(1)
        }
        if (!body) return { error: 'empty-set' }
        const set = fold(body).replace(/[\\\]^]/g, '\\$&')
        out += negate ? `[^${set}\\u0000\\n]` : `[${set}]`
        i = close
        break
      }
      case '{': {
        const m = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(i))
        if (!m || !out) return { error: 'bad-repeat' }
        out += m[0]
        i += m[0].length - 1
        break
      }
      case '^': {
        const [t, used] = readCaret(pattern, i + 1)
        if (t === null) return { error: 'bad-caret-code' }
        if (t === 'P') {
          if (i === 0) anchorStart = true
          else if (i + 1 + used === pattern.length) anchorEnd = true
          else return { error: 'paragraph-mark-position' }
        } else out += t
        i += used
        break
      }
      default:
        out += escapeRe(fold(ch))
    }
  }
  if (depth !== 0) return { error: 'unbalanced-paren' }
  return { source: out, anchorStart, anchorEnd }
}

/** literal text with Word's `^` codes (`^t`, `^p`, `^?`, …) → regex source */
function literalToRegExp(
  text: string,
  fold: (ch: string) => string,
): Translated | { error: string } {
  let out = ''
  let anchorStart = false
  let anchorEnd = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch !== '^') {
      out += escapeRe(fold(ch))
      continue
    }
    const [t, used] = readCaret(text, i + 1)
    if (t === null) return { error: 'bad-caret-code' }
    if (t === 'P') {
      if (i === 0) anchorStart = true
      else if (i + 1 + used === text.length) anchorEnd = true
      else return { error: 'paragraph-mark-position' }
    } else out += t
    i += used
  }
  return { source: out, anchorStart, anchorEnd }
}

export function compileFind(query: string, opts: FindOptions): CompileResult {
  const mode: FindMode = opts.mode ?? 'literal'
  if (!query) return { ok: false, error: 'empty' }
  // `d` exposes group indices so captures can be read from the unfolded text
  const flags = `dgu${opts.matchCase ? '' : 'i'}`
  const fold = opts.matchWidth ? (ch: string) => ch : foldWidth
  const finish = (t: Translated): CompileResult => {
    const source = `${t.anchorStart ? '^' : ''}${t.source}${t.anchorEnd ? '$' : ''}`
    try {
      return {
        ok: true,
        query: {
          mode,
          re: new RegExp(source, flags),
          needle: query,
          anchorStart: t.anchorStart,
          anchorEnd: t.anchorEnd,
        },
      }
    } catch {
      return { ok: false, error: 'invalid-pattern' }
    }
  }
  if (mode === 'regex') {
    return finish({ source: foldPatternWidth(query, fold), anchorStart: false, anchorEnd: false })
  }
  if (mode === 'wildcard') {
    const t = wildcardToRegExp(query, fold)
    return 'error' in t ? { ok: false, error: t.error } : finish(t)
  }
  if (!query.includes('^')) {
    return {
      ok: true,
      query: { mode, re: null, needle: query, anchorStart: false, anchorEnd: false },
    }
  }
  const t = literalToRegExp(query, fold)
  return 'error' in t ? { ok: false, error: t.error } : finish(t)
}

/**
 * Width-fold a regex source without changing its meaning: a full-width char
 * whose half-width twin is a regex metacharacter stays as typed.
 */
export function foldPatternWidth(source: string, fold: (ch: string) => string): string {
  let out = ''
  for (const ch of source) {
    const f = fold(ch)
    out += f !== ch && /[.*+?^${}()|[\]\\/]/.test(f) ? ch : f
  }
  return out
}

interface FlatBlock {
  text: string
  base: number
  /** Only needed if flattening hides content inside an inline object. */
  posAt?: number[]
}

function flattenBlock(node: PmNode, pos: number): FlatBlock {
  const base = pos + 1
  if (node.childCount === 1 && node.firstChild?.isText) return { text: node.firstChild.text!, base }
  let text = ''
  node.forEach((child) => {
    text += child.isText ? child.text : child.type.name === 'hardBreak' ? BREAK_CHAR : LEAF_CHAR
  })
  // Text, marks and ordinary leaves all use the same UTF-16 offsets as ProseMirror.
  if (text.length === node.content.size) return { text, base }
  const posAt: number[] = []
  node.forEach((child, offset) => {
    const length = child.isText ? child.nodeSize : 1
    for (let k = 0; k < length; k++) posAt.push(base + offset + k)
  })
  return { text, base, posAt }
}

function foldHaystack(text: string, opts: FindOptions, forRegex: boolean): string {
  let h = text
  if (!opts.matchWidth) h = foldWidth(h)
  // regexes carry the `i` flag; the literal path folds both sides itself
  if (!forRegex && !opts.matchCase) h = foldCase(h)
  return h
}

// A Unicode regexp resumes at a code point boundary, including after an empty match.
function nextCodePoint(text: string, at: number): number {
  return at + ((text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1)
}

function scanBlock(flat: FlatBlock, q: CompiledQuery, opts: FindOptions, out: FindMatch[]): void {
  const { text, base, posAt } = flat
  /** records the hit; false when it is rejected so the caller can retry from the next char */
  const push = (start: number, len: number, groups: string[] | null): boolean => {
    if (len <= 0) return false
    // a regex `.` or `[^x]` can swallow an image / field stand-in; those are not characters
    if (text.slice(start, start + len).includes(LEAF_CHAR)) return false
    if (
      opts.wholeWord &&
      (wordBefore.test(text.slice(Math.max(0, start - 2), start)) ||
        wordAfter.test(text.slice(start + len, start + len + 2)))
    )
      return false
    out.push({
      from: posAt ? posAt[start] : base + start,
      to: posAt ? posAt[start + len - 1] + 1 : base + start + len,
      text: text.slice(start, start + len),
      groups,
      blockText: text,
      offset: start,
    })
    return true
  }
  if (!q.re) {
    const haystack = foldHaystack(text, opts, false)
    const needle = foldHaystack(q.needle, opts, false)
    let i = 0
    while ((i = haystack.indexOf(needle, i)) !== -1) {
      i += push(i, needle.length, null) ? needle.length : 1
    }
    return
  }
  const haystack = foldHaystack(text, opts, true)
  q.re.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = q.re.exec(haystack)) !== null) {
    if (m[0].length === 0) {
      q.re.lastIndex = nextCodePoint(haystack, m.index)
      continue
    }
    // folding is one-to-one per char, so folded indices address the original text
    const spans = m.indices ?? []
    const groups =
      m.length > 1 ? spans.slice(1).map((sp) => (sp ? text.slice(sp[0], sp[1]) : '')) : null
    // a rejected span may hide a shorter valid hit inside it: rescan from its second char
    if (!push(m.index, m[0].length, groups)) q.re.lastIndex = nextCodePoint(haystack, m.index)
  }
}

/** protected regions are read-only: Word skips them, so do we */
const isSearchable = (node: PmNode) => node.type.name !== 'docProtected'

/** collect matches in every textblock of `doc` (synchronous) */
export function findInDoc(doc: PmNode, q: CompiledQuery, opts: FindOptions): FindMatch[] {
  const out: FindMatch[] = []
  doc.descendants((node, pos) => {
    if (!isSearchable(node)) return false
    if (!node.isTextblock) return true
    scanBlock(flattenBlock(node, pos), q, opts, out)
    return false
  })
  return out
}

/** documents above this node size scan in time-sliced chunks so typing stays responsive (tests lower it) */
export const SCAN_THRESHOLD = { nodeSize: 400_000 }
const SLICE_BUDGET_MS = 12

/**
 * Time-sliced scan over the top-level blocks; resolves with all matches, or
 * null when `signal` is aborted (a newer query superseded this one).
 */
export function findInDocAsync(
  doc: PmNode,
  q: CompiledQuery,
  opts: FindOptions,
  signal: { aborted: boolean },
): Promise<FindMatch[] | null> {
  return new Promise((resolve) => {
    const out: FindMatch[] = []
    let index = 0
    let offset = 0
    const step = () => {
      if (signal.aborted) return resolve(null)
      const t0 = performance.now()
      while (index < doc.childCount) {
        const child = doc.child(index)
        if (isSearchable(child)) {
          if (child.isTextblock) scanBlock(flattenBlock(child, offset), q, opts, out)
          else
            child.descendants((node, pos) => {
              if (!isSearchable(node)) return false
              if (!node.isTextblock) return true
              scanBlock(flattenBlock(node, offset + 1 + pos), q, opts, out)
              return false
            })
        }
        offset += child.nodeSize
        index++
        if (performance.now() - t0 > SLICE_BUDGET_MS) return void setTimeout(step, 0)
      }
      resolve(out)
    }
    step()
  })
}

/**
 * Replacement text for one match. Segments are separated where the template
 * asks for a paragraph mark (`^p`): the caller splits the block there.
 * Regex mode: `$1`…`$9`, `$&`, `$$`, `\1`…`\9`. Wildcard / literal: `\1`…`\9`,
 * `^&` (the found text), `^t`, `^p`, `\\`.
 */
export function expandReplacement(template: string, m: FindMatch, mode: FindMode): string[] {
  const segs: string[] = ['']
  const add = (s: string) => {
    segs[segs.length - 1] += s
  }
  const group = (n: number) => (n === 0 ? m.text : (m.groups?.[n - 1] ?? ''))
  for (let i = 0; i < template.length; i++) {
    const ch = template[i]
    const next = template[i + 1]
    if (ch === '\\' && next !== undefined) {
      if (/[1-9]/.test(next)) add(group(Number(next)))
      else add(next)
      i++
      continue
    }
    if (mode === 'regex' && ch === '$' && next !== undefined) {
      if (/[1-9]/.test(next)) add(group(Number(next)))
      else if (next === '&') add(m.text)
      else if (next === '$') add('$')
      else {
        add(ch)
        continue
      }
      i++
      continue
    }
    if (ch === '^' && next !== undefined) {
      if (next === '&') add(m.text)
      else if (next === 'p') segs.push('')
      else if (next === 't') add('\t')
      else if (next === 'l') add('\n')
      else if (next === 's') add(' ')
      else if (next === '~') add('‑')
      else if (next === '^') add('^')
      else {
        add(ch)
        continue
      }
      i++
      continue
    }
    add(ch)
  }
  return segs
}

/** `radius` characters of block text on either side of a match, with ellipses */
export function matchContext(
  m: FindMatch,
  radius = 30,
): { before: string; hit: string; after: string } {
  const start = Math.max(0, m.offset - radius)
  const end = Math.min(m.blockText.length, m.offset + m.text.length + radius)
  const clean = (s: string) => s.replaceAll(LEAF_CHAR, ' ').replaceAll(BREAK_CHAR, ' ')
  return {
    before: (start > 0 ? '…' : '') + clean(m.blockText.slice(start, m.offset)),
    hit: clean(m.text),
    after:
      clean(m.blockText.slice(m.offset + m.text.length, end)) +
      (end < m.blockText.length ? '…' : ''),
  }
}
