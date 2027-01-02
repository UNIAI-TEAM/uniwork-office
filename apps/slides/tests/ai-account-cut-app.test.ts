/**
 * Another account signs in over an open tab: the window gives the AI panel a new key and empties
 * what it holds for the first person (the element queue, the pending preset, the open popover).
 * The canvas, the popover and its trigger, and the panel are stubbed.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// react-konva's node entry requires the native 'canvas' package; nothing here draws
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

interface PanelProps {
  preset: { text: string } | null
  editQueue: unknown[]
  restoreHistory?: boolean
}
interface PopoverProps {
  onQueueAdd: (instruction: string) => void
  onSendNow: (instruction: string) => void
}

const seen = vi.hoisted(() => ({
  panel: null as unknown,
  popover: null as unknown,
  open: null as null | (() => void),
  select: null as null | ((id: string) => void),
  mounts: 0,
}))

vi.mock('../src/renderer/ai/AiPanel', async () => {
  const { useEffect } = await import('react')
  return {
    AiPanel: (props: unknown) => {
      seen.panel = props
      useEffect(() => {
        seen.mounts += 1
      }, [])
      return null
    },
  }
})
vi.mock('../src/renderer/SlideCanvas', async (importOriginal) => {
  const { forwardRef: ref } = await import('react')
  return {
    ...(await importOriginal<object>()),
    SlideCanvas: ref((props: { onSelect: (id: string) => void }) => {
      seen.select = props.onSelect
      return null
    }),
  }
})
vi.mock('../src/renderer/components/AiAskPopover', async (importOriginal) => {
  const { useEffect } = await import('react')
  return {
    ...(await importOriginal<object>()),
    AiAskTrigger: (props: { onOpen: () => void }) => {
      seen.open = props.onOpen
      return null
    },
    AiAskPopover: (props: unknown) => {
      useEffect(() => () => void (seen.popover = null), [])
      seen.popover = props
      return null
    },
  }
})

import { App } from '../src/renderer/App'

const panel = () => seen.panel as PanelProps
const popover = () => seen.popover as PopoverProps
const held = () => document.querySelector('[data-ai-held]')

const SHAPE = {
  id: 's1',
  sourceId: 's1',
  type: 'shape',
  fill: { kind: 'none' as const },
  box: {
    x: 80,
    y: 60,
    w: 600,
    h: 120,
    rotationDeg: 0,
    flipH: false,
    flipV: false,
    centerX: 380,
    centerY: 120,
  },
  text: { lines: [{ runs: [{ text: 'Quarterly review', fontSizePx: 24 }] }] },
}
const SLIDE = {
  widthPx: 1280,
  heightPx: 720,
  scale: 1,
  nodes: [SHAPE],
  background: { kind: 'color' as const, color: '#ffffff' },
}

const listeners = new Set<(status: { accountId: string | null }) => void>()

async function settle(ms = 0): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, ms)))
}
async function signIn(accountId: string | null): Promise<void> {
  await act(async () => listeners.forEach((listener) => listener({ accountId })))
  await settle()
}
/** selects the shape and opens the popover on it; a just dismissed popover ignores 250 ms */
async function askAboutShape(): Promise<void> {
  await settle(60)
  await act(async () => seen.select!('s1'))
  await act(async () => seen.open!())
}

let root: Root
let container: HTMLElement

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

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  listeners.clear()
  delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
})

describe('slides App when another account signs in', () => {
  it('starts the panel over and empties what the window holds for the first one', async () => {
    const explicit: Record<string, unknown> = {
      consumePendingOpen: () =>
        Promise.resolve({
          ok: true,
          path: 'C:/d/deck.pptx',
          slides: [SLIDE],
          defaultFont: 'Arial',
        }),
      isDirty: () => Promise.resolve(false),
      getRecentFiles: () => Promise.resolve([]),
      getAiSettings: () => Promise.resolve({ provider: 'anthropic', providers: {} }),
      getSections: () => Promise.resolve([]),
      getComments: () => Promise.resolve([]),
      getNotes: () => Promise.resolve(''),
      getAnimations: () => Promise.resolve([]),
      getTransition: () => Promise.resolve(null),
      listFonts: () => Promise.resolve([]),
      uniworkState: () => Promise.resolve({ bound: false, readOnly: false }),
    }
    const fallbacks: Record<string, unknown> = {}
    Object.assign(window, {
      slidesApi: new Proxy(explicit, {
        get(target, prop: string) {
          if (prop in target) return target[prop]
          fallbacks[prop] ??= prop.startsWith('on') ? () => () => {} : () => Promise.resolve(null)
          return fallbacks[prop]
        },
      }),
      uniworkCloudStatus: {
        get: async () => ({ accountId: 'a' }),
        onChange: (handler: (status: { accountId: string | null }) => void) => {
          listeners.add(handler)
          return () => listeners.delete(handler)
        },
      },
    })
    container = document.body.appendChild(document.createElement('div'))
    root = createRoot(container)
    await act(async () => root.render(createElement(App)))
    for (let i = 0; i < 50 && !(seen.panel && seen.select); i++) await settle(5)

    await askAboutShape()
    await act(async () => popover().onQueueAdd('Make it shorter'))
    await askAboutShape()
    await settle(60)
    await act(async () => popover().onSendNow('Explain this'))
    await askAboutShape()
    expect(panel().editQueue).toHaveLength(1)
    expect(panel().preset?.text).toContain('Explain this')
    expect(popover()).not.toBeNull()
    expect(held()).not.toBeNull()

    const mounted = seen.mounts
    // a sign-out and the same person again cut nothing
    await signIn(null)
    await signIn('a')
    expect(seen.mounts).toBe(mounted)
    expect(panel().editQueue).toHaveLength(1)

    await signIn('b')
    expect(seen.mounts).toBe(mounted + 1)
    expect(panel().editQueue).toHaveLength(0)
    expect(panel().preset).toBeNull()
    expect(panel().restoreHistory).toBe(false)
    expect(popover()).toBeNull()
    expect(held()).toBeNull()
  }, 60_000)
})
