import { expect, test } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDF_CHANNELS } from '../apps/pdf/src/shared/ipc'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('the PDF print dialog validates the range and submits the selected pages once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-pdf-print-'))
  const path = join(dir, 'three.pdf')
  const doc = await PDFDocument.create()
  for (const n of [1, 2, 3]) doc.addPage([200, 300]).drawText(String(n))
  await writeFile(path, await doc.save())
  const opened = await launchShell({ onboardingSeen: true, videoDir: 'pdf-print', openFile: path })
  try {
    const page = await waitForPageWithUrl(opened.app, '://pdf/')
    await expect(page.locator('.pdf-thumb')).toHaveCount(3)
    const jobs = await opened.app.evaluateHandle(({ ipcMain }, names) => {
      const calls: unknown[] = []
      for (const channel of [names.printers, names.printerOptions, names.printFile, names.print])
        ipcMain.removeHandler(channel)
      ipcMain.handle(names.printers, () => [{ name: 'fixture', displayName: 'Test printer' }])
      ipcMain.handle(names.printerOptions, () => [])
      ipcMain.handle(names.printFile, (_event, job) => {
        calls.push({ ...job, count: job.pages.length })
        return { ok: true }
      })
      ipcMain.handle(names.print, async (event, job) => {
        const count = await event.sender.executeJavaScript(
          "document.querySelectorAll('.pdf-print-root img').length",
        )
        calls.push({ ...job, count })
        return { ok: true }
      })
      return calls
    }, PDF_CHANNELS)
    const dialog = page.getByRole('dialog', { name: 'Print' })
    await page.keyboard.press('ControlOrMeta+p')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await opened.app.evaluate(({ webContents }, request) => {
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('://pdf/'))!
        .send(request)
    }, PDF_CHANNELS.printRequest)
    await dialog.getByRole('button', { name: 'Printer', exact: true }).click()
    await page.getByRole('option', { name: 'Test printer', exact: true }).click()
    await dialog.getByRole('spinbutton', { name: 'Copies' }).fill('2')
    await dialog.getByRole('radio', { name: /^Pages/ }).check()
    const range = dialog.getByPlaceholder('e.g. 1,3,5-8')
    await range.fill('9')
    // a range that cannot print says so at the field and leaves the button off
    await expect(range).toHaveClass(/invalid/)
    await expect(dialog.locator('#pdf-print-range-error')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Print', exact: true })).toBeDisabled()
    expect(await jobs.jsonValue()).toEqual([])
    await range.fill('1-3')
    await dialog.getByRole('button', { name: 'More options' }).click()
    await dialog.getByRole('button', { name: 'Odd or even pages', exact: true }).click()
    await page.getByRole('option', { name: 'Odd pages only', exact: true }).click()
    await dialog.getByRole('button', { name: 'Print', exact: true }).click()
    await expect
      .poll(() => jobs.jsonValue())
      .toEqual([
        expect.objectContaining({
          deviceName: 'fixture',
          copies: 2,
          count: 2,
        }),
      ])
    await expect(dialog).toHaveCount(0)
  } finally {
    await closeAndSaveVideo(opened, 'pdf-print')
    await rm(dir, { recursive: true, force: true })
  }
})
