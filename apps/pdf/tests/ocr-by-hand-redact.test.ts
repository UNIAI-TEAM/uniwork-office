/** Text recognized by hand and not yet saved is not lost to "Apply redactions". */
import { afterEach, expect, it, vi } from 'vitest'
import { makePdf, openApp, wait } from './helpers/app-file'

vi.mock('../src/renderer/open-document', async () =>
  (await import('./helpers/app-file-view')).openDocumentMock(),
)
// jsdom draws nothing: the page bitmap is a stand-in, the pass itself is the app's
vi.mock('../src/renderer/ocr-layer', async (actual) => ({
  ...(await actual<typeof import('../src/renderer/ocr-layer')>()),
  renderPageForOcr: async () => 'png',
}))

let app: Awaited<ReturnType<typeof openApp>>
afterEach(() => app.unmount())

it('asks for a Save first while hand-recognized text is unsaved', async () => {
  const line = { text: 'delivery note', confidence: 1, box: [0.1, 0.8, 0.9, 0.85] }
  const ocrPage = vi.fn(async () => [line])
  const requestRedactionCopy = vi.fn(async () => true)
  window.confirm = () => true
  app = await openApp(await makePdf('', 2), () => ({
    ocrPage,
    requestRedactionCopy,
    surveyPages: async () => ({ sparse: [0, 1], widgets: [] }),
  }))
  await vi.waitFor(() => expect(ocrPage).toHaveBeenCalledTimes(2), { timeout: 5000 })
  await app.click('View')
  await app.click('Recognize text')
  await vi.waitFor(() => expect(ocrPage).toHaveBeenCalledTimes(4), { timeout: 5000 })
  await wait(100)

  await app.click('Annotate')
  await app.click('Redact area')
  const s = await app.scale()
  const layer = await app.until('.pdf-redaction-layer')
  await app.pointer(layer, 'pointerdown', 20 * s, 20 * s)
  await app.pointer(layer, 'pointermove', 120 * s, 60 * s)
  await app.pointer(layer, 'pointerup', 120 * s, 60 * s)
  await app.click('Apply redactions')
  await wait(100)

  // the copy is written without the recognized text, and the reload drops it
  expect(requestRedactionCopy).not.toHaveBeenCalled()
  expect(app.host.textContent).toContain('Save other pending changes before applying redactions.')
})
