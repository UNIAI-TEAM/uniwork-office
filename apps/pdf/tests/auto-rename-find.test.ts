/** After an untitled file is renamed from its text, the viewer reads it under the new name. */
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { makePdf, openApp, wait } from './helpers/app-file'

vi.mock('../src/renderer/open-document', async () =>
  (await import('./helpers/app-file-view')).openDocumentMock(),
)

let app: Awaited<ReturnType<typeof openApp>>
afterEach(() => app.unmount())

it('finds text in a file that was just auto-renamed', async () => {
  const autoRename = vi.fn()
  app = await openApp(await makePdf('needle'), (file) => ({
    save: async () => {
      file.mtime++
      return { ok: true }
    },
    // main renames the file and takes the old path's read grant away
    autoRename: autoRename.mockImplementation(async () => {
      file.path = '/docs/Hello.pdf'
      return { renamed: true, path: file.path, name: 'Hello.pdf' }
    }),
  }))
  await app.click('Edit')
  await app.click('Insert text')
  await app.type(await app.until<HTMLTextAreaElement>('.pdf-static-text-dialog textarea'), 'Hello')
  const confirm = app.$<HTMLButtonElement>('.pdf-static-text-dialog .btn-primary')!
  await act(async () => confirm.click())
  const s = await app.scale()
  await app.pointer(app.$('.pdf-page')!, 'click', 60 * s, 60 * s)
  await app.press('s')
  await wait(2600)
  expect(autoRename).toHaveBeenCalled()

  await app.press('f')
  await app.type(await app.until<HTMLInputElement>('.pdf-search-input'), 'needle')
  await wait(800)

  expect(app.$('.pdf-search-count')?.textContent).toBe('1 / 1')
})
