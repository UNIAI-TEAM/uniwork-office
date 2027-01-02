/** Save on an unchanged UniWork copy rewrites the file: the viewer can still read it after. */
import { afterEach, expect, it, vi } from 'vitest'
import { makePdf, openApp, wait } from './helpers/app-file'

vi.mock('../src/renderer/open-document', async () =>
  (await import('./helpers/app-file-view')).openDocumentMock(),
)

let app: Awaited<ReturnType<typeof openApp>>
afterEach(() => app.unmount())

it('finds text after a forced rewrite and a new edit', async () => {
  const save = vi.fn()
  app = await openApp(await makePdf('needle'), (file) => ({
    uniworkState: async () => ({ bound: true, readOnly: false }),
    // main writes the file's own bytes again: same content, new modification time
    save: save.mockImplementation(async () => {
      file.mtime++
      return { ok: true }
    }),
    pickAttachmentFile: async () => ({ ok: true, name: 'a.txt', bytesBase64: 'eA==', size: 1 }),
  }))
  await wait(100)
  await app.press('s')
  await wait(200)
  expect(save).toHaveBeenCalledOnce()

  await app.click('View')
  await app.click('Attachments')
  await app.click('Add file')
  await app.press('f')
  await app.type(await app.until<HTMLInputElement>('.pdf-search-input'), 'needle')
  await wait(800)

  expect(app.$('.pdf-search-count')?.textContent).toBe('1 / 1')
  expect(app.host.textContent).toContain('Pending save')
})
