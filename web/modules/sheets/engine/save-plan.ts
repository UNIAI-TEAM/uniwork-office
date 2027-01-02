/**
 * Save in the Sheets frame (UNI-1016): the renderer's WorkbookSaveRequest -> new xlsx bytes.
 *
 * Mirrors the desktop pipeline with the same gateway code:
 *   - Apps and frames use the same pure sheet-id translator from apps/sheets/src/shared.
 *   - `saveWorkbookBytes` is packages/xlsx-gateway/src/gateway/xlsx-package-io.ts
 *     `saveWorkbookViaSidecar` with the session's bytes in memory instead of a snapshot file: the
 *     gateway planner (planCellEditsToXlsx) reads parts through a lazy JSZip entry source, the
 *     engine's `archive_manifest` / `save_archive` stream-copy every untouched part, and the same
 *     manifest checks (unchanged base, only declared parts changed) guard the result.
 */
import JSZip from 'jszip'
import type {
  EntrySource,
  MutationPlan,
} from '../../../../packages/xlsx-gateway/src/gateway/xlsx-gateway'
import { planCellEditsToXlsx } from '../../../../packages/xlsx-gateway/src/gateway/xlsx-gateway'
import {
  assertManifestPreserved,
  manifestsEqual,
  type ArchiveEntry,
} from '../../../../packages/xlsx-gateway/src/gateway/xlsx-archive-manifest'
import { decodeOoxmlPart } from '../../../../packages/xlsx-gateway/src/gateway/xlsx-namespace'
import {
  crcLookup,
  savesSameCells,
  withRedactionNote,
} from '../../../../packages/xlsx-gateway/src/gateway/xlsx-redaction-note'
import { MAX_PATCH_ENTRY_BYTES } from '../../../../packages/xlsx-gateway/src/shared/edit-schemas'
import { rewriteFormulaCachedValues, type CachedEntry } from './stale-values'

export { resolveSaveRequest } from '../../../../apps/sheets/src/shared/resolve-save-request'
import type { resolveSaveRequest } from '../../../../apps/sheets/src/shared/resolve-save-request'

/** the engine operations a save needs (implemented by ./wasm-transport.ts over its channel) */
export interface ArchiveEngine {
  manifest(path: string): Promise<ArchiveEntry[]>
  writeFile(path: string, data: Uint8Array): Promise<void>
  readFile(path: string): Promise<Uint8Array>
  remove(path: string): Promise<void>
  saveArchive(input: {
    sourcePath: string
    targetPath: string
    replacements: { name: string; contentPath: string }[]
    removals: string[]
    additions: { name: string; contentPath: string }[]
  }): Promise<{ beforeEntries: ArchiveEntry[]; afterEntries: ArchiveEntry[] }>
}

/** parts read straight from the session's bytes (lazy: only what the planner asks for) */
export function bytesEntrySource(
  bytes: Uint8Array,
  manifest: readonly ArchiveEntry[],
): EntrySource {
  const byName = new Map(manifest.map((entry) => [entry.name, entry]))
  let zip: Promise<JSZip> | null = null
  const cache = new Map<string, string>()
  const load = () => (zip ??= JSZip.loadAsync(bytes, { checkCRC32: false }))
  return {
    paths: async () => manifest.map((entry) => entry.name),
    has: async (path) => byName.has(path),
    canPatch: async (path) => (byName.get(path)?.uncompressedSize ?? 0) <= MAX_PATCH_ENTRY_BYTES,
    containsText: async (path, needle) => {
      const file = (await load()).file(path)
      return file ? decodeOoxmlPart(await file.async('uint8array')).includes(needle) : false
    },
    releaseText: (path) => {
      cache.delete(path)
    },
    readText: async (path) => {
      const cached = cache.get(path)
      if (cached !== undefined) return cached
      if (!byName.has(path)) throw new Error(`Workbook is missing ${path}.`)
      const file = (await load()).file(path)
      if (!file) throw new Error(`Workbook is missing ${path}.`)
      const text = decodeOoxmlPart(await file.async('uint8array'))
      cache.set(path, text)
      return text
    },
  }
}

const textEncoder = new TextEncoder()

/**
 * The plan with every worksheet part's formula cells holding exactly `keep` (the part as the plan
 * wrote it, else as in the source). Only parts that change are added to the plan, so the engine
 * stream-copies the rest. The gateway writes cached values only into worksheets it already edits;
 * a dependent on another sheet is reached here.
 */
async function rewriteCachedValues(
  plan: MutationPlan,
  source: EntrySource,
  keep: ReadonlyMap<string, ReadonlyMap<string, CachedEntry>>,
): Promise<MutationPlan> {
  const isSheet = (path: string) => /^xl\/worksheets\/[^/]+\.xml$/i.test(path)
  const rewrite = (path: string, xml: string) => {
    const values = keep.get(path)
    return rewriteFormulaCachedValues(
      xml,
      values && ((row, column) => values.get(`${row}:${column}`)),
    )
  }
  const replaced = new Map(plan.replaced)
  const added = new Map(plan.added)
  const touched = new Set(plan.touchedEntries)
  const removed = new Set(plan.removedEntries)
  // a sheet added this session (a duplicate copies the source part, cached values included)
  for (const [path, xml] of plan.added) if (isSheet(path)) added.set(path, rewrite(path, xml))
  for (const path of await source.paths()) {
    if (!isSheet(path) || removed.has(path)) continue
    const before = replaced.get(path) ?? (await source.readText(path))
    const after = rewrite(path, before)
    if (after === before) continue
    replaced.set(path, after)
    touched.add(path)
  }
  return { ...plan, replaced, added, touchedEntries: [...touched] }
}

/** xlsx-package-io.ts saveWorkbookViaSidecar over the in-memory engine */
export async function saveWorkbookBytes(input: {
  engine: ArchiveEngine
  /** engine path of the session's workbook (the save base) */
  sourcePath: string
  /** the same bytes, for the planner's reads */
  sourceBytes: Uint8Array
  /** a scratch directory under /tmp for this save */
  workDir: string
  save: ReturnType<typeof resolveSaveRequest>
  /**
   * stale-values.ts: the ONLY cached values the saved file may carry. Every formula cell of every
   * worksheet part gets its entry (worksheet part path -> "row:column", 0-based) or loses its `<v>`;
   * KEEP leaves the cell as the file has it. An empty map is the sweep. Absent: cached values stay as they are.
   */
  cachedValues?: ReadonlyMap<string, ReadonlyMap<string, CachedEntry>>
}): Promise<{ data: Uint8Array; plan: MutationPlan }> {
  const { engine, sourcePath, workDir, save } = input
  const manifest = await engine.manifest(sourcePath)
  const a = save.args
  const source = bytesEntrySource(input.sourceBytes, manifest)
  const planned = await planCellEditsToXlsx(
    source,
    save.edits,
    a.structuralOps,
    a.chartEdits,
    a.sheetPlan,
    a.filterStates,
    a.hyperlinkEdits,
    a.cfStates,
    a.dvStates,
    a.sheetProtections,
    a.definedNamesState,
    a.visualAdditions,
    a.pageSetupStates,
    a.noteStates,
    a.tableAdditions,
    a.pivotAdditions,
    a.pivotCacheRefreshPaths,
    a.pivotRefreshUpdates,
    a.visualEdits,
    a.sparklineAdditions,
    a.formulaValues,
    a.themeState,
    a.workbookProtectionState,
    a.protectedRangeStates,
    a.bulkConstantFills,
    a.tabColorStates,
    a.tableEdits,
    a.cellImageAdditions,
    a.redactionStates,
    a.slicerState,
    a.externalLinkOps,
    a.cellImageRemovals,
  )
  const plan = input.cachedValues
    ? await rewriteCachedValues(planned, source, input.cachedValues)
    : planned
  const noted = await withRedactionNote(
    plan,
    { ...source, crcOf: crcLookup(manifest) },
    savesSameCells(a.structuralOps, a.sheetPlan),
  )
  return { data: await writePlan(engine, sourcePath, workDir, manifest, noted), plan: noted }
}

/** the workbook at `sourcePath` with only its formula cells' cached values replaced by `cachedValues` */
export async function writeCachedValues(input: {
  engine: ArchiveEngine
  sourcePath: string
  sourceBytes: Uint8Array
  workDir: string
  cachedValues: ReadonlyMap<string, ReadonlyMap<string, CachedEntry>>
}): Promise<{ data: Uint8Array; plan: MutationPlan }> {
  const { engine, sourcePath, workDir } = input
  const manifest = await engine.manifest(sourcePath)
  const untouched: MutationPlan = {
    replaced: new Map(),
    added: new Map(),
    addedBinary: new Map(),
    removedEntries: [],
    addedEntries: [],
    touchedEntries: [],
  }
  const source = bytesEntrySource(input.sourceBytes, manifest)
  const plan = await rewriteCachedValues(untouched, source, input.cachedValues)
  const noted = await withRedactionNote(
    plan,
    { ...source, crcOf: crcLookup(manifest) },
    savesSameCells(),
  )
  return { data: await writePlan(engine, sourcePath, workDir, manifest, noted), plan: noted }
}

async function writePlan(
  engine: ArchiveEngine,
  sourcePath: string,
  workDir: string,
  manifest: Awaited<ReturnType<ArchiveEngine['manifest']>>,
  plan: MutationPlan,
): Promise<Uint8Array> {
  const written: string[] = []
  const write = async (prefix: string, contents: ReadonlyMap<string, string | Uint8Array>) => {
    const out: { name: string; contentPath: string }[] = []
    let index = 0
    for (const [name, content] of contents) {
      const contentPath = `${workDir}/${prefix}-${index++}.bin`
      await engine.writeFile(
        contentPath,
        typeof content === 'string' ? textEncoder.encode(content) : content,
      )
      written.push(contentPath)
      out.push({ name, contentPath })
    }
    return out
  }
  const targetPath = `${workDir}/saved.xlsx`
  try {
    // the engine creates parent directories only on writeFile: a save with nothing to write
    // (Save As or a restored draft's write-back without edits) still needs workDir to exist
    const marker = `${workDir}/.dir`
    await engine.writeFile(marker, new Uint8Array())
    written.push(marker)
    const replacements = await write('replace', plan.replaced)
    const additions = [
      ...(await write('add', plan.added)),
      ...(await write('add-bin', plan.addedBinary)),
    ]
    const result = await engine.saveArchive({
      sourcePath,
      targetPath,
      replacements,
      removals: [...plan.removedEntries],
      additions,
    })
    if (!manifestsEqual(manifest, result.beforeEntries)) {
      throw new Error('The workbook changed while saving — aborted.')
    }
    assertManifestPreserved(plan, result.beforeEntries, result.afterEntries)
    return await engine.readFile(targetPath)
  } finally {
    for (const path of [...written, targetPath]) await engine.remove(path).catch(() => {})
  }
}
