/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest'
import { installPopoverDismiss } from '../src/popover-dismiss'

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
