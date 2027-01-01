/**
 * Turning off Settings > "show the AI-edit chip on selection" also dismisses a
 * popover the chip opened in the Markdown window (Docs parity).
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Editor } from '@tiptap/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAiPanelPrefs } from '@genoffice/ui'
import { AiAskPopover } from '../src/renderer/components/AiAskPopover'
import { t } from '../src/renderer/i18n/locale'

let coords: { left: number; right: number; top: number; bottom: number }
let listeners: Map<string, () => void>
let noop: () => void
let sent: string[]
let queued: string[]

function makeEditor(): Editor {
  const tr: Record<string, unknown> = {}
  tr.setMeta = () => tr
  const state = {
    selection: { empty: false, from: 1, to: 5, $from: { depth: 0 } },
    doc: { textBetween: () => '\u673aIF\u6539' },
    tr,
  }
  const listenersMap = listeners
  return {
    state,
    isFocused: true,
    isDestroyed: false,
    view: {
      coordsAtPos: () => coords,
      dispatch: noop,
    },
    on: (event: string, handler: () => void) => listenersMap.set(event, handler),
    off: (event: string) => listenersMap.delete(event),
  } as unknown as Editor
}

let host: HTMLDivElement
let root: Root
let editor: Editor

const chip = (): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>('.ai-ask-trigger')

function mount(): void {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  editor = makeEditor()
  act(() =>
    root.render(
      createElement(AiAskPopover, {
        editor,
        queueFull: false,
        getItem: () => undefined,
        onSendNow: (text: string) => sent.push(text),
        onQueueAdd: (text: string) => queued.push(text),
        onQueueUpdate: noop,
        onQueueRemove: noop,
      }),
    ),
  )
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  applyAiPanelPrefs({})
  coords = { left: 10, right: 20, top: 30, bottom: 45 }
  listeners = new Map()
  noop = () => {}
  sent = []
  queued = []
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  applyAiPanelPrefs({})
  vi.unstubAllGlobals()
})

describe('AiAskPopover selection trigger switch (markdown)', () => {
  it('dismisses a chip-opened popover when the switch is turned off', () => {
    mount()
    act(() => chip()!.click())
    expect(host.querySelector('.ai-ask-pop')).not.toBeNull()
    act(() => applyAiPanelPrefs({ showAiAskTrigger: false }))
    expect(host.querySelector('.ai-ask-pop')).toBeNull()
  })
})

describe('AiAskPopover menu', () => {
  const field = () => host.querySelector<HTMLInputElement>('.ai-ask-pop-input')!
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        field(),
        value,
      )
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
  const open = () => act(() => chip()!.click())

  // ours: a quick action fills the field, so it can be qualified before it is sent
  it('fills a quick action into the field', () => {
    mount()
    open()
    act(() => host.querySelector<HTMLButtonElement>('.ai-ask-item')!.click())
    expect(field().value).toBe(t('aiChipPolish'))
    expect([...sent, ...queued]).toEqual([])
  })

  // ours: with a queue Enter queues, and Send now is its own button
  it('queues on Enter and sends only from its button', () => {
    mount()
    open()
    type('shorter')
    act(() => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(queued).toEqual(['shorter'])
    expect(sent).toEqual([])
    act(() => listeners.get('selectionUpdate')!())
    open()
    type('later')
    act(() => host.querySelector<HTMLButtonElement>('.ai-ask-cancel')!.click())
    expect(sent).toEqual(['later'])
    expect(queued).toHaveLength(1)
  })

  it('queues what was typed on an outside click', () => {
    mount()
    open()
    type('note')
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(host.querySelector('.ai-ask-pop')).toBeNull()
    expect(queued).toEqual(['note'])
  })

  it('queues what was typed when the switch is turned off', () => {
    mount()
    open()
    type('note')
    act(() => applyAiPanelPrefs({ showAiAskTrigger: false }))
    expect(queued).toEqual(['note'])
  })

  it('keeps an unsent note as a draft when it is closed with Escape', () => {
    mount()
    open()
    type('draft')
    act(() => {
      field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('.ai-ask-pop')).toBeNull()
    expect([...sent, ...queued]).toEqual([])
    act(() => listeners.get('selectionUpdate')!())
    open()
    expect(field().value).toBe('draft')
  })
})
