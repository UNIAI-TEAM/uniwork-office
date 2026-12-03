import { expect, test } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('Word reads an attachment selected outside the document folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'office-attachment-'))
  const path = join(dir, 'reference.txt')
  await writeFile(path, 'Quarterly report reference')
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'docs-attachment' })
  try {
    await launched.page.locator('.quick-card').first().click()
    const editor = await waitForPageWithUrl(launched.app, '://docs/')
    await expect(editor.locator('.ProseMirror').first()).toBeVisible()
    await launched.app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, path)
    const result = await editor.evaluate(async () => {
      const picked = await window.desktop.pickAttachments()
      const file = picked?.accepted[0]
      return file && window.desktop.readAttachment(file.path, 0, 256)
    })
    expect(result).toMatchObject({ ok: true, text: 'Quarterly report reference' })
  } finally {
    await closeAndSaveVideo(launched, 'docs-attachment')
  }
})
