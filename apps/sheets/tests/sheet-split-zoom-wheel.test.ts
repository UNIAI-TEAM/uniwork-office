// @vitest-environment jsdom
// The wheel over a split's top or left pane scrolls that pane, but Ctrl/Cmd+
// wheel is the zoom gesture and has to reach the grid's zoom handler.
import { expect, it } from 'vitest'

import { installSplit } from '../src/renderer/sheet-split'
import type { UniverRuntime } from '../src/renderer/univer-state'

it('leaves Ctrl/Cmd+wheel over a pane to the zoom', () => {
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
    getActiveRange: () => ({ getRow: () => 10, getColumn: () => 4 }),
  }
  // every pane covers the whole canvas, so any point is over one
  const pane = { left: 0, top: 0, width: 800, height: 600 }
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
            scene: { getViewport: () => pane },
            engine: { getCanvasElement: () => canvas },
          }),
        }),
      }),
    },
  } as unknown as UniverRuntime
  const split = installSplit(runtime, () => undefined)
  let reached = 0
  canvas.addEventListener('wheel', () => (reached += 1))
  const wheel = (keys: WheelEventInit) => {
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      clientX: 10,
      clientY: 10,
      deltaY: 100,
      ...keys,
    })
    canvas.dispatchEvent(event)
    return event
  }
  try {
    split.toggle()
    const before = split.split()!.startRow
    expect(wheel({ ctrlKey: true }).defaultPrevented).toBe(false)
    expect(wheel({ metaKey: true }).defaultPrevented).toBe(false)
    expect(reached).toBe(2)
    expect(split.split()!.startRow).toBe(before)
    // a plain wheel still scrolls the pane and stops there
    wheel({})
    expect(reached).toBe(2)
    expect(split.split()!.startRow).toBeGreaterThan(before)
  } finally {
    split.dispose()
    canvas.remove()
  }
})
