/** An edit of a chartEx chart never drops data the chart model does not hold. */
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { addChart, createBlankPptx, editChartElement, openPptx, savePptx } from '../src/index'
import type { NewChartKind, OpenedPptx } from '../src/index'
import type { ChartElement } from '../src/types'

const OFF = { x: 914400, y: 914400, cx: 5486400, cy: 3200400 }
const CATEGORIES = ['Start', 'Costs', 'Sales']
const ONE = [{ name: 'Amount', values: [100, -40, 60] }]
const TWO = [...ONE, { name: 'Other', values: [1, 2, 3] }]
const PART = 'ppt/charts/chartEx1.xml'

const chartOf = (opened: OpenedPptx) =>
  opened.deck.slides[0]!.elements.find((e) => e.type === 'chart') as ChartElement

async function deck(kind: NewChartKind, series = ONE): Promise<OpenedPptx> {
  const opened = await openPptx(await createBlankPptx())
  addChart(opened, 0, { kind, title: 'Cash', categories: CATEGORIES, series, offset: OFF })
  return openPptx(await savePptx(opened))
}

/** The same deck with its chart part rewritten, as a file from another program would be. */
async function reshaped(opened: OpenedPptx, change: (xml: string) => string): Promise<OpenedPptx> {
  const xml = opened.archive.readText(PART)!
  const next = change(xml)
  expect(next).not.toBe(xml)
  opened.archive.entries.set(PART, Buffer.from(next, 'utf8'))
  return openPptx(await savePptx(opened))
}

const savedPart = async (opened: OpenedPptx) =>
  (await JSZip.loadAsync(await savePptx(opened))).file(PART)!.async('string')

const level = (names: string[]) =>
  `<cx:lvl ptCount="${names.length}">` +
  names.map((n, i) => `<cx:pt idx="${i}">${n}</cx:pt>`).join('') +
  '</cx:lvl>'

const threeLevels = (xml: string) =>
  xml.replace(
    /(<cx:strDim type="cat"><cx:f>[^<]*<\/cx:f><cx:lvl [^>]*>[\s\S]*?<\/cx:lvl>)/,
    `$1${level(['North', 'North', 'South'])}${level(['World', 'World', 'World'])}`,
  )
const noCategories = (xml: string) => xml.replace(/<cx:strDim[\s\S]*?<\/cx:strDim>/, '')

const withoutTitle = (xml: string) =>
  xml.replace(/<cx:title\b[\s\S]*?<\/cx:title>(?=<cx:plotArea)/, '')

describe.each([
  ['a multilevel Sunburst', 'sunburst', threeLevels],
  ['a histogram without a category column', 'histogram', noCategories],
] as const)('%s', (_name, kind, shape) => {
  it('is renamed with every level and value left as it was', async () => {
    const opened = await reshaped(await deck(kind), shape)
    const before = await savedPart(opened)
    const id = chartOf(opened).id
    expect(editChartElement(opened, 0, id, { title: 'Renamed & kept' })).toBe(true)
    const after = await savedPart(opened)
    expect(after).toContain('<a:t>Renamed &amp; kept</a:t>')
    expect(withoutTitle(after)).toBe(withoutTitle(before))
    const reopened = await openPptx(await savePptx(opened))
    expect(chartOf(reopened).chart.title).toBe('Renamed & kept')
    expect(chartOf(reopened).chart.series[0]!.values).toEqual([100, -40, 60])
  })

  it('refuses an edit that would rebuild it and lose data', async () => {
    const opened = await reshaped(await deck(kind), shape)
    const before = await savedPart(opened)
    const id = chartOf(opened).id
    const data = { categories: ['Only'], series: [{ name: 'Amount', values: [1] }] }
    expect(editChartElement(opened, 0, id, data)).toBe(false)
    expect(await savedPart(opened)).toBe(before)
  })
})

describe('a chartEx layout that reads one series', () => {
  it.each(['waterfall', 'funnel', 'treemap', 'sunburst', 'histogram', 'pareto'] as const)(
    '%s refuses a second one, which would lock the chart',
    async (kind) => {
      const opened = await deck(kind)
      const id = chartOf(opened).id
      expect(editChartElement(opened, 0, id, { categories: CATEGORIES, series: TWO })).toBe(false)
      expect(editChartElement(opened, 0, id, { title: 'Still editable' })).toBe(true)
    },
  )

  it('a box and whisker takes a second series and cannot then turn into a one-series kind', async () => {
    const opened = await deck('boxWhisker')
    const id = chartOf(opened).id
    expect(editChartElement(opened, 0, id, { categories: CATEGORIES, series: TWO })).toBe(true)
    const after = await openPptx(await savePptx(opened))
    expect(chartOf(after).chart.series).toHaveLength(2)
    expect(editChartElement(after, 0, chartOf(after).id, { kind: 'waterfall' })).toBe(false)
  })
})

const pointColor = (xml: string) =>
  xml.replace(
    '</cx:txData></cx:tx>',
    '</cx:txData></cx:tx><cx:dataPt idx="1"><cx:spPr><a:solidFill><a:srgbClr val="FF0000"/>' +
      '</a:solidFill></cx:spPr></cx:dataPt>',
  )

describe.each(['treemap', 'sunburst', 'waterfall', 'funnel'] as const)(
  'a %s with a point colour set by the file',
  (kind) => {
    it.each([
      ['new data', { categories: CATEGORIES, series: ONE }],
      ['a colour scheme', { colorScheme: ['#00FF00'] }],
      ['another type', { kind: kind === 'treemap' ? 'sunburst' : 'treemap' }],
      ['a point colour', { pointColors: { 0: { 0: '#0000FF' } } }],
    ] as const)('refuses %s, which would drop it', async (_what, patch) => {
      const opened = await reshaped(await deck(kind), pointColor)
      const before = await savedPart(opened)
      expect(before).toContain('<a:srgbClr val="FF0000"/>')
      const id = chartOf(opened).id
      expect(editChartElement(opened, 0, id, structuredClone(patch) as never)).toBe(false)
      expect(await savedPart(opened)).toBe(before)
    })

    it('is renamed with the colour kept', async () => {
      const opened = await reshaped(await deck(kind), pointColor)
      expect(editChartElement(opened, 0, chartOf(opened).id, { title: 'Renamed' })).toBe(true)
      expect(await savedPart(opened)).toContain('<a:srgbClr val="FF0000"/>')
    })
  },
)

const after =
  (mark: string, added: string) =>
  (xml: string): string =>
    xml.replace(mark, mark + added)
const GREEN = '<cx:spPr><a:solidFill><a:srgbClr val="00AA00"/></a:solidFill></cx:spPr>'

describe.each([
  [
    'a waterfall with a total bar',
    'waterfall',
    (xml: string) =>
      xml.replace('<cx:subtotals/>', '<cx:subtotals><cx:idx val="2"/></cx:subtotals>'),
    '<cx:idx val="2"/>',
  ],
  ['a waterfall with a series fill', 'waterfall', after('</cx:txData></cx:tx>', GREEN), '00AA00'],
  ['a treemap with a series fill', 'treemap', after('</cx:txData></cx:tx>', GREEN), '00AA00'],
  [
    'a histogram with a bin width',
    'histogram',
    (xml: string) =>
      xml.replace(
        '<cx:binning intervalClosed="r"/>',
        '<cx:binning intervalClosed="r"><cx:binSize val="25"/></cx:binning>',
      ),
    '<cx:binSize val="25"/>',
  ],
  [
    'a histogram with a bin count',
    'histogram',
    (xml: string) =>
      xml.replace(
        '<cx:binning intervalClosed="r"/>',
        '<cx:binning intervalClosed="r"><cx:binCount val="4"/></cx:binning>',
      ),
    '<cx:binCount val="4"/>',
  ],
  [
    'a histogram with bins closed on the left',
    'histogram',
    (xml: string) => xml.replace('intervalClosed="r"', 'intervalClosed="l"'),
    'intervalClosed="l"',
  ],
] as const)('%s set by the file', (_name, kind, shape, mark) => {
  it.each([
    ['new data', { categories: CATEGORIES, series: ONE }],
    ['a colour scheme', { colorScheme: ['#00FF00'] }],
    ['another type', { kind: 'funnel' }],
  ] as const)('refuses %s, which would drop it', async (_what, patch) => {
    const opened = await reshaped(await deck(kind), shape)
    const before = await savedPart(opened)
    expect(before).toContain(mark)
    const id = chartOf(opened).id
    expect(editChartElement(opened, 0, id, structuredClone(patch) as never)).toBe(false)
    expect(await savedPart(opened)).toBe(before)
  })

  it('is renamed with it kept', async () => {
    const opened = await reshaped(await deck(kind), shape)
    expect(editChartElement(opened, 0, chartOf(opened).id, { title: 'Renamed' })).toBe(true)
    expect(await savedPart(opened)).toContain(mark)
  })
})

const LAYOUTS = [
  'waterfall',
  'funnel',
  'treemap',
  'sunburst',
  'boxWhisker',
  'histogram',
  'pareto',
] as const

describe('a chart the app inserted, as it comes', () => {
  it.each(LAYOUTS)('%s takes new data, then another type, after each reopen', async (kind) => {
    const data = {
      categories: ['Đầu kỳ', 'R&D <net>', 'Owner\'s "cut"'],
      series: [{ name: 'Số & tiền', values: [5.5, -6, 7000000] }],
    }
    const opened = await deck(kind)
    expect(chartOf(opened).chart.holdsMore).toBeUndefined()
    expect(editChartElement(opened, 0, chartOf(opened).id, data)).toBe(true)
    const again = await openPptx(await savePptx(opened))
    expect(chartOf(again).chart.holdsMore).toBeUndefined()
    expect(chartOf(again).chart.series[0]!.values).toEqual([5.5, -6, 7000000])
    // and once more on the same data, now that the part is one this edit wrote
    expect(editChartElement(again, 0, chartOf(again).id, data)).toBe(true)
    const other = kind === 'treemap' ? 'sunburst' : 'treemap'
    const third = await openPptx(await savePptx(again))
    expect(editChartElement(third, 0, chartOf(third).id, { kind: other })).toBe(true)
    const last = await openPptx(await savePptx(third))
    expect(chartOf(last).chart.kind).toBe(other)
    expect(chartOf(last).chart.holdsMore).toBeUndefined()
  })
})

/** What a file can hold that the builder never writes; none of these is named in the code */
const EXTRAS: Array<[string, NewChartKind, (xml: string) => string]> = [
  [
    'data labels',
    'waterfall',
    after(
      '</cx:txData></cx:tx>',
      '<cx:dataLabels pos="outEnd"><cx:visibility value="1"/></cx:dataLabels>',
    ),
  ],
  [
    'an axis title',
    'waterfall',
    (xml) =>
      xml.replace(
        '<cx:tickLabels/></cx:axis>',
        '<cx:title><cx:tx><cx:rich><a:bodyPr/><a:p><a:r><a:t>Months</a:t></a:r></a:p></cx:rich></cx:tx></cx:title><cx:tickLabels/></cx:axis>',
      ),
  ],
  [
    'another quartile method',
    'boxWhisker',
    (xml) => xml.replace('quartileMethod="exclusive"', 'quartileMethod="inclusive"'),
  ],
  ['another legend position', 'funnel', (xml) => xml.replace('pos="b" align', 'pos="r" align')],
  ['another gap width', 'funnel', (xml) => xml.replace('gapWidth="0.06"', 'gapWidth="0.5"')],
  [
    'a series id',
    'treemap',
    (xml) => xml.replace('<cx:series layoutId', '<cx:series uniqueId="{1}" layoutId'),
  ],
  [
    'a number format',
    'histogram',
    (xml) => xml.replace('formatCode="General"', 'formatCode="0.00"'),
  ],
  [
    'a run property in the title',
    'sunburst',
    (xml) => xml.replace('<a:r><a:t>', '<a:r><a:rPr b="1"/><a:t>'),
  ],
  [
    'an element nobody knows',
    'pareto',
    (xml) =>
      xml.replace('</cx:chartSpace>', '<cx:extLst><cx:ext uri="x"/></cx:extLst></cx:chartSpace>'),
  ],
]

describe.each(EXTRAS)('a file part with %s', (_name, kind, shape) => {
  it('refuses new data and another type, and still takes a title', async () => {
    const opened = await reshaped(await deck(kind), shape)
    expect(chartOf(opened).chart.holdsMore).toBe(true)
    const before = await savedPart(opened)
    const id = chartOf(opened).id
    expect(editChartElement(opened, 0, id, { categories: CATEGORIES, series: ONE })).toBe(false)
    expect(
      editChartElement(opened, 0, id, { kind: kind === 'treemap' ? 'funnel' : 'treemap' }),
    ).toBe(false)
    expect(await savedPart(opened)).toBe(before)
    expect(editChartElement(opened, 0, id, { title: 'Renamed' })).toBe(true)
  })
})

describe('a file part the builder could have written', () => {
  it.each([
    [
      'laid out over several lines',
      (xml: string) => xml.replace(/></g, (m, at) => (xml[at - 1] === 'v' ? m : '>\n  <')),
    ],
    ['without a legend', (xml: string) => xml.replace(/<cx:legend\b[^>]*\/>/, '')],
    ['without a title', withoutTitle],
  ])('%s takes new data', async (_name, shape) => {
    const opened = await reshaped(await deck('waterfall'), shape)
    expect(chartOf(opened).chart.holdsMore).toBeUndefined()
    const data = { categories: CATEGORIES, series: ONE }
    expect(editChartElement(opened, 0, chartOf(opened).id, data)).toBe(true)
  })
})
