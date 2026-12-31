/**
 * The clipboard collects r:id in either quote, but the paste only renumbered the
 * double-quoted form, so the pasted frame kept an id the target slide already
 * gave to another chart and showed that one.
 */
import { describe, expect, it } from 'vitest'
import { copyElementData, editChartElement, openPptx, pasteElements, savePptx } from '../src/index'
import { chartPathOf, chartsOn, deckWithCharts, workbookBytes } from './chart-workbook-helpers'

describe.each([
  ['single quotes', "r:id='$1'"],
  ['spaces around the equals sign', 'r:id = "$1"'],
  ['spaces and single quotes', "r:id =  '$1'"],
])('pasting a chart frame whose r:id is written with %s', (_label, form) => {
  it('points the pasted frame at its own chart, which stays editable', async () => {
    const source = await deckWithCharts(10)
    const item = copyElementData(source, source.deck.slides[0]!, chartsOn(source)[0]!)
    const xml = item.xml.replace(/r:id="(rId\d+)"/, form)
    expect(xml).not.toBe(item.xml)

    // the destination's chart already holds the id the pasted frame arrives with
    const destination = await deckWithCharts(99)
    const existing = chartPathOf(destination, 0)
    expect(item.rels.map((r) => r.rid)).toEqual(
      [...destination.archive.readRels(destination.deck.slides[0]!.path).values()]
        .filter((r) => r.type.endsWith('/chart'))
        .map((r) => r.id),
    )
    pasteElements(destination, 0, [{ ...item, xml }], { dx: 0, dy: 0 })

    expect(chartPathOf(destination, 1)).not.toBe(existing)
    expect(chartsOn(destination)[1]!.chart.series[0]!.values).toEqual([10])

    const kept = workbookBytes(destination, 0)
    expect(
      editChartElement(destination, 0, chartsOn(destination)[1]!.id, {
        series: [{ name: 'Edited', values: [5] }],
      }),
    ).toBe(true)
    const reopened = await openPptx(await savePptx(destination))
    expect(chartsOn(reopened).map((c) => c.chart.series[0]!.values)).toEqual([[99], [5]])
    expect(workbookBytes(destination, 0).equals(kept)).toBe(true)
  })
})
