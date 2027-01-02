// @vitest-environment jsdom
// UNI-3062: a picture Mind makes or finds during a turn ends up in the workbook. The real turn,
// Mind port, tool, plan, apply, undo stack and xlsx save; only the server, the download and the
// decoder stand in.
import {
  ICommandService,
  IUniverInstanceService,
  LocaleType,
  LogLevel,
  Univer,
} from '@univerjs/core'
import { FUniver } from '@univerjs/core/lib/facade'
import { UniverRenderEnginePlugin } from '@univerjs/engine-render'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createImageUrlRegistry,
  IMAGE_URL_REFUSAL,
  MindTurn,
  type MindReview,
} from '@genoffice/agent-core'
import { InMemoryWorkbookAdapter } from '@genoffice/xlsx-gateway/domain/in-memory-workbook'
import {
  assembleWithJsZip,
  createBufferEntrySource,
  planCellEditsToXlsx,
} from '@genoffice/xlsx-gateway/gateway/xlsx-gateway'

import {
  clientTools,
  done,
  FakeMindServer,
  runFrame,
} from '../../../packages/agent-core/tests/mind-fake-server'
import {
  asMindCall,
  MAX_MIND_PICTURE_BYTES,
  MIND_PICTURE_REFUSAL,
} from '../src/renderer/ai/mind-pictures'
import { createSheetsMindPort } from '../src/renderer/ai/mind-port'
import { previewCall } from '../src/renderer/ai/mind-preview'
import { executeWorkbookTool, type SheetsSkillDeps } from '../src/renderer/ai/tools'
import {
  createEditJournal,
  toSaveCellImageAdds,
  toSaveVisualAdds,
} from '../src/renderer/edit-journal'
import { t } from '../src/renderer/i18n/locale'
import { applyChangePlan, type OpExecutorContext } from '../src/renderer/op-executor'
import type { PivotActionContext } from '../src/renderer/pivot-actions'
import { proposeOperations, type PlanContext } from '../src/renderer/plan-operations'
import { UNPROTECTED_SHEET } from '../src/renderer/sheet-protection'
import { undoStackItems } from '../src/renderer/undo-carry'
import {
  installJournalSuppressionUndoFilter,
  type LazyWorkbookState,
  type UniverRuntime,
} from '../src/renderer/univer-state'
import type { VisualActionContext } from '../src/renderer/visual-actions'
import { buildStructureFixture } from './fixture-builder'

const UNIT_ID = 'mind-pictures-unit'
const SHEET_ID = 'mind-pictures-sheet'
const SHEET_NAME = 'Data'

const PICTURE_ID = '01KABCDEFGHJKMNPQRSTVWXYZ0'
const ADDRESS = `mind-image:${PICTURE_ID}`
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const FOUND = 'https://img.example/found.png'

class StandInImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 320
  naturalHeight = 160
  set src(_url: string) {
    queueMicrotask(() => this.onload?.())
  }
}

const fetchImage = vi.fn(async (_url: string) => ({ base64: PNG, mime: 'image/png' }))
const cleanups: (() => void)[] = []

beforeEach(() => {
  vi.stubGlobal('Image', StandInImage)
  fetchImage.mockClear()
  ;(window as unknown as { desktopApi: unknown }).desktopApi = { fetchImage }
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  delete (window as unknown as { desktopApi?: unknown }).desktopApi
  vi.unstubAllGlobals()
})

function bootWorkbook() {
  installJournalSuppressionUndoFilter()
  const univer = new Univer({
    logLevel: LogLevel.SILENT,
    locale: LocaleType.EN_US,
    locales: { [LocaleType.EN_US]: {} },
  })
  univer.registerPlugin(UniverRenderEnginePlugin)
  univer.registerPlugin(UniverSheetsPlugin)
  const univerAPI = FUniver.newAPI(univer)
  univerAPI.createWorkbook({
    id: UNIT_ID,
    name: 'book.xlsx',
    sheetOrder: [SHEET_ID],
    sheets: { [SHEET_ID]: { id: SHEET_ID, name: SHEET_NAME, rowCount: 100, columnCount: 26 } },
  })
  const injector = univer.__getInjector()
  injector.get(IUniverInstanceService).focusUnit(UNIT_ID)
  injector.get(ICommandService)
  const workbook = univerAPI.getActiveWorkbook()!
  const worksheet = workbook.getActiveSheet()!
  const runtime = { univer, univerAPI } as unknown as UniverRuntime

  const state = {
    file: {
      sessionId: 'mind-pictures-session',
      path: '/tmp/book.xlsx',
      name: 'book.xlsx',
      styles: [],
      definedNames: [],
      visuals: [],
      sheets: [
        {
          id: SHEET_ID,
          name: SHEET_NAME,
          rowCount: 10,
          columnCount: 7,
          tables: [],
          pivotTables: [],
          pivotRanges: [],
          sparklines: [],
          comments: [],
          columnWidths: [],
        },
      ],
    },
    generation: 1,
    loadedRanges: new Map([[SHEET_ID, { startRow: 0, endRow: 99, startColumn: 0, endColumn: 25 }]]),
    streamAliases: new Map(),
    loadingKeys: new Map(),
    retryTimers: new Map(),
    appliedMerges: new Map(),
    appliedRowKeys: new Map(),
    measuredWrapRows: new Map(),
    rowColStyleKeys: new Map(),
    appliedCfSheets: new Set([SHEET_ID]),
    appliedFilterSheets: new Set([SHEET_ID]),
    appliedDvSheets: new Set([SHEET_ID]),
    decorationsPendingSheets: new Set(),
    sheetProtections: new Map([[SHEET_ID, UNPROTECTED_SHEET]]),
    sheetPageBreaks: new Map([[SHEET_ID, { rowBreaks: [], colBreaks: [] }]]),
    sheetFilePageSetups: new Map(),
    sheetProtectedRanges: new Map([[SHEET_ID, []]]),
    uninstalledDefinedNames: new Set(),
    hyperlinkTargets: new Map(),
    frozenStripKeys: new Map(),
    filterOrigins: new Map(),
    restoredFilterSpans: new Map(),
    showFormulaSheets: new Set(),
    formulaMode: true,
    editJournal: createEditJournal(),
    flags: { preloadComplete: true, preloadRunning: false },
    closure: { status: 'idle', pinned: new Map() },
    formulaText: new Map(),
    formulaTextTruncated: new Set(),
    sharedFormulaGroups: new Map(),
    cachedFormulaValues: new Map(),
    pivotDefinitions: new Map(),
    hiddenFileRows: new Map(),
    hiddenRowsCoveredThrough: new Map(),
    outline: new Map(),
    recalc: {
      timer: null,
      generation: 0,
      failures: 0,
      engineOverBudget: false,
      formulaCells: new Map(),
      overlay: new Map(),
      follow: new Map(),
      running: false,
      lastRunAt: 0,
    },
  } as unknown as LazyWorkbookState

  const lazyWorkbookRef = { current: state as LazyWorkbookState | null }
  const timer = { current: null as ReturnType<typeof setTimeout> | null }
  const visualContext = {
    univerRef: { current: runtime },
    lazyWorkbookRef,
    visualDisposablesRef: { current: [] },
    visualInstallTimerRef: timer,
    chartEditRef: { current: () => {} },
    shapeEditRef: { current: () => {} },
    setMessage: () => {},
    setPendingEdits: () => {},
    refreshLazyVisuals: () => {},
    refreshCellImages: () => {},
  } as unknown as VisualActionContext
  const execCtx: OpExecutorContext = {
    runtime,
    workbook,
    state,
    lazyWorkbookRef,
    sparklineDisposablesRef: { current: [] },
    sparklineTimerRef: { current: null },
    shapeEditRef: { current: () => {} },
    chartEditRef: { current: () => {} },
    setMessage: () => {},
    setPendingEdits: () => {},
    visualContext: () => visualContext,
    pivotContext: () => ({}) as PivotActionContext,
    queueChartDataSync: () => {},
  }
  cleanups.push(() => {
    lazyWorkbookRef.current = null
    if (timer.current) clearTimeout(timer.current)
    univer.dispose()
  })
  return { runtime, univerAPI, worksheet, state, execCtx, lazyWorkbookRef }
}

/** Mind's port over the real tool, with the allow list the app composes the tools with */
function mindOver(book: ReturnType<typeof bootWorkbook>) {
  const planContext = (apply: PlanContext['autoApplySafePlan']): PlanContext => ({
    adapterRef: { current: new InMemoryWorkbookAdapter({ revision: 0, sheets: [] }) },
    univerRef: { current: book.runtime },
    lazyWorkbookRef: book.lazyWorkbookRef,
    lazyPreviewRef: { current: null },
    setPreview: () => {},
    autoApplySafePlan: apply,
  })
  const deps = {
    getActiveSheetInfo: () => ({
      mode: 'lazy',
      sheetId: SHEET_ID,
      sheetName: SHEET_NAME,
      knownAddresses: [],
      sheets: [{ id: SHEET_ID, name: SHEET_NAME }],
    }),
    readCells: () => ({}),
    isUniworkBound: () => true,
    getAttachments: () => [],
    imageUrls: createImageUrlRegistry({ enforce: () => true }),
    proposeOperations: (operations, summary) =>
      proposeOperations(
        planContext((plan) => applyChangePlan(plan, book.execCtx)),
        operations,
        summary,
      ),
  } as unknown as SheetsSkillDeps
  const skill = {
    id: 'sheets',
    systemPrompt: '',
    tools: [{ name: 'propose_operations', description: '', inputSchema: { type: 'object' } }],
    executeTool: (call: Parameters<typeof executeWorkbookTool>[0]) =>
      executeWorkbookTool(call, deps),
  }
  const port = createSheetsMindPort(skill, () => ({
    undoSteps: () => undoStackItems(book.runtime),
    undo: async (steps) => {
      for (let step = 0; step < steps; step += 1) await book.univerAPI.undo()
    },
    ready: async () => {},
    runStarted: () => {},
    runEnded: () => {},
    preview: (call) =>
      previewCall(
        call,
        {
          ...deps,
          proposeOperations: (operations, summary) =>
            proposeOperations(
              planContext(async () => ({ ok: false, reason: 'preview' })),
              operations,
              summary,
            ),
        },
        t,
      ),
    revision: () => 'r',
    wrote: () => {},
  }))
  return { port, deps, skill }
}

const addImage = (path: string, placement?: 'inCell') => ({
  summary: 'Chèn ảnh',
  operations: [
    {
      op: 'add_image',
      sheetId: SHEET_ID,
      path,
      anchorCell: 'B2',
      ...(placement ? { placement } : {}),
    },
  ],
})

/** one turn in which the server asks for one picture at `path` */
async function askMind(
  book: ReturnType<typeof bootWorkbook>,
  path: string,
  options: {
    placement?: 'inCell' | undefined
    card?: boolean
    mime?: string
    data?: string
  } = {},
) {
  const call = {
    id: 'a',
    name: 'propose_operations',
    input: addImage(path, options.placement),
    needs_person: options.card ?? false,
  }
  const server = new FakeMindServer(
    [{ frames: [runFrame(1), clientTools(2, 1, [call])] }],
    [{ frames: [runFrame(1), done(2, 'Xong')] }],
  )
  server.picture = { mime: options.mime ?? 'image/png', data: options.data ?? PNG }
  const { port } = mindOver(book)
  const cards: MindReview[] = []
  const turn = new MindTurn({
    routes: server,
    editor: port,
    locale: () => 'vi',
    events: {
      onReview: async (review: MindReview) => {
        cards.push(review)
        return true
      },
    },
  })
  await turn.send('Chèn một bức ảnh')
  return { server, cards, port, result: server.sent[0]?.results[0]?.content ?? '' }
}

const picturesIn = (book: ReturnType<typeof bootWorkbook>): number =>
  toSaveVisualAdds(book.state.editJournal).filter((add) => add.image).length +
  toSaveCellImageAdds(book.state.editJournal).length

/** the file as a save would write it now */
async function savedFile(book: ReturnType<typeof bootWorkbook>) {
  const source = await buildStructureFixture()
  const journal = book.state.editJournal
  const plan = await planCellEditsToXlsx(
    await createBufferEntrySource(source),
    [],
    [],
    [],
    undefined,
    [],
    [],
    [],
    [],
    [],
    null,
    toSaveVisualAdds(journal).map(({ sheetId: _sheetId, ...add }) => ({
      ...add,
      sheetName: SHEET_NAME,
    })),
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    [],
    null,
    null,
    [],
    [],
    [],
    [],
    toSaveCellImageAdds(journal).map(({ sheetId: _sheetId, ...add }) => ({
      ...add,
      sheetName: SHEET_NAME,
    })),
  )
  const zip = await JSZip.loadAsync((await assembleWithJsZip(source, plan)).buffer)
  const parts = Object.values(zip.files).filter((f) => !f.dir)
  const media = await Promise.all(
    parts.filter((f) => f.name.startsWith('xl/media/')).map((f) => f.async('base64')),
  )
  const xml = await Promise.all(
    parts.filter((f) => /\.(xml|rels|vml)$/.test(f.name)).map((f) => f.async('string')),
  )
  return { media, xml: xml.join('\n') }
}

describe('a picture in a Mind turn on Excel', () => {
  it.each([undefined, 'inCell' as const])(
    'a generated picture ends up in the document, one Ctrl+Z takes it out, and the saved file holds the picture and no mind-image: address (placement %s)',
    async (placement) => {
      const book = bootWorkbook()
      book.worksheet.getRange('B2').setValue('giữ lại')

      const { server, result } = await askMind(book, ADDRESS, { placement })

      expect(server.pictures).toEqual([PICTURE_ID])
      expect(result).toMatch(/^Auto-applied 1 change/)
      expect(JSON.stringify(server.sent)).not.toContain('data:image')
      expect(JSON.stringify(server.sent)).not.toContain(PNG.slice(0, 24))
      expect(fetchImage).not.toHaveBeenCalled()
      expect(picturesIn(book)).toBe(1)
      const saved = await savedFile(book)
      expect(saved.media).toEqual([PNG])
      expect(saved.xml).not.toContain('mind-image:')
      expect(saved.xml).not.toContain('data:image')

      // Ctrl+Z is the workbook's own undo
      await book.univerAPI.undo()
      expect(picturesIn(book)).toBe(0)
      expect(book.worksheet.getRange('B2').getValue()).toBe('giữ lại')
      expect((await savedFile(book)).media).toEqual([])
    },
  )

  it('is put on the card without its bytes, and goes in on the press', async () => {
    const book = bootWorkbook()
    const { cards, result } = await askMind(book, ADDRESS, { card: true })

    expect(cards).toHaveLength(1)
    const card = JSON.stringify(cards[0])
    expect(card).toContain('picture-')
    expect(card).not.toContain(PNG.slice(-24))
    expect(result).toMatch(/^Auto-applied 1 change/)
    expect(picturesIn(book)).toBe(1)
  })

  it('goes in when it was found on the web: the window holds no list of addresses', async () => {
    const book = bootWorkbook()
    const { result } = await askMind(book, FOUND)

    expect(result).toMatch(/^Auto-applied 1 change/)
    expect(fetchImage).toHaveBeenCalledWith(FOUND)
    expect((await savedFile(book)).media).toEqual([PNG])
  })
})

describe('the limits of a picture in a Mind turn on Excel', () => {
  it.each([
    ['not a picture', `data:text/html;base64,${PNG}`],
    ['an SVG', `data:image/svg+xml;base64,${PNG}`],
    ['not base64', 'data:image/png,%89PNG.png'],
    ['too big', `data:image/png;base64,${'A'.repeat((MAX_MIND_PICTURE_BYTES / 3) * 4 + 8)}`],
  ])('takes no data: address that is %s', async (_why, path) => {
    const book = bootWorkbook()
    const { result } = await askMind(book, path)

    expect(result).toBe(`Error: ${MIND_PICTURE_REFUSAL}`)
    expect(picturesIn(book)).toBe(0)
    expect(fetchImage).not.toHaveBeenCalled()
  })

  it('redraws a generated WebP as PNG, which a workbook can hold', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => {},
    } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      `data:image/png;base64,${PNG}`,
    )
    const book = bootWorkbook()
    const { result } = await askMind(book, ADDRESS, {
      mime: 'image/webp',
      data: btoa('RIFF0000WEBP'),
    })

    expect(result).toMatch(/^Auto-applied 1 change/)
    expect((await savedFile(book)).media).toEqual([PNG])
    vi.restoreAllMocks()
  })
})

describe('the earlier panel keeps its rule', () => {
  const ask = async (path: string) => {
    const book = bootWorkbook()
    const { skill } = mindOver(book)
    const execution = await skill.executeTool({
      id: 'old',
      name: 'propose_operations',
      input: addImage(path),
    })
    expect(picturesIn(book)).toBe(0)
    expect(fetchImage).not.toHaveBeenCalled()
    return execution.output
  }

  it.each([FOUND, `data:image/png;base64,${PNG}`])(
    'refuses an address no search of its run returned (%s)',
    async (path) => {
      expect(await ask(path)).toContain(IMAGE_URL_REFUSAL)
    },
  )

  it('cannot reach a picture a Mind turn holds, by its name', async () => {
    const held = asMindCall({
      id: 'a',
      name: 'propose_operations',
      input: addImage(`data:image/png;base64,${PNG}`),
    })!
    const [op] = held.input.operations as { path: string }[]

    expect(op!.path).toMatch(/^mind-picture:\/picture-\d+\.png$/)
    expect(await ask(op!.path)).toContain(IMAGE_URL_REFUSAL)
  })
})
