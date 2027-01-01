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

describe('effects the animation pane has no row for', () => {
  it('stay in place on a group member when another effect is added', async () => {
    const blank = await openPptx(await createBlankPptx())
    for (const x of [1000000, 2000000, 3000000]) {
      addElement(blank.deck.slides[0]!, { kind: 'rect', offset: box(x) })
    }
    const opened = await openPptx(await savePptx(blank))
    const shapes = () => opened.deck.slides[0]!.elements.filter((e) => e.type === 'shape')
    const [a, , c] = shapes().map((e) => elementSpid(e)!)
    const base = { effect: 'fade' as const, trigger: 'onClick' as const, durationMs: 500 }
    setSlideAnimations(opened.deck.slides[0]!, [
      { ...base, spid: a!, delayMs: 0 },
      { ...base, spid: c!, delayMs: 0 },
    ])
    expect(
      groupElements(
        opened,
        0,
        shapes()
          .slice(0, 2)
          .map((e) => e.id),
      ),
    ).toBeTruthy()

    createSession(1, { path: 'grouped.pptx', opened, fitWidthPx: 1280 })
    const editor: HandlerContext = { clientId: 1, host: new MemoryHostIO() }
    const listed = callSessionHandler('slides:get-animations', editor, 0)
    expect(listed).toHaveLength(1)
    const added = { ...listed[0]!, effect: 'appear' as const, durationMs: 0 }
    expect(
      callSessionHandler('slides:set-animations', editor, {
        slideIndex: 0,
        items: [...listed, added].map(({ targetName: _name, ...item }) => item),
      }),
    ).toBe(true)

    const after = getSlideAnimations(sessions.get(1)!.opened.deck.slides[0]!)
    expect(after.map((x) => [x.spid, x.effect])).toEqual([
      [a, 'fade'],
      [c, 'fade'],
      [c, 'appear'],
    ])
  })
})
