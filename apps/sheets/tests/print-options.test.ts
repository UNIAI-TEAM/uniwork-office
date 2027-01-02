import { describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { printOptionsFor } from '../src/main/print-options'
import type { WorkbookExportPdfRequest } from '../src/shared/desktop-api'

const REQUEST: WorkbookExportPdfRequest = {
  fileName: 'Book1.pdf',
  html: '<html></html>',
  landscape: true,
  pageSize: 'A4',
  margins: { top: 0.75, bottom: 0.75, left: 0.7, right: 0.7 },
  scale: 0.8,
}

const printer = vi.hoisted(() => ({
  pdf: vi.fn(async () => Buffer.from('%PDF')),
  print: vi.fn(),
  spool: vi.fn(async () => ({ ok: false, error: 'queue unavailable' })),
}))
vi.mock('@genoffice/electron-utils/print-cups', () => ({ printPdfViaCups: printer.spool }))
vi.mock('@genoffice/electron-utils', () => ({}))
vi.mock('electron', () => ({
  dialog: {},
  BrowserWindow: class {
    static fromWebContents() {
      return null
    }
    webContents = { printToPDF: printer.pdf, print: printer.print }
    async loadFile() {}
    destroy() {}
  },
}))

it('spools the rendered sheet with its own paper and reports a macOS queue refusal', async () => {
  const { printWorkbook } = await import('../src/main/pdf-export')
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  try {
    Object.defineProperty(process, 'platform', { ...original, value: 'darwin' })
    const job = { ...REQUEST, deviceName: 'floor-2', copies: 3, collate: true }
    const result = await printWorkbook({ sender: {} } as IpcMainInvokeEvent, job)
    expect(result).toEqual({ ok: false, error: 'queue unavailable' })
    expect(printer.pdf).toHaveBeenCalledWith(
      expect.objectContaining({
        pageSize: 'A4',
        margins: REQUEST.margins,
        scale: 0.8,
        landscape: true,
        preferCSSPageSize: true,
      }),
    )
    expect(printer.spool).toHaveBeenCalledWith(
      Buffer.from('%PDF'),
      expect.objectContaining({
        deviceName: 'floor-2',
        copies: 3,
        collate: true,
      }),
    )
    expect(printer.print).not.toHaveBeenCalled()
  } finally {
    Object.defineProperty(process, 'platform', original)
  }
})

describe('printOptionsFor', () => {
  it('carries the page setup over in the units webContents.print expects', () => {
    expect(printOptionsFor(REQUEST)).toEqual({
      silent: false,
      printBackground: true,
      landscape: true,
      pageSize: 'A4',
      margins: { marginType: 'custom', top: 72, bottom: 72, left: 67, right: 67 },
      scaleFactor: 80,
    })
  })

  it('converts a custom paper size from inches to microns', () => {
    expect(printOptionsFor({ ...REQUEST, pageSize: { width: 8.5, height: 14 } }).pageSize).toEqual({
      width: 215900,
      height: 355600,
    })
  })

  it('passes the duplex choice through as duplexMode and omits it when unset', () => {
    expect(printOptionsFor({ ...REQUEST, deviceName: '', duplex: 'longEdge' }).duplexMode).toBe(
      'longEdge',
    )
    expect('duplexMode' in printOptionsFor(REQUEST)).toBe(false)
  })
})
