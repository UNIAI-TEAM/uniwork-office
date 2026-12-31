// The answer without the source names the model wrote right next to their own `[Sn]`: the chip
// already shows that name in the same place (dev-uniwork packages/views/ai/ask-uni-text.ts,
// `dropEchoedNames`).

const MARKER = /\[S(\d+)\]/gi
const OPEN = /^(\*\*|__|\*|_)/
const CLOSE = /(\*\*|__|\*|_)$/
// the echo is a whole word run: no letter or digit right outside it
const WORD = /[\p{L}\p{N}\p{M}]/u

// case-blind but not accent-blind: "hợp" is not an echo of "Họp"
const same = (a: string, b: string): boolean =>
  a.normalize('NFC').toLocaleLowerCase('vi') === b.normalize('NFC').toLocaleLowerCase('vi')

/** where an echo of `title` right after `at` ends (wrapping marks included), or -1 */
function echoAfter(text: string, at: number, title: string): number {
  const start = at + (/^[ \t]*/.exec(text.slice(at))?.[0].length ?? 0)
  const mark = OPEN.exec(text.slice(start))?.[0] ?? ''
  const from = start + mark.length
  const to = from + title.length
  if (!same(text.slice(from, to), title)) return -1
  if (mark) return text.startsWith(mark, to) ? to + mark.length : -1
  return WORD.test(text.charAt(to)) ? -1 : to
}

/** where an echo of `title` right before `at` starts (wrapping marks included), or -1 */
function echoBefore(text: string, at: number, title: string): number {
  const head = text.slice(0, at).replace(/[ \t]+$/, '')
  const mark = CLOSE.exec(head)?.[0] ?? ''
  const to = head.length - mark.length
  const from = to - title.length
  if (from < 0 || !same(text.slice(from, to), title)) return -1
  if (mark) return text.slice(0, from).endsWith(mark) ? from - mark.length : -1
  return from > 0 && WORD.test(text.charAt(from - 1)) ? -1 : from
}

/**
 * Only the whole title goes, as whole words (bold or italic marks around it included); every other
 * word stays, and a marker the map does not know is left alone. Keys are `S1`, `S2`, …
 */
export function dropEchoedNames(content: string, byId: Map<string, { title: string }>): string {
  const cuts: [number, number][] = []
  let floor = 0
  for (const m of content.matchAll(MARKER)) {
    const start = m.index
    const end = start + m[0].length
    const title = byId.get(`S${m[1]}`)?.title.trim() ?? ''
    if (!title || start < floor) continue
    const after = echoAfter(content, end, title)
    if (after >= 0) {
      cuts.push([end, after])
      floor = after
      continue
    }
    const before = echoBefore(content, start, title)
    if (before >= floor) {
      cuts.push([before, start])
      floor = end
    }
  }
  let out = ''
  let at = 0
  for (const [from, to] of cuts) {
    out += content.slice(at, from)
    at = to
  }
  return out + content.slice(at)
}
