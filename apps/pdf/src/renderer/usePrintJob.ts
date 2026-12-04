import { useRef, useState } from 'react'
import { withLoadedPdf } from './open-document'
import { filterPageParity, maySpoolOriginal, printPdf, type PageParity } from './print'
import { readFileBytes } from './file-bytes'
import { parsePageRanges } from './view-config'
import { platform } from './capabilities'
import type { PrintDuplex, PrinterInfo, PrinterOption } from '../shared/ipc'

/** the escape hatch: hand the job to the OS print dialog instead of printing here */
export const PRINT_SYSTEM_DIALOG = '\u0000system-dialog'

const IS_MAC = navigator.platform.toLowerCase().includes('mac')

export interface PrintJobInput {
  canPrint: boolean
  /** Re-read after flush; saving may replace the original PDF document. */
  filePath: string
  pageCount: number
  currentPage: number
  /** Saves pending edits first; undefined = the save failed and the job is off */
  flushThen: (job: () => Promise<void>) => Promise<void | undefined>
  opFailed: (error: string) => void
  /** The on-disk file's password; CUPS cannot open encrypted files, so those raster */
  diskPasswordRef: { current: string | null }
  passwordRef: { current: string | undefined }
}

export function usePrintJob(input: PrintJobInput) {
  const {
    canPrint,
    filePath,
    pageCount,
    currentPage,
    flushThen,
    opFailed,
    diskPasswordRef,
    passwordRef,
  } = input
  const [printDlg, setPrintDlg] = useState(false)
  const [printMode, setPrintMode] = useState<'all' | 'current' | 'custom'>('all')
  const [printInput, setPrintInput] = useState('')
  const [printInvalid, setPrintInvalid] = useState(false)
  const [printParity, setPrintParity] = useState<PageParity>('all')
  const [printers, setPrinters] = useState<PrinterInfo[]>([])
  const browserPrint = platform() === 'web'
  const [printDevice, setPrintDevice] = useState(IS_MAC || browserPrint ? PRINT_SYSTEM_DIALOG : '')
  const [printCopies, setPrintCopies] = useState(1)
  const [printCollate, setPrintCollate] = useState(true)
  const [printDuplex, setPrintDuplex] = useState<PrintDuplex>('simplex')
  // the chosen printer's driver option groups (quality, color, media type) and
  // what the user picked from them; empty for the system dialog and on
  // platforms where the CUPS route does not run
  const [driverOptions, setDriverOptions] = useState<PrinterOption[]>([])
  // bumped on every printer switch: a slow printerOptions() answer from an
  // earlier queue must not overwrite the current queue's groups
  const driverOptionsRequest = useRef(0)
  const [driverChoices, setDriverChoices] = useState<Record<string, string>>({})
  const [printing, setPrinting] = useState(false)
  const printCurrentPage = Math.max(1, Math.min(currentPage, pageCount))

  const openPrintDlg = () => {
    if (!canPrint) return
    setPrintMode('all')
    setPrintInput(String(printCurrentPage))
    setPrintInvalid(false)
    setPrintParity('all')
    setPrintDlg(true)
    window.pdfApi
      .listPrinters()
      .then(setPrinters)
      .catch(() => undefined)
  }

  /** Print: save first (markups/forms/page ops all into the file), then reload from the file to render, avoiding a destroyed old doc */
  // Synchronous re-entry guard: the menu accelerator and the renderer's own ⌘P can both
  // fire, and the `printing` state only updates after the async flush has started
  const printBusyRef = useRef(false)
  // `pages` are 1-based file pages; the flush compacts the file to the visible
  // order first, so visible page v prints as file page v.
  const printDoc = async (pages?: number[]) => {
    if (!canPrint || printBusyRef.current) return
    printBusyRef.current = true
    const job =
      printDevice === PRINT_SYSTEM_DIALOG
        ? undefined
        : {
            deviceName: printDevice,
            copies: printCopies,
            collate: printCollate,
            duplex: printDuplex,
            driverOptions: driverOptions
              .filter(
                (g) =>
                  driverChoices[g.name] !== undefined && driverChoices[g.name] !== g.defaultValue,
              )
              .map((g) => ({ name: g.name, value: driverChoices[g.name]! })),
          }
    try {
      await flushThen(async () => {
        setPrinting(true)
        try {
          if (job && IS_MAC && maySpoolOriginal(diskPasswordRef.current)) {
            // macOS named printer: lp spools the flushed file itself — the
            // vector original reaches the driver untouched, instead of a
            // 150-200 DPI raster pass (genoffice#2347's route, quality half).
            // An encrypted file stays encrypted on disk, which CUPS' pdftopdf
            // cannot open, so those fall through to the raster path below.
            const r = await window.pdfApi.printFile({ ...job, pages, path: filePath })
            if (!r.ok && r.error) opFailed(r.error)
            return
          }
          const data = await readFileBytes(window.pdfApi, filePath)
          await withLoadedPdf(data, diskPasswordRef.current ?? passwordRef.current, (pdoc) =>
            printPdf(pdoc, pages, job),
          )
        } catch (err) {
          opFailed(err instanceof Error ? err.message : String(err))
        } finally {
          setPrinting(false)
        }
      })
    } finally {
      printBusyRef.current = false
    }
  }

  const chooseDevice = (device: string) => {
    const request = ++driverOptionsRequest.current
    setPrintDevice(device)
    setDriverChoices({})
    setDriverOptions([])
    if (!IS_MAC || !device || device === PRINT_SYSTEM_DIALOG) return
    void window.pdfApi
      .printerOptions(device)
      .then((options) => {
        if (request === driverOptionsRequest.current) setDriverOptions(options)
      })
      .catch(() => {})
  }

  /** Print dialog confirm: visible page numbers → 1-based file pages */
  const confirmPrint = () => {
    const pages =
      printMode === 'all'
        ? Array.from({ length: pageCount }, (_x, i) => i + 1)
        : printMode === 'current'
          ? [printCurrentPage]
          : parsePageRanges(printInput, pageCount)
    const subset = pages ? filterPageParity(pages, printParity) : []
    if (subset.length === 0) {
      setPrintInvalid(true)
      return
    }
    setPrintDlg(false)
    void printDoc(printMode === 'all' && printParity === 'all' ? undefined : subset)
  }

  return {
    printing,
    printDlg,
    setPrintDlg,
    printMode,
    setPrintMode,
    printInput,
    setPrintInput,
    printInvalid,
    setPrintInvalid,
    printParity,
    setPrintParity,
    printers,
    printDevice,
    chooseDevice,
    printCopies,
    setPrintCopies,
    printCollate,
    setPrintCollate,
    printDuplex,
    setPrintDuplex,
    driverOptions,
    driverChoices,
    setDriverChoices,
    printCurrentPage,
    openPrintDlg,
    confirmPrint,
  }
}

export type PrintJobApi = ReturnType<typeof usePrintJob>
