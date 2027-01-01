import { test, expect } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import JSZip from 'jszip'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl, screenshotPath } from './helpers'

test('the formula indicator follows the active sheet after opening a workbook', async () => {
  const info = test.info()
  const fixture = resolve(
    __dirname,
    '../apps/sheets/fixtures/generated/compatibility-structure.xlsx',
  )
  const zip = await JSZip.loadAsync(await readFile(fixture))
  const part = 'xl/worksheets/sheet1.xml'
  const xml = await zip.file(part)!.async('string')
  zip.file(
    part,
    xml.replace(
      /<worksheet\b[^>]*>/,
      '$&<sheetViews><sheetView workbookViewId="0" showFormulas="1"/></sheetViews>',
    ),
  )
  const file = info.outputPath('views.xlsx')
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }))
  const launched = await launchShell({
    openFile: file,
    onboardingSeen: true,
    videoDir: 'sheet-formula-flag',
  })
  try {
    const page = await waitForPageWithUrl(launched.app, '://sheets/')
    const flag = page.locator('.status-flag').filter({ hasText: 'Showing formulas' })
    const data = page.getByRole('tab', { name: 'Data', exact: true })
    const other = page.getByRole('tab', { name: 'Other', exact: true })
    await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false')
    await expect(data).toHaveAttribute('aria-selected', 'true')
    await expect(flag).toBeVisible()
    await other.click()
    await expect(other).toHaveAttribute('aria-selected', 'true')
    await expect(flag).toHaveCount(0)
    await data.click()
    await expect(data).toHaveAttribute('aria-selected', 'true')
    await expect(flag).toBeVisible()

    await page.getByRole('button', { name: 'Formulas', exact: true }).first().click()
    const toggle = page.getByRole('button', { name: /^Show Formulas\b/ })
    await expect(toggle).toHaveClass(/\bactive\b/)
    await other.click()
    await expect(toggle).not.toHaveClass(/\bactive\b/)
    await toggle.click()
    await expect(toggle).toHaveClass(/\bactive\b/)
    await expect(flag).toBeVisible()
    await toggle.click()
    await expect(flag).toHaveCount(0)
    await data.click()
    await expect(toggle).toHaveClass(/\bactive\b/)
    await expect(flag).toBeVisible()
  } finally {
    await closeAndSaveVideo(launched)
  }
})

/**
 * The View tab's Show group holds Excel's toggles — ruler, gridlines,
 * formula bar, headings and Focus Cell — in two columns. Stacked in a single column five
 * of them once needed 83px of a 75px band with `overflow-y: hidden`, and the
 * last one was sliced off where the reader could not find it
 * (genoffice#2081); every toggle has to paint inside the band.
 *
 * jsdom cannot compute layout, so the measurement has to come from the real
 * band.
 */
test('sheets: the View tab shows every display toggle', async () => {
  test.setTimeout(240_000)
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { language: 'en' },
    videoDir: 'sheets-view-toggles',
  })
  try {
    const shellPage = launched.app.windows()[0]!
    await shellPage.evaluate(() =>
      (window as never as { aiOffice: { newSheet(): Promise<void> } }).aiOffice.newSheet(),
    )
    const page = await waitForPageWithUrl(launched.app, '://sheets/')
    await page.waitForSelector('[data-ribbon-body]', { timeout: 30_000 })
    await page.locator('.ribbon-tabs').getByRole('button', { name: 'View', exact: true }).click()
    await expect(page.locator('.check-column-view:visible')).toBeVisible()

    const measured = await page.evaluate(() => {
      const bands = [...document.querySelectorAll('[data-ribbon-body]')] as HTMLElement[]
      const body = bands.find((b) => b.offsetParent !== null) ?? bands[0]
      if (!body) return null
      const column = body.querySelector('.check-column-view') as HTMLElement | null
      const items = column ? ([...column.querySelectorAll('.check-item')] as HTMLElement[]) : []
      const band = body.getBoundingClientRect()
      return {
        avail: body.clientHeight,
        scrollH: body.scrollHeight,
        clipped: body.scrollHeight > body.clientHeight + 1,
        count: items.length,
        labels: items.map((i) => i.textContent?.trim() ?? ''),
        // a toggle is only really there if it paints inside the band
        hidden: items
          .filter((i) => i.getBoundingClientRect().bottom > band.bottom + 1)
          .map((i) => i.textContent?.trim() ?? ''),
      }
    })
    expect(measured, 'no ribbon band on the View tab').not.toBeNull()
    const m = measured!

    expect(m.count, `the Show group holds ${m.count} toggles`).toBe(5)
    // Excel's columns: Ruler, Gridlines, Formula Bar, then Headings, Focus Cell
    expect(m.labels.map((label) => label.replace('✓', '').trim())).toEqual([
      'Ruler',
      'Gridlines',
      'Formula Bar',
      'Headings',
      'Focus Cell',
    ])
    expect(m.hidden, `these toggles paint below the band: ${m.hidden.join(', ')}`).toEqual([])
    expect(
      m.clipped,
      `the View band overflows: content needs ${m.scrollH}px, band has ${m.avail}px`,
    ).toBe(false)

    await page.screenshot({ path: screenshotPath('sheets-view-toggles') })
  } finally {
    await closeAndSaveVideo(launched, 'sheets-view-toggles')
  }
})
