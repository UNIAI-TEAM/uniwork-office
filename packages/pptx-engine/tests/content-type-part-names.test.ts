/**
 * [Content_Types].xml names parts with XML escapes, percent escapes and any
 * letter case. An Override for A&amp;B.xlsx was taken for a part that does not
 * exist and removed on save.
 */
import { describe, expect, it } from 'vitest'
import { copyElementData, createBlankPptx, openPptx, pasteElements } from '../src/index'
import { addContentTypeOverride } from '../src/package-registration'
import {
  pruneDanglingContentTypeOverrides,
  removeRelationshipAndCollectOwnedTarget,
} from '../src/resource-cleanup'
import type { OpenedPptx } from '../src/index'
import { relsPathFor } from '../src/zip'
import { chartsOn, chartPathOf, deckWithCharts, renameWorkbook } from './chart-workbook-helpers'

const CT = '[Content_Types].xml'
const TYPE = 'application/x-test'

async function deckWith(part: string, partName: string): Promise<OpenedPptx> {
  const opened = await openPptx(await createBlankPptx())
  opened.archive.entries.set(part, Buffer.from('x'))
  declare(opened, partName)
  return opened
}

function declare(opened: OpenedPptx, partName: string): void {
  const xml = opened.archive.readText(CT)!
  opened.archive.entries.set(
    CT,
    Buffer.from(
      xml.replace(
        '</Types>',
        () => `<Override PartName="${partName}" ContentType="${TYPE}"/></Types>`,
      ),
    ),
  )
}

const overrides = (opened: OpenedPptx): string[] =>
  [...opened.archive.readText(CT)!.matchAll(/<Override PartName="([^"]*)" ContentType="([^"]*)"/g)]
    .filter((m) => m[2] === TYPE)
    .map((m) => m[1]!)

describe.each([
  ['an escaped ampersand', 'ppt/embeddings/A&B.xlsx', '/ppt/embeddings/A&amp;B.xlsx'],
  ['a character reference', 'ppt/embeddings/A&B.xlsx', '/ppt/embeddings/A&#38;B.xlsx'],
  ['an escaped apostrophe', "ppt/embeddings/A'B.xlsx", '/ppt/embeddings/A&apos;B.xlsx'],
  ['percent escapes', 'ppt/embeddings/my book.xlsx', '/ppt/embeddings/my%20book.xlsx'],
  ['another letter case', 'ppt/embeddings/Book.xlsx', '/PPT/Embeddings/book.XLSX'],
])('an Override whose PartName has %s', (_label, part, partName) => {
  it('is kept while the part exists', async () => {
    const opened = await deckWith(part, partName)
    expect(pruneDanglingContentTypeOverrides(opened.archive)).toBe(0)
    expect(overrides(opened)).toEqual([partName])
  })

  it('is not declared a second time', async () => {
    const opened = await deckWith(part, partName)
    addContentTypeOverride(opened.archive, part, TYPE)
    expect(overrides(opened)).toEqual([partName])
  })

  it('goes when its part is collected', async () => {
    const opened = await deckWith(part, partName)
    const slidePath = opened.deck.slides[0]!.path
    const target = `../${part.slice('ppt/'.length)}`.replace('&', '&amp;').replace(' ', '%20')
    opened.archive.entries.set(
      relsPathFor(slidePath),
      Buffer.from(
        `<Relationships><Relationship Id="rId9" Type="urn:x" Target="${target}"/></Relationships>`,
      ),
    )
    expect(removeRelationshipAndCollectOwnedTarget(opened.archive, slidePath, 'rId9')).toEqual(
      expect.objectContaining({ partsRemoved: 1 }),
    )
    expect(overrides(opened)).toEqual([])
  })
})

describe('an Override written for a part with an ampersand in its name', () => {
  it('escapes it when a part is registered', async () => {
    const opened = await openPptx(await createBlankPptx())
    addContentTypeOverride(opened.archive, 'ppt/embeddings/A&B.xlsx', TYPE)
    expect(overrides(opened)).toEqual(['/ppt/embeddings/A&amp;B.xlsx'])
  })

  it('escapes it and keeps the content type when the part is pasted', async () => {
    const source = await deckWithCharts(10)
    renameWorkbook(source, 0, 'A&B.xlsx', 'Target="../embeddings/A&amp;B.xlsx"')
    declare(source, '/ppt/embeddings/A&amp;B.xlsx')
    const item = copyElementData(source, source.deck.slides[0]!, chartsOn(source)[0]!)
    expect(item.contentTypes?.['ppt/embeddings/A&B.xlsx']).toBe(TYPE)

    const destination = await deckWithCharts()
    pasteElements(destination, 0, [item], { dx: 0, dy: 0 })
    expect(chartPathOf(destination, 0)).toBeTruthy()
    expect(overrides(destination)).toEqual(['/ppt/embeddings/A&amp;B.xlsx'])
  })
})
