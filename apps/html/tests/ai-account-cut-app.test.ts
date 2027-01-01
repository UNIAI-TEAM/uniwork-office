/**
 * Another account signs in over an open tab: the window gives the AI panel a new key and empties
 * what it holds for the first person (the element queue, the pending preset, the open popover).
 * The preview frame, the toolbar over it, the popover and the panel are stubbed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../src/renderer/App'
import { LocaleProvider } from '../src/renderer/i18n/locale'

interface PanelProps {
  preset: { text: string } | null
  editQueue: unknown[]
  restoreHistory?: boolean
}
interface PopoverProps {
  onSubmit: (instruction: string) => void
  onSendNow: (instruction: string) => void
}

const seen = vi.hoisted(() => ({
  panel: null as unknown,
  popover: null as unknown,
  askAi: null as null | (() => void),
  message: null as null | ((msg: unknown) => void),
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
vi.mock('../src/renderer/components/AiAskPopover', async () => {
  const { useEffect } = await import('react')
  return {
    AiAskPopover: (props: unknown) => {
      useEffect(() => () => void (seen.popover = null), [])
      seen.popover = props
      return null
    },
  }
})
vi.mock('../src/renderer/components/FloatToolbar', () => ({
  FloatToolbar: (props: { onAskAi: () => void }) => {
    seen.askAi = props.onAskAi
    return null
  },
}))
vi.mock('../src/renderer/preview/PreviewFrame', () => ({
  PreviewFrame: (props: { onMessage: (msg: unknown) => void }) => {
    seen.message = props.onMessage
    return null
  },
}))

const PAGE = '<!doctype html><html><head><title>Plan</title></head><body><p>x</p></body></html>'
const panel = () => seen.panel as PanelProps
const popover = () => seen.popover as PopoverProps
const held = () => document.querySelector('[data-ai-held]')

const listeners = new Set<(status: { accountId: string | null }) => void>()
const cleanups: Array<() => void> = []

async function settle() {
  for (let i = 0; i < 5; i++) await act(async () => await new Promise((r) => setTimeout(r, 10)))
}
async function signIn(accountId: string | null) {
  await act(async () => listeners.forEach((listener) => listener({ accountId })))
  await settle()
}
/** picks the paragraph in the preview, as the frame reports a click, then opens the popover on it */
async function askAboutParagraph() {
  // the parser numbers the elements and the map carries a version: the frame knows both
  for (let version = 0; version < 4 && !seen.askAi; version++)
    for (let sid = 0; sid < 8 && !seen.askAi; sid++) {
      await act(async () =>
        seen.message!({
          type: 'gx:select',
          version,
          element: {
            sid,
            tag: 'p',
            className: '',
            childElementCount: 0,
            text: 'x',
            rect: { x: 0, y: 0, width: 10, height: 10 },
            computed: {},
            textRun: null,
            textRunIndex: -1,
            inlineEditable: false,
          },
        }),
      )
    }
  await act(async () => seen.askAi!())
}

beforeEach(async () => {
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
  const stubs: Record<string, unknown> = {
    consumePending: vi.fn(async () => '/home/u/docs/plan.html'),
    readFile: vi.fn(async () => PAGE),
    getPreviewInfo: vi.fn(async () => ({ url: 'about:blank' })),
    uniworkState: vi.fn(async () => ({ bound: false, readOnly: false })),
    consumeAiPreset: vi.fn(async () => null),
  }
  const api = new Proxy(stubs, {
    get(target, prop: string) {
      if (prop === 'capabilities' || prop === 'consumeRecovered' || prop === 'provideText')
        return undefined
      if (!(prop in target))
        target[prop] = /^on[A-Z]/.test(prop) ? vi.fn(() => () => {}) : vi.fn(async () => undefined)
      return target[prop]
    },
  })
  Object.assign(window, {
    htmlApi: api,
    uniworkCloudStatus: {
      get: async () => ({ accountId: 'a' }),
      onChange: (handler: (status: { accountId: string | null }) => void) => {
        listeners.add(handler)
        return () => listeners.delete(handler)
      },
    },
  })
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App)))
  })
  await settle()
  cleanups.push(() => {
    act(() => root.unmount())
    container.remove()
  })
})
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  listeners.clear()
  delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
  vi.unstubAllGlobals()
})

describe('html App when another account signs in', () => {
  it('starts the panel over and empties what the window holds for the first one', async () => {
    await askAboutParagraph()
    await act(async () => popover().onSubmit('Make it shorter'))
    await askAboutParagraph()
    await act(async () => popover().onSendNow('Explain this'))
    await askAboutParagraph()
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
  })
})
