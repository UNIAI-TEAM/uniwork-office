import { SaxesParser } from 'saxes'
import { partPathForRels } from './xlsx-sheets'
import { parseRange } from '../domain/cell-address'
import { growPivotDefinition, memberKey, recomputePivotData } from '../domain/pivot-engine'
import { PIVOT_SOURCE_COL_LIMIT, PIVOT_SOURCE_ROW_LIMIT } from '../domain/pivot-layout'
import { relsPathFor, resolveRelTarget, type MutablePackage } from './xlsx-drawing-add'
import {
  buildAxisItemsXml,
  cacheScalarXml,
  readSourceRows,
  resolveSourcePath,
  sharedMemberXml,
} from './xlsx-pivot-add'
import { decodeCellText } from './xlsx-cell-text'
import { PivotParseError, parsePivotDefinition, type PivotLayoutLine } from './xlsx-pivot'
import { appendSlicerCacheMembers } from './xlsx-slicer'

const relNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships'

/** Only internal table/cache links participate in ownership. Unreadable relationships
 * prevent a cache rewrite; Excel can still refresh that cache when the file opens. */
function pivotLinks(xml: string, owner: string) {
  const links = {
    pivotTable: [] as string[],
    pivotCacheDefinition: [] as string[],
    pivotCacheRecords: [] as string[],
  }
  const parser = new SaxesParser({ xmlns: true })
  let depth = 0
  let valid = true
  parser.on('opentag', (tag) => {
    depth++
    if (depth === 1) {
      valid &&= tag.uri === relNamespace && tag.local === 'Relationships'
      return
    }
    if (depth !== 2 || tag.uri !== relNamespace || tag.local !== 'Relationship') {
      valid = false
      return
    }
    const type = tag.attributes.Type?.value
    const target = tag.attributes.Target?.value
    if (!type || !target) {
      valid = false
      return
    }
    if (tag.attributes.TargetMode?.value === 'External') return
    const kind = type.slice(type.lastIndexOf('/') + 1)
    if (kind === 'pivotTable' || kind === 'pivotCacheDefinition' || kind === 'pivotCacheRecords')
      links[kind].push(resolveRelTarget(owner, target))
  })
  parser.on('doctype', () => {
    valid = false
  })
  parser.on('closetag', () => {
    depth--
  })
  try {
    parser.write(xml).close()
  } catch {
    return undefined
  }
  return valid ? links : undefined
}

function dataLines(lines: readonly PivotLayoutLine[]) {
  if (
    lines.at(-1)?.t !== 'grand' ||
    lines.slice(0, -1).some((l) => l.t !== 'data' || l.members[0] == null)
  )
    return null
  return lines.slice(0, -1).map((l) => ({ t: 'data' as const, members: [l.members[0]!] }))
}

// Walk individual tokens instead of a nested repetition over a potentially
// multi-megabyte records document. Unknown markup or metadata is preserved.
function simpleRecordDocument(xml: string, width: number): boolean {
  const start =
    /^\s*(?:<\?xml[^?]*\?>\s*)?<pivotCacheRecords\b(?:\s+(?:xmlns(?::r)?|count)="[^"]*")*\s*>/.exec(
      xml,
    )
  if (!start) return false
  let at = start[0].length
  let cells = -1
  const token = /\s*(<r>|<\/r>|<\/pivotCacheRecords>|<[snbx]\s+v="[^"]*"\s*\/>|<m\s*\/>)/y
  while (at < xml.length) {
    token.lastIndex = at
    const m = token.exec(xml)
    if (!m) return false
    at = token.lastIndex
    if (m[1] === '</pivotCacheRecords>') return cells === -1 && !xml.slice(at).trim()
    if (m[1] === '<r>') {
      if (cells !== -1) return false
      cells = 0
    } else if (m[1] === '</r>') {
      if (cells !== width) return false
      cells = -1
    } else {
      if (cells < 0 || ++cells > width) return false
    }
  }
  return false
}

/** Whether the records already hold the grid's values in these columns, so the
 * types and limits declared for them still fit. Takes a simple record document. */
function columnsUnchanged(
  records: string,
  rows: Awaited<ReturnType<typeof readSourceRows>>,
  columns: readonly number[],
): boolean {
  const stored = records.match(/<r>[\s\S]*?<\/r>/g) ?? []
  return (
    stored.length === rows.length &&
    stored.every((record, i) => {
      const cells = [...record.matchAll(/<([snbxm])(?:\s+v="([^"]*)")?\s*\/>/g)]
      return columns.every((k) => {
        const [, kind, v = ''] = cells[k]!
        const value = rows[i]![k]
        if (kind === 'm') return value === null
        if (kind === 'n') return value === Number(v)
        if (kind === 'b') return value === (v === '1' || v === 'true')
        return kind === 's' && value === decodeCellText(v)
      })
    })
  )
}

interface CacheParts {
  table: string
  records: string
}

/** Resolve ownership once for a Refresh All save. Multiple tables sharing a
 * cache or multiple caches sharing records must not be rewritten independently. */
export async function singleOwnerPivotCaches(
  pkg: MutablePackage,
): Promise<Map<string, CacheParts>> {
  const tables = new Map<string, string[]>()
  const records = new Map<string, string>()
  const counts = new Map<string, number>()
  for (const path of await pkg.paths()) {
    if (!/(?:^|\/)_rels\/[^/]*\.rels$/.test(path)) continue
    const owner = partPathForRels(path)
    const links = pivotLinks(await pkg.readText(path), owner)
    if (!links) return new Map()
    // The workbook registers caches; it is not an additional pivot table.
    if (owner !== 'xl/workbook.xml') {
      for (const ref of links.pivotCacheDefinition) {
        const group = tables.get(ref) ?? []
        group.push(links.pivotCacheDefinition.length === 1 ? owner : '')
        tables.set(ref, group)
      }
    }
    for (const ref of links.pivotCacheRecords) counts.set(ref, (counts.get(ref) ?? 0) + 1)
    if (links.pivotCacheRecords.length === 1) records.set(owner, links.pivotCacheRecords[0]!)
  }
  const result = new Map<string, CacheParts>()
  for (const [cache, path] of records) {
    const owners = tables.get(cache)
    if (
      owners?.length === 1 &&
      owners[0] &&
      counts.get(path) === 1 &&
      /^xl\/pivotCache\/[^/]+\.xml$/.test(path)
    )
      result.set(cache, { table: owners[0], records: path })
  }
  return result
}

/** Reconcile supported one-axis caches with the saved source after the
 * worksheet flush. Unsupported metadata or differing baked values keep
 * the existing refreshOnLoad path without changing the records. */
export async function syncSimplePivotCache(
  pkg: MutablePackage,
  parts: CacheParts,
  cache: string,
  touched: Set<string>,
): Promise<string> {
  const { table: tablePath, records: recordsPath } = parts
  if (!(await pkg.has(recordsPath)) || !(await pkg.has(tablePath))) return cache
  const table = await pkg.readText(tablePath)
  let definition
  try {
    definition = parsePivotDefinition(table, cache)
  } catch (error) {
    if (error instanceof PivotParseError) return cache
    throw error
  }
  const [field] = definition.rowFields
  if (
    field === undefined ||
    field < 0 ||
    definition.rowFields.length !== 1 ||
    definition.colFields.length ||
    definition.pageFields.length ||
    definition.filters.length ||
    definition.unsupported.length ||
    definition.dataFields.length !== 1 ||
    definition.fields.some(
      (f, i) => f.grouping || f.formula || (i !== field && f.sharedItems.length),
    ) ||
    definition.fieldItems[field]?.some((item) => item.hidden || item.x === null) ||
    definition.firstDataCol !== 1 ||
    definition.firstDataRow !== 1 ||
    !dataLines(definition.rowLines)
  )
    return cache
  const rect = /^[A-Z]{1,3}[1-9][0-9]{0,6}:[A-Z]{1,3}[1-9][0-9]{0,6}$/
  if (!rect.test(definition.sourceRef) || !rect.test(definition.outputRef)) return cache
  const sourceArea = parseRange(definition.sourceRef)
  if (
    sourceArea.endRow - sourceArea.startRow + 1 > PIVOT_SOURCE_ROW_LIMIT ||
    sourceArea.endColumn - sourceArea.startColumn + 1 > PIVOT_SOURCE_COL_LIMIT
  )
    return cache
  const area = parseRange(definition.outputRef)
  if (area.endColumn - area.startColumn !== 1 || area.endRow - area.startRow > 20_000) return cache
  const sheetPath = await resolveSourcePath(pkg, definition.sourceSheet)
  const sheetRels = relsPathFor(sheetPath)
  if (
    !(await pkg.has(sheetRels)) ||
    !pivotLinks(await pkg.readText(sheetRels), sheetPath)?.pivotTable.includes(tablePath)
  )
    return cache
  const originalRecords = await pkg.readText(recordsPath)
  // Records with producer-specific attributes, error/date tokens, or children
  // are outside this writer's envelope. Leave the original package intact.
  if (!simpleRecordDocument(originalRecords, definition.fields.length)) return cache
  const source = { sourceSheetName: definition.sourceSheet, sourceArea }
  const grid = await readSourceRows(pkg, source, true, true)
  if (
    !grid.length ||
    grid[0]!.length !== definition.fields.length ||
    grid[0]!.some((v, i) => String(v ?? '').trim() !== definition.fields[i]?.name)
  )
    return cache
  // A value column that declares its types or limits (Excel writes them for
  // every numeric column) would contradict records rebuilt from new values.
  const cacheFields = cache.match(/<cacheField\b[^>]*?(?:\/>|>[\s\S]*?<\/cacheField>)/g) ?? []
  const declared = cacheFields.flatMap((xml, i) =>
    i !== field && /<sharedItems\s+[^\s/>]/.test(xml) ? [i] : [],
  )
  if (declared.length && !columnsUnchanged(originalRecords, grid.slice(1), declared)) return cache
  const growth = growPivotDefinition(definition, grid)
  const next = growth.definition
  const lines = dataLines(next.rowLines)
  if (!lines || next.rowLines.length !== area.endRow - area.startRow) return cache
  const saved = await readSourceRows(pkg, { ...source, sourceArea: area }, true)
  const totals = recomputePivotData(next, grid).data
  if (saved.length !== totals.length + 1 || totals.some((r, i) => r[0] !== saved[i + 1]?.[1]))
    return cache
  const values = next.fields[field]!.sharedItems
  const items = next.fieldItems[field]!
  for (const [i, line] of lines.entries()) {
    const ix = items[line.members[0]!]?.x
    if (
      ix == null ||
      (items[line.members[0]!]!.caption ?? String(values[ix] ?? '')) !==
        String(saved[i + 1]?.[0] ?? '')
    )
      return cache
  }
  const index = new Map(values.map((v, i) => [memberKey(next, field, v), i]))
  if (index.size !== values.length) return cache
  const records: string[] = []
  for (const row of grid.slice(1)) {
    const ix = index.get(memberKey(next, field, row[field]))
    if (ix === undefined) return cache
    records.push(
      '<r>' +
        row.map((v, k) => (k === field ? '<x v="' + ix + '"/>' : cacheScalarXml(v))).join('') +
        '</r>',
    )
  }
  let nextCache = cache
  let nextTable = table
  if (growth.grown) {
    const pf = [...table.matchAll(/<pivotField\b[^>]*?(?:\/>|>[\s\S]*?<\/pivotField>)/g)][
      field
    ]?.[0]
    const cf = [...cache.matchAll(/<cacheField\b[^>]*?(?:\/>|>[\s\S]*?<\/cacheField>)/g)][
      field
    ]?.[0]
    const oldItems = pf?.match(
      /<items count="\d+">(?:\s*<item x="\d+"\s*\/>)*\s*<item t="default"\s*\/>\s*<\/items>/,
    )?.[0]
    const oldShared = cf?.match(
      /<sharedItems(?:\s+(?:count|contains(?:MixedTypes|SemiMixedTypes|String|Number|Blank|Integer))="[^"]*")*\s*>(?:\s*<[snb]\s+v="[^"]*"\s*\/>|\s*<m\s*\/>)*\s*<\/sharedItems>/,
    )?.[0]
    const oldLines = table.match(
      /<rowItems count="\d+">(?:\s*<i(?: t="grand")?>\s*<x(?: v="\d+")?\s*\/>\s*<\/i>)*\s*<\/rowItems>/,
    )?.[0]
    if (!pf || !cf || !oldItems || !oldShared || !oldLines) return cache
    const newItems =
      '<items count="' +
      (items.length + 1) +
      '">' +
      items.map((v) => '<item x="' + v.x + '"/>').join('') +
      '<item t="default"/></items>'
    nextTable = table
      .replace(pf, () => pf.replace(oldItems, () => newItems))
      .replace(oldLines, () => buildAxisItemsXml(lines, 1, 'rowItems'))
    nextCache = cache.replace(cf, () => cf.replace(oldShared, () => sharedMemberXml(values)))
    await appendSlicerCacheMembers(
      pkg,
      cache,
      definition.fields[field]!.name,
      definition.fields[field]!.sharedItems.length,
      values.length,
      touched,
    )
  }
  // Append-only member indices keep existing references meaningful.
  nextCache = nextCache.replace(
    /(<pivotCacheDefinition\b[^>]*?\brecordCount=")\d+"/,
    (_, prefix: string) => prefix + records.length + '"',
  )
  const newRecords =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<pivotCacheRecords xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="' +
    records.length +
    '">' +
    records.join('') +
    '</pivotCacheRecords>'
  if (nextTable !== table) {
    pkg.write(tablePath, nextTable)
    touched.add(tablePath)
  }
  if (newRecords !== originalRecords) {
    pkg.write(recordsPath, newRecords)
    touched.add(recordsPath)
  }
  return nextCache
}
