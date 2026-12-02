// UNI-2923: the page-only read view (init.chrome.pages: 'only') of the Docs, Sheets and Slides frames
// in the protocol test host, with UniWork AI granted (&uniwork=1, what a UniWork viewer gets):
//  - no ribbon, tab row, status bar (Sheets: formula bar) and no AI panel or rail are visible
//  - the document's area spans (almost) the whole frame width
//  - the frame is read-only
import { test, expect, type Frame, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildEditFixture } from '../../apps/sheets/tests/fixture-builder'

const repoRoot = resolve(__dirname, '../..')
const built = (module: string): boolean => {
  const root = resolve(repoRoot, 'dist-web', module)
  return (
    existsSync(root) && readdirSync(root).some((v) => existsSync(resolve(root, v, 'manifest.json')))
  )
}

// the quick-view panel is 720-1100 px wide (spec 2026-11-30 §3.2)
test.use({ viewport: { width: 900, height: 700 } })

async function openFrame(page: Page, query: string): Promise<Frame> {
  await page.goto(`/test-host/?${query}&chrome=pages&uniwork=1&lang=en`)
  await expect(page.locator('#status')).toHaveText(/^initialised/, { timeout: 30_000 })
  return (await (await page.waitForSelector('#frame')).contentFrame())!
}

/** hidden chrome may stay in the DOM: `>> visible=true` counts only what is shown */
async function expectHidden(frame: Frame, selectors: string[]) {
  for (const s of selectors) await expect(frame.locator(s), s).toHaveCount(0)
}

async function expectSpansFrame(frame: Frame, selector: string) {
  const { area, page } = await frame.evaluate((s) => {
    const el = document.querySelector(s)
    return {
      area: el?.getBoundingClientRect().width ?? 0,
      page: document.documentElement.clientWidth,
    }
  }, selector)
  expect(area).toBeGreaterThanOrEqual(page * 0.9)
}

test('docs: pages only, read-only, no AI', async ({ page }) => {
  test.skip(!built('docs'), 'no dist-web/docs build: npm run build:web -- --module docs')
  const frame = await openFrame(page, `open=${encodeURIComponent('/fixtures/simple.docx')}`)
  const editor = frame.locator('.ProseMirror').first()
  await expect(editor).toBeVisible({ timeout: 30_000 })
  await expect(editor).toHaveAttribute('contenteditable', 'false')
  await expect(frame.locator('html')).toHaveClass(/uw-pages-only/)
  await expectHidden(frame, [
    '.ribbon >> visible=true',
    '.ribbon-tabs >> visible=true',
    '.status-bar >> visible=true',
    '.ai-dock',
    '.ai-rail',
    '.uw-disc-root',
  ])
  await expectSpansFrame(frame, '.editor-area')
})

test('sheets: the grid and its sheet tabs only, no AI', async ({ page }) => {
  test.skip(!built('sheets'), 'no dist-web/sheets build: npm run build:web -- --module sheets')
  const dir = resolve(repoRoot, 'web/e2e/.results/fixtures')
  mkdirSync(dir, { recursive: true })
  writeFileSync(resolve(dir, 'Edit.xlsx'), await buildEditFixture())
  const frame = await openFrame(
    page,
    `module=sheets&open=${encodeURIComponent('/fixtures/Edit.xlsx')}`,
  )
  await expect(frame.locator('canvas[id^="univer-sheet-main-canvas"]').first()).toBeVisible({
    timeout: 60_000,
  })
  await expect(frame.locator('html')).toHaveClass(/uw-pages-only/)
  await expectHidden(frame, [
    '.excel-header >> visible=true',
    '.ribbon-tabs >> visible=true',
    '.status-bar >> visible=true',
    "[data-u-comp='formula-bar'] >> visible=true",
    '.copilot',
    '.uw-disc-root',
  ])
  await expectSpansFrame(frame, '.workbook-area')
})

test('slides: the slide alone in Reading view, no AI', async ({ page }) => {
  test.skip(!built('slides'), 'no dist-web/slides build: npm run build:web -- --module slides')
  const frame = await openFrame(
    page,
    `module=slides&open=${encodeURIComponent('/fixtures/sample.pptx')}`,
  )
  await expect(frame.locator('.reading-view')).toBeVisible({ timeout: 30_000 })
  await expect(frame.locator('html')).toHaveClass(/uw-pages-only/)
  await expectHidden(frame, [
    '.ribbon >> visible=true',
    '.ribbon-tabs >> visible=true',
    '.status-bar >> visible=true',
    '.ai-dock',
    '.ai-rail',
    '.slide-list >> visible=true',
  ])
  await expectSpansFrame(frame, '.workspace')
})
