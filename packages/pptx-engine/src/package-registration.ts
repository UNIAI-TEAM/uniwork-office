import { scanChildren } from './scan'
import { slideIdList, nextSlideId, idAttributes } from './slide-ids'
import { hasContentTypeOverride, hasDefaultFor, maxRelationshipIdNumber } from './xml-utils'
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
  appendContentType(archive, ct, `<Override PartName="/${partPath}" ContentType="${contentType}"/>`)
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
  if (!refs.some((ref) => ref !== source && ref.rId === source.rId)) {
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
  const next = (pres.slice(0, source.start) + pres.slice(source.end)).replace(
    /<p14:sldId\b[^>]*?(?:\/>|>\s*<\/p14:sldId\s*>)/g,
    (tag) => (idAttributes(tag, '<p14:sldId'.length).id === source.sldId ? '' : tag),
  )
  archive.entries.set(path, Buffer.from(next, 'utf8'))
  return true
}
