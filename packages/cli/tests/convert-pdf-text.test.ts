import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { run, tempDir, writeMinimalPdf } from './helpers'

describe('ordinary PDF text conversion', () => {
  it('reconstructs Markdown through DOCX and preserves the original PDF', async () => {
    const dir = tempDir()
    const input = writeMinimalPdf(join(dir, 'notes.pdf'), ['Alpha line', 'Beta line'])
    const before = readFileSync(input)
    const result = await run(['convert', input, '--to', 'md', '--json'])
    expect(result.code).toBe(0)
    const markdown = readFileSync(join(dir, 'notes.md'), 'utf8')
    expect(markdown).toContain('Alpha line')
    expect(markdown).toContain('Beta line')
    expect(result.json().detail).toMatchObject({ intermediate: 'docx', pages: 2 })
    expect(readFileSync(input)).toEqual(before)
  }, 60_000)

  it('uses the normal output, overwrite and allowed-root rules', async () => {
    const dir = tempDir()
    const input = writeMinimalPdf(join(dir, 'notes.pdf'), 'Ordinary notes')
    const output = join(dir, 'notes.md')
    writeFileSync(output, 'Keep this draft')
    const existing = await run(['convert', input, '--to', 'md', '--json'])
    expect(existing.code).not.toBe(0)
    expect(readFileSync(output, 'utf8')).toBe('Keep this draft')
    const forced = await run(['convert', input, '--to', 'md', '--force', '--json'])
    expect(forced.code).toBe(0)
    expect(readFileSync(output, 'utf8')).toContain('Ordinary notes')
    const other = join(tempDir(), 'notes.md')
    const outside = await run(['convert', input, '--to', 'md', '--out', other, '--json'], {
      env: { ...process.env, GENOFFICE_ALLOWED_ROOTS: dir },
    })
    expect(outside.code).not.toBe(0)
    expect(existsSync(other)).toBe(false)
  }, 60_000)

  it.each(['md', 'html'])(
    'never writes %s over the input or with a PDF extension',
    async (format) => {
      const dir = tempDir()
      const input = writeMinimalPdf(join(dir, 'notes.pdf'))
      const before = readFileSync(input)
      const result = await run([
        'convert',
        input,
        '--to',
        format,
        '--out',
        input,
        '--force',
        '--json',
      ])
      expect(result.code).not.toBe(0)
      expect(readFileSync(input)).toEqual(before)
      const target = join(dir, 'other.pdf')
      const wrongExtension = await run([
        'convert',
        input,
        '--to',
        format,
        '--out',
        target,
        '--json',
      ])
      expect(wrongExtension.code).not.toBe(0)
      expect(existsSync(target)).toBe(false)
    },
  )

  it('lists Markdown and HTML as supported PDF routes', async () => {
    const input = writeMinimalPdf(join(tempDir(), 'notes.pdf'))
    const result = await run(['convert', input, '--to', 'rtf', '--json'])
    expect(result.json().detail.supported).toContain('pdf→docx/pptx/xlsx/md/html')
  })
})
