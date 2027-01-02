/** Edits made on one file are never written into another that has since taken its place. */
import { afterEach, expect, it, vi } from 'vitest'
import { makePdf, openApp, wait } from './helpers/app-file'

vi.mock('../src/renderer/open-document', async () =>
  (await import('./helpers/app-file-view')).openDocumentMock(),
)

let app: Awaited<ReturnType<typeof openApp>>
afterEach(() => app.unmount())

it('refuses to save over a file that was replaced, and keeps the edits', async () => {
  const save = vi.fn(async () => ({ ok: true }))
  app = await openApp(await makePdf(), () => ({
    save,
    pickAttachmentFile: async () => ({ ok: true, name: 'a.txt', bytesBase64: 'eA==', size: 1 }),
  }))
  await app.click('View')
  await app.click('Attachments')
  await app.click('Add file')
  app.file.bytes = await makePdf('another')
  app.file.mtime++
  await app.press('s')
  await wait(200)

  expect(save).not.toHaveBeenCalled()
  expect(app.host.textContent).toContain('changed outside')
  expect(app.host.textContent).toContain('Pending save')
})

it('refuses to redact in place a file that was replaced', async () => {
  const save = vi.fn(async () => ({ ok: true }))
  let saveAs!: (target: string) => void
  window.confirm = () => true
  app = await openApp(await makePdf(), (file) => ({
    save,
    // a copy already redacted once: main answers with the same path as the target
    requestRedactionCopy: async () => {
      file.bytes = await makePdf('another')
      file.mtime++
      saveAs(file.path)
      return true
    },
    onSaveAsRequest: (handler: typeof saveAs) => {
      saveAs = handler
      return () => {}
    },
  }))
  await app.click('Annotate')
  await app.click('Redact area')
  const s = await app.scale()
  const layer = await app.until('.pdf-redaction-layer')
  await app.pointer(layer, 'pointerdown', 20 * s, 20 * s)
  await app.pointer(layer, 'pointermove', 120 * s, 120 * s)
  await app.pointer(layer, 'pointerup', 120 * s, 120 * s)
  await app.click('Apply redactions')
  await wait(200)

  expect(save).not.toHaveBeenCalled()
  expect(app.host.textContent).toContain('changed outside')
})
