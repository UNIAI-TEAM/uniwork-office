/**
 * The web sites a page's source says it loads from (UNI-3062): what the "Cho tải" button names
 * and opens. Read from the source, never from the running page; what is not found here stays
 * blocked, so a miss is safe and a guess is not made.
 */
import { safeSite } from '../../shared/web-block'

const URL_ATTRIBUTES = ['src', 'poster', 'background']
const LOADING_RELS =
  /\b(stylesheet|preload|modulepreload|prefetch|preconnect|dns-prefetch|prerender)\b/i
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)|@import\s+(?:"([^"]*)"|'([^']*)')/gi
const CSS_IMAGE_SET = /image-set\(((?:[^()]|\([^()]*\))*)\)/gi
const QUOTED = /"([^"]*)"|'([^']*)'/g
/** an address written as a whole literal, from its first character */
const SCRIPT_URL = /["'`](https:\/\/[^"'`\\\s<>]+)/gi
/** a DOMParser document applies the frame's `base-uri` to a <base> too: cut before parsing */
const BASE_TAG = /<base\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi

/** srcset candidates: an address may hold commas, so it ends at whitespace, not at a comma */
function srcsetUrls(value: string): string[] {
  const urls: string[] = []
  for (const m of value.matchAll(/[\s,]*([^\s,]\S*)(?:(?<!,)(?:\s+[^,]*)?)/g))
    urls.push(m[1]!.replace(/,+$/, ''))
  return urls
}

function cssUrls(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const urls = [...text.matchAll(CSS_URL)].map((m) => m.slice(1).find((v) => v !== undefined) ?? '')
  for (const set of text.matchAll(CSS_IMAGE_SET))
    for (const m of set[1]!.matchAll(QUOTED)) urls.push(m[1] ?? m[2] ?? '')
  return urls
}

const scriptUrls = (code: string): string[] => [...code.matchAll(SCRIPT_URL)].map((m) => m[1]!)

export function collectSites(html: string): string[] {
  const baseTag = html.match(BASE_TAG)?.find((tag) => /\shref\s*=/i.test(tag))
  const baseHref = baseTag
    ? new DOMParser()
        .parseFromString(baseTag.replace(/^<base/i, '<a'), 'text/html')
        .querySelector('a')
        ?.getAttribute('href')
        ?.trim()
    : undefined
  // only a base on the web moves relative addresses there
  const base = baseHref && /^(https:)?\/\//i.test(baseHref) ? withScheme(baseHref) : null

  const found: string[] = []
  const walk = (root: Document | DocumentFragment): void => {
    for (const el of root.querySelectorAll('*')) {
      const tag = el.tagName.toLowerCase()
      // frames stay shut whatever is allowed
      if (tag === 'iframe' || tag === 'frame') continue
      for (const name of URL_ATTRIBUTES) found.push(el.getAttribute(name) ?? '')
      for (const name of ['srcset', 'imagesrcset'])
        found.push(...srcsetUrls(el.getAttribute(name) ?? ''))
      if (tag === 'link' && LOADING_RELS.test(el.getAttribute('rel') ?? ''))
        found.push(el.getAttribute('href') ?? '')
      if (tag === 'image' || tag === 'use' || tag === 'feimage')
        found.push(el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '')
      found.push(...cssUrls(el.getAttribute('style') ?? ''))
      if (tag === 'style') found.push(...cssUrls(el.textContent ?? ''))
      if (tag === 'script') found.push(...scriptUrls(el.textContent ?? ''))
      for (const attr of el.attributes)
        if (attr.name.startsWith('on')) found.push(...scriptUrls(attr.value))
      if (tag === 'template') walk((el as HTMLTemplateElement).content)
    }
  }
  walk(new DOMParser().parseFromString(html.replace(BASE_TAG, ''), 'text/html'))

  const sites = new Set<string>()
  for (const raw of found) {
    const value = raw.trim()
    if (!value || value.startsWith('#')) continue
    const site = safeSite(absolute(value, base))
    if (site) sites.add(site)
  }
  return [...sites].sort()
}

const withScheme = (value: string): string => (value.startsWith('//') ? `https:${value}` : value)

/** '' for what has no site: a relative address with no base on the web, or another scheme */
function absolute(value: string, base: string | null): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')) return withScheme(value)
  if (!base) return ''
  try {
    return new URL(value, base).href
  } catch {
    return ''
  }
}
