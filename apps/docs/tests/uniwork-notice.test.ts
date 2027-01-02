// @vitest-environment jsdom
// The Mind notice in this editor's real panel: what it says from a blank file to another account.
import { afterEach, beforeAll, describe, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { AiPanel } from '../src/renderer/ai/AiPanel'
import {
  noticeJourney,
  noticeWorld,
} from '../../../packages/ui/tests/helpers/uniwork-notice-journey'

let root: Root | null = null
let container: HTMLElement | null = null
let world: ReturnType<typeof noticeWorld> | null = null

beforeAll(() => {
  Element.prototype.scrollTo ??= () => {}
})
afterEach(() => {
  if (root) act(() => root!.unmount())
  container?.remove()
  root = container = null
  world?.dispose()
  world = null
  vi.unstubAllGlobals()
})

function host(): HTMLElement {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  return container
}

describe('the Mind notice (docs)', () => {
  it('follows where the question goes and asks once per account and organization', async () => {
    const container = host()
    world = noticeWorld()
    const settings = { provider: 'uniwork', providers: {} }
    vi.stubGlobal('desktop', world.preload({ getAiSettings: async () => settings }))
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: editorExtensions,
      content: { type: 'doc', content: [{ type: 'docParagraph', attrs: { docxIndex: 0 } }] },
    })
    await noticeJourney(world, container, (filePath) =>
      root!.render(
        createElement(AiPanel, {
          editor,
          blocks: [],
          settings,
          open: true,
          onExpand: () => {},
          filePath,
        } as never),
      ),
    )
    editor.destroy()
  })
})
