import {
  filterRowVisibility,
  rowsFromFilterMask,
} from '@genoffice/xlsx-gateway/shared/filter-row-mask'
/**
 * The main process parses every save through workbookSaveRequestSchema, so its
 * "at least one edit" refine must exempt explicit Save As — a clean workbook
 * saved to a new path is a valid request with nothing to apply.
 */
import { describe, expect, it } from 'vitest'
import { workbookSaveRequestSchema } from '../src/shared/desktop-api'

function emptyRequest(mode: 'save' | 'save-as') {
  return {
    sessionId: '5d4f6f7a-1c2b-4e3d-9a8f-0b1c2d3e4f5a',
    mode,
    edits: [],
    structuralOps: [],
    chartEdits: [],
    visualEdits: [],
    visualAdditions: [],
    tableAdditions: [],
    pivotAdditions: [],
    sheetOps: [],
    sheetOrder: [],
    filterStates: [],
    hyperlinkEdits: [],
    cfStates: [],
    dvStates: [],
    pageSetupStates: [],
    noteStates: [],
    formulaValues: [],
    pivotCacheRefreshPaths: [],
    pivotRefreshUpdates: [],
    sheetProtections: [],
    sparklineAdditions: [],
    definedNamesState: null,
  }
}

describe('workbookSaveRequestSchema', () => {
  it('accepts an empty save-as request', () => {
    expect(() => workbookSaveRequestSchema.parse(emptyRequest('save-as'))).not.toThrow()
  })

  it('still rejects an empty ordinary save', () => {
    expect(() => workbookSaveRequestSchema.parse(emptyRequest('save'))).toThrow(/at least one edit/)
  })

  it('accepts changed names in a workbook with thousands of them', () => {
    const names = Array.from({ length: 5_000 }, (_, i) => ({
      name: `Item_${i}_x`,
      formula: `Data!$A$${i + 1}`,
    }))
    const preserveNames = names.map(({ name }) => ({ name, sheetIndex: 1 }))
    expect(() =>
      workbookSaveRequestSchema.parse({
        ...emptyRequest('save'),
        definedNamesState: { names, preserveNames },
      }),
    ).not.toThrow()
  })

  it('accepts a save that deletes the rows of a filter, however many blocks they are', () => {
    const structuralOps = Array.from({ length: 3_000 }, (_, block) => ({
      sheetId: 'sheet-1',
      kind: 'remove-rows',
      index: 5_999 - 2 * block,
      count: 1,
    }))
    expect(() =>
      workbookSaveRequestSchema.parse({ ...emptyRequest('save'), structuralOps }),
    ).not.toThrow()
  })

  it('accepts a save whose edits arrive via a chunked transfer', () => {
    const request = {
      ...emptyRequest('save'),
      editsTransferId: '0f9e8d7c-6b5a-4c3d-8e2f-1a0b9c8d7e6f',
    }
    expect(() => workbookSaveRequestSchema.parse(request)).not.toThrow()
  })
})

describe('dense worksheet filter visibility', () => {
  const range = { startRow: 6, endRow: 100_010, startColumn: 0, endColumn: 2 }
  const rows = Array.from({ length: 100_003 }, (_, i) => range.endRow - i)
  const filter = { range, columns: [{ colId: 0, values: ['Keep'] }] }
  const dense = {
    sheetId: 'sheet1',
    filter,
    visibilityRange: range,
    ...filterRowVisibility(rows, range),
  }

  it('keeps ordinary lists intact and packs a long list relative to its header', () => {
    expect(filterRowVisibility([8, 18], range)).toEqual({ hiddenRows: [8, 18] })
    expect(dense.hiddenRows).toEqual([])
    expect(dense.hiddenRowMask).toHaveLength(Math.ceil((range.endRow - range.startRow) / 32))
    const saved = workbookSaveRequestSchema.parse({
      ...emptyRequest('save'),
      filterStates: [dense],
    })
    expect([...rowsFromFilterMask(saved.filterStates[0]!.hiddenRowMask!, range.startRow)]).toEqual(
      [...rows].reverse(),
    )
  })

  it('still rejects an oversized list, mixed formats, wrong word counts and nonzero padding', () => {
    for (const state of [
      { ...dense, hiddenRowMask: undefined, hiddenRows: rows },
      { ...dense, hiddenRows: [8] },
      { ...dense, hiddenRowMask: [0] },
      { ...dense, hiddenRowMask: [...dense.hiddenRowMask!.slice(0, -1), 0xffff_ffff] },
      { ...dense, filter: null },
    ]) {
      expect(
        workbookSaveRequestSchema.safeParse({ ...emptyRequest('save'), filterStates: [state] })
          .success,
      ).toBe(false)
    }
  })

  it('caps total mask storage in a save at one physical sheet of bits', () => {
    const states = Array.from({ length: 11 }, (_, i) => ({ ...dense, sheetId: String(i) }))
    expect(
      workbookSaveRequestSchema.safeParse({ ...emptyRequest('save'), filterStates: states })
        .success,
    ).toBe(false)
  })
})
