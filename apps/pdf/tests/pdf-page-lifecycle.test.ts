import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { PdfPage } from '../src/renderer/PdfPage'

afterEach(() => vi.restoreAllMocks())

it('cancels stale text readers, retains the last raster until replacement, and handles rejected page loads', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const host = document.createElement('div')
  const root = createRoot(host)
  const onRenderState = vi.fn()
  const mount = (doc: PDFDocumentProxy, visible = true) =>
    act(async () => {
      root.render(
        createElement(PdfPage, {
          doc,
          pageNo: 1,
          scale: 1,
          rotationDelta: 0,
          visible,
          onRenderState,
        }),
      )
    })
  const cancelText = vi.fn()
  const stream = new ReadableStream({ cancel: cancelText })
  const page = {
    rotate: 0,
    getViewport: () => ({
      width: 100,
      height: 100,
      scale: 1,
      rotation: 0,
      rawDims: { pageWidth: 100, pageHeight: 100, pageX: 0, pageY: 0 },
    }),
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    streamTextContent: () => stream,
  }
  const doc = { getPage: async () => page } as unknown as PDFDocumentProxy
  let rejectLoad!: (reason: Error) => void
  const pending = new Promise<typeof page>((_, reject) => {
    rejectLoad = reject
  })
  const replacement = { getPage: () => pending } as unknown as PDFDocumentProxy
  try {
    await mount(doc)
    const bitmap = host.querySelector('canvas')
    expect(bitmap).not.toBeNull()
    expect(stream.locked).toBe(true)
    await mount(replacement)
    expect(cancelText).toHaveBeenCalledOnce()
    expect(host.querySelector('canvas')).toBe(bitmap)
    await act(async () => {
      rejectLoad(new Error('document destroyed'))
    })
    expect(onRenderState).not.toHaveBeenCalledWith(replacement, 1, false)
    await mount(replacement, false)
    expect(host.querySelector('canvas')).toBeNull()
    expect(onRenderState).toHaveBeenCalledWith(replacement, 1, false)
  } finally {
    await act(async () => root.unmount())
  }
})
