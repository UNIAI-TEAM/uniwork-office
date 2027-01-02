import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow } from 'electron'
import { guardPrintWindow } from '@genoffice/electron-utils/print-guard'

/** Shared pagination for PDF and PNG export. Document scripts remain disabled. */
export async function printMarkdownPdf(
  html: string,
  /** Sheet the reader picked (#2950), in inches; absent = the stock A4 */
  pageSize?: { width: number; height: number },
  /** the file being printed: one opened from a share still prints the pictures beside it */
  documentPath?: string,
): Promise<Buffer> {
  const workDir = await mkdtemp(join(tmpdir(), 'genoffice-md-print-'))
  let printWin: BrowserWindow | undefined
  let release: (() => void) | undefined
  try {
    printWin = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, javascript: false },
    })
    release = guardPrintWindow(printWin.webContents, documentPath)
    const htmlPath = join(workDir, 'print.html')
    await writeFile(htmlPath, html, 'utf8')
    await printWin.loadFile(htmlPath)
    return await printWin.webContents.printToPDF({
      pageSize: pageSize ?? 'A4',
      printBackground: true,
      margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 },
    })
  } finally {
    release?.()
    printWin?.destroy()
    await rm(workDir, { recursive: true, force: true })
  }
}
