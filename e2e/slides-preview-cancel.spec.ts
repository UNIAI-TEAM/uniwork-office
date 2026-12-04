import { _electron as electron, expect, test } from '@playwright/test'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { delimiter, join, resolve } from 'node:path'
import type { SlidesApi } from '../apps/slides/src/shared/ipc'

type SlidesWindow = Window & { slidesApi: SlidesApi }

test('Slides Escape cancels preview and outside-canvas releases preserve editing and history', async () => {
  test.setTimeout(120_000)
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
  const deck = info.outputPath('Review.pptx')
  await copyFile(fixture, deck)
  const originalBytes = await readFile(deck)
  const require = createRequire(resolve(__dirname, '../apps/slides/package.json'))
  const { ELECTRON_RUN_AS_NODE: _runAsNode, ...env } = process.env
  const app = await electron.launch({
    timeout: 30_000,
    executablePath: require('electron') as string,
    args: [
      process.env.UNIWORK_SLIDES_TEST_MAIN ??
        resolve(__dirname, '../apps/slides/out/main/index.js'),
      deck,
    ],
    env: {
      ...env,
      GENOFFICE_USER_DATA: userData,
      GENOFFICE_LANG: 'en',
      NODE_PATH: [
        resolve(__dirname, '../apps/slides/node_modules'),
        resolve(__dirname, '../node_modules'),
      ].join(delimiter),
    },
  })
  try {
    const page = await app.firstWindow()
    await page.locator('.stage-wrap canvas').first().waitFor({ timeout: 45_000 })
    const original = await page.evaluate(async () => {
      const slide = (await (window as SlidesWindow).slidesApi.getRenderSlides())![0]!
      const node = slide.nodes.find((n) => !n.decoration && 'text' in n && n.text)!
      return { id: node.sourceId, box: node.box, width: slide.widthPx }
    })
    const currentBox = () =>
      page.evaluate(
        async (id) =>
          (await (window as SlidesWindow).slidesApi.getRenderSlides())![0]!.nodes.find(
            (n) => n.sourceId === id,
          )!.box,
        original.id,
      )
    const point = async (x: number, y: number) => {
      const bounds = (await page.locator('.stage-rel').boundingBox())!
      const scale = bounds.width / original.width
      return { x: bounds.x + x * scale, y: bounds.y + y * scale }
    }
    const selectTitle = async () => {
      const box = await currentBox()
      const grip = await point(box.x + 4, box.y + 4)
      await page.mouse.click(grip.x, grip.y)
      return grip
    }
    await selectTitle()
    await page.keyboard.press('ArrowRight')
    await expect.poll(async () => (await currentBox()).x).toBeGreaterThan(original.box.x)
    await page.keyboard.press('Control+z')
    await expect.poll(currentBox).toEqual(original.box)
    const redo = page.getByRole('button', { name: 'Redo', exact: true })
    await expect(redo).toBeEnabled()

    await selectTitle()
    const corner = await point(original.box.x + original.box.w, original.box.y + original.box.h)
    await page.mouse.move(corner.x, corner.y)
    await page.mouse.down()
    await page.mouse.move(corner.x - 80, corner.y + 40, { steps: 12 })
    await expect.poll(async () => (await currentBox()).w).not.toBe(original.box.w)
    await page.screenshot({ path: info.outputPath('resize-preview.png') })
    await page.keyboard.press('Escape')
    await expect.poll(currentBox).toEqual(original.box)
    await page.mouse.move(20, 180)
    await page.mouse.up()
    await expect.poll(currentBox).toEqual(original.box)
    expect(await page.evaluate(() => (window as SlidesWindow).slidesApi.isDirty())).toBe(false)
    await expect(redo).toBeEnabled()
    await page.screenshot({ path: info.outputPath('cancelled-preview.png') })
    await page.keyboard.press('Control+y')
    await expect.poll(async () => (await currentBox()).x).toBeGreaterThan(original.box.x)
    await page.keyboard.press('Control+z')
    await expect.poll(currentBox).toEqual(original.box)

    // A move has no model preview: Escape must stop Konva without a later dragend commit.
    const grip = await selectTitle()
    await page.mouse.move(grip.x, grip.y)
    await page.mouse.down()
    await page.mouse.move(grip.x + 70, grip.y + 25, { steps: 10 })
    await page.keyboard.press('Escape')
    await page.mouse.move(20, 180)
    await page.mouse.up()
    await expect.poll(currentBox).toEqual(original.box)

    // A normal release outside the stage commits once, and remains undoable.
    await selectTitle()
    await page.mouse.move(grip.x, grip.y)
    await page.mouse.down()
    const bounds = (await page.locator('.stage-rel').boundingBox())!
    await page.mouse.move(bounds.x - 25, grip.y + 30, { steps: 10 })
    await page.mouse.up()
    await expect.poll(async () => (await currentBox()).x).toBeLessThan(original.box.x)
    await page.keyboard.press('Control+z')
    await expect.poll(currentBox).toEqual(original.box)

    // An outside-stage marquee release must not hijack the next click or pointer movement.
    await page.mouse.move(bounds.x + bounds.width - 12, bounds.y + bounds.height - 12)
    await page.mouse.down()
    await page.mouse.move(bounds.x - 25, bounds.y + bounds.height - 60, { steps: 10 })
    await page.mouse.up()
    await selectTitle()
    await page.keyboard.press('ArrowRight')
    await expect.poll(async () => (await currentBox()).x).toBeGreaterThan(original.box.x)
    await page.keyboard.press('Control+z')
    await expect.poll(currentBox).toEqual(original.box)
    await page.screenshot({ path: info.outputPath('outside-release-restored.png') })
    expect(await readFile(deck)).toEqual(originalBytes)
  } finally {
    // This test never saves the source copy; exit its isolated process without an unsaved dialog.
    await app.evaluate(({ app }) => app.exit(0)).catch(() => undefined)
    const timeout = setTimeout(() => app.process().kill('SIGKILL'), 5000)
    try {
      await app.close()
    } finally {
      clearTimeout(timeout)
    }
  }
})
