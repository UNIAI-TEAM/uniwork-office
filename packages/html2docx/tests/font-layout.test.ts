import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Document, Packer, Paragraph } from 'docx'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { convertHtmlToDocx, runFont } from '../src'
import { launchChrome, PlaywrightDriver } from '../src/drivers/playwright'
import { createRenderContext } from '../src/generate/render-context'
import { makeNodeRuns, makeRuns } from '../src/generate/word-utils'

describe('ordinary text in authored font families', () => {
  it.each([
    ['Microsoft YaHei', 'Arial'],
    ['Malgun Gothic', 'Arial'],
    ['Yu Gothic', 'Arial'],
    ['SimSun', 'Times New Roman'],
    ['Batang', 'Times New Roman'],
    ['Yu Mincho', 'Times New Roman'],
  ])('keeps proportional Latin slots for %s', (family, latin) => {
    expect(runFont(family, false, 'Quarterly plan')).toEqual({
      ascii: latin,
      hAnsi: latin,
      cs: latin,
      eastAsia: family,
    })
  })

  it('keeps ordinary serif, sans and monospace mappings', () => {
    expect(runFont('Arial', false, 'Meeting notes')).toBe('Arial')
    expect(runFont('Georgia', false, 'Meeting notes')).toBe('Times New Roman')
    expect(runFont('Yu Gothic', true, 'const total = 12')).toBe('Consolas')
  })

  it('writes matching font slots on text, page fields and border spacers', async () => {
    const context = createRenderContext({})
    const text = { text: 'Quarterly plan', fontFamily: 'Yu Gothic', sizePx: 16, bold: true }
    const field = { text: '1', pageNumberField: 'current', fontFamily: 'Yu Gothic', sizePx: 16 }
    const runs = makeNodeRuns(context, { runs: [text], style: { borderLeftSpacePx: 40 } })
    const document = new Document({
      sections: [
        { children: [new Paragraph({ children: [...runs, ...makeRuns(context, [field])] })] },
      ],
    })
    const zip = await JSZip.loadAsync(await Packer.toBuffer(document))
    const xml = await zip.file('word/document.xml')!.async('string')
    const fonts = xml.match(/<w:rFonts\b[^>]*\/>/g) ?? []
    expect(fonts).toHaveLength(3)
    for (const font of fonts) {
      expect(font).toContain('w:ascii="Arial"')
      expect(font).toContain('w:hAnsi="Arial"')
      expect(font).toContain('w:cs="Arial"')
      expect(font).toContain('w:eastAsia="Yu Gothic"')
    }
    expect(xml).toContain('Quarterly plan')
    expect(xml).toContain('PAGE')
    expect(xml).toContain('\u00a0'.repeat(4))
    expect(xml).toContain('<w:b/>')
    expect(xml).toContain('<w:sz w:val="24"/>')
  })

  it('exports a local English report through the browser conversion path', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'html2docx-font-layout-'))
    const input = join(dir, 'quarterly-plan.html')
    await writeFile(
      input,
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
      @page { size: A4; margin: 24mm; }
      body { font: 16px "Yu Gothic", sans-serif; }
      table { border-collapse: collapse; width: 480px; }
      td, th { border: 1px solid #555; padding: 8px; }
      .summary { font-family: SimSun, serif; }
    </style></head><body><h1>Quarterly plan</h1><p class="summary">Meeting on Friday.</p>
      <table><tr><th>Team</th><th>Schedule</th></tr><tr><td>Operations</td><td>Ten oclock</td></tr></table>
    </body></html>`,
    )
    const browser = await launchChrome()
    try {
      const driver = await PlaywrightDriver.create(browser, {
        width: 794,
        height: 1123,
        deviceScaleFactor: 2,
      })
      try {
        const result = await convertHtmlToDocx({ url: pathToFileURL(input).href }, driver)
        const output = join(dir, 'quarterly-plan.docx')
        await writeFile(output, result.docx)
        const zip = await JSZip.loadAsync(result.docx)
        const xml = await zip.file('word/document.xml')!.async('string')
        expect(xml).toContain('Quarterly plan')
        expect(xml).toContain('Meeting on Friday.')
        expect(xml).toContain('Operations')
        expect(xml).toContain('<w:tbl>')
        expect(xml).toMatch(/<w:rFonts[^>]*w:ascii="Arial"[^>]*w:eastAsia="Yu Gothic"/)
        expect(xml).toMatch(/<w:rFonts[^>]*w:ascii="Times New Roman"[^>]*w:eastAsia="SimSun"/)
        console.log('Ordinary HTML/DOCX export:', output)
      } finally {
        await driver.close()
      }
      expect(browser.contexts()).toHaveLength(0)
    } finally {
      await browser.close()
    }
  })
})
