import { expect, test } from '@playwright/test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import JSZip from 'jszip'
import type { UniverRuntime } from '../apps/sheets/src/renderer/univer-state'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

test('filter a streamed workbook by a value present only far below the viewport', async () => {
  const template = resolve(__dirname, '../apps/sheets/fixtures/generated/compatibility-basic.xlsx')
  const zip = await JSZip.loadAsync(await readFile(template))
  zip.file('xl/worksheets/sheet1.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:AF920001"/><sheetData>' +
    '<row r="1"><c r="A1" t="inlineStr"><is><t>Category</t></is></c></row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>Other</t></is></c></row>' +
    '<row r="920001"><c r="A920001" t="inlineStr"><is><t>Keep</t></is></c><c r="AF920001"><v>47</v></c></row>' +
    '</sheetData><autoFilter ref="A1:AF920001"/></worksheet>')
  const path = join(await mkdtemp(join(tmpdir(), 'office-stream-filter-')), 'stream.xlsx')
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
  const launched = await launchShell({
    onboardingSeen: true,
    videoDir: 'stream-filter',
    openFile: path,
    env: { GENOFFICE_DEBUG_HOOKS: '1' },
  })
  try {
    const sheet = await waitForPageWithUrl(launched.app, '://sheets/')
    await sheet.waitForFunction(() => {
      const runtime = (window as unknown as { __genofficeDebug?: UniverRuntime }).__genofficeDebug
      return !!runtime?.univerAPI.getActiveWorkbook()?.getActiveSheet()?.getFilter()
    })
    await sheet.evaluate(async () => {
      const { univerAPI } = (window as unknown as { __genofficeDebug: UniverRuntime }).__genofficeDebug
      const wb = univerAPI.getActiveWorkbook()!
      await univerAPI.executeCommand('sheet.operation.open-filter-panel', {
        unitId: wb.getId(), subUnitId: wb.getActiveSheet().getSheetId(), col: 0,
      })
    })
    const list = sheet.locator('.streamed-filter-checklist')
    await expect(list.getByText('Keep', { exact: true })).toBeVisible()
    await list.getByRole('checkbox').first().uncheck()
    await list.getByRole('checkbox', { name: /Keep/ }).check()
    await sheet.locator('.streamed-filter-confirm').click()
    await expect.poll(() => sheet.evaluate(() => {
      const { univerAPI } = (window as unknown as { __genofficeDebug: UniverRuntime }).__genofficeDebug
      const active = univerAPI.getActiveWorkbook()!.getActiveSheet()
      return [active.getFilter()?.getFilteredOutRows().length, active.getRange(920000, 0).getValue()]
    })).toEqual([919999, 'Keep'])
  } finally {
    await closeAndSaveVideo(launched, 'stream-filter')
  }
})
