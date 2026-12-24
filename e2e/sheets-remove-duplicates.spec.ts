import { test, expect, type Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import JSZip from 'jszip'
import type { UniverRuntime } from '../apps/sheets/src/renderer/univer-state'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

type ProbeWindow = Window & { __genofficeDebug?: Pick<UniverRuntime, 'univerAPI'> }

test('Remove Duplicates is one undoable edit and saves the retained rows', async () => {
  const file = test.info().outputPath('Purchase orders.xlsx')
  const zip = await JSZip.loadAsync(
    await readFile(
      resolve(__dirname, '../apps/sheets/fixtures/generated/compatibility-basic.xlsx'),
    ),
  )
  const part = 'xl/worksheets/sheet1.xml'
  const xml = await zip.file(part)!.async('string')
  const retained = await zip.file('customXml/item1.xml')!.async('nodebuffer')
  const rows = [
    ['Order', 'Total'],
    ['Alpha', 10],
    ['alpha', 10],
    ['Beta', 25],
    ['Gamma', 50],
    ['Beta', 25],
  ]
  const content = rows
    .map(([name, value], i) => {
      const r = i + 2
      const label = (addr: string, s: string) =>
        '<c r="' + addr + '" t="inlineStr"><is><t>' + s + '</t></is></c>'
      // An unchanged formula inside the selection and another immediately outside it.
      return (
        '<row r="' +
        r +
        '">' +
        label('B' + r, String(name)) +
        (typeof value === 'string'
          ? label('C' + r, value)
          : '<c r="C' + r + '">' + (r === 3 ? '<f>4+6</f>' : '') + '<v>' + value + '</v></c>') +
        (r === 3 ? '<c r="D3"><f>C3+1</f><v>11</v></c>' : '') +
        '</row>'
      )
    })
    .join('')
  zip.file(
    part,
    xml.replace(/<sheetData>[\s\S]*?<\/sheetData>/, '<sheetData>' + content + '</sheetData>'),
  )
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }))
  const open = () =>
    launchShell({
      openFile: file,
      onboardingSeen: true,
      videoDir: 'sheets-dedupe',
      env: { GENOFFICE_DEBUG_HOOKS: '1' },
    })
  const grid = async (page: Page) =>
    page.evaluate(() =>
      document.querySelector('.workbook-opening-screen')
        ? null
        : (window as ProbeWindow).__genofficeDebug?.univerAPI
            .getActiveWorkbook()
            ?.getActiveSheet()
            ?.getRange('B2:C7')
            .getValues(),
    )
  const compacted = [...rows.slice(0, 2), rows[3], rows[4], [null, null], [null, null]]
  let app = await open()
  try {
    const page = await waitForPageWithUrl(app.app, '://sheets/')
    await expect.poll(() => grid(page)).toEqual(rows)
    await page.evaluate(() => {
      ;(window as ProbeWindow)
        .__genofficeDebug!.univerAPI.getActiveWorkbook()!
        .getActiveSheet()!
        .getRange('B2:C7')
        .activate()
    })
    await page.getByRole('button', { name: 'Data', exact: true }).click()
    await page.getByRole('button', { name: 'Remove Duplicates', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Remove Duplicates' })
    await expect(dialog.getByRole('checkbox')).toBeChecked()
    await dialog.getByRole('button', { name: 'OK', exact: true }).click()
    await expect.poll(() => grid(page)).toEqual(compacted)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => grid(page)).toEqual(rows)
    await page.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect.poll(() => grid(page)).toEqual(compacted)
    await page.getByRole('button', { name: 'Save', exact: true }).first().click()
    await expect(async () => {
      const saved = await JSZip.loadAsync(await readFile(file))
      const body = await saved.file(part)!.async('string')
      expect(body).toMatch(/r="C4"[^>]*><v>25<\/v>/)
      expect(body).toMatch(/r="C5"[^>]*><v>50<\/v>/)
      expect(body).toContain('<f>4+6</f>')
      expect(body).toContain('<f>C3+1</f>')
      expect(await saved.file('customXml/item1.xml')!.async('nodebuffer')).toEqual(retained)
    }).toPass({ timeout: 20_000 })
  } finally {
    await closeAndSaveVideo(app)
  }
  app = await open()
  try {
    const page = await waitForPageWithUrl(app.app, '://sheets/')
    await expect.poll(() => grid(page)).toEqual(compacted)
  } finally {
    await closeAndSaveVideo(app)
  }
})
