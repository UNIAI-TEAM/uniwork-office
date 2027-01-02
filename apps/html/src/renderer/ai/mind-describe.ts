/**
 * What a write is about to do, for the card of "ask": the HTML editor shows no preview. One line
 * per kind of change and place, so that a deletion is said beside what comes with it. A place is
 * words of the page a person can find, never an element's id, and hidden words stay hidden.
 */
import type { AgentToolCall, MindChange } from '@genoffice/agent-core'
import { mindText, type MindStringKey } from '@genoffice/ui'
import type { Lang } from '@genoffice/i18n'

import { isDocEmpty } from '../document/blank'
import type { ElementEntry, ParseMap } from '../document/parse-map'
import { excerptOf } from './edit-queue'
import { buildProjection } from './redact'

export interface DescribedPage {
  text: string
  map: ParseMap
  selectedSid: number | null
  lang: Lang
}

const PLACE_CHARS = 60

const HEADING = /^h[1-6]$/

const shorten = (words: string): string =>
  words.length > PLACE_CHARS ? `${words.slice(0, PLACE_CHARS).trimEnd()}…` : words

/** the words a fragment of source shows */
const wordsOf = (html: string): string =>
  html
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()

const tags = (html: string, name = '[a-z]'): number =>
  html.match(new RegExp(`<${name}`, 'gi'))?.length ?? 0

/** what a fragment shows or points to beside its words, each counted on its own */
const HELD = [
  ...['img', 'svg', 'video', 'audio', 'iframe', 'canvas', 'object', 'embed', 'table'].map(
    (name) => new RegExp(`<${name}\\b`, 'gi'),
  ),
  /\s(?:src|srcset|href|poster|data)\s*=/gi,
]

/** words, elements, media or addresses of `was` that `now` has no room for */
const takesAway = (was: string, now: string): boolean =>
  (wordsOf(was) !== '' && wordsOf(now) === '') ||
  tags(now) < tags(was) ||
  HELD.some((held) => (now.match(held)?.length ?? 0) < (was.match(held)?.length ?? 0))

export function describeWrite(call: AgentToolCall, page: DescribedPage): MindChange[] {
  const { text, map, lang } = page
  const proj = buildProjection(text, map)
  /** each line with what it is said of: two places that read the same are counted */
  const lines = new Map<string, Set<string>>()
  let target = ''
  const say = (key: MindStringKey, place = ''): void => {
    const word = mindText(lang, key)
    const line = place ? `${word}: ${place}` : word
    lines.set(line, (lines.get(line) ?? new Set()).add(target))
  }

  /** an element by its words, or by its tag and the heading it stands under */
  const placeOf = (entry: ElementEntry | undefined): string => {
    if (!entry) return ''
    const words = excerptOf(proj, entry)
    if (words !== `<${entry.tag}>`) return `“${shorten(words)}”`
    const heading = map.elements
      .filter((e) => HEADING.test(e.tag) && e.range[0] < entry.range[0])
      .at(-1)
    return heading ? `<${entry.tag}>, “${shorten(excerptOf(proj, heading))}”` : `<${entry.tag}>`
  }
  const quoted = (html: string): string => {
    const words = wordsOf(html)
    return words ? `“${shorten(words)}”` : ''
  }

  const op = (raw: unknown, index: number): void => {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const entry = typeof o.sid === 'number' ? map.bySid.get(o.sid) : undefined
    const str = (v: unknown): string => (typeof v === 'string' ? v : '')
    const outer = entry ? text.slice(entry.range[0], entry.range[1]) : ''
    const inner = entry ? text.slice(entry.inner[0], entry.inner[1]) : ''
    target = entry ? `sid ${entry.sid}` : `op ${index}`
    const replace = (was: string, now: string, place: string): void => {
      if (now.trim() !== '') say('willReplace', place)
      if (takesAway(was, now) || now.trim() === '') say('willDelete', place)
      if (tags(now, 'img') > tags(was, 'img')) say('willPicture', place)
    }
    switch (o.op) {
      case 'str_replace': {
        const old = str(o.old)
        const at = old ? text.indexOf(old) : -1
        const around =
          at < 0
            ? entry
            : map.elements.filter((e) => e.range[0] <= at && e.range[1] >= at + old.length).at(-1)
        const place =
          around && (around.tag === 'style' || around.tag === 'script')
            ? `<${around.tag}>`
            : quoted(old) || placeOf(around)
        const times = o.replace_all === true && old ? text.split(old).length - 1 : 1
        for (let nth = 0; nth < Math.max(times, 1); nth++) {
          if (nth > 0) target = `op ${index} again ${nth}`
          replace(old, str(o.new), place)
        }
        return
      }
      case 'replace_element':
        replace(outer, str(o.html), placeOf(entry))
        return
      case 'set_inner_html':
        replace(inner, str(o.html), placeOf(entry))
        return
      case 'set_text':
        replace(inner, str(o.text), placeOf(entry))
        return
      case 'set_text_node':
        say(str(o.text).trim() === '' ? 'willDelete' : 'willReplace', placeOf(entry))
        return
      case 'insert_html':
        say('willAdd', quoted(str(o.html)) || placeOf(entry))
        if (tags(str(o.html), 'img') > 0) say('willPicture', placeOf(entry))
        return
      case 'remove':
        say('willDelete', placeOf(entry))
        return
      case 'move':
        say('willMove', placeOf(entry))
        return
      case 'set_attr': {
        const name = str(o.name).toLowerCase()
        // what is taken off an element is said as a deletion, by the attribute's own name
        if (o.value === null) say('willDelete', `${name}, ${placeOf(entry)}`)
        if (name === 'src' || name === 'srcset') say('willPicture', placeOf(entry))
        else if (name === 'style' || name === 'class') say('willFormat', placeOf(entry))
        else say('willEdit', placeOf(entry))
        return
      }
      case 'set_style':
      case 'set_tag':
      case 'wrap_text':
      case 'unwrap':
        say('willFormat', placeOf(entry))
        return
      default:
        say('willEdit', placeOf(entry))
    }
  }

  const { input } = call
  const empty = isDocEmpty(text)
  switch (call.name) {
    case 'apply_ops':
      if (Array.isArray(input.ops)) input.ops.forEach(op)
      break
    case 'write_document':
      say(empty ? 'willAdd' : 'willRewrite', quoted(String(input.title ?? '')))
      break
    case 'plan_page': {
      const mode = input.mode
      if (mode === 'restyle' || mode === 'extract') say('willEdit', '<head>')
      else say(empty ? 'willAdd' : 'willRewrite')
      break
    }
    case 'generate_image':
      say(
        'willPicture',
        quoted(String(input.alt ?? '')) ||
          placeOf(page.selectedSid === null ? undefined : map.bySid.get(page.selectedSid)),
      )
      break
  }
  // an edit that names nothing is still said
  if (lines.size === 0) say('willEdit')
  return [...lines].map(([line, of]) => ({ where: of.size > 1 ? `${line} (×${of.size})` : line }))
}
