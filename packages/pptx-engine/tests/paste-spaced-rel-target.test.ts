/**
 * A part's own relationships are redirected when a dependency lands under another
 * name. XML allows spaces around the equals sign and either quote; a Target
 * written that way was collected but kept pointing at the destination's part.
 */
import { describe, expect, it } from 'vitest'
import { copyElementData, pasteElements } from '../src/index'
import { chartsOn, deckWithCharts, renameWorkbook, workbookBytes } from './chart-workbook-helpers'

describe('pasting a chart whose workbook name is taken in the destination', () => {
  it.each([
    ['spaces around the equals sign', 'book.xlsx', 'Target = "../embeddings/book.xlsx"'],
    ['spaces and single quotes', 'book.xlsx', "Target =  '../embeddings/book.xlsx'"],
    ['single quotes', 'book.xlsx', "Target='../embeddings/book.xlsx'"],
    ['an escaped ampersand', 'A&B.xlsx', 'Target="../embeddings/A&amp;B.xlsx"'],
  ])('keeps its own workbook with %s', async (_label, name, attribute) => {
    const source = await deckWithCharts(10)
    renameWorkbook(source, 0, name, attribute)
    const destination = await deckWithCharts(99)
    renameWorkbook(destination, 0, name, attribute)
    const sourceBook = workbookBytes(source, 0)
    const destinationBook = workbookBytes(destination, 0)
    expect(sourceBook.equals(destinationBook)).toBe(false)

    const item = copyElementData(source, source.deck.slides[0]!, chartsOn(source)[0]!)
    expect(pasteElements(destination, 0, [item], { dx: 0, dy: 0 })).not.toBeNull()

    expect(workbookBytes(destination, 1).equals(sourceBook)).toBe(true)
    expect(workbookBytes(destination, 0).equals(destinationBook)).toBe(true)
  })
})
