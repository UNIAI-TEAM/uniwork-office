import { xmlTagEnd } from './xml-boundaries'

const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** Decode a raw XML value once: a decoded ampersand must not start a second reference. */
export function decodeXmlText(value: string): string {
  if (!value.includes('&')) return value
  return value.replace(
    /&(amp|lt|gt|quot|apos|#[0-9]+|#[xX][0-9a-fA-F]+);/g,
    (source, ref: string) => {
      if (ref[0] !== '#') return named[ref]!
      const hex = ref[1] === 'x' || ref[1] === 'X'
      const cp = parseInt(ref.slice(hex ? 2 : 1), hex ? 16 : 10)
      return cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : source
    },
  )
}

/** Read only attributes of the opening tag (or its raw attribute list).
 * Consume both quotes of each value, including any attribute-like text inside. */
export function readXmlAttribute(tag: string, name: string, localName = false): string | undefined {
  if (tag.startsWith('<')) tag = tag.slice(0, xmlTagEnd(tag, 0))
  for (const m of tag.matchAll(/([^\s=/<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const key = m[1]!
    if (key === name || (localName && key.slice(key.lastIndexOf(':') + 1) === name))
      return decodeXmlText(m[2] ?? m[3]!)
  }
  return undefined
}
