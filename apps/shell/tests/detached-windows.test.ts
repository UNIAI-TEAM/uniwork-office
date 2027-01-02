import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Detached editor windows (src/main/detached-windows.ts): the open-documents
 * listing, the per-kind unsaved-changes guard, tear-off (a window steered by
 * the shell's held pointer) and docking a natively dragged window back onto
 * the shell strip. Electron and the app mains are faked.
 */

const instances: FakeWindow[] = []

class FakeWindow {
  destroyed = false
  title: string
  shown: boolean
  position: [number, number]
  handlers = new Map<string, (...args: never[]) => void>()
  contentView = { addChildView: vi.fn(), removeChildView: vi.fn() }

  constructor(opts: { title?: string; show?: boolean; x?: number; y?: number }) {
    this.title = opts.title ?? ''
    this.shown = opts.show !== false
    this.position = [opts.x ?? 0, opts.y ?? 0]
    instances.push(this)
  }

  on = (event: string, fn: (...args: never[]) => void): void => {
    this.handlers.set(event, fn)
  }

  emit(event: string, ...args: unknown[]): void {
    this.handlers.get(event)?.(...(args as never[]))
  }

  isDestroyed = (): boolean => this.destroyed
  isMinimized = (): boolean => false
  isVisible = (): boolean => this.shown && !this.destroyed
  restore = vi.fn()
  show = vi.fn(() => {
    this.shown = true
  })
  showInactive = vi.fn(() => {
    this.shown = true
  })
  focus = vi.fn()
  getContentBounds = (): { x: number; y: number; width: number; height: number } => ({
    x: this.position[0],
    y: this.position[1] + 28,
    width: 100,
    height: 100,
  })
  getPosition = (): [number, number] => this.position
  setPosition = vi.fn((x: number, y: number) => {
    this.position = [x, y]
  })
  setTitle = (title: string): void => {
    this.title = title
  }

  getTitle = (): string => {
    if (this.destroyed) throw new Error('window destroyed')
    return this.title
  }

  focused = false
  isFocused = (): boolean => this.focused
  destroy = (): void => {
    this.destroyed = true
    this.emit('closed')
  }
}

const cursor = { x: 0, y: 0 }
const workArea = { x: 0, y: 0, width: 2000, height: 1200 }

vi.mock('electron', () => ({
  BrowserWindow: FakeWindow,
  screen: {
    getCursorScreenPoint: () => ({ ...cursor }),
    getDisplayNearestPoint: () => ({ workArea }),
  },
}))

vi.mock('../../docs/src/main/docs-main', () => ({
  docsQueryDirty: vi.fn(() => Promise.resolve(false)),
  requestDocsClose: vi.fn(() => Promise.resolve(true)),
  setActiveDocsResolver: vi.fn(),
  teardownDocsRenderer: vi.fn(),
}))

vi.mock('../../sheets/src/main/sheets-main', () => ({
  requestSheetsClose: vi.fn(() => Promise.resolve(true)),
  setActiveSheetsWebContents: vi.fn(),
  sheetsPendingEditCount: vi.fn(() => 0),
  resetSheetsShuttingDown: vi.fn(),
  sheetsEditVersion: vi.fn(() => 0),
  keepSheetsWork: vi.fn(),
}))

vi.mock('../../slides/src/main/slides-main', () => ({
  requestSlidesClose: vi.fn(() => Promise.resolve(true)),
  setActiveSlidesWebContents: vi.fn(),
  slidesIsDirty: vi.fn(() => false),
}))

vi.mock('../../pdf/src/main/pdf-main', () => ({
  pdfIsDirty: vi.fn(() => false),
  requestPdfClose: vi.fn(() => Promise.resolve(true)),
}))

vi.mock('../../markdown/src/main/markdown-main', () => ({
  markdownIsDirty: vi.fn(() => false),
  requestMarkdownClose: vi.fn(() => Promise.resolve(true)),
}))

vi.mock('../../html/src/main/html-main', () => ({
  htmlIsDirty: vi.fn(() => false),
  requestHtmlClose: vi.fn(() => Promise.resolve(true)),
}))

const noteIsDirty = vi.fn((_wcId: number) => false)
const requestNoteClose = vi.fn((..._args: unknown[]) => Promise.resolve(true))
vi.mock('../src/main/uninote/view', () => ({
  noteIsDirty: (wcId: number) => noteIsDirty(wcId),
  requestNoteClose: (...args: unknown[]) => requestNoteClose(...args),
}))

vi.mock('../src/main/tab-manager', () => ({
  canonicalPath: (p: string) => p.toLowerCase(),
}))

import { fakeSender } from './fixtures/ai-run-contract'
import { htmlIsDirty, requestHtmlClose } from '../../html/src/main/html-main'
import { createSessionSnapshotRecorder } from '../src/main/last-session'

type DetachedModule = typeof import('../src/main/detached-windows')

let detached: DetachedModule

function fakeView(id: number) {
  return {
    webContents: {
      id,
      isDestroyed: () => false,
      focus: vi.fn(),
      close: vi.fn(),
      loadURL: vi.fn(async () => undefined),
    },
    setBounds: vi.fn(),
    setVisible: vi.fn(),
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(async () => {
  vi.resetModules()
  instances.length = 0
  cursor.x = 0
  cursor.y = 0
  detached = await import('../src/main/detached-windows')
})

afterEach(() => {
  vi.useRealTimers()
})

describe('detachedOpenDocuments', () => {
  it('describes a detached document by its view and closes it, for the crash notice', () => {
    const view = fakeView(31)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'sheets',
      title: 'Budget.xlsx',
      filePath: '/d/Budget.xlsx',
      applyMenuFor: vi.fn(),
    })
    expect(detached.describeDetached(31)).toEqual({
      kind: 'sheets',
      title: 'Budget.xlsx',
      filePath: '/d/Budget.xlsx',
    })
    expect(detached.describeDetached(32)).toBeNull()
    expect(detached.closeDetachedViewNow(31)).toBe(true)
    expect(detached.describeDetached(31)).toBeNull()
    expect(detached.closeDetachedViewNow(31)).toBe(false)
  })

  it('captures a formerly untitled detached editor at its final saved path after close', () => {
    detached.createDetachedEditorWindow({
      view: fakeView(22) as never,
      kind: 'sheets',
      title: 'Untitled',
      applyMenuFor: () => {},
    })
    const paths = detached.captureDetachedQuitPaths()
    expect(paths()).toEqual([])
    detached.detachedSetFileFor(22, '/saved.xlsx')
    expect(detached.closeDetachedWithoutPrompt('detached:22')).toBe(true)
    expect(detached.detachedFilePaths()).toEqual([])
    expect(paths()).toEqual(['/saved.xlsx'])
  })
  it('lists live windows', async () => {
    detached.createDetachedEditorWindow({
      view: fakeView(22) as never,
      kind: 'sheets',
      title: 'b',
      filePath: 'C:/docs/b.txt',
      applyMenuFor: () => {},
    })
    const docs = await detached.detachedOpenDocuments()
    expect(docs.map((d) => d.id)).toEqual(['detached:22'])
  })

  it('skips windows destroyed during the async dirty check', async () => {
    detached.createDetachedEditorWindow({
      view: fakeView(31) as never,
      kind: 'docs',
      title: 'c',
      filePath: 'C:/docs/c.txt',
      applyMenuFor: () => {},
    })
    const win = instances[0]!
    const { docsQueryDirty } = await import('../../docs/src/main/docs-main')
    vi.mocked(docsQueryDirty).mockImplementationOnce(async () => {
      win.destroyed = true
      return false
    })
    await expect(detached.detachedOpenDocuments()).resolves.toEqual([])
  })

  it('reports dirtiness for every kind through its own family', async () => {
    const { pdfIsDirty } = await import('../../pdf/src/main/pdf-main')
    const { slidesIsDirty } = await import('../../slides/src/main/slides-main')
    vi.mocked(pdfIsDirty).mockReturnValue(true)
    vi.mocked(slidesIsDirty).mockReturnValue(false)
    detached.createDetachedEditorWindow({
      view: fakeView(1) as never,
      kind: 'pdf',
      title: 'scan.pdf',
      applyMenuFor: () => {},
    })
    detached.createDetachedEditorWindow({
      view: fakeView(2) as never,
      kind: 'slides',
      title: 'deck.pptx',
      applyMenuFor: () => {},
    })
    const docs = await detached.detachedOpenDocuments()
    expect(docs.map((d) => [d.kind, d.dirty])).toEqual([
      ['pdf', true],
      ['slides', false],
    ])
  })
})

describe('detachedEditorStates (AI run signal)', () => {
  it('reports aiRunning for every kind from the same registry as tabs', async () => {
    const registry = await import('../src/main/ai-run-registry')
    const kinds = ['docs', 'sheets', 'slides', 'pdf', 'markdown', 'html'] as const
    kinds.forEach((kind, i) =>
      detached.createDetachedEditorWindow({
        view: fakeView(60 + i) as never,
        kind,
        title: kind,
        filePath: `C:/uw/${kind}.bin`,
        applyMenuFor: () => {},
      }),
    )
    for (const i of [0, 2, 4]) registry.noteAiRun(fakeSender(60 + i), { state: 'running' })
    const states = await detached.detachedEditorStates((path) => path.startsWith('C:/uw/'))
    expect(states.map((s) => [s.path, s.aiRunning, s.aiEpoch])).toEqual(
      kinds.map((kind, i) => [`C:/uw/${kind}.bin`, i % 2 === 0, i % 2 === 0 ? 1 : 0]),
    )
  })

  it('carries the AI epoch of each window and never rolls it back', async () => {
    const registry = await import('../src/main/ai-run-registry')
    detached.createDetachedEditorWindow({
      view: fakeView(80) as never,
      kind: 'docs',
      title: 'a',
      filePath: 'C:/uw/a.docx',
      applyMenuFor: () => {},
    })
    const sender = fakeSender(80)
    registry.noteAiRun(sender, { state: 'running', runId: 'turn-1' })
    registry.noteAiRun(sender, { state: 'idle', runId: 'turn-1' })
    const states = await detached.detachedEditorStates(() => true)
    expect(states).toEqual([{ path: 'C:/uw/a.docx', dirty: false, aiRunning: false, aiEpoch: 1 }])
  })

  it('a window closed mid-turn clears aiRunning', async () => {
    const registry = await import('../src/main/ai-run-registry')
    detached.createDetachedEditorWindow({
      view: fakeView(81) as never,
      kind: 'sheets',
      title: 'b',
      filePath: 'C:/uw/b.xlsx',
      applyMenuFor: () => {},
    })
    registry.noteAiRun(fakeSender(81), { state: 'running' })
    expect((await detached.detachedEditorStates(() => true))[0].aiRunning).toBe(true)
    expect(detached.closeDetachedWithoutPrompt('detached:81')).toBe(true)
    expect(registry.isAiRunning(81)).toBe(false)
    await expect(detached.detachedEditorStates(() => true)).resolves.toEqual([])
  })

  it('a window closed while its dirty query yields reads nothing', async () => {
    const registry = await import('../src/main/ai-run-registry')
    detached.createDetachedEditorWindow({
      view: fakeView(82) as never,
      kind: 'docs',
      title: 'c',
      filePath: 'C:/uw/c.docx',
      applyMenuFor: () => {},
    })
    registry.noteAiRun(fakeSender(82), { state: 'running' })
    const win = instances[0]!
    const { docsQueryDirty } = await import('../../docs/src/main/docs-main')
    vi.mocked(docsQueryDirty).mockImplementationOnce(async () => {
      win.destroyed = true
      return false
    })
    await expect(detached.detachedEditorStates(() => true)).resolves.toEqual([])
  })

  it('a window closed mid-run drops out; files not wanted are skipped', async () => {
    const registry = await import('../src/main/ai-run-registry')
    detached.createDetachedEditorWindow({
      view: fakeView(70) as never,
      kind: 'docs',
      title: 'c',
      filePath: 'C:/uw/c.docx',
      applyMenuFor: () => {},
    })
    detached.createDetachedEditorWindow({
      view: fakeView(71) as never,
      kind: 'pdf',
      title: 'd',
      filePath: 'C:/local/d.pdf',
      applyMenuFor: () => {},
    })
    const sender = fakeSender(70)
    registry.noteAiRun(sender, { state: 'running' })
    const win = instances[0]!
    const { docsQueryDirty } = await import('../../docs/src/main/docs-main')
    vi.mocked(docsQueryDirty).mockImplementationOnce(async () => {
      win.destroyed = true
      sender.destroy()
      return false
    })
    await expect(detached.detachedEditorStates((p) => p.startsWith('C:/uw/'))).resolves.toEqual([])
    expect(registry.isAiRunning(70)).toBe(false)
  })
})

describe('close guard', () => {
  it('closes a clean window of any kind without a prompt and releases the renderer', async () => {
    const view = fakeView(5)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'markdown',
      title: 'notes.md',
      applyMenuFor: () => {},
    })
    const win = instances[0]!
    const event = { preventDefault: vi.fn() }
    win.emit('close', event)
    expect(event.preventDefault).toHaveBeenCalled()
    await flush()
    const { requestMarkdownClose } = await import('../../markdown/src/main/markdown-main')
    expect(requestMarkdownClose).not.toHaveBeenCalled()
    expect(win.destroyed).toBe(true)
    expect(win.contentView.removeChildView).toHaveBeenCalled()
    expect(view.webContents.close).toHaveBeenCalled()
  })

  it('asks the owning family when the document is dirty and keeps the window on cancel', async () => {
    const { htmlIsDirty, requestHtmlClose } = await import('../../html/src/main/html-main')
    vi.mocked(htmlIsDirty).mockReturnValue(true)
    vi.mocked(requestHtmlClose).mockResolvedValueOnce(false)
    const view = fakeView(6)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'html',
      title: 'page.html',
      applyMenuFor: () => {},
    })
    const win = instances[0]!
    win.emit('close', { preventDefault: vi.fn() })
    await flush()
    expect(requestHtmlClose).toHaveBeenCalledWith(view.webContents, win, expect.any(Function))
    expect(win.destroyed).toBe(false)
    expect(view.webContents.close).not.toHaveBeenCalled()

    vi.mocked(requestHtmlClose).mockResolvedValueOnce(true)
    win.emit('close', { preventDefault: vi.fn() })
    await flush()
    expect(win.destroyed).toBe(true)
  })

  it('asks about text typed while UniWork uploads, and gives the lock back on the final path', async () => {
    const { htmlIsDirty, requestHtmlClose } = await import('../../html/src/main/html-main')
    const { setUniworkCloseGuard, setUniworkPathDropHook } =
      await import('../src/main/uniwork-docs/close-guard')
    let dirty = false
    vi.mocked(htmlIsDirty).mockImplementation(() => dirty)
    vi.mocked(requestHtmlClose).mockReset().mockResolvedValueOnce(false)
    const confirmClose = vi.fn(async (..._args: unknown[]) => {
      dirty = true
      return true
    })
    const dropped = vi.fn()
    setUniworkCloseGuard({ isCloseGuarded: () => true, needsClosePrompt: () => true, confirmClose })
    setUniworkPathDropHook(dropped)
    try {
      const view = fakeView(6)
      detached.createDetachedEditorWindow({
        view: view as never,
        kind: 'html',
        title: 'page.html',
        filePath: '/uw/page.html',
        applyMenuFor: () => {},
      })
      detached.detachedSetFileFor(6, '/uw/renamed.html')
      const win = instances[0]!
      win.emit('close', { preventDefault: vi.fn() })
      await vi.waitFor(() => expect(requestHtmlClose).toHaveBeenCalledTimes(1))
      await flush()
      expect(win.destroyed).toBe(false)
      expect(confirmClose).toHaveBeenLastCalledWith('/uw/renamed.html', true, false)
      expect(dropped).not.toHaveBeenCalled()

      vi.mocked(requestHtmlClose).mockImplementation(async (_wc, _win, onDiscard) => {
        onDiscard?.()
        return true
      })
      win.emit('close', { preventDefault: vi.fn() })
      await vi.waitFor(() => expect(win.destroyed).toBe(true))
      expect(requestHtmlClose).toHaveBeenCalledTimes(2)
      expect(dropped).toHaveBeenCalledWith(['/uw/renamed.html'])
    } finally {
      setUniworkCloseGuard(null)
      setUniworkPathDropHook(null)
      vi.mocked(requestHtmlClose).mockReset().mockResolvedValue(true)
    }
  })

  it('reports once that a window closed after its questions, so a held quit can go on', async () => {
    const closed = vi.fn()
    detached.setDetachedClosedListener(closed)
    try {
      vi.mocked(htmlIsDirty).mockReturnValue(true)
      let answer!: (ok: boolean) => void
      vi.mocked(requestHtmlClose).mockClear()
      vi.mocked(requestHtmlClose).mockImplementation(() => new Promise((r) => (answer = r)))
      detached.createDetachedEditorWindow({
        view: fakeView(89) as never,
        kind: 'html',
        title: 'd.html',
        applyMenuFor: () => {},
      })
      const win = instances[0]!
      // the quit closes every window; a quit resumed by another window comes by again
      win.emit('close', { preventDefault: vi.fn() })
      await flush()
      const again = { preventDefault: vi.fn() }
      win.emit('close', again)
      expect(again.preventDefault).toHaveBeenCalled()
      await flush()
      answer(false)
      await flush()
      expect(closed).not.toHaveBeenCalled()

      win.emit('close', { preventDefault: vi.fn() })
      await flush()
      win.emit('close', { preventDefault: vi.fn() })
      answer(true)
      await flush()
      expect(win.destroyed).toBe(true)
      expect(requestHtmlClose).toHaveBeenCalledTimes(2)
      expect(closed).toHaveBeenCalledTimes(1)
    } finally {
      detached.setDetachedClosedListener(() => {})
    }
  })

  it('routes a detached close denial or error through the quit-veto path and lets a recreated shell close write its list', async () => {
    const writes: string[][] = []
    let appQuitInFlight = true
    const recorder = createSessionSnapshotRecorder({
      enabled: () => true,
      filterDeps: () => ({}),
      write: (paths) => writes.push(paths),
    })
    detached.setDetachedQuitVetoedListener(() => {
      appQuitInFlight = false
      recorder.onQuitVetoed()
    })
    // Quit starts while clean shell and dirty detached window are open
    recorder.onBeforeQuit(['/shell/s.docx'], ['/detached/d.html'])
    // Clean shell closes first during the quit
    recorder.onShellClosed(['/shell/s.docx'], ['/detached/d.html'])

    vi.mocked(htmlIsDirty).mockReturnValue(true)
    vi.mocked(requestHtmlClose).mockResolvedValueOnce(false)
    const view = fakeView(88)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'html',
      title: 'd.html',
      filePath: '/detached/d.html',
      applyMenuFor: () => {},
    })
    const win = instances[0]!
    win.emit('close', { preventDefault: vi.fn() })
    await flush()

    expect(win.destroyed).toBe(false)
    expect(appQuitInFlight).toBe(false)

    // Recreate shell after the vetoed quit and close it ordinarily
    recorder.onShellCreated()
    recorder.onShellClosed(['/shell/recreated.docx'], detached.detachedFilePaths())
    expect(writes).toEqual([
      ['/shell/s.docx', '/detached/d.html'],
      ['/shell/recreated.docx', '/detached/d.html'],
    ])

    // Also verify a thrown close prompt vetoes an in-flight quit
    appQuitInFlight = true
    recorder.onBeforeQuit(['/shell/recreated.docx'], ['/detached/d.html'])
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(requestHtmlClose).mockRejectedValueOnce(new Error('prompt boom'))
      win.emit('close', { preventDefault: vi.fn() })
      await flush()
      expect(appQuitInFlight).toBe(false)
      recorder.onShellClosed(['/shell/after-throw.docx'], detached.detachedFilePaths())
      expect(writes).toEqual([
        ['/shell/s.docx', '/detached/d.html'],
        ['/shell/recreated.docx', '/detached/d.html'],
        ['/shell/recreated.docx', '/detached/d.html'],
        ['/shell/after-throw.docx', '/detached/d.html'],
      ])
    } finally {
      consoleError.mockRestore()
    }
  })

  it('docs never has its webContents closed: the teardown path owns it', async () => {
    const { teardownDocsRenderer } = await import('../../docs/src/main/docs-main')
    const view = fakeView(7)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'docs',
      title: 'a.docx',
      applyMenuFor: () => {},
    })
    expect(detached.closeDetachedWithoutPrompt('detached:7')).toBe(true)
    expect(teardownDocsRenderer).toHaveBeenCalledWith(view.webContents)
    expect(view.webContents.loadURL).toHaveBeenCalledWith('about:blank')
    expect(view.webContents.close).not.toHaveBeenCalled()
    expect(detached.isDetachedTabId('detached:7')).toBe(false)
  })
})

describe('close by path in two steps (GOA9-r4-02)', () => {
  it('the prompt step closes nothing; the second step closes without asking', async () => {
    const { requestHtmlClose } = await import('../../html/src/main/html-main')
    const { htmlIsDirty } = await import('../../html/src/main/html-main')
    const view = fakeView(21)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'html',
      title: 'a.html',
      filePath: '/w/a.html',
      applyMenuFor: () => {},
    })
    vi.mocked(htmlIsDirty).mockReturnValue(true)
    vi.mocked(requestHtmlClose).mockResolvedValueOnce(false)
    expect(await detached.confirmCloseDetachedByPath('/w/a.html')).toBe(false)
    expect(detached.isDetachedTabId('detached:21')).toBe(true)

    vi.mocked(requestHtmlClose).mockResolvedValueOnce(true)
    expect(await detached.confirmCloseDetachedByPath('/w/a.html')).toBe(true)
    expect(detached.isDetachedTabId('detached:21')).toBe(true)
    vi.mocked(requestHtmlClose).mockClear()
    detached.closeDetachedByPathNow('/w/a.html')
    expect(requestHtmlClose).not.toHaveBeenCalled()
    expect(detached.isDetachedTabId('detached:21')).toBe(false)
    vi.mocked(htmlIsDirty).mockReturnValue(false)
  })

  it('asks once when the window and a close by path meet', async () => {
    const { requestHtmlClose, htmlIsDirty } = await import('../../html/src/main/html-main')
    for (const [id, first] of [
      [22, 'window'],
      [23, 'path'],
    ] as const) {
      detached.createDetachedEditorWindow({
        view: fakeView(id) as never,
        kind: 'html',
        title: 'a.html',
        filePath: '/w/a.html',
        applyMenuFor: () => {},
      })
      const win = instances.at(-1)!
      let answer!: (ok: boolean) => void
      vi.mocked(htmlIsDirty).mockReturnValue(true)
      vi.mocked(requestHtmlClose).mockClear()
      vi.mocked(requestHtmlClose).mockImplementation(() => new Promise((r) => (answer = r)))
      const closeWindow = () => void win.emit('close', { preventDefault: vi.fn() })
      if (first === 'window') closeWindow()
      const byPath = detached.closeDetachedByPath('/w/a.html')
      if (first === 'path') closeWindow()
      await flush()
      expect(requestHtmlClose, first).toHaveBeenCalledTimes(1)
      answer(true)
      expect(await byPath, first).toBe(true)
      await flush()
      expect(detached.isDetachedTabId(`detached:${id}`), first).toBe(false)
    }
    vi.mocked(requestHtmlClose).mockReset().mockResolvedValue(true)
    vi.mocked(htmlIsDirty).mockReturnValue(false)
  })
})

describe('focused window as menu target', () => {
  it('resolves the focused detached document with its kind and file', () => {
    detached.createDetachedEditorWindow({
      view: fakeView(8) as never,
      kind: 'pdf',
      title: 'scan.pdf',
      filePath: '/tmp/scan.pdf',
      applyMenuFor: () => {},
    })
    expect(detached.focusedDetachedTab()).toBeUndefined()
    instances[0]!.focused = true
    expect(detached.focusedDetachedTab()).toMatchObject({
      id: 'detached:8',
      kind: 'pdf',
      filePath: '/tmp/scan.pdf',
    })
    expect(detached.focusedDetachedKind()).toBe('pdf')
  })

  it('claims the slides menu target on focus', async () => {
    const { setActiveSlidesWebContents } = await import('../../slides/src/main/slides-main')
    const view = fakeView(9)
    const applyMenuFor = vi.fn()
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'slides',
      title: 'deck.pptx',
      applyMenuFor,
    })
    instances[0]!.emit('focus')
    expect(setActiveSlidesWebContents).toHaveBeenCalledWith(view.webContents)
    expect(applyMenuFor).toHaveBeenCalledWith('slides')
  })
})

describe('isDetachedWebContents (IPC sender guard registry)', () => {
  it('is true for the view of a live detached window and false after it closes', async () => {
    expect(detached.isDetachedWebContents(21)).toBe(false)
    const view = fakeView(21)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'docs',
      title: 'a.docx',
      applyMenuFor: () => {},
    })
    expect(detached.isDetachedWebContents(21)).toBe(true)
    expect(detached.isDetachedWebContents(22)).toBe(false)
    instances[0]!.emit('close', { preventDefault: vi.fn() })
    await flush()
    expect(detached.isDetachedWebContents(21)).toBe(false)
  })
})

describe('a page moved out keeps its question about unsaved words', () => {
  it('asks as a page tab does, and keeps the window when told to stay', async () => {
    noteIsDirty.mockReturnValue(true)
    requestNoteClose.mockResolvedValueOnce(false)
    const view = fakeView(32)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'note',
      title: 'Weekly notes',
      applyMenuFor: () => {},
    })
    const win = instances[0]!
    win.emit('close', { preventDefault: vi.fn() })
    await flush()
    expect(requestNoteClose).toHaveBeenCalledWith(view.webContents, win, expect.any(Function))
    expect(win.destroyed).toBe(false)
    win.emit('close', { preventDefault: vi.fn() })
    await flush()
    expect(win.destroyed).toBe(true)
    noteIsDirty.mockReturnValue(false)
  })
})

describe('a window of its own dropped without a question', () => {
  // the last window: with none left the app quits, and words kept in memory go with it
  it('lets the app open a window to stay in before it goes', () => {
    detached.createDetachedEditorWindow({
      view: fakeView(33) as never,
      kind: 'note',
      title: 'Weekly notes',
      applyMenuFor: () => {},
    })
    const win = instances[0]!
    const stayOpen = vi.fn(() => expect(win.destroyed).toBe(false))
    expect(detached.closeDetachedWithoutPrompt('detached:33', stayOpen)).toBe(true)
    expect(stayOpen).toHaveBeenCalledTimes(1)
    expect(win.destroyed).toBe(true)
    // nothing to close, nothing to open
    expect(detached.closeDetachedWithoutPrompt('detached:33', stayOpen)).toBe(false)
    expect(stayOpen).toHaveBeenCalledTimes(1)
  })
})

describe('a page moved out is no editor view', () => {
  it('is refused by the IPC sender guard registry', () => {
    detached.createDetachedEditorWindow({
      view: fakeView(31) as never,
      kind: 'note',
      title: 'Weekly notes',
      applyMenuFor: () => {},
    })
    expect(detached.isDetachedWebContents(31)).toBe(false)
  })
})

describe('tear-off', () => {
  it('creates the window under the pointer without focus and steers it with the pointer', () => {
    const view = fakeView(10)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'sheets',
      title: 'x.xlsx',
      applyMenuFor: () => {},
      tearOffAt: { x: 500, y: 300 },
    })
    const win = instances[0]!
    expect(win.showInactive).toHaveBeenCalled()
    expect(win.focus).not.toHaveBeenCalled()
    expect(view.webContents.focus).not.toHaveBeenCalled()
    // the pointer lands inside the title bar: a bit right of and below the origin
    const [x0, y0] = win.position
    expect(x0).toBeLessThan(500)
    expect(y0).toBeLessThan(300)
    expect(detached.isTearingOff()).toBe(true)

    detached.dragTornWindow(560, 340)
    expect(win.setPosition).toHaveBeenLastCalledWith(x0 + 60, y0 + 40)

    // steered to the screen edge: a (-0.5, 0) offset must not reach Electron as -0
    detached.dragTornWindow(500 - x0 - 0.25, 300 - y0 - 0.25)
    const [ex, ey] = win.setPosition.mock.lastCall as [number, number]
    expect(Object.is(ex, -0)).toBe(false)
    expect(Object.is(ey, -0)).toBe(false)
    expect([ex, ey]).toEqual([0, 0])

    detached.endTornDrag()
    expect(win.focus).toHaveBeenCalled()
    expect(view.webContents.focus).toHaveBeenCalled()
    expect(detached.isTearingOff()).toBe(false)
    // an ordinary detached window now: steering is over
    win.setPosition.mockClear()
    detached.dragTornWindow(600, 400)
    expect(win.setPosition).not.toHaveBeenCalled()
  })

  it('keeps the window on the pointer display', () => {
    detached.createDetachedEditorWindow({
      view: fakeView(11) as never,
      kind: 'docs',
      title: 'a.docx',
      applyMenuFor: () => {},
      tearOffAt: { x: 10, y: 5 },
    })
    expect(instances[0]!.position).toEqual([workArea.x, workArea.y])
  })

  it('takeTornTab hands the live view back and destroys the window without a prompt', () => {
    const view = fakeView(12)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'pdf',
      title: 'scan.pdf',
      filePath: '/tmp/scan.pdf',
      applyMenuFor: () => {},
      tearOffAt: { x: 500, y: 300 },
    })
    const win = instances[0]!
    const tab = detached.takeTornTab()
    expect(tab).toMatchObject({ kind: 'pdf', title: 'scan.pdf', filePath: '/tmp/scan.pdf' })
    expect(tab!.view).toBe(view)
    expect(win.contentView.removeChildView).toHaveBeenCalledWith(view)
    expect(win.destroyed).toBe(true)
    expect(view.webContents.close).not.toHaveBeenCalled()
    expect(detached.isDetachedTabId('detached:12')).toBe(false)
    expect(detached.takeTornTab()).toBeNull()
  })

  it('a torn-off window does not dock through the native-drag path', () => {
    const host = {
      band: vi.fn(() => ({ x: 0, y: 0, width: 2000, height: 56 })),
      preview: vi.fn(),
      dock: vi.fn(),
    }
    detached.setDockHost(host)
    detached.createDetachedEditorWindow({
      view: fakeView(13) as never,
      kind: 'docs',
      title: 'a.docx',
      applyMenuFor: () => {},
      tearOffAt: { x: 500, y: 20 },
    })
    cursor.x = 500
    cursor.y = 20
    instances[0]!.emit('move')
    expect(host.preview).not.toHaveBeenCalled()
  })
})

describe('docking a decorated window back', () => {
  it('hands the raw file name to the tab strip, not the decorated window title', () => {
    detached.setDetachedTitleDecorator((_p, title) => `${title} · version 2, read-only`)
    const h = { band: vi.fn(() => null), preview: vi.fn(), dock: vi.fn() }
    detached.setDockHost(h)
    detached.createDetachedEditorWindow({
      view: fakeView(31) as never,
      kind: 'docs',
      title: 'Q4 plan.docx',
      filePath: '/store/x@v2/Q4 plan.docx',
      applyMenuFor: () => {},
      tearOffAt: { x: 5, y: 5 },
    })
    expect(instances[0]!.title).toBe('Q4 plan.docx · version 2, read-only')
    const tab = detached.takeTornTab()
    expect(tab!.title).toBe('Q4 plan.docx')
    detached.setDetachedTitleDecorator((_p, title) => title)
  })
})

describe('releaseDetachedOf', () => {
  it('hands back every window of the kind with its live view and leaves the other kinds open', () => {
    const views = [fakeView(21), fakeView(22), fakeView(23)]
    const open = (view: (typeof views)[number], kind: 'docs' | 'pdf', title: string) =>
      detached.createDetachedEditorWindow({
        view: view as never,
        kind,
        title,
        filePath: `/tmp/${title}`,
        applyMenuFor: () => {},
      })
    open(views[0]!, 'docs', 'a.docx')
    open(views[1]!, 'pdf', 'scan.pdf')
    open(views[2]!, 'docs', 'b.docx')

    const tabs = detached.releaseDetachedOf('docs')
    expect(tabs.map((tab) => tab.title)).toEqual(['a.docx', 'b.docx'])
    expect(tabs.map((tab) => tab.view)).toEqual([views[0], views[2]])
    expect(tabs[0]).toMatchObject({ kind: 'docs', filePath: '/tmp/a.docx' })
    expect(instances.map((win) => win.destroyed)).toEqual([true, false, true])
    expect(instances[0]!.contentView.removeChildView).toHaveBeenCalledWith(views[0])
    // the renderers stay alive: nothing was closed or asked to save
    for (const view of views) expect(view.webContents.close).not.toHaveBeenCalled()
    expect(detached.isDetachedTabId('detached:21')).toBe(false)
    expect(detached.isDetachedTabId('detached:22')).toBe(true)
    expect(detached.releaseDetachedOf('docs')).toEqual([])
  })
})

describe('docking a natively dragged window', () => {
  const band = { x: 100, y: 200 - 8, width: 1000, height: 56 }

  function host() {
    return { band: vi.fn(() => band), preview: vi.fn(), dock: vi.fn() }
  }

  it('previews the slot while the cursor is over the strip and docks after the dwell', () => {
    vi.useFakeTimers()
    const h = host()
    detached.setDockHost(h)
    const view = fakeView(14)
    detached.createDetachedEditorWindow({
      view: view as never,
      kind: 'slides',
      title: 'deck.pptx',
      filePath: '/tmp/deck.pptx',
      applyMenuFor: () => {},
    })
    const win = instances[0]!
    cursor.x = 400
    cursor.y = 210
    win.emit('move')
    expect(h.preview).toHaveBeenLastCalledWith(300)
    expect(h.dock).not.toHaveBeenCalled()

    vi.advanceTimersByTime(500)
    expect(h.dock).toHaveBeenCalledTimes(1)
    expect(h.dock.mock.calls[0][0]).toMatchObject({
      kind: 'slides',
      title: 'deck.pptx',
      filePath: '/tmp/deck.pptx',
    })
    expect(h.dock.mock.calls[0][0].view).toBe(view)
    expect(win.destroyed).toBe(true)
    expect(view.webContents.close).not.toHaveBeenCalled()
    expect(detached.detachedFilePaths()).toEqual([])
  })

  it('clears the preview and the pending dock when the cursor leaves the strip', () => {
    vi.useFakeTimers()
    const h = host()
    detached.setDockHost(h)
    detached.createDetachedEditorWindow({
      view: fakeView(15) as never,
      kind: 'docs',
      title: 'a.docx',
      applyMenuFor: () => {},
    })
    const win = instances[0]!
    cursor.x = 400
    cursor.y = 210
    win.emit('move')
    expect(h.preview).toHaveBeenLastCalledWith(300)
    cursor.y = 600
    win.emit('move')
    expect(h.preview).toHaveBeenLastCalledWith(null)
    vi.advanceTimersByTime(1000)
    expect(h.dock).not.toHaveBeenCalled()
    expect(win.destroyed).toBe(false)
  })

  it('does not dock when the cursor left the strip before the dwell elapsed', () => {
    vi.useFakeTimers()
    const h = host()
    detached.setDockHost(h)
    detached.createDetachedEditorWindow({
      view: fakeView(16) as never,
      kind: 'pdf',
      title: 'scan.pdf',
      applyMenuFor: () => {},
    })
    cursor.x = 400
    cursor.y = 210
    instances[0]!.emit('move')
    // the last move landed inside, but the pointer kept going without another event
    cursor.y = 900
    vi.advanceTimersByTime(1000)
    expect(h.dock).not.toHaveBeenCalled()
    expect(h.preview).toHaveBeenLastCalledWith(null)
  })

  it('ignores moves when there is no shell to dock into', () => {
    vi.useFakeTimers()
    const h = { band: vi.fn(() => null), preview: vi.fn(), dock: vi.fn() }
    detached.setDockHost(h)
    detached.createDetachedEditorWindow({
      view: fakeView(17) as never,
      kind: 'docs',
      title: 'a.docx',
      applyMenuFor: () => {},
    })
    instances[0]!.emit('move')
    vi.advanceTimersByTime(1000)
    expect(h.preview).not.toHaveBeenCalled()
    expect(h.dock).not.toHaveBeenCalled()
  })
})

describe('dockBandFor', () => {
  it('is the strip band of a visible shell window, null otherwise', () => {
    const win = new FakeWindow({ x: 10, y: 20 })
    expect(detached.dockBandFor(win as never)).toEqual({
      x: 10,
      y: 20 + 28 - 8,
      width: 100,
      height: 40 + 16,
    })
    win.shown = false
    expect(detached.dockBandFor(win as never)).toBeNull()
    expect(detached.dockBandFor(null)).toBeNull()
  })
})

describe('window title decoration (UNI-2033)', () => {
  const decorate = (filePath: string | undefined, title: string) =>
    filePath?.includes('@v2') ? `${title} · v2` : title

  it('a window opened on a version copy carries the decorated title, and follows Save As / rename', () => {
    detached.setDetachedTitleDecorator(decorate)
    detached.createDetachedEditorWindow({
      view: fakeView(41) as never,
      kind: 'docs',
      title: 'Plan.docx',
      filePath: '/store/DOC@v2/Plan.docx',
      applyMenuFor: () => {},
    })
    const win = instances.at(-1)!
    expect(win.title).toBe('Plan.docx · v2')
    detached.detachedSetFileFor(41, '/store/DOC/Plan.docx')
    expect(win.title).toBe('Plan.docx')
    detached.detachedSetFileFor(41, '/store/DOC@v2/Copy.docx')
    expect(win.title).toBe('Copy.docx · v2')
    detached.detachedRetitleFile('/store/DOC@v2/Copy.docx', 'Renamed.docx')
    expect(win.title).toBe('Renamed.docx · v2')
  })

  it('without a decorator the window title is the plain title', () => {
    detached.createDetachedEditorWindow({
      view: fakeView(42) as never,
      kind: 'docs',
      title: 'Plan.docx',
      filePath: '/store/DOC@v2/Plan.docx',
      applyMenuFor: () => {},
    })
    expect(instances.at(-1)!.title).toBe('Plan.docx')
  })
})
