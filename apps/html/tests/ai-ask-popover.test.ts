/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AiAskPopover, type AskMode } from '../src/renderer/components/AiAskPopover'
import { t } from '../src/renderer/i18n/locale'

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const field = () => host.querySelector<HTMLInputElement>('.ai-ask-pop-input')!
const items = () => [...host.querySelectorAll<HTMLButtonElement>('.ai-ask-item')]
const type = (value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
const enter = () =>
  act(() => {
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
const pressOutside = () =>
  act(() => {
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })

function mount(tag = 'p', mode: AskMode = { kind: 'new' }, initialText = '', queueFull = false) {
  const calls = {
    onSendNow: vi.fn(),
    onSubmit: vi.fn(),
    onDraft: vi.fn(),
    onClose: vi.fn(),
    onRemove: vi.fn(),
  }
  const getAnchorRect = () => ({
    left: 100,
    top: 100,
    right: 300,
    bottom: 140,
    viewTop: 0,
    viewBottom: 700,
  })
  const target = { tag, excerpt: 'Hello' }
  act(() =>
    root.render(
      createElement(AiAskPopover, {
        target,
        mode,
        initialText,
        getAnchorRect,
        queueFull,
        ...calls,
      }),
    ),
  )
  return calls
}

// ours: every quick action fills the field, so it can be qualified before it is sent
it('fills a quick action into the field instead of running it', () => {
  for (const [tag, key] of [
    ['p', 'aiChipPolish'],
    ['img', 'aiChipReplaceImage'],
  ] as const) {
    const calls = mount(tag)
    act(() => items()[0]!.click())
    expect(calls.onSendNow).not.toHaveBeenCalled()
    expect(field().value).toBe(t(key))
  }
})

const queueButton = () => host.querySelector<HTMLButtonElement>('.ai-ask-confirm')!

// ours: with a queue Enter queues, and Send now is its own button
it('queues on Enter and sends only from its button', () => {
  const calls = mount()
  type('shorter')
  enter()
  expect(calls.onSubmit).toHaveBeenCalledWith('shorter')
  expect(calls.onSendNow).not.toHaveBeenCalled()
  act(() => host.querySelector<HTMLButtonElement>('.ai-ask-cancel')!.click())
  expect(calls.onSendNow).toHaveBeenCalledWith('shorter')
})

it('sends on Enter when the queue takes no more', () => {
  const calls = mount('p', { kind: 'new' }, '', true)
  type('shorter')
  expect(queueButton().disabled).toBe(true)
  enter()
  expect(calls.onSendNow).toHaveBeenCalledWith('shorter')
  expect(calls.onSubmit).not.toHaveBeenCalled()
})

it('queues what was typed when a press lands in the preview frame', () => {
  const calls = mount()
  type('later')
  act(() => void window.dispatchEvent(new Event('blur')))
  expect(calls.onSubmit).toHaveBeenCalledWith('later')
})

it('keeps an unsent request as a draft when it is closed with Escape', () => {
  const calls = mount()
  type('later')
  act(() => {
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(calls.onDraft).toHaveBeenLastCalledWith('later')
  expect(calls.onClose).toHaveBeenCalledTimes(1)
  expect(calls.onSubmit).not.toHaveBeenCalled()
})

it('saves an edited queue item on an outside press, and can delete it', () => {
  const calls = mount('p', { kind: 'edit', qid: 'q1' }, 'old')
  expect(field().value).toBe('old')
  type('new')
  pressOutside()
  expect(calls.onSubmit).toHaveBeenCalledWith('new')
  act(() => host.querySelector<HTMLButtonElement>('.ai-ask-cancel')!.click())
  expect(calls.onRemove).toHaveBeenCalledTimes(1)
})
