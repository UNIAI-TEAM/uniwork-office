/**
 * Two paths of the ported Markdown commits that a review found broken: the source toggle on a
 * file that has no block document, and the page size of a headless export.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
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

const settle = async () => {
  for (let i = 0; i < 20; i++) await act(async () => await new Promise((r) => setTimeout(r, 10)))
}

async function mountApp(path: string, raw: string, extra: Record<string, unknown> = {}) {
  resetForTest()
  const stubs: Record<string, ReturnType<typeof vi.fn>> = {
    consumePending: vi.fn(async () => path),
    readFile: vi.fn(async () => raw),
    uniworkState: vi.fn(async () => ({ bound: false, readOnly: false })),
    provideText: vi.fn(() => () => {}),
    ...(extra as Record<string, ReturnType<typeof vi.fn>>),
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
  await settle()
  cleanups.push(() => {
    act(() => root.unmount())
    container.remove()
  })
  return { container, stubs }
}

describe('the source toggle on a plain text file', () => {
  it('does nothing: the Find panel stays open', async () => {
    const { container } = await mountApp('/notes.txt', 'token')
    const press = (key: string) =>
      act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }))
      })
    await press('f')
    expect(container.querySelector('.find-input')).not.toBeNull()
    await press('e')
    expect(container.querySelector('.find-input')).not.toBeNull()
  })
})

describe('headless PDF export', () => {
  it('prints on the saved page size', async () => {
    let loaded!: (size: string) => void
    const exportPdf = vi.fn(async () => ({ ok: true, path: '/out.pdf' }))
    const { stubs } = await mountApp('/notes.md', '# Title\n', {
      consumeHeadlessExport: vi.fn(async () => '/out.pdf'),
      // the stored preference answers after the document is ready
      getMarkdownPageSize: vi.fn(() => new Promise<string>((resolve) => (loaded = resolve))),
      exportPdf,
    })
    await act(async () => loaded('letter-landscape'))
    await settle()
    expect(stubs.headlessExportDone).toHaveBeenCalledTimes(1)
    expect(exportPdf).toHaveBeenCalledWith(
      expect.objectContaining({ outPath: '/out.pdf', pageSize: { width: 11, height: 8.5 } }),
    )
  })
})
