// The real Sheets App in jsdom, for what only App does between Send and the run: the grid engine
// is a stand-in that answers every call, the shell is a stub, and the agent loop is the caller's.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../../src/renderer/App'
import { resetForTest } from '../../src/renderer/capabilities'
import { LocaleProvider } from '../../src/renderer/i18n/locale'

export async function mountApp(api: Record<string, unknown>) {
  Object.assign(window, {
    desktopApi: new Proxy(api, {
      get: (known, name: string) =>
        name === 'capabilities'
          ? undefined
          : (known[name] ?? (/^on[A-Z]/.test(name) ? () => () => {} : async () => undefined)),
    }),
  })
  resetForTest()
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en', children: createElement(App, {}) })),
  )
  return {
    container,
    unmount: () => {
      act(() => root.unmount())
      container.remove()
      Object.assign(window, { desktopApi: undefined })
    },
  }
}
