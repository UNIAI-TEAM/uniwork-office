import { expect, it } from 'vitest'
import JSZip from 'jszip'
import { parseDocx, saveDocx } from '../src/index'
import { buildDocx } from './helpers/build-docx'

const untouched = '<w:p><w:r><w:t xml:space="preserve">  untouched  </w:t></w:r></w:p>'

it.each([
  ['REF _Ref1 \\h', 'Section 1'],
  ['XE "term" \\b', null],
])(
  'preserves the deleted and live instruction tags when saving %s',
  async (instruction, result) => {
    const field = (deleted: boolean) => {
      const tag = deleted ? 'w:delInstrText' : 'w:instrText'
      const textTag = deleted ? 'w:delText' : 'w:t'
      return (
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
        `<w:r><${tag} xml:space="preserve"> ${instruction} </${tag}></w:r>` +
        (result === null
          ? ''
          : '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
            `<w:r><${textTag}>${result}</${textTag}></w:r>`) +
        '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
      )
    }
    const bodyXml =
      '<w:p><w:r><w:t>Before</w:t></w:r>' +
      `<w:del w:id="1" w:author="Reviewer">${field(true)}</w:del>` +
      field(false) +
      '</w:p>' +
      untouched
    const doc = await parseDocx(await buildDocx({ bodyXml }))
    const [paragraph, sibling] = doc.blocks
    expect(paragraph.type).toBe('paragraph')
    const [first, ...fields] = paragraph.runs!
    expect(fields).toHaveLength(2)

    const saved = await saveDocx(doc, [
      {
        kind: 'generated',
        block: { type: 'paragraph', runs: [{ ...first, text: 'Edited' }, ...fields] },
      },
      { kind: 'original', docxIndex: sibling.docxIndex! },
    ])
    const xml = await (await JSZip.loadAsync(saved)).file('word/document.xml')!.async('string')

    const deletion = xml.match(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/)?.[0] ?? ''
    expect(deletion).toContain('<w:delInstrText ')
    expect(deletion).not.toContain('<w:instrText ')
    expect(xml.match(/<w:instrText\b/g)).toHaveLength(1)
    expect(xml).toContain('<w:t xml:space="preserve">Edited</w:t>')
    expect(xml).toContain(untouched)

    const reparsed = await parseDocx(saved)
    const [, ...savedFields] = reparsed.blocks[0].runs!
    expect(savedFields).toEqual(fields)
  },
)

// the fork does not model TA / TC entries: such a paragraph is kept as its original bytes
it.each(['TA \\l "Case name" \\s "Case"', 'TC "Heading" \\l 2'])(
  'keeps the deleted instruction tag of a preserved paragraph holding %s',
  async (instruction) => {
    const field =
      '<w:del w:id="1" w:author="Reviewer"><w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      `<w:r><w:delInstrText xml:space="preserve"> ${instruction} </w:delInstrText></w:r>` +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:del>'
    const paragraphXml = `<w:p><w:r><w:t>Before</w:t></w:r>${field}</w:p>`
    const doc = await parseDocx(await buildDocx({ bodyXml: paragraphXml + untouched }))
    expect(doc.blocks[0].type).toBe('passthrough')
    const saved = await saveDocx(
      doc,
      doc.blocks
        .filter((b) => !b.hidden)
        .map((b) => ({ kind: 'original' as const, docxIndex: b.docxIndex! })),
    )
    const xml = await (await JSZip.loadAsync(saved)).file('word/document.xml')!.async('string')
    expect(xml).toContain(paragraphXml + untouched)
  },
)
