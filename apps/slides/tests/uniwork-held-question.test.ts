// @vitest-environment jsdom
// A question handed to the Slides window, through App (which owns the preset) and its real Mind
// panel, while the notice does not know yet. Nothing here draws the canvas.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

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
  held,
  heldQuestionScenarios,
  heldSettle,
  heldWorld,
  startQuestionScenarios,
  typeInto,
  untilShown,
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
  heldQuestionScenarios(
    async (world) => {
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
        desktop: world.files,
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
    },
    { attaches: true, regenerates: true },
  )
})

/** the window as the shell opens it: a deck to load and a question queued for it */
async function starting(
  world: Parameters<Parameters<typeof startQuestionScenarios>[0]>[0],
  over: Record<string, unknown> = {},
) {
  const first = held<unknown>()
  const question = held<unknown>()
  let open: (result: unknown) => void
  let fire: (preset: { text: string; autoRun: boolean }) => void
  const api: Record<string, unknown> = {
    consumePendingOpen: () => first.promise,
    consumeAiPreset: () => question.promise,
    isDirty: async () => false,
    getRecentFiles: async () => [],
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    beginHistoryBatch: async () => false,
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
    ...over,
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
  const ready = () => !!container.querySelector('textarea.ai-input')
  return {
    answerStart: async (text: string) => {
      await act(async () => question.give({ text, autoRun: true }))
    },
    push: async (text: string) => {
      await act(async () => fire({ text, autoRun: true }))
    },
    /** the shell cannot say what the window was opened for */
    lost: async () => {
      await act(async () => first.fail(new Error('no answer')))
      await untilShown(ready)
    },
    /** nothing to open: the window lays out a blank deck */
    blank: () => act(async () => first.give(null)),
    load: async () => {
      await act(async () => first.give(deck('C:/d/a.pptx')))
      await untilShown(ready)
    },
    openOther: async () => {
      await act(async () => open(deck('C:/d/b.pptx')))
      await untilShown(ready)
    },
    runs: () => agentRuns,
    box: () => container.querySelector<HTMLTextAreaElement>('textarea.ai-input')?.value ?? '',
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

describe('the question Slides starts with', () => {
  startQuestionScenarios((world) => starting(world))

  it('goes alone when the start fails, also when it answers late', async () => {
    const world = heldWorld()
    world.confirm()
    await world.answer()
    const editor = await starting(world, { newBlank: async () => deck('') })
    try {
      // it still waits when the start answers
      await world.identityUnread()
      await editor.push('ribbon job')
      await editor.lost()
      await editor.answerStart('start job')
      await world.identityRead()
      await heldSettle()
      expect(editor.runs()).toEqual(['ribbon job'])
      expect(editor.box()).toBe('')
    } finally {
      editor.unmount()
      world.dispose()
    }
  })

  it('is dropped when another deck is opened while the blank one cannot be made', async () => {
    const world = heldWorld()
    world.confirm()
    await world.answer()
    let fail!: () => void
    const editor = await starting(world, {
      newBlank: () =>
        new Promise((_resolve, reject) => (fail = () => reject(new Error('no blank deck')))),
    })
    try {
      await editor.answerStart('start job')
      await editor.blank()
      await editor.openOther()
      await act(async () => fail())
      await heldSettle()
      expect(editor.runs()).toEqual([])
      expect(editor.box()).toBe('')
    } finally {
      editor.unmount()
      world.dispose()
    }
  })
})
