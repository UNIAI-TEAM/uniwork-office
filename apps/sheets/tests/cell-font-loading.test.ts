import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  richRunFamilies,
  workbookFontFamilies,
  untilCellFontsLoaded,
} from '../src/renderer/cell-font-fallback'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.resetModules()
})

describe('cell font loading', () => {
  it('collects cell, conditional-format and rich-run families from comma lists', () => {
    expect([
      ...workbookFontFamilies({
        styles: [{ fontFamily: '"Calibri", Arial' }],
        dxfStyles: [{ fontFamily: ' Georgia ' }],
        normalFontName: 'Calibri',
        themeFonts: { major: 'Cambria', minor: 'Calibri' },
      } as never),
    ]).toEqual(['Calibri', 'Arial', 'Georgia', 'Cambria'])
    expect([
      ...richRunFamilies([
        { rich: [{ family: '"Georgia",Arial' }, {}] },
        {},
        { rich: [{ family: 'Georgia' }] },
      ]),
    ]).toEqual(['Georgia', 'Arial'])
  })

  it('makes a second caller wait for the first caller’s in-flight alias load', async () => {
    let settle!: () => void
    const pending = new Promise<void>((resolve) => {
      settle = resolve
    })
    const load = vi.fn(() => pending)
    vi.stubGlobal(
      'FontFace',
      class {
        load = load
      },
    )
    vi.stubGlobal('document', { fonts: { add() {} } })
    const { registerCellFontAliases } = await import('../src/renderer/cell-font-fallback')
    const first = registerCellFontAliases(['Garamond'])
    const started = load.mock.calls.length
    let done = false
    const second = registerCellFontAliases(['garamond']).then(() => {
      done = true
    })
    await Promise.resolve()
    expect(started).toBeGreaterThan(0)
    expect(load).toHaveBeenCalledTimes(started)
    expect(done).toBe(false)
    settle()
    await Promise.all([first, second])
    expect(done).toBe(true)
  })

  it('bounds a stalled font lookup instead of holding the grid indefinitely', async () => {
    vi.useFakeTimers()
    let done = false
    const result = untilCellFontsLoaded(new Promise(() => {})).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(2999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await result
    expect(done).toBe(true)
  })
})
