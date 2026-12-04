/** Return the offset after opaque markup, or null when an element tag starts here. */
export function opaqueMarkupEnd(xml: string, start: number): number | null {
  if (xml.startsWith('<!--', start)) {
    const at = xml.indexOf('-->', start + 4)
    return at === -1 ? xml.length : at + 3
  }
  if (xml.startsWith('<![CDATA[', start)) {
    const at = xml.indexOf(']]>', start + 9)
    return at === -1 ? xml.length : at + 3
  }
  if (xml.startsWith('<?', start)) {
    const at = xml.indexOf('?>', start + 2)
    return at === -1 ? xml.length : at + 2
  }
  if (!xml.startsWith('<!', start)) return null
  let quote = ''
  let subsetDepth = 0
  for (let index = start + 2; index < xml.length; index += 1) {
    const character = xml[index]
    if (quote) {
      if (character === quote) quote = ''
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (character === '[') {
      subsetDepth += 1
    } else if (character === ']') {
      subsetDepth = Math.max(0, subsetDepth - 1)
    } else if (character === '>' && subsetDepth === 0) {
      return index + 1
    }
  }
  return xml.length
}

/** Skip to the end of an element tag without stopping inside a quoted attribute. */
export function xmlTagEnd(xml: string, start: number): number {
  let quote = ''
  for (let index = start + 1; index < xml.length; index += 1) {
    const character = xml[index]
    if (quote) {
      if (character === quote) quote = ''
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (character === '>') {
      return index + 1
    }
  }
  return xml.length
}
