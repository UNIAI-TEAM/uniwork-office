/**
 * Two charts may read one embedded workbook, as a deck brought it or after both
 * were pasted from such a deck. Editing one rewrote the workbook of the other.
 */
import { describe, expect, it } from 'vitest'
import {
  copyElementData,
  editChartElement,
  insertBlankSlide,
  openPptx,
  pasteElements,
  savePptx,
} from '../src/index'
import { addPartRelationship } from '../src/package-registration'
import { relsPathFor } from '../src/zip'
import {
  chartPathOf,
  chartsOn,
  deckWithCharts,
  renameWorkbook,
  workbookBytes,
  workbookPathOf,
} from './chart-workbook-helpers'
import type { OpenedPptx } from '../src/index'

const workbook = (opened: OpenedPptx, chartIndex: number): string =>
  workbookPathOf(opened, chartPathOf(opened, chartIndex))

async function deckSharingOneWorkbook(): Promise<OpenedPptx> {
  const opened = await deckWithCharts(10, 20)
  renameWorkbook(opened, 0, 'book.xlsx')
  renameWorkbook(opened, 1, 'book.xlsx')
  return opened
}

const edit = (opened: OpenedPptx, chartIndex: number, value: number): boolean =>
  editChartElement(opened, 0, chartsOn(opened)[chartIndex]!.id, {
    series: [{ name: 'Edited', values: [value] }],
  })

/** Editing either chart leaves the other's workbook as it was, then writes in place. */
async function expectIndependentWorkbooks(opened: OpenedPptx, first: number): Promise<void> {
  const other = 1 - first
  const shared = workbookBytes(opened, other)

  expect(edit(opened, first, 77)).toBe(true)
  expect(workbook(opened, first)).not.toBe(workbook(opened, other))
  expect(workbookBytes(opened, other).equals(shared)).toBe(true)
  expect(workbookBytes(opened, first).equals(shared)).toBe(false)

  const owned = [workbook(opened, first), workbook(opened, other)]
  const edited = workbookBytes(opened, first)
  expect(edit(opened, other, 88)).toBe(true)
  expect(edit(opened, first, 77)).toBe(true)
  expect([workbook(opened, first), workbook(opened, other)]).toEqual(owned)
  expect(workbookBytes(opened, first).equals(edited)).toBe(true)

  const reopened = await openPptx(await savePptx(opened))
  expect(workbookBytes(reopened, first).equals(edited)).toBe(true)
}

describe('editing a chart whose workbook another chart also reads', () => {
  it.each([0, 1])('keeps the charts of a deck apart (editing chart %i)', async (first) => {
    await expectIndependentWorkbooks(await deckSharingOneWorkbook(), first)
  })

  it.each([0, 1])('keeps two pasted charts apart (editing chart %i)', async (first) => {
    const source = await deckSharingOneWorkbook()
    const items = chartsOn(source).map((chart) =>
      copyElementData(source, source.deck.slides[0]!, chart),
    )
    const destination = await deckWithCharts()
    expect(pasteElements(destination, 0, items, { dx: 0, dy: 0 })).not.toBeNull()
    expect(chartsOn(destination)).toHaveLength(2)
    await expectIndependentWorkbooks(destination, first)
  })
})

describe('the relationship a chart frame names', () => {
  it('edits the chart, not the slide its click link opens', async () => {
    const opened = await deckWithCharts(10)
    insertBlankSlide(opened, 0)
    const slide = opened.deck.slides[0]!
    const link = addPartRelationship(
      opened.archive,
      slide.path,
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide',
      'slide2.xml',
    )
    const chart = chartsOn(opened)[0]!
    const click = `<a:hlinkClick xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${link}" action="ppaction://hlinksldjump"/>`
    chart.anchor.originalXml = chart.anchor.originalXml.replace(
      /<p:cNvPr\b([^>]*?)(\/?)>/,
      (_all, attrs: string, closed: string) =>
        `<p:cNvPr${attrs}>${click}${closed ? '</p:cNvPr>' : ''}`,
    )
    const other = opened.deck.slides[1]!.path
    const before = opened.archive.readText(other)
    expect(edit(opened, 0, 77)).toBe(true)
    expect(opened.archive.readText(other)).toBe(before)
    const reopened = await openPptx(await savePptx(opened))
    expect(chartsOn(reopened)[0]!.chart.series[0]!.values).toEqual([77])
  })

  it('copies a chart whose relationship id is a name', async () => {
    const source = await deckWithCharts(10)
    const slide = source.deck.slides[0]!
    const chart = chartsOn(source)[0]!
    const rid = /<c:chart\b[^>]*r:id="([^"]+)"/.exec(chart.anchor.originalXml)![1]!
    const named = (xml: string) => xml.replaceAll(`"${rid}"`, '"chartMain"')
    chart.anchor.originalXml = named(chart.anchor.originalXml)
    const relsPath = relsPathFor(slide.path)
    source.archive.entries.set(
      relsPath,
      Buffer.from(named(source.archive.readText(relsPath)!), 'utf8'),
    )
    // the destination uses the same name for a chart of its own
    const destination = await openPptx(await savePptx(source))
    expect(edit(destination, 0, 55)).toBe(true)
    const item = copyElementData(source, slide, chart)
    expect(item.rels.map((rel) => rel.rid)).toContain('chartMain')
    expect(pasteElements(destination, 0, [item], { dx: 0, dy: 0 })).not.toBeNull()
    const reopened = await openPptx(await savePptx(destination))
    expect(chartsOn(reopened).map((c) => c.chart.series[0]!.values)).toEqual([[55], [10]])
  })
})
