// GO-B4 / UNI-1014: the PDF module on the web, production build (`npm run build:web -- --module pdf`)
// served under its own CSP header in the protocol test host (/test-host/?module=pdf).
//   1. edit round trip: highlight + note + ink -> fill form -> save (bytes reach the host, %PDF-,
//      /Annots, etag advances) -> stale-etag conflict dialog -> overwrite -> reopen shows the
//      annotations -> rotate + delete page -> import pages (file.pick) -> Save As -> print
//   2. view-only (readonly=1: no save grant): edit UI disabled, no save path, print works
//   3. fixtures render with zero CSP violations: text, scanned (JPEG + ICC), embedded fonts,
//      form, encrypted (password prompt)
//   4. screenshots of the main states, light + dark, vi + en -> docs/web-modules/screenshots/pdf/
// Every test fails on a console error, page error or securitypolicyviolation in any frame.
// Run: npx playwright test -c web/e2e pdf-web
import { test, expect, type APIRequestContext, type Frame, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib'

const repoRoot = resolve(__dirname, '../..')
const SHOTS = resolve(repoRoot, 'docs/web-modules/screenshots/pdf')

const built = (): boolean => {
  const root = resolve(repoRoot, 'dist-web/pdf')
  return (
    existsSync(root) && readdirSync(root).some((v) => existsSync(resolve(root, v, 'manifest.json')))
  )
}

interface Problems {
  console: string[]
  page: string[]
}

async function watch(page: Page): Promise<Problems> {
  const p: Problems = { console: [], page: [] }
  page.on('console', (m) => {
    if (m.type() === 'error') p.console.push(`${m.text()} @ ${m.location().url}`)
  })
  page.on('pageerror', (e) => p.page.push(`${e.message}\n${e.stack ?? ''}`))
  await page.addInitScript(() => {
    const list: string[] = []
    ;(window as unknown as { __cspViolations: string[] }).__cspViolations = list
    document.addEventListener('securitypolicyviolation', (e) =>
      list.push(`${e.violatedDirective} blocked ${e.blockedURI} @ ${e.sourceFile}:${e.lineNumber}`),
    )
  })
  return p
}

async function noProblems(page: Page, frame: Frame, p: Problems): Promise<void> {
  const csp = [
    ...(await page.evaluate(
      () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
    )),
    ...(await frame.evaluate(
      () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
    )),
  ]
  expect(csp, 'CSP violations').toEqual([])
  expect(p.page, 'page errors').toEqual([])
  expect(p.console, 'console errors').toEqual([])
}

interface OpenOptions {
  fixture?: string
  lang?: string
  theme?: 'light' | 'dark'
  readonly?: boolean
  pick?: boolean
  /** UniWork AI (the frame's only AI) and its cloud tools */
  uniwork?: boolean
  /** the host grants `desktopOpen` and records the frame's `app.open` requests */
  desktopOpen?: boolean
}

async function openPdf(page: Page, o: OpenOptions = {}): Promise<Frame> {
  const q = new URLSearchParams({
    module: 'pdf',
    open: `/fixtures/${o.fixture ?? 'pdf-form.pdf'}`,
    lang: o.lang ?? 'en',
    theme: o.theme ?? 'light',
    ...(o.readonly ? { readonly: '1' } : {}),
    ...(o.pick ? { pick: '1' } : {}),
    ...(o.uniwork ? { uniwork: '1' } : {}),
    ...(o.desktopOpen ? { desktopopen: '1' } : {}),
  })
  await page.goto(`/test-host/?${q}`)
  await expect(page.locator('#status')).toHaveText(/^initialised/, { timeout: 30_000 })
  const frame = (await (await page.waitForSelector('#frame')).contentFrame())!
  // the bridge answers the print dialog: no system dialog in headless runs, count instead
  await frame.waitForFunction(() => document.querySelector('.ribbon-tab, .pdf-pwd-dialog') !== null)
  await frame.evaluate(() => {
    const w = window as unknown as { __printed: number }
    w.__printed = 0
    window.print = () => {
      w.__printed++
      window.dispatchEvent(new Event('afterprint'))
    }
  })
  return frame
}

async function waitRendered(frame: Frame): Promise<void> {
  await frame.waitForSelector('.pdf-page canvas', { timeout: 30_000 })
  await frame.waitForFunction(() => {
    const c = document.querySelector('.pdf-page canvas') as HTMLCanvasElement | null
    return !!c && c.width > 0
  })
}

const host = <T>(page: Page, fn: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(
    ([name, a]) =>
      (window as unknown as { __host: Record<string, (...x: unknown[]) => unknown> }).__host[
        name as string
      ](...(a as unknown[])),
    [fn, args] as const,
  ) as Promise<T>

interface Saved {
  fileId: string
  name: string
  versionId: string
  etag: string
  bytes: number[]
}

const lastSaved = (page: Page) => host<Saved | null>(page, 'lastSaved')
const files = (page: Page) =>
  host<Array<{ fileId: string; name: string; versionId: string; etag: string; size: number }>>(
    page,
    'files',
  )

async function savedPdf(page: Page): Promise<{ saved: Saved; doc: PDFDocument; text: string }> {
  const saved = (await lastSaved(page))!
  const bytes = Uint8Array.from(saved.bytes)
  return {
    saved,
    doc: await PDFDocument.load(bytes),
    text: Buffer.from(bytes).toString('latin1'),
  }
}

function annotSubtypes(doc: PDFDocument, pageIndex: number): string[] {
  const annots = doc.getPage(pageIndex).node.lookupMaybe(PDFName.of('Annots'), PDFArray)
  if (!annots) return []
  return annots
    .asArray()
    .map((_, i) => annots.lookup(i, PDFDict).lookup(PDFName.of('Subtype'), PDFName).decodeText())
}

const tab = (frame: Frame, label: string) =>
  frame.locator('.ribbon-tab', { hasText: label }).first().click()
const ribbonButton = (frame: Frame, label: string) =>
  frame.locator('.ribbon-body button', { hasText: label }).first()

/** select a text-layer run (the renderer reads window.getSelection), then mark it */
async function selectText(frame: Frame, text: string): Promise<void> {
  // one poll does find + select: the text layer is rebuilt after every save / reload
  await frame.waitForFunction((t) => {
    const span = [...document.querySelectorAll('.textLayer span')].find((s) =>
      s.textContent?.includes(t),
    )
    if (!span) return false
    const range = document.createRange()
    range.selectNodeContents(span)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    return true
  }, text)
}

async function pageBox(frame: Frame, index = 0) {
  const box = await frame.locator('.pdf-page').nth(index).boundingBox()
  expect(box).not.toBeNull()
  return box!
}

/** frame coordinates -> page coordinates (the frame sits below the host status line) */
async function frameOffset(page: Page) {
  return (await page.locator('#frame').boundingBox())!
}

async function clickSave(frame: Frame): Promise<void> {
  // the first quick-access button is Save in every UI language
  await frame.locator('.qa-btn').first().click()
}

/** mark the first page's text layer, so waitRedrawn can tell when a save replaced it */
const markTextLayer = (frame: Frame): Promise<void> =>
  frame.evaluate(() => {
    document.querySelector<HTMLElement>('.textLayer')!.dataset.beforeSave = ''
  })

async function waitRedrawn(frame: Frame): Promise<void> {
  await expect(frame.locator('.textLayer[data-before-save]')).toHaveCount(0)
  await expect(frame.locator('.textLayer span').first()).toBeAttached()
}

async function waitVersion(page: Page, versionId: string): Promise<void> {
  await expect
    .poll(async () => (await lastSaved(page))?.versionId, { timeout: 30_000 })
    .toBe(versionId)
}

test.describe('pdf module on the web', () => {
  test.skip(!built(), 'no dist-web/pdf build: npm run build:web -- --module pdf')

  test('form widgets leave the surrounding page text selectable', async ({ page }) => {
    const problems = await watch(page)
    const frame = await openPdf(page, { fixture: 'pdf-form.pdf' })
    const field = frame.locator('input.pdf-form-input[title="name"]')
    await field.click()
    await expect(field).toBeFocused()

    const line = frame.locator('.textLayer span', { hasText: 'The quick brown fox' }).first()
    await line.scrollIntoViewIfNeeded()
    const bounds = await line.evaluate((span) => {
      const text = span.firstChild!
      const words = 'quick brown fox'
      const start = text.textContent!.indexOf(words)
      const range = document.createRange()
      range.setStart(text, start)
      range.setEnd(text, start + words.length)
      const box = range.getBoundingClientRect()
      return { left: box.left, right: box.right, y: box.top + box.height / 2 }
    })
    const off = await frameOffset(page)
    const y = off.y + bounds.y
    await page.mouse.move(off.x + bounds.left + 0.1, y)
    await page.mouse.down()
    await page.mouse.move(off.x + bounds.right - 0.1, y, { steps: 12 })
    await page.mouse.up()
    expect(await frame.evaluate(() => window.getSelection()?.toString())).toBe('quick brown fox')
    await noProblems(page, frame, problems)
  })

  test('text selected around a save is still selected when the page is drawn again', async ({
    page,
  }) => {
    const problems = await watch(page)
    const frame = await openPdf(page, { pick: true })
    await waitRendered(frame)
    await selectText(frame, 'Highlight this sentence')
    await frame.locator('button.rb-highlight-main').click()

    await selectText(frame, 'quick brown fox')
    const selected = () => frame.evaluate(() => window.getSelection()!.toString())
    const before = await selected()
    expect(before).toContain('quick brown fox')
    await markTextLayer(frame)
    await clickSave(frame)
    await waitVersion(page, 'v2')
    await waitRedrawn(frame)
    expect(await selected()).toBe(before)

    // the kept selection can be marked: there is something to save again
    await frame.locator('.ribbon-body button', { hasText: 'Underline' }).first().click()
    await clickSave(frame)
    await waitVersion(page, 'v3')
    await noProblems(page, frame, problems)
  })

  test('edit round trip: annotate, fill, save, conflict, reopen, page ops, Save As, print', async ({
    page,
  }) => {
    const problems = await watch(page)
    const frame = await openPdf(page, { pick: true })
    await waitRendered(frame)
    const fileId = (await files(page))[0]!.fileId
    expect((await files(page))[0]!.versionId).toBe('v1')

    // highlight
    await selectText(frame, 'Highlight this sentence')
    await frame.locator('button.rb-highlight-main').click()

    // note: Annotate > Note, click the page, type, OK
    await tab(frame, 'Annotate')
    await ribbonButton(frame, 'Note').click()
    const off = await frameOffset(page)
    const pb = await pageBox(frame)
    await page.mouse.click(off.x + pb.x + pb.width * 0.7, off.y + pb.y + 420)
    await frame.locator('.pdf-note-draft-box textarea').fill('Web note from the frame')
    await frame.locator('.pdf-note-draft-actions .primary').click()

    // ink: Annotate > Draw, drag over the page
    await ribbonButton(frame, 'Draw').click()
    const x0 = off.x + pb.x + pb.width * 0.2
    // inside the viewport: at fit-width zoom the page is taller than the window
    const y0 = off.y + pb.y + 560
    await page.mouse.move(x0, y0)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) await page.mouse.move(x0 + i * 15, y0 + (i % 2 ? 20 : -20))
    await page.mouse.up()
    await ribbonButton(frame, 'Draw').click() // tool off

    // fill the form
    await frame.locator('input.pdf-form-input[title="name"]').fill('Nguyễn Văn Web')
    await frame.locator('input.pdf-form-checkbox[title="agree"]').check()

    // dirty reaches the host
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { __host: { events: Array<{ type: string; payload: unknown }> } }
            ).__host.events
              .filter((e) => e.type === 'dirty')
              .at(-1)?.payload,
        ),
      )
      .toEqual({ dirty: true })

    // save -> bytes reach the host, etag advances
    await markTextLayer(frame)
    await clickSave(frame)
    await waitVersion(page, 'v2')
    {
      const { saved, doc, text } = await savedPdf(page)
      expect(saved.fileId).toBe(fileId)
      expect(saved.etag).toBe(`"${fileId}-v2"`)
      expect(text.startsWith('%PDF-')).toBe(true)
      expect(text).toContain('/Annots')
      const subtypes = annotSubtypes(doc, 0)
      expect(subtypes).toEqual(expect.arrayContaining(['Highlight', 'Text', 'Ink']))
      expect(doc.getForm().getTextField('name').getText()).toBe('Nguyễn Văn Web')
      expect(doc.getForm().getCheckBox('agree').isChecked()).toBe(true)
    }
    await expect(frame.locator('.tb-save-pending')).toHaveCount(0)
    await waitRedrawn(frame)

    // stale etag: someone else saved meanwhile -> conflict dialog -> Overwrite
    await host(page, 'bumpRemote', fileId) // v3 on the "server"
    await tab(frame, 'Home') // focusing a form field switched to Fill Form
    await selectText(frame, 'quick brown fox')
    await frame.locator('.ribbon-body button', { hasText: 'Underline' }).first().click()
    await clickSave(frame)
    const conflict = frame.locator('[data-pdf-web="conflict"]')
    await expect(conflict).toBeVisible()
    await expect(conflict).toContainText('changed elsewhere')
    await conflict.locator('[data-choice="overwrite"]').click()
    // Overwrite… opens its confirmation in the same dialog
    await conflict.locator('[data-choice="go"]').click()
    await waitVersion(page, 'v4')
    expect(annotSubtypes((await savedPdf(page)).doc, 0)).toContain('Underline')
    expect(
      await page.evaluate(() =>
        (
          window as unknown as {
            __host: { events: Array<{ type: string; payload: { error?: { code?: string } } }> }
          }
        ).__host.events
          .filter((e) => e.type === 'error')
          .map((e) => e.payload.error?.code),
      ),
    ).toContain('conflict')

    // reopen the saved head version (host `open`): the annotations come back from the file
    await reopenHead(page, fileId)
    await expect(
      frame.locator('.pdf-note-card', { hasText: 'Web note from the frame' }),
    ).toBeVisible({
      timeout: 30_000,
    })
    await expect(frame.locator('input.pdf-form-input[title="name"]')).toHaveValue('Nguyễn Văn Web')

    // rotate page 1, delete page 3 (Pages tab), save
    await tab(frame, 'Pages')
    await ribbonButton(frame, 'Rotate right').click()
    await frame.locator('.pdf-thumb').nth(2).click()
    await ribbonButton(frame, 'Delete page').click()
    await clickSave(frame)
    await waitVersion(page, 'v5')
    {
      const { doc } = await savedPdf(page)
      expect(doc.getPageCount()).toBe(2)
      expect(doc.getPage(0).getRotation().angle % 360).not.toBe(0)
    }

    // import pages: the host picker (file.pick purpose insert) hands over another PDF
    const extra = await host<{ fileId: string }>(page, 'addFile', '/fixtures/sample.pdf')
    await host(page, 'queuePick', extra.fileId)
    await ribbonButton(frame, 'Import pages').click()
    await expect
      .poll(
        async () =>
          (await lastSaved(page))?.fileId === fileId && (await lastSaved(page))?.versionId,
        {
          timeout: 30_000,
        },
      )
      .toBe('v6')
    expect((await savedPdf(page)).doc.getPageCount()).toBe(3)
    // Save As (host request): a new file, the original untouched and still open
    const before = (await files(page)).find((f) => f.fileId === fileId)!
    const asResult = await host<{ ok: boolean; file?: { name: string; fileId: string } }>(
      page,
      'request',
      'saveAs',
      { name: 'Form copy' },
    )
    expect(asResult).toMatchObject({ ok: true, file: { name: 'Form copy.pdf' } })
    const after = (await files(page)).find((f) => f.fileId === fileId)!
    expect(after.versionId).toBe(before.versionId)
    expect((await files(page)).some((f) => f.name === 'Form copy.pdf')).toBe(true)

    // print (host request): the viewer's print dialog -> window.print in the frame
    expect(await host(page, 'request', 'print', { mode: 'dialog' })).toEqual({ printed: true })
    await frame.locator('.modal.dlg .btn-primary', { hasText: 'Print' }).click()
    await expect
      .poll(() => frame.evaluate(() => (window as unknown as { __printed: number }).__printed), {
        timeout: 30_000,
      })
      .toBe(1)

    await noProblems(page, frame, problems)
  })

  test('view-only (no save grant): edit UI disabled, nothing can be saved, print works', async ({
    page,
  }) => {
    const problems = await watch(page)
    const frame = await openPdf(page, { readonly: true })
    await waitRendered(frame)
    // the host header owns the view-only notice: the ribbon row carries no second one
    await expect(frame.locator('.tb-readonly')).toHaveCount(0)
    await expect(frame.locator('.tb-save-pending, .tb-save-ok, .tb-save-error')).toHaveCount(0)
    await expect(frame.locator('button.rb-highlight-main')).toBeDisabled()
    await expect(frame.locator('.ribbon-tab', { hasText: 'Fill Form' })).toHaveCount(0)
    await expect(frame.locator('input.pdf-form-input[title="name"]')).toBeDisabled()
    await tab(frame, 'Pages')
    await expect(ribbonButton(frame, 'Delete page')).toBeDisabled()
    await frame.locator('.pdf-page').first().click()
    await page.keyboard.press('Control+s')
    // the host's own save request is refused as well
    const res = await host<{ ok: boolean }>(page, 'request', 'save', { reason: 'user' })
    expect(res.ok).toBe(false)
    expect(await lastSaved(page)).toBeNull()
    expect(await host(page, 'request', 'print', { mode: 'dialog' })).toEqual({ printed: true })
    await frame.locator('.modal.dlg .btn-primary', { hasText: 'Print' }).click()
    await expect
      .poll(() => frame.evaluate(() => (window as unknown as { __printed: number }).__printed))
      .toBe(1)
    await noProblems(page, frame, problems)
  })

  test('phone width: the tab row stays on one line and scrolls', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    const problems = await watch(page)
    const frame = await openPdf(page, { lang: 'vi' })
    await waitRendered(frame)
    const row = await frame.evaluate(() => {
      const tabs = [
        ...document.querySelectorAll('.ribbon-tab-scroll > .ribbon-tab'),
      ] as HTMLElement[]
      const strip = document.querySelector('.ribbon-tab-scroll') as HTMLElement
      return {
        tops: [...new Set(tabs.map((t) => Math.round(t.getBoundingClientRect().top)))],
        heights: tabs.map((t) => Math.round(t.getBoundingClientRect().height)),
        scrolls: strip.scrollWidth > strip.clientWidth,
        overflowX: getComputedStyle(strip).overflowX,
      }
    })
    // every tab shares one top (no second line) and none is taller than one 44 px touch target
    expect(row.tops).toHaveLength(1)
    expect(Math.max(...row.heights)).toBeLessThanOrEqual(44)
    expect(row.scrolls).toBe(true)
    expect(row.overflowX).toBe('auto')
    await noProblems(page, frame, problems)
  })

  test('vi ribbon with the AI panel open: the clipped band shows an overflow cue', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1176, height: 800 })
    const problems = await watch(page)
    const frame = await openPdf(page, { lang: 'vi', uniwork: true })
    await waitRendered(frame)
    const band = await frame.evaluate(() => {
      const b = document.querySelector('[data-ribbon-body]') as HTMLElement
      return { clipped: b.scrollWidth > b.clientWidth + 1 }
    })
    expect(band.clipped, 'the vi Home band is wider than the frame with the AI panel open').toBe(
      true,
    )
    await expect(frame.locator('.ribbon')).toHaveAttribute('data-ribbon-overflow', 'end')
    await expect(frame.locator('.ribbon-overflow-cue[data-edge="end"]')).toBeVisible()
    await noProblems(page, frame, problems)
  })

  test('Sign dialog: the primary button is the brand blue, not black', async ({ page }) => {
    const problems = await watch(page)
    const frame = await openPdf(page)
    await waitRendered(frame)
    await tab(frame, 'Annotate')
    await ribbonButton(frame, 'Sign').click()
    const confirm = frame.locator('.modal.dlg .btn-primary').first()
    await expect(confirm).toBeVisible()
    const bg = await confirm.evaluate((el) => getComputedStyle(el).backgroundColor)
    // --color-dialog-primary (light): #0a52e6
    expect(bg).toBe('rgb(10, 82, 230)')
    await noProblems(page, frame, problems)
  })

  for (const fixture of ['sample.pdf', 'pdf-scanned.pdf', 'pdf-fonts.pdf', 'pdf-form.pdf']) {
    test(`renders ${fixture} with zero CSP violations`, async ({ page }) => {
      const problems = await watch(page)
      const frame = await openPdf(page, { fixture })
      await waitRendered(frame)
      // give pdf.js time to fetch fonts / CMaps / wasm codecs for every visible page
      await frame.waitForTimeout(1500)
      await noProblems(page, frame, problems)
    })
  }

  test('encrypted PDF: password prompt, then it renders (read-only)', async ({ page }) => {
    const problems = await watch(page)
    const frame = await openPdf(page, { fixture: 'pdf-encrypted.pdf' })
    const dialog = frame.locator('.pdf-pwd-dialog')
    await expect(dialog).toBeVisible({ timeout: 30_000 })
    await dialog.locator('input').fill('wrong')
    await dialog.locator('.btn-primary').click()
    await expect(frame.locator('#pdf-pwd-error')).toBeVisible()
    await dialog.locator('input').fill('secret')
    await dialog.locator('.btn-primary').click()
    await waitRendered(frame)
    // pdf-lib cannot write encrypted files: the desktop's encrypted read-only mode applies
    await expect(frame.locator('.tb-readonly')).toBeVisible()
    await noProblems(page, frame, problems)
  })

  test('screenshots: light + dark, vi + en', async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true })
    const problems = await watch(page)
    for (const lang of ['en', 'vi']) {
      for (const theme of ['light', 'dark'] as const) {
        const tag = `${lang}-${theme}`
        let frame = await openPdf(page, { lang, theme, pick: true })
        await waitRendered(frame)
        await frame.waitForTimeout(500)
        await page.screenshot({ path: resolve(SHOTS, `main-${tag}.png`) })

        // conflict dialog
        const fileId = (await files(page))[0]!.fileId
        await host(page, 'bumpRemote', fileId)
        await frame.locator('input.pdf-form-input[title="name"]').fill('Web')
        await clickSave(frame)
        await expect(frame.locator('[data-pdf-web="conflict"]')).toBeVisible()
        await page.screenshot({ path: resolve(SHOTS, `conflict-${tag}.png`) })
        await frame.locator('[data-choice="cancel"]').click()

        // view-only
        frame = await openPdf(page, { lang, theme, readonly: true })
        await waitRendered(frame)
        await frame.waitForTimeout(500)
        await page.screenshot({ path: resolve(SHOTS, `view-only-${tag}.png`) })

        // password prompt
        frame = await openPdf(page, { lang, theme, fixture: 'pdf-encrypted.pdf' })
        await expect(frame.locator('.pdf-pwd-dialog')).toBeVisible({ timeout: 30_000 })
        await page.screenshot({ path: resolve(SHOTS, `password-${tag}.png`) })
        await noProblems(page, frame, problems)
      }
    }
  })

  // UNI-1232 F-1 / F-2: Home > Insert text drew nothing on the web because the build shipped WOFF2
  // twins of the Liberation faces (no cmap the core can read) -> "No installed font can draw this
  // text". The dialog also opened with the focus on the body, so typing went nowhere. This runs in a
  // browser without system fonts that matter: only the bundled faces can answer canDrawText.
  for (const text of ['Hello', 'Xin chào']) {
    test(`Insert text draws "${text}": dialog takes the typing, text is placed and saved`, async ({
      page,
    }) => {
      const problems = await watch(page)
      const frame = await openPdf(page)
      await waitRendered(frame)
      await frame
        .locator('.rb-big', { hasText: /^Insert text$/ })
        .first()
        .click()
      // typing right after the dialog opens must land in the textarea (no click into it first)
      await expect(frame.locator('.pdf-static-text-dialog textarea')).toBeFocused()
      await page.keyboard.type(text)
      await expect(frame.locator('.pdf-static-text-dialog textarea')).toHaveValue(text)
      await frame.locator('.pdf-static-text-dialog .btn-primary').click()
      // accepted: the dialog closes (a refusal keeps it open and toasts "No installed font ...")
      await expect(frame.locator('.pdf-static-text-dialog textarea')).toHaveCount(0)
      await expect(frame.getByText('No installed font')).toHaveCount(0)
      const off = await frameOffset(page)
      const pb = await pageBox(frame)
      await page.mouse.click(off.x + pb.x + pb.width * 0.4, off.y + pb.y + 300)
      // (the pointer ghost of the pending insert shows the same text until the mouse leaves the page)
      await expect(
        frame.locator('.pdf-textinsert-preview', { hasText: text }).first(),
      ).toBeVisible()
      await clickSave(frame)
      await waitVersion(page, 'v2')
      // the text went into the saved file with an embedded font (bundled Liberation)
      const { text: raw } = await savedPdf(page)
      expect(raw).toContain('/FontFile2')
      await noProblems(page, frame, problems)
    })
  }
})

// UNI-1984 PDF-SAVE-NOOP: a Save with nothing new to write commits nothing. A second Save pressed while
// the first is still writing is queued by the frame and must not re-send what the first one wrote
// (the duplicate version carried the same edit again).
test.describe('pdf module on the web: a second Save commits nothing', () => {
  test.skip(!built(), 'no dist-web/pdf build: npm run build:web -- --module pdf')

  async function insertHello(page: Page, frame: Frame): Promise<void> {
    await frame
      .locator('.rb-big', { hasText: /^Insert text$/ })
      .first()
      .click()
    await expect(frame.locator('.pdf-static-text-dialog textarea')).toBeFocused()
    await page.keyboard.type('Hello')
    await frame.locator('.pdf-static-text-dialog .btn-primary').click()
    await expect(frame.locator('.pdf-static-text-dialog textarea')).toHaveCount(0)
    const off = await frameOffset(page)
    const pb = await pageBox(frame)
    await page.mouse.click(off.x + pb.x + pb.width * 0.4, off.y + pb.y + 300)
    await expect(
      frame.locator('.pdf-textinsert-preview', { hasText: 'Hello' }).first(),
    ).toBeVisible()
  }

  /** the fake AI route answers one edit_text on the first text line of the open page */
  async function fakeAi(
    request: APIRequestContext,
    control: Record<string, unknown> | null,
  ): Promise<void> {
    const res = control
      ? await request.post('/__fake-ai/control', { data: control })
      : await request.post('/__fake-ai/reset')
    expect(res.ok()).toBe(true)
  }

  async function aiEditFirstLine(request: APIRequestContext, frame: Frame): Promise<void> {
    const line = await frame.evaluate(
      () =>
        [...document.querySelectorAll('.textLayer span')]
          .map((x) => x.textContent ?? '')
          .find((t) => t.trim().length > 6) ?? '',
    )
    expect(line).not.toBe('')
    await fakeAi(request, {
      toolCalls: [
        { name: 'edit_text', input: { page: 1, old_text: line, new_text: 'Edited by AI' } },
      ],
    })
    const box = frame.locator('.ai-input-box textarea').first()
    await expect(box).toBeVisible({ timeout: 30_000 })
    // UniWork AI asks once per document before the first question (S8)
    await frame.locator('.ai-uniwork-disclosure-ack').click()
    await box.fill('replace the first line')
    await box.press('Enter')
    await expect(frame.locator('.ai-msg-assistant').last()).toBeVisible({ timeout: 30_000 })
    await expect(frame.locator('.ai-msg-streaming')).toHaveCount(0, { timeout: 30_000 })
    // the edit is pending in the frame: Save is enabled
    await expect(frame.locator('.qa-btn').first()).toBeEnabled()
  }

  test('Save, wait, Save again: the second Save commits nothing', async ({ page }) => {
    const problems = await watch(page)
    const frame = await openPdf(page)
    await waitRendered(frame)
    await insertHello(page, frame)
    await clickSave(frame)
    await waitVersion(page, 'v2')
    // clean after the save: the Save button is disabled, so the second Save is the keyboard one
    await expect(frame.locator('.qa-btn').first()).toBeDisabled()
    await frame.locator('.pdf-page').first().click()
    await page.waitForTimeout(2500)
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(2500)
    expect(await host<number>(page, 'saveCalls')).toBe(1)
    expect((await lastSaved(page))?.versionId).toBe('v2')
    await noProblems(page, frame, problems)
  })

  test('second Save pressed while the first is still saving commits nothing', async ({ page }) => {
    const problems = await watch(page)
    const frame = await openPdf(page)
    await waitRendered(frame)
    await insertHello(page, frame)
    // hold the first answer so the second press lands while the write is in flight (queued)
    await host(page, 'delayNextSave', 1500)
    await clickSave(frame)
    await expect.poll(() => host<number>(page, 'saveCalls')).toBe(1)
    await page.keyboard.press('Control+s')
    await waitVersion(page, 'v2')
    // settle: the drained second Save would upload a v3 well inside this window
    await page.waitForTimeout(4000)
    expect(await host<number>(page, 'saveCalls')).toBe(1)
    expect((await lastSaved(page))?.versionId).toBe('v2')
    await noProblems(page, frame, problems)
  })

  // The window the bug lives in: the write is done (v2 stored) but the frame is still reloading the saved
  // copy, so its Save is in flight and a second Ctrl+S is queued. The reload reads the working copy through
  // pdfApi.readFileChunk (no host request), so the host holds its first chunk. The edit is an AI edit_text, i.e.
  // a pending textEdit: an inserted text (above) never showed the duplicate, a textEdit written by the first
  // Save was sent again by the queued one (a v3 with the same edit applied twice).
  test('second Save pressed while the saved copy reloads commits nothing', async ({
    page,
    request,
  }) => {
    await fakeAi(request, null)
    const problems = await watch(page)
    const frame = await openPdf(page, { fixture: 'sample.pdf', uniwork: true })
    await waitRendered(frame)
    await aiEditFirstLine(request, frame)
    await host(page, 'holdNextReload', 2500)
    await frame.locator('.qa-btn').first().click()
    await waitVersion(page, 'v2')
    // the reload is held now: the first Save is still in flight, the Save button stays off
    await expect.poll(() => host<string>(page, 'reloadHold')).toBe('held')
    await expect(frame.locator('.qa-btn').first()).toBeDisabled()
    await page.keyboard.press('Control+s')
    // the press landed inside the window, not after it
    expect(await host<string>(page, 'reloadHold')).toBe('held')
    await expect.poll(() => host<string>(page, 'reloadHold')).toBe('released')
    // settle: the drained second Save would upload a v3 well inside this window
    await page.waitForTimeout(4000)
    expect(await host<number>(page, 'saveCalls')).toBe(1)
    expect((await lastSaved(page))?.versionId).toBe('v2')
    await fakeAi(request, null)
    await noProblems(page, frame, problems)
  })

  // a failed first Save keeps its edits pending: the Save queued behind it must still write them
  test('second Save queued behind a failed Save still writes', async ({ page }) => {
    const problems = await watch(page)
    const frame = await openPdf(page)
    await waitRendered(frame)
    await insertHello(page, frame)
    await host(page, 'delayNextSave', 1500)
    await host(page, 'failNextSave')
    await clickSave(frame)
    await expect.poll(() => host<number>(page, 'saveCalls')).toBe(1)
    await page.keyboard.press('Control+s')
    await waitVersion(page, 'v2')
    await page.waitForTimeout(1500)
    expect(await host<number>(page, 'saveCalls')).toBe(2)
    expect((await lastSaved(page))?.versionId).toBe('v2')
    await noProblems(page, frame, problems)
  })
})

// A7 / B: what the web build does not have says so (never hidden), and the zoom floor at 390 px
test.describe('pdf module on the web: use-the-app messages and narrow zoom', () => {
  test.skip(!built(), 'no dist-web/pdf build: npm run build:web -- --module pdf')

  const HINT = {
    en: 'Open in the UniWork Office app to use this feature',
    vi: 'Mở trong ứng dụng UniWork Office để dùng tính năng này',
  } as const

  for (const lang of ['en', 'vi'] as const) {
    test(`Convert to Office stays visible and explains (${lang}); no app button without the grant`, async ({
      page,
    }) => {
      const problems = await watch(page)
      const frame = await openPdf(page, { lang })
      await waitRendered(frame)
      const convert = frame.locator('.rb-big', {
        hasText: lang === 'en' ? 'PDF Converter' : 'Chuyển',
      })
      await expect(convert.first()).toBeVisible()
      await convert.first().click()
      const note = frame.locator('[data-testid="pdf-convert-app-only"]')
      await expect(note).toContainText(HINT[lang])
      // not a raw error, and no dead menu entries
      await expect(note.locator('button')).toHaveCount(0)
      expect(await host<unknown[]>(page, 'appOpens')).toEqual([])
      await noProblems(page, frame, problems)
    })
  }

  for (const lang of ['en', 'vi'] as const) {
    test(`Redact stays visible and explains (${lang}); no app button without the grant`, async ({
      page,
    }) => {
      const problems = await watch(page)
      const frame = await openPdf(page, { lang })
      await waitRendered(frame)
      await tab(frame, lang === 'en' ? 'Annotate' : 'Chú thích')
      const redact = frame.locator('.rb-big', {
        hasText: lang === 'en' ? 'Redact area' : 'Che vùng nội dung',
      })
      await expect(redact.first()).toBeVisible()
      await redact.first().click()
      const note = frame.locator('[data-testid="pdf-redact-app-only"]')
      await expect(note).toContainText(HINT[lang])
      await expect(note.locator('button')).toHaveCount(0)
      expect(await host<unknown[]>(page, 'appOpens')).toEqual([])
      await noProblems(page, frame, problems)
    })
  }

  test('Redact: Open in app sends one app.open when the host grants desktopOpen', async ({
    page,
  }) => {
    const problems = await watch(page)
    const frame = await openPdf(page, { desktopOpen: true })
    await waitRendered(frame)
    await tab(frame, 'Annotate')
    await frame.locator('.rb-big', { hasText: 'Redact area' }).first().click()
    const note = frame.locator('[data-testid="pdf-redact-app-only"]')
    await note.getByRole('button', { name: 'Open in app' }).click()
    await expect.poll(() => host<unknown[]>(page, 'appOpens')).toEqual([{ feature: 'pdf.redact' }])
    await noProblems(page, frame, problems)
  })

  test('Convert to Office: Open in app sends one app.open when the host grants desktopOpen', async ({
    page,
  }) => {
    const problems = await watch(page)
    const frame = await openPdf(page, { desktopOpen: true })
    await waitRendered(frame)
    await frame.locator('.rb-big', { hasText: 'PDF Converter' }).first().click()
    const note = frame.locator('[data-testid="pdf-convert-app-only"]')
    await expect(note).toContainText(HINT.en)
    await note.getByRole('button', { name: 'Open in app' }).click()
    await expect.poll(() => host<unknown[]>(page, 'appOpens')).toEqual([{ feature: 'pdf.convert' }])
    await noProblems(page, frame, problems)
  })

  test('a scanned document says OCR is an app feature, once, and OK dismisses it', async ({
    page,
  }) => {
    const problems = await watch(page)
    const frame = await openPdf(page, { fixture: 'pdf-scanned.pdf', desktopOpen: true })
    await waitRendered(frame)
    const toast = frame.locator('[data-testid="pdf-ocr-app-only"]')
    await expect(toast).toContainText('Text recognition (OCR) is not available here', {
      timeout: 30_000,
    })
    await expect(toast).toContainText(HINT.en)
    await toast.getByRole('button', { name: 'Open in app' }).click()
    await expect.poll(() => host<unknown[]>(page, 'appOpens')).toEqual([{ feature: 'pdf.ocr' }])
    await toast.getByRole('button', { name: 'OK' }).click()
    await expect(toast).toHaveCount(0)
    await noProblems(page, frame, problems)
  })

  test('a text document shows no OCR notice', async ({ page }) => {
    const frame = await openPdf(page, { fixture: 'sample.pdf' })
    await waitRendered(frame)
    await frame.waitForTimeout(1_500)
    await expect(frame.locator('[data-testid="pdf-ocr-app-only"]')).toHaveCount(0)
  })

  test('at 390 px the page opens at the 60 % floor, not 26 %', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    const problems = await watch(page)
    const frame = await openPdf(page, { fixture: 'sample.pdf' })
    await waitRendered(frame)
    await expect
      .poll(async () => Number(await frame.locator('.zoom-slider').inputValue()), {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(60)
    await noProblems(page, frame, problems)
  })
})

// UNI-1232 FX2 (P-N4): the 60 % floor stays, but the page must not be cut at the right edge with
// no way to tell: the narrow pane opens without the thumbnail strip (it took 150 px), the page
// sits inside the slot, and what still overflows (the strip opened by hand) pans inside the page
// area with a visible scrollbar, never as a page-level horizontal scroll.
test.describe('pdf module on the web: narrow slot', () => {
  test.skip(!built(), 'no dist-web/pdf build: npm run build:web -- --module pdf')

  test('at 390 px the 60 % page is inside the slot and any overflow pans inside the page area', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    const problems = await watch(page)
    const frame = await openPdf(page, { fixture: 'sample.pdf' })
    await waitRendered(frame)
    await expect
      .poll(async () => Number(await frame.locator('.zoom-slider').inputValue()), {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(60)
    // no thumbnail strip by default in a narrow slot
    await expect(frame.locator('.pdf-thumbs')).toHaveCount(0)
    const fit = await frame.evaluate(() => {
      const scroller = document.querySelector('.pdf-scroll') as HTMLElement
      const pageEl = document.querySelector('.pdf-page') as HTMLElement
      const box = pageEl.getBoundingClientRect()
      const area = scroller.getBoundingClientRect()
      return {
        pageRight: box.right,
        areaRight: area.right,
        pageLeft: box.left,
        areaLeft: area.left,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      }
    })
    expect(fit.pageRight).toBeLessThanOrEqual(fit.areaRight)
    expect(fit.pageLeft).toBeGreaterThanOrEqual(fit.areaLeft)
    expect(fit.docOverflow).toBeLessThanOrEqual(0)

    // the strip opened by hand narrows the page area: the page pans inside it, with a scrollbar
    await frame.locator('.ribbon-tab', { hasText: 'View' }).first().click()
    await frame.locator('.rb-big', { hasText: 'Thumbnails' }).first().click()
    await expect(frame.locator('.pdf-thumbs')).toHaveCount(1)
    const pan = await frame.evaluate(() => {
      const scroller = document.querySelector('.pdf-scroll') as HTMLElement
      const bar = getComputedStyle(scroller, '::-webkit-scrollbar')
      return {
        scrollable: scroller.scrollWidth > scroller.clientWidth,
        overflowX: getComputedStyle(scroller).overflowX,
        barHeight: bar.height,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      }
    })
    expect(pan.scrollable).toBe(true)
    expect(pan.overflowX).toMatch(/auto|scroll/)
    expect(Number.parseFloat(pan.barHeight)).toBeGreaterThanOrEqual(6)
    expect(pan.docOverflow).toBeLessThanOrEqual(0)
    await noProblems(page, frame, problems)
  })
})

/** host `open` with the head version from the host store */
async function reopenHead(page: Page, fileId: string): Promise<void> {
  const res = await page.evaluate(async (id) => {
    const h = (
      window as unknown as {
        __host: {
          lastSaved: () => { fileId: string; bytes: number[] } | null
          files: () => Array<{ fileId: string; name: string; versionId: string; etag: string }>
          request: (t: string, p: unknown) => Promise<unknown>
        }
      }
    ).__host
    const meta = h.files().find((f) => f.fileId === id)!
    const saved = h.lastSaved()!
    return h.request('open', {
      file: { fileId: meta.fileId, name: meta.name, versionId: meta.versionId, etag: meta.etag },
      source: { kind: 'bytes', data: new Uint8Array(saved.bytes).buffer },
    })
  }, fileId)
  expect(res).toMatchObject({ opened: true })
}
