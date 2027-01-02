// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { draggedStyleAreaPx } from '../src/renderer/components/StyleArea'
import {
  STYLE_AREA_MAX_TWIPS,
  setStyleAreaTwips,
  styleAreaTwips,
  subscribeStyleArea,
} from '../src/renderer/style-area'

afterEach(() => localStorage.clear())

describe('the style area', () => {
  it('is dragged wider and narrower, and closes at the window edge', () => {
    expect(draggedStyleAreaPx(96, 40)).toBe(136)
    expect(draggedStyleAreaPx(96, -80)).toBe(16)
    expect(draggedStyleAreaPx(96, -90)).toBe(0)
    expect(draggedStyleAreaPx(96, 5000)).toBe(STYLE_AREA_MAX_TWIPS / 15)
  })

  it('is hidden until a width is chosen, and keeps the width', () => {
    const heard = vi.fn()
    const stop = subscribeStyleArea(heard)
    expect(styleAreaTwips()).toBe(0)
    setStyleAreaTwips(1440)
    expect(styleAreaTwips()).toBe(1440)
    setStyleAreaTwips(0)
    expect(styleAreaTwips()).toBe(0)
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
  })
})
