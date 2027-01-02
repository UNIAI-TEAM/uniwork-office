/**
 * A change that is made only after a wait belongs to the workbook it was begun in:
 * once another one took its place, there is nothing to change any more.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
import { t } from '../src/renderer/i18n/locale'
import { mergeWorkbooksIntoCurrent } from '../src/renderer/merge-workbooks'
import type { LazyWorkbookState } from '../src/renderer/univer-state'
import {
  handleInsertChart,
  handleInsertPicture,
  handleInsertPictureFile,
  type VisualActionContext,
} from '../src/renderer/visual-actions'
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
  const nothingChanged = (told: string[] = []): void => {
    expect([journalSize(state.editJournal), journalSize(other.editJournal)]).toEqual([0, 0])
    expect(messages, 'no success is told').toEqual(told)
    expect(ctx.setPendingEdits).not.toHaveBeenCalled()
  }
  return { ctx, state, other, lazyWorkbookRef, messages, nothingChanged }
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

describe.each([
  ['read', 'reading'],
  ['decoded', 'decoding'],
] as const)('a picture from the clipboard or dropped, while it is %s', (_name, when) => {
  const active = { sheet: 'sheet-1', row: 2 }
  const during = { reading: () => {}, decoding: () => {} }
  const later = (work: () => void): void => void setTimeout(work)

  beforeEach(() => {
    Object.assign(active, { sheet: 'sheet-1', row: 2 })
    during.reading = during.decoding = () => {}
    vi.stubGlobal(
      'FileReader',
      class {
        result = 'data:image/png;base64,AA=='
        onload = (): void => {}
        readAsDataURL(): void {
          later(() => (during.reading(), this.onload()))
        }
      },
    )
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 64
        naturalHeight = 64
        onload = (): void => {}
        set src(_url: string) {
          later(() => (during.decoding(), this.onload()))
        }
      },
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  const paste = async (
    ctx: object,
    anchor?: { row: number; column: number },
  ): Promise<{ running: Promise<void> | undefined }> => {
    const grid = {
      univerAPI: {
        getActiveWorkbook: () => ({
          getActiveSheet: () => ({ getSheetId: () => active.sheet }),
          getActiveRange: () => ({ getRow: () => active.row, getColumn: () => 1 }),
        }),
      },
    }
    let running: Promise<void> | undefined
    const working = (work: () => Promise<void>) => (running = work())
    handleInsertPictureFile(
      { ...ctx, univerRef: { current: grid }, working } as unknown as VisualActionContext,
      new File(['x'], 'photo.png', { type: 'image/png' }),
      anchor,
    )
    await running
    return { running }
  }

  it('is work that a save and a close wait for', async () => {
    const { ctx, state } = setUp()
    let begun = 0
    during[when] = () => (begun = journalSize(state.editJournal) + 1)
    const { running } = await paste(ctx)
    expect(running).toBeInstanceOf(Promise)
    expect(begun, 'begun before it is in the journal').toBe(1)
    expect(journalSize(state.editJournal)).toBe(1)
  })

  it('is not put into another workbook that was opened', async () => {
    const { ctx, other, lazyWorkbookRef, nothingChanged } = setUp()
    during[when] = () => (lazyWorkbookRef.current = other)
    await paste(ctx)
    nothingChanged([t('appOtherWorkbookNow')])
  })

  /** the dialog for the file stays open until `pick` */
  const dialog = (ctx: object) => {
    const input = { click: () => {}, files: [] as File[], onchange: () => {} }
    vi.stubGlobal('document', { createElement: () => input })
    let running: Promise<void> | undefined
    const working = (work: () => Promise<void>) => (running = work())
    handleInsertPicture({ ...ctx, working } as unknown as VisualActionContext)
    return async (): Promise<void> => {
      input.files = [new File(['x'], 'photo.png', { type: 'image/png' })]
      input.onchange()
      await running
    }
  }

  it('goes into the same workbook when a save put it into a new one', async () => {
    const { ctx, state, other, lazyWorkbookRef, messages } = setUp()
    const same = { ...ctx, workbookLeft: () => () => false }
    const pick = dialog(same)
    lazyWorkbookRef.current = other
    await pick()
    expect(toSaveVisualAdds(other.editJournal)).toMatchObject([
      { sheetId: 'sheet-1', anchor: { fromRow: 0, fromColumn: 0 } },
    ])
    expect(journalSize(state.editJournal)).toBe(0)
    expect(messages).toEqual([t('appPictureInserted')])
  })

  it('goes onto its new sheet, which the save gave another id', async () => {
    const { ctx, state, other, lazyWorkbookRef } = setUp()
    state.file.sheets.length = 0
    state.editJournal.sheets.added.set('sheet-1', { name: 'New' })
    Object.assign(other.file, {
      sheets: [
        { id: 'sheet-7', name: 'Data' },
        { id: 'sheet-8', name: 'New' },
      ],
    })
    const pick = dialog({ ...ctx, workbookLeft: () => () => false })
    lazyWorkbookRef.current = other
    await pick()
    expect(toSaveVisualAdds(other.editJournal)).toMatchObject([{ sheetId: 'sheet-8' }])
  })

  it('goes nowhere when another workbook was opened under the dialog, and says so', async () => {
    const { ctx, other, lazyWorkbookRef, nothingChanged } = setUp()
    let left = false
    const pick = dialog({ ...ctx, workbookLeft: () => () => left })
    lazyWorkbookRef.current = other
    left = true
    await pick()
    nothingChanged([t('appOtherWorkbookNow')])
  })

  it.each([
    ['the cell it was pasted on', undefined, { fromRow: 2, fromColumn: 1 }],
    ['the cell it was dropped on', { row: 7, column: 3 }, { fromRow: 7, fromColumn: 3 }],
  ])('stays on its sheet and %s', async (_case, anchor, place) => {
    const { ctx, state } = setUp()
    during[when] = () => Object.assign(active, { sheet: 'sheet-2', row: 20 })
    await paste(ctx, anchor)
    expect(toSaveVisualAdds(state.editJournal)).toMatchObject([
      { sheetId: 'sheet-1', anchor: place },
    ])
  })
})

it('workbooks picked to be merged are not put into another one that was opened', async () => {
  const { ctx, nothingChanged, messages } = setUp()
  const closeWorkbook = vi.fn(async () => {})
  const working = vi.fn((work: () => Promise<void>) => work())
  Object.assign(window.desktopApi, {
    selectWorkbooksForMerge: async () => [{ sessionId: 'picked', name: 'c.xlsx', sheets: [] }],
    closeWorkbook,
  })
  await mergeWorkbooksIntoCurrent({
    runtime: runtime as never,
    lazyWorkbookRef: ctx.lazyWorkbookRef,
    setMessage: ctx.setMessage,
    left: () => true,
    working,
  })
  expect(working, 'a save waits for the sheets that come one by one').toHaveBeenCalledTimes(1)
  expect(closeWorkbook).toHaveBeenCalledWith('picked')
  expect(messages.at(-1)).toBe(t('appMergeWorkbooksFailed'))
  nothingChanged(messages)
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
