import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'
import { mkdtemp, writeFile, stat, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A 0-byte office file (touch, aborted download) opens as a blank document
 * that still belongs to its path, so a plain Save writes the file itself
 * instead of failing the parse and silently saving elsewhere.
 */
const KINDS = [
  { ext: 'docx', url: '://docs/', channel: 'menu:command' },
  { ext: 'xlsx', url: '://sheets/', channel: 'menu:action' },
  { ext: 'pptx', url: '://slides/', channel: 'slides:menu' },
]

for (const { ext, url, channel } of KINDS) {
  test(`empty .${ext} opens blank and saves back to its own path`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'genoffice-empty-'))
    const filePath = join(dir, `empty.${ext}`)
    await writeFile(filePath, '')
    const launched = await launchShell({
      onboardingSeen: true,
      videoDir: `open-empty-${ext}`,
      openFile: filePath,
    })
    const { app } = launched
    try {
      await app.evaluate(({ dialog }) => {
        dialog.showSaveDialog = (async () => {
          throw new Error('Save must not fall back to Save As')
        }) as typeof dialog.showSaveDialog
      })
      const editor = await waitForPageWithUrl(app, url)
      if (ext === 'xlsx') {
        // A navigated Sheets view can still be loading its renderer. Its menu
        // deliberately ignores Save until the initial workbook is mounted.
        await expect(
          editor.getByRole('button', { name: 'Save', exact: true }).first(),
        ).toBeEnabled()
        await expect(editor.locator('.workbook-opening-screen')).toHaveCount(0)
      } else {
        await editor.waitForTimeout(2000)
      }
      await app.evaluate(
        ({ webContents }, [u, ch]) => {
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().includes(u))
            ?.send(ch, 'save')
        },
        [url, channel],
      )
      await expect
        .poll(async () => (await stat(filePath)).size, { timeout: 15_000 })
        .toBeGreaterThan(0)
      expect((await readFile(filePath)).subarray(0, 2).toString()).toBe('PK')
      // the tab still shows the file, not an untitled document
      const shellPage = await waitForPageWithUrl(app, 'shell/out')
      await expect(shellPage.locator('.tab-bar .tab-item:not(.tab-home)')).toContainText(
        `empty.${ext}`,
      )
    } finally {
      await closeAndSaveVideo(launched, `open-empty-${ext}`)
    }
  })
}
