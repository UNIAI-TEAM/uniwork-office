// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import {
  createBlankPptx,
  duplicateSlide,
  getSlideAdvanceTime,
  openPptx,
} from '@genoffice/pptx-engine'
import {
  callSessionHandler,
  createSession,
  MemoryHostIO,
  sessions,
  type HandlerContext,
} from '../src/session'

afterEach(() => sessions.clear())

async function openShow() {
  const opened = await openPptx(await createBlankPptx())
  duplicateSlide(opened, 0)
  createSession(1, { path: 'timed-show.pptx', opened, fitWidthPx: 1280 })
  const host = new MemoryHostIO()
  const editor: HandlerContext = { clientId: 1, host }
  // The presenter/audience host shares the document session with the editor.
  sessions.set(2, sessions.get(1)!)
  const audience: HandlerContext = { clientId: 2, host }
  return { editor, audience, host }
}

describe('show timing session integration', () => {
  it('reads the shared timings, undoes the batch in one step, and persists through the host', async () => {
    const { editor, audience, host } = await openShow()
    expect(
      callSessionHandler('slides:set-advance-times', editor, {
        times: [
          { slideIndex: 0, ms: 1500 },
          { slideIndex: 1, ms: 2500 },
        ],
      }),
    ).toBe(true)
    const timing = (index: number) => callSessionHandler('slides:get-show-timing', audience, index)
    expect(timing(0)).toMatchObject({ advanceMs: 1500, narrationIds: [] })
    expect(timing(1)).toMatchObject({ advanceMs: 2500, narrationIds: [] })

    callSessionHandler('slides:undo', editor)
    expect([timing(0).advanceMs, timing(1).advanceMs]).toEqual([null, null])
    callSessionHandler('slides:redo', editor)
    expect([timing(0).advanceMs, timing(1).advanceMs]).toEqual([1500, 2500])

    expect(await callSessionHandler('slides:save', editor)).toMatchObject({
      ok: true,
      path: 'timed-show.pptx',
    })
    const reopened = await openPptx(host.files.get('timed-show.pptx')!)
    expect(reopened.deck.slides.map(getSlideAdvanceTime)).toEqual([1500, 2500])
    expect(callSessionHandler('slides:is-dirty', editor)).toBe(false)
    host.calls.length = 0
    expect(timing(0).advanceMs).toBe(1500)
    expect(callSessionHandler('slides:is-dirty', editor)).toBe(false)
    expect(host.calls).toEqual([])
  })

  it('rejects an invalid timing batch atomically through the existing edit transaction', async () => {
    const { editor, audience } = await openShow()
    expect(
      callSessionHandler('slides:set-advance-times', editor, {
        times: [
          { slideIndex: 0, ms: 1500 },
          { slideIndex: 1, ms: -1 },
        ],
      }),
    ).toBe(false)
    expect(callSessionHandler('slides:get-show-timing', audience, 0).advanceMs).toBeNull()
    expect(callSessionHandler('slides:get-show-timing', audience, 1).advanceMs).toBeNull()
    expect(callSessionHandler('slides:is-dirty', editor)).toBe(false)
  })
})
