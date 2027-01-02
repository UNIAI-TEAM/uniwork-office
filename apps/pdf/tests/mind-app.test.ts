// @vitest-environment jsdom
// UNI-3062: a Mind turn in the whole PDF app. Autosave leaves its undo step alone for five minutes,
// also past a later question that only reads; closing still asks and writes it. A page operation the
// person stopped writes nothing, and a picture tool that waits still lands in the turn's one step.
import { afterEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PDFDocument } from 'pdf-lib'
import { ack } from '../../../packages/ui/src/ai-uniwork-composer/ack-store'
import { answer, clientTools, fakeHost } from '../../../packages/ui/tests/mind-document-kit'
import { mindText } from '../../../packages/ui/src/strings-mind-document'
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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

type Call = { id: string; name: string; input: Record<string, unknown>; needs_person?: boolean }
const ADD_A_PAGE: Call = { id: 'a', name: 'insert_blank_page', input: { after_page: 1 } }
const LONG = { timeout: 10_000, interval: 100 }

/** the App on a one-page file, its AI dock the document's Mind */
async function openApp(extra: Record<string, unknown> = {}, lines: string[] = []) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([300, 300])
  lines.forEach((line, i) => page.drawText(line, { x: 20, y: 250 - i * 30, size: 12 }))
  let bytes = await pdf.save()
  const { host: mind } = fakeHost()
  let closeSave!: (request: { origin: 'user'; closing: true }) => void
  let stop: (() => void) | undefined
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
      // the open above read this; a save that finds another takes the file for replaced
      mtimeMs: 1,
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
    mindRun: (running: boolean, end?: () => void) => {
      if (running) stop = end
    },
    save,
    ...extra,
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

  /** one question, answered with `calls` and then in words */
  const ask = async (calls: Call[]) => {
    const words = answer('Xong.')
    mind.routes.segments[0] = [calls.length ? { frames: [clientTools(1, 1, calls)] } : words]
    mind.routes.segments[1] = [answer('Xong.')]
    const box = await vi.waitFor(() => {
      const field = host.querySelector('textarea')
      expect(field).toBeTruthy()
      return field!
    }, LONG)
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      set.call(box, 'Do it')
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // the panel takes a question once it has opened the document's chat
    const asked = mind.routes.starts.length
    await vi.waitFor(async () => {
      await act(async () => {
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      expect(mind.routes.starts.length).toBe(asked + 1)
    }, LONG)
  }
  const press = async (key: string) => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }))
    })
  }
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  return {
    server: mind.routes,
    save,
    dirty,
    ask,
    press,
    button,
    closeSave: () => act(async () => closeSave({ origin: 'user', closing: true })),
    stop: () => act(async () => stop!()),
    /** the window loses focus, which is when autosave looks */
    blur: () => act(async () => void window.dispatchEvent(new Event('blur'))),
    text: () => host.textContent ?? '',
  }
}

it('keeps a Mind turn from autosave for a while, and still asks and writes it on close', async () => {
  const app = await openApp()
  const edited = () => vi.waitFor(() => expect(app.dirty.at(-1)).toBe(true), LONG)
  const byKey = mindText('en', 'undoKeysDocument', { keys: 'Ctrl+Z' })

  // a save of the person's own opts the file into autosave
  await app.ask([ADD_A_PAGE])
  await edited()
  await app.press('s')
  await vi.waitFor(() => expect(app.dirty.at(-1)).toBe(false), LONG)
  expect(app.save).toHaveBeenCalledTimes(1)

  await app.ask([ADD_A_PAGE])
  await edited()
  await vi.waitFor(() => expect(app.text()).toContain(byKey), LONG)
  await app.blur()
  expect(app.save).toHaveBeenCalledTimes(1)

  // a question that only reads changes nothing of that
  await app.ask([])
  await vi.waitFor(() => expect(app.server.starts).toHaveLength(3), LONG)
  await app.blur()
  expect(app.save).toHaveBeenCalledTimes(1)

  // five minutes on, autosave writes the turn
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000 + 1000)
  await app.blur()
  await vi.waitFor(() => expect(app.save).toHaveBeenCalledTimes(2), LONG)
  await vi.waitFor(() => expect(app.dirty.at(-1)).toBe(false), LONG)
  clock.mockRestore()

  // before that, unsaved: the close prompt asks, and its Save writes the turn
  await app.ask([ADD_A_PAGE])
  await edited()
  await vi.waitFor(() => expect(app.text()).toContain(byKey), LONG)
  await app.blur()
  expect(app.save).toHaveBeenCalledTimes(2)
  await app.closeSave()
  await vi.waitFor(() => expect(app.save).toHaveBeenCalledTimes(3), LONG)
  expect(app.save.mock.calls[2]![0].blankPages).toHaveLength(1)
}, 60_000)

it('writes no file for a page operation stopped while the file was being kept', async () => {
  let kept!: (reply: { ok: true; snapshot: string }) => void
  const setPageSize = vi.fn(async () => ({ ok: true }))
  const app = await openApp({
    snapshotFile: () => new Promise((resolve) => (kept = resolve)),
    dropSnapshots: async () => {},
    setPageSize,
  })

  await app.ask([{ id: 's', name: 'set_page_size', input: { preset: 'A4' } }])
  await vi.waitFor(() => expect(app.button('Confirm')).toBeTruthy(), LONG)
  await act(async () => app.button('Confirm')!.click())
  await vi.waitFor(() => expect(kept).toBeTruthy(), LONG)
  await app.stop()
  await act(async () => kept({ ok: true, snapshot: 'before' }))

  expect(setPageSize).not.toHaveBeenCalled()
}, 60_000)

it('puts no cleared redaction mark back by the undo key', async () => {
  const app = await openApp({}, ['Email: an@example.com', 'Phone: 0912 345 678'])
  const mark = async (pattern: string, turns: number) => {
    const input = { patterns: [pattern], mark: true }
    await app.ask([{ id: pattern, name: 'find_sensitive_info', input }])
    await vi.waitFor(() => expect(app.server.sent).toHaveLength(turns), LONG)
  }
  await mark('email', 1)
  await mark('phone', 2)
  await act(async () => app.button('Annotate')!.click())
  await vi.waitFor(() => expect(app.button('Clear marks')).toBeTruthy(), LONG)

  await act(async () => app.button('Clear marks')!.click())
  await app.press('z')

  expect(app.button('Clear marks')).toBeUndefined()
}, 60_000)

it('does not put a file back over the one opened while its rewrite was being read', async () => {
  let written = false
  let release: (() => void) | undefined
  let open!: (path: string) => void
  const extra = {
    snapshotFile: async () => ({ ok: true, snapshot: 'kept' }),
    dropSnapshots: async () => {},
    setPageSize: async () => {
      written = true
      return { ok: true }
    },
    // the first read after the write is held open
    listStaticFormFills: () =>
      written && !release
        ? new Promise((resolve) => (release = () => resolve([])))
        : Promise.resolve([]),
    onReloadRequest: (handler: typeof open) => {
      open = handler
      return () => {}
    },
  }
  const app = await openApp(extra, ['Email: an@example.com'])

  await app.ask([{ id: 's', name: 'set_page_size', input: { preset: 'A4' } }])
  await vi.waitFor(() => expect(app.button('Confirm')).toBeTruthy(), LONG)
  await act(async () => app.button('Confirm')!.click())
  await vi.waitFor(() => expect(release).toBeTruthy(), LONG)
  await app.stop()
  await act(async () => open('/docs/b.pdf'))
  // something pending on the other document, which adopting a file again would drop
  await app.ask([
    { id: 'm', name: 'find_sensitive_info', input: { patterns: ['email'], mark: true } },
  ])
  await act(async () => app.button('Annotate')!.click())
  await vi.waitFor(() => expect(app.button('Clear marks')).toBeTruthy(), LONG)

  await act(async () => {
    release!()
    await new Promise((resolve) => setTimeout(resolve, 500))
  })

  expect(app.button('Clear marks')).toBeTruthy()
}, 60_000)

/** an edit the server holds for a press, as it does every one in "ask" */
const held = (id: string, after: number): Call => ({
  id,
  name: 'insert_blank_page',
  input: { after_page: after },
  needs_person: true,
})

/** one turn that waits at its card; answers with what the model was told once `answer` was done */
async function atTheCard(answer: (app: Awaited<ReturnType<typeof openApp>>) => Promise<void>) {
  let reread!: (path: string) => void
  const onReloadRequest = (handler: typeof reread) => {
    reread = handler
    return () => {}
  }
  const app = await openApp({ onReloadRequest })
  await app.ask([held('a', 1), held('b', 2)])
  await vi.waitFor(() => expect(app.button('Change')).toBeTruthy(), LONG)
  expect(app.text()).toContain('Add content, a new page after page 1')
  expect(app.dirty.at(-1)).toBe(false)
  await answer({ ...app, reread: () => act(async () => reread('/docs/a.pdf')) } as never)
  await vi.waitFor(() => expect(app.server.sent).toHaveLength(1), LONG)
  return { app, results: app.server.sent[0]!.results.map((r) => r.content) }
}

it('edits nothing before the press, and every edit of the card after it', async () => {
  const { app, results } = await atTheCard(async (app) => {
    await act(async () => app.button('Change')!.click())
  })

  // the second still runs: what the first changed is not the person's change
  expect(results.filter((r) => r.startsWith('Inserted'))).toHaveLength(2)
  await vi.waitFor(() => expect(app.dirty.at(-1)).toBe(true), LONG)
}, 60_000)

it('edits nothing when the person says no', async () => {
  const { app, results } = await atTheCard(async (app) => {
    await act(async () => app.button('Don’t')!.click())
  })

  expect(results.join()).toMatch(/did not agree/)
  expect(app.dirty.at(-1)).toBe(false)
}, 60_000)

/** an edit made without a card, then a card, then the person's own save while it waits */
async function savedUnderACard(first: Call, second: Call = held('b', 1)) {
  const app = await openApp()
  await app.ask([first])
  await vi.waitFor(() => expect(app.dirty.at(-1)).toBe(true), LONG)
  await app.ask([second])
  await vi.waitFor(() => expect(app.button('Change')).toBeTruthy(), LONG)
  await app.press('s')
  await vi.waitFor(() => expect(app.save).toHaveBeenCalledTimes(1), LONG)
  await vi.waitFor(() => expect(app.dirty.at(-1)).toBe(false), LONG)
  await act(async () => app.button('Change')!.click())
  await vi.waitFor(() => expect(app.server.sent).toHaveLength(2), LONG)
  return app.server.sent[1]!.results[0]!.content
}

it('keeps the card good across a save that moves nothing', async () => {
  const watermark = { id: 'w', name: 'set_watermark', input: { text: 'DRAFT' } }
  expect(await savedUnderACard(watermark)).toMatch(/^Inserted/)
}, 60_000)

it('drops the card at a save that moved the pages it names', async () => {
  expect(await savedUnderACard(ADD_A_PAGE)).toMatch(/file changed/)
}, 60_000)

it('drops a card that takes the watermark away once a save wrote it', async () => {
  const watermark = (id: string, text: string): Call => ({
    id,
    name: 'set_watermark',
    input: { text },
    needs_person: text === '',
  })

  expect(await savedUnderACard(watermark('w', 'DRAFT'), watermark('r', ''))).toMatch(/file changed/)
}, 60_000)

it('drops the card while a save that moves its pages is still writing', async () => {
  const save = vi.fn(() => new Promise<{ ok: boolean }>(() => {}))
  const app = await openApp({ save })
  await app.ask([ADD_A_PAGE])
  await vi.waitFor(() => expect(app.dirty.at(-1)).toBe(true), LONG)
  await app.ask([held('b', 1)])
  await vi.waitFor(() => expect(app.button('Change')).toBeTruthy(), LONG)
  await app.press('s')
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1), LONG)
  await act(async () => app.button('Change')!.click())
  await vi.waitFor(() => expect(app.server.sent).toHaveLength(2), LONG)

  expect(app.server.sent[1]!.results[0]!.content).toMatch(/file changed/)
}, 60_000)

it('writes no file when it was read again while the confirmation waited', async () => {
  const setPageSize = vi.fn(async () => ({ ok: true }))
  let reread!: (path: string) => void
  const app = await openApp({
    setPageSize,
    onReloadRequest: (handler: typeof reread) => {
      reread = handler
      return () => {}
    },
  })
  await app.ask([{ id: 's', name: 'set_page_size', input: { preset: 'A4' } }])
  await vi.waitFor(() => expect(app.button('Confirm')).toBeTruthy(), LONG)
  await act(async () => reread('/docs/a.pdf'))
  await vi.waitFor(() => expect(app.button('Confirm')).toBeTruthy(), LONG)
  await act(async () => app.button('Confirm')!.click())
  await vi.waitFor(() => expect(app.server.sent).toHaveLength(1), LONG)

  expect(app.server.sent[0]!.results[0]!.content).toMatch(/file changed/)
  expect(setPageSize).not.toHaveBeenCalled()
}, 60_000)

it('edits nothing when the file was read again while the card waited', async () => {
  const { app, results } = await atTheCard(async (app) => {
    await (app as typeof app & { reread(): Promise<void> }).reread()
    await vi.waitFor(() => expect(app.button('Change')).toBeTruthy(), LONG)
    await act(async () => app.button('Change')!.click())
  })

  expect(results.join()).toMatch(/file changed/)
  expect(app.dirty.at(-1)).toBe(false)
}, 60_000)

it('flips a picture of the page in the turn’s one step', async () => {
  // the pixel work of a browser, which jsdom has none of
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 2
      naturalHeight = 2
      onload?: () => void
      set src(_: string) {
        queueMicrotask(() => this.onload?.())
      }
    },
  )
  const context = {
    drawImage: () => {},
    getImageData: () => ({ data: new Uint8ClampedArray(16), width: 2, height: 2 }),
    putImageData: () => {},
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,BBBB')
  vi.stubGlobal(
    'ImageData',
    class {
      constructor(readonly data: Uint8ClampedArray) {}
    },
  )
  const app = await openApp({
    listPageImages: async () => [{ pageIndex: 0, rect: [10, 10, 60, 60], aboveText: false }],
    pageImagePng: async () => 'AAAA',
  })

  const input = { page: 1, image_number: 1, axis: 'horizontal' }
  await app.ask([{ id: 'f', name: 'flip_image', input }])
  await vi.waitFor(() => expect(app.dirty.at(-1)).toBe(true), LONG)
  await vi.waitFor(() => expect(app.server.sent).toHaveLength(1), LONG)
  expect(app.server.sent[0]!.results[0]!.is_error).toBeFalsy()
  await app.press('z')

  await vi.waitFor(() => expect(app.dirty.at(-1)).toBe(false), LONG)
}, 60_000)
