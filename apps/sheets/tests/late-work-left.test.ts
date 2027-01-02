/**
 * A change that is made only after a wait belongs to the workbook it was begun in:
 * once another one took its place, there is nothing to change any more.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const read = vi.hoisted(() => ({ during: () => {} }))
vi.mock('../src/renderer/univer-sync', async (original) => ({
  ...(await original<object>()),
  readChartGridValues: async () => {
    read.during()
    return [
      ['Region', 'Sales'],
      ['North', 1],
      ['South', 2],
    ]
  },
  queueVisualInstall: () => {},
  pushVisualUndo: () => {},
}))
const pictures = vi.hoisted(() => ({ during: () => {} }))

import { createEditJournal, journalSize, toSaveVisualAdds } from '../src/renderer/edit-journal'
import type { LazyWorkbookState } from '../src/renderer/univer-state'
import { handleInsertChart, type VisualActionContext } from '../src/renderer/visual-actions'
import {
  handleVisualCommand,
  type VisualArrangeContext,
} from '../src/renderer/visual-arrange-actions'

const book = (): LazyWorkbookState =>
  ({
    editJournal: createEditJournal(),
    file: {
      sessionId: 's',
      sheets: [{ id: 'sheet-1', name: 'Data' }],
      visuals: [
        {
          id: 'picture-1',
          sheetId: 'sheet-1',
          kind: 'image',
          mediaType: 'image/png',
          drawingPath: 'xl/drawings/drawing1.xml',
          drawingIndex: 0,
          anchor: { fromRow: 0, fromColumn: 0 },
        },
      ],
    },
  }) as unknown as LazyWorkbookState

const clearContent = vi.fn()
const sheet = {
  getSheetId: () => 'sheet-1',
  getSheetName: () => 'Data',
  getRange: () => ({ clearContent }),
}
const runtime = {
  univerAPI: {
    getActiveWorkbook: () => ({
      getActiveSheet: () => sheet,
      getSheetBySheetId: () => sheet,
      getActiveRange: () => ({
        getRow: () => 0,
        getColumn: () => 0,
        getWidth: () => 2,
        getHeight: () => 3,
      }),
    }),
  },
}

function setUp() {
  const state = book()
  const other = book()
  const lazyWorkbookRef = { current: state }
  const messages: string[] = []
  const ctx = {
    univerRef: { current: runtime },
    lazyWorkbookRef,
    setMessage: (text: string) => void messages.push(text),
    setPendingEdits: vi.fn(),
    refreshLazyVisuals: () => {},
    refreshCellImages: () => {},
  }
  const nothingChanged = (): void => {
    expect([journalSize(state.editJournal), journalSize(other.editJournal)]).toEqual([0, 0])
    expect(messages, 'no success is told').toEqual([])
    expect(ctx.setPendingEdits).not.toHaveBeenCalled()
  }
  return { ctx, state, other, lazyWorkbookRef, nothingChanged }
}

beforeEach(() => {
  read.during = pictures.during = () => {}
  clearContent.mockClear()
  ;(globalThis as unknown as { window: unknown }).window = {
    desktopApi: {
      readWorkbookMedia: async () => {
        pictures.during()
        return { mediaType: 'image/png', base64: 'AA==' }
      },
    },
  }
})

describe('a chart', () => {
  const insert = (ctx: object) => handleInsertChart(ctx as VisualActionContext, 'column')

  it('is put into the workbook it was asked for in', async () => {
    const { ctx, state } = setUp()
    await insert(ctx)
    expect(toSaveVisualAdds(state.editJournal)).toHaveLength(1)
  })

  it('is refused once another workbook is open', async () => {
    const { ctx, other, lazyWorkbookRef, nothingChanged } = setUp()
    read.during = () => (lazyWorkbookRef.current = other)
    await insert(ctx)
    nothingChanged()
  })
})

describe('a picture put into its cell', () => {
  const embed = async (ctx: object): Promise<void> => {
    let running: Promise<void> | undefined
    const working = (work: () => Promise<void>) => (running = work())
    handleVisualCommand(
      { ...ctx, working } as unknown as VisualArrangeContext,
      'visual:embed-in-cell',
      'picture-1',
    )
    // what a save waits for
    expect(running).toBeInstanceOf(Promise)
    await running
  }

  it('is refused once another workbook is open', async () => {
    const { ctx, other, lazyWorkbookRef, nothingChanged } = setUp()
    pictures.during = () => (lazyWorkbookRef.current = other)
    await embed(ctx)
    nothingChanged()
    expect(clearContent).not.toHaveBeenCalled()
  })

  it('is done in the workbook it was asked for in', async () => {
    const { ctx, state } = setUp()
    await embed(ctx)
    expect(journalSize(state.editJournal)).toBeGreaterThan(0)
  })
})
