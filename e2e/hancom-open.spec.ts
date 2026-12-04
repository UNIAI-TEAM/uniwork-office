import { test, expect } from '@playwright/test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

for (const format of ['hwp', 'hwpx'] as const) {
  test(
    'opens, edits and saves a DOCX copy of a Hancom ' + format + ' without rewriting the original',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'uniwork-hancom-'))
      const input = join(dir, 'minutes.' + format),
        output = join(dir, 'saved.docx')
      const rhwp = await import('@rhwp/core')
      rhwp.initSync({ module: await readFile(require.resolve('@rhwp/core/rhwp_bg.wasm')) })
      const source = rhwp.HwpDocument.createEmpty()
      let bytes: Uint8Array
      try {
        source.createBlankDocument()
        source.insertText(0, 0, 0, '회의록 · Biên bản')
        bytes = format === 'hwp' ? source.exportHwp() : source.exportHwpx()
      } finally {
        source.free()
      }
      await writeFile(input, bytes)
      const launched = await launchShell({ onboardingSeen: true, videoDir: 'hancom-' + format })
      try {
        await launched.app.evaluate(({ dialog }, path) => {
          dialog.showSaveDialog = (async () => ({
            canceled: false,
            filePath: path,
          })) as typeof dialog.showSaveDialog
        }, output)
        await launched.page.evaluate(
          (path) =>
            (
              window as unknown as { aiOffice: { openPath(p: string): Promise<void> } }
            ).aiOffice.openPath(path),
          input,
        )
        const page = await waitForPageWithUrl(launched.app, '://docs/')
        const body = page.locator('.ProseMirror[contenteditable=true]').first()
        await expect(body).toContainText('회의록 · Biên bản')
        await body.click()
        await page.keyboard.press('Control+End')
        await page.keyboard.insertText(' — approved')
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
        await expect
          .poll(async () => {
            try {
              const zip = await JSZip.loadAsync(await readFile(output))
              return await zip.file('word/document.xml')?.async('string')
            } catch {
              return ''
            }
          })
          .toContain('approved')
        expect(await readFile(input)).toEqual(Buffer.from(bytes))
      } finally {
        await closeAndSaveVideo(launched, 'hancom-' + format)
      }
    },
  )
}
