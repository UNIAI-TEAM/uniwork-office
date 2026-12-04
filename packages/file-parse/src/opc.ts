import type JSZip from 'jszip'
import { XMLParser } from 'fast-xml-parser'

// fast-xml-parser 5.12 accepts a named-entity map here. An empty map enables
// XML numeric references without enabling HTML-only names such as &copy;.
export function officeXmlParser(options: ConstructorParameters<typeof XMLParser>[0]) {
  return new XMLParser({
    ...options,
    // @ts-expect-error 5.12 declares this option boolean but also supports a map
    htmlEntities: {},
  })
}

function stripNamespacePrefix(name: string): string {
  const separator = name.indexOf(':')
  return separator < 0 ? name : name.slice(separator + 1)
}

// Text fidelity: no trim (xml:space="preserve" runs carry the spaces between words),
// no numeric coercion of tag values (otherwise <t>02139</t> becomes a number and loses characters)
export const manifestParser = officeXmlParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
  removeNSPrefix: false,
  transformTagName: stripNamespacePrefix,
  // trimValues also governs attributes. Preserve worksheet names, but trim relationship
  // IDs, targets and cell references: an untrimmed Target builds the wrong zip path,
  // which silently drops the whole sheet.
  attributeValueProcessor: (name, value) => (name === 'name' ? value : value.trim()),
})

export function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

export function relationshipId(node: Record<string, unknown>): string {
  const qualified = Object.entries(node).find(([key]) => /^@_[^:]+:id$/.test(key))
  return String(qualified?.[1] ?? node['@_id'] ?? '')
}

export async function zipText(zip: JSZip, path: string): Promise<string | undefined> {
  const file = zip.file(path)
  return file ? file.async('text') : undefined
}

// The Word importer has also accepted relationships with prefixed attributes.
const wordRelsParser = officeXmlParser({ ignoreAttributes: false, removeNSPrefix: true })

export async function readRelationships(
  zip: JSZip,
  part: string,
  mode?: 'word',
): Promise<Record<string, string>[] | undefined> {
  const relsPath = part ? part.replace(/([^/]+)$/, '_rels/$1.rels') : '_rels/.rels'
  const xml = await zipText(zip, relsPath)
  if (xml === undefined) return undefined
  const parser = mode === 'word' ? wordRelsParser : manifestParser
  return asArray(parser.parse(xml).Relationships?.Relationship)
}

/** Word also accepts a literal-percent legacy target and a conventional fallback if a rel is missing. */
export async function mainPartPath(
  zip: JSZip,
  conventional: string,
  mode?: 'word',
): Promise<string> {
  for (const rel of (await readRelationships(zip, '', mode)) ?? []) {
    if (
      !String(rel['@_Type'] ?? '').endsWith('/officeDocument') ||
      String(rel['@_TargetMode'] ?? '').toLowerCase() === 'external'
    )
      continue
    const target = String(rel['@_Target'] ?? '')
    if (!target) continue
    const resolved = resolveTarget('', target)
    if (resolved && (mode !== 'word' || zip.file(resolved))) return resolved
    if (mode === 'word') {
      const raw = target.replace(/^\//, '')
      if (zip.file(raw)) return raw
    }
  }
  return conventional
}

/**
 * Resolve an OPC relationship target against the part that owns the .rels.
 * Some Windows producers emit backslash separators; OPC uses forward slashes,
 * so normalize before splitting. `..` is clamped at the zip root so a hostile
 * `../../..` chain cannot read as a deeper traversal than root.
 */
export function resolveTarget(basePart: string, target: string): string {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) return ''
  let decoded: string
  try {
    decoded = decodeURIComponent(target)
  } catch {
    return ''
  }
  const baseSlash = basePart.lastIndexOf('/')
  // the root anchor has to be tested on the normalized string: a backslash-led
  // "\ppt\slides\slide2.xml" is root-anchored too, and testing `decoded` left it
  // resolving relative to the base part, quietly dropping the part
  const normalized = decoded.replace(/\\/g, '/')
  const parts = normalized.startsWith('/')
    ? []
    : (baseSlash >= 0 ? basePart.slice(0, baseSlash) : '').split('/').filter(Boolean)
  for (const seg of normalized.split('/')) {
    if (seg === '.' || seg === '') continue
    if (seg === '..') {
      if (parts.length > 0) parts.pop()
    } else parts.push(seg)
  }
  return parts.join('/')
}
