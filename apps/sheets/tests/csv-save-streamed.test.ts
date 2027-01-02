/**
 * Saving a CSV session that streams (too large for a full load): the
 * "keep this format?" question must come BEFORE the full-load guard —
 * a streamed session never reaches preloadComplete, so guarding first
 * dead-ended plain Save forever with the Save-As-.xlsx escape hatch
 * unreachable.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handleSave, type SaveContext } from '../src/renderer/save-actions'
import {
  createEditJournal,
  recordSetRangeValues,
  recordStructuralOp,
  recordTableAdd,
} from '../src/renderer/edit-journal'

const saveWorkbookEdits = vi.fn()
const writeWorkbookRecovery = vi.fn()
const confirmCsvSave = vi.fn()

beforeEach(() => {
  saveWorkbookEdits.mockReset().mockResolvedValue({ canceled: true })
  writeWorkbookRecovery.mockReset().mockResolvedValue({ ok: true })
  confirmCsvSave.mockReset()
  ;(globalThis as unknown as { window: unknown }).window = {
    desktopApi: { saveWorkbookEdits, writeWorkbookRecovery, confirmCsvSave },
  }
})

// confirmedCsvSaves is remembered per path across handleSave calls, so every
// test uses its own csv path to stay independent.
let serial = 0

function csvCtx(opts: { preloadComplete: boolean }): { ctx: SaveContext; messages: string[] } {
  const journal = createEditJournal()
  recordSetRangeValues(journal, 'sheet-1', { 0: { 0: { v: 'edited' } } })
  const messages: string[] = []
  serial += 1
  return {
    messages,
    ctx: {
      univerRef: { current: null },
      stashViewRestore: () => {},
      lazyWorkbookRef: {
        current: {
          editJournal: journal,
          recalc: {
            timer: null,
            generation: 0,
            failed: false,
            formulaCells: new Map(),
            overlay: new Map(),
          },
          flags: { preloadComplete: opts.preloadComplete },
          file: {
            sessionId: '11111111-1111-4111-8111-111111111111',
            needsSaveAs: false,
            restoredFromRecovery: false,
            csvPath: `/tmp/streamed-${serial}.csv`,
          },
        },
      } as never,
      setMessage: (message: string) => messages.push(message),
      openLazyWorkbook: () => {},
    },
  }
}

describe('handleSave on a streamed CSV session', () => {
  it('asks the format question and routes the xlsx choice to Save As', async () => {
    confirmCsvSave.mockResolvedValue('xlsx')
    const { ctx } = csvCtx({ preloadComplete: false })
    await handleSave(ctx, 'save')
    expect(confirmCsvSave).toHaveBeenCalledTimes(1)
    expect(saveWorkbookEdits).toHaveBeenCalledTimes(1)
    const payload = saveWorkbookEdits.mock.calls[0]![0] as Record<string, unknown>
    expect(payload.mode).toBe('save-as')
  })

  it('keeps CSV unavailable while streaming, without remembering the choice', async () => {
    confirmCsvSave.mockResolvedValue('csv')
    const { ctx, messages } = csvCtx({ preloadComplete: false })
    await handleSave(ctx, 'save')
    expect(saveWorkbookEdits).not.toHaveBeenCalled()
    expect(messages.length).toBe(1)
    // Not remembered: the next Save must offer the choice (and its escape
    // hatch) again instead of silently repeating the message.
    await handleSave(ctx, 'save')
    expect(confirmCsvSave).toHaveBeenCalledTimes(2)
  })

  it.each(['xlsx', 'csv'])(
    'saves nothing when another workbook was opened before the answer %s',
    async (answer) => {
      const { ctx, messages } = csvCtx({ preloadComplete: false })
      const other = csvCtx({ preloadComplete: false }).ctx.lazyWorkbookRef.current
      confirmCsvSave.mockImplementation(async () => {
        ctx.lazyWorkbookRef = { current: other }
        return answer
      })
      await expect(handleSave(ctx, 'save')).resolves.toEqual({ ok: false })
      expect(saveWorkbookEdits).not.toHaveBeenCalled()
      expect(messages).toEqual([])
    },
  )

  it('cancel aborts without saving', async () => {
    confirmCsvSave.mockResolvedValue('cancel')
    const { ctx, messages } = csvCtx({ preloadComplete: false })
    await handleSave(ctx, 'save')
    expect(saveWorkbookEdits).not.toHaveBeenCalled()
    expect(messages.length).toBe(1)
  })

  it('remembers the CSV choice once the workbook is fully loaded', async () => {
    confirmCsvSave.mockResolvedValue('csv')
    const { ctx } = csvCtx({ preloadComplete: true })
    await handleSave(ctx, 'save')
    await handleSave(ctx, 'save')
    expect(confirmCsvSave).toHaveBeenCalledTimes(1)
  })
})

describe('handleSave on a CSV session whose save needs two phases', () => {
  const first = { sessionId: '22222222-2222-4222-8222-222222222222', path: '/tmp/a.xlsx' }
  const closeWorkbook = vi.fn(async () => undefined)

  function twoPhaseCtx(): SaveContext {
    confirmCsvSave.mockResolvedValue('csv')
    closeWorkbook.mockClear()
    Object.assign(window.desktopApi, { closeWorkbook })
    const { ctx } = csvCtx({ preloadComplete: true })
    const state = ctx.lazyWorkbookRef.current!
    Object.assign(state, { showFormulaSheets: new Set() })
    recordStructuralOp(state.editJournal, 'sheet-1', { kind: 'insert-cols', index: 1, count: 1 })
    recordTableAdd(state.editJournal, {
      sheetId: 'sheet-1',
      area: { startRow: 0, startColumn: 0, endRow: 1, endColumn: 0 },
      name: 'Table1',
      columnNames: ['a'],
      bandedRows: true,
    })
    const sheet = {
      getSheetId: () => 'sheet-1',
      getLastRow: () => 0,
      getLastColumn: () => 0,
      getRange: () => ({ getDisplayValues: () => [['edited']], getRawValues: () => [['edited']] }),
      getSheet: () => ({}),
    }
    const workbook = {
      getActiveSheet: () => sheet,
      getSheets: () => [sheet],
      getSheetBySheetId: (id: string) => (id === 'sheet-1' ? sheet : null),
    }
    ctx.univerRef = { current: { univerAPI: { getActiveWorkbook: () => workbook } } } as never
    ctx.openLazyWorkbook = vi.fn(async () => true) as never
    return ctx
  }

  it.each([
    ['sends the CSV text with the held table, so the second phase is accepted', false],
    ['is complete, and its session closed, when another workbook was opened meanwhile', true],
  ])('%s', async (_case, opened) => {
    const ctx = twoPhaseCtx()
    // main's rule for a CSV session: no write without the serialized text
    saveWorkbookEdits.mockImplementation(async (request: { csvContent?: string }) => {
      if (opened && saveWorkbookEdits.mock.calls.length === 2)
        ctx.lazyWorkbookRef = { current: null }
      if (request.csvContent === undefined) throw new Error('missing CSV text')
      return { canceled: false, file: first }
    })

    await expect(handleSave(ctx, 'save')).resolves.toMatchObject({ ok: !opened })
    expect(closeWorkbook.mock.calls).toEqual(opened ? [[first.sessionId]] : [])
    const second = saveWorkbookEdits.mock.calls[1]![0] as Record<string, unknown>
    expect(second.tableAdditions).toHaveLength(1)
    expect(second.csvContent).toBe('edited\r\n')
  })

  it('keeps the session in use when the reopen after a canceled second phase throws', async () => {
    const ctx = twoPhaseCtx()
    saveWorkbookEdits
      .mockResolvedValueOnce({ canceled: false, file: first })
      .mockResolvedValueOnce({ canceled: true })
    // the reopen puts the session in place before it builds the grid
    const reopen = vi.fn(async (file: unknown) => {
      ctx.lazyWorkbookRef = { current: { file } } as never
      throw new Error('the grid could not be built')
    })
    ctx.openLazyWorkbook = reopen as never

    await expect(handleSave(ctx, 'save')).resolves.toEqual({ ok: false })
    expect(reopen).toHaveBeenCalledTimes(1)
    expect(closeWorkbook).not.toHaveBeenCalled()
  })

  it.each([
    ['is canceled', () => Promise.resolve({ canceled: true })],
    ['fails', () => Promise.reject(new Error('disk full'))],
  ])(
    'closes the first phase when another workbook was opened and the second %s',
    async (_case, answer) => {
      const ctx = twoPhaseCtx()
      const other = csvCtx({ preloadComplete: true }).ctx.lazyWorkbookRef.current
      saveWorkbookEdits
        .mockResolvedValueOnce({ canceled: false, file: first })
        .mockImplementationOnce(() => {
          ctx.lazyWorkbookRef = { current: other }
          return answer()
        })

      await expect(handleSave(ctx, 'save')).resolves.toEqual({ ok: false })
      expect(ctx.openLazyWorkbook).not.toHaveBeenCalled()
      expect(closeWorkbook.mock.calls).toEqual([[first.sessionId]])
    },
  )
})
