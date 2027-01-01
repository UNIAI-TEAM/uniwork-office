import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IRange } from '@univerjs/core'

import { revealCellBelowFreeze, wrapMeasureGate } from '../src/renderer/univer-sync'

function range(startRow: number, startColumn: number): IRange {
  return { startRow, startColumn, endRow: startRow + 20, endColumn: startColumn + 10 } as IRange
}

describe('revealCellBelowFreeze', () => {
  it('does nothing when the target is already fully visible', async () => {
    // find research re-emits an unchanged match after every streamed patch;
    // re-scrolling to a visible target kept the viewport hostage (r167)
    const calls: Array<[number, number]> = []
    const sheet = {
      scrollToCell(row: number, column: number) {
        calls.push([row, column])
      },
      getVisibleRange: () => range(2, 0),
    }
    await revealCellBelowFreeze(sheet, 10, 0)
    expect(calls).toEqual([])
  })

  it('corrects the broken freeze offset until the aim row is visible', async () => {
    // scrollToCell overshoots by 2 rows (custom-height frozen pane); the
    // viewport starts below the target, so the reveal must engage
    const calls: Array<[number, number]> = []
    let scrolledRow = 20
    const sheet = {
      scrollToCell(row: number, column: number) {
        calls.push([row, column])
        scrolledRow = row
      },
      getVisibleRange: () => range(scrolledRow + 2, 0),
    }
    await revealCellBelowFreeze(sheet, 10, 0)
    expect(calls).toEqual([
      [9, 0],
      [7, 0],
    ])
  })

  it('stops early when the viewport clamps at the frozen pane', async () => {
    // target hidden under the pane and the viewport cannot move: after one
    // correction with no progress the loop must bail — not march to row 0
    const calls: Array<[number, number]> = []
    const sheet = {
      scrollToCell(row: number, column: number) {
        calls.push([row, column])
      },
      getVisibleRange: () => range(5, 0),
    }
    await revealCellBelowFreeze(sheet, 3, 0)
    expect(calls).toEqual([
      [2, 0],
      [0, 0],
    ])
  })

  it('scrolls forward when a clamped correction leaves the target below the viewport', async () => {
    // a very tall frozen pane: the scroll lands the (short) viewport well
    // above the aim, so the aim is visible but the target row is not
    const calls: Array<[number, number]> = []
    let scrolledRow = 0
    const sheet = {
      scrollToCell(row: number, column: number) {
        calls.push([row, column])
        scrolledRow = row
      },
      getVisibleRange: () => {
        const startRow = Math.max(0, scrolledRow - 8)
        return { startRow, startColumn: 0, endRow: startRow + 6, endColumn: 10 } as IRange
      },
    }
    await revealCellBelowFreeze(sheet, 15, 0)
    // scroll 14 shows rows 6..12 — no overshoot (start 6 <= aim 14), but the
    // target 15 sits below endRow 12: correct forward by 3, landing 9..15
    expect(calls).toEqual([
      [14, 0],
      [17, 0],
    ])
  })

  it('lets a newer reveal supersede an older correction loop', async () => {
    const calls: Array<[number, number]> = []
    let scrolledRow = 0
    const sheet = {
      scrollToCell(row: number, column: number) {
        calls.push([row, column])
        scrolledRow = row
      },
      getVisibleRange: () => range(scrolledRow + 2, 0),
    }
    const older = revealCellBelowFreeze(sheet, 50, 0)
    const newer = revealCellBelowFreeze(sheet, 10, 0)
    await Promise.all([older, newer])
    // the older loop places its initial scroll, then yields at its first
    // generation check; only the newer loop keeps correcting
    expect(calls).toEqual([
      [49, 0],
      [9, 0],
      [7, 0],
    ])
  })
})

describe('revealCellBelowFreeze before the first render', () => {
  // what the facade throws while Univer has not created its scroll part yet
  const early = () => new Error('[redi]: Expect 1 dependency item(s) for id "_5" but get 0.')
  const firstRender = () => {
    wrapMeasureGate.ready = true
    for (const run of wrapMeasureGate.deferred.splice(0)) run()
  }
  /** shows row 100 and below, so every jump to a row above has to scroll */
  const openingSheet = () => {
    const calls: Array<[number, number]> = []
    let startRow = 100
    return {
      calls,
      scrollToCell(row: number, column: number) {
        if (!wrapMeasureGate.ready) throw early()
        calls.push([row, column])
        startRow = row
      },
      getVisibleRange: () => range(startRow, 0),
    }
  }

  beforeEach(() => {
    wrapMeasureGate.ready = false
  })
  afterEach(() => {
    wrapMeasureGate.ready = false
    wrapMeasureGate.deferred.length = 0
    wrapMeasureGate.runtime = null
  })

  it('waits for the render and then scrolls', async () => {
    const sheet = openingSheet()
    const jump = revealCellBelowFreeze(sheet, 10, 0)
    expect(sheet.calls).toEqual([])
    firstRender()
    await jump
    expect(sheet.calls).toEqual([[9, 0]])
  })

  it('carries out only the last of two jumps', async () => {
    const sheet = openingSheet()
    const jumps = [revealCellBelowFreeze(sheet, 50, 0), revealCellBelowFreeze(sheet, 10, 0)]
    firstRender()
    await Promise.all(jumps)
    expect(sheet.calls).toEqual([[9, 0]])
  })

  it('does not scroll the sheet that is shown by then', async () => {
    let active = 'a'
    wrapMeasureGate.runtime = {
      univerAPI: {
        getActiveWorkbook: () => ({ getActiveSheet: () => ({ getSheetId: () => active }) }),
      },
    } as never
    const sheet = { ...openingSheet(), getSheetId: () => 'a' }
    const jump = revealCellBelowFreeze(sheet, 10, 0)
    active = 'b'
    firstRender()
    await jump
    expect(sheet.calls).toEqual([])
  })

  it('does not scroll another sheet after the wait of a right-to-left one', async () => {
    let active = 'a'
    wrapMeasureGate.ready = true
    wrapMeasureGate.runtime = {
      univerAPI: {
        getActiveWorkbook: () => ({ getActiveSheet: () => ({ getSheetId: () => active }) }),
      },
    } as never
    const sheet = {
      ...openingSheet(),
      getSheetId: () => 'a',
      getSheet: () => ({ getConfig: () => ({ rightToLeft: 1 }) }),
    }
    const jump = revealCellBelowFreeze(sheet, 10, 0)
    active = 'b'
    await jump
    expect(sheet.calls).toEqual([])
    active = 'a'
    await revealCellBelowFreeze(sheet, 10, 0)
    expect(sheet.calls).toEqual([[9, 0]])
  })

  it('gives up quietly on a grid that was taken down', async () => {
    wrapMeasureGate.ready = true
    const scrollToCell = vi.fn(() => {
      throw early()
    })
    await revealCellBelowFreeze({ scrollToCell, getVisibleRange: () => range(100, 0) }, 10, 0)
    expect(scrollToCell).toHaveBeenCalledTimes(2)
  })

  it('still reports any other error', async () => {
    const scrollToCell = () => {
      throw new Error('row out of range')
    }
    const jump = revealCellBelowFreeze(
      { scrollToCell, getVisibleRange: () => range(100, 0) },
      10,
      0,
    )
    await expect(jump).rejects.toThrow('row out of range')
  })
})
