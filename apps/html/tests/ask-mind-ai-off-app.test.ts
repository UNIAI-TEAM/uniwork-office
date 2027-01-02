// A web frame with AI off: the toolbar of a selected element offers no Ask Mind, since the box it
// opens is not there to open.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetForTest } from '../src/renderer/capabilities'
import { t } from '../src/renderer/i18n/locale'
import { mountPreviewApp } from './helpers/preview-app'

vi.mock('../src/renderer/ai/AiPanel', () => ({
  AiPanel: () => null,
}))

const RAW = '<!doctype html><html><body><p>Words</p></body></html>'

const cleanups: Array<() => void> = []
beforeEach(() => {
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
})
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.unstubAllGlobals()
  resetForTest()
})

describe('Ask Mind on the toolbar of a selected element', () => {
  it.each([
    [true, true],
    [false, false],
  ])('with AI %s is offered: %s', async (ai, offered) => {
    const app = await mountPreviewApp(RAW, { ai })
    cleanups.push(app.unmount)
    await app.select('p')
    // the toolbar itself is up either way
    expect(app.container.querySelector('.hx-float-btn')).not.toBeNull()
    expect(app.button(t('aiAskBtn')) !== undefined).toBe(offered)
  })
})
