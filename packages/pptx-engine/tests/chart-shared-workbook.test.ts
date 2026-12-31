/**
 * Two charts may read one embedded workbook, as a deck brought it or after both
 * were pasted from such a deck. Editing one rewrote the workbook of the other.
 */
import { describe, expect, it } from 'vitest'
import { copyElementData, editChartElement, openPptx, pasteElements, savePptx } from '../src/index'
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
