/**
 * What a write is about to do, for the card of "ask": the HTML editor shows no preview. Each line
 * is plain words: what is quoted and in which section, never a tag, a style's name or an element's
 * id. What goes is said as going, and hidden words stay hidden.
 */
import type { AgentToolCall, MindChange } from '@genoffice/agent-core'
import { mindExcerpt, mindText, type MindStringKey } from '@genoffice/ui'
import type { Lang } from '@genoffice/i18n'

import { isDocEmpty } from '../document/blank'
import type { ElementEntry, ParseMap } from '../document/parse-map'
import { buildProjection } from './redact'

export interface DescribedPage {
  text: string
  map: ParseMap
  lang: Lang
}

const HEADING = /^h[1-6]$/

/** tags that end a run of words; the others stand inside one */
const BLOCK_TAG =
  /<\/?(?:address|article|aside|blockquote|br|caption|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"' }

/** the runs of words a fragment of source shows */
const runsOf = (html: string): string[] =>
  html
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(BLOCK_TAG, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot);/g, (_, name: string) => ENTITIES[name]!)
    .split('\n')
    .map((run) => run.replace(/\s+/g, ' ').trim())
    .filter((run) => run !== '')

const wordsOf = (html: string): string => runsOf(html).join(' ')

/** words alone, padded so that a whole word is found and a part of one is not */
const bare = (words: string): string => ` ${words.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `

/** the runs of `was` that `now` no longer holds; each word of `now` answers for one only */
const lostRuns = (was: string, now: string): string[] => {
  let left = bare(wordsOf(now))
  return runsOf(was).filter((run) => {
    const sought = bare(run)
    const at = left.indexOf(sought)
    if (at < 0) return true
    left = `${left.slice(0, at)} ${left.slice(at + sought.length)}`
    return false
  })
}

const count = (html: string, pattern: RegExp): number => html.match(pattern)?.length ?? 0

const ANY_TAG = /<[a-z]/gi
const PICTURE = /<(?:img|svg)\b/gi
const TABLE = /<table\b/gi
/** what a fragment shows or points to beside its words and pictures */
const OTHER_HELD = [
  /<(?:video|audio|iframe|canvas|object|embed)\b/gi,
  /\s(?:src|srcset|href|poster|data)\s*=/gi,
]
const SOURCES = /\ssrc(?:set)?\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi

/** a picture that was not there, or another one in the place of one */
const newPicture = (was: string, now: string): boolean =>
  count(now, PICTURE) > count(was, PICTURE) ||
  (count(now, PICTURE) > 0 && (now.match(SOURCES) ?? []).some((source) => !was.includes(source)))

const TABLES = /<table\b[\s\S]*?<\/table>/gi
const ROWS = /<tr\b[\s\S]*?<\/tr>/gi
const ROW = /<tr\b/gi

const rowsOf = (html: string): string[] =>
  (html.match(ROWS) ?? []).map((row) => runsOf(row)[0] ?? '')

/** the tables or rows of `was` that none of `now` answers for: each takes the one it is most like */
const missing = (was: readonly string[], now: readonly string[]): string[] => {
  const left = was.map((html) => ({ html, runs: runsOf(html) }))
  // what reads the same, cell for cell, answers for itself before any likeness is weighed
  const changed = now.filter((html) => {
    const read = runsOf(html).join('\n')
    const at = left.findIndex((item) => item.runs.join('\n') === read)
    if (at >= 0) left.splice(at, 1)
    return at < 0
  })
  for (const html of changed) {
    const runs = new Set(runsOf(html))
    let best = 0
    let most = -1
    left.forEach((item, at) => {
      const shared = item.runs.filter((run) => runs.has(run)).length / (item.runs.length || 1)
      if (shared > most) {
        best = at
        most = shared
      }
    })
    left.splice(best, 1)
  }
  return left.map((item) => item.html)
}

export function describeWrite(call: AgentToolCall, page: DescribedPage): MindChange[] {
  const { text, map, lang } = page
  const proj = buildProjection(text, map)
  /** each line with the places it is said of: two that read the same are told apart */
  const lines = new Map<string, Set<string>>()
  let target = ''

  const word = (key: MindStringKey, params: Record<string, string> = {}): string =>
    mindText(lang, key, params)
  const quote = mindExcerpt

  /** as the model sees it: what is hidden stays hidden on the card too */
  const seen = ([from, to]: [number, number]): string => proj.projectRange(from, to)
  const wordsIn = (entry: ElementEntry): string => wordsOf(seen(entry.inner))

  /** the heading an element stands under; none for a heading itself */
  const sectionOf = (entry: ElementEntry | undefined): string => {
    if (!entry || HEADING.test(entry.tag)) return ''
    const heading = map.elements
      .filter((e) => HEADING.test(e.tag) && e.range[1] <= entry.range[0])
      .at(-1)
    return heading ? wordsIn(heading) : ''
  }

  /** how many different lines have been said, to tell whether one more was */
  const said = (): number => [...lines.values()].reduce((sum, places) => sum + places.size, 0)
  const say = (what: string, entry?: ElementEntry): void => {
    const section = sectionOf(entry)
    const line = section ? word('inSection', { what, section: quote(section) }) : what
    lines.set(line, (lines.get(line) ?? new Set()).add(target))
  }

  /** the line that quotes the words, or the one that names none */
  const quoting = (named: MindStringKey, plain: MindStringKey, words: string): string =>
    words ? word(named, { text: quote(words) }) : word(plain)

  /** said once for each thing that goes, however many share a place and a name */
  const sayNth = (nth: number, what: string, entry?: ElementEntry): void => {
    const held = target
    target = `${held} #${nth}`
    say(what, entry)
    target = held
  }
  const picturesGo = (many: number, entry?: ElementEntry): void => {
    for (let nth = 0; nth < many; nth++) sayNth(nth, word('willPictureDelete'), entry)
  }

  /** what a replacement leaves out, each said by what it was */
  const gone = (was: string, now: string, entry?: ElementEntry): void => {
    const pictures = count(was, PICTURE) - count(now, PICTURE)
    const others = OTHER_HELD.some((held) => count(now, held) < count(was, held))
    // tables and rows are looked for whatever the count of tags says: new marks can make it up
    const tables =
      count(now, TABLE) < count(was, TABLE)
        ? missing(was.match(TABLES) ?? [], now.match(TABLES) ?? [])
        : []
    const rest = tables.reduce((left, table) => left.replace(table, ''), was)
    const rows =
      count(now, ROW) < count(rest, ROW)
        ? missing(rest.match(ROWS) ?? [], now.match(ROWS) ?? [])
        : []
    const nothing = pictures <= 0 && !others && tables.length + rows.length === 0
    if (nothing && count(now, ANY_TAG) >= count(was, ANY_TAG)) return
    const before = said()
    picturesGo(pictures, entry)
    const lost = lostRuns(was, now)
    // a table or a row that is said holds the words it takes with it
    const taken = (html: string): void => {
      for (const run of runsOf(html)) {
        const at = lost.indexOf(run)
        if (at >= 0) lost.splice(at, 1)
      }
    }
    tables.forEach((table, nth) => {
      sayNth(nth, quoting('willDeleteTable', 'willDelete', rowsOf(table)[0] ?? ''), entry)
      taken(table)
    })
    rows.forEach((row, nth) => {
      sayNth(nth, quoting('willDeleteRow', 'willDelete', runsOf(row)[0] ?? ''), entry)
      taken(row)
    })
    for (const run of lost) say(word('willDeleteText', { text: quote(run) }), entry)
    // an address or a film taken away with every word still there
    if (others && said() === before) say(word('willDelete'), entry)
  }

  /** words of one element, or of the source, replaced by others */
  const replace = (was: string, now: string, entry?: ElementEntry): void => {
    const old = wordsOf(was)
    const next = wordsOf(now)
    const held = count(was, PICTURE)
    if (now.trim() === '' || (old && !next)) {
      picturesGo(held, entry)
      if (old || held === 0) say(quoting('willDeleteText', 'willDelete', old), entry)
      return
    }
    const plain = !was.includes('<') && !now.includes('<')
    if (plain && old)
      say(word('willReplaceWith', { find: quote(old), replace: quote(next) }), entry)
    else say(quoting('willReplaceText', 'willReplace', old), entry)
    gone(was, now, entry)
    if (newPicture(was, now)) say(word('willPicture'), entry)
  }

  /** the innermost element that holds the whole of a range of the source */
  const around = (from: number, to: number): ElementEntry | undefined =>
    map.elements.filter((e) => e.range[0] <= from && e.range[1] >= to).at(-1)

  /** one occurrence of a replaced passage */
  const passage = (old: string, now: string, entry: ElementEntry | undefined): void => {
    // rules of the page's look and its scripts hold nothing a person reads
    if (entry?.tag === 'style') return say(word('willFormat'))
    if (entry?.tag === 'script') return say(word('willEdit'))
    const anchor = wordsOf(old)
    // words or elements put beside what stays
    const added = now.startsWith(old)
      ? { key: 'willAddAfter' as const, part: now.slice(old.length) }
      : now.endsWith(old)
        ? { key: 'willAddBefore' as const, part: now.slice(0, -old.length) }
        : null
    if (added && anchor) {
      say(word(added.key, { text: quote(anchor) }), entry)
      if (count(added.part, PICTURE) > 0) say(word('willPicture'), entry)
      return
    }
    if (anchor || wordsOf(now)) return replace(old, now, entry)
    // markup alone
    const before = said()
    gone(old, now, entry)
    if (newPicture(old, now)) say(word('willPicture'), entry)
    if (said() > before) return
    if (now.trim() === '') say(word('willDelete'), entry)
    else say(quoting('willFormatText', 'willFormat', entry ? wordsIn(entry) : ''), entry)
  }

  const strReplace = (old: string, now: string, scope: ElementEntry | undefined, all: boolean) => {
    const [from, to] = scope?.range ?? [0, text.length]
    // as the edit runs: every occurrence inside the element named, or the one
    const found: number[] = []
    for (let at = text.indexOf(old, from); old && at >= 0 && at + old.length <= to;) {
      found.push(at)
      if (!all) break
      at = text.indexOf(old, at + old.length)
    }
    const op = target
    for (const [nth, at] of (found.length > 0 ? found : [-1]).entries()) {
      target = `${op} at ${nth}`
      passage(old, now, at < 0 ? scope : around(at, at + old.length))
    }
  }

  const op = (raw: unknown, index: number): void => {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const entry = typeof o.sid === 'number' ? map.bySid.get(o.sid) : undefined
    const str = (v: unknown): string => (typeof v === 'string' ? v : '')
    target = entry ? `sid ${entry.sid}` : `op ${index}`
    const words = entry ? wordsIn(entry) : ''
    const isPicture = entry?.tag === 'img' || entry?.tag === 'svg'
    switch (o.op) {
      case 'str_replace':
        target = `op ${index}`
        strReplace(str(o.old), str(o.new), entry, o.replace_all === true)
        return
      case 'replace_element':
        replace(entry ? seen(entry.range) : '', str(o.html), entry)
        return
      case 'set_inner_html':
        replace(entry ? seen(entry.inner) : '', str(o.html), entry)
        return
      case 'set_text':
        replace(entry ? seen(entry.inner) : '', str(o.text), entry)
        return
      case 'set_text_node': {
        const node = entry?.textNodes[typeof o.index === 'number' ? o.index : -1]
        const old = node ? wordsOf(seen(node)) : ''
        if (str(o.text).trim() === '') {
          say(quoting('willDeleteText', 'willDelete', old), entry)
        } else say(quoting('willReplaceText', 'willReplace', old), entry)
        return
      }
      case 'insert_html': {
        const html = str(o.html)
        const before = o.position === 'before' || o.position === 'prepend'
        const inside = o.position === 'prepend' || o.position === 'append'
        if (entry && inside && (entry.tag === 'body' || entry.tag === 'main')) {
          say(word(before ? 'willAddStart' : 'willAddEnd'))
        } else {
          // beside the element, or beside what it holds at that end
          const runs = entry && inside ? runsOf(seen(entry.inner)) : []
          const anchor = inside ? (before ? runs[0] : runs.at(-1)) : words
          say(quoting(before ? 'willAddBefore' : 'willAddAfter', 'willAdd', anchor ?? ''), entry)
        }
        if (count(html, PICTURE) > 0) say(word('willPicture'), entry)
        return
      }
      case 'remove': {
        const markup = entry ? seen(entry.range) : ''
        const held = isPicture ? 1 : count(markup, PICTURE)
        picturesGo(held, entry)
        if (isPicture) return
        if (entry?.tag === 'table') {
          return say(quoting('willDeleteTable', 'willDelete', rowsOf(markup)[0] ?? ''), entry)
        }
        if (entry?.tag === 'tr') {
          return say(quoting('willDeleteRow', 'willDelete', runsOf(markup)[0] ?? ''), entry)
        }
        if (words || held === 0) say(quoting('willDeleteText', 'willDelete', words), entry)
        return
      }
      case 'move': {
        const ref = typeof o.ref_sid === 'number' ? map.bySid.get(o.ref_sid) : undefined
        const after = ref && o.position === 'after' ? wordsIn(ref) : ''
        if (words && after) {
          say(word('willMoveAfter', { text: quote(words), after: quote(after) }), entry)
        } else say(quoting('willMoveText', 'willMove', words), entry)
        return
      }
      case 'set_attr': {
        const name = str(o.name).toLowerCase()
        const address = /^(?:src|srcset|href|poster|data)$/.test(name)
        // an address taken off an element takes what it showed or led to with it
        if (o.value === null && address) {
          say(word(isPicture ? 'willPictureDelete' : 'willDelete'), entry)
        } else if (address && isPicture) say(word('willPicture'), entry)
        else if (name === 'style' || name === 'class') {
          say(quoting('willFormatText', 'willFormat', words), entry)
        } else say(word('willEdit'), entry)
        return
      }
      case 'set_style':
      case 'set_tag':
      case 'wrap_text':
      case 'unwrap':
        say(quoting('willFormatText', 'willFormat', words), entry)
        return
      default:
        say(word('willEdit'), entry)
    }
  }

  const { input } = call
  const empty = isDocEmpty(text)
  switch (call.name) {
    case 'apply_ops':
      if (Array.isArray(input.ops)) input.ops.forEach(op)
      break
    case 'write_document':
      say(word(empty ? 'willAdd' : 'willRewrite'))
      break
    case 'plan_page':
      if (input.mode === 'restyle') say(word('willFormat'))
      else if (input.mode === 'extract') say(word('willEdit'))
      else say(word(empty ? 'willAdd' : 'willRewrite'))
      break
    case 'generate_image':
      // no section: the picture goes where the selection is when it lands, not where it is now
      say(word('willPicture'))
      break
  }
  // an edit that names nothing is still said
  if (lines.size === 0) say(word('willEdit'))
  return [...lines].flatMap(([what, places]) =>
    [...places].map((_, nth) => ({
      where: nth === 0 ? what : word('nthPlace', { what, number: String(nth + 1) }),
    })),
  )
}
