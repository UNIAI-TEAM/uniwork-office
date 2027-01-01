/** what Edit > Links did to a link field of a part kept as XML */
export interface LinkFieldEdit {
  instr?: string
  locked?: boolean
  /** Break Link: the field is gone, its result stays */
  broken?: true
}

/** by the place of the field among the link fields of the XML as the file has it */
export type LinkFieldEdits = Record<number, LinkFieldEdit>

/** the link fields of `xml` as the edits leave them: a broken one is not listed */
export function editedBlockLinkFields(xml: string, edits?: LinkFieldEdits): BlockLinkField[] {
  return blockLinkFields(xml).flatMap((field) => {
    const edit = edits?.[field.index]
    if (!edit) return [field]
    if (edit.broken) return []
    return [{ ...field, instr: edit.instr ?? field.instr, locked: edit.locked ?? field.locked }]
  })
}

/** `xml` with the edits made in it; one that finds no field leaves the XML as it is */
export function applyLinkFieldEdits(xml: string, edits: LinkFieldEdits): string {
  let out = xml
  // from the last: a field taken out leaves the ones before it their places
  for (const index of Object.keys(edits)
    .map(Number)
    .sort((a, b) => b - a)) {
    const { broken, ...change } = edits[index]
    out = (broken ? breakBlockLinkField(out, index) : editBlockLinkField(out, index, change)) ?? out
  }
  return out
}

/** the outside file the first picture of a block is linked to, when its blip names one */
export function pictureLinkTarget(
  xml: string,
  rels: ReadonlyMap<string, { target: string; targetMode?: string }>,
): string | null {
  const blip = /<a:blip\b[^>]*>/.exec(xml)?.[0]
  const rId = blip && /\br:link\s*=\s*["']([^"']+)["']/.exec(blip)?.[1]
  const rel = rId ? rels.get(rId) : undefined
  return rel?.targetMode === 'External' && rel.target ? rel.target : null
}

const LINK_TOKEN = 'aidocs-link:'
const LINK_TOKEN_RE = /\br:link="aidocs-link:([^"]*)"/g

/**
 * What a picture's `r:link` holds between an edit and the save when the link
 * is new or names another file: the target itself, which the save turns into
 * an external relationship of the part the picture is in.
 */
export const pictureLinkToken = (target: string): string => LINK_TOKEN + encodeURIComponent(target)

/** every pending picture link of the XML as the relationship `relate` gives its target */
export function resolvePictureLinkTokens(xml: string, relate: (target: string) => string): string {
  if (!xml.includes(LINK_TOKEN)) return xml
  return xml.replace(LINK_TOKEN_RE, (whole, token: string) => {
    try {
      return `r:link="${relate(decodeURIComponent(token))}"`
    } catch {
      return whole
    }
  })
}

/** the first picture of a block linked to the relationship given, or to nothing */
export function withPictureLink(xml: string, rId: string | null): string {
  const blip = /<a:blip\b[^>]*>/.exec(xml)
  if (!blip) return xml
  let tag = blip[0].replace(/\s+r:link\s*=\s*["'][^"']*["']/, '')
  if (rId !== null) tag = tag.replace(/^<a:blip\b/, `<a:blip r:link="${rId}"`)
  return xml.slice(0, blip.index) + tag + xml.slice(blip.index + blip[0].length)
}
