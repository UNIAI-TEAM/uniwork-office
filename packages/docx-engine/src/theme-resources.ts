/** Embedded theme pictures travel with their relationship, never as host file paths. */
import type JSZip from 'jszip'
import { parseRels, resolveRelationshipTargetPath } from './parse-package'
import { referencedRelationshipIds } from './resource-cleanup'
import { attrsOf, childrenOf, nameOf, xmlParser, type XNode } from './xml-utils'
import { escapeXmlAttr } from './xml-utils'
import { bindUnboundPrefixes, rootNamespaces } from './xml-namespaces'

export interface ThemeResource {
  id: string
  extension: string
  contentType: string
  base64: string
}

const IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
export const themeRelsPath = (part: string): string => part.replace(/([^/]+)$/, '_rels/$1.rels')
const MAX_MEDIA_BASE64 = 88 * 1024 * 1024

/** Validate the serialized IPC/defaults payload before allocating bytes or package paths. */
export function validateThemeResources(value: unknown): value is ThemeResource[] {
  if (!Array.isArray(value) || value.length > 256) return false
  let size = 0
  const ids = new Set<string>()
  return value.every((r) => {
    if (
      !r ||
      typeof r.id !== 'string' ||
      !/^[\w.-]+$/.test(r.id) ||
      ids.has(r.id) ||
      typeof r.extension !== 'string' ||
      !/^[a-z0-9]{1,8}$/i.test(r.extension) ||
      typeof r.contentType !== 'string' ||
      !/^image\/[a-z0-9.+-]+$/i.test(r.contentType) ||
      typeof r.base64 !== 'string' ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(r.base64) ||
      r.base64.length % 4 !== 0
    )
      return false
    ids.add(r.id)
    size += r.base64.length
    return size <= MAX_MEDIA_BASE64
  })
}

/** Read only the embedded image relationships the selected theme XML actually uses. */
export async function readThemeResources(
  zip: JSZip,
  part: string,
  xml: string,
): Promise<ThemeResource[]> {
  const ids = referencedRelationshipIds(xml)
  if (!ids.size) return []
  const rels = await parseRels(zip, themeRelsPath(part))
  const types = await zip.file('[Content_Types].xml')?.async('string')
  const root = types && (xmlParser.parse(types) as XNode[]).find((n) => nameOf(n) === 'Types')
  const entries = root ? childrenOf(root) : []
  const resources: ThemeResource[] = []
  for (const id of ids) {
    const rel = rels.get(id)
    // Unknown/external relationships stay opaque in their source. Never fetch them,
    // flatten their fills or emit a new package with a dangling reference.
    if (!rel || rel.type !== IMAGE_REL || rel.targetMode === 'External')
      throw new Error('Theme contains an unresolved or external picture relationship')
    const path = resolveRelationshipTargetPath(part, rel.target)
    const file = path && zip.file(path)
    if (!path || !file) throw new Error('Theme picture is missing from the package')
    const extension = /\.([a-z0-9]{1,8})$/i.exec(path)?.[1] ?? ''
    const override = entries.find(
      (n) => nameOf(n) === 'Override' && attrsOf(n).PartName === '/' + path,
    )
    const fallback = entries.find(
      (n) =>
        nameOf(n) === 'Default' && attrsOf(n).Extension?.toLowerCase() === extension.toLowerCase(),
    )
    const contentType = attrsOf(override ?? fallback ?? {}).ContentType ?? ''
    resources.push({ id, extension, contentType, base64: await file.async('base64') })
  }
  if (!validateThemeResources(resources))
    throw new Error('Theme picture data is unsupported or too large')
  return resources
}

/** Install into a private output ZIP and remap only the supplied XML fragment.
 * Existing theme relationships/media, including unknown ones, remain byte-preserved. */
export async function installThemeResources(
  zip: JSZip,
  part: string,
  xml: string,
  resources: ThemeResource[],
): Promise<string> {
  if (!validateThemeResources(resources)) throw new Error('Invalid theme picture data')
  const wanted = referencedRelationshipIds(xml)
  if ([...wanted].some((id) => !resources.some((r) => r.id === id)))
    throw new Error('Theme picture relationship has no embedded data')
  if (!wanted.size) return xml
  const path = themeRelsPath(part)
  const rels = await parseRels(zip, path)
  let relXml =
    (await zip.file(path)?.async('string')) ?? `<Relationships xmlns="${RELS_NS}"></Relationships>`
  relXml = relXml.replace(/<Relationships([^>]*)\/>/, '<Relationships$1></Relationships>')
  let types = await zip.file('[Content_Types].xml')?.async('string')
  if (!types) throw new Error('Theme package has no content types')
  types = types.replace(/<Types([^>]*)\/>/, '<Types$1></Types>')
  // Unknown package wrappers are left intact; do not silently emit pictures
  // without inserting their relationship/content-type declaration.
  if (!relXml.includes('</Relationships>') || !types.includes('</Types>'))
    throw new Error('Theme package declarations cannot be updated safely')
  const folder = part.slice(0, part.lastIndexOf('/') + 1)
  const remap = new Map<string, string>()
  let nextId = 1
  let nextFile = 1
  for (const resource of resources) {
    if (!wanted.has(resource.id)) continue
    while (rels.has(`rId${nextId}`)) nextId++
    const id = `rId${nextId++}`
    let target: string
    do {
      target = `media/theme-picture${nextFile++}.${resource.extension.toLowerCase()}`
    } while (zip.file(folder + target))
    zip.file(folder + target, resource.base64, { base64: true })
    relXml = relXml.replace(
      '</Relationships>',
      `<Relationship Id="${id}" Type="${IMAGE_REL}" Target="${target}"/></Relationships>`,
    )
    types = types.replace(
      '</Types>',
      `<Override PartName="${escapeXmlAttr('/' + folder + target)}" ContentType="${escapeXmlAttr(resource.contentType)}"/></Types>`,
    )
    remap.set(resource.id, id)
  }
  zip.file(path, relXml)
  zip.file('[Content_Types].xml', types)
  const prefixes = new Set([
    'r',
    ...Object.entries(rootNamespaces(xml))
      .filter(([, ns]) => ns.endsWith('/relationships'))
      .map(([prefix]) => prefix),
  ])
  const rewritten = xml.replace(
    /\b([\w.-]+):(embed|link|id)\s*=\s*(["'])([^"']*)\3/g,
    (all, prefix: string, attr: string, quote: string, id: string) =>
      prefixes.has(prefix) && remap.has(id)
        ? `${prefix}:${attr}=${quote}${remap.get(id)}${quote}`
        : all,
  )
  const installed = new Set(remap.values())
  if ([...referencedRelationshipIds(rewritten)].some((id) => !installed.has(id)))
    throw new Error('Theme contains a relationship attribute that cannot be transferred safely')
  return bindUnboundPrefixes(rewritten)
}
