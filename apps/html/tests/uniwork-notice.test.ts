// @vitest-environment jsdom
// The Mind notice in this editor's real panel: what it says from a blank file to another account.
import { afterEach, beforeAll, describe, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { AiPanel } from '../src/renderer/ai/AiPanel'
import { buildParseMap } from '../src/renderer/document/parse-map'
import { LocaleProvider } from '../src/renderer/i18n/locale'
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

describe('the Mind notice (html)', () => {
  it('follows where the question goes and asks once per account and organization', async () => {
    const container = host()
    world = noticeWorld()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
    vi.stubGlobal(
      'htmlApi',
      world.preload({ getAiSettings: async () => ({ provider: 'uniwork', providers: {} }) }),
    )
    const noop = (): void => {}
    const deps = {
      access: {
        getText: () => '',
        getVersion: () => 1,
        getMap: () => buildParseMap('', 1, null),
        getLastManualVersion: () => 0,
        getFilePath: () => null,
        getSelectedSid: () => null,
        applyOps: () => ({ ok: true, ranges: [] }),
        replaceAll: noop,
      },
      getSnapshot: () => ({ text: '' }),
      restoreSnapshot: noop,
      onRunDone: () => null,
      onSaveOffer: noop,
      clearHighlights: noop,
      navigateTo: noop,
      onBriefConfirmed: noop,
      previewDraft: noop,
    }
    await noticeJourney(world, container, (filePath) =>
      root!.render(
        createElement(
          LocaleProvider,
          { initial: 'en' },
          createElement(AiPanel, {
            deps,
            filePath,
            editQueue: [],
            onQueueEditInstruction: noop,
            onQueueRemove: noop,
            onQueueClear: noop,
            onQueueFocus: noop,
            onQueueConsume: noop,
            onCollapse: noop,
            open: true,
            onExpand: noop,
          } as never),
        ),
      ),
    )
  })
})
