import { readFileSync } from 'node:fs'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import { buildPivotLayout } from '@genoffice/xlsx-gateway/domain/pivot-layout'
import {
  PIVOT_AGGREGATIONS,
  PIVOT_SHOW_DATA_AS,
} from '@genoffice/xlsx-gateway/domain/pivot-value-modes'

const bridge = vi.hoisted(() => ({
  api: undefined as Record<string, (...args: unknown[]) => Promise<unknown>> | undefined,
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, value: unknown) => {
      if (name === 'desktopApi') bridge.api = value as typeof bridge.api
    },
  },
  ipcRenderer: {
    invoke: async () => ({ canceled: true }),
    on: () => undefined,
    send: () => undefined,
    removeListener: () => undefined,
  },
  webUtils: { getPathForFile: () => '' },
}))
vi.mock('@genoffice/electron-utils/drop-open', () => ({ installDropOpenBridge: () => undefined }))

/**
 * The preload validates new pivot value fields with a hand-kept list of
 * aggregations and Show Values As modes. A mode the engine and the wire schema
 * accept but this list misses throws 'Invalid workbook pivot addition.' on save.
 */
const preloadSource = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8')

function listed(name: string): string[] {
  const match = new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(preloadSource)
  expect(match, name).not.toBeNull()
  return [...match![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!)
}

describe('preload pivot value-field allowlists', () => {
  it('accept every aggregation the pivot engine can save', () => {
    expect(listed('PIVOT_AGGREGATION_NAMES').sort()).toEqual([...PIVOT_AGGREGATIONS].sort())
  })

  it('accept every Show Values As mode the pivot engine can save', () => {
    expect(listed('PIVOT_SHOW_DATA_AS_NAMES').sort()).toEqual([...PIVOT_SHOW_DATA_AS].sort())
  })
})

describe('preload save of a new pivot with a calculated field', () => {
  beforeAll(async () => {
    await import('../src/preload/index')
  })

  function save(values: unknown[]) {
    const { definition } = buildPivotLayout(
      [
        ['Region', 'Amount', 'Units'],
        ['East', 10, 2],
        ['West', 20, 4],
      ],
      {
        rowFields: ['Region'],
        values: [{ field: 'Profit', agg: 'sum', formula: 'Amount-Units' }],
      },
    )
    const area = { startRow: 0, startColumn: 0, endRow: 2, endColumn: 2 }
    return bridge.api!.saveWorkbookEdits!({
      sessionId: '3f2b8c1e-5d4a-4e6b-9a7c-1b2d3e4f5a6b',
      mode: 'save',
      edits: [],
      structuralOps: [],
      chartEdits: [],
      visualEdits: [],
      visualAdditions: [],
      tableAdditions: [],
      pivotAdditions: [
        {
          sheetId: 'sheet-1',
          sourceSheetId: 'sheet-1',
          sourceArea: area,
          location: { startRow: 0, startColumn: 5, endRow: 3, endColumn: 6 },
          name: 'PivotTable1',
          ...definition,
          values: values.length > 0 ? values : definition.values,
        },
      ],
      sheetOps: [],
      sheetOrder: [],
      filterStates: [],
      hyperlinkEdits: [],
      cfStates: [],
      dvStates: [],
      pageSetupStates: [],
      noteStates: [],
      pivotCacheRefreshPaths: [],
      pivotRefreshUpdates: [],
      sheetProtections: [],
      definedNamesState: null,
      themeState: null,
      workbookProtectionState: null,
      protectedRangeStates: [],
      redactionStates: [],
    })
  }

  it('lets the calculated value through, and still refuses a value without a source field', async () => {
    await expect(save([])).resolves.toMatchObject({ canceled: true })
    await expect(save([{ fieldIndex: -1, agg: 'sum' }])).rejects.toThrow(/pivot addition/)
  })
})
