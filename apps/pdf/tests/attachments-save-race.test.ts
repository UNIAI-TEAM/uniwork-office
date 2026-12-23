/** An attachment added while a save is still running must stay pending, not vanish. */
import { afterEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PDFDocument } from 'pdf-lib'
import App from '../src/renderer/App'
import { LocaleProvider } from '../src/renderer/i18n/locale'

vi.mock('../src/renderer/open-document', async () => {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const { createRequire } = await import('node:module')
  const { pathToFileURL } = await import('node:url')
  const worker = createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
  const load = (bytes: Uint8Array) => {
    // the app points this at a bundler URL, which Node cannot import
    GlobalWorkerOptions.workerSrc = pathToFileURL(worker).href
    return getDocument({ data: bytes.slice() })
  }
  return {
    loadPdfForView: load,
    withLoadedPdf: async (bytes: Uint8Array, _: unknown, run: (doc: unknown) => unknown) => {
      const task = load(bytes)
      try {
        return await run(await task.promise)
      } finally {
        await task.destroy()
      }
    },
  }
})

let root: Root
let host: HTMLDivElement
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

/** Layout APIs jsdom leaves out; nothing here depends on what they measure */
class NoObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { IntersectionObserver: NoObserver, ResizeObserver: NoObserver })
Element.prototype.scrollTo = () => {}
Element.prototype.scrollIntoView = () => {}
HTMLCanvasElement.prototype.getContext = () => null
window.matchMedia ??= () =>
  ({ matches: false, addEventListener() {}, removeEventListener() {} }) as never

it('keeps an attachment added while the save was still writing', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const pdf = await PDFDocument.create()
  pdf.addPage([300, 300])
  const bytes = await pdf.save()
  let finishSave!: () => void
  const api: Record<string, unknown> = {
    consumePending: async () => '/docs/a.pdf',
    readFileChunk: async (_: string, start: number, end: number) => ({
      data: bytes.slice(start, end),
      fileSize: bytes.length,
    }),
    getDefaultZoom: async () => 'width',
    listStaticFormFills: async () => [],
    listDigitalSignatures: async () => [],
    listPageImages: async () => [],
    provideSaveRequest: () => () => {},
    pickAttachmentFile: vi
      .fn()
      .mockResolvedValueOnce({ ok: true, name: 'first.txt', bytesBase64: 'YQ==', size: 1 })
      .mockResolvedValueOnce({ ok: true, name: 'second.txt', bytesBase64: 'Yg==', size: 1 }),
    save: vi.fn(() => new Promise((done) => (finishSave = () => done({ ok: true })))),
  }
  Object.assign(window, {
    pdfApi: new Proxy(api, {
      get: (t, key: string) =>
        key in t ? t[key] : key.startsWith('on') ? () => () => {} : vi.fn(async () => undefined),
    }),
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App))),
  )
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  const click = async (label: string) => {
    await vi.waitFor(() =>
      expect(
        button(label)?.disabled,
        label + ' in: ' + [...host.querySelectorAll('button')].map((b) => b.textContent).join('|'),
      ).toBe(false),
    )
    await act(async () => button(label)!.click())
  }
  const panel = () => host.querySelector('.pdf-attachments')?.textContent ?? host.textContent!

  await click('View')
  await click('Attachments')
  await click('Add file')
  await vi.waitFor(() => expect(panel()).toContain('first.txt'))
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))
  })
  await vi.waitFor(() => expect(api.save).toHaveBeenCalled())
  await click('Add file')
  await vi.waitFor(() => expect(panel()).toContain('second.txt'))
  await act(async () => finishSave())
  await new Promise((r) => setTimeout(r, 2500))

  expect(panel()).toContain('second.txt')
  expect(panel()).not.toContain('first.txt')
})
