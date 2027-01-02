import { describe, expect, it } from 'vitest'
import { parseDocx } from '../src/index'
import { buildDocx } from './helpers/build-docx'

const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'

describe('centred inline wpg group (#3535 C08-07)', () => {
  it('shifts group members by the paragraph centring margin', async () => {
    // A4: 11906 - 2*1440 = 9026 twips = 5731510 EMU column; group 4320000 EMU wide
    const expectedShift = Math.round((5731510 - 4320000) / 2)
    const member = (id: number, x: number, cx: number, text: string): string =>
      `<wps:wsp><wps:cNvPr id="${id}" name="S${id}"/><wps:cNvSpPr/><wps:spPr>` +
      `<a:xfrm><a:off x="${x}" y="0"/><a:ext cx="${cx}" cy="900000"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr>` +
      `<wps:txbx><w:txbxContent><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:txbxContent></wps:txbx>` +
      `<wps:bodyPr/></wps:wsp>`
    const group =
      `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>` +
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
      `<wp:extent cx="4320000" cy="900000"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      `<wp:docPr id="50" name="Group"/><wp:cNvGraphicFramePr/>` +
      `<a:graphic ${A}><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup">` +
      `<wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm>` +
      `<a:off x="0" y="0"/><a:ext cx="4320000" cy="900000"/>` +
      `<a:chOff x="0" y="0"/><a:chExt cx="4320000" cy="900000"/></a:xfrm></wpg:grpSpPr>` +
      member(1, 0, 1440000, 'A') +
      member(2, 1620000, 1260000, 'B') +
      `</wpg:wgp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    const parsed = await parseDocx(await buildDocx({ bodyXml: group }))
    const boxes = parsed.blocks.find((b) => b.textboxes?.length)!.textboxes!
    expect(boxes).toHaveLength(2)
    expect(boxes.map((b) => b.offsetXEmu)).toEqual([expectedShift, 1620000 + expectedShift])
    expect(boxes.every((b) => b.floating)).toBe(true)
  })

  it('centres an inline group in its column of a two-column section', async () => {
    // A4 text width 9026 twips, two columns 720 apart: 4153 twips = 2637155 EMU each
    const expectedShift = Math.round((2637155 - 1440000) / 2)
    const shape =
      `<wps:wsp><wps:cNvPr id="1" name="S1"/><wps:cNvSpPr/><wps:spPr>` +
      `<a:xfrm><a:off x="0" y="0"/><a:ext cx="1440000" cy="900000"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr>` +
      `<wps:txbx><w:txbxContent><w:p><w:r><w:t>C</w:t></w:r></w:p></w:txbxContent></wps:txbx>` +
      `<wps:bodyPr/></wps:wsp>`
    const group =
      `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline>` +
      `<wp:extent cx="1440000" cy="900000"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      `<wp:docPr id="50" name="Group"/><wp:cNvGraphicFramePr/>` +
      `<a:graphic ${A}><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup">` +
      `<wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm>` +
      `<a:off x="0" y="0"/><a:ext cx="1440000" cy="900000"/>` +
      `<a:chOff x="0" y="0"/><a:chExt cx="1440000" cy="900000"/></a:xfrm></wpg:grpSpPr>` +
      `${shape}</wpg:wgp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    const parsed = await parseDocx(
      await buildDocx({ bodyXml: group, sectPrExtra: '<w:cols w:num="2" w:space="720"/>' }),
    )
    const boxes = parsed.blocks.find((b) => b.textboxes?.length)!.textboxes!
    expect(boxes[0].offsetXEmu).toBe(expectedShift)
  })

  it('shifts inline group members to the right for a right-aligned paragraph', async () => {
    const expectedShift = 5731510 - 4320000
    const shape =
      `<wps:wsp><wps:cNvPr id="1" name="S1"/><wps:cNvSpPr/><wps:spPr>` +
      `<a:xfrm><a:off x="0" y="0"/><a:ext cx="4320000" cy="900000"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr>` +
      `<wps:txbx><w:txbxContent><w:p><w:r><w:t>R</w:t></w:r></w:p></w:txbxContent></wps:txbx>` +
      `<wps:bodyPr/></wps:wsp>`
    const group =
      `<w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:drawing><wp:inline>` +
      `<wp:extent cx="4320000" cy="900000"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      `<wp:docPr id="50" name="Group"/><wp:cNvGraphicFramePr/>` +
      `<a:graphic ${A}><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup">` +
      `<wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm>` +
      `<a:off x="0" y="0"/><a:ext cx="4320000" cy="900000"/>` +
      `<a:chOff x="0" y="0"/><a:chExt cx="4320000" cy="900000"/></a:xfrm></wpg:grpSpPr>` +
      `${shape}</wpg:wgp></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    const parsed = await parseDocx(await buildDocx({ bodyXml: group }))
    const boxes = parsed.blocks.find((b) => b.textboxes?.length)!.textboxes!
    expect(boxes[0].offsetXEmu).toBe(expectedShift)
  })
})
