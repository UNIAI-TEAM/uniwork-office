import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import JSZip from 'jszip'
import { linkedPictureDocument } from '../packages/docx-engine/tests/helpers/linked-picture-document'
import { saveFromMenu } from './docs-objects-fixture'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

async function openLinks(app: ElectronApplication, page: Page) {
  await expect
    .poll(
      () =>
        app.evaluate(({ Menu }) => {
          const edit = Menu.getApplicationMenu()?.items.find((item) => item.label === 'Edit')
          const links = edit?.submenu?.items.find((item) => item.label === 'Links…')
          if (!links?.enabled) return false
          links.click()
          return true
        }),
      { timeout: 15_000 },
    )
    .toBe(true)
  const dialog = page.locator('.links-dialog')
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  return dialog
}

test('a linked header picture keeps its new source after saving and reopening a nested part', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-hf-links-'))
  const path = join(dir, 'letterhead.docx')
  const picked = join(dir, 'new-logo.png')
  await writeFile(path, await linkedPictureDocument('header', 'bands/deeper/'))
  await writeFile(picked, Buffer.from(PNG_1PX, 'base64'))
  for (const reopen of [false, true]) {
    const shell = await launchShell({ onboardingSeen: true, videoDir: 'hf-links', openFile: path })
    try {
      const page = await waitForPageWithUrl(shell.app, '://docs/')
      await expect(page.locator('.page-wrap > .page-hf-header').first()).toContainText('Company')
      const dialog = await openLinks(shell.app, page)
      const row = dialog.locator('button.links-row')
      // the header holds two linked pictures: the floating logo and one in its line
      await expect(row).toHaveCount(2)
      await expect(row.first()).toContainText(reopen ? 'new-logo.png' : 'logo.png')
      if (!reopen) {
        await shell.app.evaluate(({ dialog: native }, file) => {
          native.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
        }, picked)
        await row.first().click()
        await dialog.locator('button[name="change"]').click()
        await expect(row.first()).toContainText('new-logo.png')
        await dialog.locator('button[name="close"]').click()
        await saveFromMenu(shell.app)
        await expect
          .poll(async () => {
            const zip = await JSZip.loadAsync(await readFile(path))
            return zip.file('word/bands/deeper/_rels/header1.xml.rels')!.async('string')
          })
          .toContain(pathToFileURL(picked).href)
      }
    } finally {
      await closeAndSaveVideo(shell, 'hf-links')
    }
  }
})
