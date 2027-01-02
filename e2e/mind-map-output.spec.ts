import { test, expect } from '@playwright/test'
import { writeFile, readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { buildBlankDocx } from '../packages/docx-engine/src/blank'
import { oneChunk } from '../packages/ai-provider/tests/fixtures/uniwork-fake'
import {
  launchShell,
  openFixtureFromPicker,
  waitForPageWithUrl,
  closeAndSaveVideo,
} from './helpers'
import { startUniworkAiStub, uniworkAiEnv } from './fixtures/uniwork-ai-ready'
import { signIn } from './fixtures/uniwork-signin-steps'

for (const module of ['docs', 'markdown'] as const) {
  test(`${module}: switch mind map layout, export SVG and insert it in the saved file`, async () => {
    const info = test.info()
    const docs = module === 'docs'
    const path = info.outputPath(docs ? 'plan.docx' : 'plan.md')
    await writeFile(path, docs ? await buildBlankDocx() : '# Plan\n')
    let turn = 0
    const root = { label: 'Plan', children: [{ label: 'Draft' }, { label: 'Publish' }] }
    const stub = await startUniworkAiStub(() =>
      turn++ === 0
        ? oneChunk('', { toolCalls: [{ id: 'map1', name: 'generate_mindmap', args: { root } }] })
        : oneChunk('Ready'),
    )
    const launched = await launchShell({
      onboardingSeen: true,
      videoDir: 'mindmap',
      env: uniworkAiEnv(stub),
    })
    try {
      await signIn(launched, stub, {
        inMemoryStore: true,
        deliver: (url) =>
          launched.app.evaluate(({ app }, callback) => {
            app.emit('open-url', { preventDefault() {} }, callback)
          }, url),
      })
      await openFixtureFromPicker(launched, path)
      const page = await waitForPageWithUrl(launched.app, `://${module}/`)
      const input = page.locator('.ai-composer textarea')
      if (!(await input.isVisible())) {
        const rail = page.locator('.ai-rail:visible, .copilot-rail:visible')
        if (await rail.count()) await rail.first().click()
      }
      await page.locator('.ai-uniwork-disclosure-ack').click()
      await input.fill('Make a mind map')
      await input.press('Enter')
      const card = page.locator('.ai-mindmap')
      await expect(card).toContainText('Publish')
      await card.getByRole('button', { name: 'Switch layout' }).click()
      await expect(card.getByRole('button', { name: 'Switch layout' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      const svgPath = info.outputPath('mindmap.svg')
      await launched.app.evaluate(
        ({ webContents }, { module, svgPath }) => {
          const editor = webContents
            .getAllWebContents()
            .find((w) => w.getURL().includes(`://${module}/`))
          if (!editor) throw new Error('Editor did not open')
          editor.session.once('will-download', (_event, item) => item.setSavePath(svgPath))
        },
        { module, svgPath },
      )
      await card.getByRole('button', { name: 'Export SVG' }).click()
      await expect.poll(() => readFile(svgPath, 'utf8').catch(() => '')).toContain('</svg>')
      const svg = await readFile(svgPath, 'utf8')
      expect(
        await page.evaluate(
          (raw) => new DOMParser().parseFromString(raw, 'image/svg+xml').documentElement.localName,
          svg,
        ),
      ).toBe('svg')
      expect(svg).toContain('Publish')
      if (docs) {
        await card.getByRole('button', { name: 'Insert into document' }).click()
        // in the line of text, among the editor's own zero-size images
        await expect(page.locator('.doc-page img.doc-inline-img')).toBeVisible()
        await launched.app.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().includes('://docs/'))!
            .send('menu:command', 'save'),
        )
        await expect(async () => {
          const zip = await JSZip.loadAsync(await readFile(path))
          const media = zip.file(/^word\/media\/.*\.png$/i)
          expect(media).toHaveLength(1)
          const data = await media[0]!.async('nodebuffer')
          expect(data.subarray(1, 4).toString()).toBe('PNG')
          expect(data.readUInt32BE(16)).toBeGreaterThan(100)
          expect(await zip.file('word/document.xml')!.async('string')).toContain('<w:drawing>')
        }).toPass({ timeout: 15000 })
      } else {
        await card
          .getByRole('button', { name: 'Insert as a Mermaid mind map', exact: true })
          .click()
        await page.locator('.ribbon-tabs .qa-btn').first().click()
        await expect.poll(() => readFile(path, 'utf8')).toContain('  Plan\n    Draft\n    Publish')
        expect(await readFile(path, 'utf8')).toContain('```mermaid')
      }
    } finally {
      await closeAndSaveVideo(launched, 'mindmap')
      await stub.close()
    }
  })
}
