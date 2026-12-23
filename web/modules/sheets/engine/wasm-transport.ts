/**
 * The WASM engine behind the Sheets seam (UNI-1016, GO-D3 = C / CONTRACT C11).
 *
 * `SheetsEngineTransport` over the xlsx-sidecar wasm reactor (./host.ts) reached through an
 * EngineChannel (a module Worker in the frame, ./engine.worker.ts). It also carries what the
 * Electron main process does around the desktop sidecar (apps/sheets/src/main/sheets-main.ts):
 *   - the session map (sheet id -> file sheet name, the session's bytes as the save base),
 *   - `.xls` -> `.xlsx` through `convert_workbook` before the open (the session then needs
 *     Save As, as on the desktop),
 *   - the WorkbookFile the renderer expects (sha256 of the bytes, size, recovery policy),
 *   - pivot definitions (`read_entries` x2 + the gateway's parser),
 *   - save = the gateway planner + `save_archive` (./save-plan.ts), then a session swap onto the
 *     saved bytes (`replaceSession`).
 * Frame-side size gate (C11): after `archive_manifest`, more than MAX_WORKSHEET_XML_BYTES of
 * uncompressed worksheet XML refuses the open with `too_large` (the host opens G3 instead).
 * Recalc fallback stays off on the web (C11) as a UI operation, so `features.recalcFallback` is false;
 * the engine's `recalc_cells` still runs inside a save, so no formula is saved with a stale cached
 * value (./stale-values.ts, ./cached-values.ts).
 * Crash recovery (SH3): a Rust panic aborts the wasm instance and every session in it. The
 * transport keeps each session's last saved bytes, starts a fresh engine and reopens the sessions
 * from those bytes under the same renderer-facing session ids, then tells the host through
 * `onRecovered` (the frame shows a typed notice). The renderer's edit journal lives outside the
 * engine, so unsaved edits are still saved into the reopened session.
 */
import {
  workbookFileSchema,
  workbookFindCellsResultSchema,
  workbookFilterResultSchema,
  workbookFormulaCellsResultSchema,
  workbookMediaResultSchema,
  workbookPivotDefinitionSchema,
  workbookRangeResultSchema,
  workbookRowOutlineResultSchema,
  workbookSlicerStateResultSchema,
  type WorkbookFile,
  type WorkbookSaveRequest,
} from '../../../../apps/sheets/src/shared/desktop-api'
import { allowsAutomaticWorkbookRecovery } from '../../../../apps/sheets/src/main/recovery-policy'
import { queriesFromManifest } from '../../../../packages/xlsx-gateway/src/gateway/xlsx-connections'
import { parsePivotDefinition } from '../../../../packages/xlsx-gateway/src/gateway/xlsx-pivot'
import { decodeOoxmlPart } from '../../../../packages/xlsx-gateway/src/gateway/xlsx-namespace'
import { parseSlicerState } from '../../../../packages/xlsx-gateway/src/gateway/xlsx-slicer'
import type { ArchiveEntry } from '../../../../packages/xlsx-gateway/src/gateway/xlsx-archive-manifest'
import type { EngineChannel, EngineResponse } from './channel'
import { blankWorkbook } from './blank'
import { WORK_DIR } from './host'
// the save planner (the gateway, most of this module's weight) loads on the first save
import type { ArchiveEngine } from './save-plan'
import {
  RECALC_MAX_EDITS,
  RECALC_MAX_FILE_BYTES,
  planRefresh,
  refreshFormulaValues,
} from './cached-values'
import {
  engineCanReplaySave,
  engineFormula,
  engineFormulas,
  formulaShapes,
  oneRowTables,
  KEEP,
  type CachedEntry,
  formulaCellsWithValues,
  savedValuesMayChange,
  worksheetPartsByName,
} from './stale-values'
import type { EngineOpenInput, SheetsEngineTransport } from './transport'

/**
 * Uncompressed xl/worksheets/*.xml above this is refused (hard guard; `open_refused` tells the
 * host). SIZE-F1 raised it from 80 MiB to 512 MiB: BENCH-01 measured the engine running out of
 * memory only at ~1 GiB of worksheet XML (~30 M cells), and 700 MiB opens in 24 s on 2.7 GB.
 */
export const MAX_WORKSHEET_XML_BYTES = 512 * 1024 * 1024

export const TOO_LARGE = 'too_large'

/** the workbook is above the frame's size gate; the host falls back to the G3 editor */
export class SheetsTooLargeError extends Error {
  readonly code = TOO_LARGE
  /** the gate the workbook is above, for the host's explanation */
  readonly limitBytes: number
  constructor(
    readonly worksheetXmlBytes: number,
    limitBytes = MAX_WORKSHEET_XML_BYTES,
  ) {
    super(
      `${TOO_LARGE}: ${Math.round(worksheetXmlBytes / 1048576)} MB of worksheet XML is above the web limit of ` +
        `${Math.round(limitBytes / 1048576)} MB`,
    )
    this.limitBytes = limitBytes
    this.name = 'SheetsTooLargeError'
  }
}

const sidecarOpenResultSchema = workbookFileSchema.omit({ sha256: true, readOnly: true })

interface Session {
  /** engine path of the session's workbook */
  path: string
  /** the last opened or saved bytes: the save base, and what a crashed engine reopens from */
  bytes: Uint8Array
  sheetNames: Map<string, string>
  /** the engine's own id for the session; changes when a crash recovery reopens it */
  engineId: string
  /** the formula engine crashed on this workbook: saves skip the cached-value recalc */
  recalcCrashed?: boolean
  /** the open parameters a recovery repeats */
  locale: string
  shortDateFormat?: string
}

/** an engine crash was recovered: the sessions were reopened from their last saved bytes */
export interface EngineRecovery {
  type: 'engine-recovered'
  /** the command that was running when the engine stopped */
  command: string
  /** sessions that were open, and how many of them came back */
  sessions: number
  reopened: number
}

/** commands that only read a session: safe to run again once the session is back */
const IDEMPOTENT_READS = new Set([
  'read_range',
  'read_formula_cells',
  'find_cells',
  'filter_rows',
  'read_row_outline',
  'read_media',
])

let counter = 0
const uid = () => `${Date.now().toString(36)}-${(++counter).toString(36)}`

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function engineError(response: EngineResponse, operation: string): Error {
  const error = response.error ?? { code: 'internal', message: `${operation} failed` }
  return Object.assign(new Error(error.message), { code: error.code })
}

/** sum of the uncompressed worksheet parts (what the index and the planner materialize) */
export function worksheetXmlBytes(entries: readonly ArchiveEntry[]): number {
  return entries
    .filter((entry) => /^xl\/worksheets\/[^/]+\.xml$/i.test(entry.name))
    .reduce((sum, entry) => sum + entry.uncompressedSize, 0)
}

export interface WasmTransportOptions {
  /** a fresh channel to a fresh engine (called again after the engine crashed) */
  connect: () => EngineChannel
  maxWorksheetXmlBytes?: number
  /** called after a crash, once the open workbooks are reopened in a fresh engine */
  onRecovered?: (recovery: EngineRecovery) => void
}

export function createWasmTransport(options: WasmTransportOptions): SheetsEngineTransport & {
  /** diagnostics: wasm memory and the engine's stderr tail */
  stats(): Promise<{ memoryBytes: number; stderr: string[] }>
} {
  const maxXml = options.maxWorksheetXmlBytes ?? MAX_WORKSHEET_XML_BYTES
  let channel: EngineChannel | null = null
  const sessions = new Map<string, Session>()
  const ch = () => (channel ??= options.connect())

  /** true while `recover` reopens sessions (its own engine calls must not wait on itself) */
  let recovering = false
  /** the one recovery in flight: concurrent calls that hit the same crash share it */
  let recoveryRun: Promise<void> | null = null

  /** one engine command; a renderer-facing `sessionId` is swapped for the engine's own id */
  async function call(command: string, payload: Record<string, unknown>): Promise<unknown> {
    const retry = IDEMPOTENT_READS.has(command)
    for (let attempt = 0; ; attempt += 1) {
      // the recovery's own commands (`nested`) must not wait on the recovery they belong to
      const nested = recovering
      if (recoveryRun && !nested) await recoveryRun
      const sessionId = payload.sessionId
      const engineId =
        typeof sessionId === 'string' ? (sessions.get(sessionId)?.engineId ?? sessionId) : undefined
      const body = engineId === undefined ? payload : { ...payload, sessionId: engineId }
      const requestId = `${command}-${uid()}`
      const line = JSON.stringify({ version: 1, requestId, command, ...body })
      const used = ch()
      let response: EngineResponse
      try {
        response = await used.request(line, requestId)
      } catch (err) {
        if ((err as { code?: string }).code !== 'engine_crashed') throw err
        // a trapped engine lost every session: start a fresh one and reopen them
        if (used === channel) {
          used.dispose()
          channel = null
          if (!nested) {
            recoveryRun = recover(command).finally(() => {
              recoveryRun = null
            })
          }
        }
        if (nested) throw err
        await recoveryRun
        // a read is repeated once against the reopened session; anything else reports the crash
        // (the next call works: the session is back)
        if (retry && attempt === 0 && typeof sessionId === 'string' && sessions.has(sessionId)) {
          continue
        }
        throw err
      }
      if (!response.ok) throw engineError(response, command)
      return response.result
    }
  }

  /** reopen every session of a crashed engine from its last saved bytes, then tell the host */
  async function recover(command: string): Promise<void> {
    const lost = [...sessions]
    recovering = true
    let reopened = 0
    try {
      for (const [id, s] of lost) {
        try {
          await archive.writeFile(s.path, s.bytes)
          const opened = sidecarOpenResultSchema.parse(
            await call('open', {
              path: s.path,
              locale: s.locale,
              ...(s.shortDateFormat ? { shortDateFormat: s.shortDateFormat } : {}),
            }),
          )
          s.engineId = opened.sessionId
          s.sheetNames = new Map(opened.sheets.map((sheet) => [sheet.id, sheet.name]))
          reopened += 1
        } catch {
          // a workbook that cannot come back (or crashes the engine again) is dropped
          sessions.delete(id)
          if (channel === null) break
        }
      }
    } finally {
      recovering = false
    }
    if (channel === null) sessions.clear()
    options.onRecovered?.({ type: 'engine-recovered', command, sessions: lost.length, reopened })
  }

  const archive: ArchiveEngine = {
    manifest: async (path) =>
      ((await call('archive_manifest', { path })) as { entries: ArchiveEntry[] }).entries,
    writeFile: (path, data) =>
      ch().writeFile(
        path,
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
      ),
    readFile: async (path) => new Uint8Array(await ch().readFile(path)),
    // cleanup never starts an engine (after a crash the files are gone with it)
    remove: (path) => channel?.remove(path) ?? Promise.resolve(),
    saveArchive: async (input) =>
      (await call('save_archive', input)) as {
        beforeEntries: ArchiveEntry[]
        afterEntries: ArchiveEntry[]
      },
  }

  function session(sessionId: string): Session {
    const s = sessions.get(sessionId)
    if (!s) throw new Error('Unknown workbook session.')
    return s
  }

  async function open(input: EngineOpenInput): Promise<WorkbookFile> {
    const legacy = /\.xls$/i.test(input.name)
    const ext = /\.xlsm$/i.test(input.name) ? 'xlsm' : 'xlsx'
    const id = uid()
    const path = `${WORK_DIR}/${id}.${ext}`
    let bytes: Uint8Array = new Uint8Array(input.data)
    // an empty document (the host's "new spreadsheet") opens as a blank workbook, as on the desktop
    if (bytes.byteLength === 0 && !legacy) bytes = await blankWorkbook()
    if (legacy) {
      const sourcePath = `${WORK_DIR}/${id}.xls`
      await archive.writeFile(sourcePath, bytes)
      try {
        await call('convert_workbook', { path: sourcePath, targetPath: path })
      } finally {
        await archive.remove(sourcePath).catch(() => {})
      }
      bytes = await archive.readFile(path)
    } else {
      await archive.writeFile(path, bytes)
    }
    try {
      const xml = worksheetXmlBytes(await archive.manifest(path))
      if (xml > maxXml) throw new SheetsTooLargeError(xml, maxXml)
      const opened = sidecarOpenResultSchema.parse(
        await call('open', {
          path,
          locale: input.locale,
          ...(input.shortDateFormat ? { shortDateFormat: input.shortDateFormat } : {}),
        }),
      )
      sessions.set(opened.sessionId, {
        path,
        bytes,
        sheetNames: new Map(opened.sheets.map((sheet) => [sheet.id, sheet.name])),
        engineId: opened.sessionId,
        locale: input.locale,
        ...(input.shortDateFormat ? { shortDateFormat: input.shortDateFormat } : {}),
      })
      return workbookFileSchema.parse({
        ...opened,
        sha256: await sha256Hex(bytes),
        fileBytes: bytes.byteLength,
        readOnly: false,
        needsSaveAs: legacy,
        restoredFromRecovery: false,
        automaticRecoveryDisabled: !allowsAutomaticWorkbookRecovery(opened.sheets),
      })
    } catch (err) {
      await archive.remove(path).catch(() => {})
      throw err
    }
  }

  async function close(sessionId: string): Promise<void> {
    const s = sessions.get(sessionId)
    if (!s) return
    sessions.delete(sessionId)
    try {
      await call('close', { sessionId: s.engineId })
    } finally {
      await archive.remove(s.path).catch(() => {})
    }
  }

  /**
   * The cached values this save may write (stale-values.ts): when the save can change a value the
   * engine's `recalc_cells` evaluates the session's pending edits and EVERY formula cell of the
   * file gets its new result (typed formulas show on reopen before Univer's closure covers them,
   * dependents are never written with their old result). When the engine cannot, the map is empty
   * and the save drops every cached value instead. `undefined`: the save cannot change a value,
   * nothing is touched. Fail-soft: a recalc that cannot run never blocks the save.
   */
  async function cachedValuesFor(
    request: WorkbookSaveRequest,
    s: Session,
    bytesEntrySource: typeof import('./save-plan').bytesEntrySource,
  ): Promise<ReadonlyMap<string, ReadonlyMap<string, CachedEntry>> | undefined> {
    if (!savedValuesMayChange(request)) return undefined
    if (s.recalcCrashed || !engineCanReplaySave(request)) return new Map()
    try {
      return await recalculate(request, s.sheetNames, s.path, s.bytes, bytesEntrySource)
    } catch (err) {
      // IronCalc's strict importer can panic on a workbook from a non-Excel producer, and a panic
      // aborts the wasm instance (no unwinding). `call` already reopened the sessions; the save
      // goes on without any cached value, and this session never asks the formula engine again
      if ((err as { code?: string }).code === 'engine_crashed') s.recalcCrashed = true
      return new Map()
    }
  }

  /** every formula cell of the workbook at `path` with `request`'s edits; empty when the engine cannot */
  async function recalculate(
    request: WorkbookSaveRequest,
    sheetNames: ReadonlyMap<string, string>,
    path: string,
    bytes: Uint8Array,
    bytesEntrySource: typeof import('./save-plan').bytesEntrySource,
  ): Promise<ReadonlyMap<string, ReadonlyMap<string, CachedEntry>>> {
    const { translateSharedFormula } =
      await import('../../../../packages/xlsx-gateway/src/gateway/xlsx-structure')
    const source = bytesEntrySource(bytes, await archive.manifest(path))
    const parts = worksheetPartsByName(
      await source.readText('xl/workbook.xml'),
      await source.readText('xl/_rels/workbook.xml.rels'),
    )
    // the cached value the file holds for each formula: an untouched one is kept when it still stands
    const fileFormulas = new Map<string, ReturnType<typeof formulaCellsWithValues>>()
    const tables = oneRowTables(
      await Promise.all(
        (await source.paths())
          .filter((name) => /^xl\/tables\/[^/]+\.xml$/i.test(name))
          .map((name) => source.readText(name)),
      ),
    )
    const typed = new Set(
      request.edits
        .filter((edit) => edit.formula || edit.writeValue)
        .map((edit) => `${sheetNames.get(edit.sheetId)}!${edit.row}:${edit.column}`),
    )
    const ranged: { sheet: string; row: number; column: number; input: string }[] = []
    // cells the engine cannot be given in the text it needs: they are saved without a value
    const unsent = new Set<string>()
    for (const name of sheetNames.values()) {
      const part = parts.get(name)
      if (part === undefined) return new Map()
      const xml = await source.readText(part)
      fileFormulas.set(name, formulaCellsWithValues(xml))
      for (const { row, column, input } of engineFormulas(xml, tables, translateSharedFormula)) {
        const key = `${name}!${row}:${column}`
        if (typed.has(key)) continue
        if (input === null) unsent.add(key)
        else ranged.push({ sheet: name, row, column, input })
      }
      source.releaseText?.(part)
    }
    const planned = planRefresh(request, sheetNames, bytes.byteLength, fileFormulas)
    if (!planned) return new Map()
    // one recalc takes RECALC_MAX_EDITS: the rewrites past it are left out, the save goes on
    for (const cell of ranged.splice(RECALC_MAX_EDITS - planned.edits.length)) {
      unsent.add(`${cell.sheet}!${cell.row}:${cell.column}`)
    }
    const edits = [
      ...ranged,
      ...planned.edits.map((edit) =>
        edit.input.startsWith('=') ? { ...edit, input: engineFormula(edit.input, tables) } : edit,
      ),
    ]
    const cells: Parameters<typeof refreshFormulaValues>[1][number][] = []
    for (const reads of planned.batches) {
      const result = (await call('recalc_cells', { path, edits, reads })) as {
        cells: typeof cells
      }
      cells.push(...result.cells)
    }
    // by worksheet part; a value the renderer sent for a cell wins (it comes later)
    const keep = new Map<string, Map<string, CachedEntry>>()
    const partOf = new Map<string, string>()
    for (const [id, name] of sheetNames) {
      const part = parts.get(name)!
      partOf.set(id, part)
      keep.set(part, new Map())
    }
    // With a cell left out the engine holds a wrong result for it, so a new error in an untouched
    // formula may only come from there: neither gets a value.
    const refreshed = refreshFormulaValues(planned, cells, sheetNames).filter((value) => {
      if (unsent.size === 0) return true
      const key = `${sheetNames.get(value.sheetId)}!${value.row}:${value.column}`
      const isError = typeof value.value === 'object' && value.value !== null
      return !unsent.has(key) && (typed.has(key) || !isError)
    })
    for (const value of [...refreshed, ...request.formulaValues]) {
      const part = partOf.get(value.sheetId)
      if (part !== undefined) keep.get(part)!.set(`${value.row}:${value.column}`, value.value)
    }
    return keep
  }

  /**
   * A save the engine could not replay (rows or columns moved...) went out without cached values;
   * here the engine calculates the saved file itself. Excel does that on open, but the grid shows a
   * formula it cannot run (`Table[Column]`) by its cached value only, so it would come back blank.
   * Null: nothing to add, the file as saved stands.
   */
  async function withCalculatedValues(
    request: WorkbookSaveRequest,
    s: Session,
    saved: Uint8Array,
  ): Promise<{ data: Uint8Array; plan: { touchedEntries: readonly string[] } } | null> {
    if (s.recalcCrashed || saved.byteLength > RECALC_MAX_FILE_BYTES) return null
    const { bytesEntrySource, writeCachedValues } = await import('./save-plan')
    const path = `${WORK_DIR}/${uid()}.xlsx`
    const unedited: WorkbookSaveRequest = {
      ...request,
      edits: [],
      structuralOps: [],
      sheetOps: [],
      bulkConstantFills: [],
      pivotAdditions: [],
      pivotRefreshUpdates: [],
      pivotCacheRefreshPaths: [],
      definedNamesState: null,
      formulaValues: [],
    }
    const calculate = async (at: string, bytes: Uint8Array) => {
      const source = bytesEntrySource(bytes, await archive.manifest(at))
      const parts = worksheetPartsByName(
        await source.readText('xl/workbook.xml'),
        await source.readText('xl/_rels/workbook.xml.rels'),
      )
      const sheets = [...parts].filter(([, part]) => part.startsWith('xl/worksheets/'))
      const names = new Map(sheets.map(([name]) => [name, name]))
      const values = await recalculate(unedited, names, at, bytes, bytesEntrySource)
      const shapes = new Map<string, Map<string, string>>()
      const known = new Map<string, Set<string>>()
      for (const [, part] of sheets) {
        const xml = await source.readText(part)
        shapes.set(part, formulaShapes(xml))
        const held = formulaCellsWithValues(xml).filter((cell) => cell.original !== undefined)
        known.set(part, new Set(held.map(({ row, column }) => `${row}:${column}`)))
      }
      return { values, shapes, known }
    }
    try {
      // Where the engine disagrees with the results the opened file holds, it cannot run that
      // formula right (`COUNTIF(A5,1)`): the like of it stays without a value.
      const before = await calculate(s.path, s.bytes)
      if (before.values.size === 0) return null
      const wrong = new Set<string>()
      for (const [part, cells] of before.values) {
        for (const [cell, value] of cells) {
          if (value === KEEP || !before.known.get(part)?.has(cell)) continue
          const shape = before.shapes.get(part)?.get(cell)
          if (shape !== undefined) wrong.add(shape)
        }
      }
      await archive.writeFile(path, saved)
      const after = await calculate(path, saved)
      const cachedValues = new Map(
        [...after.values].map(([part, cells]) => [
          part,
          new Map(
            [...cells].filter(([cell]) => !wrong.has(after.shapes.get(part)?.get(cell) ?? '')),
          ),
        ]),
      )
      if (![...cachedValues.values()].some((cells) => cells.size > 0)) return null
      return await writeCachedValues({
        engine: archive,
        sourcePath: path,
        sourceBytes: saved,
        workDir: `${WORK_DIR}/save-${uid()}`,
        cachedValues,
      })
    } catch (err) {
      if ((err as { code?: string }).code === 'engine_crashed') s.recalcCrashed = true
      return null
    } finally {
      await archive.remove(path).catch(() => {})
    }
  }

  return {
    kind: 'wasm',
    // C11: open/read/formulas/media/pivot/save/.xls convert on; recalc fallback stays hidden
    features: Object.freeze({ xlsImport: true, pivotRefresh: true, recalcFallback: false }),
    open,
    async readRange(request) {
      session(request.sessionId)
      return workbookRangeResultSchema.parse(await call('read_range', request))
    },
    async readFormulaCells(request) {
      session(request.sessionId)
      return workbookFormulaCellsResultSchema.parse(await call('read_formula_cells', request))
    },
    async filterRows(request) {
      session(request.sessionId)
      return workbookFilterResultSchema.parse(await call('filter_rows', request))
    },
    async findCells(request) {
      session(request.sessionId)
      return workbookFindCellsResultSchema.parse(await call('find_cells', request))
    },
    async readRowOutline(request) {
      session(request.sessionId)
      return workbookRowOutlineResultSchema.parse(await call('read_row_outline', request))
    },
    async readMedia(request) {
      session(request.sessionId)
      return workbookMediaResultSchema.parse(await call('read_media', request))
    },
    async readWorkbookQueries(request) {
      const s = session(request.sessionId)
      const manifest = await archive.manifest(s.path)
      const { bytesEntrySource } = await import('./save-plan')
      const source = bytesEntrySource(s.bytes, manifest)
      return queriesFromManifest(manifest, (path) => source.readText(path))
    },
    async readPivotDefinition(request) {
      const s = session(request.sessionId)
      const outputDir = `${WORK_DIR}/pivot-${uid()}`
      const extracted = (await call('read_entries', {
        path: s.path,
        entries: [request.path, request.cachePath],
        outputDir,
      })) as { entries: { name: string; path: string }[] }
      const text = async (name: string) => {
        const entry = extracted.entries.find((e) => e.name === name)
        if (!entry) throw new Error(`Workbook is missing ${name}.`)
        const bytes = await archive.readFile(entry.path)
        await archive.remove(entry.path).catch(() => {})
        return decodeOoxmlPart(bytes)
      }
      const [pivotXml, cacheXml] = [await text(request.path), await text(request.cachePath)]
      return workbookPivotDefinitionSchema.parse(parsePivotDefinition(pivotXml, cacheXml))
    },
    async readSlicerState(request) {
      const s = session(request.sessionId)
      const manifest = await archive.manifest(s.path)
      const names = manifest.map((entry) => entry.name)
      const hasSlicerParts = names.some((name) =>
        /^xl\/(?:slicers|timelines)\/[^/]+\.xml$/.test(name),
      )
      if (!hasSlicerParts) return []
      const wanted = names.filter(
        (name) =>
          name === 'xl/workbook.xml' ||
          name === 'xl/_rels/workbook.xml.rels' ||
          /^xl\/(?:slicers|timelines|slicerCaches|timelineCaches|pivotTables)\/[^/]+\.xml$/.test(
            name,
          ) ||
          /^xl\/pivotCache\/pivotCacheDefinition\d*\.xml$/.test(name) ||
          /^xl\/worksheets\/(?:_rels\/)?[^/]+\.xml(?:\.rels)?$/.test(name),
      )
      const outputDir = `${WORK_DIR}/slicer-${uid()}`
      await archive.writeFile(`${outputDir}/.dir`, new Uint8Array())
      const extracted = (await call('read_entries', {
        path: s.path,
        entries: wanted,
        outputDir,
      })) as { entries: { name: string; path: string }[] }
      const texts = new Map<string, string>()
      for (const [index, entry] of extracted.entries.entries()) {
        const name = entry.name ?? wanted[index]
        if (name === undefined || !entry.path) continue
        const bytes = await archive.readFile(entry.path)
        await archive.remove(entry.path).catch(() => {})
        texts.set(name, decodeOoxmlPart(bytes))
      }
      await archive.remove(`${outputDir}/.dir`).catch(() => {})
      return workbookSlicerStateResultSchema.parse(
        await parseSlicerState({
          paths: async () => names,
          readText: async (path) => {
            const text = texts.get(path)
            if (text === undefined) throw new Error(`Workbook is missing ${path}.`)
            return text
          },
        }),
      )
    },
    recalc: () => Promise.reject(new Error('recalculation fallback is not available on the web')),
    async serialize(request) {
      const s = session(request.sessionId)
      const { resolveSaveRequest, saveWorkbookBytes, bytesEntrySource } =
        await import('./save-plan')
      const cachedValues = await cachedValuesFor(request, s, bytesEntrySource)
      const saved = await saveWorkbookBytes({
        engine: archive,
        sourcePath: s.path,
        sourceBytes: s.bytes,
        workDir: `${WORK_DIR}/save-${uid()}`,
        save: resolveSaveRequest(s.sheetNames, request),
        ...(cachedValues ? { cachedValues } : {}),
      })
      const calculated =
        cachedValues?.size === 0 ? await withCalculatedValues(request, s, saved.data) : null
      const { data } = calculated ?? saved
      return {
        data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
        touchedEntries: [
          ...new Set([...saved.plan.touchedEntries, ...(calculated?.plan.touchedEntries ?? [])]),
        ],
      }
    },
    async replaceSession(input) {
      await close(input.sessionId)
      return open(input)
    },
    close,
    stats: () => ch().stats(),
    dispose() {
      channel?.dispose()
      channel = null
      sessions.clear()
    },
  }
}
