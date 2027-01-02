// Real Electron main/preload, sandbox and production editor, with a deterministic
// in-process document service. No live account, browser redirect or user data.
/* global document, window, getComputedStyle -- the page.evaluate callbacks run in the page */
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { _electron as electron } from 'playwright'
const dir = resolve(process.env.UNINOTE_SMOKE_INPUT || 'apps/shell/out')
const cache = resolve(process.env.UNINOTE_SMOKE_TMP || 'node_modules/.cache/uninote-smoke')
await mkdir(cache, { recursive: true })
const run = await mkdtemp(join(cache, 'run-'))
await cp(join(dir, 'main/uninote'), join(run, 'main/uninote'), { recursive: true })
await cp(join(dir, 'preload/uninote.js'), join(run, 'preload/uninote.js'), { recursive: true })
await build({
  entryPoints: ['tools/uninote/smoke-main.ts'],
  outfile: join(run, 'main/start.cjs'),
  bundle: true,
  platform: 'node',
  external: ['electron'],
  plugins: [
    {
      name: 'fixture-account',
      setup(b) {
        b.onResolve({ filter: /^\.\.\/uniwork-auth$/ }, () => ({
          path: 'account',
          namespace: 'fixture',
        }))
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: `
      export const uniworkDeploymentProfile=()=>({apiOrigin:'https://mock.invalid'})
      export const uniworkSessionIdentity=()=>({accountId:'u',deploymentId:'d',deviceSessionId:'s'})
      export const authorizedRequest=fn=>fn('test')
      export const onUniworkAccountStatus=()=>()=>{}
    `,
        }))
      },
    },
  ],
})
const env = { ...process.env }
env.UNINOTE_SMOKE_RUN = run
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({
  args: ['--user-data-dir=' + join(run, 'profile'), join(run, 'main/start.cjs')],
  env,
  timeout: 25000,
})
try {
  const note = async (previous = null) => {
    const check = (p) =>
      p !== previous && !p.isClosed() && p.url().startsWith('https://uninote.invalid/')
    for (let i = 0; i < 120; i++) {
      const w = app.windows().find(check)
      if (w) return w
      await new Promise((r) => setTimeout(r, 100))
    }
    throw Error('Note window did not open')
  }
  const page = await note()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => console.error(e.message))
  const editor = page.locator('.tiptap[contenteditable=true]')
  await editor.waitFor()
  const windowHandle = await app.browserWindow(page)
  await windowHandle.evaluate((w) => w.setContentSize(1280, 820))
  await page.locator('[data-document-bar] [role=toolbar]').waitFor()
  // the desktop's own header actions reach web's bar ("Hỏi Mind" is off in this fixture)
  for (const name of ['Discussion', 'Add to favorites'])
    await page.locator('[data-document-bar]').getByRole('button', { name, exact: true }).waitFor()
  const title = page.getByRole('textbox', { name: 'Document title' })
  const measurements = []
  const measureTitle = async (width) => {
    await page.waitForFunction((w) => window.innerWidth === w, width)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForFunction(() => {
      const el = document.querySelector('textarea')
      return (
        el &&
        getComputedStyle(el).overflowY === 'hidden' &&
        el.clientHeight >= el.scrollHeight &&
        el.clientWidth >= el.scrollWidth
      )
    })
    const geometry = await title.evaluate((el) => ({
      width: window.innerWidth,
      chars: el.value.length,
      fieldWidth: el.clientWidth,
      height: el.clientHeight,
      scrollHeight: el.scrollHeight,
      overflowY: getComputedStyle(el).overflowY,
      scrollTop: el.scrollTop,
    }))
    measurements.push(geometry)
    if (process.env.UNINOTE_SMOKE_EVIDENCE)
      await writeFile(
        join(process.env.UNINOTE_SMOKE_EVIDENCE, 'title-readback.json'),
        JSON.stringify(measurements, null, 2),
      )
    return geometry.height
  }
  const shortHeight = await measureTitle(1280)
  await title.fill(
    'Kế hoạch triển khai và bàn giao tài liệu cho các nhóm trong workspace. '.repeat(4),
  )
  const longHeight = await measureTitle(1280)
  assert(longHeight > shortHeight)
  await windowHandle.evaluate((w) => w.setContentSize(480, 650))
  const narrowHeight = await measureTitle(480)
  assert(narrowHeight > shortHeight)
  await title.fill('New note')
  await windowHandle.evaluate((w) => w.setContentSize(1280, 820))
  const shortenedHeight = await measureTitle(1280)
  // A webfont can finish loading between the two measurements. The restored
  // title must fit one visible line again, with no clipped or scrollable text.
  assert(
    shortenedHeight < longHeight &&
      shortenedHeight <
        2 * (await title.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))),
  )
  await page.getByRole('button', { name: 'Details', exact: true }).click()
  await page.getByRole('dialog', { name: 'Details' }).waitFor()
  await page.getByRole('dialog', { name: 'Details' }).getByRole('button', { name: 'Close' }).click()
  await editor.click()
  assert.equal(await editor.evaluate((el) => getComputedStyle(el).outlineStyle), 'none')
  if (process.env.UNINOTE_SMOKE_EVIDENCE) {
    await page.screenshot({ path: join(process.env.UNINOTE_SMOKE_EVIDENCE, 'desktop-wide.png') })
  }
  await windowHandle.evaluate((w) => w.setContentSize(840, 650))
  await page.waitForFunction(() => {
    const bar = document.querySelector('[role=toolbar]')
    return bar && !bar.closest('[data-document-bar]')
  })
  assert.equal(page.url(), 'https://uninote.invalid/index.html')
  await title.fill('Team note')
  await page.getByRole('button', { name: 'Add icon' }).click()
  await page.getByRole('button', { name: 'Choose 📝', exact: true }).click()
  await editor.click()
  await page.keyboard.press('Control+b')
  await page.keyboard.type('Bold note')
  await page.keyboard.press('Control+b')
  await page.keyboard.press('Control+s')
  await page.waitForFunction(
    () =>
      globalThis.document.querySelector('header [role=status]')?.getAttribute('aria-label') ===
      'Saved',
  )
  const stored = await app.evaluate(() => globalThis.fixture.doc)
  assert.equal(stored.icon, '📝')
  assert.equal(stored.title, 'Team note')
  assert.ok(JSON.stringify(stored.content).includes('"type":"bold"'))
  await page.locator('input[type=file]').setInputFiles({
    name: 'mark.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2CcAAAAASUVORK5CYII=',
      'base64',
    ),
  })
  await page.locator('.tiptap img[src^="blob:"]').waitFor()
  await page.waitForFunction(
    () =>
      globalThis.document.querySelector('header [role=status]')?.getAttribute('aria-label') ===
      'Saved',
  )
  for (let i = 0; i < 60; i++) {
    if (
      JSON.stringify(await app.evaluate(() => globalThis.fixture.doc.content)).includes(
        'asset://01J8X4A0000000000000000001',
      )
    )
      break
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.ok(
    JSON.stringify(await app.evaluate(() => globalThis.fixture.doc.content)).includes(
      'asset://01J8X4A0000000000000000001',
    ),
    'Image not saved: ' +
      (await page.locator('article').innerText()) +
      '; uploaded bytes=' +
      (await app.evaluate(() => globalThis.fixture.bytes.byteLength)),
  )
  await Promise.all([
    page.waitForEvent('close'),
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w !== globalThis.host)
        .close(),
    ),
  ])
  assert.ok(await app.evaluate(() => globalThis.fixture.open()))
  const reopened = await note(page)
  await reopened.getByRole('button', { name: 'Change icon' }).waitFor()
  await reopened.locator('.tiptap strong').filter({ hasText: 'Bold note' }).waitFor()
  await reopened.locator('.tiptap img[src^="blob:"]').waitFor()
  await reopened.locator('.tiptap').click()
  await reopened.keyboard.press('Control+End')
  await reopened.keyboard.press('Enter')
  await reopened.keyboard.type('@Lan', { delay: 50 })
  await reopened.getByText('Lan Nguyen', { exact: true }).first().waitFor()
  await reopened.keyboard.press('Escape')
  await app.evaluate(() => {
    globalThis.fixture.mode = 'offline'
  })
  await reopened.getByRole('textbox', { name: 'Document title' }).fill('Local draft')
  await reopened.keyboard.press('Control+s')
  await reopened.locator('[role=status]').getByRole('button').waitFor()
  await app.evaluate(() => {
    globalThis.fixture.mode = 'conflict'
  })
  await reopened.keyboard.press('Control+s')
  const conflict = reopened.getByRole('dialog', { name: 'Someone else just saved' })
  await conflict.waitFor()
  assert.equal(await reopened.locator('h1').textContent(), 'Local draft')
  assert.equal(await app.evaluate(() => globalThis.fixture.doc.title), 'Team note')
  await app.evaluate(() => {
    const fixture = globalThis.fixture
    fixture.mode = 'edit'
    fixture.doc = {
      ...fixture.doc,
      title: 'Server note',
      revision: String(BigInt(fixture.doc.revision) + 1n),
    }
  })
  await conflict.getByRole('button', { name: /Keep my copy/ }).click()
  await conflict.getByText('The newest server copy').waitFor()
  assert.match(await conflict.innerText(), /Server note/)
  assert.equal(await app.evaluate(() => globalThis.fixture.doc.title), 'Server note')
  await conflict.getByRole('button', { name: 'Save my copy on this one' }).click()
  await reopened.locator('header [aria-label="Saved"]').waitFor()
  assert.equal(await app.evaluate(() => globalThis.fixture.doc.title), 'Local draft')
  for (const mode of ['view', 'locked']) {
    await app.evaluate(async ({ BrowserWindow }, mode) => {
      BrowserWindow.getAllWindows()
        .find((w) => w !== globalThis.host)
        .destroy()
      globalThis.fixture.mode = mode
      await globalThis.fixture.open()
    }, mode)
    const next = await note()
    await next.locator('.tiptap[contenteditable=false]').waitFor()
    // web's strip says why
    if (mode === 'view') await next.getByText('not edit it', { exact: false }).first().waitFor()
    else
      await next
        .getByTestId('edit-lock-banner-status')
        .filter({ hasText: 'read' })
        .waitFor({ state: 'attached' })
    assert.equal(await next.locator('.tiptap[contenteditable=true]').count(), 0)
  }
  console.log(
    'Native UniNote: create, edit rich text, upload/reopen image, mention lookup, failed save, stale revision, view-only and foreign lock passed.',
  )
} catch (error) {
  console.error(error)
  for (const w of app.windows().filter((w) => w.url().startsWith('https://uninote.invalid/'))) {
    console.error(
      'Note at failure:',
      await w
        .locator('article')
        .innerText({ timeout: 1500 })
        .catch(() => w.url()),
    )
  }
  throw error
} finally {
  // An assertion can leave a dirty synthetic note. Never block test teardown on
  // its native discard dialog; normal window close is exercised above.
  await app
    .evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy()
    })
    .catch(() => {})
  await app.close()
}
