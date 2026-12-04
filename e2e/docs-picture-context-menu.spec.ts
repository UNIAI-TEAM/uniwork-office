/**
 * Right-clicking a picture opens Word's picture menu (clipboard, picture,
 * wrap / arrange, link, comment), not the text menu with Font / Paragraph /
 * Synonyms / Translate and the table block on top.
 */
import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

// A standalone drawing supports stacking. A picture run in a text paragraph
// still supports Wrap Text / Change Picture, but cannot use the stacking commands.
for (const { kind, file, arrange } of [
  { kind: 'standalone picture', file: '../fixtures/generated/kitchen-sink.docx', arrange: true },
  {
    kind: 'picture run',
    file: '../packages/docx-engine/tests/fixtures/truths/anchor-align-origin/probe.docx',
    arrange: false,
  },
]) {
  test(`${kind} context menu lists only its Word picture commands`, async () => {
    test.setTimeout(120_000)
    const launched = await launchShell({
      onboardingSeen: true,
      videoDir: 'docs-picture-context-menu',
      openFile: resolve(__dirname, file),
    })
    const { app } = launched
    try {
      const page = await waitForPageWithUrl(app, '://docs/')
      await page.waitForFunction(
        () => Boolean((window as unknown as { __aidocs?: { editor?: unknown } }).__aidocs?.editor),
        undefined,
        { timeout: 30_000 },
      )
      const img = page.locator('.doc-page[contenteditable="true"] img').first()
      await img.scrollIntoViewIfNeeded()
      await expect(img).toBeVisible()
      const box = (await img.boundingBox())!
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' })
      const menu = page.locator('.ctx-menu')
      await menu.waitFor({ timeout: 15_000 })
      await page.screenshot({ path: test.info().outputPath('picture-menu.png') })
      // Change Picture is required alongside the original commands. Assert the
      // entire ordered menu and its sources, so no text/table command can leak in.
      await expect(menu.locator('.ctx-label')).toHaveText([
        'Cut',
        'Copy',
        'Paste',
        'View Image',
        'Save Image As…',
        'Change Picture',
        'Wrap Text',
        ...(arrange ? ['Arrange'] : []),
        'Hyperlink…',
        'New Comment',
      ])
      if (!arrange) expect(await menu.locator('.ctx-label').count()).toBeLessThanOrEqual(9)
      await menu.getByRole('button', { name: 'Change Picture' }).hover()
      await expect(menu.locator('.ctx-submenu .ctx-label')).toHaveText([
        'From a File…',
        'From Icons…',
        'From Clipboard…',
      ])
    } finally {
      await closeAndSaveVideo(launched)
    }
  })
}
