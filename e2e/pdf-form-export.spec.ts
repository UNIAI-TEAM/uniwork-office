import { expect, test } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { PDFDocument, PDFTextField } from 'pdf-lib'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('PDF form fields and a blank page survive desktop Save, and the native menu exports Markdown', async () => {
  const info = test.info()
  const file = info.outputPath('application.pdf')
  const output = info.outputPath('application.md')
  const doc = await PDFDocument.create()
  doc.addPage([500, 600]).drawText('Application details', { x: 40, y: 550 })
  await writeFile(file, await doc.save())
  const shell = await launchShell({
    onboardingSeen: true,
    openFile: file,
    videoDir: 'pdf-form-export',
  })
  try {
    const page = await waitForPageWithUrl(shell.app, '://pdf/')
    await expect(page.locator('.pdf-thumb')).toHaveCount(1)
    await page.getByRole('button', { name: 'Form Design', exact: true }).click()
    await page.getByRole('button', { name: 'Text field', exact: true }).click()
    await page
      .locator('.pdf-formdesign-layer')
      .first()
      .click({ position: { x: 120, y: 120 } })
    await page
      .locator('.pdf-formdesign-props')
      .getByLabel('Default value', { exact: true })
      .fill('Minh')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.getByRole('button', { name: 'Pages', exact: true }).click()
    await page.getByRole('button', { name: 'Insert blank page', exact: true }).click()
    await expect(page.locator('.pdf-thumb')).toHaveCount(2)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(async () => {
      const saved = await PDFDocument.load(await readFile(file))
      expect(saved.getPageCount()).toBe(2)
      expect(
        saved
          .getForm()
          .getFields()
          .filter((f) => f instanceof PDFTextField)
          .map((f) => f.getText()),
      ).toEqual(['Minh'])
    }).toPass()
    await shell.app.evaluate(({ Menu, BrowserWindow, dialog }, destination) => {
      const items = Menu.getApplicationMenu()!.items.flatMap((menu) => menu.submenu?.items ?? [])
      const markdown = items.find((item) => item.label.includes('Markdown'))
      if (!markdown || !items.some((item) => item.label.includes('HTML')))
        throw Error('PDF export menu unavailable')
      dialog.showSaveDialog = async () => ({ filePath: destination, canceled: false })
      markdown.click(undefined as never, BrowserWindow.getFocusedWindow()!, undefined as never)
    }, output)
    await expect(async () => {
      expect(await readFile(output, 'utf8')).toContain('Application details')
    }).toPass({ timeout: 30_000 })
  } finally {
    await closeAndSaveVideo(shell, 'pdf-form-export')
  }
})
