/** A stamp cannot take a change that the save in flight would throw away. */
import { afterEach, expect, it, vi } from 'vitest'
import { applySaveRequest } from '../src/main/save-pdf'
import { held, makePdf, openApp, wait } from './helpers/app-file'

vi.mock('../src/renderer/open-document', async () =>
  (await import('./helpers/app-file-view')).openDocumentMock(),
)
// jsdom has no canvas to turn the stamp's pixels into a picture
vi.mock('../src/renderer/saved-stamp', async (actual) => ({
  ...(await actual<typeof import('../src/renderer/saved-stamp')>()),
  rgbaToPng: () => PNG,
}))

const PNG = vi.hoisted(
  () =>
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWkMYwAAAABJRU5ErkJggg==',
)

let app: Awaited<ReturnType<typeof openApp>>
afterEach(() => app.unmount())

type Request = Parameters<typeof applySaveRequest>[1]

it('does not accept a resize that the slow save would drop', async () => {
  const stamped = await applySaveRequest(await makePdf(), {
    path: '/docs/a.pdf',
    markups: [],
    formValues: [],
    stamps: [],
    drawings: [{ kind: 'image', pageIndex: 0, image: PNG, rect: [50, 150, 150, 250] }],
  } as unknown as Request)
  const slow = held()
  const save = vi.fn()
  app = await openApp(stamped.bytes, (file) => ({
    savedStampPicture: async () => ({ width: 1, height: 1, rgba: new Uint8Array(4) }),
    save: save.mockImplementation(async (request: Request) => {
      await slow.promise
      file.bytes = (await applySaveRequest(file.bytes, request)).bytes
      file.mtime++
      return { ok: true }
    }),
  }))
  // the thumbnail draws the same layer: only the page's own takes the pointer
  const shape = () => app.$('.pdf-page .pdf-draw-shape')!
  const handles = () => [...app.host.querySelectorAll('.pdf-page .pdf-draw-handle')]
  // the fit width settles after the first layout, so the scale is read at every use
  const drag = async (target: Element, from: [number, number], to: [number, number]) => {
    const s = await app.scale()
    await app.pointer(target, 'pointerdown', from[0] * s, from[1] * s)
    await app.pointer(target, 'pointermove', to[0] * s, to[1] * s)
    await app.pointer(target, 'pointerup', to[0] * s, to[1] * s)
  }

  await wait(500)
  const click = async (x: number, y: number) => {
    const s = await app.scale()
    await app.pointer(await app.until('.pdf-page-content'), 'click', x * s, y * s)
  }
  await click(100, 100)
  await app.until('.pdf-page .pdf-draw-shape')
  // long drags: the page is drawn very small here, and under 3 px is a click
  await drag(shape(), [100, 100], [200, 100])
  await drag(shape(), [200, 100], [200, 100]) // a click selects it
  await wait(100)
  expect(handles()).toHaveLength(4)

  await app.press('s')
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
  const corner = handles()[3]
  if (corner) await drag(corner, [250, 150], [290, 190])
  const accepted = !!corner
  slow.release()
  await wait(2600)

  expect(accepted).toBe(false)
  // and once the save is done the stamp can be adjusted again
  await click(200, 100)
  await vi.waitFor(() => expect(handles()).toHaveLength(4))
})
