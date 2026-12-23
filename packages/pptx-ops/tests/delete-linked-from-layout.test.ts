import { expect, it } from 'vitest'
import {
  createBlankPptx,
  insertBlankSlide,
  openPptx,
  parseMasterPart,
  savePptx,
} from '@genoffice/pptx-engine'
import { runTxn, type Op } from '../src/index'

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const JUMP = 'action="ppaction://hlinksldjump"'
const BUTTON =
  `<p:sp><p:nvSpPr><p:cNvPr id="90" name="Button"><a:hlinkClick r:id="rId90" ${JUMP}/></p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
  '<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
  `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"><a:hlinkClick r:id="rId90" ${JUMP}/></a:rPr><a:t>End</a:t></a:r></a:p></p:txBody></p:sp>`

/** The layout of slide 1 carries a button that jumps to slide 2. */
async function deck() {
  const opened = await openPptx(await createBlankPptx())
  insertBlankSlide(opened, 0)
  const layout = opened.deck.slides[0]!.layoutPath!
  const rels = layout.replace('slideLayouts/', 'slideLayouts/_rels/') + '.rels'
  const set = (path: string, before: string, add: string) =>
    opened.archive.entries.set(
      path,
      Buffer.from(
        opened.archive.readText(path)!.replace(before, () => add + before),
        'utf8',
      ),
    )
  set(layout, '</p:spTree>', BUTTON)
  const target = opened.deck.slides[1]!.path.replace('ppt/', '../')
  set(rels, '</Relationships>', `<Relationship Id="rId90" Type="${REL}/slide" Target="${target}"/>`)
  return { opened: await openPptx(await savePptx(opened)), layout }
}

const removal: Op = { op: 'deleteSlide', target: { slide: 1 } }
const edit = (part: string): Op => ({
  op: 'setFill',
  target: { part, el: 'e_90' },
  fill: '#112233',
})

it.each([
  ['edited before', (layout: string) => [edit(layout), removal]],
  ['edited after', (layout: string) => [removal, edit(layout)]],
])(
  'a layout %s the slide it links to is deleted in the same batch loses the link',
  async (_when, ops) => {
    const { opened, layout } = await deck()
    const r = runTxn(opened, { ops: ops(layout) })
    expect(r.applied, JSON.stringify(r.failures)).toBe(true)
    const { archive } = await openPptx(await savePptx(opened))
    expect(archive.readRels(layout).has('rId90')).toBe(false)
    const xml = archive.readText(layout)!
    expect(xml).not.toContain('rId90')
    expect(xml).toContain('112233')
    expect(parseMasterPart(archive, layout)!.elements.some((el) => el.name === 'Button')).toBe(true)
  },
)

it('a layout edited while its target slide stays keeps the link', async () => {
  const { opened, layout } = await deck()
  expect(runTxn(opened, { ops: [edit(layout)] }).applied).toBe(true)
  const { archive } = await openPptx(await savePptx(opened))
  expect(archive.readText(layout)!.split('r:id="rId90"')).toHaveLength(3)
})
