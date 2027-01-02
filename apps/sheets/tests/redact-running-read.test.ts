/** What is hidden while a tool reads is hidden in its answer. */
import { describe, expect, it, vi } from 'vitest'

import { NO_REDACTIONS, type RedactionIndex } from '../src/renderer/ai/redact'
import { WITHHELD_UNKNOWN } from '../src/renderer/ai/redact-load'
import { createWorkbookSkill } from '../src/renderer/ai/workbook-skill'
import { getActiveSheetInfo } from '../src/renderer/ai/workbook-readers'
import { indexFor } from '../src/renderer/redact-actions'
import type { SheetsSkillDeps } from '../src/renderer/ai/tools'

const SECRET = 'SECRET-4711'
const SHEETS = [{ id: 's1', name: 'Data' }]
const A3_HIDDEN = indexFor(
  [
    {
      sheetName: 'Data',
      marks: [{ startRow: 2, endRow: 2, startColumn: 0, endColumn: 0, label: 'client' }],
    },
  ],
  SHEETS,
)

/** A workbook whose search waits, and finds A3 unless it was hidden when the search began. */
function workbook(during: (app: { book: object; index: RedactionIndex; edits: number }) => void) {
  const app = { book: {}, index: NO_REDACTIONS as RedactionIndex, edits: 0 }
  const findCells = vi.fn(async () => {
    const hidden = app.index.labelAt('s1', 2, 0) !== null
    await Promise.resolve()
    during(app)
    const match = { sheetId: 's1', sheetName: 'Data', address: 'A3', value: SECRET }
    return { matches: hidden ? [] : [match], truncated: false, incompleteSheets: [] }
  })
  const deps = {
    getActiveSheetInfo: () => ({
      mode: 'demo',
      sheetId: 's1',
      sheetName: 'Data',
      knownAddresses: [],
      sheets: SHEETS,
    }),
    findCells,
    redactions: () => app.index,
    redactionsReady: async () => {},
    readingBasis: () => [app.book, app.index, app.edits],
  } as unknown as SheetsSkillDeps
  const find = () =>
    createWorkbookSkill(deps).executeTool({ id: '1', name: 'find_cells', input: { query: 'S' } })
  return { app, find, findCells }
}

describe('a tool that reads over a wait', () => {
  it('reads again when a cell was hidden meanwhile', async () => {
    const { find, findCells } = workbook((app) => (app.index = A3_HIDDEN))
    expect((await find()).output).not.toContain(SECRET)
    expect(findCells).toHaveBeenCalledTimes(2)
  })

  it('reads again in the workbook that is open now', async () => {
    let opened = false
    const { find, findCells } = workbook((app) => {
      if (!opened) app.book = {}
      opened = true
    })
    expect((await find()).output).toContain(SECRET)
    expect(findCells).toHaveBeenCalledTimes(2)
  })

  it('refuses when it keeps changing, and does not mind edits where nothing is hidden', async () => {
    const busy = workbook((app) => {
      app.index = A3_HIDDEN
      app.edits += 1
    })
    const refused = await busy.find()
    expect(refused).toMatchObject({ isError: true, mutated: false })
    expect(busy.findCells).toHaveBeenCalledTimes(4)
    const open = workbook((app) => (app.edits += 1))
    expect((await open.find()).output).toContain(SECRET)
    expect(open.findCells).toHaveBeenCalledTimes(1)
  })
})

it('a hidden header does not name the selected columns', () => {
  const info = (index: RedactionIndex) =>
    getActiveSheetInfo(
      {
        univerRef: {
          current: {
            univerAPI: {
              getActiveWorkbook: () => ({
                getActiveRange: () => null,
                getActiveSheet: () => null,
                getSheetBySheetId: () => null,
              }),
            },
          },
        },
        lazyWorkbookRef: { current: null },
        adapterRef: {
          current: {
            getSnapshot: () => ({ sheets: SHEETS.map((sheet) => ({ ...sheet, cells: {} })) }),
          },
        },
        redactionIndexRef: { current: index },
      } as never,
      { a1: 'A1:A9', sheetId: 's1', columns: [SECRET] },
    )
  const header = indexFor(
    [
      {
        sheetName: 'Data',
        marks: [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 0, label: 'client' }],
      },
    ],
    SHEETS,
  )
  expect(info(NO_REDACTIONS).selectionColumns).toEqual([SECRET])
  expect(info(header)).not.toHaveProperty('selectionColumns')
  // the marks are not read yet
  expect(info(WITHHELD_UNKNOWN)).not.toHaveProperty('selectionColumns')
})
