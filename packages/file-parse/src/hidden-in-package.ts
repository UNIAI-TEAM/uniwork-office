/**
 * Copies of a .docx or .pptx for the model to read, with `{{label}}` in the
 * place of the words hidden from it. They keep every paragraph, run and element
 * a position counts, and are never a file to save: the words are gone from them.
 */
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import JSZip from 'jszip'
import { assertZipInflatesWithinLimits, restoreRedactMarks } from '@genoffice/docx-engine'
import { placeholderSource } from '@genoffice/agent-core/redact-core'
import { REDACT_EL } from '@genoffice/agent-core/redact-range'
import { REDACT_EXT_URI } from '@genoffice/pptx-engine/redaction-xml'
import { readRelationships } from './opc'
import { decodeEntities } from './xml-entities'

const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function rewriteParts(
  bytes: Uint8Array,
  parts: RegExp,
  rewrite: (xml: string) => string,
): Promise<Uint8Array> {
  await assertZipInflatesWithinLimits(bytes)
  const zip = await JSZip.loadAsync(bytes)
  let changed = false
  for (const file of zip.file(parts)) {
    const xml = await file.async('string')
    const next = rewrite(xml)
    if (next === xml) continue
    changed = true
    zip.file(file.name, next)
  }
  return changed ? zip.generateAsync({ type: 'uint8array' }) : bytes
}

interface Hidden {
  from: number
  to: number
  marker: string
}

/** The outermost elements of these names that hold a mark of their own. */
function hiddenElements(xml: string, names: string, mark: RegExp): Hidden[] {
  const open: { from: number; marker?: string }[] = []
  const out: Hidden[] = []
  const token = new RegExp(`<(/?)(?:${names})(?=[\\s/>])[^>]*>|${mark.source}`, 'g')
  for (const m of xml.matchAll(token)) {
    const end = m.index + m[0].length
    if (m[1] === undefined) {
      const element = open.at(-1)
      if (element) element.marker = placeholderSource(decodeEntities(m[2] ?? ''))
    } else if (m[1] === '') {
      if (!m[0].endsWith('/>')) open.push({ from: m.index })
    } else {
      const element = open.pop()
      if (element?.marker === undefined) continue
      while (out.length > 0 && out.at(-1)!.from > element.from) out.pop()
      out.push({ from: element.from, to: end, marker: element.marker })
    }
  }
  return out
}

const RUN_RE = /^<(?:w:r|a:r|a:fld)[\s>]/

/** `xml` with `replace` done to each hidden element; `repeated` for a run that goes on with the one before it. */
function replaceHidden(
  xml: string,
  hidden: readonly Hidden[],
  replace: (element: string, marker: string, repeated: boolean, at: number) => string,
): string {
  let out = ''
  let done = 0
  hidden.forEach(({ from, to, marker }, i) => {
    const before = hidden[i - 1]
    const repeated =
      before?.marker === marker &&
      RUN_RE.test(xml.slice(before.from, before.from + 6)) &&
      RUN_RE.test(xml.slice(from, from + 6)) &&
      /^\s*$/.test(xml.slice(before.to, from))
    out += xml.slice(done, from) + replace(xml.slice(from, to), marker, repeated, from)
    done = to
  })
  return out + xml.slice(done)
}

const WORD_PARTS = /^word\/[^/]+\.xml$/
const WORD_MARK_RE = new RegExp(`<${REDACT_EL}\\b(?:[^>]*?\\bw:label="([^"]*)")?[^>]*>`)

/** `word` stands for hidden words in the place of their `{{label}}`. */
export function withholdInDocx(bytes: Uint8Array, word?: string): Promise<Uint8Array> {
  return rewriteParts(bytes, WORD_PARTS, (source) => {
    const xml = restoreRedactMarks(source)
    if (!xml.includes(`<${REDACT_EL}`)) return xml
    const current = xml.replace(/<w:rPrChange\b[^]*?<\/w:rPrChange>/g, (former) =>
      // what the run looked like before; a mark there counts as one on the run
      (former.match(new RegExp(WORD_MARK_RE, 'g')) ?? [])
        .map((m) => m.replace(/\/?>$/, '/>'))
        .join(''),
    )
    return replaceHidden(
      current,
      hiddenElements(current, 'w:r', WORD_MARK_RE),
      (run, marker, repeated) => {
        const properties = /^<w:r\b[^>]*>\s*(<w:rPr\b[^>]*>[^]*?<\/w:rPr>)?/.exec(run)?.[1] ?? ''
        // a field begins and ends in runs: without one of them the rest of the text is lost
        const field = (run.match(/<w:fldChar\b[^>]*>/g) ?? []).map((tag) =>
          tag.replace(/\/?>$/, '/>'),
        )
        const text = repeated ? '' : `<w:t xml:space="preserve">${escapeXml(word ?? marker)}</w:t>`
        return `<w:r>${properties}${field.join('')}${text}</w:r>`
      },
    )
  })
}

const SLIDE_PARTS = /^ppt\/(slides|notesSlides|slideLayouts|slideMasters)\/[^/]+\.xml$/
const SLIDE_ELEMENTS = 'a:r|a:fld|p:sp|p:grpSp|p:pic|p:graphicFrame|p:cxnSp'
const SLIDE_MARK_RE = new RegExp(
  `<a:ext\\b[^>]*\\buri="${REDACT_EXT_URI.replace(/[{}]/g, '\\$&')}"[^>]*>(?:\\s*<${REDACT_EL}\\b(?:[^>]*?\\blabel="([^"]*)")?)?`,
)

export function withholdInPptx(bytes: Uint8Array): Promise<Uint8Array> {
  return rewriteParts(bytes, SLIDE_PARTS, (xml) => {
    if (!xml.includes(REDACT_EXT_URI)) return xml
    return replaceHidden(
      xml,
      hiddenElements(xml, SLIDE_ELEMENTS, SLIDE_MARK_RE),
      (element, marker, repeated) => {
        let first = !repeated
        return element
          .replace(/(<a:t\b[^>]*>)([^<]*)(?=<\/a:t>)/g, (_all, open: string) => {
            const text = first ? escapeXml(marker) : ''
            first = false
            return open + text
          })
          .replace(/(\s(?:descr|title)=)"[^"]+"/g, `$1"${escapeXml(marker)}"`)
      },
    )
  })
}

/** Words or pictures a file hides from the model, as one paragraph or element holds them. */
export interface HiddenPassage {
  /** the part of the package they are in */
  part: string
  /** the paragraph as the model reads it */
  shown: string
  marker: string
  /** the hidden words, and a digest of each hidden picture */
  held: string
  /** in a tracked deletion, or at the place it was moved away from */
  struck: boolean
  /** at the place it was moved away from: the other end of the move may stay alone */
  moved?: boolean
}

const textIn = (xml: string): string =>
  [...xml.matchAll(/<(?:w:t|w:delText|a:t)(?=[\s>])[^>]*>([^<]*)</g)]
    .map((m) => decodeEntities(m[1]!))
    .join('')

/** All that a .docx or .pptx hides from the model, to tell whether an edit kept it. */
export async function hiddenPassages(
  kind: 'docx' | 'pptx',
  bytes: Uint8Array,
): Promise<HiddenPassage[]> {
  const [parts, names, mark, paragraph] =
    kind === 'docx'
      ? [WORD_PARTS, 'w:r', WORD_MARK_RE, /<\/?w:p(?=[\s>])[^>]*>/g]
      : [SLIDE_PARTS, SLIDE_ELEMENTS, SLIDE_MARK_RE, /<\/?a:p(?=[\s>])[^>]*>/g]
  await assertZipInflatesWithinLimits(bytes)
  const zip = await JSZip.loadAsync(bytes)
  const out: HiddenPassage[] = []
  for (const file of zip.file(parts)) {
    const source = await file.async('string')
    const xml = kind === 'docx' ? restoreRedactMarks(source) : source
    const hidden = hiddenElements(xml, names, mark)
    if (hidden.length === 0) continue
    const digestOf = await pictures(zip, file.name)
    const away = [...xml.matchAll(/<w:moveFrom(?=[\s>])[^>]*(?<!\/)>[^]*?<\/w:moveFrom>/g)]
    const places: number[] = []
    let offset = 0
    const readable = replaceHidden(xml, hidden, (element, marker, repeated, at) => {
      const text = repeated ? '' : `<a:t>${escapeXml(marker)}</a:t>`
      places.push(at + offset)
      offset += text.length - element.length
      return text
    })
    const breaks = [...readable.matchAll(paragraph)].map((m) => m.index)
    let next = 0
    let here: HiddenPassage[] = []
    for (const [i, { from, to, marker }] of hidden.entries()) {
      const element = xml.slice(from, to)
      const run = RUN_RE.test(element)
      const before = next
      while (next < breaks.length && breaks[next]! < places[i]!) next++
      if (!run || next !== before) here = []
      const moved = away.some((m) => m.index < from && to < m.index + m[0].length)
      const struck = moved || element.includes('<w:delText')
      const ids = [...element.matchAll(/\sr:(?:embed|link)="([^"]*)"/g)].map((m) => m[1]!)
      const held = textIn(element) + (await Promise.all(ids.map(digestOf))).join('')
      const same = here.find(
        (other) => other.marker === marker && other.struck === struck && !!other.moved === moved,
      )
      if (same) {
        same.held += held
        continue
      }
      const shown = textIn(readable.slice(breaks[next - 1] ?? 0, breaks[next]))
      const passage = {
        part: file.name,
        shown,
        marker,
        held,
        struck,
        ...(moved ? { moved } : {}),
      }
      out.push(passage)
      here = run ? [...here, passage] : []
    }
  }
  return out
}

/** What tells the picture behind a relationship of a part from another one. */
async function pictures(zip: JSZip, part: string): Promise<(id: string) => Promise<string>> {
  const targets = new Map(
    ((await readRelationships(zip, part)) ?? []).map((rel) => [rel['@_Id'], rel['@_Target'] ?? '']),
  )
  return async (id) => {
    const target = targets.get(id) ?? ''
    const file = zip.file(posix.join(target.startsWith('/') ? '' : posix.dirname(part), target))
    if (!file) return target
    return createHash('sha256')
      .update(await file.async('uint8array'))
      .digest('hex')
  }
}

/** The first passage of `before` that `after` has no more, or only as a tracked deletion. */
export function lostPassage(
  before: readonly HiddenPassage[],
  after: readonly HiddenPassage[],
): HiddenPassage | undefined {
  // a paragraph written anew may have its white space written another way
  const key = ({ marker, held, struck }: HiddenPassage) =>
    JSON.stringify([marker, held.replace(/\s+/g, ''), struck])
  const left = new Map<string, number>()
  for (const passage of after) left.set(key(passage), (left.get(key(passage)) ?? 0) + 1)
  const take = (passage: HiddenPassage): boolean => {
    const count = left.get(key(passage)) ?? 0
    left.set(key(passage), count - 1)
    return count > 0
  }
  const lost = before.find((passage) => !passage.struck && !take(passage))
  if (lost) return lost
  // every plain copy is still there, so what was moved has its other end
  const ends = new Set(before.filter((passage) => !passage.struck).map(key))
  return before.find(
    (passage) =>
      passage.struck &&
      !(passage.moved && ends.has(key({ ...passage, struck: false }))) &&
      !take(passage) &&
      !take({ ...passage, struck: false }),
  )
}
