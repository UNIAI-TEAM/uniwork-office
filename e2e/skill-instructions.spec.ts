import { expect, test } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

for (const [lang, settings, skills, details, copy, close] of [
  ['en', 'Settings', 'Skills', 'Details', 'Copy instructions', 'Close'],
  ['hu', 'Beállítások', 'Képességek', 'Részletek', 'Útmutató másolása', 'Bezárás'],
] as const) {
  test(`reading a skill keeps Settings open and returns focus to Details (${lang})`, async () => {
    const launched = await launchShell({
      onboardingSeen: true,
      lang,
      videoDir: 'skill-instructions',
    })
    try {
      const dir = join(launched.userDataDir, 'skills', 'office-guide')
      await mkdir(dir, { recursive: true })
      await writeFile(
        join(dir, 'SKILL.md'),
        '---\nname: office-guide\ndescription: Guide for Word documents\n---\n**Read the document.**\n',
      )
      const { page } = launched
      await page.getByRole('button', { name: settings, exact: true }).click()
      await page.locator('.set-nav-item').filter({ hasText: skills }).click()
      const read = page
        .locator('.set-intg-row')
        .filter({ hasText: 'office-guide' })
        .getByRole('button', { name: details })
      await read.click()
      const detail = page.getByRole('dialog', { name: 'office-guide' })
      await expect(detail.locator('strong')).toHaveText('Read the document.')
      await expect(detail).not.toContainText('description:')
      await expect(detail.getByRole('button', { name: copy })).toBeEnabled()
      await expect(detail.getByRole('button', { name: close })).toBeVisible()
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
}
