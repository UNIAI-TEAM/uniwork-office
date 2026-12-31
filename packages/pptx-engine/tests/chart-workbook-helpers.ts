/** Builds decks whose charts name their embedded workbook the way another producer would. */
import { addChart, createBlankPptx, openPptx, type OpenedPptx } from '../src/index'
import type { ChartElement } from '../src/types'
import { relsPathFor, resolveTarget } from '../src/zip'

export const OFF = { x: 914400, y: 914400, cx: 4000000, cy: 3000000 }

export const chartsOn = (opened: OpenedPptx, slideIndex = 0): ChartElement[] =>
  opened.deck.slides[slideIndex]!.elements.filter((e): e is ChartElement => e.type === 'chart')

export function chartPathOf(opened: OpenedPptx, chartIndex: number, slideIndex = 0): string {
  const slide = opened.deck.slides[slideIndex]!
  const xml = chartsOn(opened, slideIndex)[chartIndex]!.anchor.originalXml
  const rId = /\br:id\s*=\s*["']([^"']+)["']/.exec(xml)![1]!
  return resolveTarget(slide.path, opened.archive.readRels(slide.path).get(rId)!.target)
}

export function workbookPathOf(opened: OpenedPptx, chartPath: string): string {
  const rel = [...opened.archive.readRels(chartPath).values()].find((r) =>
    r.type.endsWith('/package'),
  )!
  return resolveTarget(chartPath, rel.target)
}

export const workbookBytes = (opened: OpenedPptx, chartIndex: number): Buffer =>
  Buffer.from(opened.archive.readBytes(workbookPathOf(opened, chartPathOf(opened, chartIndex)))!)

/** One chart per value on the first slide. */
export async function deckWithCharts(...values: number[]): Promise<OpenedPptx> {
  const opened = await openPptx(await createBlankPptx())
  for (const value of values) {
    addChart(opened, 0, {
      kind: 'bar',
      categories: ['Jan'],
      series: [{ name: `S${value}`, values: [value] }],
      offset: OFF,
    })
  }
  return opened
}

/** Moves a chart's workbook to `name` and writes its relationship Target as `attribute`. */
export function renameWorkbook(
  opened: OpenedPptx,
  chartIndex: number,
  name: string,
  attribute = `Target="../embeddings/${name}"`,
): void {
  const { archive } = opened
  const chartPath = chartPathOf(opened, chartIndex)
  const from = workbookPathOf(opened, chartPath)
  const to = `ppt/embeddings/${name}`
  if (from !== to) {
    archive.entries.set(to, archive.entries.get(from)!)
    archive.entries.delete(from)
  }
  const relsPath = relsPathFor(chartPath)
  const rels = archive.readText(relsPath)!
  const next = rels.replace(/Target="[^"]*\.xlsx"/, () => attribute)
  archive.entries.set(relsPath, Buffer.from(next, 'utf8'))
}
