import { expect, test } from '@playwright/test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { linkedPictureDocument } from '../packages/docx-engine/tests/helpers/linked-picture-document'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('a linked header picture keeps its new source after saving and reopening a nested part', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-hf-links-'))
  const path = join(dir, 'letterhead.docx')
  await writeFile(path, await linkedPictureDocument('header', 'bands/deeper/'))
  const source = 'file:///D:/branding/new-logo.png'
  for (const reopen of [false, true]) {
    const shell = await launchShell({ onboardingSeen: true, videoDir: 'hf-links', openFile: path })
    try {
      const page = await waitForPageWithUrl(shell.app, '://docs/')
      const header = page.locator('.page-wrap > .page-hf-header').first()
      await expect(header).toContainText('Company')
      await header.dblclick()
      await page.getByRole('button', { name: 'Links', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Links' })
      const input = dialog.getByRole('textbox', { name: 'Source file' })
      await expect(input).toHaveValue(reopen ? source : 'file:///C:/art/logo.png')
      if (!reopen) {
        await input.fill(source)
        await dialog.getByRole('button', { name: 'OK', exact: true }).click()
        await expect(dialog).toHaveCount(0)
        await page.keyboard.press('ControlOrMeta+s')
        await expect
          .poll(async () => {
            const zip = await JSZip.loadAsync(await readFile(path))
            return zip.file('word/bands/deeper/_rels/header1.xml.rels')!.async('string')
          })
          .toContain(source)
      }
    } finally {
      await closeAndSaveVideo(shell, 'hf-links')
    }
  }
})
