// Real Electron main/preload, sandbox and production editor, with a deterministic
// in-process document service. No live account, browser redirect or user data.
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { _electron as electron } from 'playwright'
const dir = resolve('apps/shell/out')
const cache=resolve('node_modules/.cache/uninote-smoke')
await mkdir(cache, { recursive: true })
const run = await mkdtemp(join(cache,'run-'))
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
  assert.equal(page.url(), 'https://uninote.invalid/index.html')
  await page.getByRole('textbox', { name: 'Note title' }).fill('Team note')
  await editor.click()
  await page.keyboard.press('Control+b')
  await page.keyboard.type('Bold note')
  await page.keyboard.press('Control+b')
  await page.keyboard.press('Control+s')
  await page.waitForFunction(
    () => globalThis.document.querySelector('header [role=status]')?.textContent === 'Saved',
  )
  const stored = await app.evaluate(() => globalThis.fixture.doc)
  assert.equal(stored.title, 'Team note')
  assert.ok(JSON.stringify(stored.content).includes('"type":"bold"'))
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'mark.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2CcAAAAASUVORK5CYII=',
        'base64',
      ),
    })
  await page.locator('.tiptap img[src^="blob:"]').waitFor()
  await page.waitForFunction(
    () => globalThis.document.querySelector('header [role=status]')?.textContent === 'Saved',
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
  await reopened.getByRole('textbox', { name: 'Note title' }).fill('Local draft')
  await reopened.keyboard.press('Control+s')
  await reopened.getByText('Could not save. Your changes are still here.').waitFor()
  await app.evaluate(() => {
    globalThis.fixture.mode = 'conflict'
  })
  await reopened.keyboard.press('Control+s')
  await reopened.getByText('A newer version exists. Your changes are still here.').waitFor()
  assert.equal(
    await reopened.getByRole('textbox', { name: 'Note title' }).inputValue(),
    'Local draft',
  )
  assert.equal(await app.evaluate(() => globalThis.fixture.doc.title), 'Team note')
  for (const mode of ['view', 'locked']) {
    await app.evaluate(async ({ BrowserWindow }, mode) => {
      BrowserWindow.getAllWindows()
        .find((w) => w !== globalThis.host)
        .destroy()
      globalThis.fixture.mode = mode
      await globalThis.fixture.open()
    }, mode)
    const next = await note()
    await next.getByText('Read only', { exact: true }).waitFor()
    assert.equal(await next.locator('.tiptap[contenteditable=true]').count(), 0)
  }
  console.log(
    'Native UniNote: create, edit rich text, upload/reopen image, mention lookup, failed save, stale revision, view-only and foreign lock passed.',
  )
} finally {
  await app.close()
}
