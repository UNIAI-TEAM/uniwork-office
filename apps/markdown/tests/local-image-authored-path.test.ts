// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveImageSrc, unresolveImageSrc } from '../src/renderer/editor/localImage'

afterEach(() => vi.unstubAllGlobals())

describe('authored local image paths', () => {
  it('decodes an authored relative path once and leaves the base directory literal', () => {
    expect(resolveImageSrc('assets/report%20chart.png', 'D:/reports/100%25')).toBe(
      'md-asset:///D:/reports/100%2525/assets/report%20chart.png',
    )
  })

  it('decodes an absolute Windows path before encoding display segments', () => {
    expect(resolveImageSrc('D:/reports/report%20chart.png', null)).toBe(
      'md-asset:///D:/reports/report%20chart.png',
    )
  })

  it('supports an ordinary Vietnamese filename and a literal percent sign', () => {
    const authored = `assets/${encodeURIComponent('Biểu đồ 100%.png')}`
    const displayed = resolveImageSrc(authored, '/reports')
    expect(displayed).toBe(`md-asset:///reports/${authored}`)
    expect(unresolveImageSrc(displayed, '/reports')).toBe('assets/Biểu đồ 100%.png')
    expect(resolveImageSrc('assets/100%.png', '/reports')).toBe(
      'md-asset:///reports/assets/100%25.png',
    )
  })

  it('passes the authored path to the web asset mapper before local resolution', () => {
    const resolveAssetUrl = vi.fn(() => 'blob:https://office.test/chart')
    vi.stubGlobal('markdownApi', { resolveAssetUrl })
    expect(resolveImageSrc('assets/report%20chart.png', 'D:/reports')).toBe(
      'blob:https://office.test/chart',
    )
    expect(resolveAssetUrl.mock.calls[0]?.[0]).toBe('assets/report%20chart.png')
  })

  it('keeps remote URLs and relative paths without a document unchanged', () => {
    expect(resolveImageSrc('https://office.test/report%20chart.png', '/reports')).toBe(
      'https://office.test/report%20chart.png',
    )
    expect(resolveImageSrc('assets/report%20chart.png', null)).toBe('assets/report%20chart.png')
  })
})
