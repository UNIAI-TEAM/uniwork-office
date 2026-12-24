import { test, expect } from '@playwright/test'
import {
  launchShell,
  closeAndSaveVideo,
  openFixtureFromPicker,
  waitForPageWithUrl,
} from './helpers'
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
      // For Docs, send at navigation: Save before the initial file mounts must not be lost.
      const editor = await waitForPageWithUrl(app, url)
      if (ext === 'xlsx') {
        // A navigated Sheets view can still be loading its renderer. Its menu
        // deliberately ignores Save until the initial workbook is mounted.
        await expect(
          editor.getByRole('button', { name: 'Save', exact: true }).first(),
        ).toBeEnabled()
        await expect(editor.locator('.workbook-opening-screen')).toHaveCount(0)
      } else if (ext === 'pptx') {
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

test('empty .docx keeps a Save shortcut pressed during the initial file read', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'genoffice-empty-'))
  const file = join(dir, 'empty.docx')
  await writeFile(file, '')
  const launched = await launchShell({
    onboardingSeen: true,
    isolatedFiles: true,
    videoDir: 'empty-docx-shortcut',
  })
  const { app } = launched
  try {
    // Hold delivery, not the editor or its Save handler. Ctrl/Cmd+S must be
    // remembered while the real file read is pending, even with no text edits.
    await app.evaluate(({ session, dialog }) => {
      dialog.showSaveDialog = async () => {
        throw new Error('unexpected Save As')
      }
      const host = globalThis as typeof globalThis & { releaseEmptyDocx?: () => void }
      session.defaultSession.webRequest.onBeforeRequest((request, resume) => {
        if (!host.releaseEmptyDocx && request.url.startsWith('genoffice-docx-media://handoff/'))
          host.releaseEmptyDocx = () => resume({})
        else resume({})
      })
    })
    await openFixtureFromPicker(launched, file)
    const page = await waitForPageWithUrl(app, '://docs/')
    await expect.poll(() => app.evaluate(() => 'releaseEmptyDocx' in globalThis)).toBe(true)
    await expect(page.locator('.status-loading')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+s')
    expect((await stat(file)).size).toBe(0)
    await app.evaluate(() =>
      (globalThis as typeof globalThis & { releaseEmptyDocx: () => void }).releaseEmptyDocx(),
    )
    await expect(page).toHaveTitle('empty.docx')
    await expect.poll(async () => (await readFile(file)).subarray(0, 2).toString()).toBe('PK')
  } finally {
    await closeAndSaveVideo(launched, 'empty-docx-shortcut')
  }
})
