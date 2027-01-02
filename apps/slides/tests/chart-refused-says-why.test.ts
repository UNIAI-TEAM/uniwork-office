// @vitest-environment node
/**
 * A chart edit the engine would refuse says why, before a dialog opens or a file is asked about.
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  addChart,
  createBlankPptx,
  editChartElement,
  openPptx,
  savePptx,
  type NewChartKind,
} from '@genoffice/pptx-engine'
import type { ChartRenderNode } from '@genoffice/pptx-render'
import { createSession, rebuildSlide, sessions } from '../src/session'
import type { ActionCtx } from '../src/renderer/action-context'
import { setModuleLang } from '../src/renderer/i18n/locale'
import { onEditChart, openChartDataDialog } from '../src/renderer/style-actions'

const OFF = { x: 914400, y: 914400, cx: 5486400, cy: 3200400 }
const CATEGORIES = ['Start', 'Costs', 'Sales']
const ONE = [{ name: 'Amount', values: [100, -40, 60] }]
const TWO = [...ONE, { name: 'Other', values: [1, 2, 3] }]
const PART = 'ppt/charts/chartEx1.xml'
const EN = 'This would lose some of the chart’s data, so the chart was not changed'
const VI = 'Thao tác này sẽ làm mất một phần dữ liệu của biểu đồ nên biểu đồ được giữ nguyên'

const noCategories = (xml: string) => xml.replace(/<cx:strDim[\s\S]*?<\/cx:strDim>/, '')

let nextClient = 300

/** The chart of a saved and reopened deck, as the renderer gets it. */
async function chart(kind: NewChartKind, series = ONE, reshape?: (xml: string) => string) {
  let opened = await openPptx(await createBlankPptx())
  addChart(opened, 0, { kind, title: 'Cash', categories: CATEGORIES, series: ONE, offset: OFF })
  opened = await openPptx(await savePptx(opened))
  if (series !== ONE) {
    const id = opened.deck.slides[0]!.elements.find((e) => e.type === 'chart')!.id
    expect(editChartElement(opened, 0, id, { categories: CATEGORIES, series })).toBe(true)
  }
  if (reshape) {
    const xml = opened.archive.readText(PART)!
    expect(reshape(xml)).not.toBe(xml)
    opened.archive.entries.set(PART, Buffer.from(reshape(xml), 'utf8'))
  }
  opened = await openPptx(await savePptx(opened))
  const session = createSession(nextClient++, { path: 'deck.pptx', opened, fitWidthPx: 1280 })
  return rebuildSlide(session, 0)!.nodes.find((n) => n.type === 'chart') as ChartRenderNode
}

function harness(node: ChartRenderNode) {
  const editChart = vi.fn(async () => null)
  const getChartData = vi.fn(async () => ({ kind: 'x', categories: [], series: [] }))
  vi.stubGlobal('window', { slidesApi: { editChart, getChartData } })
  const ctx = {
    current: 0,
    selectedNode: node,
    groupIdOf: () => undefined,
    setStatus: vi.fn(),
    setChartDataDialogInit: vi.fn(),
    setChartDataDialogOpen: vi.fn(),
  } as unknown as ActionCtx
  return { ctx, editChart, getChartData }
}

afterEach(() => {
  vi.unstubAllGlobals()
  setModuleLang('en')
})
afterAll(() => {
  sessions.clear()
})

describe('a chart holding more than a rebuild keeps', () => {
  it.each([
    ['en', EN],
    ['vi', VI],
  ] as const)('says why instead of opening Edit Data (%s)', async (lang, sentence) => {
    const { ctx, getChartData } = harness(await chart('histogram', ONE, noCategories))
    setModuleLang(lang)
    await openChartDataDialog(ctx)
    expect(ctx.setStatus).toHaveBeenCalledWith(sentence)
    expect(getChartData).not.toHaveBeenCalled()
    expect(ctx.setChartDataDialogOpen).not.toHaveBeenCalled()
  })

  it('says why instead of changing its type', async () => {
    const { ctx, editChart } = harness(await chart('histogram', ONE, noCategories))
    setModuleLang('en')
    expect(await onEditChart(ctx, { kind: 'waterfall' })).toBeNull()
    expect(ctx.setStatus).toHaveBeenCalledWith(EN)
    expect(editChart).not.toHaveBeenCalled()
  })

  it('says why for a treemap with a point colour of its own', async () => {
    const node = await chart('treemap', ONE, (xml) =>
      xml.replace(
        '</cx:txData></cx:tx>',
        '</cx:txData></cx:tx><cx:dataPt idx="1"><cx:spPr><a:solidFill>' +
          '<a:srgbClr val="FF0000"/></a:solidFill></cx:spPr></cx:dataPt>',
      ),
    )
    const { ctx } = harness(node)
    await openChartDataDialog(ctx)
    expect(ctx.setStatus).toHaveBeenCalledWith(EN)
    expect(ctx.setChartDataDialogOpen).not.toHaveBeenCalled()
  })

  it('still takes a new title', async () => {
    const { ctx, editChart } = harness(await chart('histogram', ONE, noCategories))
    await onEditChart(ctx, { title: 'Renamed' })
    expect(editChart).toHaveBeenCalled()
    expect(ctx.setStatus).not.toHaveBeenCalled()
  })
})

describe('a box and whisker with two series', () => {
  it('says why instead of turning into a kind that shows one', async () => {
    const { ctx, editChart } = harness(await chart('boxWhisker', TWO))
    setModuleLang('en')
    expect(await onEditChart(ctx, { kind: 'waterfall' })).toBeNull()
    expect(ctx.setStatus).toHaveBeenCalledWith(EN)
    expect(editChart).not.toHaveBeenCalled()
  })

  it('still opens Edit Data', async () => {
    const { ctx } = harness(await chart('boxWhisker', TWO))
    await openChartDataDialog(ctx)
    expect(ctx.setChartDataDialogOpen).toHaveBeenCalledWith(true)
    expect(ctx.setStatus).not.toHaveBeenCalled()
  })
})

describe('an ordinary chart of the same layouts', () => {
  it.each([
    'waterfall',
    'funnel',
    'treemap',
    'sunburst',
    'boxWhisker',
    'histogram',
    'pareto',
  ] as const)('%s opens Edit Data and takes a type change', async (kind) => {
    const { ctx, editChart } = harness(await chart(kind))
    await openChartDataDialog(ctx)
    expect(ctx.setChartDataDialogOpen).toHaveBeenCalledWith(true)
    await onEditChart(ctx, { kind: 'treemap' })
    expect(editChart).toHaveBeenCalled()
    expect(ctx.setStatus).not.toHaveBeenCalled()
  })
})
