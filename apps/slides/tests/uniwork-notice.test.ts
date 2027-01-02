// @vitest-environment jsdom
// The Mind notice in this editor's real panel: what it says from a blank file to another account.
import { afterEach, beforeAll, describe, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// react-konva's node entry requires the native 'canvas' package; nothing here draws
vi.mock('react-konva', () => {
  const stub = () => null
  return {
    Stage: stub,
    Layer: stub,
    Rect: stub,
    Group: stub,
    Transformer: stub,
    Line: stub,
    Arrow: stub,
    Text: stub,
    Ellipse: stub,
    Image: stub,
    Path: stub,
    Circle: stub,
    Arc: stub,
  }
})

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

describe('the Mind notice (slides)', () => {
  it('follows where the question goes and asks once per account and organization', async () => {
    const container = host()
    world = noticeWorld()
    vi.stubGlobal('slidesApi', world.preload())
    const noop = (): void => {}
    await noticeJourney(world, container, (currentFilePath) =>
      root!.render(
        createElement(AiPanel, {
          slides: [],
          current: 0,
          selectedIds: [],
          applySlide: noop,
          applyDeck: noop,
          fitWidthPx: 960,
          settings: { provider: 'uniwork', providers: {} },
          open: true,
          onExpand: noop,
          onCollapse: noop,
          currentFilePath,
        } as never),
      ),
    )
  })
})
