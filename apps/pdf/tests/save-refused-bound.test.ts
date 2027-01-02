/** A UniWork working copy that refuses a write is never offered a local Save As. */
import { afterEach, expect, it, vi } from 'vitest'
import { SAVE_REFUSED_LABELS } from '@genoffice/ui'
import { makePdf, openApp, wait } from './helpers/app-file'

vi.mock('../src/renderer/open-document', async () =>
  (await import('./helpers/app-file-view')).openDocumentMock(),
)

let app: Awaited<ReturnType<typeof openApp>>
afterEach(() => app.unmount())

it('reports a refused Ctrl+S of a bound copy without going on to Save As', async () => {
  const requestSaveAs = vi.fn()
  const save = vi.fn(async () => ({
    ok: false,
    error: "EACCES: permission denied, open '/docs/a.pdf'",
  }))
  app = await openApp(await makePdf(), () => ({
    save,
    requestSaveAs,
    uniworkState: async () => ({ bound: true, readOnly: false }),
  }))
  await wait(100)
  await app.press('s')
  await wait(200)

  expect(save).toHaveBeenCalledOnce()
  expect(requestSaveAs).not.toHaveBeenCalled()
  expect(app.host.textContent).not.toContain(SAVE_REFUSED_LABELS.en)
  expect(app.host.textContent).toContain('EACCES')
})
