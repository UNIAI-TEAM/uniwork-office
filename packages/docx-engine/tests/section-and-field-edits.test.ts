import { describe, expect, it } from 'vitest'
import { parseDocx, patchFieldParagraphXml, rewriteSeqResultsXml, saveDocx } from '../src/index'
import { buildDocx } from './helpers/build-docx'

describe('source offsets in document and field edits', () => {
  it('resolves a split control across two grids and preserves the package on an untouched save', async () => {
    const para = (text: string, section = '') =>
      `<w:p><w:pPr><w:ind w:firstLineChars="100"/>${section}</w:pPr>` +
      `<w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
    const grid = (space: number) =>
      `<w:sectPr><w:docGrid w:type="linesAndChars" w:charSpace="${space}"/></w:sectPr>`
    const bodyXml =
      '<w:sdt><w:sdtContent>' +
      para('first', grid(4096)) +
      para('next') +
      '</w:sdtContent></w:sdt>' +
      para('second', grid(8192)) +
      para('last')
    const bytes = await buildDocx({ bodyXml, sectPrXml: grid(12288) })
    const doc = await parseDocx(bytes)
    const blocks = doc.blocks.filter((b) => !b.hidden)
    expect(blocks.map((b) => b.format?.indentFirstLine)).toEqual([260, 280, 280, 300])
    const saved = await saveDocx(
      doc,
      blocks.map((b) => ({ kind: 'original', docxIndex: b.docxIndex! })),
    )
    expect(saved).toEqual(bytes)
  })

  it('leaves locked fields, field code and empty runs intact when editing surrounding caches', () => {
    const fld = (value: string, lock = '') =>
      `<w:fldSimple w:instr=" SEQ Figure " w:dirty="true"${lock}><w:r><w:t>${value}</w:t></w:r></w:fldSimple>`
    const locked = fld('original', ' w:fldLock="true"')
    const body = '<w:p>' + fld('1') + locked + fld('2') + '</w:p>'
    const changed = (val: string) => fld(val).replace(' w:dirty="true"', '')
    expect(rewriteSeqResultsXml(body, ['', 'ignored', 'a & b'])).toBe(
      '<w:p>' + changed('') + locked + changed('a &amp; b') + '</w:p>',
    )
    const empty = '<w:p><w:r><w:t/></w:r><w:r><w:t/></w:r></w:p>'
    expect(patchFieldParagraphXml(empty, { left: ' 2 ' })).toBe(
      '<w:p><w:r><w:t></w:t></w:r><w:r><w:t xml:space="preserve"> 2 </w:t></w:r></w:p>',
    )
  })
})
