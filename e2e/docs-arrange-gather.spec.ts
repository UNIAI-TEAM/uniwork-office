import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import JSZip from 'jszip'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

const VIDEO_DIR = 'docs-arrange-gather'

const ribbonTab = (page: Page, name: string) =>
  page
    .locator('.ribbon-tab', { hasText: new RegExp(`^${name}$`) })
    .first()
    .click()

const ribbonButton = (page: Page, name: string) =>
  page.locator('.ribbon :is(.rb-big, .rb-small)', { hasText: new RegExp(`^${name}$`) })

const visibleWindows = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((w) => w.isVisible() && !w.isMinimized())
      .map((w) => w.getBounds()),
  )

test('Merge All Windows brings the arranged windows back as tabs with their unsaved edits', async () => {
  test.setTimeout(240_000)
  const docPath = test.info().outputPath('report.docx')
  await mkdir(dirname(docPath), { recursive: true })
  await copyFile(resolve(__dirname, '../fixtures/generated/simple.docx'), docPath)
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { lang: 'en' },
    videoDir: VIDEO_DIR,
    openFile: docPath,
  })
  try {
    const { app } = launched
    // with a file on argv the first window may be the editor view, not the shell's
    const shell = await waitForPageWithUrl(app, 'shell/out')
    const tabs = shell.locator('.tab-bar .tab-item:not(.tab-home)')
    const first = await waitForPageWithUrl(app, '://docs/')
    const opening = first.locator('.doc-page[contenteditable=true] p').first()
    await expect(opening).toBeVisible({ timeout: 30_000 })
    await first.waitForTimeout(1500)
    await opening.click()
    await first.keyboard.press('End')
    await first.keyboard.type(' unsaved words')

    await first.evaluate(() =>
      (window as unknown as { desktop: { openNewTab(): Promise<void> } }).desktop.openNewTab(),
    )
    const docsPages = () => app.windows().filter((p) => p.url().includes('://docs/'))
    await expect.poll(() => docsPages().length, { timeout: 30_000 }).toBe(2)
    const second = docsPages().find((p) => p !== first)!
    await expect(second.locator('.status-page')).toContainText(/\d/, { timeout: 30_000 })
    await expect(tabs).toHaveCount(2)
    const before = (await visibleWindows(app))[0]

    await ribbonTab(second, 'View')
    // every document is a tab: there is no window to bring back
    await expect(ribbonButton(second, 'Merge All Windows')).toBeDisabled()
    const arrange = ribbonButton(second, 'Arrange All')
    await arrange.scrollIntoViewIfNeeded()
    await arrange.click()
    await expect.poll(async () => (await visibleWindows(app)).length, { timeout: 30_000 }).toBe(2)
    await expect(tabs).toHaveCount(1)
    // Windows rounds each native frame edge independently at fractional display scaling.
    // Each window must occupy its own part of the screen within two device-independent pixels.
    const area = await app.evaluate(
      ({ BrowserWindow, screen }) =>
        screen.getDisplayMatching(BrowserWindow.getAllWindows()[0]!.getBounds()).workArea,
    )
    await expect(async () => {
      const bounds = await visibleWindows(app)
      const [a, b] = bounds
      expect(bounds).toHaveLength(2)
      for (const rect of bounds) {
        expect(rect.x).toBeGreaterThanOrEqual(area.x - 2)
        expect(rect.y).toBeGreaterThanOrEqual(area.y - 2)
        expect(rect.x + rect.width).toBeLessThanOrEqual(area.x + area.width + 2)
        expect(rect.y + rect.height).toBeLessThanOrEqual(area.y + area.height + 2)
      }
      const coverage = bounds.reduce((sum, rect) => sum + rect.width * rect.height, 0)
      expect(coverage / (area.width * area.height)).toBeGreaterThan(0.99)
      expect(
        Math.min(
          Math.min(a!.x + a!.width, b!.x + b!.width) - Math.max(a!.x, b!.x),
          Math.min(a!.y + a!.height, b!.y + b!.height) - Math.max(a!.y, b!.y),
        ),
        JSON.stringify(bounds),
      ).toBeLessThanOrEqual(2)
    }).toPass({ timeout: 5000 })

    // asked from the window that moved out
    await ribbonTab(first, 'View')
    const merge = ribbonButton(first, 'Merge All Windows')
    await merge.scrollIntoViewIfNeeded()
    await expect(merge).toBeEnabled()
    await merge.click()

    await expect.poll(async () => (await visibleWindows(app)).length, { timeout: 30_000 }).toBe(1)
    await expect(tabs).toHaveCount(2)
    // the shell window is back where it was before it became a tile
    await expect
      .poll(async () => {
        const [rect] = await visibleWindows(app)
        return Math.max(
          ...(['x', 'y', 'width', 'height'] as const).map((k) => Math.abs(rect![k] - before![k])),
        )
      })
      .toBeLessThanOrEqual(2)
    // the document the command came from is the tab in front
    await expect(tabs.filter({ hasText: 'report.docx' })).toHaveClass(/\bactive\b/)

    // the same live document: its unsaved words are there, it takes more, and it saves
    const edited = first.locator('.doc-page p', { hasText: 'unsaved words' })
    await expect(edited).toBeVisible()
    await edited.click()
    await first.keyboard.press('End')
    await first.keyboard.type(' and more')
    await expect(first.locator('.doc-page p', { hasText: 'unsaved words and more' })).toBeVisible()
    await shell.screenshot({ path: test.info().outputPath('merged-tabs.png') })
    await first.keyboard.press('ControlOrMeta+s')
    await expect
      .poll(
        async () =>
          (await JSZip.loadAsync(await readFile(docPath)))
            .file('word/document.xml')
            ?.async('string'),
        { timeout: 30_000 },
      )
      .toContain('unsaved words and more')

    // with nothing detached the command is greyed again, in both documents
    await expect(ribbonButton(first, 'Merge All Windows')).toBeDisabled()
    await shell.locator('.tab-bar .tab-item:not(.tab-home)', { hasNotText: 'report.docx' }).click()
    await expect(ribbonButton(second, 'Merge All Windows')).toBeDisabled()
    await expect(tabs).toHaveCount(2)
    expect(await visibleWindows(app)).toHaveLength(1)
  } finally {
    await launched.app
      .evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows()) w.destroy()
      })
      .catch(() => {})
    await closeAndSaveVideo(launched, VIDEO_DIR).catch(() => {})
  }
})
