/** English functional checks against the real HTML App and CodeMirror editor. */
import { EditorView } from '@codemirror/view'
import { undo, undoDepth } from '@codemirror/commands'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../src/renderer/App'
import { SAVE_REFUSED_LABELS } from '@genoffice/ui'
import { LocaleProvider } from '../src/renderer/i18n/locale'

vi.mock('../src/renderer/ai/AiPanel', () => ({
  AiPanel: () => null,
}))

const PATH = '/workspace/page.html'
const RAW = '<!doctype html><html><head><title>t</title></head><body><p>Hello</p></body></html>'

/** how the browser harness may differ from the desktop preload */
type StateApi = { bound: boolean; readOnly: boolean } | 'missing' | 'rejects'

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
  }
}

async function mount(initial: StateApi) {
  let current = initial
  let unsubscribes = 0
  const handlers: Record<string, (...args: never[]) => void> = {}
  const stubs: Record<string, Mock> = {
    consumePending: vi.fn(async () => PATH),
    getPreviewInfo: vi.fn(async () => ({ url: 'about:blank' })),
    readFile: vi.fn(async () => RAW),
    uniworkState: vi.fn(async () => {
      if (current === 'rejects') throw new Error('no handler')
      return current as { bound: boolean; readOnly: boolean }
    }),
    onUniworkStateChanged: vi.fn((cb: (path: string) => void) => {
      handlers.onUniworkStateChanged = cb as never
      return () => {
        unsubscribes += 1
      }
    }),
    uniworkReadOnlySave: vi.fn(async () => undefined),
    save: vi.fn(async () => ({ ok: true, canceled: true })),
    ackFileChangedOnDisk: vi.fn(),
    sendSaveRequestAck: vi.fn(),
  }
  const api = new Proxy(stubs, {
    get(target, prop: string) {
      // the browser harness mocks the API without the method
      if (prop === 'uniworkState' && current === 'missing') return undefined
      // web-frame-only members (capabilities, draft recovery, text provider) are absent on the desktop preload
      if (prop === 'capabilities' || prop === 'consumeRecovered' || prop === 'provideText')
        return undefined
      if (prop in target) return target[prop]
      if (/^on[A-Z]/.test(prop)) {
        target[prop] = vi.fn((cb: (...args: never[]) => void) => {
          handlers[prop] = cb
          return () => {}
        })
      } else {
        target[prop] = vi.fn(async () => undefined)
      }
      return target[prop]
    },
  })
  Object.assign(window, { htmlApi: api })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App)))
  })
  await settle()
  return {
    container,
    handlers,
    api: stubs,
    setAnswer: (next: { bound: boolean; readOnly: boolean }) => {
      current = next
    },
    ping: async (p: string) => {
      const cb = handlers.onUniworkStateChanged as ((path: string) => void) | undefined
      cb?.(p)
      await settle()
    },
    saveRequest: () => handlers.onSaveRequest as unknown as (mode: string) => void,
    unsubscribes: () => unsubscribes,
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

const open: Array<{ unmount: () => void }> = []
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('htmlapp.viewMode', 'source')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const zeroRects = () => [] as unknown as DOMRectList
  Range.prototype.getClientRects ||= zeroRects
  Range.prototype.getBoundingClientRect ||= () => new DOMRect()
  Element.prototype.getClientRects ||= zeroRects
})
afterEach(() => {
  open.splice(0).forEach((h) => h.unmount())
  vi.unstubAllGlobals()
})

const UPDATED = '<!doctype html><html><body><p>Edited outside</p></body></html>'
const DRAFT = '<!doctype html><html><body><p>My unsaved draft</p></body></html>'
type Harness = Awaited<ReturnType<typeof mount>>
function editor(h: Harness) {
  return EditorView.findFromDOM(h.container.querySelector('.cm-editor') as HTMLElement)!
}
async function dirty(h: Harness) {
  await act(async () => {
    editor(h).dispatch({ changes: { from: 0, to: editor(h).state.doc.length, insert: DRAFT } })
  })
  await settle()
}
it('keeps the tab open when typing lands during the requested close-save', async () => {
  const h = await mount({ bound: false, readOnly: false })
  open.push(h)
  await dirty(h)
  let finish!: () => void
  h.api.save.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, path: PATH })
      }),
  )
  await act(async () => h.handlers.onCloseSaveRequest!())
  expect(h.api.save.mock.lastCall?.[0].text).toBe(DRAFT)
  await act(async () => {
    editor(h).dispatch({ changes: { from: 0, insert: '<!--late-->' } })
  })
  await act(async () => finish())
  expect(h.api.sendCloseSaveResult).toHaveBeenLastCalledWith(false)
  h.api.save.mockResolvedValue({ ok: true, path: PATH })
  await act(async () => h.handlers.onCloseSaveRequest!())
  expect(h.api.save.mock.lastCall?.[0].text).toBe('<!--late-->' + DRAFT)
  expect(h.api.sendCloseSaveResult).toHaveBeenLastCalledWith(true)
})

async function changed(h: Harness) {
  h.api.readFile.mockResolvedValue(UPDATED)
  await act(async () => {
    ;(h.handlers.onFileChangedOnDisk as (path: string) => void)(PATH)
  })
  await settle()
}
async function clickChoice(h: Harness, label: string) {
  const button = Array.from(
    h.container.querySelectorAll<HTMLButtonElement>('.disk-notice button'),
  ).find((button) => button.textContent === label)
  expect(button).toBeDefined()
  await act(async () => {
    button!.click()
  })
  await settle()
}

describe('HTML local-file conflict choices in the rendered App', () => {
  it('reloads a clean editor and updates its preview without saving', async () => {
    const h = await mount({ bound: false, readOnly: false })
    open.push(h)
    await changed(h)
    expect(editor(h).state.doc.toString()).toBe(UPDATED)
    expect(h.api.updatePreview.mock.lastCall?.[0]).toContain('Edited outside')
    expect(h.container.querySelector('.disk-notice')).toBeNull()
    expect(h.api.ackFileChangedOnDisk).toHaveBeenCalledOnce()
    expect(undoDepth(editor(h).state)).toBe(0)
    expect(undo(editor(h))).toBe(false)
    expect(h.api.save).not.toHaveBeenCalled()
  })
  it('never puts text from before the reload back into the page on Undo', async () => {
    const h = await mount({ bound: false, readOnly: false })
    open.push(h)
    h.api.save.mockResolvedValue({ ok: true, path: PATH })
    const at = RAW.indexOf('Hello')
    await act(async () => {
      editor(h).dispatch({ changes: { from: at, to: at + 5, insert: 'Hi' } })
    })
    await act(async () => h.saveRequest()('save'))
    await settle()
    await changed(h)
    expect(editor(h).state.doc.toString()).toBe(UPDATED)
    await act(async () => void undo(editor(h)))
    expect(editor(h).state.doc.toString()).toBe(UPDATED)
    // edits after the reload are undoable as usual
    await act(async () => {
      editor(h).dispatch({ changes: { from: 0, insert: '<!--new-->' } })
    })
    await act(async () => void undo(editor(h)))
    expect(editor(h).state.doc.toString()).toBe(UPDATED)
  })
  it('keeps dirty text, refuses Save promptly, and explicitly reloads on request', async () => {
    const h = await mount({ bound: false, readOnly: false })
    open.push(h)
    await dirty(h)
    await changed(h)
    expect(editor(h).state.doc.toString()).toBe(DRAFT)
    expect(h.container.querySelector('.disk-notice')?.textContent).toContain(
      'changed by another program',
    )
    await act(async () => {
      h.saveRequest()('save')
    })
    await settle()
    expect(h.api.save).not.toHaveBeenCalled()
    expect(h.api.sendSaveRequestAck).toHaveBeenCalledWith(false)
    expect(h.container.querySelector('.disk-notice')?.textContent).toContain(
      'saving will overwrite',
    )
    await clickChoice(h, 'Reload')
    expect(editor(h).state.doc.toString()).toBe(UPDATED)
    expect(h.container.querySelector('.disk-notice')).toBeNull()
  })
  it('keeps the reader draft without immediately saving and sends their next Save choice', async () => {
    const h = await mount({ bound: false, readOnly: false })
    open.push(h)
    await dirty(h)
    await changed(h)
    await clickChoice(h, 'Keep mine')
    expect(editor(h).state.doc.toString()).toBe(DRAFT)
    expect(h.api.save).not.toHaveBeenCalled()
    h.api.save.mockResolvedValue({ ok: true, path: PATH })
    await act(async () => {
      h.saveRequest()('save')
    })
    await settle()
    expect(h.api.save).toHaveBeenCalledWith(
      expect.objectContaining({
        overwrite: true,
        mode: 'save',
        text: expect.stringContaining('My unsaved draft'),
      }),
    )
    expect(h.container.querySelector('.disk-notice')).toBeNull()
  })
  it('keeps the conflict when Save As is cancelled, then saves an explicitly chosen overwrite', async () => {
    const h = await mount({ bound: false, readOnly: false })
    open.push(h)
    await dirty(h)
    await changed(h)
    await act(async () => {
      h.saveRequest()('saveAs')
    })
    await settle()
    expect(h.api.save).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'saveAs', overwrite: false }),
    )
    expect(h.container.querySelector('.disk-notice')).not.toBeNull()
    await act(async () => {
      h.saveRequest()('save')
    })
    await settle()
    h.api.save.mockResolvedValue({ ok: true, path: PATH })
    await clickChoice(h, 'Overwrite anyway')
    expect(h.api.save.mock.lastCall?.[0]).toMatchObject({ overwrite: true, mode: 'save' })
    expect(h.container.querySelector('.disk-notice')).toBeNull()
  })
  it('leaves a managed working copy to UniWork instead of reloading an external disk event', async () => {
    const h = await mount({ bound: true, readOnly: false })
    open.push(h)
    await changed(h)
    expect(h.api.readFile).toHaveBeenCalledTimes(1)
    expect(editor(h).state.doc.toString()).toBe(RAW)
    expect(h.container.querySelector('.disk-notice')).toBeNull()
  })
})

describe('HTML save the file refuses (S01)', () => {
  const REFUSED = { ok: false, error: "EACCES: permission denied, open 'page.html'" }
  const modes = (h: Harness) => h.api.save.mock.calls.map((call) => call[0].mode)

  it('goes on to Save As once when the person asked for the Save', async () => {
    const h = await mount({ bound: false, readOnly: false })
    open.push(h)
    await dirty(h)
    h.api.save.mockResolvedValueOnce(REFUSED).mockResolvedValue({ ok: true, path: PATH })
    await act(async () => h.saveRequest()('save'))
    await settle()
    expect(modes(h)).toEqual(['save', 'saveAs'])
    // saved elsewhere: nothing goes on saying the file is locked
    expect(h.container.querySelector('.status-notice')).toBeNull()
  })

  it('keeps saying why when that Save As is cancelled', async () => {
    const h = await mount({ bound: false, readOnly: false })
    open.push(h)
    await dirty(h)
    // what main answers for a dialog the person closed
    h.api.save.mockResolvedValueOnce(REFUSED).mockResolvedValue({ ok: true, canceled: true })
    await act(async () => h.saveRequest()('save'))
    await settle()
    expect(h.container.querySelector('.status-notice')).not.toBeNull()
    // the notice goes after a few seconds; the status bar keeps the reason
    expect(h.container.querySelector('.status-save')?.textContent).toBe(SAVE_REFUSED_LABELS.en)
  })

  it('never moves a UniWork copy on to a local Save As', async () => {
    const h = await mount({ bound: true, readOnly: false })
    open.push(h)
    await dirty(h)
    h.api.save.mockResolvedValueOnce(REFUSED).mockResolvedValue({ ok: true, path: PATH })
    await act(async () => h.saveRequest()('save'))
    await settle()
    expect(modes(h)).toEqual(['save'])
    expect(h.container.querySelector('.status-save')?.textContent).toBe(SAVE_REFUSED_LABELS.en)
  })

  it("only reports when a tool's unattended save is refused", async () => {
    const h = await mount({ bound: false, readOnly: false })
    open.push(h)
    await dirty(h)
    h.api.save.mockResolvedValue(REFUSED)
    const request = { id: 4, unattended: true, reply: vi.fn() }
    await act(async () =>
      (h.saveRequest() as unknown as (mode: string, r: typeof request) => void)('save', request),
    )
    await settle()
    expect(modes(h)).toEqual(['save'])
    expect(request.reply).toHaveBeenCalledWith(false)
  })
})
