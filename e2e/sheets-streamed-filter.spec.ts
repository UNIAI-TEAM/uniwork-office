import { expect, test } from '@playwright/test'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import JSZip from 'jszip'
import type { UniverRuntime } from '../apps/sheets/src/renderer/univer-state'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

test('filter a streamed workbook by a value present only far below the viewport', async () => {
  const template = resolve(__dirname, '../apps/sheets/fixtures/generated/compatibility-basic.xlsx')
  const zip = await JSZip.loadAsync(await readFile(template))
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:AF920001"/><sheetData>' +
      '<row r="1"><c r="A1" t="inlineStr"><is><t>Category</t></is></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>Other</t></is></c></row>' +
      '<row r="920001"><c r="A920001" t="inlineStr"><is><t>Keep</t></is></c><c r="AF920001"><v>47</v></c></row>' +
      '</sheetData><autoFilter ref="A1:AF920001"/></worksheet>',
  )
  const path = join(await mkdtemp(join(tmpdir(), 'office-stream-filter-')), 'stream.xlsx')
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
  const launch = (videoDir: string) =>
    launchShell({
      onboardingSeen: true,
      isolatedFiles: true,
      settings: { defaultSaveDir: dirname(path) },
      videoDir,
      openFile: path,
      env: { GENOFFICE_DEBUG_HOOKS: '1' },
    })
  const launched = await launch('stream-filter')
  try {
    const sheet = await waitForPageWithUrl(launched.app, '://sheets/')
    await sheet.waitForFunction(() => {
      const runtime = (window as unknown as { __genofficeDebug?: UniverRuntime }).__genofficeDebug
      const api = runtime?.univerAPI
      return (
        api &&
        api.getCurrentLifecycleStage() >= api.Enum.LifecycleStages.Rendered &&
        !!api.getActiveWorkbook()?.getActiveSheet()?.getFilter()
      )
    })
    // Univer draws the 16px funnel in the bottom-right of this unstyled header.
    // The model can exist before the desktop controller registers its click action.
    const point = await sheet.evaluate(() => {
      const { univerAPI } = (window as unknown as { __genofficeDebug: UniverRuntime })
        .__genofficeDebug
      const rect = univerAPI.getActiveWorkbook()!.getActiveSheet().getRange('A1').getCellRect()
      return { x: rect.right - 9, y: rect.bottom - 9 }
    })
    await sheet.locator('canvas[id^="univer-sheet-main-canvas"]').click({ position: point })
    const list = sheet.locator('.streamed-filter-checklist')
    await expect(list.getByText('Keep', { exact: true })).toBeVisible()
    await list.getByRole('checkbox').first().uncheck()
    await list.getByRole('checkbox', { name: /Keep/ }).check()
    await sheet.locator('.streamed-filter-footer .gs-btn.primary').click()
    await expect
      .poll(() =>
        sheet.evaluate(() => {
          const { univerAPI } = (window as unknown as { __genofficeDebug: UniverRuntime })
            .__genofficeDebug
          const active = univerAPI.getActiveWorkbook()!.getActiveSheet()
          return [
            active.getFilter()?.getFilteredOutRows().length,
            active.getRange(920000, 0).getValue(),
          ]
        }),
      )
      .toEqual([919999, 'Keep'])
    const before = (await stat(path)).mtimeMs
    await sheet.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(async () => (await stat(path)).mtimeMs).toBeGreaterThan(before)
  } finally {
    await closeAndSaveVideo(launched, 'stream-filter')
  }
  const reopened = await launch('stream-filter-reopen')
  try {
    const sheet = await waitForPageWithUrl(reopened.app, '://sheets/')
    await sheet.waitForFunction(() => {
      const api = (window as unknown as { __genofficeDebug?: UniverRuntime }).__genofficeDebug
        ?.univerAPI
      return !!api?.getActiveWorkbook()?.getActiveSheet()?.getFilter()
    })
    await expect
      .poll(() =>
        sheet.evaluate(() => {
          const api = (window as unknown as { __genofficeDebug: UniverRuntime }).__genofficeDebug
            .univerAPI
          const active = api.getActiveWorkbook()!.getActiveSheet()
          const filter = active.getFilter()!
          return [
            filter.getColumnFilterCriteria(0)?.filters?.filters,
            filter.getFilteredOutRows().length,
            active.getRange('A920001').getValue(),
          ]
        }),
      )
      .toEqual([['Keep'], 919999, 'Keep'])
    // AF is outside the initial viewport. Navigate as a user before reading its value.
    const nameBox = sheet.locator('[data-u-comp="defined-name"] input')
    await nameBox.fill('AF920001')
    await nameBox.press('Enter')
    await expect
      .poll(() =>
        sheet.evaluate(() => {
          const api = (window as unknown as { __genofficeDebug: UniverRuntime }).__genofficeDebug
            .univerAPI
          return api.getActiveWorkbook()!.getActiveSheet()!.getRange('AF920001').getValue()
        }),
      )
      .toBe(47)
  } finally {
    await closeAndSaveVideo(reopened, 'stream-filter-reopen')
  }
})
