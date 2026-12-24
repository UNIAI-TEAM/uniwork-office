/** Two saves in a row in the real App, with React rendering on its own schedule. */
import { Buffer } from 'node:buffer'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import type { Editor } from '@tiptap/core'
import { parseDocx } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { App } from '../src/renderer/App'
import { LocaleProvider, setModuleLang } from '../src/renderer/i18n/locale'

const DOCX = 'data:application/octet-stream;base64,'
const until = async (done: () => unknown): Promise<void> => {
  for (let i = 0; i < 1000 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(done()).toBeTruthy()
}

it('a Save As waiting behind a save writes the same document', async () => {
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

  const file = await buildDocx({
    bodyXml:
      '<w:p><w:r><w:t>Price</w:t></w:r></w:p>' +
      '<m:oMathPara><m:oMath><m:r><m:t>a+b</m:t></m:r></m:oMath></m:oMathPara>' +
      '<w:p><w:r><w:t>Terms</w:t></w:r></w:p>',
  })
  let menu!: (command: string) => void
  let finishFirst!: () => void
  const written: Uint8Array[] = []
  const calls: Record<string, unknown> = {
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
    onMenuCommand: (run: typeof menu) => {
      menu = run
      return () => {}
    },
    saveDocx: (_path: string, data: ArrayBuffer) => {
      written.push(new Uint8Array(data))
      return new Promise((resolve) => {
        finishFirst = () => resolve({ ok: true })
      })
    },
    saveDocxAs: async (_name: string, data: ArrayBuffer) => {
      written.push(new Uint8Array(data))
      return { ok: true, path: '/out/B.docx' }
    },
  }
  window.desktop = new Proxy(calls, {
    get: (known, name: string) =>
      known[name] ?? (name.startsWith('on') ? () => () => {} : async () => null),
  }) as unknown as typeof window.desktop

  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const surface = () => document.querySelector('.ProseMirror') as { editor?: Editor } | null
  const opened = () => surface()?.editor?.state.doc.textContent.includes('Terms')
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  environment.IS_REACT_ACT_ENVIRONMENT = true
  await act(async () =>
    root.render(createElement(LocaleProvider, { initial: 'en', children: createElement(App) })),
  )
  for (let i = 0; i < 200 && !opened(); i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  // from here on React renders when its scheduler says so, as in the app
  environment.IS_REACT_ACT_ENVIRONMENT = false
  try {
    expect(opened()).toBe(true)
    const editor = surface()!.editor!
    editor.commands.insertContentAt(0, {
      type: 'docParagraph',
      content: [{ type: 'text', text: 'Added' }],
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    menu('save')
    await until(() => written.length === 1)
    menu('save-as')
    finishFirst()
    await until(() => written.length === 2)
    const blocks = async (bytes: Uint8Array) =>
      (await parseDocx(bytes)).blocks.filter((b) => !b.hidden).map((b) => b.originalXml)
    expect(await blocks(written[0]!)).toHaveLength(4)
    expect(await blocks(written[1]!)).toEqual(await blocks(written[0]!))
  } finally {
    root.unmount()
    host.remove()
  }
}, 60_000)
