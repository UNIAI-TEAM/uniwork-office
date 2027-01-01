// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import {
  addElement,
  createBlankPptx,
  elementSpid,
  getSlideAnimations,
  groupElements,
  openPptx,
  savePptx,
  setSlideAnimations,
} from '@genoffice/pptx-engine'
import {
  callSessionHandler,
  createSession,
  MemoryHostIO,
  sessions,
  type HandlerContext,
} from '../src/session'

afterEach(() => sessions.clear())

const box = (x: number) => ({ x, y: 1000000, cx: 900000, cy: 600000 })

/**
 * A session over `count` rectangles, the two in `members` grouped afterwards, with a fade on
 * each of `animated` (indexes of the rectangles, in playing order).
 */
async function grouped(count: number, members: [number, number], animated: number[]) {
  const blank = await openPptx(await createBlankPptx())
  for (let i = 0; i < count; i++) {
    addElement(blank.deck.slides[0]!, { kind: 'rect', offset: box(1000000 * (i + 1)) })
  }
  const opened = await openPptx(await savePptx(blank))
  const shapes = opened.deck.slides[0]!.elements.filter((e) => e.type === 'shape')
  const spids = shapes.map((e) => elementSpid(e)!)
  setSlideAnimations(
    opened.deck.slides[0]!,
    animated.map((i) => ({
      spid: spids[i]!,
      effect: 'fade' as const,
      trigger: 'onClick' as const,
      durationMs: 500,
      delayMs: 0,
    })),
  )
  expect(
    groupElements(
      opened,
      0,
      members.map((i) => shapes[i]!.id),
    ),
  ).toBeTruthy()
  createSession(1, { path: 'grouped.pptx', opened, fitWidthPx: 1280 })
  const editor: HandlerContext = { clientId: 1, host: new MemoryHostIO() }
  const listed = callSessionHandler('slides:get-animations', editor, 0)
  const save = (items: typeof listed) =>
    callSessionHandler('slides:set-animations', editor, {
      slideIndex: 0,
      items: items.map(({ targetName: _name, ...item }) => item),
    })
  const after = () => getSlideAnimations(sessions.get(1)!.opened.deck.slides[0]!)
  return { spids, listed, save, after }
}

describe('effects the animation pane has no row for', () => {
  it('stay in place on a group member when another effect is added', async () => {
    const { spids, listed, save, after } = await grouped(3, [0, 1], [0, 2])
    const [a, , c] = spids
    expect(listed).toHaveLength(1)
    expect(save([...listed, { ...listed[0]!, effect: 'appear', durationMs: 0 }])).toBe(true)
    expect(after().map((x) => [x.spid, x.effect])).toEqual([
      [a, 'fade'],
      [c, 'fade'],
      [c, 'appear'],
    ])
  })

  it('keep their place when the row before them is deleted', async () => {
    const { spids, listed, save, after } = await grouped(4, [1, 2], [0, 1, 3])
    expect(listed).toHaveLength(2)
    expect(save(listed.slice(1))).toBe(true)
    expect(after().map((x) => x.spid)).toEqual([spids[1], spids[3]])
  })
})
