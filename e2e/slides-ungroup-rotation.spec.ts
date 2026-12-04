import { expect, test, type Locator } from '@playwright/test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { PNG } from 'pngjs'
import { appendRawElements, createBlankPptx, openPptx, savePptx } from '../packages/pptx-engine/src'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

async function greenBounds(stage: Locator) {
  const png = PNG.sync.read(await stage.screenshot({ scale: 'css' }))
  let x0 = png.width,
    y0 = png.height,
    x1 = -1,
    y1 = -1
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4
      if (png.data[i]! > 25 || png.data[i + 1]! < 185 || png.data[i + 2]! > 60) continue
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    }
  }
  return { x0, y0, x1, y1 }
}

test('ungrouping a rotated shape keeps its painted bounds after saving', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'slides-ungroup-'))
  const path = join(dir, 'rotated.pptx')
  const deck = await openPptx(await createBlankPptx())
  appendRawElements(deck, 0, [
    '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="20" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm rot="5400000"><a:off x="3000000" y="1200000"/><a:ext cx="4000000" cy="3000000"/>' +
      '<a:chOff x="0" y="0"/><a:chExt cx="2000000" cy="2000000"/></a:xfrm></p:grpSpPr>' +
      '<p:sp><p:nvSpPr><p:cNvPr id="21" name="Green bar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>' +
      '<a:xfrm><a:off x="0" y="0"/><a:ext cx="1200000" cy="400000"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="00CC22"/></a:solidFill></p:spPr></p:sp></p:grpSp>',
  ])
  await writeFile(path, await savePptx(deck))
  const app = await launchShell({
    openFile: path,
    onboardingSeen: true,
    videoDir: 'slides-ungroup',
  })
  try {
    const page = await waitForPageWithUrl(app.app, '://slides/')
    const stage = page.locator('.stage-wrap').first()
    await expect.poll(async () => (await greenBounds(stage)).y1).toBeGreaterThan(0)
    const before = await greenBounds(stage)
    expect(before.y1 - before.y0).toBeGreaterThan(2 * (before.x1 - before.x0))
    await stage.click({
      button: 'right',
      position: { x: (before.x0 + before.x1) / 2, y: (before.y0 + before.y1) / 2 },
    })
    await page.getByText('Group', { exact: true }).last().hover()
    await page.getByText('Ungroup', { exact: true }).last().click()
    await page.keyboard.press('Escape')
    await app.app.evaluate(({ webContents }) => {
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('://slides/'))
        ?.send('slides:menu', 'save')
    })
    await expect(async () => {
      const zip = await JSZip.loadAsync(await readFile(path))
      const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
      expect(xml).not.toContain('<p:grpSp>')
      expect(xml).toContain('rot="5400000"')
    }).toPass({ timeout: 15000 })
    const after = await greenBounds(stage)
    for (const key of ['x0', 'x1', 'y0', 'y1'] as const) {
      expect(Math.abs(after[key] - before[key])).toBeLessThanOrEqual(1)
    }
  } finally {
    await closeAndSaveVideo(app, 'slides-ungroup')
  }
})
