/**
 * Another account signs in over an open tab: the window gives the AI panel a new key and empties
 * what it holds for the first person (the selection queue, the pending preset).
 */
import { Buffer } from 'node:buffer'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { App } from '../src/renderer/App'
import { LocaleProvider, setModuleLang } from '../src/renderer/i18n/locale'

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
  mounts: 0,
}))

vi.mock('../src/renderer/ai/AiPanel', async (importOriginal) => {
  const { useEffect } = await import('react')
  return {
    ...(await importOriginal<object>()),
    AiPanel: (props: unknown) => {
      seen.panel = props
      useEffect(() => {
        seen.mounts += 1
      }, [])
      return null
    },
  }
})
// the real box, so that words can be typed into it; the test also keeps its props
vi.mock('../src/renderer/components/AiAskPopover', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/renderer/components/AiAskPopover')>()
  const { createElement: element } = await import('react')
  return {
    AiAskPopover: (props: Parameters<typeof actual.AiAskPopover>[0]) => {
      seen.popover = props
      return element(actual.AiAskPopover, props)
    },
  }
})

const panel = () => seen.panel as PanelProps
const popover = () => seen.popover as PopoverProps
const held = () => document.querySelector('[data-ai-held]')
const askBox = () => document.querySelector('.ai-ask-pop')
const marked = () => document.querySelector('.doc-inactive-selection')

/** selects the first word and types into the box the selection offers */
async function typeAboutSelection(editor: Editor, words: string): Promise<void> {
  // jsdom lays nothing out: every range gets one small box
  Range.prototype.getClientRects = () => [new DOMRect(10, 10, 5, 10)] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect(10, 10, 5, 10)
  await act(async () => {
    editor.view.dom.focus()
    editor.commands.setTextSelection({ from: 1, to: 6 })
  })
  await act(async () => document.querySelector<HTMLButtonElement>('.ai-ask-trigger')!.click())
  const input = document.querySelector<HTMLInputElement>('.ai-ask-pop-input')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, words)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const pressOutside = () =>
  act(async () => {
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })

it('another account starts the panel over and empties what the window holds for the first', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  setModuleLang('en')
  Element.prototype.scrollTo ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
  const observer = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  }
  window.ResizeObserver ??= observer as unknown as typeof ResizeObserver
  window.IntersectionObserver ??= observer as unknown as typeof IntersectionObserver
  window.CSS ??= { escape: (v: string) => v } as typeof CSS
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      status: 'loaded',
      ready: Promise.resolve(),
      addEventListener() {},
      removeEventListener() {},
    },
  })

  const file = await buildDocx({ bodyXml: '<w:p><w:r><w:t>Price list</w:t></w:r></w:p>' })
  const calls: Record<string, unknown> = {
    consumePendingOpenDocx: async () => ({
      path: '/in/A.docx',
      name: 'A.docx',
      dataUrl: 'data:application/octet-stream;base64,' + Buffer.from(file).toString('base64'),
      hash: 'h',
    }),
    consumeNewBlankDoc: async () => false,
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    getRecentFiles: async () => [],
    docPasswordIntentRevision: async () => 0,
    spellLanguages: async () => ['en'],
    listDocsTabs: async () => [],
    provideDocBytes: () => () => {},
  }
  window.desktop = new Proxy(calls, {
    get: (known, name: string) =>
      known[name] ?? (name.startsWith('on') ? () => () => {} : async () => null),
  }) as unknown as typeof window.desktop
  const listeners = new Set<(status: { accountId: string | null }) => void>()
  Object.assign(window, {
    uniworkCloudStatus: {
      get: async () => ({ accountId: 'a' }),
      onChange: (handler: (status: { accountId: string | null }) => void) => {
        listeners.add(handler)
        return () => listeners.delete(handler)
      },
    },
  })

  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  const signIn = async (accountId: string | null) => {
    await act(async () => listeners.forEach((listener) => listener({ accountId })))
    await settle()
  }
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en', children: createElement(App) })),
  )
  const surface = () => document.querySelector('.ProseMirror') as { editor?: Editor } | null
  for (let i = 0; i < 200 && !surface()?.editor?.state.doc.textContent.includes('Price'); i++)
    await settle()
  try {
    await act(async () => {
      surface()!.editor!.commands.setTextSelection({ from: 1, to: 6 })
    })
    await act(async () => popover().onQueueAdd('Make it shorter'))
    await act(async () => popover().onSendNow('Explain this'))
    expect(panel().editQueue).toHaveLength(1)
    expect(panel().preset?.text).toContain('Explain this')
    expect(held()).not.toBeNull()

    const mounted = seen.mounts
    await typeAboutSelection(surface()!.editor!, 'the first words')
    expect(marked()).not.toBeNull()

    // a sign-out and the same person again cut nothing
    await signIn(null)
    await signIn('a')
    expect(seen.mounts).toBe(mounted)
    expect(panel().editQueue).toHaveLength(1)
    expect(askBox()).not.toBeNull()

    await signIn('b')
    expect(seen.mounts).toBe(mounted + 1)
    expect(panel().editQueue).toHaveLength(0)
    expect(panel().preset).toBeNull()
    expect(panel().restoreHistory).toBe(false)
    expect(held()).toBeNull()
    // the box about the selection goes with its words, and a press outside queues nothing
    expect(askBox()).toBeNull()
    expect(marked()).toBeNull()
    await pressOutside()
    expect(panel().editQueue).toHaveLength(0)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
}, 60_000)
