import { expect, test } from '@playwright/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connectionWorkbook } from '../packages/xlsx-gateway/tests/fixtures/connection-workbook'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('the workbook query list opens its loaded range without changing the file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-queries-'))
  try {
    const path = join(dir, 'rates.xlsx')
    const bytes = await connectionWorkbook()
    await writeFile(path, bytes)
    const opened = await launchShell({
      onboardingSeen: true,
      openFile: path,
      videoDir: 'sheets-queries',
      env: { GENOFFICE_DEBUG_HOOKS: '1' },
    })
    try {
      const page = await waitForPageWithUrl(opened.app, '://sheets/')
      await page.getByRole('button', { name: 'Data', exact: true }).click()
      await page.getByRole('button', { name: /Queries & Connections/ }).click()
      const dialog = page.getByRole('dialog', { name: 'Queries & Connections' })
      const rates = dialog.getByRole('button', { name: /Rates.*Power Query/ })
      await expect(rates).toContainText('A1:B3')
      await rates.click()
      await expect(dialog).toHaveCount(0)
      await expect
        .poll(() =>
          page.evaluate(() => {
            const debug = (
              window as unknown as {
                __genofficeDebug: {
                  univerAPI: {
                    getActiveWorkbook(): {
                      getActiveSheet(): { getActiveRange(): { getA1Notation(): string } }
                    }
                  }
                }
              }
            ).__genofficeDebug
            return debug.univerAPI
              .getActiveWorkbook()
              .getActiveSheet()
              .getActiveRange()
              .getA1Notation()
          }),
        )
        .toMatch(/A1:B3$/)
      expect(await readFile(path)).toEqual(bytes)
    } finally {
      await closeAndSaveVideo(opened, 'sheets-queries')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
