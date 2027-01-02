/**
 * Copies of a .docx or .pptx for the model to read, with `{{label}}` in the
 * place of the words hidden from it. They keep every paragraph, run and element
 * a position counts, and are never a file to save: the words are gone from them.
 */
import JSZip from 'jszip'
import { assertZipInflatesWithinLimits } from '@genoffice/docx-engine'
import { placeholderSource } from '@genoffice/agent-core/redact-core'
import { REDACT_EL } from '@genoffice/agent-core/redact-range'
import { REDACT_EXT_URI } from '@genoffice/pptx-engine/redaction-xml'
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

/** `xml` with `replace` done to each hidden element; `repeated` when it goes on with the one before it. */
function replaceHidden(
  xml: string,
  hidden: readonly Hidden[],
  replace: (element: string, marker: string, repeated: boolean) => string,
): string {
  let out = ''
  let done = 0
  hidden.forEach(({ from, to, marker }, i) => {
    const before = hidden[i - 1]
    const repeated = before?.to === from && before.marker === marker
    out += xml.slice(done, from) + replace(xml.slice(from, to), marker, repeated)
    done = to
  })
  return out + xml.slice(done)
}

const WORD_MARK_RE = new RegExp(`<${REDACT_EL}\\b(?:[^>]*?\\bw:label="([^"]*)")?[^>]*>`)

export function withholdInDocx(bytes: Uint8Array): Promise<Uint8Array> {
  return rewriteParts(bytes, /^word\/[^/]+\.xml$/, (xml) => {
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
        const text = repeated ? '' : `<w:t xml:space="preserve">${escapeXml(marker)}</w:t>`
        return `<w:r>${properties}${field.join('')}${text}</w:r>`
      },
    )
  })
}

const SLIDE_MARK_RE = new RegExp(
  `<a:ext\\b[^>]*\\buri="${REDACT_EXT_URI.replace(/[{}]/g, '\\$&')}"[^>]*>(?:\\s*<${REDACT_EL}\\b(?:[^>]*?\\blabel="([^"]*)")?)?`,
)

export function withholdInPptx(bytes: Uint8Array): Promise<Uint8Array> {
  const parts = /^ppt\/(slides|notesSlides|slideLayouts|slideMasters)\/[^/]+\.xml$/
  return rewriteParts(bytes, parts, (xml) => {
    if (!xml.includes(REDACT_EXT_URI)) return xml
    const names = 'a:r|a:fld|p:sp|p:grpSp|p:pic|p:graphicFrame|p:cxnSp'
    return replaceHidden(
      xml,
      hiddenElements(xml, names, SLIDE_MARK_RE),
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
