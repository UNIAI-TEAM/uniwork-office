import { describe, expect, it } from 'vitest'
import { parseDocx, saveDocx } from '../src/index'
import { splitSdtParts } from '../src/parse-sdt'
import { scanBody } from '../src/scan'
import { buildDocx } from './helpers/build-docx'

const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
const control = (tag: string, xml: string) =>
  `<w:sdt><w:sdtPr><w:tag w:val="${tag}"/></w:sdtPr><w:sdtContent>${xml}</w:sdtContent></w:sdt>`

describe('DOCX range preservation', () => {
  it('retains opaque markup exactly once per original occurrence when raw XML is edited', async () => {
    const note = '<!--edit annotation-->'
    const cdata = '<![CDATA[value]]>'
    const body = '<w:p>' + note + '<w:r><w:t>' + cdata + '</w:t></w:r>' + cdata + note + '</w:p>'
    const doc = await parseDocx(await buildDocx({ bodyXml: body }))
    // One annotation is already present; the other annotation and non-text CDATA are missing.
    // The identical CDATA inside w:t is text, so it cannot stand in for the missing markup.
    const raw = '<w:p>' + note + '<w:r><w:t>' + cdata + '</w:t></w:r></w:p>'
    const saved = await saveDocx(doc, [{ kind: 'xml', docxIndex: 0, xml: raw }])
    expect((await parseDocx(saved)).internal.documentXml).toBe(doc.internal.documentXml)
  })

  it('keeps detached, leading and trailing decorations when blocks are deleted and reordered', async () => {
    const toDrop = p('gone').replace('</w:p>', '<!--nested--></w:p>')
    const body =
      '<!--lead-->' + toDrop + '<!--gap-->' + p('B') + '<?keep?>' + p('C') + '<!--tail-->'
    const doc = await parseDocx(await buildDocx({ bodyXml: body }))
    const saved = await saveDocx(doc, [
      { kind: 'original', docxIndex: 2 },
      { kind: 'original', docxIndex: 1 },
    ])
    const expected =
      '<!--lead--><!--nested-->' + p('C') + '<!--tail--><!--gap-->' + p('B') + '<?keep?>'
    expect((await parseDocx(saved)).internal.documentXml).toBe(
      doc.internal.documentXml.replace(body, expected),
    )
  })

  it('keeps enclosing and sibling control boundaries across inline controls, empty children and a table', async () => {
    const first = control('A', p('A'))
    const inline = '<w:p>' + control('inline', '<w:r><w:t>text</w:t></w:r>') + '</w:p>'
    const table = '<w:tbl><w:tr><w:tc>' + p('cell') + '</w:tc></w:tr></w:tbl>'
    const body = control('outer', first + inline + control('B', '<w:p/>' + table))
    const doc = await parseDocx(await buildDocx({ bodyXml: body }))
    const blocks = doc.blocks.filter((b) => !b.hidden)
    expect(blocks.map((b) => b.sdtShells?.map((s) => s.tag))).toEqual([
      ['outer', 'A'],
      ['outer'],
      ['outer', 'B'],
      ['outer', 'B'],
    ])
    expect(blocks[1].inlineContentControls?.map((s) => s.tag)).toEqual(['inline'])
    for (const b of blocks) {
      for (const shell of b.sdtShells!) {
        expect(
          blocks[shell.openBlock!].originalXml!.startsWith(shell.openXml, shell.openOffset),
        ).toBe(true)
        expect(
          blocks[shell.closeBlock!].originalXml!.startsWith(shell.closeXml, shell.closeOffset),
        ).toBe(true)
      }
    }
    const out = await saveDocx(
      doc,
      blocks.map((b) => ({ kind: 'original', docxIndex: b.docxIndex! })),
      {
        contentControls: { unwrap: [{ tag: 'B' }] },
      },
    )
    const expected = control('outer', first + inline + '<w:p/>' + table)
    expect((await parseDocx(out)).internal.documentXml).toBe(
      doc.internal.documentXml.replace(body, expected),
    )
  })

  it('keeps the empty and truncated scanner results and refuses a missing body', () => {
    const truncated = '<w:body><w:p/><!--unfinished'
    const scan = scanBody(truncated)
    expect(scan.opaqueRegions.map((r) => truncated.slice(r.start, r.end))).toEqual([
      '<!--unfinished',
    ])
    expect(scanBody('<w:body/>').elements).toEqual([])
    expect(() => scanBody('<w:p/>')).toThrow('no <w:body>')
    expect(splitSdtParts('<w:sdt><w:sdtContent><w:p/>')).toBeNull()
    expect(splitSdtParts(control('empty', ''))).toBeNull()
  })
})
