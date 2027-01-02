// @vitest-environment jsdom
// A thumb dragged on a tall sheet scrolls only after the pointer is released
// (vertical-thumb-scroll.ts). That scroll must not leave the thumb's size held
// for the wheel and keyboard scrolls that follow.
import { Scene, SceneViewer, ScrollBar, Viewport } from '@univerjs/engine-render'
import { expect, it, vi } from 'vitest'

import type { UniverRuntime } from '../src/renderer/univer-state'
import { installVirtualScrollbar } from '../src/renderer/virtual-scrollbar'

it('keeps sizing the thumb after a drag that scrolls once on release', async () => {
  vi.useFakeTimers()
  const runtime = { univerAPI: { getActiveWorkbook: () => null } } as unknown as UniverRuntime
  const dispose = installVirtualScrollbar(runtime, () => null)
  const viewer = new SceneViewer('grid', { width: 600, height: 400 })
  try {
    const scene = new Scene('grid', viewer, { width: 4000, height: 100_000 })
    const viewport = new Viewport('viewMain', scene)
    const bar = new ScrollBar(viewport) as unknown as { _contentH: number }
    viewport.getScrollBar()!.resize(600, 400, scene.width, scene.height)
    const atRest = bar._contentH

    // the deferred thumb's release listener, added when the drag started
    const commit = () => queueMicrotask(() => viewport.scrollToBarPos({ y: 100 }))
    window.addEventListener('pointerup', commit, { capture: true, once: true })
    window.dispatchEvent(new Event('pointerup'))
    await Promise.resolve()
    vi.runAllTimers()
    // a wheel or keyboard scroll, far past the range the thumb started with
    viewport.scrollToViewportPos({ viewportScrollY: 50_000 })
    expect(bar._contentH).toBeGreaterThan(atRest)
    expect(bar._contentH).toBeGreaterThanOrEqual(50_000)
  } finally {
    vi.useRealTimers()
    dispose()
  }
})
