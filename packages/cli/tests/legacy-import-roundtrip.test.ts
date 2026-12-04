import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseDocx } from '../../docx-engine/src/index'
import { run, tempDir } from './helpers'
import { hasLibreOffice } from './legacy-office-availability'

const docFixture = join(__dirname, 'fixtures/legacy.doc')
const pptFixture = join(__dirname, '../../file-parse/tests/fixtures/legacy-sample.ppt')

function importCopy(fixture: string, ext: 'doc' | 'ppt') {
  const dir = tempDir()
  const source = join(dir, `original.${ext}`)
  copyFileSync(fixture, source)
  const output = join(dir, `editable.${ext}x`)
  const original = readFileSync(source)
  const convert = () => run(['convert', source, '--to', `${ext}x`, '--out', output, '--json'])
  const apply = (app: 'docs' | 'slides', operations: unknown[]) => {
    const ops = join(dir, 'edit.json')
    writeFileSync(ops, JSON.stringify(operations))
    return run([app, 'apply', output, '--ops', ops, '--json'])
  }
  async function checkReimport() {
    const edited = readFileSync(output)
    const result = await convert()
    expect(result.json().error).toBe('output_exists')
    expect(readFileSync(output).equals(edited)).toBe(true)
    expect(readFileSync(source).equals(original)).toBe(true)
  }
  return { convert, apply, output, checkReimport }
}

describe.skipIf(!hasLibreOffice)('editing copies imported from legacy Office files', () => {
  it.each([
    ['doc', docFixture, pptFixture],
    ['ppt', pptFixture, docFixture],
  ] as const)(
    'preserves an existing output when a mislabeled .%s is imported with --force',
    async (ext, correct, wrong) => {
      const dir = tempDir()
      const input = join(dir, `input.${ext}`)
      const out = join(dir, `output.${ext}x`)
      const args = ['convert', input, '--to', `${ext}x`, '--out', out, '--force', '--json']
      copyFileSync(correct, input)
      expect((await run(args)).code).toBe(0)
      const saved = readFileSync(out)
      copyFileSync(wrong, input)
      const failed = await run(args)
      expect(failed.code).toBe(3)
      expect(failed.json()).toMatchObject({
        error: 'conversion_failed',
        detail: { reason: 'corrupt' },
      })
      expect(readFileSync(out).equals(saved)).toBe(true)
      expect(readFileSync(input).equals(readFileSync(wrong))).toBe(true)
    },
  )

  it('saves the DOC list edit without losing numbering or the external hyperlink', async () => {
    const copy = importCopy(docFixture, 'doc')
    expect((await copy.convert()).code).toBe(0)
    const edit = await copy.apply('docs', [
      { op: 'findReplace', find: 'Bullet A', replace: 'Edited list item' },
    ])
    expect(edit.code, edit.stdout).toBe(0)
    await copy.checkReimport()
    const reopened = await parseDocx(readFileSync(copy.output))
    const lists = reopened.blocks.filter((b) => b.list)
    expect(lists.map((b) => [b.runs?.map((r) => r.text).join(''), b.list?.kind])).toEqual([
      ['Edited list item', 'bullet'],
      ['Bullet B', 'bullet'],
      ['Number 1', 'ordered'],
    ])
    const links = reopened.blocks.flatMap((b) => (b.runs ?? []).filter((r) => r.link))
    expect(links.map((r) => [r.text, r.link?.href])).toEqual([['the site', 'https://example.org/']])
  })

  it('saves the PPT title edit without changing the other slide or its order', async () => {
    const copy = importCopy(pptFixture, 'ppt')
    expect((await copy.convert()).code).toBe(0)
    async function pages(): Promise<{ elements: { id: string; text?: string }[] }[]> {
      const result = await run(['slides', 'read', copy.output, '--full', '--json'])
      expect(result.code, result.stdout).toBe(0)
      return result.json().detail.pages
    }
    const before = await pages()
    const title = before[0]?.elements.find((e) => e.text === 'Legacy PPT title')
    expect(title).toBeDefined()
    const edit = await copy.apply('slides', [
      {
        op: 'setText',
        target: { slide: 0, el: title!.id },
        paragraphs: [{ runs: [{ text: 'Edited title' }] }],
      },
    ])
    expect(edit.code, edit.stdout).toBe(0)
    await copy.checkReimport()
    const after = await pages()
    expect(after.map((p) => p.elements.map((e) => e.text).filter(Boolean))).toEqual([
      ['Edited title', 'First slide body'],
      ['Second legacy slide'],
    ])
  })
})
