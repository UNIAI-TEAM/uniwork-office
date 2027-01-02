import { _electron as electron, expect, test } from '@playwright/test'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { delimiter, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import JSZip from 'jszip'
import type { SlidesApi } from '../apps/slides/src/shared/ipc'

const exec = promisify(execFile)
type SlidesWindow = Window & { slidesApi: SlidesApi }

test('ordinary presentation exports MP4 and cancellation preserves an existing video', async () => {
  test.setTimeout(180_000)
  const info = test.info()
  const userData = info.outputPath('userdata')
  await mkdir(userData, { recursive: true })
  await writeFile(
    join(userData, 'app-settings.json'),
    JSON.stringify({ lang: 'en', onboardingSeen: true, autoUpdateCheck: false }),
  )
  const fixture = resolve(
    __dirname,
    '../packages/pptx-engine/tests/fixtures/01_standard_business.pptx',
  )
  const deck = info.outputPath('Annual review.pptx')
  const original = await readFile(fixture)
  await copyFile(fixture, deck)
  const require = createRequire(resolve(__dirname, '../apps/slides/package.json'))
  const { ELECTRON_RUN_AS_NODE: _runAsNode, ...hostEnv } = process.env
  const app = await electron.launch({
    timeout: 30_000,
    executablePath: require('electron') as string,
    args: [
      process.env.UNIWORK_SLIDES_TEST_MAIN ??
        resolve(__dirname, '../apps/slides/out/main/index.js'),
      deck,
    ],
    env: {
      ...hostEnv,
      GENOFFICE_USER_DATA: userData,
      GENOFFICE_LANG: 'en',
      NODE_PATH: [
        resolve(__dirname, '../apps/slides/node_modules'),
        resolve(__dirname, '../node_modules'),
      ].join(delimiter),
    },
  })
  try {
    const page = await app.firstWindow({ timeout: 30_000 })
    await page.locator('.stage-wrap canvas').first().waitFor({ timeout: 45_000 })
    expect(
      await page.evaluate(() => (window as SlidesWindow).slidesApi.getVideoExportSupport!()),
    ).toBe(true)
    const visible = await page.evaluate(
      async () =>
        (await (window as SlidesWindow).slidesApi.getRenderSlides())!.filter(
          (slide) => !slide.hidden,
        ).length,
    )
    expect(visible).toBeGreaterThan(0)
    await page.screenshot({ path: info.outputPath('ordinary-slide.png') })
    const openDialog = async (destination: string) => {
      await app.evaluate(({ dialog }, path) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
      }, destination)
      await page.getByRole('button', { name: 'File', exact: true }).click()
      await page.getByRole('button', { name: 'Export as Video (MP4)…', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Export as Video', exact: true })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Resolution', exact: true }).click()
      await page.getByRole('option', { name: 'HD (720p)', exact: true }).click()
      return dialog
    }
    const destination = info.outputPath('Annual review.mp4')
    const dialog = await openDialog(destination)
    await dialog.getByLabel('Seconds spent on each slide').fill('1')
    const timings = dialog.getByRole('checkbox')
    if (await timings.isEnabled()) await timings.uncheck()
    await page.screenshot({ path: info.outputPath('export-options.png') })
    await dialog.getByRole('button', { name: 'Create Video', exact: true }).click()
    await expect(dialog).toHaveCount(0, { timeout: 120_000 })
    const { stdout } = await exec(
      process.env.UNIWORK_FFPROBE_PATH ?? 'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_name,width,height,r_frame_rate,nb_frames',
        '-show_entries',
        'format=duration',
        '-of',
        'json',
        destination,
      ],
      { windowsHide: true },
    )
    await writeFile(info.outputPath('ffprobe.json'), stdout)
    const result = JSON.parse(stdout)
    expect(result.streams[0]).toMatchObject({
      codec_name: 'h264',
      height: 720,
      r_frame_rate: '30/1',
    })
    expect(Number(result.streams[0].nb_frames)).toBeGreaterThanOrEqual(visible * 30)
    await exec(
      process.env.UNIWORK_FFMPEG_PATH ?? 'ffmpeg',
      [
        '-v',
        'error',
        '-ss',
        '0.5',
        '-i',
        destination,
        '-frames:v',
        '1',
        info.outputPath('exported-frame.png'),
      ],
      { windowsHide: true },
    )
    const cancelledPath = info.outputPath('Existing export.mp4')
    await copyFile(destination, cancelledPath)
    const existing = await readFile(cancelledPath)
    const cancelDialog = await openDialog(cancelledPath)
    await cancelDialog.getByLabel('Seconds spent on each slide').fill('600')
    const cancelTimings = cancelDialog.getByRole('checkbox')
    if (await cancelTimings.isEnabled()) await cancelTimings.uncheck()
    await cancelDialog.getByRole('button', { name: 'Create Video', exact: true }).click()
    await expect
      .poll(async () =>
        (await readdir(info.outputDir)).some((name) => name.startsWith('.uniwork-video-')),
      )
      .toBe(true)
    await cancelDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(cancelDialog).toHaveCount(0, { timeout: 15_000 })
    await expect
      .poll(async () =>
        (await readdir(info.outputDir)).some((name) => name.startsWith('.uniwork-video-')),
      )
      .toBe(false)
    expect(await readFile(cancelledPath)).toEqual(existing)
    expect(await readFile(deck)).toEqual(original)
    await page.screenshot({ path: info.outputPath('after-cancel.png') })
    const originalZip = await JSZip.loadAsync(original)
    const originalXml = await originalZip.file('ppt/slides/slide1.xml')!.async('string')
    const find = 'Q3 Business Review'
    expect(originalXml).toContain(`<a:t>${find}</a:t>`)
    const marker = 'Reviewed ordinary presentation'
    const changed = await page.evaluate(
      async ({ find, marker }) =>
        (window as SlidesWindow).slidesApi.findReplace({ find, replace: marker }),
      { find, marker },
    )
    expect(changed?.count).toBeGreaterThan(0)
    const edited = info.outputPath('Edited review.pptx')
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
    }, edited)
    const saved = await page.evaluate(() =>
      (window as SlidesWindow).slidesApi.saveAs('Edited review.pptx'),
    )
    expect(saved.ok).toBe(true)
    expect(saved.path).toBe(edited)
    const savedZip = await JSZip.loadAsync(await readFile(edited))
    expect(await savedZip.file('ppt/slides/slide1.xml')!.async('string')).toContain(marker)
    expect(await readFile(deck)).toEqual(original)
  } finally {
    const timeout = setTimeout(() => app.process().kill(), 5000)
    try {
      await app.close()
    } finally {
      clearTimeout(timeout)
    }
  }
})
