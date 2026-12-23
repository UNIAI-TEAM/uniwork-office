import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { applyTrackedChangesXml, compareDocuments, parseDocx } from '../src/index'
import { buildDocx } from './helpers/build-docx'

const p = (text: string) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>'
const blank = '<w:p w:rsidR="00123456"/>'
// Word writes the language or font of the paragraph mark on most paragraphs
const marked =
  '<w:p><w:pPr><w:rPr><w:lang w:val="en-US"/></w:rPr></w:pPr><w:r><w:t>Title</w:t></w:r></w:p>'

for (const [name, prefix, left, right] of [
  ['append after authored blank', p('Title') + blank, [], ['New', 'Last']],
  ['remove final paragraphs', p('Title'), ['Old', 'Last'], []],
  ['append after a formatted paragraph mark', marked, [], ['New', 'Last']],
  ['remove after a formatted paragraph mark', marked, ['Old', 'Last'], []],
  ['replace plain final region', '', ['A', 'A', 'A'], ['B', 'B', 'B']],
  ['keep two authored blanks', blank + blank, [], ['B']],
] as const) {
  it(name, async () => {
    const make = async (tail: readonly string[]) =>
      parseDocx(await buildDocx({ bodyXml: prefix + tail.map(p).join('') }))
    const original = await make(left)
    const revised = await make(right)
    const { bytes } = await compareDocuments(original, revised)
    const pkg = await JSZip.loadAsync(bytes)
    const redline = await pkg.file('word/document.xml')!.async('string')
    const paragraphs = (doc: typeof original) =>
      doc.blocks
        .filter((block) => !block.hidden)
        .map((block) => block.runs?.map((r) => r.text).join(''))
    for (const [mode, target] of [
      ['accept', revised],
      ['reject', original],
    ] as const) {
      const result = applyTrackedChangesXml(redline, mode)
      expect(result.remaining).toBe(0)
      pkg.file('word/document.xml', result.xml)
      const reopened = await parseDocx(await pkg.generateAsync({ type: 'uint8array' }))
      expect(paragraphs(reopened)).toEqual(paragraphs(target))
      expect(result.xml.match(/<w:sectPr\b/g)).toHaveLength(1)
    }
  })
}
