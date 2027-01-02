/**
 * Words in an open text box are in the page alone until the box commits. Closing
 * asks the main process whether there is unsaved work, so it has to know of them,
 * and its Save has to take them along. Real close guard, real save, real editor.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ShapeRenderNode } from '@genoffice/pptx-render'

const main = vi.hoisted(() => ({
  on: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
  ask: vi.fn(),
  userData: '',
}))
vi.mock('electron', () => ({
  app: {
    getPath: () => main.userData,
    getName: () => 'slides-test',
    getVersion: () => '0',
    whenReady: () => Promise.resolve(),
  },
  dialog: { showMessageBox: main.ask },
  clipboard: {},
  ipcMain: {
    handle: () => {},
    on: (channel: string, fn: () => void) => main.on.set(channel, fn),
    removeHandler: () => {},
  },
  BrowserWindow: class {},
  webContents: { getAllWebContents: () => [], fromId: () => null },
  Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
  session: {
    defaultSession: { protocol: { handle: () => {} }, setDisplayMediaRequestHandler: () => {} },
  },
  nativeImage: {},
  shell: {},
  desktopCapturer: { getSources: async () => [] },
  WebContentsView: class {},
}))
vi.mock('../src/main/shaped-metrics', () => ({
  shapedMetricsReady: async () => {},
  refineComplexWidths: async () => {},
  complexScriptOf: () => null,
  initShapedMetrics: () => {},
  gtMeasure: (text: string) => ({ width: text.length * 8 }),
  shapedFamily: () => null,
  shapedMeasure: () => ({ width: 0 }),
}))
vi.mock('../src/renderer/export-render', () => ({ renderSlidesToPngBase64: vi.fn() }))
vi.mock('../src/renderer/components/toast-bus', () => ({ showToast: vi.fn() }))

import { createBlankPptx, openPptx } from '@genoffice/pptx-engine'
import { requestSlidesClose, slidesIsDirty } from '../src/main/slides-main'
import { sessions, type Session } from '../src/main/session-state'
import { save } from '../src/renderer/file-actions'
import type { ActionCtx } from '../src/renderer/action-context'
import { TextEditOverlay } from '../src/renderer/TextEditOverlay'

const WC = 7
const send = (channel: string, ...args: unknown[]) =>
  main.on.get(channel)!({ sender: { id: WC } }, ...args)

let root: Root
let show: (typed?: string) => void
let container: HTMLElement
let editor: HTMLElement
let session: Session
const editing = { current: false }
const order: string[] = []

beforeEach(async () => {
  main.userData = mkdtempSync(join(tmpdir(), 'slides-close-'))
  session = {
    path: '/test/deck.pptx',
    fitWidthPx: 1280,
    undoStack: [],
    redoStack: [],
    opened: await openPptx(await createBlankPptx()),
  }
  sessions.set(WC, session)
  order.length = 0
  // jsdom has no editing of its own: the letter replaces what is selected
  document.execCommand = (_command, _ui, text = '') => {
    window.getSelection()!.getRangeAt(0).deleteContents()
    window.getSelection()!.getRangeAt(0).insertNode(document.createTextNode(text))
    return true
  }
  Object.assign(window, {
    slidesApi: {
      setTextDraft: (changed: boolean) => send('slides:text-draft', changed),
      save: async () => {
        order.push('save')
        session.metaDirty = false
        return { ok: true }
      },
      isDirty: async () => slidesIsDirty(WC),
    },
  })
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  const close = () => {
    editing.current = false
    act(() => root.render(null))
  }
  editing.current = true
  show = (typed) => {
    const node = {
      type: 'text',
      sourceId: 's1',
      box: { x: 0, y: 0, w: 200, h: 40 },
    } as unknown as ShapeRenderNode
    act(() =>
      root.render(
        createElement(TextEditOverlay, {
          node,
          scale: 1,
          ...(typed === undefined ? {} : { replaceWith: typed }),
          onCancel: close,
          onCommit: (paragraphs) => {
            order.push(paragraphs.flatMap((p) => p.runs.map((run) => run.text)).join(''))
            session.metaDirty = true
            close()
          },
        }),
      ),
    )
    editor = container.querySelector('.slide-text-editor') as HTMLElement
  }
  show()
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  sessions.clear()
  rmSync(main.userData, { recursive: true, force: true })
  main.ask.mockReset()
  document.querySelectorAll('input').forEach((input) => input.remove())
})

/** The recovery copy of the open deck, on disk. */
function recoveryCopy(): string {
  const dir = join(main.userData, 'slides-autosave')
  mkdirSync(dir, { recursive: true })
  const name = createHash('sha1').update(session.path!).digest('hex').slice(0, 16)
  const path = join(dir, `${name}.pptx`)
  writeFileSync(path, 'the work of both')
  return path
}

const observed = () => new Promise((resolve) => setTimeout(resolve))
const type = async (text: string) => {
  editor.innerHTML = `<p>${text}</p>`
  await observed()
}

/** The window: the close guard's request to save runs the renderer's save. */
function closeWindow(): Promise<boolean> {
  const ctx = {
    editingActiveRef: editing,
    flushNotes: async () => {},
    slides: [],
    current: 0,
    setDirty: () => {},
    setPath: () => {},
    setStatus: () => {},
  } as unknown as ActionCtx
  const contents = {
    id: WC,
    isDestroyed: () => false,
    send: (channel: string) => {
      if (channel !== 'slides:close-save-request') return
      void save(() => ctx).then((ok) => send('slides:close-save-result', ok))
    },
  }
  return requestSlidesClose(contents as never)
}

describe('closing with words in an open text box', () => {
  it('asks, and Save writes them, also while a toolbar field has the focus', async () => {
    await type('not saved yet')
    expect(slidesIsDirty(WC)).toBe(true)
    const field = document.body.appendChild(document.createElement('input'))
    field.dataset.keepEdit = ''
    act(() => field.focus())
    expect(order).toEqual([])
    main.ask.mockResolvedValue({ response: 0 })
    await expect(closeWindow()).resolves.toBe(true)
    expect(order).toEqual(['not saved yet', 'save'])
  })

  it('Cancel keeps the box open with its words', async () => {
    await type('still here')
    main.ask.mockResolvedValue({ response: 2 })
    await expect(closeWindow()).resolves.toBe(false)
    expect(editor.textContent).toBe('still here')
    expect(slidesIsDirty(WC)).toBe(true)
  })

  it("Don't save closes without writing them, and the recovery copy goes", async () => {
    const copy = recoveryCopy()
    await type('not wanted')
    main.ask.mockResolvedValue({ response: 1 })
    await expect(closeWindow()).resolves.toBe(true)
    expect(order).toEqual([])
    expect(existsSync(copy)).toBe(false)
  })

  it("Don't save leaves the recovery copy to the other window that has the deck", async () => {
    sessions.set(WC + 1, session)
    const copy = recoveryCopy()
    session.metaDirty = true
    await type('only here')
    main.ask.mockResolvedValue({ response: 1 })
    await expect(closeWindow()).resolves.toBe(true)
    expect(main.ask).toHaveBeenCalledTimes(1)
    expect(order).toEqual([])
    expect([existsSync(copy), slidesIsDirty(WC + 1)]).toEqual([true, true])
  })

  it('does not ask when nothing was typed, or it was taken back', async () => {
    const before = editor.innerHTML
    await type('typed')
    editor.innerHTML = before
    await observed()
    await expect(closeWindow()).resolves.toBe(true)
    expect(main.ask).not.toHaveBeenCalled()
  })

  it('asks after the one letter that opened the box', async () => {
    act(() => root.render(null))
    show('x')
    expect(editor.textContent).toBe('x')
    main.ask.mockResolvedValue({ response: 2 })
    await expect(closeWindow()).resolves.toBe(false)
    expect(main.ask).toHaveBeenCalledTimes(1)
  })

  it('asks though another window has the deck: the words are in this one alone', async () => {
    sessions.set(WC + 1, session)
    await expect(closeWindow()).resolves.toBe(true)
    expect(main.ask).not.toHaveBeenCalled()
    await type('only here')
    main.ask.mockResolvedValue({ response: 2 })
    await expect(closeWindow()).resolves.toBe(false)
    expect(main.ask).toHaveBeenCalledTimes(1)
  })
})
