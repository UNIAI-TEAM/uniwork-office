import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_INK_PRESETS,
  loadInkPresets,
  newInkPreset,
  saveInkPresets,
} from '../src/renderer/ink-presets'
import {
  decodeInkPayload,
  encodeInkPayload,
  strokeBounds,
  strokeLayers,
  type InkStroke,
} from '../src/renderer/ink'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('remembered drawing presets', () => {
  it('provides pen, highlighter and pencil defaults and restores custom slots', () => {
    expect(loadInkPresets()).toEqual(DEFAULT_INK_PRESETS)
    const pen = { ...newInkPreset('pencil'), color: '123456', width: 5 }
    const highlighter = newInkPreset('highlighter')
    expect(pen.id).not.toBe(highlighter.id)
    saveInkPresets([pen, highlighter])
    expect(loadInkPresets()).toEqual([pen, highlighter])
  })
  it('ignores duplicate ids and unsafe widths from persisted preferences', () => {
    localStorage.setItem(
      'aislides.inkPresets',
      '[{"id":"valid","kind":"pen","color":"123456","width":2},{"id":"valid","kind":"pencil","color":"000000","width":3},{"id":"large","kind":"pen","color":"000000","width":201},{"id":"infinite","kind":"pen","color":"000000","width":1e309}]',
    )
    expect(loadInkPresets()).toEqual([{ id: 'valid', kind: 'pen', color: '123456', width: 2 }])
  })
  it('falls back without breaking drawing when storage is malformed or unavailable', () => {
    localStorage.setItem('aislides.inkPresets', 'broken')
    expect(loadInkPresets()).toEqual(DEFAULT_INK_PRESETS)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('unavailable')
    })
    expect(() => saveInkPresets(DEFAULT_INK_PRESETS)).not.toThrow()
  })
})

describe('pencil stroke layers and persisted geometry', () => {
  const stroke: InkStroke = {
    tool: 'pencil',
    color: '123456',
    width: 5,
    points: [
      { x: 10, y: 10 },
      { x: 30, y: 20 },
      { x: 50, y: 15 },
    ],
  }
  it('round-trips pencil metadata and produces deterministic bounded grain', () => {
    expect(decodeInkPayload(encodeInkPayload(stroke))).toEqual(stroke)
    const layers = strokeLayers(stroke)
    expect(layers).toHaveLength(3)
    expect(strokeLayers(stroke)).toEqual(layers)
    const bounds = strokeBounds(stroke)
    for (const layer of layers)
      for (const point of layer.points) {
        expect(point.x - layer.width / 2).toBeGreaterThanOrEqual(bounds.x)
        expect(point.x + layer.width / 2).toBeLessThanOrEqual(bounds.x + bounds.w)
        expect(point.y - layer.width / 2).toBeGreaterThanOrEqual(bounds.y)
        expect(point.y + layer.width / 2).toBeLessThanOrEqual(bounds.y + bounds.h)
      }
  })
  it('keeps pen/highlighter rendering and handles an empty pencil path', () => {
    expect(strokeLayers({ ...stroke, tool: 'pen' })).toEqual([
      { points: stroke.points, width: 5, alpha: 1 },
    ])
    expect(strokeLayers({ ...stroke, tool: 'highlighter' })[0]?.alpha).toBe(0.45)
    expect(strokeLayers({ ...stroke, points: [] })).toEqual([])
  })
})
