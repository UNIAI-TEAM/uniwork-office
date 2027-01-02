import { test, expect, type Locator, type Page } from '@playwright/test'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import JSZip from 'jszip'
import type { SlidesApi } from '../apps/slides/src/shared/ipc'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

type SlidesWindow = Window & { slidesApi: SlidesApi }
const rendererUrl = process.env.SLIDES_RENDERER_URL
const editorUrl = rendererUrl ?? '://slides/'

async function expectInsideViewport(locator: Locator) {
  const bounds = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return {
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      width: innerWidth,
      height: innerHeight,
    }
  })
  expect(bounds.left).toBeGreaterThanOrEqual(0)
  expect(bounds.top).toBeGreaterThanOrEqual(0)
  expect(bounds.right).toBeLessThanOrEqual(bounds.width)
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.height)
}

async function inkPictures(page: Page) {
  return page.evaluate(async () => {
    const slides = await (window as SlidesWindow).slidesApi.getRenderSlides()
    return (
      slides?.[0]?.nodes.filter(
        (n) => n.type === 'picture' && n.name?.startsWith('aislides-ink'),
      ) ?? []
    )
  })
}

test('slides: small-window menus and remembered pencil strokes survive save and reopen', async () => {
  const testInfo = test.info()
  test.setTimeout(180_000)
  await mkdir(testInfo.outputDir, { recursive: true })
  const deckPath = testInfo.outputPath('ordinary-business.pptx')
  await copyFile(
    resolve(__dirname, '../packages/pptx-engine/tests/fixtures/01_standard_business.pptx'),
    deckPath,
  )
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { lang: 'en' },
    videoDir: 'slides-menu-ink',
    openFile: deckPath,
    env: rendererUrl ? { SLIDES_RENDERER_URL: rendererUrl } : {},
  })
  try {
    const page = await waitForPageWithUrl(launched.app, editorUrl)
    await page.locator('.stage-wrap canvas').first().waitFor({ timeout: 45_000 })
    const resize = async (width: number, height: number) => {
      await launched.app.evaluate(
        ({ BrowserWindow }, size) => {
          const win = BrowserWindow.getAllWindows()[0]!
          win.setMinimumSize(480, 240)
          win.setContentSize(size.width, size.height)
        },
        { width, height },
      )
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      let previous = ''
      await expect
        .poll(async () => {
          const next = JSON.stringify(await page.locator('.stage-rel').boundingBox())
          const stable = next === previous
          previous = next
          return stable
        })
        .toBe(true)
    }
    await resize(720, 430)
    const point = await page.evaluate(async () => {
      const slide = (await (window as SlidesWindow).slidesApi.getRenderSlides())![0]!
      const node = slide.nodes.find(
        (n) => !n.decoration && !n.background && (n.type === 'shape' || n.type === 'text'),
      )!
      const r = document.querySelector('.stage-rel')!.getBoundingClientRect()
      const scale = r.width / slide.widthPx
      return {
        x: r.left + (node.box.x + node.box.w * 0.8) * scale,
        y: r.top + (node.box.y + node.box.h / 2) * scale,
      }
    })
    await page.mouse.click(point.x, point.y, { button: 'right' })
    const menu = page.locator('.ctx-menu').first()
    await expect(menu).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('menu-small.png') })
    await expectInsideViewport(menu)
    expect(await menu.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await expect(
      menu.getByRole('button', { name: 'Copy', exact: true }).locator('.ctx-hint'),
    ).toHaveAttribute('aria-hidden', 'true')
    await menu.hover()
    await page.mouse.wheel(0, 180)
    await expect.poll(() => menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await expect(menu).toBeVisible()
    // the flyout's own entry has the same name, the first match is the parent row
    const back = menu.getByRole('button', { name: 'Send to Back', exact: true }).first()
    await back.scrollIntoViewIfNeeded()
    await back.hover()
    const flyout = page.locator('.ctx-submenu')
    await expect(flyout).toBeVisible()
    await expectInsideViewport(flyout)
    await expect(back).toHaveAttribute('aria-expanded', 'true')
    await flyout.getByRole('button', { name: 'Send Backward', exact: true }).hover()
    await expect(flyout).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    await page.mouse.click(point.x, point.y, { button: 'right' })
    await menu.getByRole('button', { name: 'Bring to Front', exact: true }).first().focus()
    await page.keyboard.press('Enter')
    await expect(flyout).toBeVisible()
    await expectInsideViewport(flyout)
    await page.keyboard.press('Escape')

    await page
      .locator('.ribbon-tab')
      .filter({ hasText: /^Draw$/ })
      .click()
    const pencilSlot = page.getByRole('button', { name: 'Pencil', exact: true })
    await pencilSlot.click()
    await pencilSlot.click()
    const properties = page.locator('.ink-pen-pop')
    await expect(properties).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('pencil-properties-small.png') })
    await expectInsideViewport(properties)
    await resize(520, 340)
    await expectInsideViewport(properties)
    expect(await properties.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await properties.getByRole('button', { name: '5 px', exact: true }).click()
    await properties.getByRole('button', { name: '#C00000', exact: true }).click()
    await expect(properties.getByRole('button', { name: '5 px', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(properties.getByRole('button', { name: '#C00000', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await resize(900, 650)
    const overlay = page.locator('.ink-tool-pencil')
    const r = (await overlay.boundingBox())!
    await page.mouse.move(r.x + r.width * 0.55, r.y + r.height * 0.65)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width * 0.75, r.y + r.height * 0.7, { steps: 14 })
    await page.mouse.up()
    await expect(properties).toHaveCount(0)
    await expect.poll(async () => (await inkPictures(page)).length).toBe(1)
    const ink = (await inkPictures(page))[0]!
    expect(ink.type).toBe('picture')
    if (ink.type !== 'picture') throw new Error('Expected an ink picture')
    expect(JSON.parse(ink.descr!)).toMatchObject({
      v: 1,
      tool: 'pencil',
      width: 5,
      color: 'C00000',
    })

    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.mouse.click(r.x + r.width * 0.65, r.y + r.height * 0.675, { button: 'right' })
    // the stroke is a picture: its menu keeps the front and back flyouts
    const front = menu.getByRole('button', { name: 'Bring to Front', exact: true })
    await front.scrollIntoViewIfNeeded()
    await front.hover()
    await expectInsideViewport(flyout)
    await flyout.getByRole('button', { name: 'Bring Forward', exact: true }).hover()
    await expect(flyout).toBeVisible()
    await page.keyboard.press('Escape')
    await page
      .locator('.ribbon-tab')
      .filter({ hasText: /^Draw$/ })
      .click()

    // Add/delete uses the same remembered gallery; the last slot remains usable.
    await page.locator('.ink-pen-add').click()
    await properties.getByRole('button', { name: 'Highlighter', exact: true }).click()
    await expect(page.locator('.ink-pen-slot')).toHaveCount(6)
    await page.locator('.ink-pen-slot.active').click()
    await properties.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.locator('.ink-pen-slot')).toHaveCount(5)
    await page.keyboard.press(process.platform === 'darwin' ? 'Alt+Meta+KeyK' : 'Control+Alt+KeyK')
    await expect(page.locator('.ribbon-compact')).toBeVisible()
    expect(
      await page.locator('.ribbon-body').evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    ).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('draw-compact.png') })
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(async () => {
      const zip = await JSZip.loadAsync(await readFile(deckPath))
      expect(await zip.file('ppt/slides/slide1.xml')!.async('string')).toContain('aislides-ink')
    }).toPass({ timeout: 20_000 })
  } finally {
    await closeAndSaveVideo(launched, 'slides-menu-ink')
  }
  const reopened = await launchShell({
    onboardingSeen: true,
    userDataDir: launched.userDataDir,
    videoDir: 'slides-menu-ink-reopen',
    openFile: deckPath,
    env: rendererUrl ? { SLIDES_RENDERER_URL: rendererUrl } : {},
  })
  try {
    const page = await waitForPageWithUrl(reopened.app, editorUrl)
    await page.locator('.stage-wrap canvas').first().waitFor({ timeout: 45_000 })
    const ink = (await inkPictures(page))[0]!
    expect(ink.type).toBe('picture')
    if (ink.type !== 'picture') throw new Error('Expected reopened ink picture')
    expect(JSON.parse(ink.descr!)).toMatchObject({ tool: 'pencil', width: 5, color: 'C00000' })
    const imageSize = await page.evaluate(async (url) => {
      const image = new Image()
      image.src = url!
      await image.decode()
      return { width: image.naturalWidth, height: image.naturalHeight }
    }, ink.dataUrl)
    expect(imageSize.width).toBeGreaterThan(0)
    expect(imageSize.height).toBeGreaterThan(0)
    await page
      .locator('.ribbon-tab')
      .filter({ hasText: /^Draw$/ })
      .click()
    const pencil = page.getByRole('button', { name: 'Pencil', exact: true })
    await pencil.click()
    await pencil.click()
    await expect(page.getByRole('button', { name: '5 px', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(page.getByRole('button', { name: '#C00000', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.screenshot({ path: testInfo.outputPath('pencil-reopened.png') })
  } finally {
    await closeAndSaveVideo(reopened, 'slides-menu-ink-reopen')
  }
})
