import { test, expect } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { buildDocx } from '../packages/docx-engine/tests/helpers/build-docx'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('the same Word header shows each page heading and F9 saves only its unlocked field', async () => {
  const documentPath = test.info().outputPath('Chapters.docx')
  const heading = (name: string, newPage = false) =>
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/>' +
    (newPage ? '<w:pageBreakBefore/>' : '') +
    '</w:pPr><w:r><w:t>' +
    name +
    '</w:t></w:r></w:p>'
  const field = (cache: string, locked: boolean) =>
    '<w:r><w:fldChar w:fldCharType="begin"' +
    (locked ? ' w:fldLock="1"' : '') +
    '/></w:r>' +
    '<w:r><w:instrText xml:space="preserve"> STYLEREF 1 </w:instrText></w:r>' +
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>' +
    cache +
    '</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'
  await writeFile(
    documentPath,
    await buildDocx({
      bodyXml: heading('Spring') + heading('Summer', true),
      headerXml:
        '<w:p>' +
        field('Old chapter', false) +
        '<w:r><w:t> / </w:t></w:r>' +
        field('Fixed label', true) +
        '</w:p>',
    }),
  )
  const launched = await launchShell({
    onboardingSeen: true,
    openFile: documentPath,
    videoDir: 'running-header',
  })
  try {
    const page = await waitForPageWithUrl(launched.app, '://docs/')
    const first = page.locator('.page-hf-header').first()
    await expect(first).toContainText('Spring')
    await expect
      .poll(() => page.locator('.page-gap-hf').allTextContents())
      .toContainEqual(expect.stringContaining('Summer'))
    await first.dblclick()
    const strip = page.locator('.page-hf-edit-surface .tiptap')
    await strip.click()
    await page.keyboard.press('F9')
    await expect(strip).toContainText('Spring')
    await page.locator('.tiptap:not(.page-hf-editor)').first().click()
    await expect(strip).toHaveCount(0)
    await launched.app.evaluate(({ webContents }) => {
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('://docs/'))!
        .send('menu:command', 'save')
    })
    await expect(async () => {
      const archive = await JSZip.loadAsync(await readFile(documentPath))
      const header = await archive.file('word/header1.xml')!.async('string')
      expect(header).toContain('Spring')
      expect(header).not.toContain('Old chapter')
      expect(header).toContain('Fixed label')
      expect(header).toMatch(/w:fldLock="(?:1|true|on)"/)
    }).toPass({ timeout: 20_000 })
  } finally {
    await closeAndSaveVideo(launched, 'running-header')
  }
})
