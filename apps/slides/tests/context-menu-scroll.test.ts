import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ContextMenu, type CtxItem } from '../src/renderer/components/ContextMenu'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let container: HTMLElement
const rect = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
  left: x,
  top: y,
  right: x + width,
  bottom: y + height,
  toJSON: () => ({}),
})
const rotate: CtxItem = {
  label: 'Rotate',
  sub: [{ label: 'Rotate left', hint: 'Ctrl+L', keys: 'Control+L', onClick: vi.fn() }],
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(400)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(300)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains('ctx-submenu')) return rect(0, 0, 180, 250)
    if (this.classList.contains('ctx-sub-host') || this.textContent === 'Rotate▸')
      return rect(210, 200, 180, 28)
    return rect(0, 0, 180, 292)
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
function mount(keepEdit = false) {
  const onClose = vi.fn()
  act(() =>
    root.render(createElement(ContextMenu, { x: 390, y: 290, items: [rotate], onClose, keepEdit })),
  )
  return {
    menu: container.querySelector('.ctx-menu')!,
    onClose,
    trigger: container.querySelector('button')!,
  }
}
function open(trigger: HTMLElement) {
  act(() => trigger.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  return container.querySelector('.ctx-submenu') as HTMLElement
}

describe('scrolling context-menu flyouts', () => {
  it('keeps an inside wheel in the menu and dismisses only on an outside wheel', () => {
    const { menu, onClose } = mount()
    act(() => menu.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 200 })))
    expect(onClose).not.toHaveBeenCalled()
    act(() => document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 })))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('places a tall flyout inside the viewport independently of its scrolling parent', () => {
    const { trigger } = mount()
    const submenu = open(trigger)
    expect(submenu.style.position).toBe('fixed')
    expect(submenu.style.left).toBe('28px')
    expect(submenu.style.top).toBe('46px')
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const child = submenu.querySelector('button')!
    expect(child.getAttribute('aria-keyshortcuts')).toBe('Control+L')
    expect(child.querySelector('.ctx-hint')?.getAttribute('aria-hidden')).toBe('true')
  })
  it('dismisses a flyout when its parent scrolls, but permits scrolling the flyout itself', () => {
    const { menu, trigger } = mount()
    const submenu = open(trigger)
    act(() => submenu.dispatchEvent(new Event('scroll', { bubbles: true })))
    expect(container.querySelector('.ctx-submenu')).not.toBeNull()
    act(() => menu.dispatchEvent(new Event('scroll', { bubbles: true })))
    expect(container.querySelector('.ctx-submenu')).toBeNull()
  })
  it('allows the pointer to cross the flyout gap without losing the submenu', () => {
    const { trigger } = mount()
    const submenu = open(trigger)
    const host = container.querySelector('.ctx-sub-host')!
    act(() =>
      host.dispatchEvent(
        new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
      ),
    )
    act(() => vi.advanceTimersByTime(75))
    expect(container.querySelector('.ctx-submenu')).not.toBeNull()
    act(() =>
      submenu.dispatchEvent(
        new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }),
      ),
    )
    act(() => vi.advanceTimersByTime(200))
    expect(container.querySelector('.ctx-submenu')).not.toBeNull()
  })
  it('preserves text-edit focus and consumes Escape before it reaches the editor', () => {
    const { trigger, onClose } = mount(true)
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    act(() => trigger.dispatchEvent(down))
    expect(down.defaultPrevented).toBe(true)
    const editorKey = vi.fn()
    document.addEventListener('keydown', editorKey)
    act(() =>
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      ),
    )
    document.removeEventListener('keydown', editorKey)
    expect(onClose).toHaveBeenCalledOnce()
    expect(editorKey).not.toHaveBeenCalled()
  })
})
