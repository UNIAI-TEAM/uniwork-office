/**
 * Pure validators for the PDF print/export IPC args (docs:print-pdf-buffer,
 * docs:print, docs:save-merged-pdf). Renderer-supplied numbers reach Chromium
 * printToPDF verbatim, so they are range-checked here; the handlers stay thin.
 * Electron-free so unit tests can import this module directly.
 */

/** printable page dimension in twips: 0.1in (Word's floor) .. 50in */
export function validPrintDim(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 144 && v <= 72000
}

/** print scale factor: 0.1 .. 5 (undefined = Chromium default) */
export function validPrintScale(scale: unknown): boolean {
  return (
    scale === undefined ||
    (typeof scale === 'number' && Number.isFinite(scale) && scale >= 0.1 && scale <= 5)
  )
}

/** combined geometry guard shared by the printToPDF IPC handlers (docs:export-pdf,
 * docs:print-pdf-buffer): page width/height in twips plus optional scale */
export function validPrintGeometry(
  pageWidthTwips: unknown,
  pageHeightTwips: unknown,
  scale?: unknown,
): boolean {
  return validPrintDim(pageWidthTwips) && validPrintDim(pageHeightTwips) && validPrintScale(scale)
}

/** finite positive scale for the printToPDF/print option objects (Infinity fails `> 0` checks) */
export function printScaleOption(scale: unknown): { scale: number } | Record<string, never> {
  return typeof scale === 'number' && Number.isFinite(scale) && scale > 0 && scale !== 1
    ? { scale }
    : {}
}

/**
 * True when the machine reports no printers at all (a fresh Linux VM without
 * CUPS, macOS "No printers available"). Chromium's print() then neither shows
 * a dialog nor calls back, so docs:print asks first and the renderer offers
 * Save as PDF instead. A failed query reads as "unknown", not "none": print()
 * is still allowed to try.
 */
export async function hasNoPrinter(sender: {
  getPrintersAsync?: () => Promise<unknown[]>
}): Promise<boolean> {
  if (typeof sender.getPrintersAsync !== 'function') return false
  try {
    return (await sender.getPrintersAsync()).length === 0
  } catch {
    return false
  }
}

/**
 * The file an "Export as PDF" save dialog result lands on. A name the user typed with the
 * document's own `.docx` extension (the dialog opens on `<name>.pdf`, and typing the docx name
 * is natural) becomes `.pdf` instead of `<name>.docx.pdf`; any other name without `.pdf` gets
 * the extension. The result is never the open `.docx` itself.
 */
export function pdfExportPath(picked: string): string {
  if (/\.pdf$/i.test(picked)) return picked
  if (/\.docx$/i.test(picked)) return picked.replace(/\.docx$/i, '.pdf')
  return `${picked}.pdf`
}

/**
 * The file an "Export as HTML" save dialog result lands on: a picked `.html`/`.htm` name is kept
 * as typed (it used to go through pdfExportPath and become `<name>.html.pdf`), a typed `.docx`
 * becomes `.html` so the export never targets the open document, anything else gets `.html`.
 */
export function htmlExportPath(picked: string): string {
  if (/\.html?$/i.test(picked)) return picked
  if (/\.docx$/i.test(picked)) return picked.replace(/\.docx$/i, '.html')
  return `${picked}.html`
}

/**
 * The file an "Export as Markdown" save dialog result lands on: a picked `.md`/`.markdown` name
 * is kept as typed, a typed `.docx` becomes `.md` so the export never targets the open document,
 * anything else gets `.md`.
 */
export function markdownExportPath(picked: string): string {
  if (/\.(md|markdown)$/i.test(picked)) return picked
  if (/\.docx$/i.test(picked)) return picked.replace(/\.docx$/i, '.md')
  return `${picked}.md`
}

/** Validate the selected job paper in twips for native printing and CUPS.
 * Absent or malformed paper leaves the page size unspecified. */
export function validPrintPaper(
  paper: unknown,
): { widthTwips: number; heightTwips: number } | null {
  if (typeof paper !== 'object' || paper === null) return null
  const p = paper as Record<string, unknown>
  if (!validPrintDim(p.widthTwips) || !validPrintDim(p.heightTwips)) return null
  return { widthTwips: p.widthTwips, heightTwips: p.heightTwips }
}

/**
 * The same paper for the webContents.print() route, in the unit Electron
 * takes (microns).
 *
 * Chromium's own default paper is Letter and webContents.print only falls
 * back to the printer's default when asked to (usePrinterDefaultPageSize
 * defaults to false), so a document with its own sheet has to state it: an A4
 * page printed on Letter is taller than the paper, so Chromium splits the
 * sheet in two — the printed page loses its bottom and the page order goes
 * with it (genoffice#2563). Absent or malformed = no pageSize, never a wrong
 * size.
 */
export function printPaperOption(
  paper: unknown,
): { pageSize: { width: number; height: number }; landscape?: boolean } | Record<string, never> {
  const geometry = validPrintPaper(paper)
  if (!geometry) return {}
  const landscape = geometry.widthTwips > geometry.heightTwips
  const shortTwips = Math.min(geometry.widthTwips, geometry.heightTwips)
  const longTwips = Math.max(geometry.widthTwips, geometry.heightTwips)
  const toMicrons = (twips: number): number => Math.round((twips * 25_400) / 1440)
  return {
    ...(landscape ? { landscape: true } : {}),
    pageSize: {
      // 1440 twips to the inch, 25400 microns to the inch
      width: toMicrons(shortTwips),
      height: toMicrons(longTwips),
    },
  }
}

/**
 * Options for the macOS CUPS silent-print route (`webContents.printToPDF` → `lp`).
 * `printToPDF` takes inches (unlike `printPaperOption`'s microns) and accepts a
 * `landscape` flag; stating the portrait paper + `landscape: true` for a wide
 * sheet keeps it oriented the same way as the Windows `webContents.print` route
 * (genoffice#3434).
 */
export function cupsPrintToPdfOptions(
  paper: unknown,
  scale?: number,
): {
  printBackground: true
  margins: { top: 0; bottom: 0; left: 0; right: 0 }
  pageSize?: { width: number; height: number }
  landscape?: boolean
  scale?: number
} {
  const geometry = validPrintPaper(paper)
  const TWIPS_PER_INCH = 1440
  return {
    printBackground: true,
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    ...(geometry
      ? {
          pageSize: {
            width: Math.min(geometry.widthTwips, geometry.heightTwips) / TWIPS_PER_INCH,
            height: Math.max(geometry.widthTwips, geometry.heightTwips) / TWIPS_PER_INCH,
          },
          ...(geometry.widthTwips > geometry.heightTwips ? { landscape: true } : {}),
        }
      : {}),
    ...printScaleOption(scale),
  }
}

export { printJobOptions } from '@genoffice/electron-utils/print-job'
export type { PrintDuplex, PrintJobOptions } from '@genoffice/electron-utils/print-job'
