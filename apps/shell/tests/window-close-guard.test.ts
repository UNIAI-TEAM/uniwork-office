import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The shell window's unsaved-changes guard
 * (src/main/window-close-guard.ts): the clean fast path, the per-app prompt
 * walk, the in-flight debounce and its release. The handler under test is the
 * real one — it takes the window and the tab manager as arguments, so it runs
 * without Electron; only the six app-mains that own the prompts are faked.
 */

const docsQueryDirty = vi.fn(() => Promise.resolve(false))
const requestDocsClose = vi.fn(() => Promise.resolve(true))
const requestSheetsClose = vi.fn(() => Promise.resolve(true))
const resetSheetsShuttingDown = vi.fn()
const sheetsEditVersion = vi.fn((_wcId: number) => 0)
const keepSheetsWork = vi.fn((_ids: number[]) => undefined)
const requestSlidesClose = vi.fn(() => Promise.resolve(true))
const requestPdfClose = vi.fn(() => Promise.resolve(true))
const requestMarkdownClose = vi.fn(() => Promise.resolve(true))
const requestHtmlClose = vi.fn(() => Promise.resolve(true))

vi.mock('../../docs/src/main/docs-main', () => ({
  docsQueryDirty: (...args: unknown[]) => docsQueryDirty(...(args as [])),
  requestDocsClose: (...args: unknown[]) => requestDocsClose(...(args as [])),
}))

vi.mock('../../sheets/src/main/sheets-main', () => ({
  requestSheetsClose: (...args: unknown[]) => requestSheetsClose(...(args as [])),
  sheetsEditVersion: (wcId: number) => sheetsEditVersion(wcId),
  keepSheetsWork: (ids: number[]) => keepSheetsWork(ids),
  resetSheetsShuttingDown: (...args: unknown[]) => resetSheetsShuttingDown(...(args as [])),
}))

vi.mock('../../slides/src/main/slides-main', () => ({
  requestSlidesClose: (...args: unknown[]) => requestSlidesClose(...(args as [])),
}))

vi.mock('../../pdf/src/main/pdf-main', () => ({
  requestPdfClose: (...args: unknown[]) => requestPdfClose(...(args as [])),
}))

vi.mock('../../markdown/src/main/markdown-main', () => ({
  requestMarkdownClose: (...args: unknown[]) => requestMarkdownClose(...(args as [])),
}))

vi.mock('../../html/src/main/html-main', () => ({
  requestHtmlClose: (...args: unknown[]) => requestHtmlClose(...(args as [])),
}))

const mayLeaveMindRun = vi.fn((_wc: unknown, _win: unknown) => Promise.resolve(true))
vi.mock('../src/main/mind-run-close', () => ({
  mayLeaveMindRun: (wc: unknown, win: unknown) => mayLeaveMindRun(wc, win),
}))

const requestNoteClose = vi.fn(() => Promise.resolve(true))
/** how many times a page reported typed work, by webContents id */
const noteEdits = vi.fn((_wcId: number) => 0)
const keepNotes = vi.fn((_wcIds: number[]) => {})

vi.mock('../src/main/uninote/view', () => ({
  requestNoteClose: (...args: unknown[]) => requestNoteClose(...(args as [])),
  noteEdits: (wcId: number) => noteEdits(wcId),
  keepNotes: (wcIds: number[]) => keepNotes(wcIds),
}))

import { setUniworkCloseGuard } from '../src/main/uniwork-docs/close-guard'

interface TabStub {
  id: string
  webContents: { id: number }
}

/**
 * The three members the guard uses off a BrowserWindow, with Electron's close
 * contract intact: a close request is cancelled only by preventDefault, and
 * the programmatic win.close() re-enters the same handler.
 */
class FakeWindow {
  destroyed = false
  closeCalls = 0
  handlers = new Map<string, (...args: never[]) => void>()

  on = (event: string, fn: (...args: never[]) => void): void => {
    this.handlers.set(event, fn)
  }

  isDestroyed = (): boolean => this.destroyed

  close = (): void => {
    this.closeCalls += 1
    this.requestClose()
  }

  destroy = (): void => {
    this.destroyed = true
  }

  /** one close request (⌘Q, the red button, a program): true when cancelled */
  requestClose = (): boolean => {
    let prevented = false
    const event = {
      preventDefault: (): void => {
        prevented = true
      },
    }
    this.handlers.get('close')?.(event as never)
    if (!prevented) this.destroy()
    return prevented
  }
}

it('holds a retry while the original close answer is pending even if the dirty list empties', async () => {
  const dirty = { sheets: [{ id: 'one', webContents: { id: 1 } }] }
  const win = new FakeWindow()
  let answer!: (yes: boolean) => void
  requestSheetsClose.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve
      }),
  )
  install(win as never, fakeManager(dirty) as never)
  expect(win.requestClose()).toBe(true)
  dirty.sheets.length = 0
  expect(win.requestClose()).toBe(true)
  answer(false)
  await flush()
  expect(win.destroyed).toBe(false)
})

it('asks for a document that became dirty during the prompts, and Cancel there keeps the window', async () => {
  const dirty = { sheets: [{ id: 'one', webContents: { id: 1 } }] }
  const win = new FakeWindow()
  requestSheetsClose
    .mockImplementationOnce(async () => {
      // the first one was saved
      dirty.sheets.splice(0, 1, { id: 'two', webContents: { id: 2 } })
      return true
    })
    .mockResolvedValueOnce(false)
  install(win as never, fakeManager(dirty) as never)
  win.requestClose()
  await flush()
  expect(requestSheetsClose).toHaveBeenCalledTimes(2)
  expect(requestSheetsClose).toHaveBeenLastCalledWith({ id: 2 }, win, expect.any(Function))
  expect(win.destroyed).toBe(false)
})

describe('a UniWork document saved from the close prompt', () => {
  const PATH = 'C:/uw/Plan.docx'
  /** Save lands on disk; from then on the copy waits for its upload */
  const setup = (confirmClose: () => Promise<boolean>) => {
    let uploading = false
    const confirm = vi.fn(confirmClose)
    setUniworkCloseGuard({
      isCloseGuarded: () => true,
      needsClosePrompt: () => uploading,
      confirmClose: confirm,
    })
    docsQueryDirty.mockResolvedValueOnce(true)
    requestDocsClose.mockImplementationOnce(async () => {
      uploading = true
      return true
    })
    const manager = {
      ...fakeManager({ docs: [{ id: 'd', webContents: { id: 1 } }] }),
      uniworkGuardedTabs: () => (uploading ? [{ id: 'd', path: PATH }] : []),
    }
    const quit = { inFlight: vi.fn(() => true), clear: vi.fn(), resume: vi.fn() }
    const win = new FakeWindow()
    install(win as never, manager as never, quit)
    return { win, quit, confirm }
  }
  afterEach(() => setUniworkCloseGuard(null))

  it('goes on with the quit once the upload question is settled', async () => {
    const { win, quit, confirm } = setup(async () => true)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(confirm).toHaveBeenCalledTimes(1)
    // the edit lock stays: the close can still be stopped; Save was answered, so it uploads
    expect(confirm).toHaveBeenCalledWith(PATH, true, true)
    expect(quit.clear).not.toHaveBeenCalled()
    expect(quit.resume).toHaveBeenCalledTimes(1)
    // the upload may still be running: the answer given covers the resumed quit
    expect(win.requestClose()).toBe(false)
    expect(win.destroyed).toBe(true)
  })

  it('does not take "Don\'t save" for a Save', async () => {
    const confirm = vi.fn(async () => true)
    setUniworkCloseGuard({
      isCloseGuarded: () => true,
      needsClosePrompt: () => false,
      confirmClose: confirm,
    })
    docsQueryDirty.mockResolvedValueOnce(true)
    const win = new FakeWindow()
    install(
      win as never,
      {
        ...fakeManager({ docs: [{ id: 'd', webContents: { id: 1 } }] }),
        // listed until its question is answered, as a saved copy drops off the real list
        uniworkGuardedTabs: () => (confirm.mock.calls.length ? [] : [{ id: 'd', path: PATH }]),
      } as never,
    )
    win.requestClose()
    await flush()
    expect(requestDocsClose).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith(PATH, true, false)
    expect(confirm).not.toHaveBeenCalledWith(PATH, true, true)
  })

  it('stays open and drops the quit when that question is cancelled', async () => {
    const { win, quit, confirm } = setup(async () => false)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(quit.clear).toHaveBeenCalled()
    expect(quit.resume).not.toHaveBeenCalled()
    expect(win.destroyed).toBe(false)
  })
})

type DirtyKinds = 'sheets' | 'pdf' | 'markdown' | 'html' | 'slides' | 'docs' | 'note'

function fakeManager(dirty: Partial<Record<DirtyKinds, TabStub[]>> = {}) {
  return {
    activateTab: vi.fn(),
    dirtySheetsTabs: () => dirty.sheets ?? [],
    dirtyPdfTabs: () => dirty.pdf ?? [],
    dirtyMarkdownTabs: () => dirty.markdown ?? [],
    dirtyHtmlTabs: () => dirty.html ?? [],
    dirtySlidesTabs: () => dirty.slides ?? [],
    dirtyNoteTabs: () => dirty.note ?? [],
    docsTabs: () => dirty.docs ?? [],
    uniworkGuardedTabs: () => [],
    runningTabs: (): unknown[] => [],
  }
}

/** the answer of a user who picks "Don't save": the tab stays dirty and the close goes on */
const dontSave = async (...[, , onDiscard]: unknown[]): Promise<boolean> => {
  ;(onDiscard as () => void)()
  return true
}

/** long enough for the guard to tell a saved document from one that was not saved */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300))

let install: typeof import('../src/main/window-close-guard').installShellCloseGuard
let consoleError: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  vi.clearAllMocks()
  docsQueryDirty.mockImplementation(() => Promise.resolve(false))
  for (const ask of [
    requestDocsClose,
    requestSheetsClose,
    requestSlidesClose,
    requestPdfClose,
    requestMarkdownClose,
    requestHtmlClose,
    requestNoteClose,
  ]) {
    ask.mockImplementation(dontSave)
  }
  resetSheetsShuttingDown.mockReset()
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  install = (await import('../src/main/window-close-guard')).installShellCloseGuard
})

afterEach(() => {
  consoleError.mockRestore()
})

describe('edits made while another question is open', () => {
  const PATH = 'C:/uw/Plan.docx'
  afterEach(() => setUniworkCloseGuard(null))

  /** a UniWork document whose Save starts an upload; `duringUpload` runs while the close waits for it */
  const uniworkDoc = (duringUpload: (doc: { dirty: boolean }) => void) => {
    const doc = { dirty: true }
    let uploading = false
    const confirm = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
      duringUpload(doc)
      uploading = false
      return true
    })
    setUniworkCloseGuard({
      isCloseGuarded: () => true,
      needsClosePrompt: () => uploading,
      confirmClose: confirm,
    })
    docsQueryDirty.mockImplementation(async () => doc.dirty)
    requestDocsClose.mockImplementation(async () => {
      uploading = true
      // the editor's own clean report follows its "saved" answer a moment later
      setTimeout(() => (doc.dirty = false), 5)
      return true
    })
    return {
      confirm,
      docs: [{ id: 'd', webContents: { id: 1 } }],
      uniworkGuardedTabs: () => (uploading ? [{ id: 'd', path: PATH }] : []),
    }
  }

  it('asks again about a saved document typed into while its upload ran', async () => {
    let typed = false
    const { confirm, docs, uniworkGuardedTabs } = uniworkDoc((doc) => {
      if (!typed) doc.dirty = true
      typed = true
    })
    const win = new FakeWindow()
    install(win as never, { ...fakeManager({ docs }), uniworkGuardedTabs } as never)
    win.requestClose()
    await flush()
    await flush()
    // Save, upload, the new text: Save again, its upload, then the close
    expect(requestDocsClose).toHaveBeenCalledTimes(2)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(win.destroyed).toBe(true)
  })

  it('writes nothing for an answer of "Don\'t save" that came after a Save', async () => {
    const doc = { dirty: true }
    let other = true
    let uploading = false
    const confirm = vi.fn(async () => {
      uploading = false
      return true
    })
    setUniworkCloseGuard({
      isCloseGuarded: () => true,
      needsClosePrompt: () => false,
      confirmClose: confirm,
    })
    requestSheetsClose.mockImplementationOnce(async () => {
      doc.dirty = false
      uploading = true
      return true
    })
    // typed into the saved workbook while the other tab was being asked about
    requestPdfClose.mockImplementationOnce(async () => {
      other = false
      doc.dirty = true
      return true
    })
    const win = new FakeWindow()
    install(
      win as never,
      {
        ...fakeManager(),
        dirtySheetsTabs: () => (doc.dirty ? [{ id: 's', webContents: { id: 1 } }] : []),
        dirtyPdfTabs: () => (other ? [{ id: 'p', webContents: { id: 2 } }] : []),
        uniworkGuardedTabs: () => (uploading ? [{ id: 's', path: PATH }] : []),
      } as never,
    )
    win.requestClose()
    await flush()
    await flush()
    expect(requestSheetsClose).toHaveBeenCalledTimes(2)
    expect(confirm).toHaveBeenCalledWith(PATH, true, false)
    expect(confirm).not.toHaveBeenCalledWith(PATH, true, true)
  })

  it('asks again about a page typed into after "drop the changes"', async () => {
    let edits = 1
    noteEdits.mockImplementation(() => edits)
    let uploading = true
    setUniworkCloseGuard({
      isCloseGuarded: () => true,
      needsClosePrompt: () => uploading,
      confirmClose: vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40))
        edits++
        uploading = false
        return true
      }),
    })
    // "drop the changes" first, then "stay" when asked about the new words
    requestNoteClose.mockImplementationOnce(dontSave as never).mockResolvedValueOnce(false)
    const win = new FakeWindow()
    install(
      win as never,
      {
        ...fakeManager({ note: [{ id: 'note-1', webContents: { id: 9 } }] }),
        uniworkGuardedTabs: () => (uploading ? [{ id: 'd', path: PATH }] : []),
      } as never,
    )
    win.requestClose()
    await flush()
    expect(requestNoteClose).toHaveBeenCalledTimes(2)
    expect(win.destroyed).toBe(false)
  })

  it('takes a page as it is when asked about it, not as it was when the close began', async () => {
    const edits = new Map([
      [1, 1],
      [2, 1],
    ])
    noteEdits.mockImplementation((id) => edits.get(id)!)
    const tab = (id: number) => ({ id: 'note-' + id, webContents: { id } })
    const note = [tab(1), tab(2)]
    // the first is saved and turns clean; the second is typed into meanwhile
    requestNoteClose.mockImplementationOnce(async () => {
      edits.set(2, 2)
      note.shift()
      return true
    })
    const win = new FakeWindow()
    install(win as never, fakeManager({ note }) as never)
    win.requestClose()
    await flush()
    await flush()
    expect(requestNoteClose).toHaveBeenCalledTimes(2)
    expect(win.destroyed).toBe(true)
  })

  it.each([
    ['cancelled', false, 1],
    ['approved', true, 0],
  ])(
    'lets a page go on writing when the close it gave its words up for is %s',
    async (_case, second, kept) => {
      requestNoteClose
        .mockImplementationOnce(dontSave as never)
        .mockImplementationOnce((second ? dontSave : async () => false) as never)
      const note = [1, 2].map((id) => ({ id: 'note-' + id, webContents: { id } }))
      const win = new FakeWindow()
      install(win as never, fakeManager({ note }) as never)
      win.requestClose()
      await flush()
      expect(keepNotes).toHaveBeenCalledTimes(kept)
      // the pages of this window, and no others
      if (kept) expect(keepNotes).toHaveBeenCalledWith([1, 2])
    },
  )

  it('asks again when the typing went on with no clean moment after the Save', async () => {
    docsQueryDirty.mockImplementation(async () => true)
    requestDocsClose.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const win = new FakeWindow()
    const docs = [{ id: 'd', webContents: { id: 1 } }]
    install(win as never, fakeManager({ docs }) as never)
    win.requestClose()
    await flush()
    expect(requestDocsClose).toHaveBeenCalledTimes(2)
    expect(win.destroyed).toBe(false)
  })

  it('does not ask twice about a document the user chose not to save', async () => {
    docsQueryDirty.mockImplementation(async () => true)
    const win = new FakeWindow()
    const docs = [{ id: 'd', webContents: { id: 1 } }]
    install(win as never, fakeManager({ docs }) as never)
    win.requestClose()
    await flush()
    expect(requestDocsClose).toHaveBeenCalledTimes(1)
    expect(win.destroyed).toBe(true)
  })

  it('asks during a quit about a workbook edited during the last look at the other tabs', async () => {
    const sheets: TabStub[] = []
    let looks = 0
    docsQueryDirty.mockImplementation(async () => {
      // the look after the prompts, not the one that opened them
      if (++looks > 2 && !sheets.length) sheets.push({ id: 's', webContents: { id: 2 } })
      return false
    })
    const quit = { inFlight: vi.fn(() => true), clear: vi.fn(), resume: vi.fn() }
    const win = new FakeWindow()
    const docs = [{ id: 'd', webContents: { id: 1 } }]
    requestSheetsClose.mockResolvedValueOnce(false)
    install(win as never, fakeManager({ docs, sheets }) as never, quit)
    win.requestClose()
    await flush()
    expect(requestSheetsClose).toHaveBeenCalledTimes(1)
    expect(quit.clear).toHaveBeenCalled()
    expect(win.destroyed).toBe(false)
  })

  it('asks about a workbook edited between the approval of a quit and the resumed close', async () => {
    const sheets: TabStub[] = []
    const quit = { inFlight: vi.fn(() => true), clear: vi.fn(), resume: vi.fn() }
    const win = new FakeWindow()
    const docs = [{ id: 'd', webContents: { id: 1 } }]
    install(win as never, fakeManager({ docs, sheets }) as never, quit)
    win.requestClose()
    await flush()
    expect(quit.resume).toHaveBeenCalledTimes(1)
    sheets.push({ id: 's', webContents: { id: 2 } })
    requestSheetsClose.mockResolvedValueOnce(false)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(requestSheetsClose).toHaveBeenCalledTimes(1)
    expect(quit.clear).toHaveBeenCalled()
    expect(win.destroyed).toBe(false)
  })

  it('asks about a workbook edited meanwhile, and goes on with the quit after the answer', async () => {
    requestSheetsClose.mockImplementation(dontSave)
    const sheets: TabStub[] = []
    const { docs, uniworkGuardedTabs } = uniworkDoc(() => {
      sheets.push({ id: 's', webContents: { id: 2 } })
    })
    const quit = { inFlight: vi.fn(() => true), clear: vi.fn(), resume: vi.fn() }
    const win = new FakeWindow()
    install(win as never, { ...fakeManager({ docs, sheets }), uniworkGuardedTabs } as never, quit)
    win.requestClose()
    await flush()
    expect(requestSheetsClose).toHaveBeenCalledTimes(1)
    expect(quit.clear).not.toHaveBeenCalled()
    expect(quit.resume).toHaveBeenCalledTimes(1)
  })

  it('is asked about again when it was edited after "Don\'t save" while an upload ran', async () => {
    requestSheetsClose.mockReset()
    requestSheetsClose.mockImplementationOnce(dontSave).mockResolvedValueOnce(false)
    let version = 1
    sheetsEditVersion.mockImplementation(() => version)
    const { docs, uniworkGuardedTabs } = uniworkDoc(() => {
      version = 2
    })
    const quit = { inFlight: vi.fn(() => true), clear: vi.fn(), resume: vi.fn() }
    const win = new FakeWindow()
    const sheets = [{ id: 's', webContents: { id: 2 } }]
    try {
      install(win as never, { ...fakeManager({ docs, sheets }), uniworkGuardedTabs } as never, quit)
      win.requestClose()
      await flush()
      expect(requestSheetsClose).toHaveBeenCalledTimes(2)
      expect(quit.clear).toHaveBeenCalled()
      expect(win.destroyed).toBe(false)
    } finally {
      sheetsEditVersion.mockImplementation(() => 0)
    }
  })
})

describe('a window closed while Mind works in a clean editor', () => {
  const running = () => {
    const tabs = [{ id: 's', webContents: { id: 5 } }]
    const manager = { ...fakeManager(), runningTabs: () => tabs }
    const win = new FakeWindow()
    install(win as never, manager as never)
    return win
  }

  it('asks before it closes, and closes once the turn is stopped', async () => {
    const win = running()
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(mayLeaveMindRun).toHaveBeenCalledTimes(1)
    expect(win.destroyed).toBe(true)
  })

  it('stays open when the person keeps the turn', async () => {
    mayLeaveMindRun.mockResolvedValueOnce(false)
    const win = running()
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(mayLeaveMindRun).toHaveBeenCalledTimes(1)
    expect(win.destroyed).toBe(false)
  })
})

describe('clean fast path', () => {
  it('lets an all-clean close through without cancelling it', () => {
    const win = new FakeWindow()
    install(win as never, fakeManager() as never)
    // nothing dirty: the close event must not be cancelled — ⌘Q is still in
    // flight, and cancelling it would leave the app running with no window
    expect(win.requestClose()).toBe(false)
    expect(win.destroyed).toBe(true)
    // it closed through the original event, not through a re-issued win.close()
    expect(win.closeCalls).toBe(0)
  })

  it('a live docs tab forces the prompt path (dirtiness is renderer-side)', async () => {
    const win = new FakeWindow()
    const docsTab = { id: 'docs-1', webContents: { id: 1 } }
    install(win as never, fakeManager({ docs: [docsTab] }) as never)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(docsQueryDirty).toHaveBeenCalledWith(docsTab.webContents)
    // a clean docs tab passes through without a prompt and without activation
    expect(requestDocsClose).not.toHaveBeenCalled()
    expect(win.destroyed).toBe(true)
  })
})

describe('quit in flight (macOS ⌘Q keeps the app running when the close path is async)', () => {
  const quitFlight = (inFlight: boolean) => ({
    inFlight: vi.fn(() => inFlight),
    clear: vi.fn(),
    resume: vi.fn(),
  })

  it('a clean docs tab under ⌘Q re-issues the quit instead of only closing the window', async () => {
    const win = new FakeWindow()
    const quit = quitFlight(true)
    install(
      win as never,
      fakeManager({ docs: [{ id: 'd', webContents: { id: 1 } }] }) as never,
      quit,
    )
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(quit.resume).toHaveBeenCalledTimes(1)
    expect(win.closeCalls).toBe(0)
    // the resumed quit closes the window again: this time the guard lets it through
    expect(win.requestClose()).toBe(false)
    expect(win.destroyed).toBe(true)
  })

  it('a plain window close (no quit) still closes the window itself', async () => {
    const win = new FakeWindow()
    const quit = quitFlight(false)
    install(
      win as never,
      fakeManager({ docs: [{ id: 'd', webContents: { id: 1 } }] }) as never,
      quit,
    )
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(quit.resume).not.toHaveBeenCalled()
    expect(win.closeCalls).toBe(1)
    expect(win.destroyed).toBe(true)
  })

  it('a cancelled save prompt vetoes the quit and keeps the window', async () => {
    requestSheetsClose.mockResolvedValueOnce(false)
    const win = new FakeWindow()
    const quit = quitFlight(true)
    install(
      win as never,
      fakeManager({ sheets: [{ id: 's', webContents: { id: 7 } }] }) as never,
      quit,
    )
    expect(win.requestClose()).toBe(true)
    await flush()
    // only this window's workbooks: another one may still be closing with its own answer
    expect(keepSheetsWork).toHaveBeenLastCalledWith([7])
    expect(quit.clear).toHaveBeenCalled()
    expect(quit.resume).not.toHaveBeenCalled()
    expect(win.destroyed).toBe(false)
  })
})

describe('dirty close', () => {
  it('cancels the close and asks the owning family, keeping the window on cancel', async () => {
    requestSheetsClose.mockResolvedValueOnce(false)
    const win = new FakeWindow()
    const tab = { id: 'sheets-1', webContents: { id: 7 } }
    const manager = fakeManager({ sheets: [tab] })
    install(win as never, manager as never)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(requestSheetsClose).toHaveBeenCalledWith(tab.webContents, win, expect.any(Function))
    // a denied close vetoes the quit that was in flight, so the sheets guard
    // has to prompt again on the next close
    expect(resetSheetsShuttingDown).toHaveBeenCalled()
    expect(win.destroyed).toBe(false)
  })

  it('asks for a page tab with unsaved words, and Cancel keeps the window', async () => {
    requestNoteClose.mockResolvedValueOnce(false)
    const win = new FakeWindow()
    const tab = { id: 'note-1', webContents: { id: 9 } }
    install(win as never, fakeManager({ note: [tab] }) as never)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(requestNoteClose).toHaveBeenCalledWith(tab.webContents, win, expect.any(Function))
    expect(win.destroyed).toBe(false)
  })

  it('closes the window once every dirty family has confirmed', async () => {
    const win = new FakeWindow()
    const manager = fakeManager({
      pdf: [{ id: 'p', webContents: { id: 1 } }],
      markdown: [{ id: 'm', webContents: { id: 2 } }],
      html: [{ id: 'h', webContents: { id: 3 } }],
      slides: [{ id: 's', webContents: { id: 4 } }],
    })
    install(win as never, manager as never)
    expect(win.requestClose()).toBe(true)
    await flush()
    for (const ask of [
      requestPdfClose,
      requestMarkdownClose,
      requestHtmlClose,
      requestSlidesClose,
    ]) {
      expect(ask).toHaveBeenCalledWith(expect.anything(), win, expect.any(Function))
    }
    expect(win.destroyed).toBe(true)
    expect(win.closeCalls).toBe(1)
  })
})

describe('in-flight debounce', () => {
  it('a second close while the prompt is open is cancelled and never re-prompts', async () => {
    let answer: (value: boolean) => void = () => {}
    requestSheetsClose.mockReturnValue(
      new Promise<boolean>((resolve) => {
        answer = resolve
      }),
    )
    const win = new FakeWindow()
    const tab = { id: 'sheets-1', webContents: { id: 7 } }
    install(win as never, fakeManager({ sheets: [tab] }) as never)
    expect(win.requestClose()).toBe(true)
    // the prompt dialog is still open: the retry must not stack on top of it
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(requestSheetsClose).toHaveBeenCalledTimes(1)
    expect(win.destroyed).toBe(false)
    answer(false)
    await flush()
  })
})

describe('failure in the prompt chain', () => {
  it('releases the in-flight flag so the window stays closable', async () => {
    requestSheetsClose.mockRejectedValueOnce(new Error('renderer went away'))
    const win = new FakeWindow()
    const manager = fakeManager({ sheets: [{ id: 'sheets-1', webContents: { id: 7 } }] })
    install(win as never, manager as never)
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(consoleError).toHaveBeenCalled()
    expect(win.destroyed).toBe(false)
    expect(resetSheetsShuttingDown).toHaveBeenCalled()
    // the flag was released, so a later close prompts again instead of being
    // swallowed by the debounce
    expect(win.requestClose()).toBe(true)
    await flush()
    expect(requestSheetsClose).toHaveBeenCalledTimes(2)
  })
})
