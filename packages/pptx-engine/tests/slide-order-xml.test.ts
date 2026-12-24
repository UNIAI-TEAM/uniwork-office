import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import {
  openPptx,
  savePptx,
  duplicateSlide,
  deleteSlide,
  insertSlideWithLayout,
  moveSlide,
  addSection,
  moveSection,
  getSections,
  slideIdsByPath,
} from '../src/index'

const manifest = 'ppt/presentation.xml'
const source = new URL('./fixtures/01_standard_business.pptx', import.meta.url)
const gap = '<!-- preserve list formatting -->'
async function independentDeck(repeatFirst = false) {
  const zip = await JSZip.loadAsync(readFileSync(source))
  const xml = (await zip.file(manifest)!.async('string')).replace(
    /<p:sldId ([^>]+)\/>/g,
    (_tag, attrs: string) =>
      '<p:sldId ' + attrs.replace(/="([^"]*)"/g, " = '$1'") + '><p:extLst/></p:sldId>' + gap,
  )
  const first = /(<p:sldId\s[^>]+>.*?<\/p:sldId>)/.exec(xml)![1]!
  zip.file(
    manifest,
    repeatFirst
      ? xml.replace(first, () => first + first.replace(/\sid = '\d+'/, " id = '650'"))
      : xml,
  )
  const relationships = 'ppt/_rels/presentation.xml.rels'
  zip.file(
    relationships,
    (await zip.file(relationships)!.async('string')).replace(
      /<Relationship (.*?)\/>/gs,
      (_tag, attrs: string) =>
        '<Relationship ' + attrs.replace(/="([^"]*)"/g, " = '$1'") + '></Relationship>',
    ),
  )
  const deck = await openPptx(await zip.generateAsync({ type: 'uint8array' }))
  expect(deck.deck.slides).toHaveLength(repeatFirst ? 6 : 5)
  return deck
}
const paths = (d: Awaited<ReturnType<typeof openPptx>>) => d.deck.slides.map((s) => s.path)
describe('presentation order in saved packages', () => {
  it('keeps a slide part and relationship still listed by another entry', async () => {
    const opened = await independentDeck(true)
    const shared = paths(opened)[0]!
    expect(paths(opened)[1]).toBe(shared)
    expect(deleteSlide(opened, 1)).toBe(true)
    const again = await openPptx(await savePptx(opened))
    expect(paths(again)).toHaveLength(5)
    expect(paths(again)[0]).toBe(shared)
    expect(again.archive.has(shared)).toBe(true)
    expect(again.archive.readText(manifest)).not.toContain("id = '650'")
  })
  it('removes the selected slide and its relationship, keeping the other parts', async () => {
    const opened = await independentDeck()
    const before = paths(opened)
    const relationships = [...opened.archive.readRels(manifest).values()]
    const victim = relationships.find((r) => 'ppt/' + r.target === before[1])!
    expect(deleteSlide(opened, 1)).toBe(true)
    const again = await openPptx(await savePptx(opened))
    expect(paths(again)).toEqual([before[0], ...before.slice(2)])
    expect(again.archive.has(before[1]!)).toBe(false)
    expect([...again.archive.readRels(manifest).values()]).toEqual(
      relationships.filter((r) => r.id !== victim.id),
    )
  })
  it.each(['copy', 'layout'] as const)(
    'keeps an inserted %s after its source on reopen',
    async (kind) => {
      const opened = await independentDeck()
      const before = paths(opened)
      const inserted =
        kind === 'copy'
          ? duplicateSlide(opened, 1)
          : insertSlideWithLayout(opened, 1, opened.deck.slides[1]!.layoutPath!)
      expect(inserted).toBeTruthy()
      const expected = [before[0], before[1], inserted!.path, ...before.slice(2)]
      expect(paths(opened)).toEqual(expected)
      const again = await openPptx(await savePptx(opened))
      expect(paths(again)).toEqual(expected)
      const ids = [...slideIdsByPath(again).values()]
      expect(ids).toHaveLength(6)
      expect(new Set(ids).size).toBe(6)
    },
  )
  it('moves a complete slide reference and preserves the bytes between references', async () => {
    const opened = await independentDeck(),
      before = paths(opened)
    expect(moveSlide(opened, 0, 3)).toBe(true)
    const again = await openPptx(await savePptx(opened))
    expect(paths(again)).toEqual([before[1], before[2], before[3], before[0], before[4]])
    expect(again.archive.readText(manifest)!.split(gap)).toHaveLength(6)
  })
  it('keeps section membership when two sections change places', async () => {
    const opened = await independentDeck(),
      before = paths(opened)
    const sections = addSection(opened, 2, 'Part 2')!
    expect(sections.map((s) => s.slideIndices)).toEqual([
      [0, 1],
      [2, 3, 4],
    ])
    expect(moveSection(opened, sections[1]!.id, 'up')).not.toBeNull()
    const again = await openPptx(await savePptx(opened))
    expect(paths(again)).toEqual([...before.slice(2), ...before.slice(0, 2)])
    expect(getSections(again).map((s) => s.slideIndices)).toEqual([
      [0, 1, 2],
      [3, 4],
    ])
    expect(again.archive.readText(manifest)!.split(gap)).toHaveLength(6)
  })
})
