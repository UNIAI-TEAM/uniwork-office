import { expect, test, type Page } from '@playwright/test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import JSZip from 'jszip'
import { INLINE_ANSWER, protectedForm } from '../packages/docx-engine/tests/helpers/protected-form'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

async function savedText(page: Page, xml: string) {
  return page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'application/xml')
    return Array.from(
      doc.getElementsByTagNameNS(
        'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
        't',
      ),
      (node) => node.textContent,
    ).join('')
  }, xml)
}

test('Word lets the user fill the open answer while the template stays protected on disk', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'office-form-')), 'form.docx')
  await writeFile(file, await protectedForm())
  const app = await launchShell({
    isolatedFiles: true,
    onboardingSeen: true,
    openFile: file,
    videoDir: 'word-form',
  })
  try {
    const editor = await waitForPageWithUrl(app.app, '://docs/')
    const answer = editor
      .locator('.doc-page .perm-region')
      .filter({ hasText: 'open paragraph' })
      .first()
    await answer.click()
    await editor.keyboard.press('End')
    await editor.keyboard.type(' Completed')
    await expect(editor.locator('.doc-page')).toContainText('open paragraph Completed')
    const locked = editor.locator('.doc-page p').filter({ hasText: 'Locked intro' }).first()
    await editor
      .locator('.doc-page')
      .getByText('Locked intro', { exact: true })
      .first()
      .click({ position: { x: 4, y: 8 } })
    await expect
      .poll(() => editor.evaluate(() => window.getSelection()?.anchorNode?.textContent))
      .toBe('Locked intro')
    await editor.keyboard.type(' blocked')
    await expect(locked).toHaveText('Locked intro')
    await editor.keyboard.press('ControlOrMeta+s')
    await expect
      .poll(async () => {
        const zip = await JSZip.loadAsync(await readFile(file))
        return zip.file('word/document.xml')!.async('string')
      })
      .toContain('Completed')
    const saved = await JSZip.loadAsync(await readFile(file))
    expect(await saved.file('word/settings.xml')!.async('string')).toContain('w:enforcement="1"')
    const xml = await saved.file('word/document.xml')!.async('string')
    expect(xml).not.toContain('blocked')
    expect(await savedText(editor, xml)).toBe(
      'Locked introA. TITLE[title]B. SUMMARY[first]secondopen paragraph CompletedLocked outro',
    )
  } finally {
    await closeAndSaveVideo(app, 'word-form')
  }
})

test('a form with only a partial paragraph accepts typing solely in the answer', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'office-form-')), 'inline.docx')
  await writeFile(file, await protectedForm(INLINE_ANSWER))
  const app = await launchShell({
    isolatedFiles: true,
    onboardingSeen: true,
    openFile: file,
    videoDir: 'word-inline-form',
  })
  try {
    const editor = await waitForPageWithUrl(app.app, '://docs/')
    const answer = editor.locator('.doc-page .perm-region').filter({ hasText: 'Answer' }).first()
    await answer.click()
    await editor.keyboard.type('123')
    await expect(editor.locator('.doc-page .perm-region').first()).toContainText('123')
    // Capture only the intended edit before End moves outside the field.
    const filled = await editor.locator('.doc-page .perm-region').first().innerText()
    await editor.keyboard.press('End')
    await editor.keyboard.type('blocked')
    await expect(editor.locator('.doc-page')).not.toContainText('blocked')
    await editor.keyboard.press('ControlOrMeta+s')
    await expect
      .poll(async () =>
        (await JSZip.loadAsync(await readFile(file))).file('word/document.xml')!.async('string'),
      )
      .toMatch(
        /Left<\/w:t>[\s\S]*?<w:permStart\b[^>]*\/>[\s\S]*?123[\s\S]*?<w:permEnd\b[^>]*\/>[\s\S]*?Right<\/w:t>/,
      )
    const xml = await (
      await JSZip.loadAsync(await readFile(file))
    )
      .file('word/document.xml')!
      .async('string')
    expect(await savedText(editor, xml)).toBe(`Left${filled}Right`)
  } finally {
    await closeAndSaveVideo(app, 'word-inline-form')
  }
})
