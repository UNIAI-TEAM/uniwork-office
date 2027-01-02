/**
 * chartEx parsing (2014 cx namespace: ppt/charts/chartExN.xml → ChartModel).
 *
 * Modern chart types PowerPoint stores outside the classic c: namespace:
 * funnel, sunburst and treemap (a strDim hierarchy with leaf sizes),
 * waterfall, histogram and Pareto (clusteredColumn series, the latter with a
 * paretoLine), box and whisker. Other layoutIds (regionMap, …) return null
 * and fall back to the chip.
 */
import { XMLParser } from 'fast-xml-parser'
import { type Theme } from './theme'
import { resolveColorNode } from './color'
import type { ChartModel } from './chart'
import { buildChartexPartXml, type ChartexLayout } from './chartex-build'

const cxParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
  isArray: (name) =>
    [
      'cx:data',
      'cx:lvl',
      'cx:pt',
      'cx:series',
      'cx:dataPt',
      'cx:strDim',
      'cx:numDim',
      'cx:axis',
      'cx:idx',
    ].includes(name),
})

/** One cx:lvl: ptCount + sparse idx→text points → dense array ('' for gaps). */
/** Largest level size honored: a hostile ptCount must not allocate the array. */
const MAX_CHARTEX_POINTS = 10000

function readLvl(lvl: any): string[] {
  const parsed = parseInt(lvl?.['@_ptCount'], 10) || 0
  const n = Math.min(Math.max(0, parsed), MAX_CHARTEX_POINTS)
  const out: string[] = Array.from({ length: n }, () => '')
  for (const pt of lvl?.['cx:pt'] ?? []) {
    const i = parseInt(pt?.['@_idx'], 10)
    // Negative or out-of-range idx would set expando props or grow the
    // array: only dense in-range entries are honored.
    if (!Number.isNaN(i) && i >= 0 && i < n)
      out[i] = typeof pt === 'object' ? String(pt['#text'] ?? '') : ''
  }
  return out
}

/** All a:t text values in a parsed subtree (handles xml:space="preserve" object form). */
function collectAT(node: unknown): string[] {
  const out: string[] = []
  const walk = (n: unknown) => {
    if (n == null || typeof n !== 'object') return
    for (const [k, v] of Object.entries(n as Record<string, unknown>)) {
      if (k.startsWith('@_')) continue
      if (k === 'a:t') {
        for (const t of Array.isArray(v) ? v : [v]) {
          if (typeof t === 'string') out.push(t)
          else if (t && typeof t === 'object')
            out.push(String((t as Record<string, unknown>)['#text'] ?? ''))
        }
      } else {
        for (const c of Array.isArray(v) ? v : [v]) walk(c)
      }
    }
  }
  walk(node)
  return out
}

/** cx layoutId → chart kind; a clusteredColumn with a paretoLine beside it is a Pareto */
const KIND_OF_LAYOUT: Record<string, ChartModel['kind']> = {
  funnel: 'funnel',
  sunburst: 'sunburst',
  treemap: 'treemap',
  waterfall: 'waterfall',
  clusteredColumn: 'histogram',
  paretoLine: 'pareto',
  boxWhisker: 'boxWhisker',
}

/** every element as a list, so that a part and its rebuild have one shape to walk */
const treeParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
  isArray: (_name, _path, _leaf, isAttribute) => !isAttribute,
})

const nodeOf = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v ? (v as Record<string, unknown>) : { '#text': v }

/** Whether `ours` has everything `theirs` does: every element, attribute and text */
function covers(ours: unknown, theirs: unknown): boolean {
  const a = nodeOf(theirs)
  const b = nodeOf(ours)
  const text = String(a['#text'] ?? '')
  // whitespace between elements is layout, not content
  const layout = !text.trim() && Object.values(a).some(Array.isArray)
  if (!layout && text !== String(b['#text'] ?? '')) return false
  return Object.entries(a).every(([key, value]) => {
    // the XML declaration and the namespaces declared say nothing about the chart
    if (key === '#text' || key === '?xml' || key.startsWith('@_xmlns')) return true
    if (!Array.isArray(value)) return b[key] === value
    const left = [...((b[key] as unknown[] | undefined) ?? [])]
    return value.every((child) => {
      const at = left.findIndex((own) => covers(own, child))
      if (at >= 0) left.splice(at, 1)
      return at >= 0
    })
  })
}

/** Whether a ChartEx part holds anything the builder would not write from the data read out
 *  of it, which a rebuild would drop. Decided by what is in the part, never by a list */
function holdsMore(xml: string, model: ChartModel): boolean {
  const rebuilt = buildChartexPartXml(
    {
      ...(model.title !== undefined ? { title: model.title } : {}),
      categories: model.categories,
      series: model.series.map((s) => ({ name: s.name ?? '', values: s.values })),
    },
    model.kind as ChartexLayout,
    // the workbook's relationship id is the file's own to choose
    /<cx:externalData\b[^>]*\br:id="([^"]*)"/.exec(xml)?.[1],
  )
  return !covers(treeParser.parse(rebuilt), treeParser.parse(xml))
}

export function parseChartExXml(xml: string, theme?: Theme): ChartModel | null {
  let doc: any
  try {
    doc = cxParser.parse(xml)
  } catch {
    return null
  }
  const space = doc['cx:chartSpace']
  const region = space?.['cx:chart']?.['cx:plotArea']?.['cx:plotAreaRegion']
  const seriesRaw = region?.['cx:series']
  const allSeries: any[] = Array.isArray(seriesRaw) ? seriesRaw : seriesRaw ? [seriesRaw] : []
  const ser = allSeries[0]
  const firstLayout = ser?.['@_layoutId']
  const hasParetoLine = allSeries.some((s) => s?.['@_layoutId'] === 'paretoLine')
  const kind =
    KIND_OF_LAYOUT[firstLayout === 'clusteredColumn' && hasParetoLine ? 'paretoLine' : firstLayout]
  if (!kind) return null
  const layoutId = kind
  const hierarchical = layoutId === 'sunburst' || layoutId === 'treemap'

  const datas: any[] = space?.['cx:chartData']?.['cx:data'] ?? []
  const readData = (s: any) => {
    // a series naming a data block that is not there draws nothing, not another block's numbers
    const dataId = s?.['cx:dataId']?.['@_val']
    const data =
      datas.find((d) => d?.['@_id'] === (dataId ?? '0')) ?? (dataId == null ? datas[0] : undefined)
    if (!data) return null
    const strDims: any[] = data['cx:strDim'] ?? []
    const numDims: any[] = data['cx:numDim'] ?? []
    const cat = strDims.find((d) => d['@_type'] === 'cat') ?? strDims.find((d) => !d['@_type'])
    const num =
      (hierarchical ? numDims.find((d) => d['@_type'] === 'size') : undefined) ??
      numDims.find((d) => d['@_type'] === 'val') ??
      numDims.find((d) => !d['@_type'])
    const strLvls: string[][] = (cat?.['cx:lvl'] ?? []).map(readLvl)
    const values = readLvl(num?.['cx:lvl']?.[0]).map((v) => {
      const n = parseFloat(v)
      return Number.isFinite(n) ? n : null
    })
    return { strLvls, values }
  }
  const first = readData(ser)
  if (!first) return null
  const { strLvls, values } = first
  if (!values.some((v) => v != null)) return null

  const nameOf = (s: any): string | undefined => {
    const v = s?.['cx:tx']?.['cx:txData']?.['cx:v']
    const text = typeof v === 'string' ? v : v?.['#text']
    return text != null && String(text) !== '' ? String(text) : undefined
  }
  const model: ChartModel = {
    kind: layoutId,
    categories: strLvls[0] ?? [],
    series: [{ values, ...(nameOf(ser) ? { name: nameOf(ser) } : {}) }],
  }
  const layoutPr = ser?.['cx:layoutPr']
  if (layoutId === 'boxWhisker') {
    // every box series plots its own observations against the shared category labels
    model.series = allSeries
      .filter((s) => s?.['@_layoutId'] === 'boxWhisker')
      .map((s) => ({
        values: readData(s)?.values ?? [],
        ...(nameOf(s) ? { name: nameOf(s) } : {}),
      }))
    const vis = layoutPr?.['cx:visibility']
    const on = (v: unknown, dflt: boolean) => (v == null ? dflt : v === '1' || v === 'true')
    model.boxWhisker = {
      exclusive: layoutPr?.['cx:statistics']?.['@_quartileMethod'] !== 'inclusive',
      meanMarker: on(vis?.['@_meanMarker'], true),
      meanLine: on(vis?.['@_meanLine'], false),
      outliers: on(vis?.['@_outliers'], true),
    }
  }
  if (layoutId === 'waterfall') {
    const idxRaw = layoutPr?.['cx:subtotals']?.['cx:idx']
    const idxs: any[] = Array.isArray(idxRaw) ? idxRaw : idxRaw ? [idxRaw] : []
    model.waterfall = {
      subtotals: idxs
        .map((n) => parseInt(n?.['@_val'], 10))
        .filter((n) => Number.isInteger(n) && n >= 0 && n < values.length),
    }
  }
  if (layoutId === 'histogram' || layoutId === 'pareto') {
    const binning = layoutPr?.['cx:binning']
    // a Pareto over bins, and bins with an underflow or overflow, are not drawn
    if (layoutId === 'pareto' && binning !== undefined) return null
    if (binning?.['@_underflow'] != null || binning?.['@_overflow'] != null) return null
    if (layoutId === 'histogram') {
      const width = parseFloat(binning?.['cx:binSize']?.['@_val'])
      const count = parseInt(binning?.['cx:binCount']?.['@_val'], 10)
      model.histogram = {
        closedRight: binning?.['@_intervalClosed'] !== 'l',
        ...(Number.isFinite(width) && width > 0 ? { binWidth: width } : {}),
        ...(Number.isInteger(count) && count > 0 ? { binCount: Math.min(count, 1000) } : {}),
      }
    }
  }
  // <cx:title/> with no rich text still renders as PowerPoint's placeholder title
  const title = space?.['cx:chart']?.['cx:title']
  if (title !== undefined) {
    const typed = collectAT(title?.['cx:tx']).join('')
    model.title = typed || 'Chart Title'
    // PowerPoint draws the placeholder title of these charts regular
    if (!typed) model.titleBold = false
  }
  if (layoutId === 'sunburst' || layoutId === 'treemap') {
    model.sunburst = { levels: strLvls, sizes: values }
    const pointColors: Array<string | undefined> = []
    for (const dPt of ser['cx:dataPt'] ?? []) {
      const i = parseInt(dPt?.['@_idx'], 10)
      const c = resolveColorNode(dPt?.['cx:spPr']?.['a:solidFill'], theme)
      if (i >= 0 && i < values.length && c != null) pointColors[i] = c
    }
    if (pointColors.length) model.sunburst.pointColors = pointColors
  }
  if (layoutId !== 'sunburst' && layoutId !== 'treemap') {
    const axes: any[] = space?.['cx:chart']?.['cx:plotArea']?.['cx:axis'] ?? []
    const gap = parseFloat(
      axes.find((a) => a?.['cx:catScaling'])?.['cx:catScaling']?.['@_gapWidth'],
    )
    if (Number.isFinite(gap) && gap >= 0) model.gapWidthPct = gap * 100
    if (ser?.['cx:dataLabels'] !== undefined) model.dataLabels = true
  }
  if (theme) {
    const accents = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']
      .map((k) => theme.colors?.[k])
      .filter((c): c is string => !!c)
    if (accents.length === 6) model.themePalette = accents
  }
  if (holdsMore(xml, model)) model.holdsMore = true
  return model
}
