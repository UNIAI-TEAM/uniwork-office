import { test, expect } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, homeRow, launchShell, rowMenuAction } from './helpers'

test('device search isolates a folder selection and file actions retain the document bytes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'home-device-selection-'))
  const inbox = join(root, 'Incoming')
  const archive = join(root, 'Completed')
  mkdirSync(inbox)
  mkdirSync(archive)
  const name = 'Purchase agreement.md'
  const renamed = 'Executed agreement.md'
  const bytes = Buffer.from('# Purchase agreement\r\nCafé — giao hàng.\r\n')
  writeFileSync(join(inbox, name), bytes)
  writeFileSync(join(inbox, 'Meeting agenda.md'), '# Friday meeting')
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { defaultSaveDir: root },
    videoDir: 'home-device-selection',
  })
  const { page } = launched
  try {
    const folder = (title: string) =>
      page.locator('.folder-panel .tree-name').getByText(title, { exact: true })
    await folder('Incoming').click()
    const row = (title: string) => homeRow(page, title)
    const selected = row(name).locator('input[type=checkbox]')
    await selected.check()
    const search = page.locator('.file-search input')
    await search.fill('agenda')
    await expect(page.locator('.search-results .dh-doc-open')).toHaveText('Meeting agenda.md')
    // Search hits have no selection mechanism. Do not expose bulk actions for
    // the invisible purchase agreement while the agenda is on screen.
    await expect(page.locator('.selection-bar')).toHaveCount(0)
    await expect(page.locator('.search-results [aria-selected=true]')).toHaveCount(0)
    await search.fill('agreement')
    const hit = page.locator('.search-results').locator('.dh-doc-row').filter({ hasText: name })
    await expect(hit).toBeVisible()
    await expect(hit.locator('input[type=checkbox]')).toHaveCount(0)
    await expect(hit).not.toHaveAttribute('aria-selected', 'true')
    await hit.locator('[data-folder-menu-for]').click()
    expect(
      await page
        .locator('[role=menu] [data-folder-action]')
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute('data-folder-action')),
        ),
    ).toEqual(['open', 'reveal', 'copy-path'])
    await page.keyboard.press('Escape')
    await search.fill('')
    await expect(selected).toBeChecked()
    await page.locator('.selection-bar .danger').click()
    const confirm = page.getByRole('dialog')
    await expect(confirm).toContainText(name)
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(selected).toBeChecked()
    await selected.uncheck()
    await row(name).locator('.star-btn').click()
    await expect(row(name).locator('.star-btn')).toHaveClass(/starred/)
    await selected.check()
    await row(name).locator('[data-folder-menu-for]').click()
    await rowMenuAction(page, 'rename').click()
    const input = page.locator('.uw-rename-input')
    await input.fill('Executed agreement')
    await input.press('Enter')
    await expect(row(renamed)).toBeVisible()
    await expect(row(renamed).locator('input[type=checkbox]')).toBeChecked()
    expect(readFileSync(join(inbox, renamed))).toEqual(bytes)
    await row(renamed).locator('[data-folder-menu-for]').click()
    await rowMenuAction(page, 'move').click()
    const picker = page.locator('.picker-modal')
    await picker.locator('.picker-name').getByText('Completed', { exact: true }).click()
    await picker.locator('.btn-primary').click()
    await expect(picker).toHaveCount(0)
    await expect(row(renamed)).toHaveCount(0)
    await folder('Completed').click()
    await expect(row(renamed)).toBeVisible()
    expect(existsSync(join(inbox, name))).toBe(false)
    expect(existsSync(join(inbox, renamed))).toBe(false)
    expect(readFileSync(join(archive, renamed))).toEqual(bytes)
    await page.locator('.home-area-panel .nav-item').filter({ hasText: 'Starred' }).click()
    await expect(row(renamed)).toBeVisible()
    await expect(row(renamed)).toHaveAttribute('data-doc-id', join(archive, renamed))
  } finally {
    await closeAndSaveVideo(launched)
  }
})
