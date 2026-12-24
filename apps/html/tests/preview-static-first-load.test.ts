/**
 * The static preview frame (web, view-only copy) must not enter the page with an empty srcdoc that
 * is filled right after: the two loads race, and Edge and Chrome then mostly show a blank page
 * although the content is in the frame. The first srcdoc the frame gets is the document.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { PreviewFrame } from '../src/renderer/preview/PreviewFrame'

const DOC = '<!doctype html><html><body><p>Hello</p></body></html>'

let container: HTMLElement
let root: Root
let push: ((html: string) => void) | undefined
let observer: MutationObserver

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  observer = new MutationObserver(() => {})
  observer.observe(container, {
    subtree: true,
    attributes: true,
    attributeFilter: ['srcdoc'],
    attributeOldValue: true,
  })
})

afterEach(() => {
  act(() => root.unmount())
  observer.disconnect()
  container.remove()
  push = undefined
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'htmlApi')
})

/** `current`: the copy the bridge already holds; it hands it over at once, like the web bridge */
function mount(current?: string) {
  const htmlApi = {
    onLanguageChanged: () => () => {},
    connectPreview: vi.fn(),
    onStaticPreview: (handler: (html: string) => void) => {
      push = handler
      if (current) handler(current)
      return () => {}
    },
  }
  Object.assign(window, { htmlApi })
  act(() =>
    root.render(
      createElement(
        LocaleProvider,
        { initial: 'en' },
        createElement(PreviewFrame, {
          url: 'http://localhost/preview.html',
          nonce: 0,
          zoom: 100,
          scriptsOff: true,
          onMessage: () => {},
        }),
      ),
    ),
  )
  return container.querySelector<HTMLIFrameElement>('iframe.preview-frame')!
}

describe('PreviewFrame, static copy', () => {
  it('goes from no srcdoc straight to the document', () => {
    const frame = mount(DOC)
    expect(frame.getAttribute('srcdoc')).toBe(DOC)
    expect(observer.takeRecords().map((r) => r.oldValue)).toEqual([null])
  })

  it('has no srcdoc while there is no copy, and keeps its sandbox', () => {
    const frame = mount()
    expect(frame.hasAttribute('srcdoc')).toBe(false)
    expect(frame.hasAttribute('src')).toBe(false)
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('credentialless')).toBe('')

    act(() => push!(DOC))
    expect(container.querySelector('iframe.preview-frame')).toBe(frame)
    expect(frame.getAttribute('srcdoc')).toBe(DOC)
    // an emptied document empties the frame
    act(() => push!(''))
    expect(frame.getAttribute('srcdoc')).toBe('')
  })
})
