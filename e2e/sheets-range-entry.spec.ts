import { test, expect } from '@playwright/test'
import { copyFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import JSZip from 'jszip'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('the range entry shortcut saves three independent formulas in the built Sheets editor', async () => {
  const workbook = test.info().outputPath('Range entry.xlsx')
  await copyFile(
    resolve(__dirname, '../apps/sheets/fixtures/generated/compatibility-basic.xlsx'),
    workbook,
  )
  const launched = await launchShell({
    onboardingSeen: true,
    openFile: workbook,
    videoDir: 'sheets-range-entry',
  })
  try {
    const page = await waitForPageWithUrl(launched.app, '://sheets/')
    const canvas = page.locator('canvas[id^="univer-sheet-main-canvas_"]').first()
    await canvas.click({ position: { x: 110, y: 65 } })
    const key = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    const nameBox = page.locator('[data-u-comp="defined-name"] input')
    await expect(nameBox).toHaveValue('B2')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowDown')
    await expect(nameBox).toHaveValue('B2:B4')
    await page.keyboard.press('F2')
    await page.keyboard.press(key + '+a')
    await page.keyboard.type('=10+20', { delay: 40 })
    await page.keyboard.press(key + '+Shift+Enter')
    await launched.app.evaluate(({ webContents }) => {
      const sheet = webContents.getAllWebContents().find((w) => w.getURL().includes('://sheets/'))
      sheet!.send('menu:action', 'save')
    })
    await expect(async () => {
      const saved = await JSZip.loadAsync(await readFile(workbook))
      const sheet = await saved.file('xl/worksheets/sheet1.xml')!.async('string')
      for (const address of ['B2', 'B3', 'B4']) {
        const value = new RegExp('<c\\b[^>]*\\br="' + address + '"[^>]*>(.*?)</c>', 's').exec(
          sheet,
        )?.[1]
        expect(value).toMatch(/<f>10\+20<\/f>/)
      }
    }).toPass({ timeout: 20_000 })
  } finally {
    await closeAndSaveVideo(launched, 'sheets-range-entry')
  }
})
