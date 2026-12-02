import { test, expect } from '@playwright/test'
import { launchShell, closeAndSaveVideo, screenshotPath } from './helpers'

test.describe('home screen', () => {
  test('shows hero, quick-create cards and tab bar', async () => {
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'home-basics' })
    const { page } = launched
    try {
      await expect(page.locator('.home-hero')).toBeVisible()
      // six AI quick-create cards plus the "Open file" browse card and the "Open from UniWork" card
      await expect(page.locator('.quick-card')).toHaveCount(8)
      await expect(page.locator('.quick-card').first()).toContainText('AI Docs')
      await expect(page.locator('.quick-card').nth(1)).toContainText('AI Sheets')
      await expect(page.locator('.quick-card').nth(2)).toContainText('AI Slides')
      await expect(page.locator('.quick-card').nth(3)).toContainText('AI Markdown')
      await expect(page.locator('.quick-card').nth(4)).toContainText('AI HTML')
      await expect(page.locator('.quick-card').nth(5)).toContainText('AI PDF')
      await expect(page.locator('.quick-card').nth(7)).toContainText('Open from UniWork')
      await expect(page.locator('.tab-bar .tab-item.tab-home')).toBeVisible()
      await page.screenshot({ path: screenshotPath('home-overview') })
    } finally {
      await closeAndSaveVideo(launched, 'home-basics')
    }
  })

  test('renders localized UI when GENOFFICE_LANG=zh-CN', async () => {
    const launched = await launchShell({
      onboardingSeen: true,
      lang: 'zh-CN',
      videoDir: 'home-zh-cn',
    })
    const { page } = launched
    try {
      await expect(page.locator('.nav-item[data-nav="recent"] .nav-label')).toHaveText('最近')
      await page.screenshot({ path: screenshotPath('home-zh-cn') })
    } finally {
      await closeAndSaveVideo(launched, 'home-zh-cn')
    }
  })

  test('device navigation keeps one current page and remembers the file filter', async () => {
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'home-navigation' })
    const { page } = launched
    const current = page.locator('.sidebar .nav-item.active[aria-current="page"]')
    const sidebar = page.locator('.sidebar')
    const chat = sidebar.locator('[data-nav="chat"]')
    try {
      const docs = page.locator('.filter-pill').filter({ hasText: /^Docs$/ })
      await docs.click()
      for (const list of [
        sidebar.locator('[data-nav="recent"]'),
        sidebar.getByRole('button', { name: /^Starred/ }),
      ]) {
        await list.click()
        await chat.click()
        await expect(current).toHaveCount(1)
        await expect(current).toHaveAttribute('data-nav', 'chat')
        await expect(list).not.toHaveAttribute('aria-current', 'page')
        await list.click()
        await expect(current).toHaveCount(1)
        await expect(list).toHaveAttribute('aria-current', 'page')
        await expect(docs).toHaveClass(/\bactive\b/)
      }
    } finally {
      await closeAndSaveVideo(launched, 'home-navigation')
    }
  })

  test('the sidebar remembers its dragged width and leaves room for files in a narrow window', async () => {
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'home-sidebar-width' })
    const { page } = launched
    try {
      const win = await launched.app.browserWindow(page)
      await win.evaluate((w) => w.setContentSize(1280, 800))
      const sidebar = page.locator('.home > .sidebar')
      const handle = page.getByRole('separator', { name: 'Resize panel' })
      const width = () => sidebar.evaluate((el) => el.getBoundingClientRect().width)
      await expect.poll(width).toBe(272)
      await handle.focus()
      await handle.press('Home')
      await expect.poll(width).toBe(180)
      const box = (await handle.boundingBox())!
      const y = box.y + box.height / 2
      await page.mouse.move(box.x + box.width / 2, y)
      await page.mouse.down()
      await page.mouse.move(430, y, { steps: 10 })
      await page.mouse.up()
      await expect.poll(width).toBe(430)
      await page.reload()
      await expect.poll(width).toBe(430)
      await win.evaluate((w) => w.setContentSize(800, 800))
      await expect
        .poll(
          async () =>
            (await width()) /
            (await page.locator('.home').evaluate((el) => el.getBoundingClientRect().width)),
        )
        .toBeLessThanOrEqual(0.45)
      await win.evaluate((w) => w.setContentSize(1280, 800))
      await expect.poll(width).toBe(430)
    } finally {
      await closeAndSaveVideo(launched, 'home-sidebar-width')
    }
  })

  test('the local quick-create tiles wrap and remain inside the grid at both window sizes', async () => {
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'home-quick-create' })
    try {
      const win = await launched.app.browserWindow(launched.page)
      const cards = launched.page.locator('.quick-cards > .quick-card')
      await expect(cards.first()).toBeVisible()
      for (const [width, columns] of [
        [1340, 4],
        [1000, 2],
      ] as const) {
        await win.evaluate((w, size) => w.setContentSize(size, 800), width)
        await expect
          .poll(() =>
            cards.evaluateAll((items) => {
              const rects = items.map((item) => item.getBoundingClientRect())
              const grid = items[0]!.parentElement!.getBoundingClientRect()
              const inGrid = rects.every(
                (r) => r.width > 0 && r.left >= grid.left - 1 && r.right <= grid.right + 1,
              )
              return inGrid ? rects.filter((r) => Math.abs(r.top - rects[0]!.top) < 1).length : 0
            }),
          )
          .toBe(columns)
      }
    } finally {
      await closeAndSaveVideo(launched, 'home-quick-create')
    }
  })
})
