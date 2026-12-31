// The answer without the source names the model wrote right next to their own `[Sn]`: the chip
// already shows that name in the same place (dev-uniwork packages/views/ai/ask-uni-text.ts,
// `dropEchoedNames`).

// one source, with or without the place it cites
const MARKER = /\[(S\d+(?:@(?:[pcm]\d+|\d{2}:\d{2}:\d{2}))?)\]/gi
/**
 * The forms a marker that cites a place takes, as the web reads them (dev-uniwork
 * packages/views/ai/ask-uni-text.ts, `ANSWER_MARKER`): a page, comment or message `[S1@p12]`, and a
 * run of meeting moments `[S3@09:15:12, S3@09:16:00]`, or one cut short.
 */
export const PLACE_MARKER = /\[(?:S\d+@[pcm]\d+\]|S\d+@[\dS@:, ]*\]?)/.source
/** the source ids written inside one marker: `S1`, `S1@p12`, `S3@09:15:12` */
export const SOURCE_IDS = /S\d+(?:@(?:[pcm]\d+|\d{2}:\d{2}:\d{2}))?/gi

// what Markdown draws as written: fenced code, inline code and links. No marker in there is a source.
const AS_WRITTEN =
  /^[ \t]*(?:`{3,}|~{3,}).*(?:\r?\n(?![ \t]*(?:`{3,}|~{3,})).*)*(?:\r?\n.*)?|`[^`\n]+`|\[[^\]\n]+\]\((?:[^\s()]|\([^\s()]*\))+\)/gm

/** whether [from, to) of `text` reaches into something drawn as written */
function writtenIn(text: string): (from: number, to: number) => boolean {
  const spans = [...text.matchAll(AS_WRITTEN)].map((m) => [m.index, m.index + m[0].length])
  return (from, to) => spans.some(([start, end]) => from < end! && to > start!)
}

/** `String.replace` over the drawn text only: code and links stay as they are */
export function replaceDrawn(
  text: string,
  pattern: RegExp,
  replace: (match: RegExpMatchArray) => string,
): string {
  const written = writtenIn(text)
  let out = ''
  let at = 0
  for (const m of text.matchAll(pattern)) {
    if (written(m.index, m.index + m[0].length)) continue
    out += text.slice(at, m.index) + replace(m)
    at = m.index + m[0].length
  }
  return out + text.slice(at)
}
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
 * word stays, and a marker the map does not know is left alone, as are code and links. Keys are
 * `S1`, `S2`, …, or `S1@P12` for a place.
 */
export function dropEchoedNames(content: string, byId: Map<string, { title: string }>): string {
  const cuts: [number, number][] = []
  let floor = 0
  const written = writtenIn(content)
  for (const m of content.matchAll(MARKER)) {
    const start = m.index
    const end = start + m[0].length
    const title = byId.get(m[1]!.toUpperCase())?.title.trim() ?? ''
    if (!title || start < floor || written(start, end)) continue
    const after = echoAfter(content, end, title)
    if (after >= 0 && !written(end, after)) {
      cuts.push([end, after])
      floor = after
      continue
    }
    const before = echoBefore(content, start, title)
    if (before >= floor && !written(before, start)) {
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
