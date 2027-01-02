/** "Recognize text" asked for by hand makes the recognized text part of the next save, also
 * for the pages the pass on opening had already read. */
import { afterEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PDFDocument } from 'pdf-lib'
import App from '../src/renderer/App'
import { LocaleProvider } from '../src/renderer/i18n/locale'

// jsdom draws nothing: the page bitmap is a stand-in, the pass itself is the app's
vi.mock('../src/renderer/ocr-layer', async (actual) => ({
  ...(await actual<typeof import('../src/renderer/ocr-layer')>()),
  renderPageForOcr: async () => 'png',
}))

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
    StaleSourceError: class extends Error {},
    // the app reads the file by ranges: the mock takes it whole through the same bridge
    loadPdfForView: async (
      api: {
        readFileChunk(
          p: string,
          s: number,
          e: number,
        ): Promise<{ data: Uint8Array; fileSize: number }>
      },
      path: () => string,
    ) => {
      const { fileSize } = await api.readFileChunk(path(), 0, 0)
      const { data } = await api.readFileChunk(path(), 0, fileSize)
      return { task: load(data), fileSize, mtimeMs: 1 }
    },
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

it('reads a page the opening pass already read, and leaves the file unsaved', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const pdf = await PDFDocument.create()
  pdf.addPage([300, 300]) // no text at all: a scanned page
  const bytes = await pdf.save()
  const line = { text: 'delivery note', confidence: 1, box: [0.1, 0.8, 0.9, 0.85] }
  const ocrPage = vi.fn(async () => [line])
  const api: Record<string, unknown> = {
    consumePending: async () => '/docs/scan.pdf',
    readFileChunk: async (_: string, start: number, end: number) => ({
      data: bytes.slice(start, end),
      fileSize: bytes.length,
    }),
    getDefaultZoom: async () => 'width',
    listStaticFormFills: async () => [],
    listDigitalSignatures: async () => [],
    listPageImages: async () => [],
    ocrPage,
    provideSaveRequest: () => () => {},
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
    await vi.waitFor(() => expect(button(label)?.disabled).toBe(false))
    await act(async () => button(label)!.click())
  }
  const saveButton = () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Save"], button[title="Save"]')!

  await vi.waitFor(() => expect(ocrPage).toHaveBeenCalledTimes(1), { timeout: 5000 })
  expect(saveButton().disabled).toBe(true) // the pass on opening changes nothing by itself

  await click('View')
  await click('Recognize text')
  await vi.waitFor(() => expect(ocrPage).toHaveBeenCalledTimes(2), { timeout: 5000 })
  await vi.waitFor(() => expect(saveButton().disabled).toBe(false))
})
