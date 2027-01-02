/** A reload after an outside change must not take an open text box with it. */
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { held, makePdf, openApp, wait } from './helpers/app-file'
import { view } from './helpers/app-file-view'

vi.mock('../src/renderer/open-document', async () =>
  (await import('./helpers/app-file-view')).openDocumentMock(),
)

let app: Awaited<ReturnType<typeof openApp>>
afterEach(() => app.unmount())

async function openNoteBox() {
  await app.click('Annotate')
  await app.click('Note')
  const s = await app.scale()
  await app.pointer(await app.until('.pdf-draw-layer'), 'pointerdown', 40 * s, 40 * s)
  const box = await app.until<HTMLTextAreaElement>('.pdf-note-draft-box textarea')
  await app.type(box, 'keep me')
}

const replaced = async () => {
  app.file.bytes = await makePdf('another')
  app.file.mtime++
  await act(async () => view.stales[0]!())
}

const typed = () => app.$<HTMLTextAreaElement>('.pdf-note-draft-box textarea')?.value

it('does not start the reload while a box holds typed text', async () => {
  app = await openApp(await makePdf())
  await openNoteBox()
  await replaced()
  await wait(3500)

  expect(typed()).toBe('keep me')
})

it('drops a reload that was already running when the box was typed into', async () => {
  app = await openApp(await makePdf())
  const slow = held()
  view.gate = slow.promise
  await replaced()
  await wait(3200)
  await openNoteBox()
  slow.release()
  await wait(500)

  expect(typed()).toBe('keep me')
})
