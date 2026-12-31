import { readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import {
  workbookFileSchema,
  workbookRangeResultSchema,
  type DesktopApi,
} from '../src/shared/desktop-api'

const { exposed, invoke } = vi.hoisted(() => ({
  exposed: {} as { desktopApi?: DesktopApi },
  invoke: vi.fn(),
}))
vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, api: unknown) => Object.assign(exposed, { [name]: api }),
  },
  ipcRenderer: { invoke, on: vi.fn(), off: vi.fn(), send: vi.fn(), removeListener: vi.fn() },
  webFrame: {},
  webUtils: {},
}))

/**
 * Tripwire for the preload-whitelist field-drop trap: the sidecar wire schema
 * gained a field but the hand-written preload validator never mentions it, so
 * the field silently vanishes between main and renderer. Three regressions
 * shipped this way (the recalc budget fields, sourceXmlBytes, arrayRef).
 *
 * A name appearing in the source is a necessary, not sufficient, condition —
 * but every shipped instance of the trap was a field the preload never named
 * at all, which this catches at unit-test speed.
 */
const preloadSource = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8')

function objectKeys(schema: unknown, path: string, out: Map<string, string>): void {
  const node = schema as {
    shape?: Record<string, unknown>
    element?: unknown
    unwrap?: () => unknown
    _def?: { innerType?: unknown; schema?: unknown }
  }
  if (node.shape) {
    for (const [key, child] of Object.entries(node.shape)) {
      if (!out.has(key)) out.set(key, `${path}.${key}`)
      objectKeys(child, `${path}.${key}`, out)
    }
    return
  }
  if (node.element) {
    objectKeys(node.element, `${path}[]`, out)
    return
  }
  const inner = node._def?.innerType ?? node._def?.schema
  if (inner) objectKeys(inner, path, out)
}

describe('preload whitelist names every sidecar wire field', () => {
  it('covers workbookRangeResultSchema', () => {
    const keys = new Map<string, string>()
    objectKeys(workbookRangeResultSchema, 'rangeResult', keys)
    expect(keys.size).toBeGreaterThan(30)
    const missing = [...keys.entries()]
      .filter(([key]) => !preloadSource.includes(key))
      .map(([, where]) => where)
    expect(missing).toEqual([])
  })

  it('covers the visual objects of workbookFileSchema', () => {
    const keys = new Map<string, string>()
    objectKeys(workbookFileSchema, 'file', keys)
    // Renderer-only fields the sidecar never sends, so the preload rightly
    // does not name them: mediaDataUrl (session previews) and
    // chart.pivotTablePath (the PivotTable a session-added chart was built
    // from; the save resolves it into c:pivotSource, which the file then keeps).
    const rendererOnly = new Set(['mediaDataUrl', 'pivotTablePath'])
    const visualKeys = [...keys.entries()].filter(
      ([key, where]) => where.startsWith('file.visuals[]') && !rendererOnly.has(key),
    )
    expect(visualKeys.length).toBeGreaterThan(20)
    // OLE embeds ride the same visual record; the preload must name them.
    expect(visualKeys.map(([key]) => key)).toContain('progId')
    const missing = visualKeys
      .filter(([key]) => !preloadSource.includes(key))
      .map(([, where]) => where)
    expect(missing).toEqual([])
  })

  it('parseWorkbookFile names every top-level workbookFileSchema field', () => {
    // The whole-source check above is blind to a name that appears elsewhere in
    // the preload (passwordProtected also rides the password-update reply, so
    // parseWorkbookFile dropped it unnoticed): look inside the parser only.
    const start = preloadSource.indexOf('function parseWorkbookFile')
    const body = preloadSource.slice(start, preloadSource.indexOf('function parseRangeRequest'))
    expect(start).toBeGreaterThan(-1)
    const missing = Object.keys(workbookFileSchema.shape).filter(
      (key) => !new RegExp(`\\b${key}\\b`).test(body),
    )
    expect(missing).toEqual([])
  })

  it('hands every field of an opened workbook to the renderer', async () => {
    const file = workbookFileSchema.parse({
      sessionId: '5d4f6f7a-1c2b-4e3d-9a8f-0b1c2d3e4f5a',
      name: 'book.xlsx',
      path: '/tmp/book.xlsx',
      sha256: 'a'.repeat(64),
      fileBytes: 1,
      entryCount: 1,
      sheets: [
        {
          id: 'sheet-1',
          name: 'Sheet1',
          rowCount: 1,
          columnCount: 1,
          columnWidths: [],
          defaultRowHeight: null,
          defaultColumnWidth: null,
          freeze: null,
          hidden: false,
          tabColor: null,
          showGridLines: true,
          tables: [],
          comments: [],
          pivotRanges: [],
        },
      ],
      activeTab: 0,
      fullCalcOnLoad: true,
      styles: [],
      dxfStyles: [],
      visuals: [],
      definedNames: [{ name: 'Total', formula: 'Sheet1!$A$1', sheetIndex: 0 }],
      readOnly: false,
      needsSaveAs: true,
      unsavedNew: true,
      csvPath: '/tmp/book.csv',
      emptyCsv: true,
      restoredFromRecovery: true,
      uniworkBound: true,
      automaticRecoveryDisabled: true,
      passwordProtected: true,
      themeColors: Array.from({ length: 12 }, () => '#000000'),
      themeFonts: { major: 'Aptos Display', minor: 'Aptos', minorEa: 'SimSun' },
      normalFontName: 'Calibri',
      workbookProtection: { lockStructure: true, hasPassword: true },
      date1904: true,
      shortDateFormat: 'yyyy-mm-dd',
    })
    expect(Object.keys(workbookFileSchema.shape).filter((key) => !(key in file))).toEqual([])

    await import('../src/preload/index')
    invoke.mockResolvedValueOnce(file)
    // The preload fills in defaults of a sheet, so compare all but these.
    const sheets = expect.any(Array)
    expect(await exposed.desktopApi?.selectWorkbook()).toEqual({ ...file, sheets })
  })
  const canceled = { canceled: true }
  function saveRequest() {
    const lists = [
      'edits',
      'structuralOps',
      'chartEdits',
      'visualEdits',
      'visualAdditions',
      'tableAdditions',
      'pivotAdditions',
      'sheetOps',
      'sheetOrder',
      'filterStates',
      'hyperlinkEdits',
      'cfStates',
      'dvStates',
      'pageSetupStates',
      'noteStates',
      'pivotCacheRefreshPaths',
      'pivotRefreshUpdates',
      'sheetProtections',
      'formulaValues',
      'protectedRangeStates',
    ]
    return {
      ...Object.fromEntries(lists.map((name) => [name, []])),
      sessionId: '5d4f6f7a-1c2b-4e3d-9a8f-0b1c2d3e4f5a',
      mode: 'save-as',
      definedNamesState: null,
      themeState: null,
      workbookProtectionState: null,
      redactionStates: null,
      slicerState: null,
      externalLinkOps: null,
    }
  }
  it('passes on the names of a workbook, however many', async () => {
    await import('../src/preload/index')
    const names = Array.from({ length: 5_000 }, (_, i) => ({ name: `Item_${i}_x`, formula: 'A1' }))
    const state = { names, preserveNames: names.map(({ name }) => ({ name, sheetIndex: 1 })) }
    const save = (definedNamesState: unknown) =>
      exposed.desktopApi?.saveWorkbookEdits({ ...saveRequest(), definedNamesState } as never)
    invoke.mockResolvedValueOnce(canceled)
    expect(await save(state)).toEqual(canceled)
    const malformed = { names, preserveNames: [{ name: 'Item', sheetIndex: -1 }] }
    await expect(async () => save(malformed)).rejects.toThrow(/defined names/)
  })
})
