import { CellValueType, type ICellData } from '@univerjs/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { MARK_FILL, tintRange } from '../src/renderer/redact-tint'

/**
 * The visible half of a mark: painting the tint, and putting the reader's own
 * fill back when the mark is cleared.
 *
 * This is the one part of the feature that writes to the reader's file, so the
 * things worth pinning are all about not losing anything: the order of read and
 * paint, and which fill ends up where.
 */

/// A grid range double recording what was asked of it.
function fakeRange(currentFill: string | null | 'throws' = null) {
  const state = { fill: currentFill === 'throws' ? null : currentFill, painted: [] as string[] }
  const range = {
    getCellStyleData: vi.fn(() => {
      if (currentFill === 'throws') throw new Error('never-touched cell')
      return state.fill === null ? {} : { bg: { rgb: state.fill } }
    }),
    setBackground: vi.fn((color: string) => {
      state.fill = color
      state.painted.push(color)
    }),
    getRange: vi.fn(() => ({ startRow: 1, endRow: 1, startColumn: 1, endColumn: 1 })),
  }
  return { range, state }
}

const runtime = { univerAPI: { syncExecuteCommand: vi.fn() } }

// the runtime double is shared, so its call count has to be per-test
beforeEach(() => runtime.univerAPI.syncExecuteCommand.mockClear())

describe('painting a mark', () => {
  it('tints the cell and reports the fill it replaced', () => {
    const { range, state } = fakeRange('#FFEE00')
    expect(tintRange(range as never)).toBe('#FFEE00')
    expect(range.setBackground).toHaveBeenCalledWith(MARK_FILL)
    expect(state.painted).toEqual([MARK_FILL])
  })

  it('reads the fill BEFORE painting it', () => {
    // The two orders leave the tinted cell looking identical, so only the
    // reported value tells them apart — and getting it backwards would store
    // the tint as the reader's colour, so clearing could never take it off.
    const { range } = fakeRange('#FFEE00')
    expect(tintRange(range as never)).not.toBe(MARK_FILL)
  })

  it('reports no fill for a cell that never had one', () => {
    const { range } = fakeRange(null)
    expect(tintRange(range as never)).toBeNull()
  })

  it('still marks a cell whose style cannot be read', () => {
    // An untouched cell throws on style resolution; that means "no fill", not
    // "refuse the mark".
    const { range } = fakeRange('throws')
    expect(tintRange(range as never)).toBeNull()
    expect(range.setBackground).toHaveBeenCalledWith(MARK_FILL)
  })

  it('uses a colour the cell value stays readable on', () => {
    // The value is still the reader's, and they have to be able to check it.
    expect(MARK_FILL).toMatch(/^#[0-9A-F]{6}$/i)
    const channel = (offset: number) => parseInt(MARK_FILL.slice(offset, offset + 2), 16)
    const luminance = (0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)) / 255
    expect(luminance).toBeGreaterThan(0.75)
  })

  it('preserves STRING cell type and leading zeros when setBackground coerces numeric strings to NUMBER', () => {
    // HFA-V4: Univer's SetRangeValuesMutation re-evaluates getCellType on
    // style-only updates ({ s: { bg } }) and flips numeric-looking STRING
    // cells ("13800138000", "0600136000") to NUMBER in the live cell matrix.
    const cellB2: ICellData = { v: '13800138000', t: CellValueType.STRING }
    const cellB3: ICellData = { v: '0600136000', t: CellValueType.STRING }
    const matrix: Record<string, ICellData> = {
      '1:1': cellB2,
      '2:1': cellB3,
    }
    const range = {
      getCellStyleData: () => ({}),
      getRange: () => ({ startRow: 1, endRow: 2, startColumn: 1, endColumn: 1 }),
      // Univer's real FRange.getCellDataGrid() returns the live getCellRaw(r, c)
      // object references from the cell matrix (NOT shallow clones), which
      // mergeCellData then mutates in-place during setBackground / set-style.
      getCellDataGrid: () => [[cellB2], [cellB3]],
      _worksheet: {
        getCellMatrix: () => ({
          getValue: (r: number, c: number) => matrix[`${r}:${c}`],
        }),
      },
      setBackground: vi.fn((color: string) => {
        // Simulate Univer's mergeCellData coercion on style-only update
        cellB2.t = CellValueType.NUMBER
        cellB2.v = 13800138000
        cellB2.s = { bg: { rgb: color } }
        cellB3.t = CellValueType.NUMBER
        cellB3.v = 600136000
        cellB3.s = { bg: { rgb: color } }
      }),
    }
    tintRange(range as never)
    expect(cellB2).toMatchObject({ v: '13800138000', t: CellValueType.STRING })
    expect(cellB3).toMatchObject({ v: '0600136000', t: CellValueType.STRING })
  })
})
