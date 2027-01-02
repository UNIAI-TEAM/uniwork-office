// A view-only workbook still shows its floating pictures with handles and the Format Picture pane:
// what they ask for must not change the workbook.
import { describe, expect, it } from 'vitest'

import { ICommandService, IUndoRedoService } from '@univerjs/core'

import { createEditJournal, journalSize, recordVisualAdd } from '../src/renderer/edit-journal'
import type { LazyWorkbookState } from '../src/renderer/univer-state'
import { applyShapeEdit, type VisualSyncContext } from '../src/renderer/visual-edit-sync'
import type { WorkbookVisualObject } from '../src/shared/desktop-api'

const anchor = {
  fromRow: 0,
  fromColumn: 0,
  fromRowOffset: 0,
  fromColumnOffset: 0,
  toRow: 4,
  toColumn: 4,
  toRowOffset: 0,
  toColumnOffset: 0,
}
const picture: WorkbookVisualObject = {
  id: 'file-picture-1',
  sheetId: 'sheet-1',
  kind: 'image',
  anchor,
  drawingPath: 'xl/drawings/drawing1.xml',
  drawingIndex: 0,
}

function harness(readOnly: boolean) {
  const editJournal = createEditJournal()
  const messages: string[] = []
  let refreshed = 0
  const state = {
    editJournal,
    file: { readOnly, visuals: [picture] },
  } as unknown as LazyWorkbookState
  const services = new Map<unknown, unknown>([
    [ICommandService, { registerCommand: () => ({ dispose() {} }) }],
    [IUndoRedoService, { pushUndoRedo: () => {} }],
  ])
  const ctx = {
    univerRef: {
      current: {
        univerAPI: { getActiveWorkbook: () => ({ getId: () => 'wb' }) },
        univer: { __getInjector: () => ({ get: (token: unknown) => services.get(token) }) },
      },
    },
    lazyWorkbookRef: { current: state },
    setMessage: (message: string) => messages.push(message),
    refreshLazyVisuals: () => {
      refreshed += 1
    },
    chartSyncRef: { current: { timer: null, dirty: new Map(), pending: new Map() } },
  } as unknown as VisualSyncContext
  return { ctx, editJournal, messages, refreshed: () => refreshed }
}

const resize = { anchor: { ...anchor, toRow: 9, toColumn: 9 } }

describe('a floating picture of a view-only workbook', () => {
  it('is not resized, and is drawn again where it was', () => {
    const view = harness(true)
    applyShapeEdit(view.ctx, picture.id, resize)
    applyShapeEdit(view.ctx, picture.id, { remove: true })
    expect(journalSize(view.editJournal)).toBe(0)
    expect(view.messages).toHaveLength(2)
    expect(view.refreshed()).toBe(2)
  })

  it('a session picture is not resized either', () => {
    const view = harness(true)
    recordVisualAdd(view.editJournal, { ...picture, id: 'added-image-1' })
    applyShapeEdit(view.ctx, 'added-image-1', resize)
    expect(view.editJournal.visualAdds[0]?.anchor).toEqual(anchor)
  })

  it('is resized when the workbook may be edited', () => {
    const view = harness(false)
    applyShapeEdit(view.ctx, picture.id, resize)
    expect(journalSize(view.editJournal)).toBe(1)
  })
})
