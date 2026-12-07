import { readXmlAttribute } from './xml-attributes'
import { escapeXmlAttr } from './xml-utils'
import { styleElements, mapStyleElements, portableStyleAttributes } from './style-elements'
import { loadDocxZip } from './zip-load'
import { STYLE_SET_XML } from './style-sets-data'
import {
  dropStyleRefsXml,
  mergeDefaultFontsXml,
  applyStyleUpserts,
  withDefaultPropsXml,
  type StyleUpsert,
  type DefaultFonts,
} from './style-upsert'
import { bindUnboundPrefixes } from './xml-namespaces'

const STYLES_PATH = 'word/styles.xml'
const EMPTY_STYLES =
  '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:styles>'
const STORY_PART_RE = /^word\/(?:document|header|footer|footnotes|endnotes|comments)\d*\.xml$/

/** one w:style of a styles part, as the Organizer lists it */
export interface OrganizerStyle {
  styleId: string
  name: string
  type: 'paragraph' | 'character' | 'table' | 'numbering'
  /** w:customStyle: only these can be deleted or renamed */
  custom: boolean
  isDefault: boolean
  basedOn?: string
  next?: string
  link?: string
  xml: string
}

export function listStylesXml(xml: string): OrganizerStyle[] {
  const out: OrganizerStyle[] = []
  for (const { start, openEnd, end } of styleElements(xml, /^w:style$/, 1)) {
    const head = xml.slice(start, openEnd)
    const styleId = readXmlAttribute(head, 'w:styleId')
    if (styleId === undefined) continue
    const type = readXmlAttribute(head, 'w:type')
    const flag = (name: string) => /^(?:1|true|on)$/.test(readXmlAttribute(head, name) ?? '')
    const item: OrganizerStyle = {
      styleId,
      name: styleId,
      type: type === 'character' || type === 'table' || type === 'numbering' ? type : 'paragraph',
      custom: flag('w:customStyle'),
      isDefault: flag('w:default'),
      xml: xml.slice(start, end),
    }
    for (const child of styleElements(item.xml, /^w:(name|basedOn|next|link)$/, 1)) {
      const val = readXmlAttribute(item.xml.slice(child.start, child.openEnd), 'w:val')
      if (val !== undefined) item[child.name.slice(2) as 'name' | 'basedOn' | 'next' | 'link'] = val
    }
    out.push(item)
  }
  return out
}

/** styles.xml of a docx / dotx, with pending definitions applied */
export async function readDocxStylesXml(
  bytes: Uint8Array,
  upserts: readonly StyleUpsert[] = [],
  defaults?: DefaultFonts,
): Promise<string> {
  const zip = await loadDocxZip(bytes)
  let xml = (await zip.file(STYLES_PATH)?.async('string')) ?? EMPTY_STYLES
  xml = applyStyleUpserts(xml, upserts)
  if (defaults) xml = mergeDefaultFontsXml(xml, defaults)
  return xml
}

/**
 * A style as it can live in another file: numbering links, revision ids and
 * anything outside the main namespace and its text effects (w14) belong to the
 * file it came from.
 */
function portableStyleXml(xml: string): string {
  const stripped = mapStyleElements(xml, /^w:(?:numPr|rsid)$|^(?!w:|w14:)/, undefined, () => '')
  return portableStyleAttributes(stripped)
}

/**
 * The definitions that carry styles from one styles part into another. A
 * style the target already has under the same name is overwritten in place;
 * parents and the linked twin the target lacks come along, so the copy looks
 * as it did; a w:next the target cannot resolve is dropped. With `all`, every
 * source style is carried and the target's default paragraph style takes the
 * source's, whatever it is called.
 */
function copyUpserts(sourceXml: string, styleId: string | null, targetXml: string): StyleUpsert[] {
  const all = styleId === null
  const source = listStylesXml(sourceXml)
  const target = listStylesXml(targetXml)
  const byId = new Map(source.map((s) => [s.styleId, s]))
  const taken = new Set(target.map((s) => s.styleId))
  const idMap = new Map<string, string>()
  const order: OrganizerStyle[] = []
  const key = (s: OrganizerStyle) => s.type + ':' + s.name.toLowerCase()
  const named = new Map<string, OrganizerStyle>()
  const defaults = new Map<OrganizerStyle['type'], OrganizerStyle>()
  for (const s of target) {
    if (!named.has(key(s))) named.set(key(s), s)
    if (s.isDefault && !defaults.has(s.type)) defaults.set(s.type, s)
  }
  const sourceDefaults = new Set(source.filter((s) => s.isDefault).map((s) => s.type))
  const targetOf = (s: OrganizerStyle): OrganizerStyle | undefined => {
    const match = named.get(key(s))
    if (!all) return match
    if (s.isDefault) return defaults.get(s.type) ?? match
    return match?.isDefault && sourceDefaults.has(s.type) ? undefined : match
  }
  const matched = new Map<string, OrganizerStyle>()
  const claimed = new Set<string>()
  const plan = (s: OrganizerStyle, overwrite: boolean): void => {
    if (idMap.has(s.styleId)) return
    const target = targetOf(s)
    if (target && !claimed.has(target.styleId)) {
      claimed.add(target.styleId)
      matched.set(s.styleId, target)
    }
    const existing = matched.get(s.styleId)?.styleId
    if (existing !== undefined && !overwrite) {
      idMap.set(s.styleId, existing)
      return
    }
    let id = existing ?? s.styleId
    for (let n = 1; existing === undefined && taken.has(id); n++) id = `${s.styleId}${n}`
    taken.add(id)
    idMap.set(s.styleId, id)
    for (const dep of [s.basedOn, s.link]) {
      const d = dep === undefined ? undefined : byId.get(dep)
      if (d) plan(d, all)
    }
    order.push(s)
  }
  const roots = all ? source : [byId.get(styleId)].filter((s) => s !== undefined)
  for (const root of roots) plan(root, true)
  // Keep independent roots in source order, with newly copied dependencies first.
  return order.map((s) => {
    const ref = (id: string | undefined): string | null => {
      const src = id === undefined ? undefined : byId.get(id)
      if (!src) return null
      return idMap.get(src.styleId) ?? targetOf(src)?.styleId ?? null
    }
    let xml = portableStyleXml(s.xml)
    const over = matched.get(s.styleId)
    let hasName = false
    xml = mapStyleElements(xml, /^w:(?:basedOn|next|link|name)$/, 1, (child, head) => {
      if (child === 'w:name') {
        hasName = true
        return all && over ? `<w:name w:val="${escapeXmlAttr(over.name)}"/>` : undefined
      }
      const to = ref(readXmlAttribute(head, 'w:val'))
      return to === null ? '' : `<${child} w:val="${escapeXmlAttr(to)}"/>`
    })
    if (over?.isDefault || (all && s.isDefault && !defaults.has(s.type)))
      xml = xml.replace(/^<w:style\b/, '<w:style w:default="1"')
    const id = idMap.get(s.styleId)!
    const name = all && over ? over.name : s.name
    return { styleId: id, sourceXml: xml, ...(!hasName && name !== id ? { name } : {}) }
  })
}

export const styleCopyUpserts = (
  sourceXml: string,
  styleId: string,
  targetXml: string,
): StyleUpsert[] => copyUpserts(sourceXml, styleId, targetXml)

export type StyleSetId = keyof typeof STYLE_SET_XML

/** Design > style sets, in Word's order */
export const STYLE_SET_IDS = Object.keys(STYLE_SET_XML) as StyleSetId[]

/** the definitions that give a document the look of one of Word's style sets; styles the set does not have keep theirs */
export const styleSetUpserts = (set: StyleSetId, targetXml: string): StyleUpsert[] =>
  copyUpserts(`<w:styles>${STYLE_SET_XML[set]}</w:styles>`, null, targetXml)

const elementIn = (xml: string, tag: string): string =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? ''

/**
 * The styles of a document as a style set of its own: its built-in paragraph and
 * character styles, with the document defaults folded into the paragraph styles
 * that have no parent, so the set looks the same on a document with other defaults.
 */
export function styleSetXmlOf(stylesXml: string): string {
  const defaults = elementIn(stylesXml, 'w:docDefaults')
  const rPr = elementIn(elementIn(defaults, 'w:rPrDefault'), 'w:rPr')
  const pPr = elementIn(elementIn(defaults, 'w:pPrDefault'), 'w:pPr')
  const all = listStylesXml(stylesXml)
  const paragraphs = new Set(
    all.filter((s) => s.type === 'paragraph' && !s.custom).map((s) => s.styleId),
  )
  // a linked character twin is written as a custom style even for a built-in heading
  const kept = (s: OrganizerStyle): boolean =>
    s.type === 'paragraph'
      ? paragraphs.has(s.styleId)
      : s.type === 'character' && (!s.custom || (s.link !== undefined && paragraphs.has(s.link)))
  return all
    .filter(kept)
    .map((s) =>
      s.type === 'paragraph' && s.basedOn === undefined
        ? withDefaultPropsXml(portableSetStyle(s.xml), rPr, pPr)
        : portableSetStyle(s.xml),
    )
    .join('')
}

const portableSetStyle = (xml: string): string =>
  mapStyleElements(xml, /^w:(?:numPr|rsid)$/, undefined, () => '')

/** the definitions that give a document the look of a saved style set */
export const customStyleSetUpserts = (setXml: string, targetXml: string): StyleUpsert[] =>
  copyUpserts(`<w:styles>${setXml}</w:styles>`, null, targetXml)

/** every style of `stylesXml` as it stands there, for putting a document's styles back */
export const styleRestoreUpserts = (stylesXml: string): StyleUpsert[] =>
  listStylesXml(stylesXml).map((s) => ({ styleId: s.styleId, sourceXml: s.xml }))

/** a docx / dotx with the definitions applied; text using a removed style falls back to the default */
export async function writeDocxStyles(
  bytes: Uint8Array,
  upserts: readonly StyleUpsert[],
): Promise<Uint8Array> {
  const zip = await loadDocxZip(bytes)
  const file = zip.file(STYLES_PATH)
  if (!file) throw new Error('the file has no styles part')
  let xml = await file.async('string')
  const removed: string[] = []
  xml = applyStyleUpserts(xml, upserts, removed)
  zip.file(STYLES_PATH, bindUnboundPrefixes(xml), { date: file.date })
  if (removed.length > 0) {
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir || !STORY_PART_RE.test(name)) continue
      const part = await entry.async('string')
      const next = dropStyleRefsXml(part, removed)
      if (next !== part) zip.file(name, next, { date: entry.date })
    }
  }
  for (const [name, entry] of Object.entries(zip.files)) if (entry.dir) delete zip.files[name]
  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  })
}
