import { expect, test } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

test('reading a skill keeps Settings open and returns focus to Details', async () => {
  const launched = await launchShell({ onboardingSeen: true })
  try {
    const dir = join(launched.userDataDir, 'skills', 'office-guide')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'SKILL.md'),
      '---\nname: office-guide\ndescription: Guide for Word documents\n---\n**Read the document.**\n',
    )
    const { page } = launched
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page
      .locator('.set-nav-item')
      .filter({ hasText: /^Skills$/ })
      .click()
    const read = page
      .locator('.set-intg-row')
      .filter({ hasText: 'office-guide' })
      .getByRole('button', { name: 'Details' })
    await read.click()
    const detail = page.getByRole('dialog', { name: 'office-guide' })
    await expect(detail.locator('strong')).toHaveText('Read the document.')
    await expect(detail).not.toContainText('description:')
    await page.keyboard.press('Escape')
    await expect(detail).toHaveCount(0)
    await expect(read).toBeFocused()
    await read.click()
    await page.mouse.click(2, 2)
    await expect(detail).toHaveCount(0)
    await expect(read).toBeFocused()
  } finally {
    await closeAndSaveVideo(launched, 'skill-instructions')
  }
})
