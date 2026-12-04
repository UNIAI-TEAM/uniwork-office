import { expect, test } from '@playwright/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import JSZip from 'jszip'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'
import { hasLegacyOfficeRuntime } from './legacy-office-runtime'

for (const [filename, fixture, kind, target] of [
  ['Report.doc', 'cli/tests/fixtures/legacy.doc', 'docs', 'docx'],
  ['Template.DOT', 'cli/tests/fixtures/legacy.doc', 'docs', 'docx'],
  ['Presentation.ppt', 'file-parse/tests/fixtures/legacy-sample.ppt', 'slides', 'pptx'],
] as const) {
  test(`opens ${filename} as an editable ${target} copy with LibreOffice`, async () => {
    test.skip(!hasLegacyOfficeRuntime, 'Requires the bundled LibreOffice or GENOFFICE_LO_DIR')
    const dir = await mkdtemp(join(tmpdir(), 'office-binary-copy-'))
    try {
      const path = join(dir, filename)
      const input = await readFile(resolve(__dirname, '../packages', fixture))
      await writeFile(path, input)
      const opened = await launchShell({
        main: process.env.UNIWORK_LEGACY_TEST_MAIN,
        onboardingSeen: true,
        openFile: path,
        videoDir: 'legacy-office-import',
        env: { UNIWORK_BRIDGE_SILENT: '1' },
      })
      try {
        const page = await waitForPageWithUrl(opened.app, `://${kind}/`)
        if (kind === 'docs') {
          const editor = page.locator('.ProseMirror[contenteditable=true]').first()
          await expect(editor).toContainText('Bullet A')
          await editor.click()
          await page.keyboard.type('Edited copy')
          await expect(editor).toContainText('Edited copy')
        } else {
          await expect(page.locator('.slide-list .thumb').first()).toBeVisible()
        }
        const staged = await opened.page.evaluate(
          async (kind) => (await window.aiOfficeTabs.list()).find((t) => t.kind === kind)?.filePath,
          kind,
        )
        expect(staged).toBeTruthy()
        expect(basename(staged!)).toBe(filename.replace(/\.[^.]+$/, '.' + target))
        expect(staged).not.toBe(join(dir, basename(staged!)))
        const zip = await JSZip.loadAsync(await readFile(staged!))
        const xml = await zip
          .file(kind === 'docs' ? 'word/document.xml' : 'ppt/slides/slide1.xml')!
          .async('string')
        expect(xml).toMatch(kind === 'docs' ? /<w:t\b/ : /<a:t\b/)
        if (kind === 'slides') {
          const replaced = await page.evaluate(async (xml) => {
            const root = new DOMParser().parseFromString(xml, 'application/xml')
            const find = [...root.getElementsByTagName('a:t')]
              .map((n) => n.textContent?.trim())
              .find(Boolean)
            if (!find) throw new Error('Expected editable text on slide one')
            const { slidesApi } = window as unknown as {
              slidesApi: {
                findReplace(input: { find: string; replace: string }): Promise<{ count: number }>
              }
            }
            return (await slidesApi.findReplace({ find, replace: 'Edited copy' })).count
          }, xml)
          expect(replaced).toBeGreaterThan(0)
        }
        const destination = join(dir, 'Saved copy.' + target)
        await opened.app.evaluate(
          ({ dialog, webContents }, { kind, destination }) => {
            dialog.showSaveDialog = (async () => ({
              canceled: false,
              filePath: destination,
            })) as typeof dialog.showSaveDialog
            const contents = webContents
              .getAllWebContents()
              .find((w) => w.getURL().includes('://' + kind + '/'))
            if (!contents) throw new Error('Editor missing')
            contents.send(kind === 'docs' ? 'menu:command' : 'slides:menu', 'save')
          },
          { kind, destination },
        )
        await expect(async () => {
          const saved = await JSZip.loadAsync(await readFile(destination))
          expect(
            await saved
              .file(kind === 'docs' ? 'word/document.xml' : 'ppt/slides/slide1.xml')!
              .async('string'),
          ).toContain('Edited copy')
        }).toPass({ timeout: 15_000 })
        expect(await readFile(path)).toEqual(input)
      } finally {
        await closeAndSaveVideo(opened, 'legacy-office-import')
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
}
