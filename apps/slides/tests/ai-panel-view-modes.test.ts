// @vitest-environment jsdom
// The sorter and the reading view hide the Mind panel, they do not take it away (UNI-3062): a
// question being prepared, an answer going on and the chat of an unsaved deck go on with it.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// react-konva's node entry requires the native 'canvas' package
vi.mock('react-konva', () =>
  Object.fromEntries(
    [
      'Stage',
      'Layer',
      'Rect',
      'Group',
      'Transformer',
      'Line',
      'Arrow',
      'Text',
      'Ellipse',
      'Image',
      'Path',
      'Circle',
      'Arc',
    ].map((key) => [key, () => null]),
  ),
)
vi.mock('../src/renderer/SlideCanvas', async (importOriginal) => {
  const { forwardRef } = await import('react')
  return { ...(await importOriginal<object>()), SlideCanvas: forwardRef(() => null) }
})
vi.mock('@genoffice/agent-core', async (orig) =>
  (await import('../../../packages/ui/tests/helpers/fake-agent-loop')).fakeAgentCore(await orig()),
)
const deckAccess = vi.hoisted(() => ({
  now: null as null | Record<string, (...args: unknown[]) => Promise<unknown>>,
}))
vi.mock('../src/renderer/ai/slides-skill', async (orig) => {
  const real = await orig<typeof import('../src/renderer/ai/slides-skill')>()
  return {
    ...real,
    createSlidesSkill: (...args: Parameters<typeof real.createSlidesSkill>) => {
      deckAccess.now = args[0] as never
      return real.createSlidesSkill(...args)
    },
  }
})

import { App } from '../src/renderer/App'
import { agentRuns, finishAgentRun } from '../../../packages/ui/tests/helpers/fake-agent-loop'
import {
  held,
  heldSettle,
  heldWorld,
  typeInto,
} from '../../../packages/ui/tests/helpers/held-question-journey'

const slide = () => ({
  widthPx: 1280,
  heightPx: 720,
  scale: 1,
  nodes: [],
  background: { kind: 'color', color: '#ffffff' },
})

let world: ReturnType<typeof heldWorld>
let close: () => void = () => {}
/** whether the window is narrow enough for the dock to lie over the document */
let narrow = false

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
  Element.prototype.scrollTo ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
  window.matchMedia = ((query: string) => ({
    get matches() {
      return narrow && query.includes('max-width')
    },
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as never
})
beforeEach(async () => {
  agentRuns.length = 0
  narrow = false
  localStorage.clear()
  localStorage.setItem('ai-slides-show-ai', '1')
  world = heldWorld()
  world.confirm()
  await world.answer()
})
afterEach(() => {
  close()
  world.dispose()
  delete (window as unknown as { projectApi?: unknown }).projectApi
})

async function window_(over: Record<string, unknown> = {}, path = 'C:/d/a.pptx') {
  let fire!: (preset: { text: string; autoRun: boolean }) => void
  let renamed!: (path: string) => void
  const api: Record<string, unknown> = {
    consumePendingOpen: async () => ({
      ok: true,
      path,
      slides: [slide(), slide()],
      defaultFont: 'Arial',
    }),
    isDirty: async () => false,
    getRecentFiles: async () => [],
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    beginHistoryBatch: vi.fn(async () => true),
    endHistoryBatch: vi.fn(async () => 7),
    undo: vi.fn(async () => null),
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
    onRenamed: (handler: typeof renamed) => {
      renamed = handler
      return () => {}
    },
    ...over,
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
  close = () => {
    close = () => {}
    act(() => root.unmount())
    container.remove()
  }
  await act(async () => root.render(createElement(App)))
  for (let i = 0; i < 20 && !container.querySelector('textarea.ai-input'); i++) await heldSettle()
  const input = () => container.querySelector<HTMLTextAreaElement>('textarea.ai-input')
  const view = async (mode: 'normal' | 'sorter' | 'reading') => {
    const tab = [...container.querySelectorAll<HTMLButtonElement>('button.ribbon-tab')].find(
      (button) => /^(View|视图)$/.test(button.textContent ?? ''),
    )
    await act(async () => tab!.click())
    const at = { normal: 0, sorter: 2, reading: 4 }[mode]
    await act(async () =>
      container.querySelectorAll<HTMLButtonElement>('button.rb-big')[at]!.click(),
    )
    await heldSettle(0)
    expect(container.querySelector('.sorter-view') !== null).toBe(mode === 'sorter')
    expect(container.querySelector('.reading-view') !== null).toBe(mode === 'reading')
  }
  return {
    api: api as Record<string, ReturnType<typeof vi.fn>>,
    view,
    input,
    dock: () => container.querySelector<HTMLElement>('.ai-dock'),
    page: () => container.querySelector('.reading-page')?.textContent,
    undoes: () => container.querySelectorAll('.ai-rollback-btn').length,
    bubbles: () =>
      [...container.querySelectorAll('.ai-msg-user')].map((bubble) => bubble.textContent),
    ask: async (text: string) => {
      await typeInto(input()!, text)
      await act(async () =>
        input()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
      )
      await heldSettle(0)
    },
    answered: async () => {
      await act(async () => finishAgentRun())
      await heldSettle(0)
    },
    hand: async (text: string) => {
      await act(async () => fire({ text, autoRun: true }))
      await heldSettle()
    },
    firstSave: async (to: string) => {
      await act(async () => renamed(to))
      await heldSettle(0)
    },
  }
}

describe('Mind in Slides while another view is shown', () => {
  it.each(['sorter', 'reading'] as const)(
    'an answer goes on in the %s view, and is there afterwards',
    async (mode) => {
      const app = await window_()
      await app.ask('question one')
      await app.view(mode)
      expect(app.dock()!.style.display, 'it takes no room and no focus').toBe('none')
      expect(app.dock()!.classList.contains('ai-dock-off'), 'nor its slot').toBe(true)
      await app.answered()
      expect(app.api.endHistoryBatch).toHaveBeenCalledTimes(1)
      await app.view('normal')
      expect(app.dock()!.style.display).toBe('')
      expect(app.bubbles()).toEqual([expect.stringContaining('question one')])
      expect(document.body.textContent).toContain('reply')
      expect(app.undoes()).toBe(1)
      expect(agentRuns).toEqual(['question one'])
    },
  )

  it('a question being prepared goes on, and the first save takes its chat along', async () => {
    const written: string[] = []
    const resolveChat = vi.fn(async ({ tempChatId }: { tempChatId: string }) => ({
      projectId: 'p',
      chatId: tempChatId,
    }))
    const rebindChat = vi.fn(async () => ({ projectId: 'p', chatId: 'file-a' }))
    Object.assign(window, {
      projectApi: {
        resolveChat,
        rebindChat,
        loadChat: async () => [],
        appendChat: async ({ chatId, text }: { chatId: string; text: string }) => {
          written.push(`${chatId}: ${text}`)
        },
      },
    })
    const open = held<boolean>()
    const app = await window_({ beginHistoryBatch: vi.fn(() => open.promise) }, '')
    await app.ask('question one')
    await app.view('sorter')
    await app.view('normal')
    await app.firstSave('C:/d/a.pptx')
    await act(async () => open.give(true))
    await heldSettle(0)
    expect(agentRuns).toEqual(['question one'])
    await app.answered()
    expect(resolveChat, 'one chat for one deck').toHaveBeenCalledTimes(1)
    expect(rebindChat).toHaveBeenCalledWith({
      projectId: 'p',
      tempChatId: resolveChat.mock.calls[0]![0].tempChatId,
      newFilePath: 'C:/d/a.pptx',
    })
    expect(written).toEqual(['file-a: question one', 'file-a: reply'])
  })

  it('a page that lands meanwhile stays in the undo of its own turn', async () => {
    const land = held<unknown>()
    const batches: string[] = []
    const app = await window_({
      landGeneratedPages: () => land.promise,
      beginHistoryBatch: async () => batches.push('begin') > 0,
      endHistoryBatch: async () => batches.push('end'),
    })
    await app.ask('make the deck')
    const written = deckAccess.now!.regenerateSlide!(0, 'marker')
    await app.view('sorter')
    await app.answered()
    await app.view('normal')
    await app.ask('question two')
    expect(batches, 'it closes after the page, and no other one opens in it').toEqual(['begin'])
    await act(async () => {
      land.give({ path: '', slides: [slide(), slide()] })
      await written
    })
    await heldSettle(0)
    expect(batches.join(' ')).toMatch(/^begin end( begin end)*( begin)?$/)
    expect(app.undoes()).toBe(1)
  })

  it.each(['sorter', 'reading'] as const)(
    'a queued message does not start in the %s view, but when the panel is back',
    async (mode) => {
      const app = await window_()
      await app.ask('question one')
      await app.ask('question two')
      await app.view(mode)
      await app.answered()
      await heldSettle(500)
      expect(agentRuns).toEqual(['question one'])
      await app.view('normal')
      await heldSettle(500)
      expect(agentRuns).toEqual(['question one', 'question two'])
    },
  )

  it('a question handed over there waits for the panel, and then runs', async () => {
    const app = await window_()
    await app.view('sorter')
    await app.hand('from the ribbon')
    expect(agentRuns).toEqual([])
    await app.view('normal')
    await heldSettle()
    expect(agentRuns).toEqual(['from the ribbon'])
  })

  it('a hidden panel over the document keeps no key from the view', async () => {
    narrow = true
    const app = await window_()
    expect(app.dock()!.getAttribute('role')).toBe('dialog')
    await app.view('reading')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(app.page()).toBe('1 / 2')
    await act(async () =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })),
    )
    expect(app.page()).toBe('2 / 2')
  })

  it('Ctrl+Z in the sorter undoes a step of the deck', async () => {
    const app = await window_()
    await app.ask('question one')
    await app.answered()
    await act(async () => app.input()!.focus())
    await typeInto(app.input()!, 'a draft')
    await app.view('sorter')
    await act(async () =>
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }),
      ),
    )
    await heldSettle(0)
    expect(app.api.undo).toHaveBeenCalledTimes(1)
    await app.view('normal')
    expect(app.input()!.value).toBe('a draft')
  })
})
