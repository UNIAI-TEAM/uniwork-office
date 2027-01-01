/** @vitest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AiAskBox, aiAskPosition, aiAskStartsRtl, type AiAskBoxProps } from '../src/AiAskBox'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  document.documentElement.dir = ''
})

function mount(over: Partial<AiAskBoxProps> = {}) {
  const props = {
    anchor: { left: 100, top: 100, right: 200, bottom: 120 },
    label: 'Ask Mind',
    closeLabel: 'Close',
    placeholder: 'Describe',
    sendLabel: 'Send',
    maxLength: 500,
    actions: [
      { icon: 'polish' as const, label: 'Polish', prompt: 'Polish this passage' },
      { icon: 'image' as const, label: 'Replace image', prompt: 'Replace image', fill: false },
    ],
    onSend: vi.fn(),
    onDraft: vi.fn(),
    onClose: vi.fn(),
    ...over,
  }
  act(() => root.render(createElement(AiAskBox, props)))
  return props
}

const queueOf = (fullTip?: string) => ({ label: 'Queue', fullTip, onAdd: vi.fn() })
const find = <E extends HTMLElement>(selector: string) => host.querySelector<E>(selector)!
const field = () => find<HTMLInputElement>('.ai-ask-pop-input')
const items = () => [...host.querySelectorAll<HTMLButtonElement>('.ai-ask-item')]
const click = (selector: string) => act(() => find(selector).click())
const type = (value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
const press = (key: string, isComposing = false) =>
  act(() => {
    field().dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, isComposing }),
    )
  })
const pressOutside = () =>
  act(() => {
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })

describe('AiAskBox', () => {
  it("is Mind's box: its mark and title name the dialog, the excerpt is one short line", () => {
    mount({ excerpt: `  the\n selection ${'x'.repeat(80)}` })
    const box = find('.mind-box.ai-ask-pop[role="dialog"]')
    const title = document.getElementById(box.getAttribute('aria-labelledby')!)!
    expect(title.textContent).toBe('Ask Mind')
    expect(box.querySelector('.ai-ask-pop-title > svg')).not.toBeNull()
    expect(find('.ai-ask-pop-sub').textContent).toBe(`the selection ${'x'.repeat(46)}…`)
    expect(document.activeElement).toBe(field())
  })

  it('fills the field with a quick action, and sends at once only where asked to', () => {
    const props = mount()
    act(() => items()[0]!.click())
    expect(field().value).toBe('Polish this passage')
    expect(props.onSend).not.toHaveBeenCalled()
    expect(items()).toHaveLength(2)
    act(() => items()[1]!.click())
    expect(props.onSend).toHaveBeenCalledWith('Replace image')
  })

  it('without a queue sends on Enter and on its button, and clears the draft', () => {
    const props = mount()
    expect(find<HTMLButtonElement>('.ai-ask-confirm').disabled).toBe(true)
    expect(host.querySelector('.ai-ask-cancel')).toBeNull()
    type(' shorter ')
    expect(props.onDraft).toHaveBeenLastCalledWith('shorter')
    press('Enter', true)
    expect(props.onSend).not.toHaveBeenCalled()
    press('Enter')
    click('.ai-ask-confirm')
    expect(props.onSend).toHaveBeenCalledTimes(2)
    expect(props.onSend).toHaveBeenLastCalledWith('shorter')
    expect(props.onDraft).toHaveBeenLastCalledWith('')
  })

  it('with a queue Enter queues, and Send now sends', () => {
    const queue = queueOf()
    const props = mount({ queue })
    type('shorter')
    press('Enter')
    expect(queue.onAdd).toHaveBeenCalledWith('shorter')
    expect(props.onSend).not.toHaveBeenCalled()
    click('.ai-ask-cancel')
    expect(props.onSend).toHaveBeenCalledWith('shorter')
  })

  it('keeps a typed note in the queue on an outside press', () => {
    const queue = queueOf()
    const props = mount({ queue })
    type('later')
    pressOutside()
    expect(queue.onAdd).toHaveBeenCalledWith('later')
    expect(props.onSend).not.toHaveBeenCalled()
  })

  it('a full queue takes nothing and says why; the draft stays with the editor', () => {
    const queue = queueOf('The queue is full')
    const props = mount({ queue })
    type('later')
    const button = find<HTMLButtonElement>('.ai-ask-confirm')
    expect(button.disabled).toBe(true)
    expect(button.dataset.tip).toBe('The queue is full')
    press('Enter')
    pressOutside()
    expect(queue.onAdd).not.toHaveBeenCalled()
    expect(props.onClose).toHaveBeenCalledTimes(1)
    expect(props.onDraft).toHaveBeenLastCalledWith('later')
  })

  it('without a queue only closes on an outside press, Escape and the close button', () => {
    const props = mount()
    type('later')
    pressOutside()
    press('Escape')
    click('.ai-ask-pop-close')
    expect(props.onClose).toHaveBeenCalledTimes(3)
    expect(props.onSend).not.toHaveBeenCalled()
    expect(props.onDraft).toHaveBeenLastCalledWith('later')
  })

  it('edits a queued item: saved on an outside press, deleted by its button, no menu', () => {
    const edit = {
      deleteLabel: 'Delete',
      updateLabel: 'Update',
      onDelete: vi.fn(),
      onUpdate: vi.fn(),
    }
    const props = mount({ edit, initialText: 'old' })
    expect(items()).toHaveLength(0)
    type('new')
    pressOutside()
    expect(edit.onUpdate).toHaveBeenCalledWith('new')
    expect(props.onDraft).not.toHaveBeenCalled()
    click('.ai-ask-cancel')
    expect(edit.onDelete).toHaveBeenCalled()
  })

  it('closes on a window blur only where asked to', () => {
    const plain = mount()
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(plain.onClose).not.toHaveBeenCalled()
    const framed = mount({ closeOnBlur: true })
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(framed.onClose).toHaveBeenCalledTimes(1)
  })
})

describe('aiAskPosition', () => {
  const view = { width: 1000, height: 600 }
  const at = (left: number, top: number) => ({ left, top, right: left + 400, bottom: top + 20 })

  it('lines up with the start edge, mirrored for right-to-left', () => {
    expect(aiAskPosition(at(100, 100), 200, view)).toEqual({ left: 100, top: 128 })
    expect(aiAskPosition(at(100, 100), 200, view, true)).toEqual({ left: 160, top: 128 })
  })

  it('stays in the window and flips above', () => {
    expect(aiAskPosition(at(900, 500), 200, view)).toEqual({ left: 652, top: 292 })
  })

  it('stays inside the band when the anchor fills it', () => {
    const tall = { left: 0, top: 100, right: 900, bottom: 580 }
    expect(aiAskPosition(tall, 200, view, false, { top: 100, bottom: 580 }).top).toBe(108)
  })
})

it('reads the direction off the first letter, else off the interface', () => {
  expect(aiAskStartsRtl('12 שלום')).toBe(true)
  expect(aiAskStartsRtl('Hello שלום')).toBe(false)
  expect(aiAskStartsRtl('123')).toBe(false)
  document.documentElement.dir = 'rtl'
  expect(aiAskStartsRtl('')).toBe(true)
})
