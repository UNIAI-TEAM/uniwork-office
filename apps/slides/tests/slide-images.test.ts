import { describe, expect, it } from 'vitest'
import type { RenderFill, RenderNode, RenderSlide } from '@genoffice/pptx-render'
import { deckImageUrls, imageUrls } from '../src/renderer/slide-images'

describe('renderer image dependencies', () => {
  const fill = (url: string) => ({ kind: 'image', dataUrl: url })
  const text = (image: string) => ({ lines: [{ runs: [{ image }] }] })
  const children = [
    { type: 'picture', dataUrl: 'photo', fill: fill('pic-fill') },
    { type: 'shape', fill: fill('shape'), fillOverlay: fill('overlay'), text: text('bullet') },
    {
      type: 'table',
      bgFill: fill('table'),
      cells: [{ fill: fill('cell'), text: text('cell-bullet') }],
    },
    {
      type: 'chart',
      bgFill: fill('chart'),
      plotRect: { fill: fill('plot') },
      bars: [{ fill: fill('bar') }],
    },
  ]
  const nodes = [
    { type: 'group', decoration: true, children },
    { type: 'picture', dataUrl: 'photo' },
  ] as unknown as RenderNode[]
  it('collects the images used by every painter, including inherited and nested content', () => {
    expect([...imageUrls(nodes, fill('bg') as RenderFill)]).toEqual([
      'bg',
      'photo',
      'pic-fill',
      'shape',
      'overlay',
      'bullet',
      'table',
      'cell',
      'cell-bullet',
      'chart',
      'plot',
      'bar',
    ])
  })
  it('tracks changed or removed slides while preserving unchanged slide references', () => {
    const first = { nodes, background: fill('bg') } as RenderSlide
    const last = { nodes: [], background: fill('last') } as unknown as RenderSlide
    expect(deckImageUrls([first, last]).has('bar')).toBe(true)
    expect([...deckImageUrls([last, { ...first, nodes: [] }])]).toEqual(['last', 'bg'])
    expect([...deckImageUrls([last])]).toEqual(['last'])
  })
})
