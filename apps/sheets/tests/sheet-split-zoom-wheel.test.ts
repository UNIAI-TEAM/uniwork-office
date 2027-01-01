// @vitest-environment jsdom
// The wheel over a split's top or left pane scrolls that pane. Ctrl/Cmd+wheel
// is the zoom gesture, and a direction the split does not divide scrolls the
// whole sheet: both have to reach the grid's own handlers.
import { SHEET_VIEWPORT_KEY } from '@univerjs/engine-render'
import { expect, it } from 'vitest'

import { installSplit } from '../src/renderer/sheet-split'
import type { UniverRuntime } from '../src/renderer/univer-state'

type Box = { left: number; top: number; width: number; height: number }

/** A split made at `cell` on a window at row 0, column 0, with the panes' boxes. */
function splitWith(cell: { row: number; column: number }, panes: Record<string, Box>) {
  const canvas = document.body.appendChild(document.createElement('canvas'))
  const sheet = {
    getSheetId: () => 'sheet',
    getMaxRows: () => 1000,
    getMaxColumns: () => 26,
    getVisibleRange: () => ({ startRow: 0, endRow: 29, startColumn: 0, endColumn: 15 }),
    getSheet: () => ({
      getUnitId: () => 'book',
      getFreeze: () => ({ startRow: -1, startColumn: -1, ySplit: 0, xSplit: 0 }),
    }),
  }
  const workbook = {
    getId: () => 'book',
    getActiveSheet: () => sheet,
    getActiveRange: () => ({ getRow: () => cell.row, getColumn: () => cell.column }),
  }
  const runtime = {
    univerAPI: {
      getActiveWorkbook: () => workbook,
      syncExecuteCommand: () => true,
      onBeforeCommandExecute: () => ({ dispose() {} }),
      onCommandExecuted: () => ({ dispose() {} }),
    },
    univer: {
      __getInjector: () => ({
        get: () => ({
          getRenderById: () => ({
            scene: { getViewport: (key: string) => panes[key] ?? null },
            engine: { getCanvasElement: () => canvas },
          }),
          unitDisposed$: { subscribe: () => ({ unsubscribe() {} }) },
          registerCommand: () => ({ dispose() {} }),
          interceptCommand: () => ({ dispose() {} }),
        }),
      }),
    },
  } as unknown as UniverRuntime
  const split = installSplit(runtime, () => undefined)
  split.toggle()
  let reached = 0
  canvas.addEventListener('wheel', () => (reached += 1))
  return {
    split: () => split.split()!,
    /** wheels at a point; true when the event went on to the grid's handlers */
    wheel(x: number, y: number, init: WheelEventInit): boolean {
      const before = reached
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        ...init,
      })
      canvas.dispatchEvent(event)
      return reached > before && !event.defaultPrevented
    },
    dispose() {
      split.dispose()
      canvas.remove()
    },
  }
}

const whole = { left: 0, top: 0, width: 800, height: 600 }

it('leaves Ctrl/Cmd+wheel over a pane to the zoom', () => {
  const grid = splitWith({ row: 10, column: 4 }, { [SHEET_VIEWPORT_KEY.VIEW_MAIN_LEFT_TOP]: whole })
  try {
    const before = grid.split().startRow
    expect(grid.wheel(10, 10, { deltaY: 100, ctrlKey: true })).toBe(true)
    expect(grid.wheel(10, 10, { deltaY: 100, metaKey: true })).toBe(true)
    expect(grid.split().startRow).toBe(before)
    // a plain wheel still scrolls the pane and stops there
    expect(grid.wheel(10, 10, { deltaY: 100 })).toBe(false)
    expect(grid.split().startRow).toBeGreaterThan(before)
  } finally {
    grid.dispose()
  }
})

it('scrolls the sheet for a vertical wheel over the left pane of a columns split', () => {
  const grid = splitWith(
    { row: 0, column: 4 },
    { [SHEET_VIEWPORT_KEY.VIEW_MAIN_LEFT]: { left: 0, top: 0, width: 200, height: 600 } },
  )
  try {
    const before = grid.split()
    expect(before.ySplit).toBe(0)
    expect(grid.wheel(10, 300, { deltaY: 100 })).toBe(true)
    expect(grid.split()).toEqual(before)
    // sideways it is the left pane that moves, Shift+wheel included
    expect(grid.wheel(10, 300, { deltaX: 100 })).toBe(false)
    const moved = grid.split().startColumn
    expect(moved).toBeGreaterThan(before.startColumn)
    expect(grid.wheel(10, 300, { deltaY: 100, shiftKey: true })).toBe(false)
    expect(grid.split().startColumn).toBeGreaterThan(moved)
  } finally {
    grid.dispose()
  }
})

it('scrolls the sheet for Shift+wheel over the top pane of a rows split', () => {
  const grid = splitWith(
    { row: 10, column: 0 },
    { [SHEET_VIEWPORT_KEY.VIEW_MAIN_TOP]: { left: 0, top: 0, width: 800, height: 100 } },
  )
  try {
    const before = grid.split()
    expect(before.xSplit).toBe(0)
    expect(grid.wheel(300, 10, { deltaY: 100, shiftKey: true })).toBe(true)
    // macOS hands Shift+wheel over as horizontal travel already
    expect(grid.wheel(300, 10, { deltaX: 100, shiftKey: true })).toBe(true)
    expect(grid.split()).toEqual(before)
    expect(grid.wheel(300, 10, { deltaY: 100 })).toBe(false)
    expect(grid.split().startRow).toBeGreaterThan(before.startRow)
  } finally {
    grid.dispose()
  }
})

it('in four panes keeps each pane to the direction it scrolls on its own', () => {
  const grid = splitWith(
    { row: 10, column: 4 },
    {
      [SHEET_VIEWPORT_KEY.VIEW_MAIN_LEFT_TOP]: { left: 0, top: 0, width: 200, height: 100 },
      [SHEET_VIEWPORT_KEY.VIEW_MAIN_TOP]: { left: 200, top: 0, width: 600, height: 100 },
      [SHEET_VIEWPORT_KEY.VIEW_MAIN_LEFT]: { left: 0, top: 100, width: 200, height: 500 },
    },
  )
  try {
    const before = grid.split()
    // bottom left scrolls its rows with the main pane, top right its columns
    expect(grid.wheel(10, 300, { deltaY: 100 })).toBe(true)
    expect(grid.wheel(400, 10, { deltaX: 100 })).toBe(true)
    expect(grid.split()).toEqual(before)
    expect(grid.wheel(10, 300, { deltaX: 100 })).toBe(false)
    expect(grid.wheel(400, 10, { deltaY: 100 })).toBe(false)
    expect(grid.split().startColumn).toBeGreaterThan(before.startColumn)
    expect(grid.split().startRow).toBeGreaterThan(before.startRow)
  } finally {
    grid.dispose()
  }
})
