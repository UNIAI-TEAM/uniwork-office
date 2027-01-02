// @vitest-environment jsdom
// A computer may still hold a reply style saved by a build that had the picker (never released).
// It changes nothing: the other panel preferences are read, and the prompt is byte for byte the one
// without a style. A real AiPanel over a fake transport; the prompt is read off what it was sent.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import type { AgentStreamCallbacks, AgentStreamRequest } from '@genoffice/agent-core'
import { applyAiPanelPrefs, DEFAULT_AI_PANEL_PREFS, normalizeAiPanelPrefs } from '@genoffice/ui'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import { usableAiSettings } from './helpers/ai-settings'
import { readyUniworkAi, resetUniworkAi } from '../../../packages/ui/tests/helpers/uniwork-ack'

const harness = vi.hoisted(() => {
  const requests: AgentStreamRequest[] = []
  return {
    requests,
    transport: {
      stream(request: AgentStreamRequest, cb: AgentStreamCallbacks) {
        requests.push(request)
        queueMicrotask(() => {
          cb.onDelta('done')
          cb.onDone()
        })
        return { cancel() {} }
      },
    },
  }
})

vi.mock('../src/renderer/ai/transport', () => ({
  createElectronTransport: () => harness.transport,
}))

import { AiPanel, type MarkdownAiDeps } from '../src/renderer/ai/AiPanel'

afterEach(() => {
  harness.requests.length = 0
  applyAiPanelPrefs(DEFAULT_AI_PANEL_PREFS)
  resetUniworkAi()
  vi.unstubAllGlobals()
})

/** the system prompt of one message sent from a fresh panel */
async function promptOfOneMessage(): Promise<string> {
  readyUniworkAi()
  const stubs: Record<string, unknown> = { getAiSettings: vi.fn(async () => usableAiSettings()) }
  // the shell's answer: a file on this computer
  stubs.uniworkState ??= vi.fn(async () => ({ bound: false, readOnly: false }))
  vi.stubGlobal(
    'markdownApi',
    new Proxy(stubs, {
      get(target, prop: string) {
        if (!(prop in target))
          target[prop] = /^on[A-Z]/.test(prop)
            ? vi.fn(() => () => {})
            : vi.fn(async () => undefined)
        return target[prop]
      },
    }),
  )
  const editor = new Editor({
    extensions: buildExtensions({
      slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
      slashItems: () => [],
    }),
    content: '<p>Saved document</p>',
  })
  const deps: MarkdownAiDeps = {
    getEditor: () => editor,
    getFrontmatter: () => '',
    setFrontmatter: () => {},
    getSnapshot: () => ({ body: 'Saved document', frontmatter: '' }),
    restoreSnapshot: () => {},
    onRunDone: () => null,
    onSaveOffer: () => {},
  }
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(
      createElement(
        LocaleProvider,
        { initial: 'en' },
        createElement(AiPanel, { deps, filePath: '/docs/a.md', onCollapse: () => {} }),
      ),
    )
  })
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  act(() => {
    setter.call(textarea, 'hello')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => {
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  for (let i = 0; i < 50 && harness.requests.length === 0; i++) await act(async () => {})
  const { system } = harness.requests[0]!
  harness.requests.length = 0
  act(() => root.unmount())
  container.remove()
  editor.destroy()
  return system
}

describe('preferences saved with a reply style', () => {
  it('reads every other preference and sends the prompt of no style at all', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    Element.prototype.scrollTo = () => {}
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
    const others = {
      side: 'right',
      fontSize: 'custom',
      customFontSize: 17,
      spellcheck: false,
      openInNewDocs: false,
      showAiSidebar: false,
      showAiAskTrigger: false,
    } as const
    const plain = await promptOfOneMessage()

    for (const replyStyle of ['humorous', 'professional', 'no-such-style', 7]) {
      const read = normalizeAiPanelPrefs({ ...others, replyStyle })
      expect(read).toEqual(others)
      applyAiPanelPrefs({ ...others, replyStyle })
      expect(await promptOfOneMessage()).toBe(plain)
    }
  })
})
