/**
 * The page view of a file whose web is blocked (UNI-3062), in the app: what is pushed to the
 * preview, what the note names, what "Cho tải" opens, what is remembered and what an export is
 * told. The Mind's answer reaches the app as `setMindMark`; here the file is remembered as blocked
 * (as a marked conversation leaves it), and the hook's own states are tested on the hook.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import App from '../src/renderer/App'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import type { MindMark } from '../src/renderer/preview/mind-mark'
import { useWebBlock, type WebBlock } from '../src/renderer/preview/use-web-block'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PATH = 'C:/docs/page.html'
const KEY = `htmlapp.webBlock:${PATH}`
const DOC =
  '<!doctype html><html><head></head><body><img src="https://one.example.com/a.png"><a href="https://link.example.com/">x</a></body></html>'
const POLICY = 'http-equiv="Content-Security-Policy"'

let container: HTMLElement
let root: Root
let mounted = false

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  Range.prototype.getClientRects ||= () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ||= () => new DOMRect()
  Element.prototype.scrollTo ||= () => {} // the chat panel beside the page
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  mounted = true
})

afterEach(() => {
  if (mounted) act(() => root.unmount())
  mounted = false
  container.remove()
  localStorage.clear()
  Reflect.deleteProperty(window, 'htmlApi')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

/** `mindHost`: a frame whose host may grant the document's Mind; without it there is none */
async function mountApp(doc = DOC, mindHost?: () => Promise<null>) {
  let exportRequest: (format: 'pdf') => void = () => {}
  const api = {
    consumePending: vi.fn(async () => PATH),
    readFile: vi.fn(async () => doc),
    getPreviewInfo: vi.fn(async () => ({ url: 'html-preview://view-1/' })),
    updatePreview: vi.fn(),
    consumeHeadlessExport: vi.fn(async () => null),
    exportPdf: vi.fn(async () => ({ ok: true as const, canceled: true as const })),
    printHtml: vi.fn(async () => ({ ok: true as const })),
    ...(mindHost ? { mindHost } : {}),
    onExportRequest: (handler: (format: 'pdf') => void) => {
      exportRequest = handler
      return () => {}
    },
  }
  const stubs = api as Record<string, unknown>
  ;(window as unknown as { htmlApi: unknown }).htmlApi = new Proxy(stubs, {
    get(target, prop: string) {
      // the desktop: no capability object, no web preview port, no draft provider, no Mind
      const absent = ['capabilities', 'connectPreview', 'consumeRecovered', 'provideText']
      if (!(prop in target) && [...absent, 'mindHost', 'mindKey', 'mindRun'].includes(prop))
        return undefined
      if (!(prop in target))
        target[prop] = /^on[A-Z]/.test(prop) ? () => () => {} : vi.fn(async () => undefined)
      return target[prop]
    },
  })
  act(() => root.render(createElement(LocaleProvider, { initial: 'vi' }, createElement(App))))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
  return {
    api,
    pushed: () => api.updatePreview.mock.calls.at(-1)! as unknown[],
    frame: () => container.querySelector<HTMLIFrameElement>('iframe.preview-frame')!,
    note: () => container.querySelector<HTMLElement>('.web-block-note'),
    exportPdf: async () => {
      await act(async () => exportRequest('pdf'))
    },
  }
}

describe('App, a file that is not blocked', () => {
  it('previews as before', async () => {
    const { pushed, frame, note, api, exportPdf } = await mountApp()
    expect(pushed()).toHaveLength(1)
    expect(String(pushed()[0])).not.toContain(POLICY)
    expect(frame().getAttribute('sandbox')).toBe(
      'allow-scripts allow-forms allow-popups allow-modals',
    )
    expect(note()).toBeNull()
    await exportPdf()
    expect(api.exportPdf.mock.calls.at(-1)).toEqual([{ html: DOC, suggestedName: 'page' }])
  })
})

describe('App, a file remembered as blocked', () => {
  beforeEach(() => localStorage.setItem(KEY, JSON.stringify({ sites: [] })))

  it('never pushes the page without its policy, and drops popups and forms', async () => {
    const { api, pushed, frame } = await mountApp()
    for (const call of api.updatePreview.mock.calls as unknown[][]) {
      expect(String(call[0])).toContain(POLICY)
      expect(call[1]).toEqual({ sites: [] })
    }
    // its own picture is in the text; its policy opens no site for it
    expect(/content="default-src[^"]*"/.exec(String(pushed()[0]))![0]).not.toContain('https:')
    expect(frame().getAttribute('sandbox')).toBe('allow-scripts allow-modals')
  })

  it('says so, names the sites it loads from, and opens those alone', async () => {
    const { pushed, note, api, exportPdf } = await mountApp()
    expect(note()!.textContent).toContain('Ảnh từ web không tải trong lúc xem trước')
    expect(note()!.textContent).toContain('https://one.example.com')
    expect(note()!.textContent).not.toContain('link.example.com')
    const button = note()!.querySelector('button')!
    expect(button.textContent).toBe('Cho tải')
    await act(async () => button.click())
    expect(pushed()[1]).toEqual({ sites: ['https://one.example.com'] })
    expect(String(pushed()[0])).toContain(
      'img-src data: blob: html-asset: https://one.example.com;',
    )
    expect(note()).toBeNull()
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({
      sites: ['https://one.example.com'],
    })
    await exportPdf()
    expect(api.exportPdf.mock.calls.at(-1)).toEqual([
      { html: DOC, suggestedName: 'page', guard: { sites: ['https://one.example.com'] } },
    ])
  })

  it('asks again for a site it was not asked about', async () => {
    localStorage.setItem(KEY, JSON.stringify({ sites: ['https://one.example.com'] }))
    const { note, pushed } = await mountApp(
      DOC.replace('</body>', '<script src="https://two.example.com/s.js"></script></body>'),
    )
    expect(note()!.textContent).toContain('https://two.example.com')
    expect(note()!.textContent).not.toContain('https://one.example.com')
    expect(pushed()[1]).toEqual({ sites: ['https://one.example.com'] })
    await act(async () => note()!.querySelector('button')!.click())
    expect(pushed()[1]).toEqual({
      sites: ['https://one.example.com', 'https://two.example.com'],
    })
  })
})

describe('App on a host that may grant the Mind', () => {
  it('pushes nothing unguarded until the host says the file has no Mind', async () => {
    let answer: (host: null) => void = () => {}
    const { api, pushed, note } = await mountApp(
      DOC,
      () => new Promise<null>((resolve) => (answer = resolve)),
    )
    expect(api.updatePreview.mock.calls.length).toBeGreaterThan(0)
    for (const call of api.updatePreview.mock.calls as unknown[][])
      expect(String(call[0])).toContain(POLICY)
    // not known yet is no reason to tell the person anything, or to remember
    expect(note()).toBeNull()
    await act(async () => answer(null))
    expect(String(pushed()[0])).not.toContain(POLICY)
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})

describe('useWebBlock', () => {
  let web: WebBlock
  function Probe({ mark, path }: { mark: MindMark; path: string | null }) {
    web = useWebBlock(mark, path)
    return null
  }
  const render = (mark: MindMark, path: string | null) =>
    act(() => root.render(createElement(Probe, { mark, path })))

  it('blocks while the conversation is unread, without remembering', () => {
    render('unknown', PATH)
    expect(web.guardNow()).toEqual({ sites: [] })
    expect(web.noted).toBe(false)
    expect(localStorage.getItem(KEY)).toBeNull()
    render('clean', PATH)
    expect(web.guardNow()).toBeNull()
    expect(web.key).toBe('')
  })

  it('stays blocked for the file after the conversation is marked, whatever comes after', () => {
    render('marked', PATH)
    expect(web.noted).toBe(true)
    render('clean', PATH)
    expect(web.guardNow()).toEqual({ sites: [] })
    render('off', PATH)
    expect(web.guardNow()).toEqual({ sites: [] })
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ sites: [] })
  })

  it('takes the block along when an untitled page is saved or the file gets another name', () => {
    render('marked', null)
    render('clean', PATH)
    expect(localStorage.getItem(KEY)).not.toBeNull()
    render('clean', 'C:/docs/copy.html')
    expect(localStorage.getItem('htmlapp.webBlock:C:/docs/copy.html')).not.toBeNull()
  })

  it('reads what is remembered when a file opens, and keys a web file by its id', () => {
    localStorage.setItem(
      'htmlapp.webBlock:uniwork://files/f1',
      JSON.stringify({ sites: ['https://one.example.com', 'https://*'] }),
    )
    render('off', null)
    expect(web.guardNow()).toBeNull()
    act(() => web.openFile('uniwork://files/f1/Renamed.html'))
    expect(web.guardNow()).toEqual({ sites: ['https://one.example.com'] })
    expect(web.mayOpen('https://one.example.com/x')).toBe(true)
    expect(web.mayOpen('https://two.example.com/x')).toBe(false)
    expect(web.mayOpen('mailto:a@example.com')).toBe(false)
    expect(web.mayFetch('assets/a.png')).toBe(true)
    expect(web.mayFetch('data:image/png;base64,AA')).toBe(true)
    expect(web.mayFetch('https://two.example.com/a.png')).toBe(false)
  })
})
