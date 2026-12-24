/**
 * UNI-2046 TXT-ALWAYS-ON (desktop half): proof of the UNI-1905 save contract for a .txt file.
 * An edit and Save in the plain source editor hands the bridge exactly the edited text with the
 * file's own line endings: no markdown re-serialization, no front matter, no image bookkeeping,
 * no new name (the save keeps the opened path, so the .txt extension stays).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorView } from '@codemirror/view'
import { undoDepth } from '@codemirror/commands'
import App from '../src/renderer/App'
import { resetForTest } from '../src/renderer/capabilities'
import { LocaleProvider } from '../src/renderer/i18n/locale'

vi.mock('../src/renderer/ai/AiPanel', () => ({
  AiPanel: () => null,
}))

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const zeroRects = () => [] as unknown as DOMRectList
  Range.prototype.getClientRects ||= zeroRects
  Range.prototype.getBoundingClientRect ||= () => new DOMRect()
  Element.prototype.getClientRects ||= zeroRects
})
const cleanups: Array<() => void> = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.unstubAllGlobals()
  resetForTest()
})

async function mountApp(path: string, raw: string) {
  resetForTest()
  const stubs: Record<string, ReturnType<typeof vi.fn>> = {
    consumePending: vi.fn(async () => path),
    readFile: vi.fn(async () => raw),
    uniworkState: vi.fn(async () => ({ bound: false, readOnly: false })),
    save: vi.fn(async () => ({ ok: true, path })),
    provideText: vi.fn(() => () => {}),
  }
  const api = new Proxy(stubs, {
    get(target, prop: string) {
      if (prop === 'capabilities') return undefined
      if (prop === 'consumeRecovered') return undefined
      if (prop in target) return target[prop]
      target[prop] = /^on[A-Z]/.test(prop) ? vi.fn(() => () => {}) : vi.fn(async () => undefined)
      return target[prop]
    },
  })
  ;(window as unknown as { markdownApi: unknown }).markdownApi = api
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App)))
  })
  for (let i = 0; i < 20; i++) await act(async () => await new Promise((r) => setTimeout(r, 10)))
  cleanups.push(() => {
    act(() => root.unmount())
    container.remove()
  })
  return { container, stubs }
}

describe('Save of a .txt file', () => {
  it('refreshes Find on clean external reload without adding a user undo step', async () => {
    const path = '/notes.txt'
    const { container, stubs } = await mountApp(path, 'token once')
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor')!)!
    vi.useFakeTimers()
    try {
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }),
        )
      })
      const box = container.querySelector<HTMLInputElement>('.find-input')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          box,
          'token',
        )
        box.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200)
      })
      expect(container.querySelector('.find-count')!.textContent).toMatch(/1\s*\/\s*1/)
      stubs.readFile.mockResolvedValue('token token')
      await act(async () => stubs.onFileChangedOnDisk.mock.calls.at(-1)![0](path))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200)
      })
      expect(view.state.doc.toString()).toBe('token token')
      expect.soft(undoDepth(view.state)).toBe(0)
      expect(container.querySelector('.find-count')!.textContent).toMatch(/1\s*\/\s*2/)
      expect(stubs.setDirty).not.toHaveBeenCalledWith(true)
    } finally {
      vi.useRealTimers()
    }
  })
  it('turns the ribbon Undo off once a reload has replaced the text', async () => {
    const path = '/notes.txt'
    const { container, stubs } = await mountApp(path, 'first')
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor')!)!
    const undo = () => container.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!
    act(() => view.dispatch({ changes: { from: 5, insert: '!' }, userEvent: 'input.type' }))
    expect(undo().disabled).toBe(false)
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button.qa-btn[aria-label="Save"]')!.click()
    })
    stubs.readFile!.mockResolvedValue('from outside')
    await act(async () => stubs.onFileChangedOnDisk!.mock.calls.at(-1)![0](path))
    expect(view.state.doc.toString()).toBe('from outside')
    expect(undo().disabled).toBe(true)
  })
  it.each(['.json', '.txt'])(
    'reads the live %s buffer with the same envelope as Save',
    async (ext) => {
      const { container, stubs } = await mountApp('/notes' + ext, '\uFEFF{\r\n  "x": 1\r\n}')
      const view = EditorView.findFromDOM(container.querySelector('.cm-editor')!)!
      const at = view.state.doc.toString().indexOf('1')
      await act(async () => view.dispatch({ changes: { from: at, to: at + 1, insert: '2' } }))
      const expected = '\uFEFF{\r\n  "x": 2\r\n}'
      expect(stubs.provideText.mock.calls.at(-1)![0]()).toBe(expected)
      stubs.onReadTextRequest.mock.calls.at(-1)![0]()
      expect(stubs.sendReadTextResult).toHaveBeenLastCalledWith({ text: expected })
      expect(stubs.save).not.toHaveBeenCalled()
    },
  )

  it('writes the edited text as plain text: same line endings, no front matter, same path', async () => {
    // the contract fixture: a line that looks like front matter, emphasis and a list
    const raw = '---\r\n*x*\r\n1. first\r\n'
    const { container, stubs } = await mountApp('/home/u/notes.txt', raw)
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    expect(view.state.doc.toString()).toBe('---\n*x*\n1. first\n')
    await act(async () => view.dispatch({ changes: { from: 0, insert: 'note\n' } }))
    const save = container.querySelector<HTMLButtonElement>('button.qa-btn[aria-label="Save"]')!
    await act(async () => save.click())
    for (let i = 0; i < 5; i++) await act(async () => await new Promise((r) => setTimeout(r, 10)))
    expect(stubs.save).toHaveBeenCalledTimes(1)
    const request = stubs.save!.mock.calls[0]![0] as Record<string, unknown>
    expect(request.text).toBe('note\r\n---\r\n*x*\r\n1. first\r\n')
    expect(request.mode).toBe('save')
    expect(request.imageSources).toEqual([])
    // no name is proposed: main keeps the opened .txt path
    expect(request.suggestedName).toBeUndefined()
  })
})

describe('live Markdown source text', () => {
  it('keeps a reference definition typed while a slow save is running', async () => {
    const { container, stubs } = await mountApp('/notes.md', 'See [plan].\n')
    const click = (selector: string) =>
      act(async () => container.querySelector<HTMLButtonElement>(selector)!.click())
    const type = async (value: string) => {
      const pane = container.querySelector<HTMLTextAreaElement>('.source-textarea')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
          pane,
          value,
        )
        pane.dispatchEvent(new Event('input', { bubbles: true }))
      })
      // past the delay after which the pane is applied to the document
      await act(async () => await new Promise((r) => setTimeout(r, 400)))
    }
    await click('.rb-btn[aria-label="Source"]')
    await type('See the [plan].\n')
    let finish!: () => void
    stubs.save!.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ ok: true, path: '/notes.md' }))),
    )
    await click('button.qa-btn[aria-label="Save"]')
    const withDefinition = 'See the [plan].\n\n[plan]: https://example.com/plan\n'
    await type(withDefinition)
    await act(async () => finish())
    await click('button.qa-btn[aria-label="Save"]')
    expect(stubs.save!.mock.calls.at(-1)![0].text).toBe(withDefinition)
  })
  it.each([false, true])(
    'preserves pending source spelling and CRLF through save (round trip: %s)',
    async (enabled) => {
      localStorage.setItem('mdapp.experimentalRoundTrip', enabled ? '1' : '0')
      cleanups.push(() => localStorage.removeItem('mdapp.experimentalRoundTrip'))
      const original = '\uFEFF# Title\r\n\r\n*same*'
      const expected = original.replace('*same*', '_same_')
      const { container, stubs } = await mountApp('/notes.md', original)
      await act(async () =>
        container.querySelector<HTMLButtonElement>('.rb-btn[aria-label="Source"]')!.click(),
      )
      const pane = container.querySelector<HTMLTextAreaElement>('.source-textarea')!
      const edited = pane.value.replace('*same*', '_same_')
      expect(edited).toBe(expected.replaceAll('\r\n', '\n'))
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
          pane,
          edited,
        )
        pane.dispatchEvent(new Event('input', { bubbles: true }))
        expect.soft(stubs.provideText.mock.calls.at(-1)![0]()).toBe(expected)
        stubs.onReadTextRequest.mock.calls.at(-1)![0]()
        expect.soft(stubs.sendReadTextResult).toHaveBeenLastCalledWith({ text: expected })
        expect(stubs.save).not.toHaveBeenCalled()
      })
      await act(async () =>
        container.querySelector<HTMLButtonElement>('button.qa-btn[aria-label="Save"]')!.click(),
      )
      expect(stubs.save.mock.calls.at(-1)![0].text).toBe(expected)
      expect(stubs.provideText.mock.calls.at(-1)![0]()).toBe(expected)
    },
  )
})
