import { describe, expect, it } from 'vitest'
import {
  addElement,
  createBlankPptx,
  duplicateSlide,
  elementSpid,
  getSlideAdvanceTime,
  getSlideAnimations,
  getSlideTransition,
  openPptx,
  savePptx,
  setSlideAdvanceTime,
  setSlideAnimations,
  setSlideTransition,
} from '../src/index'
import type { TextElement } from '../src/types'

describe('persisted slide advance timings', () => {
  it('saves and reopens timings without changing slide content or click animations', async () => {
    const opened = await openPptx(await createBlankPptx())
    const first = opened.deck.slides[0]!
    const title = addElement(first, {
      kind: 'textbox',
      offset: { x: 914400, y: 914400, cx: 6096000, cy: 914400 },
      paragraphs: [{ runs: [{ text: 'Quarterly update', bold: true, fontSize: 32 }] }],
    })
    setSlideAnimations(first, [
      {
        spid: elementSpid(title)!,
        effect: 'fade',
        trigger: 'onClick',
        durationMs: 500,
        delayMs: 0,
      },
    ])
    const second = duplicateSlide(opened, 0)!
    setSlideAdvanceTime(first, 1500)
    setSlideAdvanceTime(second, 2750)

    const reopened = await openPptx(await savePptx(opened))
    expect(reopened.deck.slides.map(getSlideAdvanceTime)).toEqual([1500, 2750])
    for (const slide of reopened.deck.slides) {
      const savedTitle = slide.elements.find(
        (element): element is TextElement => element.type === 'text',
      )
      expect(savedTitle?.text?.paragraphs[0]?.runs[0]).toMatchObject({
        text: 'Quarterly update',
        bold: true,
        fontSize: 32,
      })
      expect(getSlideAnimations(slide)).toMatchObject([
        { effect: 'fade', trigger: 'onClick', durationMs: 500, delayMs: 0 },
      ])
    }
    // A subsequent unedited save must not drop the imported timings.
    const again = await openPptx(await savePptx(reopened))
    expect(again.deck.slides.map(getSlideAdvanceTime)).toEqual([1500, 2750])
  })

  it.each(['fade', 'morph', 'none'] as const)(
    'keeps an imported timing when changing the transition to %s',
    async (kind) => {
      const opened = await openPptx(await createBlankPptx())
      setSlideTransition(opened.deck.slides[0]!, 'morph')
      setSlideAdvanceTime(opened.deck.slides[0]!, 3200)
      const imported = await openPptx(await savePptx(opened))
      setSlideTransition(imported.deck.slides[0]!, kind)

      const reopened = await openPptx(await savePptx(imported))
      expect(getSlideTransition(reopened.deck.slides[0]!)).toBe(kind)
      expect(getSlideAdvanceTime(reopened.deck.slides[0]!)).toBe(3200)
      const xml = reopened.archive.readText(reopened.deck.slides[0]!.path)!
      // fade and morph are written as Choice + Fallback, and both carry the timing
      expect(xml.match(/advTm="3200"/g)).toHaveLength(kind === 'none' ? 1 : 2)
    },
  )

  it('distinguishes an immediate advance from an unset timing after save and reopen', async () => {
    const opened = await openPptx(await createBlankPptx())
    const first = opened.deck.slides[0]!
    const second = duplicateSlide(opened, 0)!
    setSlideTransition(first, 'fade')
    setSlideAdvanceTime(first, 0)
    setSlideAdvanceTime(second, 4000)
    setSlideAdvanceTime(second, null)

    const reopened = await openPptx(await savePptx(opened))
    expect(reopened.deck.slides.map(getSlideAdvanceTime)).toEqual([0, null])
    expect(getSlideTransition(reopened.deck.slides[0]!)).toBe('fade')
    expect(reopened.archive.readText(reopened.deck.slides[1]!.path)).not.toContain('advTm=')
  })
})
