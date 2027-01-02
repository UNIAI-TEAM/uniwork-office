/** Grouping never drops a drawing's link or alternative text. */
import { describe, expect, it } from 'vitest'
import { groupAnchoredDrawings, ungroupAnchoredDrawing } from '../src/index'

const EMU = 9525
const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'

const picture = (id: number, x: number, docPr: string): string =>
  `<w:p><w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${id}" ` +
  `behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>` +
  `<wp:positionH relativeFrom="column"><wp:posOffset>${x * EMU}</wp:posOffset></wp:positionH>` +
  `<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>` +
  `<wp:extent cx="${50 * EMU}" cy="${50 * EMU}"/><wp:wrapNone/>${docPr}<wp:cNvGraphicFramePr/>` +
  `<a:graphic ${A}><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
  `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
  `<pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
  `<pic:blipFill><a:blip r:embed="rId10"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
  `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${50 * EMU}" cy="${50 * EMU}"/></a:xfrm>` +
  `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
  `</a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>`

const plain = (id: number) => `<wp:docPr id="${id}" name="Picture ${id}"/>`
const GROUP = {
  members: [0, 1].map((block) => ({
    block,
    drawing: 0,
    xEmu: block * 100 * EMU,
    yEmu: 0,
    widthEmu: 50 * EMU,
    heightEmu: 50 * EMU,
  })),
}

describe('grouping drawings with their own text', () => {
  it.each([
    ['alternative text', '<wp:docPr id="2" name="Picture 2" descr="A chart"/>'],
    ['a title', '<wp:docPr id="2" name="Picture 2" title="Chart"/>'],
    [
      'a link',
      `<wp:docPr id="2" name="Picture 2"><a:hlinkClick ${A} ${R} r:id="rId20"/></wp:docPr>`,
    ],
  ])('is refused when a member has %s', (_name, docPr) => {
    const blocks = [picture(1, 0, plain(1)), picture(2, 100, docPr)]
    const out = groupAnchoredDrawings(blocks, GROUP, 100)
    expect(out).toBeNull()
  })

  it('still groups pictures that have neither', () => {
    const blocks = [
      picture(1, 0, plain(1)),
      picture(2, 100, '<wp:docPr id="2" name="P" descr=""/>'),
    ]
    expect(groupAnchoredDrawings(blocks, GROUP, 100)).not.toBeNull()
  })

  it('Ungroup keeps the alternative text a child of a group holds', () => {
    const blocks = [picture(1, 0, plain(1)), picture(2, 100, plain(2))]
    const grouped = groupAnchoredDrawings(blocks, GROUP, 100)!
    const named = grouped[0]!.replace(
      '<pic:cNvPr id="2" name="Picture 2"/>',
      '<pic:cNvPr id="2" name="Picture 2" descr="A chart"/>',
    )
    const apart = ungroupAnchoredDrawing(named, 0, 200)!
    expect(apart).toMatch(/<wp:docPr [^>]*descr="A chart"/)
  })
})
