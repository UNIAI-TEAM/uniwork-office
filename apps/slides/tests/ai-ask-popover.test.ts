/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AiAskPopover, type AskTarget } from '../src/renderer/components/AiAskPopover'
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

const target = (desc: AskTarget['desc']): AskTarget => ({ id: 'a', sourceId: 'a', desc })
const TEXT = target({ type: 'shape', text: 'Title' })

function mount(targets = [TEXT], queueFull = false, draft = '') {
  const calls = { onSendNow: vi.fn(), onQueueAdd: vi.fn(), onDraft: vi.fn(), onClose: vi.fn() }
  const getAnchorRect = () => ({
    left: 100,
    top: 100,
    right: 300,
    bottom: 140,
    viewTop: 0,
    viewBottom: 700,
  })
  act(() =>
    root.render(
      createElement(AiAskPopover, { targets, draft, getAnchorRect, queueFull, ...calls }),
    ),
  )
  return calls
}

it('names itself for screen readers by its title', () => {
  mount()
  const dialog = host.querySelector('[role="dialog"]')!
  const title = document.getElementById(dialog.getAttribute('aria-labelledby')!)
  expect(title?.textContent).toBeTruthy()
})

it('puts a quick action into the field instead of sending it', () => {
  const calls = mount()
  act(() => items()[0]!.click())
  expect(field().value).toBe(t('aiChipPolish'))
  expect(calls.onSendNow).not.toHaveBeenCalled()
  expect(calls.onQueueAdd).not.toHaveBeenCalled()
})

it('queues on Enter and sends only by its button', () => {
  const calls = mount()
  type('shorter')
  enter()
  expect(calls.onQueueAdd).toHaveBeenCalledWith('shorter')
  expect(calls.onSendNow).not.toHaveBeenCalled()
  act(() => host.querySelector<HTMLButtonElement>('.ai-ask-cancel')!.click())
  expect(calls.onSendNow).toHaveBeenCalledWith('shorter')
})

it('still sends when the queue is full', () => {
  const calls = mount([TEXT], true)
  type('shorter')
  expect(host.querySelector<HTMLButtonElement>('.ai-ask-confirm')!.disabled).toBe(true)
  act(() => host.querySelector<HTMLButtonElement>('.ai-ask-cancel')!.click())
  expect(calls.onSendNow).toHaveBeenCalledWith('shorter')
})

it('queues a typed request on an outside press', () => {
  const calls = mount()
  type('later')
  pressOutside()
  expect(calls.onQueueAdd).toHaveBeenCalledWith('later')
})

it('opens with a request left unsent earlier', () => {
  mount([TEXT], false, 'later')
  expect(field().value).toBe('later')
})
