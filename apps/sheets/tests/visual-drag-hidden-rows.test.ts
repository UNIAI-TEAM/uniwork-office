// @vitest-environment jsdom
// Pictures keep their size over hidden rows ("move but don't size with cells"),
// so a drag has to follow the rows on screen while the size keeps counting all.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

import { installedVisualFrames, installWorkbookVisuals } from '../src/renderer/WorkbookVisuals'
import type { createUniver } from '../src/renderer/create-univer'
import type { WorkbookVisualObject } from '../src/shared/desktop-api'

type Anchor = WorkbookVisualObject['anchor']
const EMU = 9525
const rows = (fromRow: number, fromY: number, toRow: number, toY: number): Anchor => ({
  fromRow,
  fromRowOffset: fromY * EMU,
  toRow,
  toRowOffset: toY * EMU,
  fromColumn: 1,
  fromColumnOffset: 0,
  toColumn: 2,
  toColumnOffset: 0,
})

let root: Root | null = null
let disposables: { dispose(): void }[] = []
beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  act(() => root?.unmount())
  root = null
  disposables.forEach((entry) => entry.dispose())
  document.body.replaceChildren()
})

/** Every row is 20 px; rows 4 and 5 are out of sight, by hand or by a filter. */
async function install(anchor: Anchor, editAs: 'oneCell' | 'twoCell', filtered = false) {
  let component: (() => React.JSX.Element) | undefined
  const hidden = (row: number) => row === 4 || row === 5
  const worksheet = {
    getSheetId: () => 'sheet-1',
    getSheet: () => ({
      getConfig: () => ({ defaultRowHeight: 20, defaultColumnWidth: 60 }),
      getColVisible: () => true,
      getRowVisible: (row: number) => !hidden(row),
      getRowManager: () => ({ getRowHeight: () => 20 }),
    }),
    getZoom: () => 1,
    getMaxRows: () => 40,
    getMaxColumns: () => 10,
    // Univer answers 0 for a filtered row, and the stored height for a hidden one
    getRowHeight: (row: number) => (filtered && hidden(row) ? 0 : 20),
    getColumnWidth: () => 60,
    getRange: () => ({}),
    addFloatDomToRange: () => ({ dispose: () => {} }),
  }
  const runtime = {
    univerAPI: {
      getActiveWorkbook: () => ({ getId: () => 'book', getSheetBySheetId: () => worksheet }),
      registerComponent: (_key: string, value: () => React.JSX.Element) => {
        component = value
        return { dispose: () => {} }
      },
    },
  } as unknown as ReturnType<typeof createUniver>
  const visual: WorkbookVisualObject = {
    id: 'added-shape-1',
    sheetId: 'sheet-1',
    kind: 'shape',
    shapeType: 'rect',
    editAs,
    anchor,
  }
  const onEdit = vi.fn()
  disposables = installWorkbookVisuals(
    runtime,
    { sessionId: 'file', visuals: [visual] },
    'sheet-1',
    undefined,
    { onEdit },
  )
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root!.render(createElement(component!)))
  const frame = container.querySelector<HTMLElement>('.shape-editable')!
  frame.setPointerCapture = () => {}
  const drag = async (target: Element, dy: number) => {
    const fire = (type: string, node: Element, clientY: number) =>
      act(async () => {
        node.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 0, clientY, button: 0 }))
      })
    await fire('pointerdown', target, 0)
    await fire('pointermove', frame, dy)
    await fire('pointerup', frame, dy)
    return onEdit.mock.calls.at(-1)?.[1]?.anchor as Anchor | undefined
  }
  return { frame, drag, corner: (name: string) => frame.querySelector(`[data-corner="${name}"]`)! }
}

it('drops a picture where the pointer is when it crosses hidden rows', async () => {
  const { frame, drag } = await install(rows(1, 0, 3, 0), 'oneCell')
  // 70 px down on screen: rows 1 to 3, then 10 px into row 6
  expect(await drag(frame, 70)).toEqual(rows(6, 10, 8, 10))
})

it('keeps the bottom edge in place when the top edge crosses hidden rows', async () => {
  const { corner, drag } = await install(rows(6, 0, 9, 0), 'oneCell')
  expect(await drag(corner('nw'), -30)).toEqual(rows(2, 10, 7, 0))
})

it('still measures a drawing that sizes with cells by the visible rows alone', async () => {
  const { frame, drag } = await install(rows(1, 0, 3, 0), 'twoCell')
  expect(await drag(frame, 70)).toEqual(rows(6, 10, 8, 10))
})

it('keeps the size of a picture over filtered rows', async () => {
  await install(rows(3, 0, 7, 0), 'oneCell', true)
  expect(installedVisualFrames('sheet-1')[0]?.height).toBe(80)
})
