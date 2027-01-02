/**
 * The outside addresses an edit of Mind would have the page fetch without the server having seen
 * them (UNI-3062). The server judges a call by its words: it knows `src="…"` or `<link href=…>`,
 * but not an href set by name on an element it is not told of, a tag renamed around an address that
 * was there, nor an address changed a piece at a time. Those are refused here.
 */
import { compileOps, type HtmlOp } from '../document/ops'
import type { ParseMap } from '../document/parse-map'
import { applyPatches } from '../document/patch'

/** elements whose href is fetched; an a's waits for a click */
const HREF_LOADS = /^(?:link|base|image|use|feimage)$/

/** what the server reads as an address to load, in a string of a call */
const WRITTEN =
  /(?:\b(?:src|srcset|poster|background|url|img|image|image_?url)["']?\s*[:=]\s*["'`]?|\burl\(\s*["']?|!\[[^\]]*\]\(\s*<?|<(?:link|base|image|use|feimage)\b[^>]*?\bhref\s*=\s*["']?|<object\b[^>]*?\bdata\s*=\s*["']?|@import\s+["']|\b(?:fetch|import)\(\s*["'`])\s*((?:https?:)?\/\/[^\s"'<>`]+)/gi
const WRITTEN_LIST = /\b(?:image)?srcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
/** a field whose whole value the server takes for an address */
const ADDRESS_KEY =
  /^(?:url|src|srcset|imagesrcset|img|image|image_url|imageurl|image_src|imagesrc|poster|background|data|xlink:href)$/i
const CSS_ADDRESS = /url\(\s*["']?([^"')\s]+)|@import\s+["']([^"']+)/gi

const PAGE_HOST = 'page.invalid'

/** the address in one spelling; null for one that stays with the page */
function outside(value: string): string | null {
  try {
    const url = new URL(value.trim(), `https://${PAGE_HOST}/`)
    return /^(?:https?|wss?|ftp):$/.test(url.protocol) && url.hostname !== PAGE_HOST
      ? url.href
      : null
  } catch {
    return null
  }
}

const candidates = (srcset: string): string[] =>
  srcset.split(/,(?=\s)|\s+/).filter((part) => part !== '' && !/^[\d.]+[wx],?$/.test(part))

/** every outside address the page fetches by itself */
function loaded(text: string): Set<string> {
  const found = new Set<string>()
  const add = (value: string): void => {
    const address = outside(value)
    if (address) found.add(address)
  }
  const css = (rules: string): void => {
    for (const m of rules.matchAll(CSS_ADDRESS)) add(m[1] ?? m[2]!)
  }
  for (const el of new DOMParser().parseFromString(text, 'text/html').querySelectorAll('*')) {
    const tag = el.localName.toLowerCase()
    for (const { name, value } of el.attributes) {
      const attr = name.toLowerCase()
      if (attr === 'src' || attr === 'poster' || attr === 'background') add(value)
      else if (attr === 'srcset' || attr === 'imagesrcset') candidates(value).forEach(add)
      else if (attr === 'data' && tag === 'object') add(value)
      else if ((attr === 'href' || attr === 'xlink:href') && HREF_LOADS.test(tag)) add(value)
      else if (attr === 'style') css(value)
    }
    if (tag === 'style') css(el.textContent ?? '')
    else if (tag === 'meta' && el.getAttribute('http-equiv')?.toLowerCase() === 'refresh') {
      add(/url\s*=\s*["']?([^"']+)/i.exec(el.getAttribute('content') ?? '')?.[1] ?? '')
    }
  }
  return found
}

const NAMED: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' }

const unspell = (s: string): string =>
  s.replace(/&(?:(amp|quot|apos|lt|gt)|#(\d{1,6})|#x([\da-f]{1,5}));/gi, (all, name, dec, hex) =>
    name ? NAMED[name.toLowerCase()]! : String.fromCodePoint(dec ? +dec : parseInt(hex, 16)) || all,
  )

/** the addresses the server reads in the operations as they are written */
function shown(ops: readonly HtmlOp[]): Set<string> {
  const seen = new Set<string>()
  const add = (value: string): void => {
    // a bracket or a stop that closes the words around the address is not part of it
    for (const spelt of [value, value.replace(/[);,}\]]+$/, '')]) {
      const address = outside(spelt)
      if (address) seen.add(address)
    }
  }
  const walk = (key: string, value: unknown): void => {
    if (Array.isArray(value)) value.forEach((child) => walk(key, child))
    else if (value && typeof value === 'object') {
      const o = value as Record<string, unknown>
      if (typeof o.name === 'string' && typeof o.value === 'string') walk(o.name, o.value)
      // nothing but an address in the place of something: the server takes it for one
      if (o.op === 'str_replace' && typeof o.new === 'string') {
        const whole = o.new.replace(/^[\s"']+|[\s"']+$/g, '')
        if (/^(?:https?:|\/\/)[^\s<>"']*$/i.test(whole)) add(whole)
      }
      for (const [k, child] of Object.entries(o)) {
        // what is searched for is not written
        if (o.op === 'str_replace' && k === 'old') continue
        walk(k, child)
      }
    } else if (typeof value === 'string') {
      if (ADDRESS_KEY.test(key)) add(value)
      const read = unspell(value)
      for (const m of read.matchAll(WRITTEN)) add(m[1]!)
      for (const m of read.matchAll(WRITTEN_LIST)) candidates(m[1] ?? m[2]!).forEach(add)
    }
  }
  walk('', ops)
  return seen
}

/** why these operations may not run, as the model reads it; null where they may */
export function unseenLoad(text: string, map: ParseMap, ops: readonly HtmlOp[]): string | null {
  const compiled = compileOps(text, map, ops)
  // operations that do not compile change nothing, and are told as that
  if (compiled.errors.length > 0) return null
  const before = loaded(text)
  const seen = shown(ops)
  const unseen = [...loaded(applyPatches(text, compiled.patches))].some(
    (address) => !before.has(address) && !seen.has(address),
  )
  return unseen
    ? 'REFUSED: this would have the page load an outside address the call does not show as one. The address of a link element is not changed this way, and an address is not changed a piece at a time. The document is unchanged.'
    : null
}
