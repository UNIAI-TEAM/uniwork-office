import { scanChildren } from './scan'
import { sourcePartForRels } from './resource-cleanup'
import { slideIdList, nextSlideId, idAttributes } from './slide-ids'
import {
  escapeXmlAttr,
  hasContentTypeOverride,
  hasDefaultFor,
  maxRelationshipIdNumber,
} from './xml-utils'
import { relsPathFor, resolveTarget, type PackageArchive } from './zip'

const CONTENT_TYPES = '[Content_Types].xml'

function appendContentType(archive: PackageArchive, xml: string, entry: string): void {
  archive.entries.set(
    CONTENT_TYPES,
    Buffer.from(
      xml.replace('</Types>', () => entry + '</Types>'),
      'utf8',
    ),
  )
}

export function addContentTypeDefault(archive: PackageArchive, ext: string, mime: string): void {
  const xml = archive.readText(CONTENT_TYPES)
  if (xml && !hasDefaultFor(xml, ext)) {
    appendContentType(archive, xml, `<Default Extension="${ext}" ContentType="${mime}"/>`)
  }
}

/** Add an Override to [Content_Types].xml (skipped if already present). */
export function addContentTypeOverride(
  archive: PackageArchive,
  partPath: string,
  contentType: string,
): void {
  const ct = archive.readText(CONTENT_TYPES)
  if (!ct || hasContentTypeOverride(ct, partPath)) return
  const partName = escapeXmlAttr(`/${partPath}`)
  appendContentType(archive, ct, `<Override PartName="${partName}" ContentType="${contentType}"/>`)
}

const EMPTY_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'

/** Append one internal relationship. The target is already in package XML form. */
export function addPartRelationship(
  archive: PackageArchive,
  sourcePath: string,
  type: string,
  target: string,
  existingRels?: string,
): string {
  const path = relsPathFor(sourcePath)
  const xml = existingRels ?? archive.readText(path) ?? EMPTY_RELS
  const rid = `rId${maxRelationshipIdNumber(xml) + 1}`
  const rel = `<Relationship Id="${rid}" Type="${type}" Target="${target}"/>`
  archive.entries.set(
    path,
    Buffer.from(
      xml.replace('</Relationships>', () => rel + '</Relationships>'),
      'utf8',
    ),
  )
  return rid
}

export const SLIDE_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'
const SLIDE_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide'

/** New slide part path: number = existing max + 1. */
export function nextSlidePath(archive: PackageArchive): string {
  let maxNum = 0
  for (const path of archive.entries.keys()) {
    const m = /^ppt\/slides\/slide(\d+)\.xml$/.exec(path)
    if (m) maxNum = Math.max(maxNum, Number(m[1]))
  }
  return `ppt/slides/slide${maxNum + 1}.xml`
}

function sourceReference(
  archive: PackageArchive,
  pres: string,
  sourcePath: string,
  sourceIndex: number,
) {
  const { refs, closeAt } = slideIdList(pres)
  const rels = archive.readRels('ppt/presentation.xml')
  const targetsSource = (ref: (typeof refs)[number]) => {
    const rel = rels.get(ref.rId)
    return rel && resolveTarget('ppt/presentation.xml', rel.target) === sourcePath
  }
  const indexed = refs[sourceIndex]
  const source = indexed && targetsSource(indexed) ? indexed : refs.find(targetsSource)
  return { refs, closeAt, source }
}

/** Link an existing slide part into the presentation order immediately after its source. */
export function registerSlideReference(
  archive: PackageArchive,
  sourcePath: string,
  sourceIndex: number,
  newPath: string,
): boolean {
  const presRelsPath = 'ppt/_rels/presentation.xml.rels'
  const presRels = archive.readText(presRelsPath)
  const presPath = 'ppt/presentation.xml'
  const pres = archive.readText(presPath)
  if (!presRels || !pres) return false
  const { refs, closeAt, source } = sourceReference(archive, pres, sourcePath, sourceIndex)
  if (closeAt < 0) return false
  const at = source?.end ?? closeAt
  const newRid = addPartRelationship(
    archive,
    presPath,
    SLIDE_REL_TYPE,
    newPath.slice('ppt/'.length),
    presRels,
  )

  const newSldId = `<p:sldId id="${nextSlideId(pres, refs)}" r:id="${newRid}"/>`
  const nextPres = pres.slice(0, at) + newSldId + pres.slice(at)
  archive.entries.set(presPath, Buffer.from(nextPres, 'utf8'))
  return true
}

const ATTRS = `((?:\\s+[\\w:.-]+\\s*=\\s*(?:"[^"]*"|'[^']*'))*)\\s*`
const LINK = 'a:hlink(?:Click|Hover|MouseOver)'
/** Link elements, and the empty p:sld entries of custom shows and the outline view. */
const SLIDE_REFERENCE = new RegExp(
  `<(${LINK}|p:sld)${ATTRS}(?:/>|>\\s*</\\1\\s*>)|<(${LINK})${ATTRS}>[\\s\\S]*?</\\3\\s*>`,
  'g',
)

/** Drop the links and slide-list entries whose relationship id is gone. */
export function dropSlideReferences(xml: string, isGone: (id: string) => boolean): string {
  return xml.replace(SLIDE_REFERENCE, (tag, _name, attrs, _linkName, linkAttrs) => {
    const id = /\s[\w.-]+:id\s*=\s*(["'])(.*?)\1/.exec(attrs ?? linkAttrs)?.[2]
    return id && isGone(id) ? '' : tag
  })
}

/** Links in a part's XML that was parsed before the slide they point at was deleted. */
export function dropDanglingLinks(archive: PackageArchive, partPath: string, xml: string): string {
  const rels = archive.readRels(partPath)
  return dropSlideReferences(xml, (id) => !rels.has(id))
}

/** Remove every relationship to a part, returning the removed ids per source part. */
export function removeRelationshipsTo(
  archive: PackageArchive,
  target: string,
): Map<string, Set<string>> {
  const removed = new Map<string, Set<string>>()
  for (const relsPath of [...archive.entries.keys()]) {
    const source = sourcePartForRels(relsPath)
    if (source == null) continue
    const ids = new Set<string>()
    for (const rel of archive.readRels(source).values())
      if (rel.targetMode !== 'External' && resolveTarget(source, rel.target) === target)
        ids.add(rel.id)
    if (!ids.size) continue
    let xml = archive.readText(relsPath)!
    const rows = scanChildren(xml, 'Relationships', (name) => name === 'Relationship').elements
    for (const row of rows.reverse())
      if (ids.has(idAttributes(xml, row.start + '<Relationship'.length).Id ?? ''))
        xml = xml.slice(0, row.start) + xml.slice(row.end)
    archive.entries.set(relsPath, Buffer.from(xml, 'utf8'))
    removed.set(source, ids)
  }
  return removed
}

export function unregisterSlideReference(
  archive: PackageArchive,
  sourcePath: string,
  sourceIndex: number,
): boolean {
  const path = 'ppt/presentation.xml'
  const pres = archive.readText(path)
  const relsPath = relsPathFor(path)
  const rels = archive.readText(relsPath)
  if (!pres || !rels) return false
  const { source, refs } = sourceReference(archive, pres, sourcePath, sourceIndex)
  if (!source) return false
  const lastUse = !refs.some((ref) => ref !== source && ref.rId === source.rId)
  if (lastUse) {
    const row = scanChildren(
      rels,
      'Relationships',
      (name) => name === 'Relationship',
    ).elements.find((el) => idAttributes(rels, el.start + '<Relationship'.length).Id === source.rId)
    if (!row) return false
    archive.entries.set(
      relsPath,
      Buffer.from(rels.slice(0, row.start) + rels.slice(row.end), 'utf8'),
    )
  }
  // The next new slide can get this id again and would join the section still listing it.
  // Some writers list the relationship id there instead (see getSections).
  let next = (pres.slice(0, source.start) + pres.slice(source.end)).replace(
    /<p14:sldId\b[^>]*?(?:\/>|>\s*<\/p14:sldId\s*>)/g,
    (tag) => {
      const { id } = idAttributes(tag, '<p14:sldId'.length)
      return id === source.sldId || (lastUse && id === source.rId) ? '' : tag
    },
  )
  if (lastUse) next = dropSlideReferences(next, (id) => id === source.rId)
  archive.entries.set(path, Buffer.from(next, 'utf8'))
  return true
}
