// UNI-2922: a right-click on a Docs page in the web frame opens only the app menu. The desktop
// leaves the event alone so its main process gets the spelling data and cancels the native menu;
// the web frame has no main process, so the renderer cancels the browser's menu itself. Shift keeps
// the browser's menu (its spellcheck, extensions) and opens no app menu; Shift+F10 still opens the
// app menu at the caret.
import { test, expect, type Frame, type Page } from '@playwright/test'
import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(__dirname, '../..')
const docsRoot = resolve(repoRoot, 'dist-web', 'docs')
const built =
  existsSync(docsRoot) &&
  readdirSync(docsRoot).some((v) => existsSync(resolve(docsRoot, v, 'manifest.json')))
test.skip(!built, 'dist-web/docs is not built (npm run build:web)')

const TEXT = '第一段'

async function openDoc(page: Page): Promise<Frame> {
  await page.goto(`/test-host/?open=${encodeURIComponent('/fixtures/simple.docx')}&lang=en`)
  const ed = (await (await page.waitForSelector('#frame')).contentFrame())!
  await ed
    .locator('.ProseMirror')
    .first()
    .getByText(TEXT, { exact: false })
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
  // window bubble listener: runs after React's root handlers, so it sees their verdict
  await ed.evaluate(() => {
    const w = window as unknown as { __ctx: boolean[] }
    w.__ctx = []
    window.addEventListener('contextmenu', (e) => w.__ctx.push(e.defaultPrevented))
  })
  return ed
}

const verdicts = (ed: Frame): Promise<boolean[]> =>
  ed.evaluate(() => (window as unknown as { __ctx: boolean[] }).__ctx)

test('docs-web: a page right-click opens only the app menu', async ({ page }) => {
  const ed = await openDoc(page)
  await ed.getByText(TEXT, { exact: false }).first().click({ button: 'right' })
  await expect(ed.locator('.ctx-menu')).toBeVisible()
  expect(await verdicts(ed)).toEqual([true])
})

test('docs-web: Shift+right-click keeps the browser menu and opens no app menu', async ({
  page,
}) => {
  const ed = await openDoc(page)
  await ed
    .getByText(TEXT, { exact: false })
    .first()
    .click({ button: 'right', modifiers: ['Shift'] })
  expect(await verdicts(ed)).toEqual([false])
  await page.waitForTimeout(500)
  await expect(ed.locator('.ctx-menu')).toHaveCount(0)
})

async function openKeyboardMenu(page: Page, ed: Frame) {
  await page.keyboard.press('Shift+F10')
  // Chromium turns Shift+F10 into a contextmenu at the caret's center (button -1, no
  // modifiers), but not on macOS; there, send a pointerless event to the caret's element.
  // Either way the menu is re-anchored on the caret's bottom-left.
  if ((await verdicts(ed)).length === 0)
    await ed.evaluate(() => {
      const at = window.getSelection()?.anchorNode?.parentElement ?? document.body
      at.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    })
  const menu = ed.locator('.ctx-menu')
  await expect(menu).toBeVisible()
  expect(await verdicts(ed)).toEqual([true])
}

async function expectMenuAtCaret(page: Page, ed: Frame) {
  // the menu's top-left corner sits at the caret's bottom-left (the editor's own measure of the
  // selection head), not at Chromium's caret-center point
  const caret = await ed.evaluate(() => {
    type View = {
      state: { selection: { head: number } }
      coordsAtPos(pos: number): { left: number; bottom: number }
    }
    const pm = document.querySelector('.ProseMirror') as unknown as { editor: { view: View } }
    const view = pm.editor.view
    const c = view.coordsAtPos(view.state.selection.head)
    return { x: c.left, y: c.bottom }
  })
  // boundingBox() is in page coordinates, the caret in the frame's: add the frame's offset
  const frame = (await page.locator('#frame').boundingBox())!
  const box = (await ed.locator('.ctx-menu').boundingBox())!
  expect(caret.y).toBeGreaterThan(0)
  expect(Math.abs(box.x - frame.x - caret.x)).toBeLessThanOrEqual(3)
  expect(Math.abs(box.y - frame.y - caret.y)).toBeLessThanOrEqual(3)
}

test('docs-web: Shift+F10 opens the app menu at the caret', async ({ page }) => {
  const ed = await openDoc(page)
  await ed.getByText(TEXT, { exact: false }).first().click()
  await openKeyboardMenu(page, ed)
  await expectMenuAtCaret(page, ed)
})

test('docs-web: the keyboard menu follows a new caret even before selectionchange', async ({
  page,
}) => {
  const ed = await openDoc(page)
  // A pointer can move the native caret before ProseMirror sees the queued notification.
  const pending = await ed.evaluateHandle(() => {
    const controller = new AbortController()
    document.addEventListener('selectionchange', (e) => e.stopImmediatePropagation(), {
      capture: true,
      signal: controller.signal,
    })
    return controller
  })
  await ed.getByText(TEXT, { exact: false }).first().click()
  await openKeyboardMenu(page, ed)
  await pending.evaluate((controller) => {
    controller.abort()
    document.dispatchEvent(new Event('selectionchange'))
  })
  await expectMenuAtCaret(page, ed)

  // The centered page moves inside the host; the same open menu must follow it.
  const viewport = page.viewportSize()!
  await page.setViewportSize({ ...viewport, width: viewport.width - 52 })
  await ed.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())))
  await expectMenuAtCaret(page, ed)
})
