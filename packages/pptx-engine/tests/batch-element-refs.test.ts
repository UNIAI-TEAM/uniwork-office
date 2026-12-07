import { describe, expect, it } from 'vitest'
import { resolveElementRefs } from '../src/identity'
import { addElement, createBlankPptx, openPptx } from '../src/index'
import type { SlideElement } from '../src/types'

const shape = (base: SlideElement, id: string, nvId: number, guid?: string) => ({
  ...base,
  id,
  nvId: String(nvId),
  anchor: {
    ...base.anchor,
    originalXml: guid
      ? `<p:cNvPr id="${nvId}"><a16:creationId id="{${guid}-0000-0000-0000-000000000001}"/></p:cNvPr>`
      : `<p:cNvPr id="${nvId}"/>`,
  },
})

describe('batch element references', () => {
  it('keeps the first shape for every spelling, including collisions between ID forms', async () => {
    const opened = await openPptx(await createBlankPptx())
    const base = addElement(opened.deck.slides[0]!, {
      kind: 'rect',
      offset: { x: 0, y: 0, cx: 1000, cy: 1000 },
    })
    const a = shape(base, 'first', 4, 'AABBAABB')
    const b = shape(base, 'e_4', 5, 'AABBAABB')
    const c = { ...base, id: 'child', nvId: '6', anchor: { ...base.anchor, originalXml: '' } }
    const shapes = [a, b, c]
    expect(
      resolveElementRefs(shapes, ['e_5', 'e_aabbaabb', 'e_4', 'child', 'e_6', 'missing', 'first']),
    ).toEqual([b, a, a, c, c, undefined, a])
    expect(resolveElementRefs(shapes, ['e_4', 'e_4'])).toEqual([a, a])
    expect(resolveElementRefs(shapes, [])).toEqual([])
  })
})
