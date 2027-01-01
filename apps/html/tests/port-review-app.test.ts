// Paths of the ported HTML commits that a review found broken: presenting from the source view,
// the preview's selection after the source cursor of a large page drops it, and the selection a
// preview click makes on an element with a huge attribute.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorView } from '@codemirror/view'
import App from '../src/renderer/App'
import { buildParseMap } from '../src/renderer/document/parse-map'
import { resetForTest } from '../src/renderer/capabilities'
import { LocaleProvider } from '../src/renderer/i18n/locale'

vi.mock('../src/renderer/ai/AiPanel', () => ({
  AiPanel: () => null,
}))

const COMPUTED = {
  color: '#000000',
  fontSize: '16',
  fontWeight: '400',
  fontStyle: 'normal',
  textAlign: 'start',
  background: '',
  backgroundImage: 'none',
  width: '100',
  height: '20',
  borderRadius: '0',
  padding: '0',
  opacity: '1',
  transform: '',
  marginLeft: '',
  marginRight: '',
  objectFit: 'fill',
}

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
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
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

async function mountApp(raw: string) {
  resetForTest()
  let previewMessage: ((data: unknown) => void) | undefined
  const posted: Array<Record<string, unknown>> = []
  const updatePreview = vi.fn()
  const stubs: Record<string, (...args: unknown[]) => unknown> = {
    consumePending: vi.fn(async () => '/u/page.html'),
    getPreviewInfo: vi.fn(async () => ({ url: 'about:blank' })),
    readFile: vi.fn(async () => raw),
    uniworkState: vi.fn(async () => ({ bound: false, readOnly: false })),
    updatePreview,
    connectPreview: vi.fn((_win: unknown, handlers: { onMessage: (data: unknown) => void }) => {
      previewMessage = handlers.onMessage
      return {
        post: (msg: Record<string, unknown>) => void posted.push(msg),
        close: () => {},
      }
    }),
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
  const frame = container.querySelector<HTMLIFrameElement>('iframe.preview-frame')!
  await act(async () => {
    frame.dispatchEvent(new Event('load'))
  })
  cleanups.push(() => {
    act(() => root.unmount())
    container.remove()
  })
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
  const select = (sid: number, tag: string) =>
    act(async () => {
      previewMessage!({
        version: 0,
        type: 'gx:select',
        dynamic: false,
        element: {
          sid,
          tag,
          className: '',
          text: '',
          childElementCount: 0,
          rect: { x: 0, y: 0, width: 10, height: 10 },
          computed: COMPUTED,
          textRun: null,
          textRunIndex: -1,
          inlineEditable: false,
        },
      })
    })
  const click = (text: string) =>
    act(async () => {
      const button = [...container.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === text,
      )!
      button.click()
    })
  const sidOf = (tag: string) => buildParseMap(raw, 0).elements.find((e) => e.tag === tag)!.sid
  return { view, select, click, sidOf, posted, updatePreview }
}

describe('presenting from the source view', () => {
  it('shows the text as it is now, not the last preview', async () => {
    const { view, click, updatePreview } = await mountApp(
      '<!doctype html><html><body><p>Old words</p></body></html>',
    )
    await click('Source')
    const at = view.state.doc.toString().indexOf('Old')
    await act(async () => view.dispatch({ changes: { from: at, to: at + 3, insert: 'New' } }))
    await click('Present')
    await click('In this tab')
    expect(String(updatePreview.mock.calls.at(-1)![0])).toContain('New words')
  })
})

describe('a large page in the source view', () => {
  it('tells the preview when the cursor drops its selection', async () => {
    const filler = '<div>filler text of a large page</div>\n'.repeat(9000)
    const raw = `<!doctype html><html><body><p>Hello</p>\n${filler}</body></html>`
    const { view, select, click, sidOf, posted } = await mountApp(raw)
    await select(sidOf('p'), 'p')
    await click('Source')
    posted.length = 0
    await act(async () => {
      view.dispatch({ selection: { anchor: raw.length - 20 } })
      // the source pane reports the caret on the next animation frame
      await new Promise((r) => setTimeout(r, 100))
    })
    expect(posted).toContainEqual({ type: 'gx:select', sid: null })
  }, 60_000)
})

describe('a preview click on an element with a huge attribute', () => {
  it('selects the whole opening tag, not a piece of its data', async () => {
    const img = `<img alt="x" src="data:image/png;base64,${'A'.repeat(20_000)}">`
    const { view, select, sidOf } = await mountApp(
      `<!doctype html><html><body>${img}</body></html>`,
    )
    await select(sidOf('img'), 'img')
    const { from, to } = view.state.selection.main
    expect(view.state.sliceDoc(from, to)).toBe(img)
  })
})
