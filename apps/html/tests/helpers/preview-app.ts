/**
 * The real html App with a stand-in preview frame, for tests that pick an element in the preview.
 * The test file mocks `ai/AiPanel` itself.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../../src/renderer/App'
import { buildParseMap } from '../../src/renderer/document/parse-map'
import { resetForTest } from '../../src/renderer/capabilities'
import { LocaleProvider } from '../../src/renderer/i18n/locale'

const COMPUTED = {
  color: '#000000',
  fontSize: '16',
  fontWeight: '400',
  fontStyle: 'normal',
  textAlign: 'start',
  background: '',
  backgroundImage: 'none',
  width: '100',
  height: '20',
  borderRadius: '0',
  padding: '0',
  opacity: '1',
  transform: '',
  marginLeft: '',
  marginRight: '',
  objectFit: 'fill',
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await act(async () => await new Promise((r) => setTimeout(r, 10)))
}

export async function mountPreviewApp(raw: string, capabilities: Record<string, unknown> = {}) {
  resetForTest()
  let previewMessage: ((data: unknown) => void) | undefined
  const stubs: Record<string, (...args: unknown[]) => unknown> = {
    consumePending: async () => '/u/page.html',
    getPreviewInfo: async () => ({ url: 'about:blank' }),
    readFile: async () => raw,
    uniworkState: async () => ({ bound: false, readOnly: false }),
    connectPreview: (...args: unknown[]) => {
      previewMessage = (args[1] as { onMessage: (data: unknown) => void }).onMessage
      return { post: () => {}, close: () => {} }
    },
  }
  const api = new Proxy(stubs, {
    get(target, prop: string) {
      if (prop === 'capabilities')
        return { platform: 'web', htmlPreviewScripts: true, ...capabilities }
      if (prop === 'consumeRecovered' || prop === 'provideText') return undefined
      if (prop in target) return target[prop]
      target[prop] = /^on[A-Z]/.test(prop) ? () => () => {} : async () => undefined
      return target[prop]
    },
  })
  ;(window as unknown as { htmlApi: unknown }).htmlApi = api
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(App)))
  })
  await settle()
  const frame = container.querySelector<HTMLIFrameElement>('iframe.preview-frame')!
  await act(async () => {
    frame.dispatchEvent(new Event('load'))
  })
  const select = (tag: string) =>
    act(async () => {
      previewMessage!({
        version: 0,
        type: 'gx:select',
        dynamic: false,
        element: {
          sid: buildParseMap(raw, 0).elements.find((e) => e.tag === tag)!.sid,
          tag,
          className: '',
          text: '',
          childElementCount: 0,
          rect: { x: 0, y: 0, width: 10, height: 10 },
          computed: COMPUTED,
          textRun: null,
          textRunIndex: -1,
          inlineEditable: false,
        },
      })
    })
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  const unmount = () => {
    act(() => root.unmount())
    container.remove()
  }
  return { container, select, button, unmount }
}
