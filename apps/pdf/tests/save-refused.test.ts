/** S01: a Save the reader asked for that the file refuses goes on to the host's Save As. */
import { afterEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PDFDocument } from 'pdf-lib'
import { applySaveRequest } from '../src/main/save-pdf'
import App from '../src/renderer/App'
import { SAVE_REFUSED_LABELS } from '@genoffice/ui'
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

/** Opens the app on a file whose saves stay running until `finishSave` writes them */
async function openAttachments(attached: string[] = []) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const write = async (from: Uint8Array, request: object) =>
    (await applySaveRequest(from, request as Parameters<typeof applySaveRequest>[1])).bytes
  const pdf = await PDFDocument.create()
  pdf.addPage([300, 300])
  let bytes = await pdf.save()
  if (attached.length) {
    const add = attached.map((name) => ({ name, bytesBase64: 'eA==' }))
    bytes = await write(bytes, {
      path: '/docs/a.pdf',
      markups: [],
      drawings: [],
      formValues: [],
      stamps: [],
      attachments: { add },
    })
  }
  let finish!: (ok: boolean) => Promise<void>
  let closeSave!: (request: { origin: 'user' | 'internal'; closing?: true }) => void
  const requestSaveAs = vi.fn()
  const sendCloseSaveResult = vi.fn()
  const picked = (name: string) => ({ ok: true, name, bytesBase64: 'eA==', size: 1 })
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
    requestSaveAs,
    sendCloseSaveResult,
    onCloseSaveRequest: (handler: typeof closeSave) => {
      closeSave = handler
      return () => {}
    },
    pickAttachmentFile: vi
      .fn()
      .mockResolvedValueOnce(picked('first.txt'))
      .mockResolvedValueOnce(picked('second.txt')),
    save: vi.fn(
      (request: object) =>
        new Promise((done) => {
          finish = async (ok) => {
            if (ok) bytes = await write(bytes, request)
            done(ok ? { ok } : { ok, error: "EACCES: permission denied, open '/docs/a.pdf'" })
          }
        }),
    ),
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
  const row = (name: string) =>
    [...host.querySelectorAll('.pdf-attachment')].find(
      (li) => li.querySelector('.pdf-attachment-name')?.textContent === name,
    )
  /** The remove / keep button of a row */
  const toggle = (name: string) =>
    [...row(name)!.querySelectorAll('button')].at(-1) as HTMLButtonElement
  let saves = 0
  const startSave = async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))
    })
    await vi.waitFor(() => expect(api.save).toHaveBeenCalledTimes(++saves))
  }
  const finishSave = async (ok = true) => {
    await act(() => finish(ok))
    await new Promise((r) => setTimeout(r, 2500))
  }

  await click('View')
  await click('Attachments')
  await vi.waitFor(() => expect(button('Add file')).toBeTruthy())
  for (const name of attached) await vi.waitFor(() => expect(row(name)).toBeTruthy())
  return {
    click,
    startSave,
    finishSave,
    requestSaveAs,
    sendCloseSaveResult,
    closeSave: async (request: Parameters<typeof closeSave>[0]) => {
      await act(async () => closeSave(request))
      await vi.waitFor(() => expect(api.save).toHaveBeenCalledTimes(++saves))
    },
    host: () => host,
  }
}

it('goes on to Save As after a refused Ctrl+S, and says why', async () => {
  const ui = await openAttachments()
  await ui.click('Add file')
  await ui.startSave()
  await ui.finishSave(false)

  expect(ui.requestSaveAs).toHaveBeenCalledOnce()
  expect(ui.host().textContent).toContain(SAVE_REFUSED_LABELS.en)
})

it("goes on to Save As from the menu's Save, and only reports for the close prompt", async () => {
  const ui = await openAttachments()
  await ui.click('Add file')
  await ui.closeSave({ origin: 'user', closing: true })
  await ui.finishSave(false)
  expect(ui.requestSaveAs).not.toHaveBeenCalled()
  expect(ui.sendCloseSaveResult).toHaveBeenLastCalledWith(false)

  await ui.closeSave({ origin: 'internal' })
  await ui.finishSave(false)
  expect(ui.requestSaveAs).not.toHaveBeenCalled()

  await ui.closeSave({ origin: 'user' })
  await ui.finishSave(false)
  expect(ui.requestSaveAs).toHaveBeenCalledOnce()
})
