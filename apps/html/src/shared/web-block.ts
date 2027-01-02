/**
 * A page whose web is blocked (UNI-3062): the Mind conversation of its file has read UniWork data,
 * so no copy of the page that a view or an export loads may reach a site the person did not allow.
 * The saved file never holds anything written here.
 *
 * `guardDocument` writes, before the first byte of the page's content: DNS prefetch off, a policy
 * of its own (a policy in the markup only tightens the one the response carries, and the page
 * cannot lift it) and a first script that takes WebRTC away and removes the frames a script makes
 * (a child frame is a new window with its own WebRTC, out of the page's and this script's reach).
 * Hints, which no policy covers, are taken out of the source.
 */

/** the sites the person let this file load from, as https origins */
export interface PreviewGuard {
  sites: readonly string[]
}

/**
 * The https origin of an address, or null. The host is checked letter by letter: a URL parser
 * keeps `*`, `;` and quotes in a host, which a policy would read as other sources or directives.
 */
export function safeSite(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.?$/.test(url.hostname) ? url.origin : null
}

/** a guard that crossed a process or storage boundary: only real sites are kept */
export function readGuard(value: unknown): PreviewGuard | null {
  const sites = (value as { sites?: unknown } | null | undefined)?.sites
  if (!Array.isArray(sites)) return null
  return {
    sites: sites
      .map((site) => (typeof site === 'string' ? safeSite(site) : null))
      .filter((site): site is string => site !== null),
  }
}

/** `html-asset:` is the desktop's scheme for the document's own files; on the web the response's policy refuses it */
export function guardCsp(sites: readonly string[]): string {
  const open = ['html-asset:', ...sites].join(' ')
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' ${open}`,
    `style-src 'unsafe-inline' ${open}`,
    `img-src data: blob: ${open}`,
    `font-src data: ${open}`,
    `media-src data: blob: ${open}`,
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    `base-uri ${open}`,
    "form-action 'none'",
    "webrtc 'block'",
  ].join('; ')
}

/**
 * The page's first script. It runs before any of the page's own, so it holds the real functions:
 * what the page later replaces on a prototype does not reach it. It then leaves the page, so the
 * document the page's scripts and styles see is the one that was written.
 */
const GUARD_SCRIPT = `(function () {
  var D = document, apply = Reflect.apply, define = Object.defineProperty
  var describe = Object.getOwnPropertyDescriptor
  var names = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection', 'msRTCPeerConnection']
  for (var n = 0; n < names.length; n++)
    define(window, names[n], { value: undefined, writable: false, configurable: false })
  var inDocument = Document.prototype.querySelectorAll
  var inShadow = DocumentFragment.prototype.querySelectorAll
  var length = describe(NodeList.prototype, 'length').get
  var remove = Element.prototype.remove
  var observe = MutationObserver.prototype.observe
  var roots = [D]
  var observer = new MutationObserver(function () {
    for (var r = 0; r < roots.length; r++) {
      var found = apply(roots[r] === D ? inDocument : inShadow, roots[r], ['iframe,frame,fencedframe'])
      for (var i = apply(length, found, []) - 1; i >= 0; i--) apply(remove, found[i], [])
    }
  })
  var watch = function (root) { apply(observe, observer, [root, { childList: true, subtree: true }]) }
  watch(D)
  var attach = Element.prototype.attachShadow
  if (attach)
    define(Element.prototype, 'attachShadow', { configurable: true, writable: true, value: function (init) {
      var root = apply(attach, this, [init])
      roots[roots.length] = root
      watch(root)
      return root
    } })
  // these two parse declarative shadow roots, which nothing here would see
  var unsafe = [Element.prototype, typeof ShadowRoot === 'function' ? ShadowRoot.prototype : null]
  for (var u = 0; u < unsafe.length; u++) {
    if (!unsafe[u] || !unsafe[u].setHTMLUnsafe) continue
    (function (proto) {
      var set = describe(proto, 'innerHTML').set
      define(proto, 'setHTMLUnsafe', { value: function (html) { apply(set, this, [html]) } })
    })(unsafe[u])
  }
  if (Document.parseHTMLUnsafe) define(Document, 'parseHTMLUnsafe', { value: undefined })
  var self = D.currentScript
  if (self) {
    self.previousElementSibling.remove()
    self.previousElementSibling.remove()
    self.remove()
  }
})()`

const headBlock = (sites: readonly string[]): string =>
  '<meta http-equiv="x-dns-prefetch-control" content="off">' +
  `<meta http-equiv="Content-Security-Policy" content="${guardCsp(sites)}">` +
  `<script data-gx-guard>${GUARD_SCRIPT}</script>`

/** leading comments as every parser ends them, then the doctype: writing after it keeps the render mode */
const DOCTYPE_PREFIX = /^\ufeff?(?:\s|<!--(?!-?>)(?:(?!--!?>)[\s\S])*-->)*<!doctype[^>]*>/i

interface Attribute {
  name: string
  nameAt: number
  value: string
  valueAt: number
}

/** the attributes of the start tag whose name ends at `from`, read as the HTML tokenizer reads them */
function attributesAt(text: string, from: number): Attribute[] {
  const attributes: Attribute[] = []
  const space = /[\t\n\f\r /]/
  const blank = /[\t\n\f\r ]/
  let at = from
  while (at < text.length) {
    while (at < text.length && space.test(text[at]!)) at += 1
    if (at >= text.length || text[at] === '>') break
    const nameAt = at
    at += 1
    while (at < text.length && !space.test(text[at]!) && text[at] !== '>' && text[at] !== '=')
      at += 1
    const name = text.slice(nameAt, at).toLowerCase()
    while (at < text.length && blank.test(text[at]!)) at += 1
    let value = ''
    let valueAt = at
    if (text[at] === '=') {
      at += 1
      while (at < text.length && blank.test(text[at]!)) at += 1
      const quote = text[at] === '"' || text[at] === "'" ? text[at]! : ''
      if (quote) {
        valueAt = at + 1
        const end = text.indexOf(quote, valueAt)
        value = text.slice(valueAt, end < 0 ? text.length : end)
        at = end < 0 ? text.length : end + 1
      } else {
        valueAt = at
        while (at < text.length && !blank.test(text[at]!) && text[at] !== '>') at += 1
        value = text.slice(valueAt, at)
      }
    }
    attributes.push({ name, nameAt, value, valueAt })
  }
  return attributes
}

const HINTS = /^(preconnect|dns-prefetch|prefetch|preload|modulepreload|prerender)$/i
const OFF = 'data-gx-'

/**
 * Take hints, frames written in the source and declarative shadow roots out of the text. Every
 * occurrence counts, in a comment or a script string too, and characters are only added (no quote),
 * so what merely looked like a tag stays valid.
 */
function disarm(text: string, sites: ReadonlySet<string>): string {
  const inserts = new Map<number, string>()
  for (const match of text.matchAll(/<(link|template|iframe|frame|script)(?=[\t\n\f\r />])/gi)) {
    const tag = match[1]!.toLowerCase()
    const seen = new Set<string>()
    // a repeated attribute does not count, as in the parser
    const attributes = attributesAt(text, match.index + match[0].length).filter(
      (a) => !seen.has(a.name) && !!seen.add(a.name),
    )
    const named = (name: string) => attributes.find((a) => a.name === name)
    const rename = (a: Attribute | undefined) => {
      if (a) inserts.set(a.nameAt, OFF)
    }
    if (tag === 'template') {
      rename(named('shadowrootmode'))
      rename(named('shadowroot'))
    } else if (tag === 'iframe' || tag === 'frame') {
      rename(named('srcdoc'))
    } else if (tag === 'script') {
      const type = named('type')
      if (type && type.value.trim().toLowerCase() === 'speculationrules')
        inserts.set(type.valueAt, 'gx-')
    } else {
      const rel = named('rel')
      if (!rel) continue
      // a character reference could spell a hint: such a value goes as a whole
      const encoded = rel.value.includes('&')
      const tokens = [...rel.value.matchAll(/[^\t\n\f\r ]+/g)].filter((t) => HINTS.test(t[0]))
      if (!encoded && tokens.length === 0) continue
      const href = (named('href')?.value ?? '').trim()
      const site = safeSite(href.startsWith('//') ? `https:${href}` : href)
      if (site && sites.has(site)) continue
      if (encoded) rename(rel)
      else for (const token of tokens) inserts.set(rel.valueAt + token.index, 'gx-')
    }
  }
  if (inserts.size === 0) return text
  let out = ''
  let done = 0
  for (const [at, added] of [...inserts].sort((a, b) => a[0] - b[0])) {
    out += text.slice(done, at) + added
    done = at
  }
  return out + text.slice(done)
}

/** the copy of the page that a view or an export of a blocked file loads */
export function guardDocument(html: string, guard: PreviewGuard): string {
  const text = disarm(html, new Set(guard.sites))
  const at = DOCTYPE_PREFIX.exec(text)?.[0].length ?? (text.startsWith('\ufeff') ? 1 : 0)
  return text.slice(0, at) + headBlock(guard.sites) + text.slice(at)
}
