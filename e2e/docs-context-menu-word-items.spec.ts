/**
 * Word context-menu and Review-tab parity: right-clicking a hyperlink offers
 * Edit / Open / Copy / Remove Hyperlink instead of the generic "Hyperlink…",
 * Copy puts the address on the clipboard, Remove keeps the text; Review >
 * Comments has Delete ▾ / Previous / Next that walk the comment anchors and
 * light the thread up in the pane.
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { generateTocFieldXml } from '../packages/docx-engine/src/generate'
import { buildDocx, TINY_PNG_BASE64 } from '../packages/docx-engine/tests/helpers/build-docx'
import { parseDocx } from '../packages/docx-engine/src'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

const POLL = { timeout: 15_000, intervals: [250, 500, 1000] }

/** viewport rect of the first occurrence of `word` in the document body */
const wordRect = (page: Page, word: string) =>
  page.evaluate((w) => {
    const root = document.querySelector('.doc-page')
    if (!root) return null
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const idx = node.textContent?.indexOf(w) ?? -1
      if (idx === -1) continue
      const range = document.createRange()
      range.setStart(node, idx)
      range.setEnd(node, idx + w.length)
      const r = range.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
    return null
  }, word)

const selectedText = (page: Page) => page.evaluate(() => window.getSelection()?.toString() ?? '')

/** select the first occurrence of `word` through the editor (a mouse double-click's word rules vary per platform) */
const selectWord = (page: Page, word: string) =>
  page.evaluate((w) => {
    const ed = (window as unknown as { __aidocs: { editor: any } }).__aidocs.editor
    let hit: { from: number; to: number } | null = null
    ed.state.doc.descendants((node: any, pos: number) => {
      if (hit || !node.isText) return
      const idx = (node.text as string).indexOf(w)
      if (idx !== -1) hit = { from: pos + idx, to: pos + idx + w.length }
    })
    if (hit) ed.chain().focus().setTextSelection(hit).run()
    return hit
  }, word)

const menuLabels = (page: Page) =>
  page.locator('.ctx-menu .ctx-label').evaluateAll((els) => els.map((el) => el.textContent))

test('Undo restores a deleted picture comment in the saved Word file', async () => {
  const info = test.info()
  const path = info.outputPath('comment.docx')
  await writeFile(path, await buildDocx({ bodyXml: '<w:p><w:r><w:t>Draft</w:t></w:r></w:p>' }))
  const launched = await launchShell({
    openFile: path,
    onboardingSeen: true,
    videoDir: 'comment-history',
  })
  try {
    const page = await waitForPageWithUrl(launched.app, '://docs/')
    await expect(page.locator('.doc-page').first()).toContainText('Draft')
    await page.locator('.ribbon-tab', { hasText: 'Review' }).click()
    expect(await selectWord(page, 'Draft')).not.toBeNull()
    await page.locator('.rb-big', { hasText: 'New Comment' }).click()
    const composer = page.locator('.comment-compose')
    const text = composer.locator('textarea')
    await text.fill('See the figure')
    await text.evaluate((el, png) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
      const data = new DataTransfer()
      data.items.add(new File([bytes], 'figure.png', { type: 'image/png' }))
      el.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
      )
    }, TINY_PNG_BASE64)
    await expect(composer.locator('.comment-image-preview img')).toBeVisible()
    await composer.locator('.comment-compose-actions .primary').click()
    const card = page.locator('.comment-thread')
    await expect(card).toContainText('See the figure')
    expect(await selectWord(page, 'Draft')).not.toBeNull()
    await page.locator('button[data-tip="Delete the comment at the cursor"]').click()
    await page.locator('.layout-menu button', { hasText: /^Delete$/ }).click()
    await expect(card).toHaveCount(0)
    await page.locator('.doc-page').first().click()
    await page.keyboard.press('ControlOrMeta+z')
    await expect(card.locator('img.comment-image')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+s')
    await expect(async () => {
      const saved = await parseDocx(await readFile(path))
      expect(saved.comments).toHaveLength(1)
      expect(saved.comments[0]).toMatchObject({
        text: 'See the figure',
        image: { mime: 'image/png', base64: TINY_PNG_BASE64 },
      })
    }).toPass(POLL)
  } finally {
    await closeAndSaveVideo(launched, 'comment-history')
  }
})

test('Update Table from the context menu saves the current headings', async () => {
  const info = test.info()
  const path = info.outputPath('contents.docx')
  const toc = generateTocFieldXml([{ level: 1, text: 'Previous title', pageNo: 1 }]).join('')
  const heading =
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Current title</w:t></w:r></w:p>'
  await writeFile(path, await buildDocx({ bodyXml: toc + heading }))
  const launched = await launchShell({ openFile: path, onboardingSeen: true, videoDir: 'toc-menu' })
  try {
    const page = await waitForPageWithUrl(launched.app, '://docs/')
    const line = page.locator('.doc-page .doc-toc-line').first()
    await expect(line).toContainText('Previous title')
    await line.click({ button: 'right' })
    await page
      .locator('.ctx-menu')
      .getByRole('button', { name: 'Update Table', exact: true })
      .click()
    await expect(line).toContainText('Current title')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(async () => {
      const zip = await JSZip.loadAsync(await readFile(path))
      const xml = await zip.file('word/document.xml')!.async('string')
      expect(xml).not.toContain('Previous title')
      expect(xml.match(/Current title/g)).toHaveLength(2)
    }).toPass({ timeout: 15_000 })
  } finally {
    await closeAndSaveVideo(launched, 'toc-menu')
  }
})

test('hyperlink context menu items and Review comment navigation', async () => {
  test.setTimeout(150_000)
  const launched = await launchShell({ onboardingSeen: true, videoDir: 'ctx-word-items' })
  const { app, page } = launched
  try {
    await page.locator('.quick-card').first().click()
    const editor = await waitForPageWithUrl(app, '://docs/')
    const docPage = editor.locator('.doc-page[contenteditable="true"]')
    await docPage.waitFor()
    await docPage.click()
    await editor.keyboard.type('Visit example now. Then alpha and beta end.', { delay: 15 })
    await expect
      .poll(() => editor.evaluate(() => document.querySelector('.doc-page')?.textContent), POLL)
      .toContain('beta end.')

    // ---- link: select "example", ⌘K, address, Enter ----
    const example = (await wordRect(editor, 'example'))!
    expect(await selectWord(editor, 'example')).not.toBeNull()
    await expect.poll(() => selectedText(editor), POLL).toBe('example')
    await editor.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
    const modal = editor.locator('.modal')
    await modal.waitFor()
    const url = 'https://example.com/e2e-link'
    await modal.locator('input').nth(1).fill(url)
    await modal.locator('input').nth(1).press('Enter')
    await expect(editor.locator('.doc-page a.doc-link')).toHaveCount(1)
    await expect(editor.locator('.doc-page a.doc-link')).toHaveText('example')

    // ---- right-click on the link: Word's four items replace "Hyperlink…" ----
    await editor.mouse.click(example.x, example.y, { button: 'right' })
    const menu = editor.locator('.ctx-menu')
    await menu.waitFor()
    const labels = await menuLabels(editor)
    expect(labels).toEqual(
      expect.arrayContaining([
        'Edit Hyperlink…',
        'Open Hyperlink',
        'Copy Hyperlink',
        'Remove Hyperlink',
      ]),
    )
    expect(labels).not.toContain('Hyperlink…')
    await menu.locator('.ctx-item', { hasText: 'Copy Hyperlink' }).click()
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), POLL).toBe(url)

    await editor.mouse.click(example.x, example.y, { button: 'right' })
    await menu.waitFor()
    await menu.locator('.ctx-item', { hasText: 'Remove Hyperlink' }).click()
    await expect(editor.locator('.doc-page a.doc-link')).toHaveCount(0)
    await expect(docPage).toContainText('Visit example now.')

    // off a link the generic item is back
    const now = (await wordRect(editor, 'now'))!
    await editor.mouse.click(now.x, now.y, { button: 'right' })
    await menu.waitFor()
    expect(await menuLabels(editor)).toContain('Hyperlink…')
    await editor.keyboard.press('Escape')

    // ---- two comments on "alpha" and "beta" ----
    await editor.locator('.ribbon-tab', { hasText: 'Review' }).click()
    const newComment = editor.locator('.rb-big', { hasText: 'New Comment' })
    const compose = editor.locator('.comment-compose')
    for (const [word, text] of [
      ['alpha', 'first note'],
      ['beta', 'second note'],
    ] as const) {
      expect(await selectWord(editor, word)).not.toBeNull()
      await expect.poll(() => selectedText(editor), POLL).toBe(word)
      await newComment.click()
      await compose.locator('textarea').fill(text)
      await compose.locator('.comment-compose-actions .primary').click()
      await expect(editor.locator('.comment-thread')).toHaveCount(word === 'alpha' ? 1 : 2)
    }

    // ---- Previous / Next walk the anchors and focus the pane card ----
    const next = editor.locator('button[data-tip="Go to the next comment"]')
    const prev = editor.locator('button[data-tip="Go to the previous comment"]')
    await editor.evaluate(() =>
      (
        window as unknown as { __aidocs: { editor: any } }
      ).__aidocs.editor.commands.setTextSelection(1),
    )
    await next.click()
    await expect.poll(() => selectedText(editor), POLL).toBe('alpha')
    await expect(editor.locator('.comment-card.active')).toContainText('first note')
    await next.click()
    await expect.poll(() => selectedText(editor), POLL).toBe('beta')
    await expect(editor.locator('.comment-card.active')).toContainText('second note')
    await prev.click()
    await expect.poll(() => selectedText(editor), POLL).toBe('alpha')

    // ---- Delete ▾: the thread at the caret, then all ----
    const deleteSplit = editor.locator('button[data-tip="Delete the comment at the cursor"]')
    await deleteSplit.click()
    await editor.locator('.layout-menu button', { hasText: /^Delete$/ }).click()
    await expect(editor.locator('.comment-thread')).toHaveCount(1)
    await expect(editor.locator('.comment-thread')).toContainText('second note')
    await deleteSplit.click()
    await editor
      .locator('.layout-menu button', { hasText: 'Delete All Comments in Document' })
      .click()
    await expect(editor.locator('.comment-thread')).toHaveCount(0)
    await expect(editor.locator('.doc-page .doc-comment')).toHaveCount(0)
    await editor.screenshot({ path: test.info().outputPath('after.png') })
  } finally {
    await closeAndSaveVideo(launched, 'ctx-word-items')
  }
})
