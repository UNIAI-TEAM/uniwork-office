// @vitest-environment node
import { afterEach, expect, it } from 'vitest'
import { addElement, createBlankPptx, openPptx } from '@genoffice/pptx-engine'
import {
  callSessionHandler,
  createSession,
  MemoryHostIO,
  sessions,
  type HandlerContext,
} from '../src/session'

afterEach(() => sessions.clear())

async function openText() {
  const opened = await openPptx(await createBlankPptx())
  const element = addElement(opened.deck.slides[0]!, {
    kind: 'textbox',
    offset: { x: 0, y: 0, cx: 1828800, cy: 914400 },
    paragraphs: [{ runs: [{ text: 'Review summary', fontSize: 15 }] }],
  })
  createSession(1, { path: 'Review.pptx', opened, fitWidthPx: 1280 })
  const ctx: HandlerContext = { clientId: 1, host: new MemoryHostIO() }
  return { ctx, id: element.id }
}

it('returns font-size drift notes from a canonical transaction', async () => {
  const { ctx, id } = await openText()
  const result = callSessionHandler('slides:apply-txn', ctx, {
    ops: [
      {
        op: 'setText',
        target: { slide: 0, el: id },
        paragraphs: [{ runs: [{ text: 'Updated review', fontSize: 14 }] }],
      },
    ],
  })
  expect(result?.applied).toBe(true)
  expect(result?.records?.[0]?.note).toContain('15pt → 14pt')
})

it('returns font-size drift notes from edit scripts but keeps plain rewrites silent', async () => {
  const { ctx, id } = await openText()
  const edit = (fontSize?: number) =>
    callSessionHandler('slides:apply-edit-script', ctx, {
      slideIndex: 0,
      boxes: [],
      edits: [
        {
          kind: 'text',
          id,
          paragraphs: [
            { runs: [{ text: 'Updated review', ...(fontSize === undefined ? {} : { fontSize }) }] },
          ],
        },
      ],
      fitWidthPx: 1280,
    })
  expect(edit()).toHaveProperty('slide')
  expect(edit()).not.toHaveProperty('notes')
  expect(edit(14)).toHaveProperty('notes', [expect.stringContaining('15pt → 14pt')])
})
