/**
 * A resized file table and row changes on its sheet go into one save request:
 * a second one would resize the table back to where it was before the rows.
 */
import { beforeEach, expect, it, vi } from 'vitest'

import {
  createEditJournal,
  recordStructuralOp,
  recordTableEdit,
  type EditJournal,
} from '../src/renderer/edit-journal'
import { handleSave, type SaveContext } from '../src/renderer/save-actions'

const saveWorkbookEdits = vi.fn()

beforeEach(() => {
  saveWorkbookEdits.mockReset()
  ;(globalThis as unknown as { window: unknown }).window = {
    desktopApi: {
      saveWorkbookEdits,
      writeWorkbookRecovery: vi.fn().mockResolvedValue({ ok: true }),
    },
  }
})

const stateWith = (journal: EditJournal, sessionId: string) => ({
  editJournal: journal,
  recalc: {
    timer: null,
    generation: 0,
    failed: false,
    formulaCells: new Map(),
    overlay: new Map(),
  },
  flags: { preloadComplete: true },
  file: { sessionId, needsSaveAs: false, restoredFromRecovery: false },
})

it('sends a resize and a later inserted row in one request', async () => {
  const journal = createEditJournal()
  const area = { startRow: 0, endRow: 4, startColumn: 0, endColumn: 2 }
  recordTableEdit(journal, { sheetId: 's1', tableName: 'Sales', area })
  recordStructuralOp(journal, 's1', { kind: 'insert-rows', index: 2, count: 1 })
  const reopened = stateWith(createEditJournal(), '22222222-2222-4222-8222-222222222222')
  const current = { current: stateWith(journal, '11111111-1111-4111-8111-111111111111') }
  saveWorkbookEdits.mockResolvedValue({
    canceled: false,
    file: { sessionId: reopened.file.sessionId, path: '/tmp/a.xlsx', sha256: 'b' },
  })
  const ctx: SaveContext = {
    univerRef: { current: null },
    stashViewRestore: () => {},
    lazyWorkbookRef: current as never,
    setMessage: () => {},
    setPendingEdits: vi.fn(),
    openLazyWorkbook: vi.fn(async () => {
      current.current = reopened
      return true
    }),
  }

  await expect(handleSave(ctx, 'save')).resolves.toMatchObject({ ok: true })

  expect(saveWorkbookEdits).toHaveBeenCalledTimes(1)
  expect(saveWorkbookEdits.mock.calls[0]![0]).toMatchObject({
    tableEdits: [{ sheetId: 's1', tableName: 'Sales', resizes: [{ after: 0, area }] }],
  })
})
