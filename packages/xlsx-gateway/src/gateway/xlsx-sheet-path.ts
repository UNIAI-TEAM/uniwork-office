import { resolveRelTarget } from './xlsx-drawing-add'
import { decodeXmlText } from './xlsx-escapes'
import { readAttribute as readXmlAttribute } from './xlsx-sheets'

/// Where the relationships of xl/workbook.xml lead.

export function* worksheetTargets(rels: string): Generator<[string, string]> {
  for (const [tag] of rels.matchAll(/<Relationship\b(?:"[^"]*"|'[^']*'|[^>"'])*>/g)) {
    const id = readXmlAttribute(tag, 'Id')
    const target = readXmlAttribute(tag, 'Target')
    if (id && target) yield [id, target]
  }
}

export function worksheetPartPath(target: string): string {
  return resolveRelTarget('xl/workbook.xml', decodeXmlText(target).replace(/^\/?xl\//, ''))
}
