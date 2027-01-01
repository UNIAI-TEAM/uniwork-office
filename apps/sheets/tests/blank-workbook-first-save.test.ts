// The first save of a blank workbook is the one thing that may carry its AI acknowledgement to a
// file: a save that stayed local, of this very workbook.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createEditJournal } from '../src/renderer/edit-journal'
import { handleSave, type SaveContext } from '../src/renderer/save-actions'

const saveWorkbookEdits = vi.fn()
const onBlankWorkbookSaved = vi.fn()

function ctxFor(file: Record<string, unknown>): SaveContext {
  return {
    univerRef: { current: null },
    stashViewRestore: () => {},
    lazyWorkbookRef: {
      current: {
        editJournal: createEditJournal(),
        recalc: {
          timer: null,
          generation: 0,
          failed: false,
          formulaCells: new Map(),
          overlay: new Map(),
        },
        file: { sessionId: '11111111-1111-4111-8111-111111111111', ...file },
      },
    } as never,
    setMessage: () => {},
    openLazyWorkbook: () => {},
    onBlankWorkbookSaved,
  }
}

const blank = { unsavedNew: true, needsSaveAs: true, readOnly: false }
const written = (file: Record<string, unknown>) => ({
  canceled: false,
  file: { sessionId: '22222222-2222-4222-8222-222222222222', sha256: 'a', ...file },
})

beforeEach(() => {
  saveWorkbookEdits.mockReset()
  onBlankWorkbookSaved.mockReset()
  ;(globalThis as unknown as { window: unknown }).window = { desktopApi: { saveWorkbookEdits } }
})

describe('the word of a blank workbook first save', () => {
  it('names the file the save wrote', async () => {
    saveWorkbookEdits.mockResolvedValue(written({ path: '/w/new.xlsx', needsSaveAs: false }))
    await handleSave(ctxFor(blank), 'save')
    expect(onBlankWorkbookSaved).toHaveBeenCalledWith('/w/new.xlsx')
  })

  it('is not said when the file is a UniWork document: another place', async () => {
    saveWorkbookEdits.mockResolvedValue(
      written({ path: '/w/new.xlsx', needsSaveAs: false, uniworkBound: true }),
    )
    await handleSave(ctxFor(blank), 'save')
    expect(onBlankWorkbookSaved).not.toHaveBeenCalled()
  })

  it('is not said when the Save As was cancelled', async () => {
    saveWorkbookEdits.mockResolvedValue({ canceled: true })
    await handleSave(ctxFor(blank), 'save')
    expect(onBlankWorkbookSaved).not.toHaveBeenCalled()
  })

  it('is not said by the save of a workbook that had a file', async () => {
    saveWorkbookEdits.mockResolvedValue(written({ path: '/w/old.xlsx', needsSaveAs: false }))
    await handleSave(ctxFor({ path: '/w/old.xlsx', restoredFromRecovery: true }), 'save')
    expect(saveWorkbookEdits).toHaveBeenCalled()
    expect(onBlankWorkbookSaved).not.toHaveBeenCalled()
  })

  it('is forgotten as soon as a workbook is opened, and handed to the panel', () => {
    const app = readFileSync(join(__dirname, '../src/renderer/App.tsx'), 'utf8')
    expect(app).toMatch(
      /if \(opts\?\.continueChat\) chatContinuesRef\.current = true\s+else setAiBlankSaved\(null\)/,
    )
    expect(app).toContain('onBlankWorkbookSaved: (path) => setAiBlankSaved({ path })')
    expect(app).toContain('aiBlankSaved={aiBlankSaved}')
    // a web frame is the UniWork document itself, whatever its bridge answers
    expect(app).toContain(
      'aiUniworkBound: uniworkBoundForAi(workbookFile.uniworkBound === true, platform())',
    )
  })
})
