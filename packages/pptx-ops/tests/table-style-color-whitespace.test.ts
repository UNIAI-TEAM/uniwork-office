import { describe, expect, it } from 'vitest'
import { createBlankPptx, openPptx, savePptx } from '@genoffice/pptx-engine'
import { runTxn } from '../src/ops/executor'
import '../src/ops/index'

describe('table style colour whitespace', () => {
  it('saves validated, trimmed shading and border colours to the selected cells', async () => {
    const opened = await openPptx(await createBlankPptx())
    expect(
      runTxn(opened, {
        ops: [
          {
            op: 'addTable',
            target: { slide: 0 },
            rows: 2,
            cols: 2,
            offset: { x: 0, y: 0, cx: 1828800, cy: 914400 },
          },
        ],
      }).applied,
    ).toBe(true)
    const table = opened.deck.slides[0]!.elements.find((el) => el.type === 'table')!
    const result = runTxn(opened, {
      ops: [
        {
          op: 'setTableStyle',
          target: { slide: 0, el: table.id },
          cells: [{ row: 0, col: 0 }],
          shadingColor: '  #12AB34\t',
          borderColor: '\n#56789A ',
          borderWidthPt: 1,
          borderPreset: 'all',
        },
      ],
    })
    expect(result.applied).toBe(true)
    const reopened = await openPptx(await savePptx(opened))
    const xml = reopened.archive.readText(reopened.deck.slides[0]!.path)!
    expect(xml).toContain('<a:srgbClr val="12AB34"/>')
    expect(xml).toContain('<a:srgbClr val="56789A"/>')
    expect(xml).not.toMatch(/<a:srgbClr val="[^"]*\s/)
    const saved = reopened.deck.slides[0]!.elements.find((el) => el.type === 'table')!
    if (saved.type !== 'table') throw new Error('Expected the saved table')
    expect(saved.rows[0]![0]!.fill).toEqual({ type: 'solid', color: '#12AB34' })
    expect(saved.rows[0]![1]!.fill).not.toEqual({ type: 'solid', color: '#12AB34' })
  })
})
