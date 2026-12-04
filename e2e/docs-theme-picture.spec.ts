import { test, expect } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, posix, resolve } from 'node:path'
import JSZip from 'jszip'
import { buildThmx, themeXmlOf } from '../packages/docx-engine/src/theme-file'
import { TINY_PNG_BASE64 } from '../packages/docx-engine/tests/helpers/build-docx'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

// Exercise both directions of the Docs preload inside the shared shell: the
// library returns the embedded picture and Save Current Theme sends it back.
test('a Word library theme keeps its picture through theme export and document Save As', async () => {
  const profile = test.info().outputPath('profile')
  const source = test.info().outputPath('Original.docx')
  const themeFile = join(profile, 'Themes', 'Picture.thmx')
  const exported = test.info().outputPath('Exported.thmx')
  const saved = test.info().outputPath('Themed.docx')
  await mkdir(dirname(themeFile), { recursive: true })
  const original = await readFile(resolve(__dirname, '../fixtures/generated/simple.docx'))
  await writeFile(source, original)
  const xml = themeXmlOf({}).replace(
    /(<a:fillStyleLst>)<a:solidFill>.*?<\/a:solidFill>/s,
    '$1<a:blipFill><a:blip r:embed="rId1"/><a:srcRect l="1000"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>',
  )
  const media = { id: 'rId1', contentType: 'image/png', extension: 'png', base64: TINY_PNG_BASE64 }
  await writeFile(themeFile, await buildThmx(xml, 'Picture', [media]))

  const launched = await launchShell({
    userDataDir: profile,
    onboardingSeen: true,
    openFile: source,
    videoDir: 'word-theme-picture',
  })
  try {
    const page = await waitForPageWithUrl(launched.app, '://docs/')
    const chooseSave = (target: string) =>
      launched.app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath })
      }, target)
    async function expectPicture(file: string, part: string) {
      await expect
        .poll(async () => (await readFile(file).catch(() => null))?.length ?? 0)
        .toBeGreaterThan(0)
      const pkg = await JSZip.loadAsync(await readFile(file))
      const theme = await pkg.file(part)!.async('string')
      expect(theme).toContain('<a:srcRect l="1000"')
      const id = /<a:blip\b[^>]*\br:embed="([^"]+)"/.exec(theme)?.[1]
      expect(id).toBeTruthy()
      const rels = await pkg
        .file(posix.join(posix.dirname(part), '_rels', posix.basename(part) + '.rels'))!
        .async('string')
      const rel = rels.match(/<Relationship\s[^>]+>/g)?.find((r) => r.includes(`Id="${id}"`))
      expect(rel).toContain('/relationships/image"')
      const target = /Target="([^"]+)"/.exec(rel!)![1]
      expect(await pkg.file(posix.join(posix.dirname(part), target))!.async('base64')).toBe(
        TINY_PNG_BASE64,
      )
    }
    await page.getByRole('button', { name: 'Design', exact: true }).click()
    const themes = page.getByRole('button', { name: 'Themes', exact: true })
    await themes.click()
    await page.getByRole('button', { name: 'Picture', exact: true }).click()
    await chooseSave(exported)
    await themes.click()
    await page.getByRole('button', { name: 'Save Current Theme…', exact: true }).click()
    await expectPicture(exported, 'theme/theme/theme1.xml')
    await chooseSave(saved)
    await launched.app.evaluate(({ webContents }) => {
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('://docs/'))!
        .send('menu:command', 'save-as')
    })
    await expectPicture(saved, 'word/theme/theme1.xml')
    expect(await readFile(source)).toEqual(original)
  } finally {
    await closeAndSaveVideo(launched, 'word-theme-picture')
  }
})
