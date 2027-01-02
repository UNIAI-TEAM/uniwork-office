import JSZip from 'jszip'
import {
  assertZipInflatesWithinLimits,
  assertZipWithinLimits,
  restoreRedactMarks,
} from '@genoffice/docx-engine'
import { REDACT_EL } from '@genoffice/agent-core/redact-range'
import { placeholderSource } from '@genoffice/agent-core/redact-core'
import { decodeEntities } from './xml-entities'
import { mainPartPath, readRelationships, resolveTarget } from './opc'
import type { HiddenTextOptions } from './hidden-text'

export interface DocxTextOptions extends HiddenTextOptions {
  /** stop once this many characters have been collected (the caller slices anyway) */
  maxChars?: number
}

/**
 * Flatten a docx into readable text (structure markers preserved): headings as
 * `# `, list items as `- `, table rows as `a | b`, footnotes and endnotes under
 * their own headers.
 *
 * Reads only the XML parts it needs. The full document model (parseDocx) used
 * to stand here, and it inflates every picture and builds the layout tree: a
 * 19 MB report cost a gigabyte of RSS to index six thousand characters.
 */
export async function docxToText(bytes: Uint8Array, opts: DocxTextOptions = {}): Promise<string> {
  if (opts.maxChars !== undefined && opts.maxChars <= 0) return ''
  await assertZipInflatesWithinLimits(bytes)
  const zip = await JSZip.loadAsync(bytes)
  assertZipWithinLimits(zip)
  const docPath = await mainPartPath(zip, 'word/document.xml', 'word')
  const documentXml = await zip.file(docPath)?.async('string')
  if (!documentXml) throw new Error('docx: main document part not found')
  const dir = docPath.slice(0, docPath.lastIndexOf('/') + 1)
  const parts = new Map<string, string>([
    ['styles', `${dir}styles.xml`],
    ['footnotes', `${dir}footnotes.xml`],
    ['endnotes', `${dir}endnotes.xml`],
  ])
  for (const rel of (await readRelationships(zip, docPath, 'word')) ?? []) {
    const kind = String(rel['@_Type'] ?? '')
      .split('/')
      .at(-1)!
    if (!parts.has(kind) || String(rel['@_TargetMode'] ?? '').toLowerCase() === 'external') continue
    const target = String(rel['@_Target'] ?? '').trim()
    if (!target) continue
    const path = resolveTarget(docPath, target)
    if (path) parts.set(kind, path)
  }
  const styleFacts = paragraphStyleFacts(await zip.file(parts.get('styles')!)?.async('string'))
  const out = new TextSink(opts.maxChars ?? Infinity)
  const { includeHidden } = opts
  scanBody(documentXml, styleFacts, out, { includeHidden })
  for (const [part, title] of [
    ['footnotes', 'Footnotes'],
    ['endnotes', 'Endnotes'],
  ] as const) {
    if (out.full) break
    const xml = await zip.file(parts.get(part)!)?.async('string')
    if (!xml) continue
    const notes = new TextSink(Infinity)
    scanBody(xml, styleFacts, notes, { notes: true, includeHidden })
    if (notes.lines.length > 0) {
      out.push(`## ${title}`)
      for (const line of notes.lines) out.push(line)
    }
  }
  return out.lines.join('\n')
}

interface StyleFacts {
  heading: number
  list: boolean
}

/**
 * Paragraph style id -> what it implies for a paragraph: a heading level (from
 * the style's name, or its outline level) and list membership (numbering
 * attached to the style). Both are inherited along basedOn, as Word resolves
 * them.
 */
function paragraphStyleFacts(stylesXml: string | undefined): Map<string, StyleFacts> {
  const facts = new Map<string, StyleFacts>()
  if (!stylesXml) return facts
  const raw = new Map<string, { heading?: number; list?: boolean; basedOn?: string }>()
  for (const m of stylesXml.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    if (!/w:type="paragraph"/.test(m[1]!)) continue
    const id = /w:styleId="([^"]+)"/.exec(m[1]!)?.[1]
    if (!id) continue
    const body = m[2]!
    const name = /<w:name\b[^>]*w:val="([^"]*)"/.exec(body)?.[1] ?? ''
    const byName = /^heading\s*(\d)$/i.exec(name)
    const outline = /<w:outlineLvl\b[^>]*w:val="(\d)"/.exec(body)
    const heading = outline
      ? Number(outline[1]) === 9
        ? 0
        : Number(outline[1]) + 1
      : byName
        ? Number(byName[1])
        : /^title$/i.test(name)
          ? 1
          : undefined
    const numId = /<w:numId\b[^>]*w:val="([^"]+)"/.exec(body)?.[1]
    raw.set(id, {
      heading,
      // numId 0 is Word's "no numbering" override, not a list
      list: numId !== undefined ? numId !== '0' : undefined,
      basedOn: /<w:basedOn\b[^>]*w:val="([^"]*)"/.exec(body)?.[1],
    })
  }
  for (const id of raw.keys()) {
    let heading: number | undefined
    let list: boolean | undefined
    const seen = new Set<string>()
    for (let cur: string | undefined = id; cur && !seen.has(cur); cur = raw.get(cur)?.basedOn) {
      seen.add(cur)
      const r = raw.get(cur)
      if (!r) break
      heading ??= r.heading
      list ??= r.list
    }
    facts.set(id, { heading: heading ?? 0, list: list ?? false })
  }
  return facts
}

class TextSink {
  readonly lines: string[] = []
  private chars = 0
  full = false
  constructor(private readonly maxChars: number) {}
  push(line: string): void {
    if (this.full) return
    this.lines.push(line)
    this.chars += line.length + 1
    if (this.chars >= this.maxChars) this.full = true
  }
}

interface Para {
  text: string
  heading: number
  list: boolean
  /** the marker the text ends with: the runs of one hidden span give it once */
  marker?: string | undefined
}

interface Cell {
  paras: string[]
}

interface Table {
  rows: string[][]
  cell: Cell | null
  row: string[] | null
}

const TOKEN = /<(\/?)([\w:.-]+)([^>]*?)(\/?)>|([^<]+)/g

/** subtrees whose text is not part of the readable document */
const SKIP_SUBTREES = new Set([
  'mc:Fallback',
  'w:del',
  'w:moveFrom',
  'w:instrText',
  'w:delInstrText',
  'w:delText',
  // ruby guide text (furigana, pinyin); the base text is read, as parseDocx does
  'w:rt',
  'w:rPrChange',
  'w:pPrChange',
  'w:tabs',
  'w:tblPr',
  'w:tblGrid',
  'w:trPr',
  'w:tcPr',
  'w:sectPr',
])

/**
 * One pass over a WordprocessingML body. Paragraphs become lines (or table
 * cells); tables emit one line per row; text boxes and content controls
 * contribute their paragraphs where they sit. `mc:Fallback` is skipped so a
 * text box wrapped in AlternateContent is read once.
 */
function scanBody(
  xml: string,
  styleFacts: Map<string, StyleFacts>,
  out: TextSink,
  options: HiddenTextOptions & { notes?: boolean } = {},
): void {
  // Word keeps the border of a hidden run and drops our mark
  if (!options.includeHidden) xml = restoreRedactMarks(xml)
  const paras: Para[] = []
  const tables: Table[] = []
  let skip: { name: string; depth: number } | null = null
  let depth = 0
  let inText = false
  /** the open runs; a text box sits in a run and has runs of its own */
  const runs: { vanished: boolean; marker?: string }[] = []
  let noteSeparator = false
  let noteLines: string[] = []

  const emitPara = (p: Para): void => {
    const table = tables.at(-1)
    if (table?.cell) {
      table.cell.paras.push(p.text)
      return
    }
    if (options.notes) {
      noteLines.push(p.text)
      return
    }
    const line = p.heading
      ? `${'#'.repeat(Math.min(p.heading, 6))} ${p.text}`
      : p.list
        ? `- ${p.text}`
        : p.text
    out.push(line)
  }
  const emitRows = (table: Table): void => {
    const lines = table.rows.map((row) => row.join(' | '))
    const parentCell = tables.at(-1)?.cell
    for (const line of lines) {
      if (parentCell) parentCell.paras.push(line)
      else if (options.notes) noteLines.push(line)
      else out.push(line)
    }
  }
  const appendText = (text: string): void => {
    const p = paras.at(-1)
    if (!p || runs.at(-1)?.vanished) return
    const marker = runs.find((run) => run.marker !== undefined)?.marker
    if (marker === undefined) p.text += text
    else if (marker !== p.marker) p.text += marker
    p.marker = marker
  }

  TOKEN.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = TOKEN.exec(xml)) !== null) {
    if (out.full) return
    const [, close, name, attrs, selfClose, text] = m
    if (text !== undefined) {
      if (inText && !skip) appendText(decodeEntities(text))
      continue
    }
    const opening = !close
    const closing = !!close && !selfClose
    // a self-closing element opens and ends in one token
    const ending = closing || !!selfClose
    if (opening && !selfClose) depth++
    if (opening && name === REDACT_EL && !options.includeHidden && runs.length > 0) {
      // also in the run's former properties, a subtree this scan skips
      const label = /\bw:label="([^"]*)"/.exec(attrs!)?.[1] ?? ''
      runs.at(-1)!.marker = placeholderSource(decodeEntities(label))
    }
    if (skip) {
      if (closing) {
        depth--
        if (depth < skip.depth) skip = null
      }
      continue
    }
    if (opening && SKIP_SUBTREES.has(name!)) {
      if (!selfClose) skip = { name: name!, depth }
      continue
    }
    switch (name) {
      case 'w:p':
        if (opening) paras.push({ text: '', heading: 0, list: false })
        if (ending) {
          const p = paras.pop()
          if (p && !noteSeparator) emitPara(p)
        }
        break
      case 'w:pStyle':
        if (opening) {
          const val = /w:val="([^"]*)"/.exec(attrs!)?.[1]
          const p = paras.at(-1)
          if (p && val) {
            const facts = styleFacts.get(val)
            const level = facts?.heading ?? Number(/^Heading(\d)$/.exec(val)?.[1] ?? 0)
            if (level) p.heading = level
            if (facts?.list) p.list = true
          }
        }
        break
      case 'w:numPr':
        if (opening) {
          const p = paras.at(-1)
          if (p) p.list = true
        }
        break
      case 'w:numId': {
        // inside the paragraph's own numPr: numId 0 switches inherited numbering off
        const p = paras.at(-1)
        if (opening && p) p.list = !/w:val="0"/.test(attrs!)
        break
      }
      case 'w:outlineLvl':
        if (opening) {
          const p = paras.at(-1)
          const val = /w:val="(\d)"/.exec(attrs!)?.[1]
          if (p && val) p.heading = Number(val) === 9 ? 0 : Number(val) + 1
        }
        break
      case 'w:r':
        if (opening) runs.push({ vanished: false })
        if (ending) runs.pop()
        break
      case 'w:vanish':
        if (opening && runs.length > 0 && !/w:val="(0|false|off)"/.test(attrs!))
          runs.at(-1)!.vanished = true
        break
      case 'w:t':
        inText = opening && !selfClose
        break
      case 'w:tab':
      case 'w:ptab':
        if (opening) appendText('\t')
        break
      case 'w:br':
      case 'w:cr':
        // page and column breaks are layout, not text (a heading that opens a column must stay one line)
        if (opening && !/w:type="(page|column)"/.test(attrs!)) appendText('\n')
        break
      case 'w:noBreakHyphen':
        if (opening) appendText('-')
        break
      case 'w:sym':
        if (opening) {
          const code = /w:char="([0-9A-Fa-f]{4})"/.exec(attrs!)?.[1]
          if (code) appendText(String.fromCharCode(parseInt(code, 16)))
        }
        break
      case 'w:tbl':
        if (opening) tables.push({ rows: [], cell: null, row: null })
        if (ending) {
          const table = tables.pop()
          if (table) emitRows(table)
        }
        break
      case 'w:tr': {
        const table = tables.at(-1)
        if (!table) break
        if (opening) {
          table.row = []
          table.rows.push(table.row)
        }
        if (ending) table.row = null
        break
      }
      case 'w:tc': {
        const table = tables.at(-1)
        if (!table) break
        if (opening) table.cell = { paras: [] }
        if (ending && table.cell) {
          // a row is one line: soft breaks inside a cell must not split it
          table.row?.push(table.cell.paras.join(' ').replace(/\s*\n\s*/g, ' '))
          table.cell = null
        }
        break
      }
      case 'w:footnote':
      case 'w:endnote':
        if (opening) {
          noteSeparator = /w:type="(separator|continuationSeparator|continuationNotice)"/.test(
            attrs!,
          )
          noteLines = []
        } else {
          if (!noteSeparator && noteLines.length > 0) out.push(noteLines.join(' '))
          noteSeparator = false
        }
        break
    }
    if (closing) depth--
  }
}
