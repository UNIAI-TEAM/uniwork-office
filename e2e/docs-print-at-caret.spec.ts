import { expect, test } from '@playwright/test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildDocx } from '../packages/docx-engine/tests/helpers/build-docx'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('File > Print opens on the caret page and keeps manual navigation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-docs-print-'))
  try {
    const path = join(dir, 'caret.docx')
    const paragraphs = ['First page', 'Second page', 'Third page'].map(
      (text, i) =>
        '<w:p>' +
        (i ? '<w:pPr><w:pageBreakBefore/></w:pPr>' : '') +
        '<w:r><w:t>' +
        text +
        '</w:t></w:r></w:p>',
    )
    await writeFile(path, await buildDocx({ bodyXml: paragraphs.join('') }))
    const opened = await launchShell({
      openFile: path,
      onboardingSeen: true,
      videoDir: 'docs-print-at-caret',
    })
    try {
      const page = await waitForPageWithUrl(opened.app, '://docs/')
      await page.locator('.doc-page p', { hasText: 'Third page' }).first().click()
      await page.locator('.ribbon-tab-file').click()
      const print = page.locator('.file-menu button').filter({ hasText: /^Print/ })
      await expect(print).toHaveCount(1)
      await print.click()
      const nav = page.locator('.print-preview-nav')
      await expect(nav).toContainText('3 / 3')
      await expect(page.locator('.print-preview-zoom')).toContainText('Third page')
      await nav.getByRole('button').first().click()
      await expect(nav).toContainText('2 / 3')
      await expect(page.locator('.print-preview-zoom')).toContainText('Second page')
      await page.keyboard.press('Escape')
      await expect(nav).toHaveCount(0)
    } finally {
      await closeAndSaveVideo(opened, 'docs-print-at-caret')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
