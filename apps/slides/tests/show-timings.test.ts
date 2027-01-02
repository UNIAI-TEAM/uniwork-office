import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { RenderSlide } from '@genoffice/pptx-render'
import type { AnimationItem } from '../src/shared/ipc'

vi.mock('react-konva', () => {
  const stub = () => null
  return { Stage: stub, Layer: stub, Rect: stub, Group: stub, Image: stub, Path: stub }
})
vi.mock('../src/renderer/components/AnimatedSlide', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/renderer/components/AnimatedSlide')>()),
  AnimatedSlideStage: () => null,
}))
vi.mock('../src/renderer/SlideThumb', () => ({ SlideThumb: () => null }))
vi.mock('../src/renderer/narration/use-recording', () => ({
  useNarrationRecording: () => ({
    phase: 'recording',
    slideElapsedMs: 0,
    elapsedMs: 0,
    togglePause: vi.fn(),
    finish: vi.fn(async () => null),
  }),
}))

import { SlideShowView } from '../src/renderer/components/SlideShowView'
import { LocaleProvider, setModuleLang } from '../src/renderer/i18n/locale'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type ShowProps = ComponentProps<typeof SlideShowView>
const slides: RenderSlide[] = [0, 1, 2].map(() => ({
  widthPx: 960,
  heightPx: 540,
  scale: 1,
  background: { kind: 'none' },
  nodes: [],
  hidden: false,
}))
const animations: AnimationItem[] = ['title', 'body'].map((sourceId) => ({
  sourceId,
  targetName: sourceId,
  effect: 'fade',
  trigger: 'onClick',
  durationMs: 2000,
  delayMs: 0,
}))

let root: Root | undefined
let container: HTMLElement
let api: ReturnType<typeof makeApi>
function makeApi() {
  return {
    getTransition: vi.fn(async () => 'none'),
    getShowTiming: vi.fn(async (_index: number) => ({
      advanceMs: 1000 as number | null,
      narrationIds: [] as string[],
    })),
    getAnimations: vi.fn(async () => animations),
    getShapeKeys: vi.fn(async () => []),
    getSlideLinks: vi.fn(async () => []),
    getSlideActions: vi.fn(async () => []),
    getRunLinks: vi.fn(async () => []),
    getMediaData: vi.fn(async () => null),
    setShowFullScreen: vi.fn(async () => {}),
    onLanguageChanged: () => () => {},
    setAdvanceTimes: vi.fn(),
    save: vi.fn(),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  setModuleLang('en')
  api = makeApi()
  ;(window as unknown as { slidesApi: unknown }).slidesApi = api
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(() => {
  if (root) act(() => root!.unmount())
  root = undefined
  container.remove()
  vi.useRealTimers()
})

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function mountShow(props: Partial<ShowProps> = {}) {
  const onExit = vi.fn()
  root = createRoot(container)
  await act(async () => {
    root!.render(
      createElement(LocaleProvider, {
        initial: 'en',
        children: createElement(SlideShowView, {
          slides,
          images: new Map(),
          startAt: 0,
          onExit,
          ...props,
        }),
      }),
    )
  })
  // Reveal the show after its fullscreen request, using the same frame as the real player.
  await advance(16)
  expect(container.querySelector('.ss-counter')).not.toBeNull()
  return onExit
}

const counter = () => container.querySelector('.ss-counter')?.textContent
function key(key: string) {
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
}
function click() {
  act(() => {
    container.querySelector('.slideshow')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

describe('saved slide advance timings', () => {
  it('turns the page at the deadline even with unplayed click animations', async () => {
    await mountShow()
    await advance(500)
    expect(counter()).toBe('1 / 3')
    await advance(500)
    expect(counter()).toBe('2 / 3')
    await advance(1000)
    expect(counter()).toBe('3 / 3')
    // Playback reads the timing without rewriting it or saving the deck.
    expect(api.setAdvanceTimes).not.toHaveBeenCalled()
    expect(api.save).not.toHaveBeenCalled()
  })

  it('keeps manual clicks on animation steps without restarting the slide timer', async () => {
    await mountShow()
    await advance(400)
    click()
    expect(counter()).toBe('1 / 3')
    await advance(600)
    expect(counter()).toBe('2 / 3')
  })

  it('shows the end screen after the final deadline and exits only on user action', async () => {
    const onExit = await mountShow({ startAt: 2 })
    await advance(1000)
    expect(container.querySelector('.ss-end')?.textContent).toContain('End of slide show')
    await advance(5000)
    expect(onExit).not.toHaveBeenCalled()
    click()
    expect(onExit).toHaveBeenCalledExactlyOnceWith(2, undefined)
  })

  it.each(['rehearseMode', 'recordMode'] as const)('ignores saved timings in %s', async (mode) => {
    await mountShow({ [mode]: true })
    await advance(5000)
    expect(counter()).toBe('1 / 3')
    expect(container.querySelector('.ss-end')).toBeNull()
  })

  it('leaves an untimed slide on screen until manual navigation', async () => {
    api.getShowTiming.mockResolvedValue({ advanceMs: null, narrationIds: [] })
    api.getAnimations.mockResolvedValue([])
    await mountShow()
    await advance(5000)
    expect(counter()).toBe('1 / 3')
    key('ArrowRight')
    expect(counter()).toBe('2 / 3')
  })

  it('restarts timing for a manually selected slide and cancels the old deadline', async () => {
    api.getAnimations.mockResolvedValue([])
    await mountShow()
    await advance(400)
    key('ArrowRight')
    expect(counter()).toBe('2 / 3')
    await advance(600)
    expect(counter()).toBe('2 / 3')
    await advance(400)
    expect(counter()).toBe('3 / 3')
  })

  it('uses original slide timings for custom order while skipping hidden slides', async () => {
    api.getShowTiming.mockImplementation(async (index) => ({
      advanceMs: index === 2 ? 1000 : 5000,
      narrationIds: [],
    }))
    await mountShow({
      slides: slides.map((slide, i) => ({ ...slide, hidden: i === 1 })),
      startAt: 2,
      customOrder: [2, 1, 0],
    })
    expect(counter()).toBe('1 / 2')
    await advance(1000)
    expect(counter()).toBe('2 / 2')
    await advance(1000)
    expect(counter()).toBe('2 / 2')
    expect(container.querySelector('.ss-end')).toBeNull()
  })

  it('cancels its timer when the show unmounts', async () => {
    const onExit = await mountShow()
    act(() => root!.unmount())
    root = undefined
    await advance(5000)
    expect(container.childElementCount).toBe(0)
    expect(onExit).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
