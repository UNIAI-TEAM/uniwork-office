/**
 * A picture Mind made is `mind-image:<id>` in what the model writes. No editor can load that
 * address, so its bytes are fetched through the host and stand in its place when a tool runs, and
 * the address is put back in whatever goes to the server or the panel.
 */
import type { MindPicture } from './mind-types'

const SCHEME = 'mind-image:'
/**
 * Every place the scheme stands, with the whole of what follows it: one with no id or a malformed
 * one is refused, not written.
 */
const ADDRESS = /mind-image:(?:[A-Za-z0-9._%/\\-]*[A-Za-z0-9])?/gi
/** the server's ids are ULIDs: nothing else is asked for */
const PICTURE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/
/** what every editor can take into its file */
const PICTURE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export const PICTURE_UNAVAILABLE =
  'The picture could not be fetched, so this tool was not run and nothing changed. Make the picture again, or go on without it.'

/** `value` with every string in it rewritten */
function rewrite(value: unknown, text: (s: string) => string): unknown {
  if (typeof value === 'string') return text(value)
  if (Array.isArray(value)) return value.map((item) => rewrite(item, text))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v, text)]))
}

function addressesIn(value: unknown): Set<string> {
  const found = new Set<string>()
  rewrite(value, (s) => {
    for (const address of s.match(ADDRESS) ?? []) found.add(address)
    return s
  })
  return found
}

/** the pictures of one turn */
export class MindPictures {
  /** the `data:` address that stands for each `mind-image:` one */
  private readonly urls = new Map<string, string>()

  constructor(private readonly fetch: (imageId: string) => Promise<MindPicture>) {}

  /** whether `input` names a picture */
  names(input: unknown): boolean {
    return addressesIn(input).size > 0
  }

  /** `input` with the bytes where its addresses stand; null when one of them cannot be had */
  async fill(input: unknown): Promise<{ input: unknown } | null> {
    for (const address of addressesIn(input)) {
      if (this.urls.has(address)) continue
      const url = await this.url(address.slice(SCHEME.length))
      if (!url) return null
      this.urls.set(address, url)
    }
    return { input: rewrite(input, (s) => s.replace(ADDRESS, (a) => this.urls.get(a) ?? a)) }
  }

  /** the addresses back where their bytes stand */
  strip(text: string): string {
    let out = text
    for (const [address, url] of this.urls) out = out.split(url).join(address)
    return out
  }

  stripInput(input: Record<string, unknown>): Record<string, unknown> {
    if (this.urls.size === 0) return input
    return rewrite(input, (s) => this.strip(s)) as Record<string, unknown>
  }

  private async url(imageId: string): Promise<string | null> {
    if (!PICTURE_ID.test(imageId)) return null
    try {
      const { mime, data } = await this.fetch(imageId)
      if (!PICTURE_TYPES.has(mime) || !BASE64.test(data)) return null
      return `data:${mime};base64,${data}`
    } catch (err) {
      console.warn('[mind-pictures] a picture could not be fetched', err)
      return null
    }
  }
}
