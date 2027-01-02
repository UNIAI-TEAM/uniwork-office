/**
 * What the snapshot port's new SmartArt, chart and group code must not lose: content the
 * model does not hold, parts another frame still names, and series it does not model.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  addChart,
  addDiagram,
  addElement,
  copyElementData,
  deleteElement,
  deleteGroupMember,
  dissolveLoneMemberGroup,
  duplicateSlide,
  editChartElement,
  groupElements,
  openPptx,
  pasteElements,
  savePptx,
  ungroupElement,
  type GroupElement,
  type OpenedPptx,
  type SlideElement,
} from '../src/index'
import { syncDgmPictureRels } from '../src/dgm-pictures'
import { resolveTarget } from '../src/zip'
import { chartsOn, deckWithCharts } from './chart-workbook-helpers'

const FIXTURE = new URL('./fixtures/01_standard_business.pptx', import.meta.url)
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const A14 = 'http://schemas.microsoft.com/office/drawing/2010/main'

const deck = (): Promise<OpenedPptx> => openPptx(new Uint8Array(readFileSync(FIXTURE)))
const box = (x: number, y: number) => ({ x, y, cx: 900000, cy: 600000 })
const reopen = async (opened: OpenedPptx) => openPptx(await savePptx(opened))

/** A deck whose slide 0 ends in a group of two rectangles, its markup passed through `rewrite`. */
async function deckWithGroup(rewrite: (xml: string) => string): Promise<OpenedPptx> {
  const opened = await deck()
  const slide = opened.deck.slides[0]!
  const a = addElement(slide, { kind: 'rect', offset: box(1000000, 1000000) }).id
  const b = addElement(slide, { kind: 'rect', offset: box(3000000, 1000000) }).id
  expect(groupElements(opened, 0, [a, b])).toBeTruthy()
  const saved = await reopen(opened)
  const grp = groupOf(saved)
  grp.anchor.originalXml = rewrite(grp.anchor.originalXml)
  saved.deck.slides[0]!.structureDirty = true
  return reopen(saved)
}

const groupOf = (opened: OpenedPptx): GroupElement =>
  opened.deck.slides[0]!.elements.find((e) => e.type === 'group') as GroupElement

const memberXmls = (grpXml: string): string[] => grpXml.match(/<p:sp>[\s\S]*?<\/p:sp>/g) ?? []

const UNHELD =
  `<mc:AlternateContent xmlns:mc="${MC}" xmlns:zz="urn:zz"><mc:Choice Requires="zz">` +
  '<zz:widget mark="kept"/></mc:Choice></mc:AlternateContent>'

describe('a group holding a block the model does not', () => {
  it('stays, with the block, when its last modelled member is deleted', async () => {
    const opened = await deckWithGroup((xml) => xml.replace('</p:grpSp>', `${UNHELD}</p:grpSp>`))
    const slide = opened.deck.slides[0]!
    const grp = groupOf(opened)
    expect(deleteGroupMember(opened, slide, grp.id, grp.children[1]!.id)).toBe(true)
    expect(deleteGroupMember(opened, slide, grp.id, grp.children[0]!.id)).toBe(true)
    expect(groupOf(await reopen(opened)).anchor.originalXml).toContain('mark="kept"')
  })
})

describe('a member leaving its group', () => {
  it('takes the namespaces the group declared when the group is dissolved', async () => {
    const opened = await deckWithGroup((xml) =>
      xml.replace('<p:grpSp', `<p:grpSp xmlns:a14="${A14}"`),
    )
    const slide = opened.deck.slides[0]!
    const grp = groupOf(opened)
    expect(deleteGroupMember(opened, slide, grp.id, grp.children[1]!.id)).toBe(true)
    const after = dissolveLoneMemberGroup(opened, 0, groupOf(opened).id)!
    expect(after.elements.at(-1)!.anchor.originalXml).toMatch(/^<p:sp [^>]*xmlns:a14=/)
  })

  it('keeps the namespaces of a group fill it takes with it', async () => {
    const opened = await deckWithGroup((xml) => {
      const second = memberXmls(xml)[1]!
      return xml
        .replace(second, second.replace('</a:prstGeom>', '</a:prstGeom><a:grpFill/>'))
        .replace('<p:grpSpPr', '<p:grpSpPr xmlns:q="urn:q"')
        .replace('</p:grpSpPr>', '<a:blipFill><a:blip q:embed="rId9"/></a:blipFill></p:grpSpPr>')
    })
    const after = ungroupElement(opened, 0, groupOf(opened).id)!
    expect(after.elements.at(-1)!.anchor.originalXml).toMatch(/<a:blipFill [^>]*xmlns:q="urn:q"/)
  })

  it('moves both branches of an equation when the group is ungrouped', async () => {
    const opened = await deckWithGroup((xml) => {
      const second = memberXmls(xml)[1]!
      const math =
        `<mc:AlternateContent xmlns:mc="${MC}" xmlns:a14="${A14}"><mc:Choice Requires="a14">` +
        second.replace('</p:sp>', '<p:txBody><a:bodyPr/><a:p><a14:m/></a:p></p:txBody></p:sp>') +
        `</mc:Choice><mc:Fallback>${second}</mc:Fallback></mc:AlternateContent>`
      // the group stands away from its child coordinates
      return xml
        .replace(second, math)
        .replace(/<a:off x="(\d+)"/, (_m, x: string) => `<a:off x="${Number(x) + 500000}"`)
    })
    const after = ungroupElement(opened, 0, groupOf(opened).id)!
    const equation = after.elements.at(-1)!.anchor.originalXml
    const offsets = [...equation.matchAll(/<a:off x="(-?\d+)"/g)].map((m) => Number(m[1]))
    expect(offsets).toEqual([3500000, 3500000])
  })
})

/** The data and drawing parts of every diagram frame on slide 0. */
function diagramsOn(
  opened: OpenedPptx,
): Array<{ data: string; drawing: string; el: SlideElement }> {
  const slide = opened.deck.slides[0]!
  const rels = opened.archive.readRels(slide.path)
  const part = (rid: string) => resolveTarget(slide.path, rels.get(rid)!.target)
  return slide.elements.flatMap((el) => {
    const dm = /<dgm:relIds\b[^>]*\br:dm="([^"]+)"/.exec(el.anchor.originalXml)?.[1]
    if (!dm) return []
    const data = part(dm)
    const drawingRid = /<dsp:dataModelExt\b[^>]*\brelId\s*=\s*["']([^"']+)/.exec(
      opened.archive.readText(data)!,
    )![1]!
    return [{ data, drawing: part(drawingRid), el }]
  })
}

async function deckWithDiagrams(count: number): Promise<OpenedPptx> {
  const opened = await deck()
  for (let i = 0; i < count; i++)
    addDiagram(opened, 0, {
      layout: 'basicProcess',
      items: ['One', 'Two'],
      offset: box(1000000 + i * 2000000, 2000000),
    })
  return opened
}

describe('SmartArt parts', () => {
  it('are separate for two pastes of one diagram into a deck that lacks them', async () => {
    const source = await deckWithDiagrams(1)
    const item = copyElementData(source, source.deck.slides[0]!, diagramsOn(source)[0]!.el)
    const destination = await deck()
    pasteElements(destination, 0, [item, item], { dx: 0, dy: 0 })
    const [first, second] = diagramsOn(destination)
    expect(second!.data).not.toBe(first!.data)
    expect(second!.drawing).not.toBe(first!.drawing)
  })

  it('are separate for pastes beside a diagram whose drawing id is single quoted', async () => {
    const opened = await deckWithDiagrams(1)
    const [source] = diagramsOn(opened)
    const data = opened.archive.readText(source!.data)!
    opened.archive.entries.set(
      source!.data,
      Buffer.from(data.replace(/relId="([^"]+)"/, "relId = '$1'"), 'utf8'),
    )
    const item = copyElementData(opened, opened.deck.slides[0]!, source!.el)
    pasteElements(opened, 0, [item, item], { dx: 0, dy: 0 })
    const drawings = diagramsOn(opened).map((d) => d.drawing)
    expect(new Set(drawings).size).toBe(3)
  })

  it('keep the cached drawing a surviving diagram names by the same id', async () => {
    const opened = await deckWithDiagrams(2)
    const [first, second] = diagramsOn(opened)
    const idOf = (data: string) =>
      /<dsp:dataModelExt\b[^>]*\brelId="([^"]+)"/.exec(opened.archive.readText(data)!)![1]!
    opened.archive.entries.set(
      second!.data,
      Buffer.from(
        opened.archive
          .readText(second!.data)!
          .replace(`relId="${idOf(second!.data)}"`, `relId="${idOf(first!.data)}"`),
        'utf8',
      ),
    )
    expect(deleteElement(opened, opened.deck.slides[0]!, second!.el.id)).toBe(true)
    expect(opened.archive.entries.has(first!.drawing)).toBe(true)
  })

  it('keep an image another part names with single quotes', async () => {
    const opened = await deck()
    const put = (path: string, text: string) =>
      opened.archive.entries.set(path, Buffer.from(text, 'utf8'))
    const rels = (body: string) =>
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`
    const image = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
    put('ppt/media/shared.png', 'png')
    put('ppt/diagrams/data9.xml', '<dgm:dataModel/>')
    put(
      'ppt/diagrams/_rels/data9.xml.rels',
      rels(`<Relationship Id="rId1" Type="${image}" Target="../media/shared.png"/>`),
    )
    put('ppt/diagrams/other.xml', '<x/>')
    put(
      'ppt/diagrams/_rels/other.xml.rels',
      rels(`<Relationship Id='rId1' Type='${image}' Target='../media/shared.png'/>`),
    )
    syncDgmPictureRels(opened.archive, 'ppt/diagrams/data9.xml', undefined)
    expect(opened.archive.entries.has('ppt/media/shared.png')).toBe(true)
  })
})

const addExtended = (opened: OpenedPptx, series: number) =>
  addChart(opened, 0, {
    kind: 'waterfall',
    categories: ['a', 'b'],
    series: Array.from({ length: series }, (_, i) => ({ name: `s${i}`, values: [i + 1, i + 2] })),
    offset: box(1000000, 3000000),
  })!

describe('charts of the 2014 extension', () => {
  it('refuse an edit that would drop a series the model does not hold', async () => {
    const opened = await deck()
    const { elementId } = addExtended(opened, 2)
    const data = { categories: ['a', 'b'], series: [{ name: 's0', values: [9, 9] }] }
    expect(editChartElement(opened, 0, elementId, data)).toBe(false)
    // a title is written in place, so it drops nothing
    expect(editChartElement(opened, 0, elementId, { title: 'Renamed' })).toBe(true)
    expect(opened.archive.readText('ppt/charts/chartEx1.xml')!.match(/<cx:series\b/g)).toHaveLength(
      2,
    )
  })

  it('leave a style part that is still there under a free chart number', async () => {
    const opened = await deck()
    opened.archive.entries.set('ppt/charts/styleEx1.xml', Buffer.from('<kept/>', 'utf8'))
    addExtended(opened, 1)
    expect(opened.archive.readText('ppt/charts/styleEx1.xml')).toBe('<kept/>')
  })

  it('are known by their relationship, whatever the part is called', async () => {
    const opened = await deck()
    const { slide, elementId } = addExtended(opened, 1)
    const { entries } = opened.archive
    for (const [from, to] of [
      ['ppt/charts/chartEx1.xml', 'ppt/charts/chart1.xml'],
      ['ppt/charts/_rels/chartEx1.xml.rels', 'ppt/charts/_rels/chart1.xml.rels'],
    ]) {
      entries.set(to!, entries.get(from!)!)
      entries.delete(from!)
    }
    const relsPath = slide.path.replace('slides/', 'slides/_rels/') + '.rels'
    const rels = opened.archive.readText(relsPath)!.replace('chartEx1.xml', 'chart1.xml')
    entries.set(relsPath, Buffer.from(rels, 'utf8'))
    const parts = [...entries.keys()].length
    expect(editChartElement(opened, 0, elementId, { kind: 'bar' })).toBe(false)
    expect([...entries.keys()]).toHaveLength(parts)
    expect(editChartElement(opened, 0, elementId, { title: 'Renamed' })).toBe(true)
    expect(opened.archive.readText('ppt/charts/chart1.xml')).toContain('<cx:chartSpace')
  })
})

describe('duplicating a slide with a chart', () => {
  it('adds one chart part and one workbook for the copy', async () => {
    const opened = await deckWithCharts(10)
    const count = (pattern: RegExp) =>
      [...opened.archive.entries.keys()].filter((p) => pattern.test(p)).length
    expect(duplicateSlide(opened, 0)).toBeTruthy()
    expect(chartsOn(opened)).toHaveLength(1)
    expect(count(/^ppt\/charts\/chart\d+\.xml$/)).toBe(2)
    expect(count(/^ppt\/embeddings\//)).toBe(2)
  })
})
