// App on one file of a pretend disk: its bytes, path and modification time can change under it.
// The test file mocks open-document with `openDocumentMock` of ./app-file-view.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, vi } from 'vitest'
import App from '../../src/renderer/App'
import { LocaleProvider } from '../../src/renderer/i18n/locale'
import { view } from './app-file-view'

export async function makePdf(text = '', pages = 1): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < pages; i++) {
    const page = pdf.addPage([300, 300])
    if (text) page.drawText(text, { x: 20, y: 250, size: 14, font })
  }
  return pdf.save()
}

export const held = () => {
  let release = () => {}
  const promise = new Promise<void>((resolve) => (release = resolve))
  return { promise, release }
}

export const wait = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })

function stubLayout(): void {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    IntersectionObserver: class {
      constructor(private readonly seen: (entries: object[]) => void) {}
      observe(target: Element) {
        queueMicrotask(() => this.seen([{ target, isIntersecting: true }]))
      }
      unobserve() {}
      disconnect() {}
    },
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  })
  Element.prototype.scrollTo = () => {}
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.setPointerCapture = () => {}
  HTMLCanvasElement.prototype.getContext = () => null
  window.matchMedia ??= () =>
    ({ matches: false, addEventListener() {}, removeEventListener() {} }) as never
}

export interface AppFile {
  path: string
  bytes: Uint8Array
  mtime: number
}

export async function openApp(
  bytes: Uint8Array,
  overrides: (file: AppFile) => Record<string, unknown> = () => ({}),
) {
  stubLayout()
  view.gate = null
  view.stales.length = 0
  localStorage.clear()
  const file: AppFile = { path: '/docs/a.pdf', bytes, mtime: 1 }
  const api: Record<string, unknown> = {
    consumePending: async () => file.path,
    readFileChunk: async (path: string, start: number, end: number) => {
      if (path !== file.path) throw new Error('pdf: path not granted to this view')
      return {
        data: file.bytes.slice(start, end),
        fileSize: file.bytes.length,
        mtimeMs: file.mtime,
      }
    },
    getDefaultZoom: async () => 'width',
    listStaticFormFills: async () => [],
    listDigitalSignatures: async () => [],
    listPageImages: async () => [],
    provideSaveRequest: () => () => {},
    // as main answers for pages that hold text: no page's text is read at open
    surveyPages: async () => ({ sparse: [], widgets: [] }),
    canDrawText: async () => true,
    ...overrides(file),
  }
  Object.assign(window, {
    pdfApi: new Proxy(api, {
      get: (known, key: string) =>
        key === 'capabilities'
          ? undefined
          : key in known
            ? known[key]
            : key.startsWith('on')
              ? () => () => {}
              : vi.fn(async () => undefined),
    }),
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root: Root = createRoot(host)
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App))),
  )

  const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector)
  const until = async <T extends Element = HTMLElement>(selector: string): Promise<T> => {
    await vi.waitFor(() => expect($(selector), selector).toBeTruthy(), { timeout: 5000 })
    return $<T>(selector)!
  }
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label,
    )
  const click = async (label: string) => {
    await vi.waitFor(() => expect(button(label)?.disabled, label).toBe(false), { timeout: 5000 })
    await act(async () => button(label)!.click())
  }
  const press = async (key: string) => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }))
    })
  }
  const type = async (box: HTMLInputElement | HTMLTextAreaElement, text: string) => {
    const proto = Object.getPrototypeOf(box) as object
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!
    await act(async () => {
      setter.call(box, text)
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const pointer = async (target: Element, kind: string, x: number, y: number) => {
    await act(async () => {
      target.dispatchEvent(
        new MouseEvent(kind, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: y,
        }),
      )
    })
  }
  /** screen pixels per point of a 300 pt wide page */
  const scale = async () => parseFloat((await until('.pdf-page')).style.width) / 300
  const unmount = async () => {
    await act(async () => root.unmount())
    host.remove()
  }
  await until('.pdf-page')
  return { file, host, api, $, until, button, click, press, type, pointer, scale, unmount }
}
