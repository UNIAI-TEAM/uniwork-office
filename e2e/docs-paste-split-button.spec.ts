import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import JSZip from 'jszip'
import { PNG } from 'pngjs'
import type { Editor } from '@tiptap/core'
import { buildDocx } from '../packages/docx-engine/tests/helpers/build-docx'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

/**
 * Home ▸ Paste split button (Word parity): the icon half pastes with the
 * default mode, the label half opens Keep Source Formatting / Merge
 * Formatting / Keep Text Only, which paste the clipboard in that mode
 * through the same pipeline as Ctrl+V.
 */

interface AidocsWindow {
  __aidocs?: { editor?: unknown; save: () => Promise<boolean> }
}

const WEB_HTML =
  `<meta charset='utf-8'>` +
  `<p style="font-family: Arial, sans-serif; font-size: 14px;">web one <b>strong</b></p>`
const WEB_TEXT = 'web one strong'

async function setClipboard(page: Page, html: string, text: string) {
  await page.evaluate(
    ({ html, text }) => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          read: async () => [
            new ClipboardItem({
              'text/html': new Blob([html], { type: 'text/html' }),
              'text/plain': new Blob([text], { type: 'text/plain' }),
            }),
          ],
        },
      })
    },
    { html, text },
  )
}

test.describe('docs paste split button', () => {
  test('Picture saves a formatted range and multiline text as PNGs at their layout sizes', async () => {
    const info = test.info()
    const path = info.outputPath('clipboard.docx')
    writeFileSync(path, await buildDocx({ bodyXml: '<w:p/>' }))
    const launched = await launchShell({
      onboardingSeen: true,
      openFile: path,
      videoDir: 'docs-paste-picture',
    })
    try {
      const page = await waitForPageWithUrl(launched.app, '://docs/')
      await page.locator('.doc-page[contenteditable="true"]').first().click()
      const menu = page.getByTestId('ribbon-paste-menu')
      await setClipboard(
        page,
        '<style>.total{background:#1379b4;width:140px;height:40px}</style><table><tr><td class="total">Revenue</td></tr></table>',
        'Revenue',
      )
      await menu.click()
      await page.getByRole('menuitem', { name: 'Picture', exact: true }).click()
      const images = page.locator('.doc-page img[src^="data:image/png"]')
      await expect(images).toHaveCount(1)
      await setClipboard(page, '', 'first line\nsecond line')
      await menu.click()
      await page.getByRole('menuitem', { name: /Paste Special/ }).click()
      await page.getByRole('dialog').getByText('Picture', { exact: true }).click()
      await expect(page.getByRole('radio', { name: 'Picture' })).toBeChecked()
      await page.getByRole('button', { name: 'OK', exact: true }).click()
      await expect(images).toHaveCount(2)
      // the editor takes the focus back one frame after the picture is in
      await expect(page.locator('.doc-page[contenteditable="true"]').first()).toBeFocused()
      await page.keyboard.type('after pictures')
      expect(await page.evaluate(() => (window as unknown as AidocsWindow).__aidocs!.save())).toBe(
        true,
      )
      const zip = await JSZip.loadAsync(readFileSync(path))
      const xml = await zip.file('word/document.xml')!.async('string')
      expect(xml.match(/<w:drawing>/g)).toHaveLength(2)
      expect(xml).toContain('after pictures')
      expect(xml).not.toMatch(/<w:tbl>|Revenue|first line|second line/)
      const media = await Promise.all(
        zip
          .file(/^word\/media\/.*\.png$/i)
          .map(async (entry) => PNG.sync.read(await entry.async('nodebuffer'))),
      )
      expect(media).toHaveLength(2)
      const table = media.find((png) => png.width > 260)!
      expect(table.height).toBeGreaterThanOrEqual(80)
      let fill = 0
      for (let i = 0; i < table.data.length; i += 4) {
        if (table.data[i] === 19 && table.data[i + 1] === 121 && table.data[i + 2] === 180) fill++
      }
      expect(fill).toBeGreaterThan(8000)
      const text = media.find((png) => png !== table)!
      expect(text.height).toBeGreaterThanOrEqual(60)
      expect(xml).toContain(`cx="${Math.round(table.width / 2) * 9525}"`)
    } finally {
      await closeAndSaveVideo(launched)
    }
  })

  test('the Edit menu pastes literal Markdown with the caret style and respects focus', async () => {
    const launched = await launchShell({ onboardingSeen: true })
    const { app, page } = launched
    const text = '# Heading\n- first\n- second'
    try {
      await page.locator('.quick-card').first().click()
      const doc = await waitForPageWithUrl(app, '://docs/')
      const body = doc.locator('.doc-page[contenteditable="true"]').first()
      await body.click()
      await doc.keyboard.type('host ')
      await doc.keyboard.press('End')
      await doc.evaluate(() => {
        const ed = (window as unknown as AidocsWindow).__aidocs!.editor as Editor
        ed.commands.setMark('bold')
      })
      // Stub the test process's clipboard reader; the user's clipboard is never written.
      await app.evaluate(({ clipboard }, value) => {
        clipboard.readText = () => value
      }, text)
      const paste = () =>
        app.evaluate(({ Menu, BrowserWindow }) => {
          const item = Menu.getApplicationMenu()
            ?.items.flatMap((top) => top.submenu?.items ?? [])
            .find((candidate) => candidate.label === 'Paste and Match Style')
          if (!item) throw new Error('Missing Docs paste menu item')
          item.click(undefined, BrowserWindow.getFocusedWindow(), {})
        })
      await paste()
      await expect(body).toContainText('- second')
      expect(
        await doc.evaluate(() => {
          const ed = (window as unknown as AidocsWindow).__aidocs!.editor as Editor
          return ed
            .getJSON()
            .content?.map((n) => [
              n.type,
              n.content?.at(-1)?.text,
              n.content?.at(-1)?.marks?.map((m) => m.type),
            ])
        }),
      ).toEqual([
        ['docParagraph', '# Heading', ['bold']],
        ['docParagraph', '- first', ['bold']],
        ['docParagraph', '- second', ['bold']],
      ])
      await doc.evaluate(() => {
        const input = document.createElement('textarea')
        input.setAttribute('aria-label', 'Paste target')
        document.body.append(input)
        input.focus()
      })
      await paste()
      await expect(doc.getByRole('textbox', { name: 'Paste target' })).toHaveValue(text)
      await body.click()
      await doc.evaluate((value) => {
        const ed = (window as unknown as AidocsWindow).__aidocs!.editor as Editor
        ed.commands.clearContent()
        const data = new DataTransfer()
        data.setData('text/plain', value)
        ed.view.dom.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        )
      }, text)
      await expect(body.getByRole('heading', { name: 'Heading' })).toBeVisible()
    } finally {
      await closeAndSaveVideo(launched)
    }
  })

  test('menu modes paste the clipboard in the chosen mode', async () => {
    test.setTimeout(120_000)
    const launched = await launchShell({ onboardingSeen: true, videoDir: 'docs-paste-split' })
    const { app, page } = launched
    try {
      await expect(page.locator('.quick-card').first()).toContainText('AI Docs')
      await page.locator('.quick-card').first().click()
      const editorPage = await waitForPageWithUrl(app, '://docs/')
      await editorPage.waitForFunction(
        () => Boolean((window as unknown as AidocsWindow).__aidocs?.editor),
        undefined,
        { timeout: 30_000 },
      )
      await editorPage.locator('.doc-page').click()
      await editorPage.keyboard.type('host ', { delay: 10 })
      await setClipboard(editorPage, WEB_HTML, WEB_TEXT)

      const runs = async (): Promise<Array<{ text: string; font: string | null; bold: boolean }>> =>
        editorPage.evaluate(() => {
          const ed = (window as unknown as AidocsWindow).__aidocs!.editor! as {
            state: {
              doc: {
                descendants: (
                  cb: (node: {
                    isText: boolean
                    text?: string
                    marks: Array<{ type: { name: string }; attrs: Record<string, unknown> }>
                  }) => boolean,
                ) => void
              }
            }
          }
          const out: Array<{ text: string; font: string | null; bold: boolean }> = []
          ed.state.doc.descendants((node) => {
            if (node.isText) {
              const style = node.marks.find((m) => m.type.name === 'docTextStyle')
              out.push({
                text: node.text ?? '',
                font: (style?.attrs.font as string | null) ?? null,
                bold: node.marks.some((m) => m.type.name === 'bold'),
              })
            }
            return true
          })
          return out
        })

      const menu = editorPage.getByTestId('ribbon-paste-menu')
      await menu.click()
      await editorPage.getByRole('menuitem', { name: 'Keep Text Only' }).click()
      await editorPage.waitForTimeout(400)
      let state = await runs()
      expect(state.some((r) => r.text.includes('web one'))).toBe(true)
      expect(state.some((r) => r.bold)).toBe(false)
      expect(state.find((r) => r.text.includes('web one'))?.font).not.toBe('Arial')

      await menu.click()
      await editorPage.getByRole('menuitem', { name: 'Keep Source Formatting' }).click()
      await editorPage.waitForTimeout(400)
      state = await runs()
      expect(state.find((r) => r.text === 'strong')?.bold).toBe(true)
      expect(state.filter((r) => r.text.includes('web one')).pop()?.font).toBe('Arial')
      await expect(editorPage.locator('[data-testid="paste-options-chip"]')).toBeVisible()
    } finally {
      await closeAndSaveVideo(launched)
    }
  })
})
