import { describe, expect, it } from 'vitest'
import { addChart, addElement, createBlankPptx, openPptx, savePptx } from '../src/index'
import { buildChartSpaceXml } from '../src/chart-insert'
import { parseChartXml } from '../src/chart'

const options = {
  kind: 'bar' as const,
  title: 'Quarterly results',
  categories: ['North', 'South'],
  series: [{ name: 'Revenue', values: [1200, 1800] }],
  valAxisTitle: 'Sales',
  legendPos: 'b' as const,
  offset: { x: 914400, y: 914400, cx: 6096000, cy: 3657600 },
}
const linked = (formula: string, text: string) =>
  `<c:tx><c:strRef><c:f>${formula}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${text}</c:v></c:pt></c:strCache></c:strRef></c:tx>`
function linkedTitles(xml: string) {
  return xml
    .replace(
      /(<c:chart><c:title>)<c:tx>[\s\S]*?<\/c:tx>/,
      (_, start) => start + linked('Sheet1!$A$1', 'Revenue outlook'),
    )
    .replace(
      /(<c:valAx>[\s\S]*?<c:title>)<c:tx>[\s\S]*?<\/c:tx>/,
      (_, start) => start + linked('Sheet1!$B$1', 'Net sales'),
    )
}

describe('imported chart text fidelity', () => {
  it('keeps linked chart and axis caches through no-op and unrelated edited saves', async () => {
    const created = await openPptx(await createBlankPptx())
    expect(addChart(created, 0, options)).not.toBeNull()
    const staged = await openPptx(await savePptx(created))
    const part = [...staged.archive.entries.keys()].find((p) =>
      /^ppt\/charts\/chart\d+\.xml$/.test(p),
    )!
    const original = linkedTitles(staged.archive.readText(part)!)
    expect(original).toContain('Sheet1!$A$1')
    expect(original).toContain('Sheet1!$B$1')
    staged.archive.entries.set(part, new TextEncoder().encode(original))
    const imported = await openPptx(await savePptx(staged))
    const chart = imported.deck.slides[0]!.elements.find((el) => el.type === 'chart')!
    expect(chart.chart.title).toBe('Revenue outlook')
    expect(chart.chart.valAxis?.title).toBe('Net sales')
    const anchor = chart.anchor.originalXml
    const noOp = await openPptx(await savePptx(imported))
    expect(noOp.archive.readText(part)).toBe(original)
    addElement(noOp.deck.slides[0]!, {
      kind: 'textbox',
      offset: { ...options.offset, y: 5000000 },
      paragraphs: [{ runs: [{ text: 'Reviewed' }] }],
    })
    const edited = await openPptx(await savePptx(noOp))
    expect(edited.archive.readText(part)).toBe(original)
    const saved = edited.deck.slides[0]!.elements.find((el) => el.type === 'chart')!
    expect(saved.anchor.originalXml).toBe(anchor)
    expect(saved.chart.valAxis?.title).toBe('Net sales')
  })

  it('reads authored point label text and style even without show-value flags', () => {
    const rich =
      '<c:dLbls><c:dLbl><c:idx val="1"/><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr sz="1400" b="1"><a:solidFill><a:srgbClr val="123456"/></a:solidFill></a:rPr><a:t>Approved</a:t></a:r></a:p></c:rich></c:tx></c:dLbl></c:dLbls>'
    const model = parseChartXml(buildChartSpaceXml(options).replace('</c:ser>', rich + '</c:ser>'))!
    expect(model.series[0]).toMatchObject({
      dataLabels: true,
      dLblOnlyPoints: true,
      dLblOverrides: [{ idx: 1, text: 'Approved', bold: true, sizePt: 14, color: '#123456' }],
    })
  })

  it('reads legend text colour and an independently hidden value-axis stroke', () => {
    const xml = buildChartSpaceXml(options)
      .replace(
        '</c:legend>',
        '<c:txPr><a:bodyPr/><a:p><a:pPr><a:defRPr><a:solidFill><a:srgbClr val="123456"/></a:solidFill></a:defRPr></a:pPr></a:p></c:txPr></c:legend>',
      )
      .replace('</c:valAx>', '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr></c:valAx>')
    const model = parseChartXml(xml)!
    expect(model.legendColor).toBe('#123456')
    expect(model.valAxis?.lineHidden).toBe(true)
    expect(model.valAxis?.hidden).not.toBe(true)
    expect(model.valAxis?.title).toBe('Sales')
  })

  it('keeps a chart without cached series as a blank chart rather than an unsupported object', () => {
    const xml = buildChartSpaceXml(options).replace(/<c:ser>[\s\S]*?<\/c:ser>/g, '')
    expect(parseChartXml(xml)).toMatchObject({ kind: 'bar', series: [], categories: [] })
  })

  it('shows the axis-title placeholder for an empty title element', () => {
    const xml = buildChartSpaceXml(options).replace(
      /(<c:valAx>[\s\S]*?)<c:title>[\s\S]*?<\/c:title>/,
      '$1<c:title/>',
    )
    expect(parseChartXml(xml)!.valAxis?.title).toBe('Axis Title')
  })
})
