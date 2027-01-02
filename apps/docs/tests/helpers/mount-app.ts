import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect } from 'vitest'
import type { Editor } from '@tiptap/core'
import { App } from '../../src/renderer/App'
import { LocaleProvider, setModuleLang } from '../../src/renderer/i18n/locale'

const DOCX = 'data:application/octet-stream;base64,'

export const until = async (done: () => unknown): Promise<void> => {
  for (let i = 0; i < 1000 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(done()).toBeTruthy()
}

/** the real App over a fake desktop, opened on `file` */
export async function mountAppOn(file: Uint8Array, calls: Record<string, unknown> = {}) {
  setModuleLang('en')
  Element.prototype.scrollTo ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
  const observer = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  }
  window.ResizeObserver ??= observer as unknown as typeof ResizeObserver
  window.IntersectionObserver ??= observer as unknown as typeof IntersectionObserver
  window.CSS ??= { escape: (v: string) => v } as typeof CSS
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      status: 'loaded',
      ready: Promise.resolve(),
      addEventListener() {},
      removeEventListener() {},
    },
  })

  const known: Record<string, unknown> = {
    consumePendingOpenDocx: async () => ({
      path: '/in/A.docx',
      name: 'A.docx',
      dataUrl: DOCX + Buffer.from(file).toString('base64'),
      hash: 'h',
    }),
    consumeNewBlankDoc: async () => false,
    getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
    getRecentFiles: async () => [],
    docPasswordIntentRevision: async () => 0,
    spellLanguages: async () => ['en'],
    listDocsTabs: async () => [],
    provideDocBytes: () => () => {},
    ...calls,
  }
  window.desktop = new Proxy(known, {
    get: (all, name: string) =>
      all[name] ?? (name.startsWith('on') ? () => () => {} : async () => null),
  }) as unknown as typeof window.desktop

  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const surface = () => document.querySelector('.ProseMirror') as { editor?: Editor } | null
  const opened = () => !!surface()?.editor && surface()!.editor!.state.doc.textContent !== ''
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  environment.IS_REACT_ACT_ENVIRONMENT = true
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en', children: createElement(App) })),
  )
  for (let i = 0; i < 200 && !opened(); i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  environment.IS_REACT_ACT_ENVIRONMENT = false
  expect(opened()).toBe(true)
  return {
    editor: surface()!.editor!,
    close: () => {
      root.unmount()
      host.remove()
    },
  }
}
