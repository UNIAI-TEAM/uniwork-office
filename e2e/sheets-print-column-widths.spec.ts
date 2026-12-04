import { expect, test } from '@playwright/test'
import { copyFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { UniverRuntime } from '../apps/sheets/src/renderer/univer-state'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

type DebugWindow = Window & { __genofficeDebug?: Pick<UniverRuntime, 'univerAPI'> }

test('print preview keeps worksheet column widths when one cell has much longer text', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'sheets-print-widths-')), 'layout.xlsx')
  await copyFile(
    resolve(__dirname, '../apps/sheets/fixtures/generated/compatibility-basic.xlsx'),
    file,
  )
  const launched = await launchShell({
    onboardingSeen: true,
    openFile: file,
    videoDir: 'sheets-print-widths',
    env: { GENOFFICE_DEBUG_HOOKS: '1' },
  })
  try {
    const sheets = await waitForPageWithUrl(launched.app, '://sheets/')
    await sheets.waitForFunction(
      () =>
        (window as DebugWindow).__genofficeDebug?.univerAPI
          .getActiveWorkbook()
          ?.getActiveSheet()
          ?.getRange('B1')
          .getValue() === 10,
    )
    await sheets.evaluate(async () => {
      const sheet = (window as DebugWindow)
        .__genofficeDebug!.univerAPI.getActiveWorkbook()!
        .getActiveSheet()!
      sheet.setColumnWidth(0, 45)
      sheet.setColumnWidth(1, 25)
      sheet.setColumnWidth(2, 90)
      await sheet.getRange('A1').setValue('Long content should not expand its printed column')
      await sheet.getRange('C1').setValue('End')
    })
    await launched.app.evaluate(({ webContents }) => {
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('://sheets/'))!
        .send('menu:action', 'print')
    })
    const row = sheets
      .frameLocator('.print-preview-page iframe')
      .locator('tr')
      .filter({
        hasText: 'Long content should not expand its printed column',
      })
      .first()
    await expect(row).toBeVisible()
    const widths = await row
      .locator('td')
      .evaluateAll((cells) =>
        cells.slice(0, 3).map((cell) => Math.round(cell.getBoundingClientRect().width)),
      )
    expect(widths).toEqual([45, 25, 90])
  } finally {
    await closeAndSaveVideo(launched, 'sheets-print-widths')
  }
})
