import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import {
  buildBlankDocx,
  parseDocx,
  readDocxStylesXml,
  readDocxThemeFormat,
  readSectionSettings,
  readSections,
  saveDocx,
  styleSetXmlOf,
  writeDocxStyles,
} from '@genoffice/docx-engine'
import { buildThemeXml } from '../../../packages/docx-engine/src/theme'
import {
  loadDesignDefault,
  saveDesignDefault,
  saveFontDefault,
  savePageDefault,
  withDesignDefault,
  type PageDefault,
} from '../src/renderer/design-default'

afterEach(() => localStorage.clear())
const page: PageDefault = {
  section: {
    marginTop: 900,
    marginBottom: 1000,
    marginLeft: 1100,
    marginRight: 1200,
    headerDist: 400,
    footerDist: 500,
    gutter: 100,
    vAlign: 'center',
    columns: 2,
  },
  mirror: true,
  titlePg: true,
  evenOdd: true,
}
async function reopen(bytes: Uint8Array, name: string) {
  const dir = await mkdtemp(join(tmpdir(), 'word-design-default-'))
  const file = join(dir, name)
  await writeFile(file, bytes)
  return new Uint8Array(await readFile(file))
}
const keep = (parsed: Awaited<ReturnType<typeof parseDocx>>) =>
  parsed.blocks.flatMap((b) =>
    b.hidden || b.docxIndex === null ? [] : [{ kind: 'original' as const, docxIndex: b.docxIndex }],
  )

describe('blank document design defaults', () => {
  it('migrates the existing UniWork font preference and preserves independently saved page/font choices', () => {
    localStorage.setItem(
      'uniwork.docs.fontDefault',
      JSON.stringify({ latin: 'Georgia', sizeHalfPoints: 28 }),
    )
    expect(loadDesignDefault()?.font).toEqual({ latin: 'Georgia', sizeHalfPoints: 28 })
    savePageDefault(page)
    saveDesignDefault({
      fonts: { major: 'Arial', minor: 'Georgia' },
      colors: { accent1: '123456' },
    })
    saveFontDefault({ latin: 'Calibri', bold: false, italic: false })
    expect(loadDesignDefault()).toMatchObject({
      page,
      font: { latin: 'Calibri', bold: false, italic: false },
      fonts: { major: 'Arial', minor: 'Georgia' },
      colors: { accent1: '123456' },
    })
    saveDesignDefault({ colors: { accent1: '445566' } })
    expect(loadDesignDefault()?.fonts).toBeUndefined()
    expect(loadDesignDefault()?.page).toEqual(page)
    expect(loadDesignDefault()?.font?.latin).toBe('Calibri')
  })

  it('saves and reopens the full look, effects, styles, spacing, page settings and font overrides', async () => {
    const blank = await buildBlankDocx({ wordDefaults: true, paperSize: 'Letter' })
    const styled = await writeDocxStyles(blank, [
      { styleId: 'Normal', rPr: { bold: true, italic: true }, pPr: { spaceAfterTwips: 180 } },
      {
        styleId: 'Heading1',
        builtIn: true,
        name: 'heading 1',
        basedOn: 'Normal',
        rPr: { color: '445566' },
      },
    ])
    const themeXml = buildThemeXml({ major: 'Arial', minor: 'Calibri' }, {})
    const format = {
      name: 'Report design',
      xml: /<a:fmtScheme\b[\s\S]*?<\/a:fmtScheme>/
        .exec(themeXml)![0]
        .replace('name="Office"', 'name="Report effects"')
        .replace('blurRad="40000"', 'blurRad="50000"'),
    }
    const bytes = await withDesignDefault(blank, {
      fonts: { name: 'Report fonts', major: 'Georgia', minor: 'Calibri' },
      colors: { name: 'Report colors', dk1: '123456', lt1: 'FFFEFA', accent1: '345678' },
      format,
      styles: styleSetXmlOf(await readDocxStylesXml(styled)),
      spacing: { beforeTwips: 40, afterTwips: 240, line: 1.5 },
      page,
      font: { latin: 'Arial', sizeHalfPoints: 26, bold: false, italic: false },
    })
    const saved = await reopen(bytes, 'Report defaults.docx')
    const parsed = await parseDocx(saved)
    expect(parsed.themeFonts).toMatchObject({ major: 'Georgia', minor: 'Calibri' })
    expect(parsed.themeColors).toMatchObject({ dk1: '123456', lt1: 'FFFEFA', accent1: '345678' })
    expect(await readDocxThemeFormat(saved)).toEqual(format)
    expect(parsed.styles.get('Heading1')?.display?.color).toBe('445566')
    expect(parsed.styles.get('Normal')?.display).toMatchObject({
      fontAscii: 'Arial',
      sizeHalfPoints: 26,
      bold: false,
      italic: false,
      spaceBeforeTwips: 40,
      spaceAfterTwips: 240,
      lineSpacing: 1.5,
    })
    expect(readSectionSettings(parsed)).toMatchObject(page.section)
    expect(readSections(parsed)[0].titlePg).toBe(true)
    const zip = await JSZip.loadAsync(saved)
    expect(await zip.file('word/theme/theme1.xml')!.async('string')).toContain(
      'name="Report fonts"',
    )
    const settings = await zip.file('word/settings.xml')!.async('string')
    expect(settings).toContain('mirrorMargins')
    expect(settings).toContain('evenAndOddHeaders')
    // An ordinary later save keeps the selected effects even without a new theme edit.
    expect(
      await readDocxThemeFormat(
        await reopen(await saveDocx(parsed, keep(parsed)), 'Saved again.docx'),
      ),
    ).toEqual(format)
  })

  it('retains local blank paper size and rejects margins that leave no body', async () => {
    const blank = await buildBlankDocx({ paperSize: 'Letter' })
    const original = readSectionSettings(await parseDocx(blank))
    const invalid = { ...page, section: { ...page.section, marginLeft: 20000 } }
    const result = await parseDocx(
      await withDesignDefault(blank, { page: invalid, font: { latin: 'Georgia' } }),
    )
    expect(readSectionSettings(result)).toEqual(original)
    expect([...result.styles.values()].find((s) => s.isDefault)?.display?.fontAscii).toBe('Georgia')
    const valid = await parseDocx(await withDesignDefault(blank, { page }))
    expect(readSectionSettings(valid).pageWidth).toBe(original.pageWidth)
    expect(readSectionSettings(valid).pageHeight).toBe(original.pageHeight)
  })

  it('does not apply preferences when an ordinary authored document is opened and saved', async () => {
    saveDesignDefault({
      fonts: { major: 'Georgia', minor: 'Georgia' },
      colors: { accent1: '123456' },
    })
    const authored = await reopen(await buildBlankDocx(), 'Authored.docx')
    const parsed = await parseDocx(authored)
    const after = await parseDocx(
      await reopen(await saveDocx(parsed, keep(parsed)), 'Authored copy.docx'),
    )
    expect(after.themeFonts).toEqual(parsed.themeFonts)
    expect(after.styles).toEqual(parsed.styles)
  })

  it('captures pending document font settings when turning current styles into defaults', async () => {
    const blank = await buildBlankDocx()
    const styles = await readDocxStylesXml(blank, [], { font: 'Georgia' })
    const saved = await withDesignDefault(blank, { styles: styleSetXmlOf(styles) })
    const parsed = await parseDocx(await reopen(saved, 'Pending font defaults.docx'))
    expect([...parsed.styles.values()].find((s) => s.isDefault)?.display?.fontAscii).toBe('Georgia')
  })
})
