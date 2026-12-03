import { dirname, join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeDocument, documentHtml, openDocument } from '../src/formats/docx'
import { exportViaApp } from '../src/formats/app-export'
import { run, tempDir, writeMinimalPdf } from './helpers'

vi.mock('../src/formats/app-export', () => ({ exportViaApp: vi.fn() }))
afterEach(() => vi.mocked(exportViaApp).mockReset())

describe('PDF HTML export bridge', () => {
  it('passes reconstructed DOCX to the existing app exporter, commits HTML, and cleans staging', async () => {
    let stagedInput = ''
    let stagedOutput = ''
    vi.mocked(exportViaApp).mockImplementation(async (input, format, output) => {
      stagedInput = input
      stagedOutput = output
      expect(format).toBe('html')
      expect(input.endsWith('.docx')).toBe(true)
      const doc = await openDocument(new Uint8Array(readFileSync(input)))
      try {
        writeFileSync(
          output,
          '<!doctype html><html><body>' + documentHtml(doc).html + '</body></html>',
        )
      } finally {
        closeDocument(doc)
      }
      return { outputPath: output, summary: 'exported HTML' }
    })
    const dir = tempDir()
    const input = writeMinimalPdf(join(dir, 'notes.pdf'), 'Ordinary HTML export')
    const original = readFileSync(input)
    const output = join(dir, 'notes.html')
    const result = await run(['convert', input, '--to', 'html', '--out', output, '--json'])
    expect(result.code).toBe(0)
    expect(readFileSync(output, 'utf8')).toContain('Ordinary HTML export')
    expect(result.json().detail).toMatchObject({ intermediate: 'docx', pages: 1 })
    expect(readFileSync(input)).toEqual(original)
    expect(stagedOutput).not.toBe(output)
    expect(existsSync(dirname(stagedInput))).toBe(false)
  }, 60_000)

  it('leaves an existing destination intact if the app export fails', async () => {
    let stage = ''
    vi.mocked(exportViaApp).mockImplementation(async (input, _format, output) => {
      stage = dirname(input)
      writeFileSync(output, 'unfinished export')
      throw new Error('Export could not finish')
    })
    const dir = tempDir()
    const input = writeMinimalPdf(join(dir, 'notes.pdf'))
    const output = join(dir, 'notes.html')
    writeFileSync(output, '<p>Previous document</p>')
    const result = await run([
      'convert',
      input,
      '--to',
      'html',
      '--out',
      output,
      '--force',
      '--json',
    ])
    expect(result.code).not.toBe(0)
    expect(readFileSync(output, 'utf8')).toBe('<p>Previous document</p>')
    expect(existsSync(stage)).toBe(false)
  }, 60_000)
})
