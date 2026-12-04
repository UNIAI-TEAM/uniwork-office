import { describe, expect, it } from 'vitest'
import { cellCutYs, forcedCutYs } from '../src/renderer/pagination-lines'

/**
 * An explicit page break inside a table cell has to become a cut point.
 *
 * The break is the author's instruction, not a heuristic: Word turns the page at
 * that line, and so must this. Without it the break renders its marker (the
 * `br.doc-page-br` line) but the row stays whole, so the page never turns and
 * the new page is missing from print and PDF export alike.
 */
describe('cellCutYs — forced page-break cuts', () => {
  it('emits a cut at an explicit break even where no line boundary falls', () => {
    // one 300px text line: there is no line-to-line midpoint, so the heuristic
    // alone can only produce "no cuts"
    const bands: Array<Array<[number, number]>> = [[[0, 300]]]
    expect(cellCutYs(bands, 300)).toEqual([])

    // the break sits mid-line at y=150
    expect(cellCutYs(bands, 300, undefined, [150])).toEqual([150])
  })

  it('keeps the authored breaks even when they sit inside a text line band', () => {
    // two bands whose midpoint heuristic would cut at 100; the author asked at 60
    const bands: Array<Array<[number, number]>> = [
      [
        [0, 60],
        [60, 200],
      ],
    ]
    expect(cellCutYs(bands, 300, undefined, [60])).toEqual([60])
  })

  it('adds the breaks to the ones the line boundaries already allow', () => {
    // three lines, so the heuristic already cuts at 100 and 200; a break at 40
    // lands inside the first line and is only reachable because it is forced
    const bands: Array<Array<[number, number]>> = [
      [
        [0, 100],
        [100, 200],
        [200, 300],
      ],
    ]
    expect(cellCutYs(bands, 300)).toEqual([100, 200])
    expect(cellCutYs(bands, 300, undefined, [200, 40, 200])).toEqual([40, 100, 200])
  })

  it('ignores breaks that fall on the row edge, which are not cuts', () => {
    const bands: Array<Array<[number, number]>> = [[[0, 300]]]
    expect(cellCutYs(bands, 300, undefined, [0, 300])).toEqual([])
  })

  it('does not invent cuts when there is no break to honour', () => {
    const bands: Array<Array<[number, number]>> = [
      [
        [0, 100],
        [100, 300],
      ],
    ]
    expect(cellCutYs(bands, 300, undefined, [])).toEqual([100])
  })
})

describe('overlapping cut exclusions across cells', () => {
  it('retains paragraph centres and boundaries in a long cell, except through a sibling picture', () => {
    const paragraphs = Array.from({ length: 256 }, (_, i) =>
      Array.from({ length: 4 }, (_, j): [number, number] => {
        const top = (4 * i + j) * 16
        return [top, top + 16]
      }),
    )
    const height = paragraphs.length * 64
    // The picture excludes both the centre of paragraph 2 and its lower
    // boundary. An authored break inside the picture still takes precedence.
    const expected = Array.from({ length: height / 32 - 1 }, (_, i) => (i + 1) * 32).filter(
      (y) => y !== 96 && y !== 128,
    )
    expected.splice(2, 0, 110)
    expect(cellCutYs([paragraphs.flat(), [[84, 142]]], height, paragraphs, [110])).toEqual(expected)
  })

  it('allows a border exactly two pixels into a line but not just past it', () => {
    const text: Array<[number, number]> = [
      [0, 20],
      [20, 40],
    ]
    expect(cellCutYs([text, [[18, 36]]], 40)).toEqual([20])
    expect(cellCutYs([text, [[17.99, 36]]], 40)).toEqual([])
    expect(cellCutYs([text, [[4, 22]]], 40)).toEqual([20])
    expect(cellCutYs([text, [[4, 22.01]]], 40)).toEqual([])
  })
})

/** the DOM half, as a pure function over rects so jsdom's lack of layout is moot */
describe('forcedCutYs — reads the break positions', () => {
  const EL_TOP = 1000
  const ROW_TOP = 0
  const ZOOM = 1
  const noGaps = () => 0
  const rect = (top: number, height: number) =>
    ({
      top,
      bottom: top + height,
      left: 0,
      right: 100,
      width: 100,
      height,
      x: 0,
      y: top,
    }) as DOMRect

  it('reports a break at its top edge, collapsed box or not', () => {
    // a <br> has no height of its own, so the collapsed case is the normal one
    expect(forcedCutYs([{ rect: rect(EL_TOP + 150, 0) }], EL_TOP, ROW_TOP, noGaps, ZOOM)).toEqual([
      150,
    ])
    expect(forcedCutYs([{ rect: rect(EL_TOP + 150, 12) }], EL_TOP, ROW_TOP, noGaps, ZOOM)).toEqual([
      150,
    ])
  })

  it('subtracts the page gaps above it and rescales by the zoom', () => {
    // one 40px gap sits above the break
    const gaps = (top: number) => (top >= EL_TOP + 100 ? 40 : 0)
    expect(forcedCutYs([{ rect: rect(EL_TOP + 140, 10) }], EL_TOP, ROW_TOP, gaps, ZOOM)).toEqual([
      100,
    ])
    expect(forcedCutYs([{ rect: rect(EL_TOP + 200, 10) }], EL_TOP, ROW_TOP, noGaps, 2)).toEqual([
      100,
    ])
  })

  it('keeps every break, in document order', () => {
    const breaks = [{ rect: rect(EL_TOP + 200, 8) }, { rect: rect(EL_TOP + 80, 8) }]
    const ys = forcedCutYs(breaks, EL_TOP, ROW_TOP, noGaps, ZOOM)
    expect([...ys].sort((a, b) => a - b)).toEqual([80, 200])
  })
})
