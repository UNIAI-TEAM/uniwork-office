// @vitest-environment node
import { afterEach, expect, it } from 'vitest'
import { createBlankPptx, openPptx } from '@genoffice/pptx-engine'
import {
  callSessionHandler,
  createSession,
  MemoryHostIO,
  sessions,
  takeSnapshot,
  type HandlerContext,
} from '../src/session'

afterEach(() => sessions.clear())
async function setup() {
  const session = createSession(1, {
    path: 'Review.pptx',
    opened: await openPptx(await createBlankPptx()),
    fitWidthPx: 1280,
  })
  const ctx: HandlerContext = { clientId: 1, host: new MemoryHostIO() }
  const added = callSessionHandler('slides:add-element', ctx, {
    slideIndex: 0,
    kind: 'rect',
    xPx: 100,
    yPx: 100,
    wPx: 200,
    hPx: 100,
    fitWidthPx: 1280,
  })!
  // Saving is not part of a preview; start the gesture from an ordinary clean deck.
  await callSessionHandler('slides:save', ctx)
  session.undoStack = []
  const op = {
    slideIndex: 0,
    sourceId: added.sourceId,
    xPx: 100,
    yPx: 100,
    wPx: 300,
    hPx: 100,
    rotationDeg: 0,
    fitWidthPx: 1280,
  }
  return { ctx, session, op }
}

it('Escape restores the clean deck and both history stacks, then redo and undo still work', async () => {
  const { ctx, session, op } = await setup()
  callSessionHandler('slides:edit-transform', ctx, op)
  callSessionHandler('slides:undo', ctx)
  const before = takeSnapshot(session),
    undo = [...session.undoStack],
    redo = [...session.redoStack]
  callSessionHandler('slides:edit-transform', ctx, { ...op, preview: true, wPx: 400 })
  callSessionHandler('slides:edit-transform', ctx, { ...op, preview: true, wPx: 500 })
  expect(callSessionHandler('slides:is-dirty', ctx)).toBe(true)
  expect(
    callSessionHandler('slides:cancel-transform-preview', ctx, { slideIndex: 0 }),
  ).not.toBeNull()
  expect(takeSnapshot(session)).toEqual(before)
  expect(session.undoStack).toEqual(undo)
  expect(session.redoStack).toEqual(redo)
  expect(callSessionHandler('slides:is-dirty', ctx)).toBe(false)
  expect(
    callSessionHandler('slides:redo', ctx)?.[0]?.nodes.find((n) => n.sourceId === op.sourceId)?.box
      .w,
  ).toBeCloseTo(300)
  callSessionHandler('slides:undo', ctx)
  expect(takeSnapshot(session)).toEqual(before)
})

it('cancellation at the undo cap does not evict the oldest entry', async () => {
  const { ctx, session, op } = await setup()
  session.undoStack = Array.from({ length: 50 }, () => takeSnapshot(session))
  const undo = [...session.undoStack]
  callSessionHandler('slides:edit-transform', ctx, { ...op, preview: true })
  callSessionHandler('slides:cancel-transform-preview', ctx, { slideIndex: 0 })
  expect(session.undoStack).toEqual(undo)
})

it('another attached client cannot cancel the owner and intervening edits are never rolled back', async () => {
  const { ctx, session, op } = await setup()
  sessions.set(2, session)
  const other = { ...ctx, clientId: 2 }
  callSessionHandler('slides:edit-transform', ctx, { ...op, preview: true })
  expect(callSessionHandler('slides:cancel-transform-preview', other, { slideIndex: 0 })).toBeNull()
  callSessionHandler('slides:set-notes', other, { slideIndex: 0, text: 'Keep the review note' })
  expect(callSessionHandler('slides:cancel-transform-preview', ctx, { slideIndex: 0 })).toBeNull()
  expect(callSessionHandler('slides:get-notes', other, 0)).toBe('Keep the review note')
})

it('invalid previews do not clear redo and final commits remain one undo step', async () => {
  const { ctx, session, op } = await setup()
  callSessionHandler('slides:edit-transform', ctx, op)
  callSessionHandler('slides:undo', ctx)
  const redo = [...session.redoStack]
  expect(
    callSessionHandler('slides:edit-transform', ctx, { ...op, preview: true, wPx: Infinity }),
  ).toBeNull()
  expect(session.redoStack).toEqual(redo)
  callSessionHandler('slides:edit-transform', ctx, { ...op, preview: true })
  callSessionHandler('slides:edit-transform', ctx, { ...op, wPx: 450 })
  expect(session.undoStack).toHaveLength(1)
  expect(callSessionHandler('slides:cancel-transform-preview', ctx, { slideIndex: 0 })).toBeNull()
  expect(
    callSessionHandler('slides:undo', ctx)?.[0]?.nodes.find((n) => n.sourceId === op.sourceId)?.box
      .w,
  ).toBeCloseTo(200)
})

it('master preview cancellation restores the live part, archive and history without a synthetic edit', async () => {
  const { ctx, session } = await setup()
  const items = callSessionHandler('slides:master-enter', ctx, 1280)!.items
  expect(items.length).toBeGreaterThan(0)
  const node = callSessionHandler('slides:master-add-element', ctx, {
    kind: 'rect',
    xPx: 10,
    yPx: 10,
    wPx: 200,
    hPx: 100,
    fitWidthPx: 1280,
  })!
  const before = takeSnapshot(session),
    master = structuredClone(session.masterEdit),
    undo = [...session.undoStack]
  callSessionHandler('slides:master-edit-transform', ctx, {
    sourceId: node.sourceId,
    xPx: 30,
    yPx: 30,
    wPx: 700,
    hPx: 80,
    rotationDeg: 0,
    fitWidthPx: 1280,
    preview: true,
  })
  expect(callSessionHandler('slides:master-cancel-transform-preview', ctx)).not.toBeNull()
  expect(session.masterEdit).toEqual(master)
  expect(takeSnapshot(session)).toEqual(before)
  expect(session.undoStack).toEqual(undo)
})
