// "Hide from AI" and Ask Mind > Send now on an element picked in the preview: what is handed to
// the panel (the instruction Mind gets and the quote kept with the message) holds the marker, never
// the hidden words.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { resetForTest } from '../src/renderer/capabilities'
import { t } from '../src/renderer/i18n/locale'
import { mountPreviewApp } from './helpers/preview-app'

const panel = vi.hoisted(() => ({ preset: undefined as unknown }))
vi.mock('../src/renderer/ai/AiPanel', () => ({
  AiPanel: (props: { preset: unknown }) => {
    panel.preset = props.preset
    return null
  },
}))

const SECRET = '4111-2222-3333'
const RAW = `<!doctype html><html><body><p>Card <span data-gx-redact="Card number">${SECRET}</span> expires soon</p></body></html>`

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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetForTest()
})

describe('Ask Mind > Send now on an element that holds hidden words', () => {
  it('sends the marker in place of the hidden words', async () => {
    panel.preset = undefined
    const app = await mountPreviewApp(RAW)
    cleanups.push(app.unmount)
    // the box has its field only once it can be placed, and jsdom lays nothing out
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    })
    await app.select('p')
    await act(async () => app.button(t('aiAskBtn'))!.click())
    const field = document.querySelector<HTMLInputElement>('.ai-ask-pop-input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        field,
        'make it shorter',
      )
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => app.button(t('aiAskSendNow'))!.click())

    const preset = panel.preset as { text: string; scope: { text: string } }
    expect(preset.text).toContain('make it shorter')
    expect(preset.text).toContain('{{Card number}}')
    expect(preset.scope.text).toContain('{{Card number}}')
    expect(JSON.stringify(preset)).not.toContain(SECRET)
  })
})
