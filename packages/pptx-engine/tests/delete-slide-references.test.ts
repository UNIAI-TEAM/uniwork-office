import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import {
  commitSaved,
  deleteSlide,
  getSlideLinks,
  insertBlankSlide,
  openPptx,
  savePptx,
  type OpenedPptx,
} from '../src/index'
import { resolveTarget, type PackageArchive } from '../src/zip'

const source = new URL('./fixtures/01_standard_business.pptx', import.meta.url)
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PRES = 'ppt/presentation.xml'
const jump = (tag: string, rid: string, tip = '') =>
  `<a:${tag} r:id="${rid}" action="ppaction://hlinksldjump"${tip}/>`

/** Slide 1 links to slides 2 and 5 from shapes and text; a custom show and the outline view list both. */
async function linkedDeck(edit?: (zip: JSZip) => Promise<void>): Promise<OpenedPptx> {
  const zip = await JSZip.loadAsync(readFileSync(source))
  const patch = async (path: string, change: (xml: string) => string) =>
    zip.file(path, change(await zip.file(path)!.async('string')))
  const row = (id: string, target: string) =>
    `<Relationship Id="${id}" Type="${REL}/slide" Target="${target}"/>`
  await patch('ppt/slides/_rels/slide1.xml.rels', (xml) =>
    xml.replace(
      '</Relationships>',
      row('rId20', 'slide5.xml') +
        `<Relationship Id='rId21' Type='${REL}/slide' Target='/ppt/slides/slide5.xml'></Relationship>` +
        row('rId22', 'slide2.xml') +
        '</Relationships>',
    ),
  )
  await patch('ppt/slides/slide1.xml', (xml) =>
    xml
      .replace(
        'name="Title 1"/>',
        `name="Title 1">${jump('hlinkClick', 'rId20', ' tooltip="next > last"')}${jump('hlinkHover', 'rId21')}</p:cNvPr>`,
      )
      .replace('name="Subtitle 2"/>', `name="Subtitle 2">${jump('hlinkClick', 'rId22')}</p:cNvPr>`)
      .replace(
        '<a:r><a:t>Fiscal',
        `<a:r><a:rPr lang="en-US"><a:hlinkClick r:id="rId20" action="ppaction://hlinksldjump"><a:extLst/></a:hlinkClick>${jump('hlinkMouseOver', 'rId21')}</a:rPr><a:t>Fiscal`,
      ),
  )
  await patch(PRES, (xml) =>
    xml.replace(
      /<p:notesSz[^>]*\/>/,
      (tag) =>
        tag +
        '<p:custShowLst><p:custShow name="Short" id="0"><p:sldLst><p:sld r:id="rId8"/><p:sld r:id="rId11"/></p:sldLst></p:custShow>' +
        '<p:custShow name="End" id="1"><p:sldLst><p:sld r:id="rId11"/></p:sldLst></p:custShow></p:custShowLst>',
    ),
  )
  zip.file(
    'ppt/_rels/viewProps.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${row('rId1', 'slides/slide1.xml')}${row('rId2', 'slides/slide5.xml')}</Relationships>`,
  )
  await patch('ppt/viewProps.xml', (xml) =>
    xml.replace(
      '<p:notesTextViewPr>',
      '<p:outlineViewPr><p:cViewPr><p:scale><a:sx n="33" d="100"/><a:sy n="33" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr>' +
        '<p:sldLst><p:sld r:id="rId1" collapse="1"/><p:sld r:id="rId2" collapse="1"/></p:sldLst></p:outlineViewPr><p:notesTextViewPr>',
    ),
  )
  await edit?.(zip)
  return openPptx(await zip.generateAsync({ type: 'uint8array' }))
}

/** Relationships whose part is gone, and references whose relationship is gone. */
function dangling(archive: PackageArchive): string[] {
  const out: string[] = []
  for (const path of archive.entries.keys()) {
    if (!path.endsWith('.xml')) continue
    const rels = archive.readRels(path)
    for (const rel of rels.values())
      if (rel.targetMode !== 'External' && !archive.has(resolveTarget(path, rel.target)))
        out.push(`${path} ${rel.id} -> ${rel.target}`)
    for (const [, id] of archive.readText(path)!.matchAll(/\sr:\w+="([^"]+)"/g))
      if (!rels.has(id!)) out.push(`${path} uses ${id}`)
  }
  return out
}
const reopen = async (opened: OpenedPptx) => openPptx(await savePptx(opened))

describe('deleting a slide other parts point at', () => {
  it('removes the links to it and leaves everything else in the linking slide as it was', async () => {
    const opened = await linkedDeck()
    expect(dangling(opened.archive)).toEqual([])
    const before = opened.deck.slides[0]!.originalXml
    expect(deleteSlide(opened, 4)).toBe(true)

    const again = await reopen(opened)
    expect(dangling(again.archive)).toEqual([])
    expect(again.deck.slides[0]!.originalXml).toBe(
      before
        .replace(/<a:hlink(?:Hover|MouseOver) r:id="rId21"[^>]*\/>/g, '')
        .replace(/<a:hlinkClick r:id="rId20".*?(?:last"\/>|<\/a:hlinkClick>)/g, ''),
    )
    expect(getSlideLinks(again, 0).map((l) => l.target)).toEqual([{ kind: 'slide', slideIndex: 1 }])
  })

  it('takes it out of custom shows and the outline view, keeping the shows', async () => {
    const opened = await linkedDeck()
    expect(deleteSlide(opened, 4)).toBe(true)
    const { archive } = await reopen(opened)
    expect(archive.readText(PRES)).toContain(
      '<p:custShow name="Short" id="0"><p:sldLst><p:sld r:id="rId8"/></p:sldLst></p:custShow>' +
        '<p:custShow name="End" id="1"><p:sldLst></p:sldLst></p:custShow>',
    )
    expect(archive.readText('ppt/viewProps.xml')).toContain(
      '<p:sldLst><p:sld r:id="rId1" collapse="1"/></p:sldLst>',
    )
  })

  it('does not hand the links or the custom show place to the next new slide', async () => {
    const opened = await linkedDeck()
    expect(deleteSlide(opened, 4)).toBe(true)
    expect(insertBlankSlide(opened, 3)!.path).toBe('ppt/slides/slide5.xml')
    const again = await reopen(opened)
    expect(dangling(again.archive)).toEqual([])
    expect(getSlideLinks(again, 0).map((l) => l.target)).toEqual([{ kind: 'slide', slideIndex: 1 }])
    expect(again.archive.readText(PRES)!.match(/<p:sld r:id="[^"]+"/g)).toEqual([
      '<p:sld r:id="rId8"',
    ])
  })

  it('keeps element ids and unsaved edits of the linking slide', async () => {
    const opened = await linkedDeck()
    const title = opened.deck.slides[0]!.elements[0]!
    const ids = opened.deck.slides[0]!.elements.map((el) => el.id)
    const offset = { x: 12700, y: 25400, cx: 381000, cy: 508000 }
    title.transform = { ...title.transform, offset }
    title.dirtyTransform = true
    expect(deleteSlide(opened, 4)).toBe(true)
    expect(opened.deck.slides[0]!.elements.map((el) => el.id)).toEqual(ids)
    const again = await reopen(opened)
    expect(again.deck.slides[0]!.elements[0]!.transform.offset).toEqual(offset)
    expect(dangling(again.archive)).toEqual([])
  })

  it.each([
    ['an unsaved', false],
    ['a saved', true],
  ])(
    'keeps %s edit made on the second copy of a linking slide shown twice',
    async (_what, save) => {
      const opened = await linkedDeck(async (zip) => {
        zip.file(
          PRES,
          (await zip.file(PRES)!.async('string')).replace(
            '</p:sldIdLst>',
            '<p:sldId id="300" r:id="rId7"/></p:sldIdLst>',
          ),
        )
      })
      expect(opened.deck.slides[5]!.path).toBe(opened.deck.slides[0]!.path)
      const title = opened.deck.slides[5]!.elements[0]!
      const offset = { x: 12700, y: 25400, cx: 381000, cy: 508000 }
      title.transform = { ...title.transform, offset }
      title.dirtyTransform = true
      if (save) {
        await savePptx(opened)
        commitSaved(opened)
      }
      expect(deleteSlide(opened, 4)).toBe(true)
      const again = await reopen(opened)
      expect(again.deck.slides[0]!.elements[0]!.transform.offset).toEqual(offset)
      expect(dangling(again.archive)).toEqual([])
    },
  )

  it('keeps the links while another entry still shows the same slide part', async () => {
    const opened = await linkedDeck(async (zip) => {
      const rels = 'ppt/_rels/presentation.xml.rels'
      zip.file(
        rels,
        (await zip.file(rels)!.async('string')).replace(
          '</Relationships>',
          `<Relationship Id="rId30" Type="${REL}/slide" Target="slides/slide5.xml"/></Relationships>`,
        ),
      )
      zip.file(
        PRES,
        (await zip.file(PRES)!.async('string')).replace(
          '</p:sldIdLst>',
          '<p:sldId id="300" r:id="rId30"/></p:sldIdLst>',
        ),
      )
    })
    const before = opened.deck.slides[0]!.originalXml
    expect(deleteSlide(opened, 4)).toBe(true)
    const again = await reopen(opened)
    expect(again.deck.slides[0]!.originalXml).toBe(before)
    expect(getSlideLinks(again, 0).map((l) => l.target)).toContainEqual({
      kind: 'slide',
      slideIndex: 4,
    })
    expect(dangling(again.archive)).toEqual([])

    expect(deleteSlide(again, 4)).toBe(true)
    expect(dangling((await reopen(again)).archive)).toEqual([])
  })
})
