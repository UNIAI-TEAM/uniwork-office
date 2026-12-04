import { describe, expect, it } from 'vitest'
import type { ChartElement, ChartModel, Slide } from '@genoffice/pptx-engine'
import { buildChartNode } from '../src/build-chart'
import { buildRenderSlide } from '../src/build-slide'
import { makeViewport, ptToPx } from '../src/coords'
import { HeuristicMetrics } from '../src/metrics'

const vp = makeViewport({ cx: 12192000, cy: 6858000 }, 1280)
const metrics = new HeuristicMetrics()
const box = {
  x: 0,
  y: 0,
  w: 700,
  h: 450,
  centerX: 350,
  centerY: 225,
  rotationDeg: 0,
  flipH: false,
  flipV: false,
}
const model = (extra: Partial<ChartModel> = {}): ChartModel => ({
  kind: 'bar',
  barDir: 'col',
  categories: ['North', 'South', 'Total'],
  series: [{ name: 'Sales', values: [1200, 1800, 3000], valFmt: '#,##0' }],
  ...extra,
})
const render = (m: ChartModel) => buildChartNode('chart', 'source', m, box, vp, metrics)!
const table = { showKeys: true, horzBorder: true, vertBorder: true, outline: true, sizePt: 12 }
const size = { cx: 12192000, cy: 6858000 }
function chartSlide(chart: ChartModel, userShapes?: ChartElement['userShapes']): Slide {
  return {
    path: 'ppt/slides/slide1.xml',
    originalXml: '',
    bodyPrefix: '',
    bodySuffix: '',
    elements: [
      {
        id: 'chart',
        type: 'chart',
        chart,
        anchor: { spIndex: 0, originalXml: '<p:graphicFrame/>', range: [0, 0] },
        transform: {
          offset: { x: 0, y: 0, cx: 700 * 9525, cy: 450 * 9525 },
          rot: 0,
          flipH: false,
          flipV: false,
        },
        ...(userShapes ? { userShapes } : {}),
      },
    ],
  }
}

describe('chart data tables in ordinary presentations', () => {
  it('places horizontal-bar table headers and formatted values beneath the plot', () => {
    const base = model({ barDir: 'bar', valAxis: { hidden: true } })
    const plain = render(base)
    const node = render({ ...base, dataTable: table })
    const bottom = (n: typeof node) => Math.max(...n.bars.map((b) => b.y + b.h))
    expect(bottom(node)).toBeLessThan(bottom(plain) - 30)
    const headers = node.labels.filter(
      (l) => base.categories.includes(l.text) && l.y > bottom(node),
    )
    expect(headers.map((l) => l.text)).toEqual(base.categories)
    expect(headers[0]!.x).toBeLessThan(headers[1]!.x)
    const value = node.labels.find((l) => l.text === '1,200')!
    expect(value.y).toBeGreaterThan(headers[0]!.y)
    expect(node.gridLines.length).toBeGreaterThan(plain.gridLines.length)
    expect(node.swatches.length).toBeGreaterThan(0)
  })

  it('keeps data-table rows when category labels are hidden and respects border/key flags', () => {
    const node = render(
      model({
        catAxis: { tickLblHidden: true },
        dataTable: {
          ...table,
          showKeys: false,
          horzBorder: false,
          vertBorder: false,
          outline: false,
        },
      }),
    )
    expect(node.labels.map((l) => l.text)).toEqual(
      expect.arrayContaining(['Sales', '1,200', '1,800', '3,000']),
    )
    expect(node.swatches).toHaveLength(0)
    expect(node.labels.find((l) => l.text === '1,200')!.y).toBeGreaterThan(
      Math.max(...node.bars.map((b) => b.y + b.h)),
    )
  })

  it('shows display-only category and series names when caches have no names', () => {
    const original = model({
      categories: ['', '', ''],
      series: [{ values: [20, 27, 12] }],
      dataTable: table,
    })
    const node = render(original)
    expect(node.labels.map((l) => l.text)).toEqual(
      expect.arrayContaining(['1', '2', '3', 'Series1']),
    )
    expect(original.categories).toEqual(['', '', ''])
    expect(original.series[0]!.name).toBeUndefined()
  })
})

describe('chart axes, legend and authored text', () => {
  it.each(['bar', 'scatter'] as const)(
    'hides %s axis strokes without hiding their labels',
    (kind) => {
      const base = model({
        kind,
        series: [{ name: 'Sales', values: [10, 20, 30], xValues: [1, 2, 3] }],
      })
      const hidden = render({
        ...base,
        catAxis: { lineHidden: true },
        valAxis: { lineHidden: true },
      })
      expect(hidden.axisLines).toHaveLength(0)
      expect(hidden.labels.map((l) => l.text)).toEqual(render(base).labels.map((l) => l.text))
    },
  )

  it('draws a line-and-marker legend key with its authored text colour', () => {
    const node = render(
      model({
        kind: 'line',
        legendPos: 'b',
        legendColor: '#123456',
        series: [{ name: 'Sales', values: [10, 20, 30], marker: true }],
      }),
    )
    expect(node.swatches).toHaveLength(0)
    expect(node.polylines).toHaveLength(2)
    expect(node.markers).toHaveLength(4)
    expect(node.labels.find((l) => l.text === 'Sales')?.color).toBe('#123456')
  })

  it('draws a rich-text point label in place of its numeric value', () => {
    const node = render(
      model({
        dataLabels: true,
        series: [
          {
            name: 'Sales',
            values: [10, 20, 30],
            dataLabels: true,
            dLblOnlyPoints: true,
            dLblOverrides: [{ idx: 1, text: 'Approved', bold: true, sizePt: 14, color: '#123456' }],
          },
        ],
      }),
    )
    expect(node.labels.find((l) => l.text === 'Approved')).toMatchObject({
      bold: true,
      color: '#123456',
      fontSizePx: ptToPx(14, vp.scale),
    })
    expect(node.labels.filter((l) => l.text === 'Approved')).toHaveLength(1)
  })

  it('keeps explicit title paragraphs and letter spacing in the draw model', () => {
    const node = render(model({ title: 'Revenue\nOutlook', titleCaps: true, titleSpcPt: 1.5 }))
    const first = node.labels.find((l) => l.text === 'REVENUE')!
    const second = node.labels.find((l) => l.text === 'OUTLOOK')!
    expect(first.fontSizePx).toBe(ptToPx(18, vp.scale))
    expect(first.letterSpacingPx).toBe(ptToPx(1.5, vp.scale))
    expect(second.y).toBeGreaterThan(first.y)
  })

  it('retains a seriesless chart frame without inventing a plot or title', () => {
    const source = chartSlide(
      model({
        series: [],
        categories: [],
        title: 'Unused title',
        bgFill: { type: 'solid', color: '#F0F0F0' },
      }),
    )
    const node = buildRenderSlide(source, size, { fitWidthPx: 1280 }).nodes[0]!
    expect(node.type).toBe('chart')
    if (node.type !== 'chart') throw new Error('Expected a chart frame')
    expect(node.bgFill).toEqual({ kind: 'solid', color: '#F0F0F0' })
    expect(node.labels).toEqual([])
    expect(node.bars).toEqual([])
    expect(node.axisLines).toEqual([])
  })

  it('draws imported chart shapes above the chart as read-only decorations', () => {
    const source = chartSlide(model(), [
      {
        id: 'note',
        type: 'shape',
        presetGeometry: 'rect',
        anchor: { spIndex: -1, originalXml: '', range: [0, 0] },
        transform: {
          offset: { x: 100 * 9525, y: 80 * 9525, cx: 200 * 9525, cy: 50 * 9525 },
          rot: 0,
          flipH: false,
          flipV: false,
        },
        fill: { type: 'solid', color: '#123456' },
      },
    ])
    const rendered = buildRenderSlide(source, size, { fitWidthPx: 1280 })
    expect(rendered.nodes.map((n) => n.type)).toEqual(['chart', 'shape'])
    expect(rendered.nodes[1]).toMatchObject({
      sourceId: 'note',
      decoration: true,
      box: { x: 100, y: 80, w: 200, h: 50 },
    })
    expect(source.elements).toHaveLength(1)
  })
})
