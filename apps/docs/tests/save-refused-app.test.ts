/** A Save the reader asks for, on a file that cannot be written, in the real App. */
import { Buffer } from 'node:buffer'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import type { Editor } from '@tiptap/core'
import { SAVE_REFUSED_LABELS } from '@genoffice/ui'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { App } from '../src/renderer/App'
import { AI_SAVE_OFFER_EVENT } from '../src/renderer/ai/save-offer'
import { LocaleProvider, setModuleLang } from '../src/renderer/i18n/locale'

const DOCX = 'data:application/octet-stream;base64,'
const until = async (done: () => unknown): Promise<void> => {
  for (let i = 0; i < 1000 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(done()).toBeTruthy()
}

/** the real App over a fake desktop; `ready` says when its document is up */
async function mountApp(calls: Record<string, unknown>, ready: (editor: Editor) => boolean) {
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

  window.desktop = new Proxy(calls, {
    get: (known, name: string) =>
      known[name] ?? (name.startsWith('on') ? () => () => {} : async () => null),
  }) as unknown as typeof window.desktop

  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const surface = () => document.querySelector('.ProseMirror') as { editor?: Editor } | null
  const opened = () => !!surface()?.editor && ready(surface()!.editor!)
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

it('goes on to Save As only when the write is refused', async () => {
  const file = await buildDocx({ bodyXml: '<w:p><w:r><w:t>Terms</w:t></w:r></w:p>' })
  let menu!: (command: string) => void
  let failure = "Error: EBUSY: resource busy or locked, open '/in/A.docx'"
  let saves = 0
  let savedAs = 0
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
    saveDocx: async () => {
      saves++
      return { ok: false, error: failure }
    },
    saveDocxAs: async () => {
      savedAs++
      return { ok: false }
    },
  }
  const app = await mountApp(calls, (editor) => editor.state.doc.textContent.includes('Terms'))
  try {
    app.editor.commands.insertContentAt(0, {
      type: 'docParagraph',
      content: [{ type: 'text', text: 'Added' }],
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    const said = () => document.body.textContent ?? ''
    menu('save')
    await until(() => said().includes('EBUSY'))
    expect(savedAs).toBe(0)
    failure = "Error: EACCES: permission denied, open '/in/A.docx'"
    menu('save')
    await until(() => savedAs === 1)
    expect(saves).toBe(2)
    expect(said()).toContain(SAVE_REFUSED_LABELS.en)
  } finally {
    app.close()
  }
}, 60_000)

it("opens Save As when the AI's offer to save a new document is refused", async () => {
  const names: string[] = []
  const app = await mountApp(
    {
      consumeNewBlankDoc: async () => true,
      getAiSettings: async () => ({ provider: 'uniwork', providers: {} }),
      getRecentFiles: async () => [],
      docPasswordIntentRevision: async () => 0,
      spellLanguages: async () => ['en'],
      listDocsTabs: async () => [],
      provideDocBytes: () => () => {},
      saveDocxNew: async () => ({
        ok: false,
        error: "Error: EACCES: permission denied, open '/out/Plan.docx'",
      }),
      saveDocxAs: async (name: string) => {
        names.push(name)
        return { ok: false }
      },
    },
    () => true,
  )
  try {
    app.editor.commands.insertContent('Plan')
    await new Promise((resolve) => setTimeout(resolve, 50))
    window.dispatchEvent(new CustomEvent(AI_SAVE_OFFER_EVENT, { detail: { name: 'Plan' } }))
    await until(() => names.length === 1)
    expect(names[0]).toContain('Plan')
  } finally {
    app.close()
  }
}, 60_000)
