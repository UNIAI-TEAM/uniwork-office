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

test('docs-web: Shift+F10 opens the app menu at the caret', async ({ page }) => {
  const ed = await openDoc(page)
  await ed.getByText(TEXT, { exact: false }).first().click()
  await page.keyboard.press('Shift+F10')
  // Blink turns Shift+F10 into a pointerless contextmenu everywhere but macOS; there, send the
  // event it would (no pointer: 0,0), with Shift still reported as held
  if ((await verdicts(ed)).length === 0)
    await ed.evaluate(() => {
      const at = window.getSelection()?.anchorNode?.parentElement ?? document.body
      at.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, shiftKey: true }),
      )
    })
  await expect(ed.locator('.ctx-menu')).toBeVisible()
  expect(await verdicts(ed)).toEqual([true])
})
