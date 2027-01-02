import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { execFile, spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { CupsPrintJob } from '@genoffice/electron-utils/print-cups'
import { printJobOptions } from '@genoffice/electron-utils/print-job'
import type { PrinterOption } from '@genoffice/electron-utils/printer-options'
type IpcHandler = (
  event: {
    sender: {
      id: number
      printToPDF?: (opts: unknown) => Promise<Buffer>
      print?: (opts: unknown, cb: (ok: boolean, reason: string) => void) => void
    }
  },
  ...args: unknown[]
) => unknown

const ipcHandlers = new Map<string, IpcHandler>()
const ipcState = vi.hoisted(() => ({
  senderId: 1,
  spawnCalls: [] as Array<{ cmd: string; args: readonly string[]; opts: unknown }>,
  execFileCalls: [] as Array<{ cmd: string; args: readonly string[] }>,
  lpOptionsStdout: '',
  lpOptionsError: null as Error | null,
}))

const spawnMock = vi.fn((cmd: string, args: readonly string[], opts: unknown) => {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  })
  ipcState.spawnCalls.push({ cmd, args, opts })
  queueMicrotask(() => child.emit('close', 0))
  return child
})

const execFileMock = vi.fn(
  (
    cmd: string,
    args: readonly string[],
    cb: (err: Error | null, stdout: string, stderr: string) => void,
  ) => {
    ipcState.execFileCalls.push({ cmd, args })
    queueMicrotask(() => cb(ipcState.lpOptionsError, ipcState.lpOptionsStdout, ''))
  },
)

vi.mock('@genoffice/electron-utils/print-cups', async (importOriginal) => {
  const actual = await importOriginal<{
    printPdfViaCups: (
      pdf: Uint8Array,
      job: CupsPrintJob,
      spawnFn?: typeof spawn,
    ) => Promise<{ ok: boolean; error?: string }>
    printFileViaCups: (
      path: string,
      job: CupsPrintJob,
      pages?: readonly number[],
      spawnFn?: typeof spawn,
    ) => Promise<{ ok: boolean; error?: string }>
  }>()
  return {
    ...actual,
    printPdfViaCups: (pdf: Uint8Array, job: CupsPrintJob) =>
      actual.printPdfViaCups(pdf, job, spawnMock as unknown as typeof spawn),
    printFileViaCups: (path: string, job: CupsPrintJob, pages?: readonly number[]) =>
      actual.printFileViaCups(path, job, pages, spawnMock as unknown as typeof spawn),
  }
})

vi.mock('@genoffice/electron-utils/printer-options', async (importOriginal) => {
  const actual = await importOriginal<{
    queryPrinterOptions: (queue: string, execFileFn?: typeof execFile) => Promise<PrinterOption[]>
  }>()
  return {
    ...actual,
    queryPrinterOptions: (queue: string) =>
      actual.queryPrinterOptions(queue, execFileMock as unknown as typeof execFile),
  }
})

vi.mock('electron', () => ({
  app: {
    on: vi.fn(),
    whenReady: vi.fn(() => new Promise(() => {})),
    getPath: vi.fn(() => process.cwd()),
  },
  dialog: { showOpenDialog: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openExternal: vi.fn() },
  BrowserWindow: class {
    static fromWebContents = vi.fn(() => null)
    static getFocusedWindow = vi.fn(() => null)
  },
  WebContentsView: class {
    webContents = {
      id: ipcState.senderId,
      once: vi.fn(),
      on: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      loadURL: vi.fn(),
      loadFile: vi.fn(),
    }
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandler) => {
      ipcHandlers.set(channel, handler)
    }),
    on: vi.fn((channel: string, handler: IpcHandler) => {
      ipcHandlers.set(channel, handler)
    }),
    removeHandler: vi.fn(),
  },
}))

import { createPdfView } from '../src/main/pdf-main'
import { setUniworkDocumentPolicy } from '../src/main/uniwork-policy'
import { PDF_CHANNELS } from '../src/shared/ipc'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  filterPageParity,
  maySpoolOriginal,
  printPdf,
  printScaleForAreas,
  PRINT_DIALOG_TIMEOUT_MS,
} from '../src/renderer/print'

function fakeDoc(numPages: number, render = vi.fn(() => ({ promise: Promise.resolve() }))) {
  const getPage = vi.fn(async () => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
    render,
  }))
  return { doc: { numPages, getPage } as unknown as PDFDocumentProxy, getPage, render }
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,FAKE')
  // jsdom does not implement img.decode or window.print
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    writable: true,
    value: vi.fn(() => Promise.resolve()),
  })
  window.print = vi.fn(() => {
    window.dispatchEvent(new Event('afterprint'))
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('printPdf', () => {
  it('renders one image per page into a print root and opens the print dialog', async () => {
    const { doc, getPage, render } = fakeDoc(3)
    let imgsAtPrintTime = 0
    ;(window.print as ReturnType<typeof vi.fn>).mockImplementation(() => {
      imgsAtPrintTime = document.querySelectorAll('.pdf-print-root img').length
      window.dispatchEvent(new Event('afterprint'))
    })

    await printPdf(doc)

    expect(getPage).toHaveBeenCalledTimes(6)
    expect(getPage).toHaveBeenNthCalledWith(1, 1)
    expect(getPage).toHaveBeenNthCalledWith(2, 2)
    expect(getPage).toHaveBeenNthCalledWith(3, 3)
    expect(getPage).toHaveBeenNthCalledWith(4, 1)
    expect(getPage).toHaveBeenNthCalledWith(5, 2)
    expect(getPage).toHaveBeenNthCalledWith(6, 3)
    expect(render).toHaveBeenCalledTimes(3)
    expect(imgsAtPrintTime).toBe(3)
    expect(window.print).toHaveBeenCalledTimes(1)
  })

  it('removes the print root after the dialog closes', async () => {
    const { doc } = fakeDoc(2)
    await printPdf(doc)
    expect(document.querySelector('.pdf-print-root')).toBeNull()
  })

  it('renders only the requested pages, sorted, when given a subset', async () => {
    const { doc, getPage, render } = fakeDoc(5)
    let imgsAtPrintTime = 0
    ;(window.print as ReturnType<typeof vi.fn>).mockImplementation(() => {
      imgsAtPrintTime = document.querySelectorAll('.pdf-print-root img').length
      window.dispatchEvent(new Event('afterprint'))
    })

    await printPdf(doc, [4, 2, 99, 0])

    // Out-of-range entries are dropped; the rest render in document order.
    // Measure pass fetches each target first, then the render pass refetches.
    expect(getPage).toHaveBeenCalledTimes(4)
    expect(getPage).toHaveBeenNthCalledWith(1, 2)
    expect(getPage).toHaveBeenNthCalledWith(2, 4)
    expect(getPage).toHaveBeenNthCalledWith(3, 2)
    expect(getPage).toHaveBeenNthCalledWith(4, 4)
    expect(render).toHaveBeenCalledTimes(2)
    expect(imgsAtPrintTime).toBe(2)
    expect(window.print).toHaveBeenCalledTimes(1)
  })

  it('drops non-integer page targets instead of aborting the job', async () => {
    const { doc, getPage } = fakeDoc(5)
    await printPdf(doc, [1.5, 2, 99])
    // 1.5 would throw inside pdf.js getPage and abort the whole print;
    // only the valid integer target renders (measure + render passes).
    expect(getPage).toHaveBeenCalledTimes(2)
    expect(getPage).toHaveBeenNthCalledWith(1, 2)
    expect(getPage).toHaveBeenNthCalledWith(2, 2)
    expect(window.print).toHaveBeenCalledTimes(1)
  })

  it('refuses to open the print dialog when every requested page is out of range', async () => {
    const { doc, getPage } = fakeDoc(5)

    // Printing an empty document silently is worse than telling the caller
    // their selection no longer exists.
    await expect(printPdf(doc, [0])).rejects.toThrow('none of the requested pages')
    await expect(printPdf(doc, [999])).rejects.toThrow('none of the requested pages')
    expect(getPage).not.toHaveBeenCalled()
    expect(window.print).not.toHaveBeenCalled()
  })

  it('waits for afterprint before resolving', async () => {
    const { doc } = fakeDoc(1)
    let fireAfterPrint: () => void = () => {}
    ;(window.print as ReturnType<typeof vi.fn>).mockImplementation(() => {
      fireAfterPrint = () => window.dispatchEvent(new Event('afterprint'))
    })

    let resolved = false
    const done = printPdf(doc).then(() => {
      resolved = true
    })
    // Let rendering and the print call complete
    await vi.waitFor(() => expect(window.print).toHaveBeenCalled())
    expect(resolved).toBe(false)
    expect(document.querySelector('.pdf-print-root')).not.toBeNull()

    fireAfterPrint()
    await done
    expect(resolved).toBe(true)
    expect(document.querySelector('.pdf-print-root')).toBeNull()
  })

  it('cleans up the print root even when image decoding fails', async () => {
    const { doc } = fakeDoc(1)
    ;(HTMLImageElement.prototype.decode as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('decode failed'),
    )
    await expect(printPdf(doc)).rejects.toThrow('decode failed')
    expect(document.querySelector('.pdf-print-root')).toBeNull()
    expect(window.print).not.toHaveBeenCalled()
  })

  it('gives up and releases the pages when afterprint never fires', async () => {
    vi.useFakeTimers()
    try {
      const { doc } = fakeDoc(2)
      // A suppressed print: the dialog never opens, so no event ever arrives.
      ;(window.print as ReturnType<typeof vi.fn>).mockImplementation(() => {})
      const done = printPdf(doc)
      const settled = done.then(
        () => 'resolved',
        (err: Error) => err.message,
      )
      await vi.advanceTimersByTimeAsync(PRINT_DIALOG_TIMEOUT_MS)

      // Settles instead of hanging, and the rasterized pages are released.
      await expect(settled).resolves.toContain('never reported completion')
      expect(document.querySelector('.pdf-print-root')).toBeNull()
      // Nothing left listening, so a stray event cannot resolve a dead print.
      expect(window.print).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects when window.print throws synchronously', async () => {
    const { doc } = fakeDoc(1)
    ;(window.print as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('print blocked')
    })
    await expect(printPdf(doc)).rejects.toThrow('print blocked')
    expect(document.querySelector('.pdf-print-root')).toBeNull()
  })

  it('still resolves on afterprint without waiting out the timeout', async () => {
    vi.useFakeTimers()
    try {
      const { doc } = fakeDoc(1)
      ;(window.print as ReturnType<typeof vi.fn>).mockImplementation(() => {
        window.dispatchEvent(new Event('afterprint'))
      })
      await expect(printPdf(doc)).resolves.toBeUndefined()
      expect(document.querySelector('.pdf-print-root')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

/** US-Letter page area at scale 1 (PDF points²) */
const LETTER_AREA = 612 * 792

describe('printPdf with a printer job', () => {
  it('prints through the main process instead of the system dialog', async () => {
    const { doc } = fakeDoc(2)
    let imgsAtPrintTime = 0
    const print = vi.fn(async () => {
      imgsAtPrintTime = document.querySelectorAll('.pdf-print-root img').length
      return { ok: true }
    })
    ;(window as unknown as { pdfApi: unknown }).pdfApi = { print }

    const job = { deviceName: 'HP', copies: 2, collate: true, duplex: 'longEdge' as const }
    await printPdf(doc, undefined, job)

    // the measured first page rides along for the CUPS print route's paper size
    expect(print).toHaveBeenCalledWith({ ...job, pageSizeIn: { width: 8.5, height: 11 } })
    expect(imgsAtPrintTime).toBe(2)
    expect(window.print).not.toHaveBeenCalled()
    expect(document.querySelector('.pdf-print-root')).toBeNull()
  })

  it('surfaces a main-process failure and still releases the print root', async () => {
    const { doc } = fakeDoc(1)
    ;(window as unknown as { pdfApi: unknown }).pdfApi = {
      print: vi.fn(async () => ({ ok: false, error: 'printer offline' })),
    }
    await expect(printPdf(doc, undefined, { deviceName: '' })).rejects.toThrow('printer offline')
    expect(document.querySelector('.pdf-print-root')).toBeNull()
  })
})

describe('printPdf silent job on Windows', () => {
  /** Letter portrait pages */
  function letterDoc(numPages: number) {
    const getPage = vi.fn(async () => ({
      getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
      render: vi.fn(() => ({ promise: Promise.resolve() })),
    }))
    return { numPages, getPage } as unknown as PDFDocumentProxy
  }

  // A silent print on Windows has no Chromium print preview to fit the page
  // into the printer's margins; the raster has to stay inside them (#3437).
  it('fits a silent job inside the printable area and states its @page size', async () => {
    const job = { deviceName: '' }
    let pageRule: string | null = null
    let imageBoxes: { width: string; height: string; margin: string }[] = []
    const print = vi.fn(async () => {
      pageRule =
        [...document.head.querySelectorAll('style')].find((s) => s.textContent?.includes('@page'))
          ?.textContent ?? null
      imageBoxes = [...document.querySelectorAll<HTMLImageElement>('.pdf-print-root img')].map(
        (img) => ({ width: img.style.width, height: img.style.height, margin: img.style.margin }),
      )
      return { ok: true }
    })
    ;(window as unknown as { pdfApi: unknown }).pdfApi = { print }
    await printPdf(letterDoc(2), undefined, job)
    expect(print).toHaveBeenCalledWith({ ...job, pageSizeIn: { width: 8.5, height: 11 } })
    expect(pageRule).toBe('@page { size: 8.5in 11in; margin: 0 }')
    expect(imageBoxes).toEqual([
      { width: '8in', height: '10.5in', margin: '0.25in auto 0px' },
      { width: '8in', height: '10.5in', margin: '0.25in auto 0px' },
    ])
  })
})

describe('printPdf on the one paper of a job', () => {
  /** pages of the given sizes (as shown, /Rotate applied); the viewport honours a rotation */
  function sizedDoc(sizes: { width: number; height: number; rotate?: number }[]) {
    const getPage = vi.fn(async (n: number) => {
      const { width, height, rotate = 0 } = sizes[n - 1]!
      return {
        rotate,
        getViewport: ({ scale, rotation = rotate }: { scale: number; rotation?: number }) => {
          const turned = ((rotation - rotate + 360) % 360) % 180 === 90
          return {
            width: (turned ? height : width) * scale,
            height: (turned ? width : height) * scale,
            rotation,
          }
        },
        render: vi.fn(() => ({ promise: Promise.resolve() })),
      }
    })
    return { numPages: sizes.length, getPage } as unknown as PDFDocumentProxy
  }

  /** the print root's images at print time, as [width, height, rotation] of each raster */
  async function rasters(
    doc: PDFDocumentProxy,
    ...rest: [number[]?, Parameters<typeof printPdf>[2]?, Parameters<typeof printPdf>[3]?]
  ) {
    const drawn: number[][] = []
    const render = (p: { canvas: HTMLCanvasElement; viewport: { rotation: number } }) => {
      drawn.push([p.canvas.width, p.canvas.height, p.viewport.rotation])
      return { promise: Promise.resolve() }
    }
    const getPage = doc.getPage.bind(doc)
    doc.getPage = (async (n: number) => ({ ...(await getPage(n)), render })) as never
    let pageRule: string | null = null
    ;(window.print as ReturnType<typeof vi.fn>).mockImplementation(() => {
      pageRule =
        [...document.head.querySelectorAll('style')].find((s) => s.textContent?.includes('@page'))
          ?.textContent ?? null
      window.dispatchEvent(new Event('afterprint'))
    })
    const print = vi.fn(async (_job: unknown) => ({ ok: true }))
    ;(window as unknown as { pdfApi: unknown }).pdfApi = { print }
    await printPdf(doc, ...rest)
    return { drawn, print, pageRule }
  }

  const PORTRAIT = { width: 612, height: 792 }
  const LANDSCAPE = { width: 792, height: 612 }
  const K = 200 / 72
  const TALL = [Math.floor(612 * K), Math.floor(792 * K)]

  it('draws a landscape page turned a quarter counter-clockwise among portrait ones', async () => {
    const job = { deviceName: 'HP' }
    const { drawn, print } = await rasters(
      sizedDoc([PORTRAIT, LANDSCAPE, PORTRAIT]),
      undefined,
      job,
    )
    expect(drawn).toEqual([
      [...TALL, 0],
      [...TALL, 270],
      [...TALL, 0],
    ])
    expect(print).toHaveBeenCalledWith({ ...job, pageSizeIn: { width: 8.5, height: 11 } })
  })

  it('states a portrait paper for a document of landscape pages and turns them all', async () => {
    const { drawn, print } = await rasters(sizedDoc([LANDSCAPE, LANDSCAPE]), undefined, {
      deviceName: '',
    })
    expect(drawn).toEqual([
      [...TALL, 270],
      [...TALL, 270],
    ])
    expect(print).toHaveBeenCalledWith({ deviceName: '', pageSizeIn: { width: 8.5, height: 11 } })
  })

  // A silent print on Windows has no Chromium print preview to fit the page
  // into the printer's margins; the raster has to stay inside them.
  it('fits a silent job inside the printable area and states its @page size', async () => {
    const job = { deviceName: '' }
    let pageRule: string | null = null
    let imageBoxes: { width: string; height: string; margin: string }[] = []
    const print = vi.fn(async () => {
      pageRule =
        [...document.head.querySelectorAll('style')].find((s) => s.textContent?.includes('@page'))
          ?.textContent ?? null
      imageBoxes = [...document.querySelectorAll<HTMLImageElement>('.pdf-print-root img')].map(
        (img) => ({ width: img.style.width, height: img.style.height, margin: img.style.margin }),
      )
      return { ok: true }
    })
    ;(window as unknown as { pdfApi: unknown }).pdfApi = { print }
    await printPdf(sizedDoc([PORTRAIT, PORTRAIT]), undefined, job)
    expect(print).toHaveBeenCalledWith({ ...job, pageSizeIn: { width: 8.5, height: 11 } })
    expect(pageRule).toBe('@page { size: 8.5in 11in; margin: 0 }')
    expect(imageBoxes).toEqual([
      { width: '8in', height: '10.5in', margin: '0.25in auto 0px' },
      { width: '8in', height: '10.5in', margin: '0.25in auto 0px' },
    ])
  })

  it("turns from the page's own /Rotate, not from zero", async () => {
    const { drawn } = await rasters(sizedDoc([PORTRAIT, { ...LANDSCAPE, rotate: 90 }]))
    expect(drawn).toEqual([
      [...TALL, 0],
      [...TALL, 0],
    ])
    const upright = await rasters(sizedDoc([{ ...PORTRAIT, rotate: 180 }]))
    expect(upright.drawn).toEqual([[...TALL, 180]])
  })

  it('goes by the first page of the selection that is printed', async () => {
    const { drawn, print } = await rasters(sizedDoc([PORTRAIT, LANDSCAPE, PORTRAIT]), [2], {
      deviceName: 'HP',
    })
    expect(drawn).toEqual([[...TALL, 270]])
    expect(print.mock.calls[0]![0]).toMatchObject({ pageSizeIn: { width: 8.5, height: 11 } })
  })

  it('leaves pages of another size and the same orientation upright', async () => {
    const { drawn } = await rasters(sizedDoc([PORTRAIT, { width: 842, height: 1191 }]))
    expect(drawn.map((d) => d[2])).toEqual([0, 0])
    expect(drawn[1]![0]).toBeLessThan(drawn[1]![1]!)
  })

  it('does not turn a square page', async () => {
    const { drawn } = await rasters(sizedDoc([PORTRAIT, { width: 600, height: 600 }]))
    expect(drawn.map((d) => d[2])).toEqual([0, 0])
  })

  it('laid-out sheets through the system dialog: a portrait @page, landscape sheets turned', async () => {
    const { drawn, pageRule } = await rasters(
      sizedDoc([LANDSCAPE, LANDSCAPE]),
      undefined,
      undefined,
      { sheetPaper: true },
    )
    expect(pageRule).toBe('@page { size: 8.5in 11in; margin: 0 }')
    expect(drawn.map((d) => d[2])).toEqual([270, 270])
    expect(document.head.querySelector('style')).toBeNull()
  })

  it('a plain print through the system dialog states no paper of its own', async () => {
    const { drawn, pageRule } = await rasters(sizedDoc([PORTRAIT, LANDSCAPE]))
    expect(pageRule).toBeNull()
    expect(drawn.map((d) => d[2])).toEqual([0, 270])
  })
})

describe('filterPageParity', () => {
  it('keeps odd or even file pages and passes everything through for all', () => {
    const pages = [1, 2, 3, 4, 5]
    expect(filterPageParity(pages, 'all')).toBe(pages)
    expect(filterPageParity(pages, 'odd')).toEqual([1, 3, 5])
    expect(filterPageParity(pages, 'even')).toEqual([2, 4])
    expect(filterPageParity([3], 'even')).toEqual([])
  })
})

describe('printScaleForAreas', () => {
  it('uses the 200 DPI target while the document fits the pixel budget', () => {
    expect(printScaleForAreas([LETTER_AREA])).toBeCloseTo(200 / 72, 10)
    // ~40 letter pages at 200 DPI ≈ the 150 MP budget
    expect(printScaleForAreas(new Array(40).fill(LETTER_AREA))).toBeCloseTo(200 / 72, 10)
  })

  it('falls back to the target for empty or degenerate input', () => {
    expect(printScaleForAreas([])).toBeCloseTo(200 / 72, 10)
    expect(printScaleForAreas([0])).toBeCloseTo(200 / 72, 10)
    expect(printScaleForAreas([Number.NaN])).toBeCloseTo(200 / 72, 10)
    expect(printScaleForAreas([Number.POSITIVE_INFINITY])).toBeCloseTo(200 / 72, 10)
  })

  it('scales down proportionally over budget, never below the 150 DPI baseline', () => {
    const mid = printScaleForAreas(new Array(60).fill(LETTER_AREA))
    expect(mid).toBeLessThan(200 / 72)
    expect(mid).toBeGreaterThan(150 / 72)
    expect(printScaleForAreas(new Array(500).fill(LETTER_AREA))).toBeCloseTo(150 / 72, 10)
  })
})

describe('printPdf render scale', () => {
  function scalesDoc(numPages: number) {
    const scales: number[] = []
    const getViewport = vi.fn(({ scale }: { scale: number }) => {
      scales.push(scale)
      return { width: 612 * scale, height: 792 * scale }
    })
    const render = vi.fn(() => ({ promise: Promise.resolve() }))
    const getPage = vi.fn(async () => ({ getViewport, render }))
    const doc = { numPages, getPage } as unknown as PDFDocumentProxy
    return { doc, scales, getPage, render }
  }

  it('renders small documents at 200 DPI (all pages measured before the render pass)', async () => {
    const { doc, scales, getPage } = scalesDoc(2)
    await printPdf(doc)
    expect(getPage).toHaveBeenCalledTimes(4)
    expect(scales).toEqual([1, 1, 200 / 72, 200 / 72])
  })

  it('floors huge documents at the 150 DPI baseline', async () => {
    const { doc, scales } = scalesDoc(200)
    await printPdf(doc)
    expect(scales.filter((s) => s !== 1)).toHaveLength(200)
    for (const s of scales) {
      expect(s === 1 || s === 150 / 72).toBe(true)
    }
  })

  it('budgets a page subset on its own: two pages out of a huge document print at 200 DPI', async () => {
    const { doc, scales, getPage } = scalesDoc(200)
    await printPdf(doc, [7, 3])
    expect(getPage).toHaveBeenCalledTimes(4)
    expect(getPage).toHaveBeenNthCalledWith(1, 3)
    expect(getPage).toHaveBeenNthCalledWith(2, 7)
    expect(getPage).toHaveBeenNthCalledWith(3, 3)
    expect(getPage).toHaveBeenNthCalledWith(4, 7)
    expect(scales).toEqual([1, 1, 200 / 72, 200 / 72])
  })

  it('streams pages and cleans up each one, bounding a corrupt huge page', async () => {
    const cleanups: number[] = []
    const viewports: Array<{ width: number; height: number }> = [
      { width: 612, height: 792 },
      { width: Number.NaN, height: Number.NaN },
      { width: 1e6, height: 1e6 },
    ]
    const getPage = vi.fn(async (n: number) => {
      const vp = viewports[n - 1]!
      return {
        getViewport: vi.fn(({ scale }: { scale: number }) => ({
          width: vp.width * scale,
          height: vp.height * scale,
        })),
        render: vi.fn(() => ({ promise: Promise.resolve() })),
        cleanup: vi.fn(() => cleanups.push(1)),
      }
    })
    const doc = { numPages: 3, getPage } as unknown as PDFDocumentProxy
    // The print root is removed on afterprint, so snapshot the image count
    // at print time like the other tests do.
    let imgsAtPrintTime = 0
    ;(window.print as ReturnType<typeof vi.fn>).mockImplementation(() => {
      imgsAtPrintTime = document.querySelectorAll('.pdf-print-root img').length
      window.dispatchEvent(new Event('afterprint'))
    })
    await printPdf(doc)
    // each page cleaned up twice: once after measure, once after render/skip
    expect(cleanups).toHaveLength(6)
    // NaN pages are skipped and huge pages render at their own reduced scale
    // rather than aborting the whole print
    expect(imgsAtPrintTime).toBe(2)
  })
})

describe('maySpoolOriginal', () => {
  it('spools the original only when the file is not password-protected on disk', () => {
    expect(maySpoolOriginal(null)).toBe(true)
    expect(maySpoolOriginal('secret')).toBe(false)
  })
})

describe('macOS lp printFile route with granted path', () => {
  let grantDir = ''
  let grantedPath = ''

  beforeAll(() => {
    grantDir = mkdtempSync(join(tmpdir(), 'pdf-print-grant-'))
    grantedPath = join(grantDir, 'Report (final).pdf')
    writeFileSync(grantedPath, '%PDF-1.4\n%%EOF\n')
    createPdfView(grantedPath)
  })

  afterAll(() => {
    rmSync(grantDir, { recursive: true, force: true })
  })

  beforeEach(() => {
    ipcState.spawnCalls.length = 0
    ipcState.execFileCalls.length = 0
    ipcState.lpOptionsStdout = ''
    ipcState.lpOptionsError = null
    setUniworkDocumentPolicy(null)
  })

  afterEach(() => {
    setUniworkDocumentPolicy(null)
  })

  function invokePrintFile(request: unknown): Promise<{ ok: boolean; error?: string }> {
    return ipcHandlers.get(PDF_CHANNELS.printFile)!(
      { sender: { id: ipcState.senderId } },
      request,
    ) as Promise<{ ok: boolean; error?: string }>
  }

  it('rejects an ungranted path before spawning lp', async () => {
    await expect(
      invokePrintFile({
        deviceName: 'Office_LaserJet',
        copies: 1,
        collate: true,
        duplex: 'simplex',
        path: join(grantDir, 'ungranted.pdf'),
      }),
    ).rejects.toThrow('pdf: path not granted to this view')
    expect(ipcState.spawnCalls).toHaveLength(0)
  })

  it('returns { ok: false } without spawning lp when the granted path is locked', async () => {
    setUniworkDocumentPolicy({
      isBound: () => true,
      isReadOnly: () => false,
      isLocked: (p) => p === grantedPath,
      isAutosaveEnabled: () => true,
    })
    const result = await invokePrintFile({
      deviceName: 'Office_LaserJet',
      copies: 1,
      collate: true,
      duplex: 'simplex',
      path: grantedPath,
    })
    expect(result).toEqual({ ok: false })
    expect(ipcState.spawnCalls).toHaveLength(0)
  })

  it('builds lp argv array with the granted path after -- and no shell string', async () => {
    const result = await invokePrintFile({
      deviceName: 'Office_LaserJet',
      copies: 2,
      collate: true,
      duplex: 'longEdge' as const,
      pages: [1, 2, 3, 5],
      path: grantedPath,
    })

    expect(result).toEqual({ ok: true })
    expect(ipcState.spawnCalls).toHaveLength(1)
    expect(ipcState.spawnCalls[0]!.cmd).toBe('/usr/bin/lp')
    expect(Array.isArray(ipcState.spawnCalls[0]!.args)).toBe(true)
    expect(ipcState.spawnCalls[0]!.args).toEqual([
      '-d',
      'Office_LaserJet',
      '-n',
      '2',
      '-o',
      'Collate=True',
      '-o',
      'sides=two-sided-long-edge',
      '-P',
      '1-3,5',
      '--',
      grantedPath,
    ])
    expect(ipcState.spawnCalls[0]!.args.slice(-2)).toEqual(['--', grantedPath])
    expect(ipcState.spawnCalls[0]!.opts).toEqual({ stdio: ['pipe', 'pipe', 'pipe'] })
    expect(ipcState.spawnCalls[0]!.opts).not.toHaveProperty('shell')
  })

  function invokePrinterOptions(queue: unknown): Promise<PrinterOption[]> {
    return ipcHandlers.get(PDF_CHANNELS.printerOptions)!(
      { sender: { id: ipcState.senderId } },
      queue,
    ) as Promise<PrinterOption[]>
  }

  it('guards PDF_CHANNELS.printerOptions queue names and filters groups to DRIVER_OPTION_NAMES', async () => {
    expect(await invokePrinterOptions('Office LaserJet; id')).toEqual([])
    expect(await invokePrinterOptions('')).toEqual([])
    expect(await invokePrinterOptions(123)).toEqual([])
    expect(ipcState.execFileCalls).toHaveLength(0)

    ipcState.lpOptionsStdout = [
      'PageSize/Media Size: *Letter A4',
      'cupsPrintQuality/Quality: Draft *Normal High',
      'ColorModel/Color Mode: *RGB Gray',
      'Duplex/2-Sided Printing: *None DuplexNoTumble',
      'MediaType/Media Type: *Plain Glossy',
    ].join('\n')

    const groups = await invokePrinterOptions('Office_LaserJet')
    expect(ipcState.execFileCalls).toEqual([
      { cmd: '/usr/bin/lpoptions', args: ['-p', 'Office_LaserJet', '-l'] },
    ])
    expect(groups.map((g) => g.name)).toEqual(['cupsPrintQuality', 'ColorModel', 'MediaType'])
  })

  it('round-trips chosen driver options into the print call and lp arguments while dropping invalid ones', async () => {
    const { doc } = fakeDoc(1)
    const print = vi.fn(async (req: unknown) =>
      invokePrintFile({
        ...(req as Record<string, unknown>),
        path: grantedPath,
      }),
    )
    Object.assign(window, { pdfApi: { print } })

    const validDriverOptions = [
      { name: 'cupsPrintQuality', value: 'High' },
      { name: 'ColorModel', value: 'Gray' },
      { name: 'MediaType', value: 'Plain' },
    ]
    const driverOptions = [
      ...validDriverOptions,
      { name: 'bad name', value: 'High' },
      { name: 'ColorModel', value: 'Gray;rm -rf /' },
    ]
    const job = {
      deviceName: 'Office_LaserJet',
      copies: 1,
      collate: true,
      duplex: 'simplex' as const,
      driverOptions,
    }
    await printPdf(doc, undefined, job)

    expect(print).toHaveBeenCalledWith({
      ...job,
      pageSizeIn: { width: 8.5, height: 11 },
    })
    const parsed = printJobOptions(job)
    expect(parsed.driverOptions).toEqual(validDriverOptions)
    expect(ipcState.spawnCalls).toHaveLength(1)
    expect(ipcState.spawnCalls[0]!.cmd).toBe('/usr/bin/lp')
    expect(ipcState.spawnCalls[0]!.args).toEqual([
      '-d',
      'Office_LaserJet',
      '-n',
      '1',
      '-o',
      'Collate=True',
      '-o',
      'sides=one-sided',
      '-o',
      'cupsPrintQuality=High',
      '-o',
      'ColorModel=Gray',
      '-o',
      'MediaType=Plain',
      '--',
      grantedPath,
    ])
  })
})
