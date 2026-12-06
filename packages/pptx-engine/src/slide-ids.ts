import { scanChildren } from './scan'
import { decodeNumericCharRefs } from './xml-utils'

/** Read ID attributes from an opening tag without matching text inside other attributes or children. */
export function idAttributes(xml: string, afterTagName: number): Record<string, string> {
  const attrs: Record<string, string> = Object.create(null)
  const attr = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y
  attr.lastIndex = afterTagName
  for (let m; (m = attr.exec(xml));) {
    if (m[1] === 'id' || m[1] === 'r:id' || m[1] === 'Id') {
      const value = m[2] ?? m[3]!
      attrs[m[1]] = value.includes('&#') ? decodeNumericCharRefs(value) : value
    }
  }
  return attrs
}

/** Keep the entire reference, including optional children, for lossless moves. */
export function slideIdList(xml: string) {
  const { elements, closeAt } = scanChildren(xml, 'p:sldIdLst', (name) => name === 'p:sldId')
  const refs = elements.map(({ start, end }) => {
    const attrs = idAttributes(xml, start + '<p:sldId'.length)
    return { start, end, sldId: attrs.id ?? '', rId: attrs['r:id'] ?? '' }
  })
  return { refs, closeAt }
}

/** ST_SlideId is 256..2147483647. */
const SLIDE_ID_MIN = 256
const SLIDE_ID_MAX = 2147483647

/** Next p:sldId/@id for a presentation part: max+1, or the lowest free id once a deck sits at the ceiling. */
export function nextSlideId(presXml: string, refs = slideIdList(presXml).refs): number {
  const used = new Set<number>()
  for (const { sldId } of refs) {
    // Out-of-range values are invalid per ST_SlideId; ignoring them keeps a
    // single hostile attribute from forcing the ceiling scan below.
    const n = /^\d+$/.test(sldId) ? Number(sldId) : NaN
    if (Number.isSafeInteger(n) && n >= SLIDE_ID_MIN && n <= SLIDE_ID_MAX) used.add(n)
  }
  // Loop-based max: spreading `used` into Math.max overflows the call stack
  // on decks with hundreds of thousands of slides.
  let max = SLIDE_ID_MIN - 1
  for (const n of used) if (n > max) max = n
  let id = max + 1
  if (id > SLIDE_ID_MAX) {
    id = SLIDE_ID_MIN
    while (used.has(id)) {
      id++
      if (id > SLIDE_ID_MAX) throw new Error('pptx: slide id space exhausted')
    }
  }
  return id
}
