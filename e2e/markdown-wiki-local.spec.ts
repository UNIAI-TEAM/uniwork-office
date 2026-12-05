import { test, expect } from '@playwright/test'
import type { Editor } from '@tiptap/core'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

const rendererUrl = process.env.MARKDOWN_RENDERER_URL
const editorUrl = rendererUrl ?? '://markdown/'
const rawHtml = '<div data-keep="yes">\n  <b>Verbatim HTML</b> <!-- keep -->\n</div>'

test('markdown: local wiki suggestions, note creation, navigation and save preserve source', async () => {
  test.setTimeout(150_000)
  const info = test.info()
  const vault = info.outputPath('vault')
  await mkdir(vault, { recursive: true })
  const indexPath = join(vault, 'Index.md')
  await writeFile(indexPath, `# Index\n\nSee [[Alpha#Details|Friendly]].\n\n${rawHtml}\n\nNotes:\n`)
  await writeFile(join(vault, 'Alpha.md'), '# Alpha\n\n## Details\n\nLinked note body.\n')
  const launched = await launchShell({
    onboardingSeen: true,
    settings: { lang: 'en', defaultSaveDir: vault },
    videoDir: 'markdown-wiki-local',
    openFile: indexPath,
    env: rendererUrl ? { MARKDOWN_RENDERER_URL: rendererUrl } : {},
  })
  try {
    const page = await waitForPageWithUrl(launched.app, editorUrl)
    const editor = page.locator('.doc-editor')
    await expect(editor.locator('h1')).toHaveText('Index')
    const focusEnd = async () => {
      await editor.evaluate((el) =>
        (el as HTMLElement & { editor: Editor }).editor.commands.focus('end'),
      )
      await expect(editor).toBeFocused()
      await expect
        .poll(() =>
          editor.evaluate((el) => {
            const tiptap = (el as HTMLElement & { editor: Editor }).editor
            return tiptap.state.selection.from === tiptap.state.doc.content.size - 1
          }),
        )
        .toBe(true)
    }
    await focusEnd()
    const aliasParts = editor.locator('[data-wiki-target="[[Alpha#Details|Friendly]]"]')
    const alias = aliasParts
      .filter({ hasText: 'Friendly' })
      .filter({ hasNot: page.locator('.wiki-alias-hidden') })
    await expect(alias).toHaveClass(/wiki-link-resolved/)
    await expect(editor.locator('.wiki-alias-hidden')).toHaveCount(2)
    await editor.evaluate((el) => {
      const tiptap = (el as HTMLElement & { editor: Editor }).editor
      let at = -1
      tiptap.state.doc.descendants((node, pos) => {
        if (node.isText && node.text!.includes('[[Alpha#Details|Friendly]]'))
          at = pos + node.text!.indexOf('Friendly')
      })
      tiptap.commands.setTextSelection(at)
    })
    await expect(editor.locator('.wiki-alias-hidden')).toHaveCount(0)
    await focusEnd()
    await page.keyboard.type(' [[Alpha')
    await page.screenshot({ path: info.outputPath('wiki-suggestion.png') })
    await page.locator('.wiki-suggest-item[title="Alpha.md"]').click()
    await page.keyboard.type(' [[Missing#Nothing')
    await expect(page.locator('.wiki-suggest .slash-empty')).toBeVisible()
    const paragraphCount = await editor.locator('p').count()
    await page.keyboard.press('Enter')
    await expect(editor.locator('p')).toHaveCount(paragraphCount + 1)
    await page.keyboard.type(' [[NewNote')
    await page.locator('.wiki-suggest-item[title="NewNote"]').click()
    // The completed link is inserted only after the note has been created on disk.
    await expect(editor).toContainText('[[NewNote]]')
    expect(await readFile(join(vault, 'NewNote.md'), 'utf8')).toBe('')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => readFile(indexPath, 'utf8')).toContain('[[NewNote]]')
    const saved = await readFile(indexPath, 'utf8')
    expect(saved).toContain('[[Alpha#Details|Friendly]]')
    expect(saved).toContain(rawHtml)
    await page.screenshot({ path: info.outputPath('wiki-saved.png') })

    const opened = launched.app.waitForEvent('window')
    await alias.click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] })
    const target = await opened
    await expect(target.locator('.doc-editor h1')).toHaveText('Alpha')
    await expect(target.locator('.doc-editor h2')).toHaveText('Details')
    await expect
      .poll(() =>
        target.locator('.doc-editor').evaluate((el) => {
          const tiptap = (el as HTMLElement & { editor: Editor }).editor
          return tiptap.state.selection.$head.parent.textContent
        }),
      )
      .toBe('Details')
    await target.screenshot({ path: info.outputPath('wiki-target.png') })
  } finally {
    await closeAndSaveVideo(launched, 'markdown-wiki-local')
  }
})
