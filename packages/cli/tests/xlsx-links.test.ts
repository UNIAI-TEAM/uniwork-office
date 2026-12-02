import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { xlsxSidecarPath } from '../src/resources'
import { run, tempDir } from './helpers'

const sidecar = Boolean(xlsxSidecarPath())

import { writeSource, writeDependent } from './fixtures/external-links'

describe('genoffice sheet links', () => {
  it.skipIf(!sidecar)(
    'enforces the configured read roots on linked workbooks before any update',
    async () => {
      const allowed = tempDir(),
        other = tempDir()
      const source = join(other, 'source.xlsx'),
        book = join(allowed, 'book.xlsx')
      await writeSource(source)
      await writeDependent(book)
      const zip = await JSZip.loadAsync(readFileSync(book))
      const rel = 'xl/externalLinks/_rels/externalLink2.xml.rels'
      zip.file(
        rel,
        (await zip.file(rel)!.async('string')).replace(
          'source.xlsx',
          relative(allowed, source).replaceAll('\\', '/'),
        ),
      )
      const before = await zip.generateAsync({ type: 'nodebuffer' })
      writeFileSync(book, before)
      const result = await run(['sheet', 'links', book, '--update', '--json'], {
        env: { ...process.env, GENOFFICE_ALLOWED_ROOTS: allowed },
      })
      expect(result.code).not.toBe(0)
      expect(result.stderr + result.stdout).toMatch(/outside GENOFFICE_ALLOWED_ROOTS/)
      expect(readFileSync(book)).toEqual(before)
    },
  )

  it('refuses managed working copies and a forced overwrite of a live tab', async () => {
    const profile = tempDir(),
      dir = tempDir(),
      book = join(dir, 'book.xlsx'),
      managed = join(profile, 'managed.xlsx')
    await writeDependent(book)
    const bytes = readFileSync(book)
    writeFileSync(managed, bytes)
    const env = { ...process.env, GENOFFICE_USER_DATA: profile }
    writeFileSync(
      join(profile, 'open-documents.json'),
      JSON.stringify({ pid: process.pid, paths: [book] }),
    )
    for (const args of [
      [managed, '--break', '1'],
      [book, '--break', '1', '--out', managed, '--force'],
      [book, '--break', '1', '--force'],
    ]) {
      const r = await run(['sheet', 'links', ...args, '--json'], { env })
      expect(r.code).not.toBe(0)
      expect(r.json().message).toMatch(/managed by UniWork|file open/)
    }
    expect(readFileSync(managed)).toEqual(bytes)
    expect(readFileSync(book)).toEqual(bytes)
  })

  it.skipIf(!sidecar)('lists the links with resolved sources and reachability', async () => {
    const dir = tempDir()
    await writeSource(join(dir, 'source.xlsx'))
    const book = join(dir, 'book.xlsx')
    await writeDependent(book)
    const r = await run(['sheet', 'links', book, '--json'])
    expect(r.code).toBe(0)
    const links = r.json().detail.links
    expect(links).toHaveLength(2)
    expect(links[0]).toMatchObject({ index: 1, reachable: false, rawTarget: 'gone.xlsx' })
    expect(links[1]).toMatchObject({
      index: 2,
      reachable: true,
      sheetNames: ['Sheet1'],
    })
    expect(links[1].source.endsWith('source.xlsx')).toBe(true)
  })

  it.skipIf(!sidecar)(
    'update writes live cached values and keeps every formula spelling',
    async () => {
      const dir = tempDir()
      await writeSource(join(dir, 'source.xlsx'))
      const book = join(dir, 'book.xlsx')
      await writeDependent(book)
      const r = await run(['sheet', 'links', book, '--update', '--json'])
      expect(r.code).toBe(0)
      expect(r.json().detail).toMatchObject({ reachable: 1, broken: 1 })

      const sheet = (await JSZip.loadAsync(readFileSync(book))).file('xl/worksheets/sheet1.xml')!
      const xml = await sheet.async('string')
      // live values cached, formula spellings intact
      expect(xml).toMatch(/<f>\[2\]Sheet1!A1\*2<\/f><v>20<\/v>/)
      expect(xml).toMatch(/<f>MATCH\(20,\[2\]Sheet1!A1:A3,0\)<\/f><v>2<\/v>/)
      // the broken link's cell keeps its cached value
      expect(xml).toMatch(/<f>\[1\]Sheet1!A1&amp;"!"<\/f><v>gone!<\/v>/)
    },
  )

  it.skipIf(!sidecar)(
    'break renumbers surviving links and turns broken formulas into literals',
    async () => {
      const dir = tempDir()
      await writeSource(join(dir, 'source.xlsx'))
      const book = join(dir, 'book.xlsx')
      await writeDependent(book)
      const r = await run(['sheet', 'links', book, '--break', '1', '--json'])
      expect(r.code).toBe(0)

      const zip = await JSZip.loadAsync(readFileSync(book))
      const workbook = await zip.file('xl/workbook.xml')!.async('string')
      expect(workbook).toContain('<externalReference r:id="rId5"/>')
      expect(workbook).not.toContain('rId4')
      expect([...workbook.matchAll(/<externalReference\b/g)]).toHaveLength(1)
      expect(Object.keys(zip.files).includes('xl/externalLinks/externalLink1.xml')).toBe(false)
      const contentTypes = await zip.file('[Content_Types].xml')!.async('string')
      expect(contentTypes).not.toContain('externalLink1.xml')

      const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string')
      // [2] renumbered to [1]; the broken link's formula is a literal
      expect(xml).toContain('<f>[1]Sheet1!A1*2</f>')
      expect(xml).not.toContain('[2]Sheet1')
      expect(xml).not.toContain('<f>[1]Sheet1!A1&amp;"!"</f>')
      expect(xml).toContain('gone!')
    },
  )

  it('writes --break through --out/--force and leaves the source untouched', async () => {
    const dir = tempDir()
    const book = join(dir, 'book.xlsx')
    await writeDependent(book)
    const before = readFileSync(book)
    const copy = join(dir, 'copy.xlsx')
    const r = await run(['sheet', 'links', book, '--break', '1', '--out', copy, '--json'])
    expect(r.code).toBe(0)
    expect(r.json().output_path).toBe(copy)
    // in-place stays the default: --out leaves the input as it was
    expect(readFileSync(book).equals(before)).toBe(true)
    const zip = await JSZip.loadAsync(readFileSync(copy))
    expect(await zip.file('xl/workbook.xml')!.async('string')).not.toContain('rId4')
    // an existing --out is refused without --force, like sheet apply
    const refused = await run(['sheet', 'links', book, '--break', '1', '--out', copy, '--json'])
    expect(refused.code).toBe(2)
    expect(refused.json().message).toContain('use --force')
    expect(
      (await run(['sheet', 'links', book, '--break', '1', '--out', copy, '--force'])).code,
    ).toBe(0)
  })

  it('counts a duplicated --break index once', async () => {
    const dir = tempDir()
    const book = join(dir, 'book.xlsx')
    await writeDependent(book)
    const r = await run(['sheet', 'links', book, '--break', '1,1', '--json'])
    expect(r.code).toBe(0)
    expect(r.json().detail).toMatchObject({ broken: [1], removedLinks: 1 })
  })
})

describe('breaking links with references outside the cell formulas', () => {
  it('refuses a defined name that points at the link being broken', async () => {
    const dir = tempDir()
    const book = join(dir, 'book.xlsx')
    await writeDependent(book)
    // point a defined name at link [1] (the one about to be broken)
    const zip = await JSZip.loadAsync(readFileSync(book))
    const workbook = (await zip.file('xl/workbook.xml')!.async('string')).replace(
      '<sheets>',
      '<definedNames><definedName name="Total">[1]Sheet1!$A$1</definedName></definedNames><sheets>',
    )
    zip.file('xl/workbook.xml', workbook)
    writeFileSync(book, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))

    const r = await run(['sheet', 'links', book, '--break', '1', '--json'])
    expect(r.code).not.toBe(0)
    expect(r.json().message).toMatch(/defined name/)
    // refused before writing: the link is still there
    const after = await JSZip.loadAsync(readFileSync(book))
    expect(await after.file('xl/workbook.xml')!.async('string')).toContain('rId4')
  })
})

describe('update writes the live value even when it is empty or spells TRUE', () => {
  it.skipIf(!sidecar)('clears a stale cache when the live value is the empty string', async () => {
    const dir = tempDir()
    // an empty source cell: the live value is the empty string
    await writeSource(join(dir, 'source.xlsx'), '')
    const book = join(dir, 'book.xlsx')
    await writeDependent(book, '<c r="A1"><f>[2]Sheet1!A1</f><v>999</v></c>')
    const r = await run(['sheet', 'links', book, '--update', '--json'])
    expect(r.code).toBe(0)
    const xml = await (
      await JSZip.loadAsync(readFileSync(book))
    )
      .file('xl/worksheets/sheet1.xml')!
      .async('string')
    // the formula stays, the stale 999 is gone (the empty result has no cache)
    expect(xml).toContain('<f>[2]Sheet1!A1</f>')
    expect(xml).not.toContain('<v>999</v>')
  })

  it.skipIf(!sidecar)('keeps the text TRUE as text instead of caching a boolean', async () => {
    const dir = tempDir()
    await writeSource(join(dir, 'source.xlsx'), '<c r="A1" t="inlineStr"><is><t>TRUE</t></is></c>')
    const book = join(dir, 'book.xlsx')
    await writeDependent(book, '<c r="A1" t="b"><f>[2]Sheet1!A1</f><v>1</v></c>')
    const r = await run(['sheet', 'links', book, '--update', '--json'])
    expect(r.code).toBe(0)
    const xml = await (
      await JSZip.loadAsync(readFileSync(book))
    )
      .file('xl/worksheets/sheet1.xml')!
      .async('string')
    // The live text replaces a previous boolean cache.
    expect(xml).toMatch(/<c r="A1" t="str"><f>\[2\]Sheet1!A1<\/f><v>TRUE<\/v><\/c>/)
    expect(xml).not.toMatch(/t="b"/)
  })
})
