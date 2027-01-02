// @vitest-environment jsdom
// A question handed to the HTML window, through App (which owns the preset) and its real Mind panel,
// while the notice does not know yet.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, beforeEach, describe, vi } from 'vitest'
import App from '../src/renderer/App'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { agentRuns } from '../../../packages/ui/tests/helpers/fake-agent-loop'
import {
  heldQuestionScenarios,
  heldSettle,
  typeInto,
} from '../../../packages/ui/tests/helpers/held-question-journey'

vi.mock('@genoffice/agent-core', async (orig) =>
  (await import('../../../packages/ui/tests/helpers/fake-agent-loop')).fakeAgentCore(await orig()),
)

const PAGE = '<!doctype html><html><head><title>Plan</title></head><body><p>x</p></body></html>'

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const zeroRects = () => [] as unknown as DOMRectList
  Range.prototype.getClientRects ||= zeroRects
  Range.prototype.getBoundingClientRect ||= () => new DOMRect()
  Element.prototype.getClientRects ||= zeroRects
  Element.prototype.scrollTo ??= () => {}
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
  agentRuns.length = 0
})

describe('a question handed over to HTML before the notice knows', () => {
  heldQuestionScenarios(
    async (world) => {
      let fire: (preset: { text: string; autoRun: boolean }) => void
      let rename: (path: string) => void
      const api: Record<string, unknown> = {
        consumePending: async () => '/home/u/a.html',
        readFile: async () => PAGE,
        getPreviewInfo: async () => ({ url: 'about:blank' }),
        getAiSettings: () => world.preRun({ provider: 'uniwork', providers: {} }),
        uniworkState: world.uniworkState,
        ...world.files,
        consumeAiPreset: async () => null,
        onAiPreset: (handler: typeof fire) => {
          fire = handler
          return () => {}
        },
        onFileRenamed: (handler: typeof rename) => {
          rename = handler
          return () => {}
        },
      }
      Object.assign(window, {
        htmlApi: new Proxy(api, {
          get: (known, name: string) =>
            ['capabilities', 'consumeRecovered', 'provideText'].includes(name)
              ? undefined
              : (known[name] ?? (/^on[A-Z]/.test(name) ? () => () => {} : async () => undefined)),
        }),
      })
      const container = document.body.appendChild(document.createElement('div'))
      const root = createRoot(container)
      await act(async () => {
        root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App)))
      })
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
          await act(async () => rename('/home/u/b.html'))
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
    {
      attaches: true,
      regenerates: true,
      startCanFail: true,
      restoresFiles: true,
      stopGivesBack: false,
    },
  )
})
