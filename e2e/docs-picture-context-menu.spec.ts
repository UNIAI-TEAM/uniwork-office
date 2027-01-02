/**
 * Right-clicking a picture opens Word's picture menu (clipboard, picture,
 * wrap / arrange, link, comment), not the text menu with Font / Paragraph /
 * Synonyms / Translate and the table block on top.
 */
import { test, expect } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { buildDocx } from '../packages/docx-engine/tests/helpers/build-docx'
import { launchShell, closeAndSaveVideo, waitForPageWithUrl } from './helpers'

/** a floating picture that has its paragraph to itself */
const FLOATING =
  '<w:p><w:r><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="2" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">' +
  '<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH>' +
  '<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>' +
  '<wp:extent cx="1143000" cy="762000"/><wp:wrapTopAndBottom/><wp:docPr id="2" name="Picture 2"/>' +
  '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
  '<pic:pic><pic:nvPicPr><pic:cNvPr id="2" name="Picture 2"/><pic:cNvPicPr/></pic:nvPicPr>' +
  '<pic:blipFill><a:blip r:embed="rId10"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
  '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1143000" cy="762000"/></a:xfrm>' +
  '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>' +
  '</a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>'

// A floating drawing supports stacking. A picture in a line of text, alone in its
// paragraph or beside words, supports Wrap Text / Change Picture but not stacking.
for (const { kind, file, arrange } of [
  {
    kind: 'picture alone in its line',
    file: '../fixtures/generated/kitchen-sink.docx',
    arrange: false,
  },
  {
    kind: 'picture beside text',
    file: '../packages/docx-engine/tests/fixtures/truths/anchor-align-origin/probe.docx',
    arrange: false,
  },
  { kind: 'floating picture', file: null, arrange: true },
]) {
  test(`${kind} context menu lists only its Word picture commands`, async () => {
    test.setTimeout(120_000)
    const openFile = file ? resolve(__dirname, file) : test.info().outputPath('floating.docx')
    if (!file) await writeFile(openFile, await buildDocx({ bodyXml: FLOATING, withImage: true }))
    const launched = await launchShell({
      onboardingSeen: true,
      videoDir: 'docs-picture-context-menu',
      openFile,
    })
    const { app } = launched
    try {
      const page = await waitForPageWithUrl(app, '://docs/')
      await page.waitForFunction(
        () => Boolean((window as unknown as { __aidocs?: { editor?: unknown } }).__aidocs?.editor),
        undefined,
        { timeout: 30_000 },
      )
      const img = page
        .locator('.doc-page[contenteditable="true"] img:not(.ProseMirror-separator)')
        .first()
      await img.scrollIntoViewIfNeeded()
      await expect(img).toBeVisible()
      const box = (await img.boundingBox())!
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' })
      const menu = page.locator('.ctx-menu')
      await menu.waitFor({ timeout: 15_000 })
      await page.screenshot({ path: test.info().outputPath('picture-menu.png') })
      // Change Picture is required alongside the original commands. Assert the
      // entire ordered menu and its sources, so no text/table command can leak in.
      await expect(menu.locator('.ctx-label')).toHaveText([
        'Cut',
        'Copy',
        'Paste',
        'View Image',
        'Save Image As…',
        'Change Picture',
        'Format Picture…',
        'Wrap Text',
        ...(arrange ? ['Arrange'] : []),
        'Hyperlink…',
        'New Comment',
      ])
      if (!arrange) expect(await menu.locator('.ctx-label').count()).toBeLessThanOrEqual(10)
      await menu.getByRole('button', { name: 'Change Picture' }).hover()
      await expect(menu.locator('.ctx-submenu .ctx-label')).toHaveText([
        'From a File…',
        'From Icons…',
        'From Clipboard…',
      ])
      await menu.getByRole('button', { name: 'Format Picture…' }).click()
      await expect(page.locator('.picture-format-pane')).toBeVisible()
    } finally {
      await closeAndSaveVideo(launched)
    }
  })
}
