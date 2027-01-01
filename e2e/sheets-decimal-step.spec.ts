import { expect, test, type Page } from '@playwright/test'
import JSZip from 'jszip'
import { copyFile, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { closeAndSaveVideo, launchShell, revealRibbonControl, waitForPageWithUrl } from './helpers'
import type { UniverRuntime } from '../apps/sheets/src/renderer/univer-state'

const fixture = resolve(__dirname, '../apps/sheets/fixtures/generated/compatibility-basic.xlsx')
type DebugWindow = Window & { __genofficeDebug?: Pick<UniverRuntime, 'univerAPI'> }

async function formatOfB1(page: Page) {
  return page.evaluate(() =>
    (window as DebugWindow).__genofficeDebug?.univerAPI
      .getActiveWorkbook()
      ?.getActiveSheet()
      ?.getRange('B1')
      .getNumberFormat(),
  )
}

test('Sheets decimal buttons change General precision by one and save it with the cell', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sheets-decimal-'))
  const file = join(dir, 'amount.xlsx')
  await copyFile(fixture, file)
  const options = {
    onboardingSeen: true,
    videoDir: 'sheets-decimal',
    openFile: file,
    env: { GENOFFICE_DEBUG_HOOKS: '1' },
  }
  const launched = await launchShell(options)
  try {
    const sheets = await waitForPageWithUrl(launched.app, '://sheets/')
    await expect
      .poll(() =>
        sheets.evaluate(() =>
          (window as DebugWindow).__genofficeDebug?.univerAPI
            .getActiveWorkbook()
            ?.getActiveSheet()
            ?.getRange('B1')
            .getValue(),
        ),
      )
      .toBe(10)
    await sheets.evaluate(async () => {
      const sheet = (window as DebugWindow)
        .__genofficeDebug!.univerAPI.getActiveWorkbook()!
        .getActiveSheet()!
      const amount = sheet.getRange('B1')
      await amount.setValue(341504.77)
      amount.setNumberFormat('General')
      amount.activate()
    })
    await expect.poll(() => formatOfB1(sheets)).toBe('General')
    const decimal = (name: string) =>
      sheets.getByRole('button', { name, exact: true, includeHidden: true })
    const increase = decimal('Increase decimal')
    await (await revealRibbonControl(sheets, increase)).click()
    await expect.poll(() => formatOfB1(sheets)).toBe('0.000')
    await (await revealRibbonControl(sheets, decimal('Decrease decimal'))).click()
    await expect.poll(() => formatOfB1(sheets)).toBe('0.00')
    await (await revealRibbonControl(sheets, increase)).click()
    await expect.poll(() => formatOfB1(sheets)).toBe('0.000')
    await launched.app.evaluate(({ webContents }) => {
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('://sheets/'))!
        .send('menu:action', 'save')
    })
    await expect(async () => {
      const xml = await (
        await JSZip.loadAsync(await readFile(file))
      )
        .file('xl/styles.xml')!
        .async('string')
      expect(xml).toContain('formatCode="0.000"')
    }).toPass({ timeout: 15000 })
  } finally {
    await closeAndSaveVideo(launched, options.videoDir)
  }

  const reopened = await launchShell(options)
  try {
    const sheets = await waitForPageWithUrl(reopened.app, '://sheets/')
    await expect.poll(() => formatOfB1(sheets)).toBe('0.000')
    const value = await sheets.evaluate(
      () =>
        (window as DebugWindow)
          .__genofficeDebug!.univerAPI.getActiveWorkbook()!
          .getActiveSheet()!
          .getSheet()
          .getCellRaw(0, 1)?.v,
    )
    expect(value).toBe(341504.77)
  } finally {
    await closeAndSaveVideo(reopened, options.videoDir)
  }
})
