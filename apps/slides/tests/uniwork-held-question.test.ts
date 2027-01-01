// @vitest-environment jsdom
// A question handed to the Slides window, through App (which owns the preset) and its real Mind
// panel, while the notice does not know yet. Nothing here draws the canvas.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, beforeEach, describe, vi } from 'vitest'

// react-konva's node entry requires the native 'canvas' package
vi.mock('react-konva', () => {
  const stub = () => null
  return {
    Stage: stub,
    Layer: stub,
    Rect: stub,
    Group: stub,
    Transformer: stub,
    Line: stub,
    Arrow: stub,
    Text: stub,
    Ellipse: stub,
    Image: stub,
    Path: stub,
    Circle: stub,
    Arc: stub,
  }
})
vi.mock('../src/renderer/SlideCanvas', async (importOriginal) => {
  const { forwardRef } = await import('react')
  return { ...(await importOriginal<object>()), SlideCanvas: forwardRef(() => null) }
})
vi.mock('@genoffice/agent-core', async (orig) =>
  (await import('../../../packages/ui/tests/helpers/fake-agent-loop')).fakeAgentCore(await orig()),
)

import { App } from '../src/renderer/App'
import { agentRuns } from '../../../packages/ui/tests/helpers/fake-agent-loop'
import {
  heldQuestionScenarios,
  heldSettle,
  typeInto,
} from '../../../packages/ui/tests/helpers/held-question-journey'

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
  window.matchMedia ??= (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }) as MediaQueryList
  Element.prototype.scrollTo ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
  agentRuns.length = 0
  localStorage.clear()
})

const deck = (path: string) => ({
  ok: true,
  path,
  slides: [
    {
      widthPx: 1280,
      heightPx: 720,
      scale: 1,
      nodes: [],
      background: { kind: 'color', color: '#ffffff' },
    },
  ],
  defaultFont: 'Arial',
})

describe('a question handed over to Slides before the notice knows', () => {
  heldQuestionScenarios(async (world) => {
    let fire: (preset: { text: string; autoRun: boolean }) => void
    let open: (result: unknown) => void
    const api: Record<string, unknown> = {
      consumePendingOpen: async () => deck('C:/d/a.pptx'),
      isDirty: async () => false,
      getRecentFiles: async () => [],
      getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
      beginHistoryBatch: () => world.preRun(false),
      getSections: async () => [],
      getComments: async () => [],
      getNotes: async () => '',
      getAnimations: async () => [],
      listFonts: async () => [],
      uniworkState: world.uniworkState,
      onAiPreset: (handler: typeof fire) => {
        fire = handler
        return () => {}
      },
      onOpened: (handler: typeof open) => {
        open = handler
        return () => {}
      },
    }
    Object.assign(window, {
      slidesApi: new Proxy(api, {
        get: (known, name: string) =>
          name === 'capabilities'
            ? undefined
            : (known[name] ?? (name.startsWith('on') ? () => () => {} : async () => null)),
      }),
    })
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    await act(async () => root.render(createElement(App)))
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
        await act(async () => open(deck('C:/d/b.pptx')))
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
  })
})
