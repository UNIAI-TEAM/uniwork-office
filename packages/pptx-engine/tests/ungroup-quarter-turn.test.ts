import { describe, it, expect } from 'vitest'
import {
  appendRawElements,
  createBlankPptx,
  openPptx,
  savePptx,
  ungroupElement,
} from '../src/index'
import type { GroupElement } from '../src/types'

const sp = (name: string, x: number, y: number, cx: number, cy: number, rot?: number) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
  `<p:spPr><a:xfrm${rot ? ` rot="${rot}"` : ''}><a:off x="${x}" y="${y}"/>` +
  `<a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
  `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
  `<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`

// rot in 60000ths on the group xfrm + non-uniform scale (ext 4000x8000 vs chExt 2000x2000)
const grpXml = (rot: number, childrenXml: string) =>
  `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="20" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
  `<p:grpSpPr><a:xfrm rot="${rot}"><a:off x="1000" y="2000"/><a:ext cx="4000" cy="8000"/>` +
  `<a:chOff x="0" y="0"/><a:chExt cx="2000" cy="2000"/></a:xfrm></p:grpSpPr>` +
  childrenXml +
  `</p:grpSp>`

async function ungroupRot(groupRot: number, childrenXml: string, flipH = false) {
  const opened = await openPptx(await createBlankPptx())
  const appended = appendRawElements(opened, 0, [
    grpXml(groupRot, childrenXml).replace(
      '<a:xfrm rot=',
      flipH ? '<a:xfrm flipH="1" rot=' : '<a:xfrm rot=',
    ),
  ])!
  const grpId = appended.elementIds[appended.elementIds.length - 1]!
  const fresh = ungroupElement(opened, 0, grpId)
  expect(fresh).not.toBeNull()
  return (await openPptx(await savePptx(opened))).deck.slides[0]!
}

describe('ungroupElement quarter-turn group rotation', () => {
  it('keeps lifted shapes behind later siblings and retains gap bytes after the group', async () => {
    const opened = await openPptx(await createBlankPptx())
    const child = sp('inside', 0, 0, 100, 100).replace('<p:sp>', '<p:sp v:flag="1">')
    const front = sp('front', 0, 0, 100, 100).replace('id="2"', 'id="3"')
    const gap = '<!-- layer boundary -->'
    const grouped = grpXml(0, child).replace('<p:grpSp>', '<p:grpSp xmlns:v="urn:vendor">')
    const added = appendRawElements(opened, 0, [grouped + gap, front])!
    const group = added.slide.elements.find((el) => el.type === 'group')!
    expect(ungroupElement(opened, 0, group.id)).not.toBeNull()
    const out = (await openPptx(await savePptx(opened))).deck.slides[0]!.originalXml
    expect(out.indexOf('name="inside"')).toBeLessThan(out.indexOf('name="front"'))
    expect(out).toContain(gap + front)
    expect(out).toContain('<p:sp xmlns:v="urn:vendor" v:flag="1">')
  })

  it('leaves the group intact if dissolving it would discard an unmodelled child', async () => {
    const opened = await openPptx(await createBlankPptx())
    const compat =
      '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
      '<mc:Fallback>' +
      sp('legacy picture', 0, 0, 100, 100) +
      '</mc:Fallback></mc:AlternateContent>'
    const g = appendRawElements(opened, 0, [
      grpXml(0, sp('outside', 0, 0, 100, 100) + compat),
    ])!.slide
    const before = g.originalXml
    expect(ungroupElement(opened, 0, g.elements.find((el) => el.type === 'group')!.id)).toBeNull()
    expect((await openPptx(await savePptx(opened))).deck.slides[0]!.originalXml).toBe(before)
  })

  it('rot=90: child boxes rotate about the group centre, own extents remain unchanged by the outer rotation', async () => {
    // scale x2/x4: children fill the top-left / bottom-left quadrant of the group
    const fresh = await ungroupRot(
      5400000,
      sp('A', 0, 0, 1000, 1000) + sp('B', 0, 1000, 1000, 1000),
    )
    const a = fresh.elements.find((e) => e.name === 'A')!
    const b = fresh.elements.find((e) => e.name === 'B')!
    // top-left quadrant rotated 90° CW lands in the top-right quadrant of the rotated bbox
    expect(a.transform.offset).toEqual({ x: 4000, y: 3000, cx: 2000, cy: 4000 })
    expect(a.transform.rot).toBe(5400000)
    expect(b.transform.offset).toEqual({ x: 0, y: 3000, cx: 2000, cy: 4000 })
    expect(b.transform.rot).toBe(5400000)
  })

  it('rot=180: child boxes mirror about the group centre, extents keep', async () => {
    const fresh = await ungroupRot(10800000, sp('A', 0, 0, 1000, 1000))
    const a = fresh.elements.find((e) => e.name === 'A')!
    // top-left quadrant mirrored to the bottom-right quadrant of the group box
    expect(a.transform.offset).toEqual({ x: 3000, y: 6000, cx: 2000, cy: 4000 })
    expect(a.transform.rot).toBe(10800000)
  })

  it('rot=270: child boxes rotate about the group centre, the long side rotates with the child', async () => {
    const fresh = await ungroupRot(16200000, sp('A', 0, 0, 1000, 1000))
    const a = fresh.elements.find((e) => e.name === 'A')!
    // top-left quadrant rotated 90° CCW lands in the bottom-left quadrant of the rotated bbox
    expect(a.transform.offset).toEqual({ x: 0, y: 5000, cx: 2000, cy: 4000 })
    expect(a.transform.rot).toBe(16200000)
  })

  it('child rot adds the group rotation, normalized into 0..21600000', async () => {
    const fresh = await ungroupRot(
      5400000,
      sp('C90', 0, 0, 1000, 1000, 5400000) + sp('CNEG', 0, 1000, 1000, 1000, -5400000),
    )
    const c90 = fresh.elements.find((e) => e.name === 'C90')!
    const cneg = fresh.elements.find((e) => e.name === 'CNEG')!
    expect(c90.transform.rot).toBe(10800000) // 90° child + 90° group = 180°
    expect(cneg.transform.rot).toBe(0) // -90° + 90° = 0 → no rot attribute
    // A rotated child's width follows the group's vertical scale before ungroup.
    expect(c90.transform.offset).toEqual({ x: 3000, y: 4000, cx: 4000, cy: 2000 })
  })

  it('also carries a 45 degree rotation into the child', async () => {
    const slide = await ungroupRot(2700000, sp('A', 0, 0, 1000, 1000))
    const t = slide.elements.find((e) => e.name === 'A')!.transform
    // Group center (3000,6000); child center initially (-1000,-2000) from it.
    expect(t.offset).toEqual({ x: 2707, y: 1879, cx: 2000, cy: 4000 })
    expect(t.rot).toBe(2700000)
  })

  it('combines a group reflection with the child rotation before saving', async () => {
    const fresh = await ungroupRot(5400000, sp('A', 0, 0, 1000, 1000, 5400000), true)
    const transform = fresh.elements.find((e) => e.name === 'A')!.transform
    expect(transform).toMatchObject({
      rot: 0,
      flipH: true,
      flipV: false,
      offset: { x: 3000, y: 6000, cx: 4000, cy: 2000 },
    })
  })

  it('rot=0 groups keep the plain scale mapping', async () => {
    const fresh = await ungroupRot(0, sp('A', 0, 0, 1000, 1000))
    const a = fresh.elements.find((e) => e.name === 'A')!
    expect(a.transform.offset).toEqual({ x: 1000, y: 2000, cx: 2000, cy: 4000 })
    expect(a.transform.rot).toBe(0)
  })

  it('nested group child inherits the rotation too', async () => {
    const opened = await openPptx(await createBlankPptx())
    // outer group 1:1 (ext == chExt) so the inner group's kept-verbatim child
    // coordinate space keeps mapping its own children exactly
    const outer =
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="20" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
      `<p:grpSpPr><a:xfrm rot="5400000"><a:off x="1000" y="2000"/><a:ext cx="1000" cy="1000"/>` +
      `<a:chOff x="0" y="0"/><a:chExt cx="1000" cy="1000"/></a:xfrm></p:grpSpPr>` +
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="21" name="inner"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
      `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/>` +
      `<a:chOff x="0" y="0"/><a:chExt cx="1000" cy="1000"/></a:xfrm></p:grpSpPr>` +
      sp('X', 0, 0, 500, 500) +
      `</p:grpSp></p:grpSp>`
    const appended = appendRawElements(opened, 0, [outer])!
    const grpId = appended.elementIds[appended.elementIds.length - 1]!
    const fresh = ungroupElement(opened, 0, grpId)
    expect(fresh).not.toBeNull()
    // the inner group is lifted with the mapped box + accumulated rotation
    const innerEl = fresh!.elements.find((e) => e.type === 'group') as GroupElement
    expect(innerEl).toBeDefined()
    // inner fills the outer box → rotated 90° CW with it, extents swap
    expect(innerEl.transform.offset).toEqual({ x: 1000, y: 2000, cx: 1000, cy: 1000 })
    expect(innerEl.transform.rot).toBe(5400000)
    // its own child space is kept verbatim: the inner group's rot carries the turn
    expect(innerEl.children[0]!.transform.offset).toEqual({ x: 0, y: 0, cx: 500, cy: 500 })
    expect(innerEl.children[0]!.transform.rot).toBe(0)
  })
})
