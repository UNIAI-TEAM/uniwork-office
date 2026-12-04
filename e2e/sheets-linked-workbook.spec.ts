import { test, expect } from '@playwright/test'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import type { TabsApi } from '../apps/shell/src/shared/tabs-api'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'
import { writeSource, writeDependent } from '../packages/cli/tests/fixtures/external-links'

test('lists, updates and breaks links to another workbook through the Sheets panel', async () => {
  test.setTimeout(240_000)
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-linked-sheets-'))
  const book = join(dir, 'book.xlsx'),
    source = join(dir, 'source.xlsx')
  await writeDependent(book)
  await writeSource(source)
  const originalSource = await readFile(source)
  const replacement = join(dir, 'other source.xlsx')
  await writeSource(replacement, 17)
  const originalReplacement = await readFile(replacement)
  const xml = async () =>
    (await JSZip.loadAsync(await readFile(book))).file('xl/worksheets/sheet1.xml')!.async('string')
  expect(await xml()).toContain('<f>[2]Sheet1!A1*2</f><v>84</v>')
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'sheets-links' })
  try {
    await launched.page.evaluate(
      (path) =>
        (
          window as unknown as { aiOffice: { openPath(p: string): Promise<void> } }
        ).aiOffice.openPath(path),
      book,
    )
    const page = await waitForPageWithUrl(launched.app, '://sheets/')
    await page
      .locator('.ribbon-tabs')
      .getByRole('button', { name: 'Formulas', exact: true })
      .click()
    await page.getByRole('button', { name: 'External Links', exact: true }).click()
    const panel = page.getByRole('dialog', { name: 'External Links' })
    await expect(panel.getByText('source.xlsx', { exact: false })).toBeVisible()
    await panel.getByRole('button', { name: 'Update Values' }).click()
    await expect.poll(xml, { timeout: 30_000 }).toContain('<f>[2]Sheet1!A1*2</f><v>20</v>')
    expect(await xml()).toContain('gone!')
    await launched.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] })
    }, replacement)
    await panel
      .getByRole('row')
      .filter({ hasText: 'source.xlsx' })
      .locator('[data-tip="Change Source"]')
      .click()
    const row = panel.getByRole('row').filter({ hasText: 'other source.xlsx' })
    await expect(row).toBeVisible()
    expect(await xml()).toContain('<f>[2]Sheet1!A1*2</f><v>20</v>')
    await panel.getByRole('button', { name: 'Update Values' }).click()
    await expect.poll(xml, { timeout: 30_000 }).toContain('<f>[2]Sheet1!A1*2</f><v>34</v>')
    await row.locator('[data-tip="Break Link"]').click()
    await row.getByRole('button', { name: 'Confirm break' }).click()
    await expect
      .poll(
        async () =>
          (await JSZip.loadAsync(await readFile(book))).file(
            'xl/externalLinks/externalLink2.xml',
          ) === null,
        { timeout: 45_000 },
      )
      .toBe(true)
    expect(await xml()).not.toContain('[2]Sheet1!')
    expect(await xml()).toMatch(/<c\b[^>]*\br="A1"[^>]*><v>34<\/v><\/c>/)
    await expect(row).toHaveCount(0)
    expect(await readFile(replacement)).toEqual(originalReplacement)
    expect(await readFile(source)).toEqual(originalSource)
    await launched.page.evaluate(async (path) => {
      const shell = window as unknown as {
        aiOfficeTabs: TabsApi
        aiOffice: { openPath(p: string): Promise<void> }
      }
      const tab = (await shell.aiOfficeTabs.list()).find((item) => item.filePath === path)
      if (!tab) throw new Error('Workbook tab not found')
      await shell.aiOfficeTabs.close(tab.id)
      await shell.aiOffice.openPath(path)
    }, book)
    const reopened = await waitForPageWithUrl(launched.app, '://sheets/')
    await reopened
      .locator('.ribbon-tabs')
      .getByRole('button', { name: 'Formulas', exact: true })
      .click()
    await reopened.getByRole('button', { name: 'External Links', exact: true }).click()
    const reopenedPanel = reopened.getByRole('dialog', { name: 'External Links' })
    await expect(reopenedPanel.getByText('gone.xlsx', { exact: false })).toBeVisible()
    await expect(reopenedPanel.getByRole('row')).toHaveCount(2)
  } finally {
    await closeAndSaveVideo(launched, 'sheets-links')
  }
})
