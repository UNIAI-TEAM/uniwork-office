/**
 * Another account signs in over an open tab: the window gives the AI panel a new key and empties
 * what it holds for the first person (the selection queue, the pending preset).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Editor } from '@tiptap/core'
import App from '../src/renderer/App'
import { LocaleProvider } from '../src/renderer/i18n/locale'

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
vi.mock('../src/renderer/components/AiAskPopover', () => ({
  AiAskPopover: (props: unknown) => {
    seen.popover = props
    return null
  },
}))

const panel = () => seen.panel as PanelProps
const popover = () => seen.popover as PopoverProps
const held = () => document.querySelector('[data-ai-held]')

let root: Root
let container: HTMLElement
const listeners = new Set<(status: { accountId: string | null }) => void>()

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
  }
}
async function signIn(accountId: string | null): Promise<void> {
  await act(async () => listeners.forEach((listener) => listener({ accountId })))
  await settle()
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const zeroRects = () => [] as unknown as DOMRectList
  Range.prototype.getClientRects ||= zeroRects
  Range.prototype.getBoundingClientRect ||= () => new DOMRect()
  Element.prototype.getClientRects ||= zeroRects
  seen.panel = null
  seen.popover = null
  seen.mounts = 0
  const stubs: Record<string, unknown> = {
    consumePending: vi.fn(async () => '/tmp/notes.md'),
    readFile: vi.fn(async () => 'Hello world\n'),
    uniworkState: vi.fn(async () => ({ bound: false, readOnly: false })),
    getAutoSaveDefault: vi.fn(async () => ({ on: false, updatedAt: 1 })),
  }
  const api = new Proxy(stubs, {
    get(target, prop: string) {
      if (prop === 'capabilities' || prop === 'consumeRecovered' || prop === 'provideText')
        return undefined
      if (!(prop in target))
        target[prop] = /^on[A-Z]/.test(prop) ? () => () => {} : async () => undefined
      return target[prop]
    },
  })
  Object.assign(window, {
    markdownApi: api,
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
  await act(async () => {
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App)))
  })
  await settle()
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  listeners.clear()
  delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
  vi.unstubAllGlobals()
})

describe('markdown App when another account signs in', () => {
  it('starts the panel over and empties what the window holds for the first one', async () => {
    const editor = (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor
    await act(async () => {
      editor.commands.setTextSelection({ from: 1, to: 6 })
    })
    await act(async () => popover().onQueueAdd('Make it shorter'))
    await act(async () => popover().onSendNow('Explain this'))
    expect(panel().editQueue).toHaveLength(1)
    expect(panel().preset?.text).toContain('Explain this')
    expect(held()).not.toBeNull()

    // a sign-out and the same person again cut nothing
    await signIn(null)
    await signIn('a')
    expect(seen.mounts).toBe(1)
    expect(panel().editQueue).toHaveLength(1)

    await signIn('b')
    expect(seen.mounts).toBe(2)
    expect(panel().editQueue).toHaveLength(0)
    expect(panel().preset).toBeNull()
    expect(panel().restoreHistory).toBe(false)
    expect(held()).toBeNull()
  })
})
