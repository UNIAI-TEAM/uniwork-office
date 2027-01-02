// "Hide from AI" through the whole app: the dialog must not propose the words being hidden as
// the label, because the label is what the model sees and Enter submits it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorView } from '@codemirror/view'
import App from '../src/renderer/App'
import { resetForTest } from '../src/renderer/capabilities'
import { LocaleProvider, t } from '../src/renderer/i18n/locale'

vi.mock('../src/renderer/ai/AiPanel', () => ({
  AiPanel: () => null,
}))

const SECRET = '13800138000'
const RAW = `<!doctype html><html><body><p>Call ${SECRET} now</p></body></html>`

const store = new Map<string, string>()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  })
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
const cleanups: Array<() => void> = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetForTest()
})

async function mountApp() {
  resetForTest()
  const stubs: Record<string, (...args: unknown[]) => unknown> = {
    consumePending: vi.fn(async () => '/u/page.html'),
    getPreviewInfo: vi.fn(async () => ({ url: 'about:blank' })),
    readFile: vi.fn(async () => RAW),
    uniworkState: vi.fn(async () => ({ bound: false, readOnly: false })),
    connectPreview: vi.fn(() => ({ post: () => {}, close: () => {} })),
  }
  const api = new Proxy(stubs, {
    get(target, prop: string) {
      if (prop === 'capabilities') return { platform: 'web', htmlPreviewScripts: true }
      if (prop === 'consumeRecovered' || prop === 'provideText') return undefined
      if (prop in target) return target[prop]
      target[prop] = /^on[A-Z]/.test(prop) ? vi.fn(() => () => {}) : vi.fn(async () => undefined)
      return target[prop]
    },
  })
  ;(window as unknown as { htmlApi: unknown }).htmlApi = api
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
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
  return { container, view }
}

describe('"Hide from AI" in the source view', () => {
  it('proposes a numbered name, never the hidden words, as the label', async () => {
    const { container, view } = await mountApp()
    const from = view.state.doc.toString().indexOf(SECRET)
    await act(async () =>
      view.dispatch({ selection: { anchor: from, head: from + SECRET.length } }),
    )
    await act(async () => {
      view.dom.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    })
    const item = container.querySelector<HTMLButtonElement>('.source-ctx-item')!
    expect(item.textContent).toBe(t('redactMenuLabel'))
    await act(async () => item.click())

    const input = container.querySelector<HTMLInputElement>('.redact-dialog-input')!
    expect(input.value).toBe('Hidden content 1')
    expect(container.querySelector('.redact-dialog-preview')!.textContent).not.toContain(SECRET)
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    const marked = view.state.doc.toString()
    expect(marked).toContain('data-gx-redact="Hidden content 1"')
    expect(marked).toContain(SECRET)
    expect(container.querySelector('.redact-dialog')).toBeNull()

    // the hidden words again: the one item shows them, and says so
    const at = marked.indexOf(SECRET)
    await act(async () => view.dispatch({ selection: { anchor: at, head: at + SECRET.length } }))
    await act(async () => {
      view.dom.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    })
    const show = container.querySelector<HTMLButtonElement>('.source-ctx-item')!
    expect(show.textContent).toBe(t('redactShowLabel'))
    await act(async () => show.click())
    expect(view.state.doc.toString()).not.toContain('data-gx-redact')
    expect(view.state.doc.toString()).toContain(SECRET)
    expect(container.querySelector('.redact-dialog')).toBeNull()
  })
})
