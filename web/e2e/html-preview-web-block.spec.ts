// UNI-3062: when the Mind conversation of a file has read UniWork data, its preview loads nothing
// from the web until the person allows the sites the page names. Production build
// (`npm run build:web -- --module html`) in the protocol test host, in a real browser: every
// request towards `*.outside.test` that the browser did not refuse by policy counts as one that
// left, and a local UDP port counts WebRTC's STUN packets. The first test is the control: the
// same page previewed clean does send them, so a silent run below is not a blind detector.
// Run: npx playwright test -c web/e2e html-preview-web-block
import { createSocket } from 'node:dgram'
import {
  test,
  expect,
  type BrowserContext,
  type Frame,
  type Page,
  type Request,
} from '@playwright/test'
import {
  built,
  cspViolations,
  encode,
  hostState,
  openModule,
  serveFixture,
  watch,
} from './text-modules'

test.skip(!built('html'), 'no dist-web/html build: npm run build:web -- --module html')

const site = (name: string) => `https://${name}.outside.test`

/**
 * What the frame remembers of a file whose conversation was marked
 * (apps/html/src/renderer/preview/web-block-store.ts); the test host's first file is `f1`.
 */
async function markFile(page: Page, sites: string[] = []) {
  await page.addInitScript((value) => {
    try {
      const key = 'htmlapp.webBlock:uniwork://files/f1'
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
    } catch {
      // the preview document has no storage: nothing to seed there
    }
  }, JSON.stringify({ sites }))
}

/** requests that left the browser towards the outside, by address */
function watchOutside(context: BrowserContext) {
  // per request: an address refused once is asked again after its site is allowed
  const asked = new Set<Request>()
  const ours = (url: string) => /^(https?|wss?):\/\/[^/]*outside\.test/.test(url)
  context.on('request', (r) => {
    if (ours(r.url())) asked.add(r)
  })
  context.on('requestfailed', (r) => {
    if (/csp|BLOCKED_BY_CSP/i.test(r.failure()?.errorText ?? '')) asked.delete(r)
  })
  const left = () => [...new Set([...asked].map((r) => r.url()))].sort()
  return { left, hosts: () => [...new Set(left().map((url) => new URL(url).origin))].sort() }
}

async function stunPort() {
  const socket = createSocket('udp4')
  let packets = 0
  socket.on('message', () => packets++)
  await new Promise<void>((done) => socket.bind(0, '127.0.0.1', done))
  return { port: socket.address().port, packets: () => packets, close: () => socket.close() }
}

/** a peer connection asking the local port; tells the page what happened */
const peer = (who: string, port: number) =>
  `try{const c=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${port}'}]});c.createDataChannel('d');c.createOffer().then((o)=>c.setLocalDescription(o));top.postMessage('${who} connected','*')}catch(e){top.postMessage('${who} refused','*')}`

/** images, style, font, video, audio, script; written in the source and made by a script */
const page = (port: number) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Outside</title>
<link rel="preconnect" href="${site('hint')}">
<link rel="stylesheet" href="${site('style')}/a.css">
<style>@font-face{font-family:f;src:url(${site('font')}/f.woff2)} h1{font-family:f;background:url(${site('css')}/bg.png)}</style>
</head><body>
<h1>Outside fixture</h1>
<img src="${site('picture')}/a.png" srcset="${site('picture')}/b.png 1x">
<video src="${site('video')}/v.mp4" poster="${site('poster')}/p.png" preload="auto"></video>
<audio src="${site('audio')}/a.mp3" preload="auto"></audio>
<iframe srcdoc="<script>${peer('written-frame', port).replace(/"/g, '&quot;')}</script>"></iframe>
<script src="${site('code')}/c.js"></script>
<script>
  window.__messages = []
  addEventListener('message', (e) => typeof e.data === 'string' && window.__messages.push(e.data))
  ${peer('page', port).replaceAll('top.postMessage', 'window.postMessage')}
  // names put together at run time: no button can name them
  const late = 'https://' + 'late' + '.outside.test'
  new Image().src = late + '/made.png'
  document.head.append(Object.assign(document.createElement('script'), { src: late + '/made.js' }))
  new FontFace('g', 'url(' + late + '/made.woff2)').load().catch(() => {})
  new Audio(late + '/made.mp3').load()
  fetch(late + '/fetched').catch(() => {})
  window.__popup = String(window.open(late + '/popup'))
  const child = document.createElement('iframe')
  child.srcdoc = ${JSON.stringify(`<script>${peer('made-frame', port)}</script>`).replace(/</g, '\\u003c')}
  document.body.append(child)
</script>
</body></html>
`

const PATH = '/e2e-fixtures/Outside.html'

const previewFrame = (p: Page): Frame | undefined =>
  p.frames().find((f) => f.url().includes('/preview.html'))

async function preview(p: Page): Promise<Frame> {
  await expect
    .poll(() =>
      previewFrame(p)
        ?.evaluate(() => document.title)
        .catch(() => ''),
    )
    .toBe('Outside')
  return previewFrame(p)!
}

const messages = (f: Frame) =>
  f.evaluate(() => [...((window as unknown as { __messages?: string[] }).__messages ?? [])].sort())

async function open(p: Page, source: string) {
  await serveFixture(p, PATH, encode(source), 'text/html')
  return openModule(p, 'html', { open: PATH, lang: 'vi' })
}

test('a clean conversation previews as today', async ({ page: p, context }) => {
  const outside = watchOutside(context)
  const stun = await stunPort()
  const frame = await open(p, page(stun.port))
  await preview(p)
  await expect
    .poll(() => outside.hosts())
    .toEqual(expect.arrayContaining([site('picture'), site('code'), site('late'), site('video')]))
  await expect.poll(() => stun.packets()).toBeGreaterThan(0)
  await expect(frame.locator('iframe.preview-frame')).toHaveAttribute(
    'sandbox',
    'allow-scripts allow-forms allow-popups allow-modals',
  )
  await expect(frame.locator('.web-block-note')).toHaveCount(0)
  stun.close()
})

test('a marked conversation previews without outside requests', async ({ page: p, context }) => {
  const outside = watchOutside(context)
  const popups: Page[] = []
  context.on('page', (other) => popups.push(other))
  const stun = await stunPort()
  await markFile(p)
  const frame = await open(p, page(stun.port))
  const view = await preview(p)
  // scripts stay on; WebRTC is gone, and the frames the page wrote or made never ran
  await expect.poll(() => messages(view)).toEqual(['page refused'])
  expect(await view.evaluate(() => document.querySelectorAll('iframe').length)).toBe(0)
  expect(await view.evaluate(() => (window as unknown as { __popup: string }).__popup)).toBe('null')
  await p.waitForTimeout(2_000)
  expect(outside.left()).toEqual([])
  expect(stun.packets()).toBe(0)
  expect(popups).toEqual([])
  await expect(frame.locator('iframe.preview-frame')).toHaveAttribute(
    'sandbox',
    'allow-scripts allow-modals',
  )
  const note = frame.locator('.web-block-note')
  await expect(note).toContainText('Ảnh từ web không tải trong lúc xem trước')
  await expect(note.locator('button')).toHaveText('Cho tải')
  for (const name of ['picture', 'style', 'font', 'css', 'video', 'poster', 'audio', 'code'])
    await expect(note).toContainText(site(name))
  await expect(note).not.toContainText('late.outside.test')
  stun.close()
})

test('a marked conversation keeps a page that navigates from leaving', async ({
  page: p,
  context,
}) => {
  const outside = watchOutside(context)
  // collects the CSP reports read below
  await watch(p)
  await markFile(p)
  const frame = await open(
    p,
    `<!doctype html><html><head><title>Outside</title></head><body>
<script>setTimeout(() => { location.href = '${site('navigate')}/?d=secret' }, 500)</script>
</body></html>`,
  )
  // the frame's own policy refuses the navigation
  await expect
    .poll(async () => (await cspViolations(p, frame)).filter((v) => v.startsWith('frame-src')))
    .not.toEqual([])
  await p.waitForTimeout(1_000)
  expect(outside.left()).toEqual([])
})

const NAMED = `<!doctype html><html><head><title>Outside</title></head><body>
<img src="${site('named')}/a.png">
<script src="${site('code')}/c.js"></script>
<script>new Image().src = 'https://' + 'late' + '.outside.test/made.png'</script>
</body></html>
`

test('allowing opens only the named sites, and the saved file does not change', async ({
  page: p,
  context,
}) => {
  const outside = watchOutside(context)
  await markFile(p)
  const frame = await open(p, NAMED)
  await preview(p)
  const note = frame.locator('.web-block-note')
  await expect(note).toContainText(site('named'))
  await expect(note).toContainText(site('code'))
  await p.waitForTimeout(1_000)
  expect(outside.left()).toEqual([])
  await note.locator('button', { hasText: 'Cho tải' }).click()
  await expect.poll(() => outside.hosts()).toEqual([site('code'), site('named')])
  await expect(note).toHaveCount(0)
  await p.waitForTimeout(1_000)
  expect(outside.hosts()).toEqual([site('code'), site('named')])
  await expect(frame.locator('iframe.preview-frame')).toHaveAttribute(
    'sandbox',
    'allow-scripts allow-modals',
  )

  await frame.getByRole('tab', { name: /^(Source|Mã nguồn)$/ }).click()
  await frame.locator('.cm-content').click()
  await p.keyboard.press('Control+s')
  await expect.poll(async () => (await hostState(p)).lastSaved?.versionId).toBe('v2')
  expect((await hostState(p)).lastSaved!.bytes).toEqual(Array.from(encode(NAMED)))
})

test('a new site asks again', async ({ page: p, context }) => {
  const outside = watchOutside(context)
  await markFile(p, [site('named'), site('code')])
  const frame = await open(p, NAMED)
  await preview(p)
  await expect.poll(() => outside.hosts()).toEqual([site('code'), site('named')])
  const note = frame.locator('.web-block-note')
  await expect(note).toHaveCount(0)

  // split view: the source and the preview side by side, and a new picture typed at the end
  await frame.getByRole('tab', { name: /^(Split|Chia đôi)$/ }).click()
  await frame.locator('.cm-content').click()
  await p.keyboard.press('Control+End')
  await p.keyboard.insertText(`<img src="${site('new')}/x.png">`)
  await expect(note).toContainText(site('new'))
  await expect(note).not.toContainText(site('named'))
  await p.waitForTimeout(2_000)
  expect(outside.hosts()).toEqual([site('code'), site('named')])
  await note.locator('button', { hasText: 'Cho tải' }).click()
  await expect.poll(() => outside.hosts()).toEqual([site('code'), site('named'), site('new')])
})
