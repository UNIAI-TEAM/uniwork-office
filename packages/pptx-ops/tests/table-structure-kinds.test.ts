import { describe, expect, it } from 'vitest'
import { addTable, createBlankPptx, openPptx, type TableElement } from '@genoffice/pptx-engine'
import { runTxn } from '../src/ops'

describe('tableStructure', () => {
  it('refuses a kind it does not know and a count below one, and removes nothing', async () => {
    const opened = await openPptx(await createBlankPptx())
    addTable(opened, 0, {
      rows: 3,
      cols: 3,
      offset: { x: 914400, y: 914400, cx: 4572000, cy: 1828800 },
    })
    const table = () =>
      opened.deck.slides[0]!.elements.find((e) => e.type === 'table') as TableElement
    for (const bad of [
      { kind: 'insert-column', index: 0, count: 2 },
      { kind: 'delete-col', index: 0, count: 0 },
    ]) {
      const result = runTxn(opened, {
        ops: [{ op: 'tableStructure', target: { slide: 0, el: table().id }, ...bad }],
      })
      expect(result.applied).toBe(false)
      expect(table().colWidths).toHaveLength(3)
    }
  })
})
