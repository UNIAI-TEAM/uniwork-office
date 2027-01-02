/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest'
import { installPopoverDismiss, pushEscapeLayer } from '../src/popover-dismiss'

describe('installPopoverDismiss', () => {
  it('reserves Escape for the HTML menu before editor shortcuts run, except during composition', () => {
    let closes = 0
    const input = document.body.appendChild(document.createElement('input'))
    const defaultAtEditor: boolean[] = []
    input.addEventListener('keydown', (e) => defaultAtEditor.push(e.defaultPrevented))
    const remove = installPopoverDismiss(() => closes++, { escape: 'capture' })
    try {
      const key = (isComposing = false) =>
        input.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
            isComposing,
          }),
        )
      key(true)
      key()
      remove()
      key()
      expect(defaultAtEditor).toEqual([false, true, false])
      expect(closes).toBe(1)
    } finally {
      remove()
      input.remove()
    }
  })

  it('keeps the open class while another popover is open when one teardown runs twice', () => {
    const first = installPopoverDismiss(() => {})
    const second = installPopoverDismiss(() => {})
    expect(document.documentElement.classList.contains('genoffice-popover-open')).toBe(true)
    first()
    first()
    expect(document.documentElement.classList.contains('genoffice-popover-open')).toBe(true)
    second()
    expect(document.documentElement.classList.contains('genoffice-popover-open')).toBe(false)
  })
})

describe('pushEscapeLayer', () => {
  const press = (key = 'Escape') => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    document.body.dispatchEvent(event)
    return event
  }

  it('gives Escape to the innermost layer only and keeps it from everything underneath', () => {
    const below = vi.fn()
    window.addEventListener('keydown', below)
    document.body.addEventListener('keydown', below)
    const menu = vi.fn()
    const submenu = vi.fn()
    const popMenu = pushEscapeLayer(menu)
    const popSubmenu = pushEscapeLayer(submenu)

    expect(press().defaultPrevented).toBe(true)
    expect(submenu).toHaveBeenCalledTimes(1)
    expect(menu).not.toHaveBeenCalled()
    popSubmenu()
    press()
    expect(menu).toHaveBeenCalledTimes(1)
    expect(below).not.toHaveBeenCalled()

    press('ArrowDown')
    expect(below).toHaveBeenCalledTimes(2)
    popMenu()
    popMenu()
    expect(press().defaultPrevented).toBe(false)
    expect(below).toHaveBeenCalledTimes(4)
    expect(menu).toHaveBeenCalledTimes(1)
    window.removeEventListener('keydown', below)
    document.body.removeEventListener('keydown', below)
  })
})
