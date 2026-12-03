import { test, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('Word attaches an installed skill from the desktop catalog without sending a message', async () => {
  const userDataDir = test.info().outputPath('profile')
  const dir = join(userDataDir, 'skills', 'office-guide')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'SKILL.md'),
    '---\nname: office-guide\ndescription: Guide for Word documents\n---\nCheck the document headings.\n',
  )
  const launched = await launchShell({
    userDataDir,
    onboardingSeen: true,
    openFile: resolve(__dirname, '../fixtures/generated/simple.docx'),
    videoDir: 'editor-installed-skill',
  })
  try {
    const page = await waitForPageWithUrl(launched.app, '://docs/')
    const plus = page.locator('.ai-plus-btn')
    await expect(plus).toBeVisible()
    await plus.click()
    await page.getByRole('menuitem', { name: 'Skills', exact: true }).click()
    const entry = page.getByRole('menuitemcheckbox', { name: /office-guide/ })
    await expect(entry).not.toBeChecked()
    await entry.click()
    await expect(page.locator('.ai-skill-chip-name')).toHaveText('office-guide')
    expect(await page.evaluate(() => window.desktop.skillText?.('office-guide'))).toContain(
      'Check the document headings.',
    )
    await page.keyboard.press('Escape')
    await page.locator('.ai-skill-chip-remove').click()
    await expect(page.locator('.ai-skill-chip')).toHaveCount(0)
  } finally {
    await closeAndSaveVideo(launched, 'editor-installed-skill')
  }
})
