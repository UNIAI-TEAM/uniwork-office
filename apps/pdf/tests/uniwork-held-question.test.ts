// @vitest-environment jsdom
// A question handed to the PDF window, through App (which owns the preset) and its real Mind panel,
// while the notice does not know yet.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { PDFDocument } from 'pdf-lib'
import { afterAll, beforeAll, beforeEach, describe, vi } from 'vitest'
import App from '../src/renderer/App'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { agentRuns } from '../../../packages/ui/tests/helpers/fake-agent-loop'
import {
  held,
  heldQuestionScenarios,
  heldSettle,
  startQuestionScenarios,
  typeInto,
  untilShown,
} from '../../../packages/ui/tests/helpers/held-question-journey'

vi.mock('@genoffice/agent-core', async (orig) =>
  (await import('../../../packages/ui/tests/helpers/fake-agent-loop')).fakeAgentCore(await orig()),
)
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

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  class NoObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', NoObserver)
  vi.stubGlobal('ResizeObserver', NoObserver)
  Element.prototype.scrollTo = () => {}
  Element.prototype.scrollIntoView = () => {}
  HTMLCanvasElement.prototype.getContext = () => null
  window.matchMedia ??= () =>
    ({ matches: false, addEventListener() {}, removeEventListener() {} }) as never
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
  agentRuns.length = 0
  localStorage.clear()
})

describe('a question handed over to PDF before the notice knows', () => {
  heldQuestionScenarios(
    async (world) => {
      const pdf = await PDFDocument.create()
      pdf.addPage([300, 300])
      const bytes = await pdf.save()
      let fire: (preset: { text: string; autoRun: boolean }) => void
      let reload: (path: string) => void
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
        getAiSettings: () => world.preRun({ provider: 'uniwork', providers: {} }),
        uniworkState: world.uniworkState,
        onAiPreset: (handler: typeof fire) => {
          fire = handler
          return () => {}
        },
        onReloadRequest: (handler: typeof reload) => {
          reload = handler
          return () => {}
        },
      }
      Object.assign(window, {
        pdfApi: new Proxy(api, {
          get: (known, name: string) =>
            name === 'capabilities'
              ? undefined
              : (known[name] ?? (name.startsWith('on') ? () => () => {} : async () => undefined)),
        }),
      })
      const container = document.body.appendChild(document.createElement('div'))
      const root = createRoot(container)
      await act(async () =>
        root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App))),
      )
      await heldSettle()
      const input = () => container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
      return {
        fire: async (text) => {
          await act(async () => fire({ text, autoRun: true }))
          await heldSettle()
        },
        fireTogether: async (first, second) => {
          await act(async () => {
            fire({ text: first, autoRun: true })
            fire({ text: second, autoRun: true })
          })
          await heldSettle()
        },
        openOther: async () => {
          await act(async () => reload('/docs/b.pdf'))
          await heldSettle()
        },
        runs: () => agentRuns,
        box: () => input().value,
        type: (text) => typeInto(input(), text),
        unmount: () => {
          act(() => root.unmount())
          container.remove()
        },
      }
    },
    { startCanFail: true },
  )
})

describe('the question PDF starts with', () => {
  startQuestionScenarios(
    async (world) => {
      const pdf = await PDFDocument.create()
      pdf.addPage([300, 300])
      const bytes = await pdf.save()
      const first = held<void>()
      const question = held<unknown>()
      let reload: (path: string) => void
      const api: Record<string, unknown> = {
        consumePending: async () => '/docs/a.pdf',
        consumeAiPreset: () => question.promise,
        readFileChunk: async (path: string, start: number, end: number) => {
          if (path === '/docs/a.pdf') await first.promise
          return { data: bytes.slice(start, end), fileSize: bytes.length }
        },
        getDefaultZoom: async () => 'width',
        listStaticFormFills: async () => [],
        listDigitalSignatures: async () => [],
        listPageImages: async () => [],
        provideSaveRequest: () => () => {},
        getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
        uniworkState: world.uniworkState,
        onReloadRequest: (handler: typeof reload) => {
          reload = handler
          return () => {}
        },
      }
      Object.assign(window, {
        pdfApi: new Proxy(api, {
          get: (known, name: string) =>
            name === 'capabilities'
              ? undefined
              : (known[name] ?? (name.startsWith('on') ? () => () => {} : async () => undefined)),
        }),
      })
      const container = document.body.appendChild(document.createElement('div'))
      const root = createRoot(container)
      await act(async () =>
        root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App))),
      )
      const ready = () => !!container.querySelector('textarea.ai-input')
      return {
        answerStart: async (text) => {
          await act(async () => question.give({ text, autoRun: true }))
        },
        load: async () => {
          await act(async () => first.give())
          await untilShown(ready)
        },
        openOther: async () => {
          await act(async () => reload('/docs/b.pdf'))
          await untilShown(ready)
        },
        runs: () => agentRuns,
        box: () => container.querySelector<HTMLTextAreaElement>('textarea.ai-input')?.value ?? '',
        unmount: () => {
          act(() => root.unmount())
          container.remove()
        },
      }
    },
    { waitsBeforeTaking: false },
  )
})
