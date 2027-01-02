/**
 * Slide Show > Custom Shows: `<p:custShowLst>` in presentation.xml. A show
 * names its slides by their presentation relationship ids, so it follows
 * slides that move and loses the ones that are deleted.
 */
import type { OpenedPptx } from './index'
import { resolveTarget } from './zip'

export interface CustomShowDef {
  id: number
  name: string
  /** deck indexes, in play order; a slide may appear more than once */
  slideIndexes: number[]
}

const PRES_PATH = 'ppt/presentation.xml'
const LIST = /<p:custShowLst\b[^>]*?(?:\/>|>[\s\S]*?<\/p:custShowLst>)/
// the children of p:presentation that follow custShowLst in the schema. Its extLst is the last of
// them; others have an extLst of their own earlier (a sldId, say)
const FOLLOWERS = /<p:(?:photoAlbum|custDataLst|kinsoku|defaultTextStyle|modifyVerifier)\b/

const COMMENTS_AND_PIS = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g

function afterCustShows(presXml: string): number {
  const follower = FOLLOWERS.exec(presXml)
  if (follower) return follower.index
  const end = presXml.lastIndexOf('</p:presentation>')
  const open: number[] = []
  for (const m of presXml.matchAll(/<p:extLst\b[^>]*?(\/?)>|<\/p:extLst>/g)) {
    const closing = m[0].startsWith('</')
    if (!closing && m[1] !== '/') {
      open.push(m.index)
      continue
    }
    const start = closing ? open.pop() : m.index
    const after = presXml.slice(m.index + m[0].length, end).replace(COMMENTS_AND_PIS, '')
    if (start !== undefined && !after.trim()) return start
  }
  return end
}

const unescapeXml = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** deck index of each slide relationship id of the presentation part */
function slideRelIds(opened: OpenedPptx): Map<string, number> {
  const out = new Map<string, number>()
  for (const rel of opened.archive.readRels(PRES_PATH).values()) {
    if (!rel.type.endsWith('/slide')) continue
    const path = resolveTarget(PRES_PATH, rel.target)
    const index = opened.deck.slides.findIndex((s) => s.path === path)
    if (index >= 0) out.set(rel.id, index)
  }
  return out
}

export function parseCustomShows(
  presXml: string | null | undefined,
  indexOfRel: (rId: string) => number | undefined,
): CustomShowDef[] {
  const list = presXml ? LIST.exec(presXml)?.[0] : undefined
  if (!list) return []
  const shows: CustomShowDef[] = []
  for (const m of list.matchAll(/<p:custShow\b([^>]*?)(?:\/>|>([\s\S]*?)<\/p:custShow>)/g)) {
    const id = /\sid="(\d+)"/.exec(m[1] ?? '')?.[1]
    const name = /\sname="([^"]*)"/.exec(m[1] ?? '')?.[1]
    if (id === undefined || name === undefined) continue
    const slideIndexes: number[] = []
    for (const s of (m[2] ?? '').matchAll(/<p:sld\b[^>]*\br:id="([^"]+)"/g)) {
      const index = indexOfRel(s[1]!)
      if (index !== undefined) slideIndexes.push(index)
    }
    shows.push({ id: Number(id), name: unescapeXml(name), slideIndexes })
  }
  return shows
}

export function readCustomShows(opened: OpenedPptx): CustomShowDef[] {
  const rels = slideRelIds(opened)
  return parseCustomShows(opened.archive.readText(PRES_PATH), (rId) => rels.get(rId))
}

function sameShows(a: CustomShowDef[], b: CustomShowDef[]): boolean {
  return (
    a.length === b.length &&
    a.every((show, i) => {
      const other = b[i]!
      return (
        show.id === other.id &&
        show.name === other.name &&
        show.slideIndexes.length === other.slideIndexes.length &&
        show.slideIndexes.every((index, k) => index === other.slideIndexes[k])
      )
    })
  )
}

/** Replaces the deck's custom shows; false when the file already lists exactly these. */
export function setCustomShows(opened: OpenedPptx, shows: CustomShowDef[]): boolean {
  if (sameShows(readCustomShows(opened), shows)) return false
  const pres = opened.archive.readText(PRES_PATH)
  if (!pres) return false
  const relOfIndex = new Map([...slideRelIds(opened)].map(([rId, index]) => [index, rId]))
  const items = shows.map((show) => {
    const slides = show.slideIndexes
      .map((index) => relOfIndex.get(index))
      .filter((rId): rId is string => !!rId)
      .map((rId) => `<p:sld r:id="${rId}"/>`)
      .join('')
    return `<p:custShow name="${escapeXml(show.name)}" id="${show.id}"><p:sldLst>${slides}</p:sldLst></p:custShow>`
  })
  const list = items.length ? `<p:custShowLst>${items.join('')}</p:custShowLst>` : ''
  const existing = LIST.exec(pres)
  const at = existing ? -1 : afterCustShows(pres)
  if (!existing && at < 0) return false
  const next = existing
    ? pres.replace(existing[0], () => list)
    : pres.slice(0, at) + list + pres.slice(at)
  if (next === pres) return false
  opened.archive.entries.set(PRES_PATH, Buffer.from(next, 'utf8'))
  return true
}

/** presentation.xml without the deleted slide's entries in any custom show */
export function dropSlideFromCustomShows(presXml: string, rId: string): string {
  const list = LIST.exec(presXml)?.[0]
  if (!list) return presXml
  const entry = new RegExp(`<p:sld\\b[^>]*?\\br:id="${rId}"[^>]*?(?:/>|>\\s*</p:sld>)`, 'g')
  // a show left without slides goes too: PowerPoint has no empty custom show
  const left = list
    .replace(entry, '')
    .replace(/<p:custShow\b[^>]*>\s*<p:sldLst\s*(?:\/>|>\s*<\/p:sldLst>)\s*<\/p:custShow>/g, '')
  return presXml.replace(list, () => (/<p:custShow\b/.test(left) ? left : ''))
}
