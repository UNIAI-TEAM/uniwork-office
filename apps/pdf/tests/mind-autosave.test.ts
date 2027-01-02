// @vitest-environment jsdom
// UNI-3062: while a Mind turn is the latest undo step, autosave leaves it alone, and closing the
// tab or quitting still has something to ask about and writes the turn when told to.
import { afterEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PDFDocument } from 'pdf-lib'
import { ack } from '../../../packages/ui/src/ai-uniwork-composer/ack-store'
import { answer, clientTools, fakeHost } from '../../../packages/ui/tests/mind-document-kit'
import { applySaveRequest } from '../src/main/save-pdf'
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

const ADD_A_PAGE = { id: 'a', name: 'insert_blank_page', input: { after_page: 1 } }
const turn = { frames: [clientTools(1, 1, [ADD_A_PAGE])] }

it('keeps a Mind turn from autosave, and still asks about and writes it on close', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const pdf = await PDFDocument.create()
  pdf.addPage([300, 300])
  let bytes = await pdf.save()
  const { host: mind } = fakeHost({}, [turn])
  mind.routes.segments[1] = [answer('Xong.')]
  let closeSave!: (request: { origin: 'user'; closing: true }) => void
  const dirty: boolean[] = []
  const save = vi.fn(async (request: Parameters<typeof applySaveRequest>[1]) => {
    bytes = (await applySaveRequest(bytes, request)).bytes
    return { ok: true }
  })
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
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    gskStatus: async () => ({ loggedIn: false }),
    provideSaveRequest: () => () => {},
    setDirty: (value: boolean) => void dirty.push(value),
    sendCloseSaveResult: () => {},
    onCloseSaveRequest: (handler: typeof closeSave) => {
      closeSave = handler
      return () => {}
    },
    uniworkState: async () => ({ bound: false, readOnly: false }),
    mindHost: async () => mind,
    mindKey: () => 'a',
    mindRun: () => {},
    save,
  }
  Object.assign(window, {
    uniworkCloudStatus: {
      get: async () => ({ signedIn: true, accountId: 'a', orgId: 'o', orgName: 'O' }),
    },
    pdfApi: new Proxy(api, {
      get: (t, key: string) =>
        key in t ? t[key] : key.startsWith('on') ? () => () => {} : vi.fn(async () => undefined),
    }),
  })
  ack({ account: 'a', org: 'o' })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App))),
  )

  const ask = async () => {
    const box = await vi.waitFor(() => {
      const field = host.querySelector('textarea')
      expect(field).toBeTruthy()
      return field!
    })
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      set.call(box, 'Add a page')
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // the panel takes a question once it has opened the document's chat
    const asked = mind.routes.starts.length
    await vi.waitFor(
      async () => {
        await act(async () => {
          box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        })
        expect(mind.routes.starts.length).toBe(asked + 1)
      },
      { timeout: 10_000, interval: 200 },
    )
    await vi.waitFor(() => expect(dirty.at(-1)).toBe(true), { timeout: 5000 })
  }
  /** the window loses focus, which is when autosave looks */
  const blur = () => act(async () => void window.dispatchEvent(new Event('blur')))

  // a save of the person's own opts the file into autosave
  await ask()
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))
  })
  await vi.waitFor(() => expect(dirty.at(-1)).toBe(false), { timeout: 5000 })
  expect(save).toHaveBeenCalledTimes(1)

  mind.routes.segments[0] = [turn]
  mind.routes.segments[1] = [answer('Xong.')]
  await ask()
  await blur()
  expect(save).toHaveBeenCalledTimes(1)

  // still unsaved, so the close prompt asks; its Save writes the turn
  expect(dirty.at(-1)).toBe(true)
  await act(async () => closeSave({ origin: 'user', closing: true }))
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
  expect(save.mock.calls[1]![0].blankPages).toHaveLength(1)
})
