import JSZip from 'jszip'
import { placeholderSource } from '@genoffice/agent-core/redact-core'
import { assertZipInflatesWithinLimits, assertZipWithinLimits } from '@genoffice/docx-engine'
import { REDACT_EXT_URI } from '@genoffice/pptx-engine/redaction-xml'
import type { HiddenTextOptions } from './hidden-text'
import {
  asArray,
  mainPartPath,
  manifestParser,
  officeXmlParser,
  readRelationships,
  relationshipId,
  resolveTarget,
  zipText,
} from './opc'

// Text fidelity: no trim (xml:space="preserve" runs carry the spaces between words),
// no numeric coercion of tag values (otherwise <a:t>02139</a:t> becomes a number and loses characters).
// preserveOrder keeps <a:br> and <a:fld> in sequence with the <a:r> runs around them; grouped by
// tag name they lose that position, and a deck's soft breaks and field text land in the wrong place.
const parser = officeXmlParser({
  ignoreAttributes: false,
  trimValues: false,
  parseTagValue: false,
  preserveOrder: true,
  removeNSPrefix: true,
})

function slideNumber(path: string): number {
  const m = /slide(\d+)\.xml$/.exec(path)
  return m ? Number(m[1]) : 0
}

async function presentationSlideEntries(zip: JSZip): Promise<(string | null)[] | null> {
  const presentationPath = await mainPartPath(zip, 'ppt/presentation.xml')
  const presXml = await zipText(zip, presentationPath)
  if (presXml === undefined) return null
  const pres = manifestParser.parse(presXml) as {
    presentation?: {
      sldIdLst?: { sldId?: Record<string, string> | Record<string, string>[] }
    }
  }
  const slideIds = asArray(pres.presentation?.sldIdLst?.sldId)

  const rels = new Map<string, Record<string, string>>()
  for (const rel of (await readRelationships(zip, presentationPath)) ?? []) {
    if (rel['@_Id']) rels.set(rel['@_Id'], rel)
  }

  const entries: (string | null)[] = []
  for (const sldId of slideIds) {
    const rel = rels.get(relationshipId(sldId))
    entries.push(
      rel &&
        String(rel['@_TargetMode'] ?? '').toLowerCase() !== 'external' &&
        rel['@_Target'] &&
        rel['@_Type']?.endsWith('/slide')
        ? resolveTarget(presentationPath, rel['@_Target'])
        : null,
    )
  }
  return entries
}

function legacySlidePaths(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort((a, b) => slideNumber(a) - slideNumber(b))
}

const NOTES_SLIDE_REL =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide'

async function notesXmlForSlide(zip: JSZip, slidePath: string): Promise<string | undefined> {
  for (const rel of (await readRelationships(zip, slidePath)) ?? []) {
    const type = String(rel['@_Type'] ?? '')
    if (
      type !== NOTES_SLIDE_REL &&
      type !== 'http://purl.oclc.org/ooxml/officeDocument/relationships/notesSlide'
    )
      continue
    if (String(rel['@_TargetMode'] ?? '').toLowerCase() === 'external') continue
    const target = String(rel['@_Target'] ?? '')
    return target ? zipText(zip, resolveTarget(slidePath, target)) : undefined
  }
  return undefined
}

type Node = Record<string, unknown>

const child = (nodes: readonly Node[], name: string): Node[] =>
  (nodes.find((node) => Array.isArray(node[name]))?.[name] as Node[] | undefined) ?? []

/** What stands for the words hidden by a mark in these properties; undefined without one. */
function markerIn(properties: readonly Node[]): string | undefined {
  for (const ext of child(properties, 'extLst')) {
    const uri = (ext[':@'] as Record<string, string> | undefined)?.['@_uri']
    if (uri?.toUpperCase() !== REDACT_EXT_URI || !Array.isArray(ext.ext)) continue
    const mark = (ext.ext as Node[]).find((node) => Array.isArray(node.redact))
    return placeholderSource(
      (mark?.[':@'] as Record<string, string> | undefined)?.['@_label'] ?? '',
    )
  }
  return undefined
}

/** The same for a mark on a whole element: a shape, a group, a picture. */
function elementMarker(children: readonly Node[]): string | undefined {
  for (const node of children) {
    for (const [key, value] of Object.entries(node)) {
      if (!Array.isArray(value)) continue
      const marker = /^(sp|grpSp)Pr$/.test(key)
        ? markerIn(value)
        : /^nv\w*Pr$/.test(key)
          ? markerIn(child(value, 'nvPr'))
          : undefined
      if (marker !== undefined) return marker
    }
  }
  return undefined
}

const holdsMark = (branch: readonly unknown[]): boolean =>
  JSON.stringify(branch).toUpperCase().includes(REDACT_EXT_URI)

/** body placeholder only: the notes page's slide-number field would read as a stray digit */
function notesParagraphs(notesXml: string, hide: boolean): string[] {
  const out: string[] = []
  const tree = parser.parse(notesXml) as Node[]
  const shapes = child(child(child(tree, 'notes'), 'cSld'), 'spTree')
  const walkShapes = (nodes: Node[]): void => {
    for (const shape of nodes) {
      if (Array.isArray(shape.grpSp)) walkShapes(shape.grpSp as Node[])
      if (Array.isArray(shape.AlternateContent))
        walkShapes(mcBranch(shape.AlternateContent, hide) as Node[])
      if (!Array.isArray(shape.sp)) continue
      const children = shape.sp as Node[]
      const properties = child(child(children, 'nvSpPr'), 'nvPr')
      const placeholder = properties.find((node) => Array.isArray(node.ph))
      const attributes = placeholder?.[':@'] as Record<string, string> | undefined
      if (attributes?.['@_type'] !== 'body') continue
      const text: string[] = []
      collectParagraphs(child(children, 'txBody'), text, hide)
      const marker = hide ? elementMarker(children) : undefined
      if (marker === undefined) out.push(...text)
      else if (text.length > 0) out.push(marker)
    }
  }
  walkShapes(shapes)
  return out
}

/**
 * One compatibility branch of an mc:AlternateContent element: the Fallback when the
 * producer wrote one, else the first Choice. Reading both branches would duplicate
 * every run and every picture the element carries. The parser strips namespace
 * prefixes, so the branches arrive as AlternateContent / Choice / Fallback.
 * A Choice with a hidden part goes before a Fallback that has lost the mark.
 */
function mcBranch(value: readonly unknown[], hide: boolean): readonly unknown[] {
  let choice: readonly unknown[] | undefined
  let fallback: readonly unknown[] | undefined
  for (const entry of value) {
    if (entry == null || typeof entry !== 'object') continue
    for (const [key, branch] of Object.entries(entry)) {
      if (key === 'Fallback') fallback ??= Array.isArray(branch) ? branch : []
      if (key === 'Choice' && !choice && Array.isArray(branch)) choice = branch
    }
  }
  if (hide && choice && fallback && holdsMark(choice) && !holdsMark(fallback)) return choice
  return fallback ?? choice ?? []
}

/**
 * One paragraph's text in document order. Only #text directly under a:t counts: untrimmed, the
 * whitespace laying out any other element is a value too. <a:br> is a soft line break, <a:tab>
 * is a tab stop between runs, and <a:fld> (slide number, date) contributes its own a:t where it sits.
 */
function collectText(
  nodes: readonly unknown[],
  out: string[],
  hide: boolean,
  isText = false,
): void {
  for (const node of nodes) {
    if (node == null || typeof node !== 'object') continue
    for (const [key, value] of Object.entries(node)) {
      const marker = hide && Array.isArray(value) ? markerIn(child(value, 'rPr')) : undefined
      if (marker !== undefined) {
        const hidden: string[] = []
        collectText([{ [key]: value }], hidden, false)
        // the runs of one hidden span give its marker once
        if (hidden.length > 0 && out.at(-1) !== marker) out.push(marker)
      } else if (key === '#text') {
        if (isText) out.push(String(value))
      } else if (key === 'br') {
        out.push('\n')
      } else if (key === 'tab') {
        out.push('\t')
      } else if (Array.isArray(value)) {
        if (key === 'AlternateContent') collectText(mcBranch(value, hide), out, hide)
        else collectText(value, out, hide, key === 't')
      }
    }
  }
}

/** walk the slide tree; each a:p paragraph becomes one output entry (a:br splits it further) */
function collectParagraphs(nodes: readonly unknown[], out: string[], hide: boolean): void {
  for (const node of nodes) {
    if (node == null || typeof node !== 'object') continue
    for (const [key, value] of Object.entries(node)) {
      if (!Array.isArray(value)) continue
      if (key === 'p') {
        const texts: string[] = []
        collectText(value, texts, hide)
        const line = texts.join('')
        if (line.trim()) out.push(line)
      } else {
        const marker = hide ? elementMarker(value) : undefined
        const text = marker === undefined ? out : []
        collectParagraphs(key === 'AlternateContent' ? mcBranch(value, hide) : value, text, hide)
        if (marker !== undefined && text.length > 0) out.push(marker)
      }
    }
  }
}

function countPictures(nodes: readonly unknown[]): number {
  let count = 0
  for (const node of nodes) {
    if (node == null || typeof node !== 'object') continue
    for (const [key, value] of Object.entries(node)) {
      if (key === 'pic') count += 1
      else if (Array.isArray(value))
        count += countPictures(key === 'AlternateContent' ? mcBranch(value, false) : value)
    }
  }
  return count
}

/**
 * A slide whose only content is pictures yields no a:t text. Without a marker the model
 * (and the user reading the attachment chip) takes the bare "## Slide N" heading for a slide
 * that was read, when its figures never reached anyone.
 */
interface SlideSection {
  section: string
  hasText: boolean
  pictures: number
}

function slideSection(
  heading: string,
  xml: string,
  notesXml: string | undefined,
  hide: boolean,
): SlideSection {
  const tree = parser.parse(xml)
  const paras: string[] = []
  collectParagraphs(tree, paras, hide)
  const notes = notesXml ? notesParagraphs(notesXml, hide) : []
  const notesBlock = notes.length > 0 ? ['### Notes', ...notes] : []
  if (paras.length > 0)
    return {
      section: [heading, ...paras, ...notesBlock].join('\n'),
      hasText: true,
      pictures: 0,
    }
  const pictures = countPictures(tree)
  const note = `[picture-only slide: ${pictures} image${pictures === 1 ? '' : 's'}, no extractable text]`
  const lines = [heading, ...(pictures > 0 ? [note] : []), ...notesBlock]
  return { section: lines.join('\n'), hasText: notes.length > 0, pictures }
}

function joinSections(sections: SlideSection[]): string {
  const body = sections.map((s) => s.section).join('\n\n')
  if (sections.some((s) => s.hasText) || !sections.some((s) => s.pictures > 0)) return body
  const n = sections.length
  return `[No extractable text: none of the ${n} slide${n === 1 ? '' : 's'} carries text; the content is in embedded images, which this extraction does not read.]\n\n${body}`
}

/** extract slide text from a pptx: one "## Slide N" section per slide, a line per paragraph */
export async function pptxToText(bytes: Uint8Array, opts: HiddenTextOptions = {}): Promise<string> {
  const hide = !opts.includeHidden
  // The declared-size pass below is advisory; this metered gate is the one that
  // holds when a part lies about its size (GH #759).
  await assertZipInflatesWithinLimits(bytes)
  const zip = await JSZip.loadAsync(bytes)
  assertZipWithinLimits(zip)
  const slideEntries = await presentationSlideEntries(zip)
  const sections: SlideSection[] = []
  if (slideEntries) {
    for (const [index, path] of slideEntries.entries()) {
      if (path === null) continue
      const xml = await zipText(zip, path)
      if (!xml) continue
      sections.push(
        slideSection(`## Slide ${index + 1}`, xml, await notesXmlForSlide(zip, path), hide),
      )
    }
    return joinSections(sections)
  }
  for (const path of legacySlidePaths(zip)) {
    const xml = await zipText(zip, path)
    if (!xml) continue
    sections.push(
      slideSection(`## Slide ${slideNumber(path)}`, xml, await notesXmlForSlide(zip, path), hide),
    )
  }
  return joinSections(sections)
}
