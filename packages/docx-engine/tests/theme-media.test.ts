import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildBlankDocx,
  parseDocx,
  saveDocx,
  themeXmlOf,
  themeOfXml,
  buildThmx,
  readThemeFile,
  readDocxThemeFile,
} from '../src/index'
import { TINY_PNG_BASE64 } from './helpers/build-docx'

const picture = { id: 'rId1', extension: 'png', contentType: 'image/png', base64: TINY_PNG_BASE64 }
const themeXml = () =>
  themeXmlOf({}).replace(
    '<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>',
    '<a:fillStyleLst><a:blipFill dpi="72" rotWithShape="1"><a:blip r:embed="rId1"/><a:srcRect l="1000"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>',
  )

describe('ordinary THMX embedded image transfer', () => {
  it('keeps image bytes, crop and stretch through standalone export and reopen', async () => {
    const bytes = await buildThmx(themeXml(), 'Picture theme', [picture])
    const dir = await mkdtemp(join(tmpdir(), 'word-theme-media-'))
    const file = join(dir, 'Picture theme.thmx')
    await writeFile(file, bytes)
    const loaded = await readThemeFile(new Uint8Array(await readFile(file)))
    expect(loaded?.xml).toContain('<a:blipFill dpi="72" rotWithShape="1">')
    expect(loaded?.xml).toContain('<a:srcRect l="1000"/>')
    expect(loaded?.resources).toEqual([picture])
    expect(themeOfXml(loaded!.xml, loaded!.resources)?.format.xml).toContain('a:blipFill')
  })
  it('imports into a DOCX without replacing an existing relation or media, then exports the saved look', async () => {
    const zip = await JSZip.loadAsync(await buildBlankDocx({ wordDefaults: true }))
    zip.file(
      'word/theme/_rels/theme1.xml.rels',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/original.png"/></Relationships>',
    )
    zip.file('word/media/original.png', 'Original opaque bytes')
    const original = await zip.generateAsync({ type: 'uint8array' })
    const parsed = await parseDocx(original)
    const imported = await readThemeFile(await buildThmx(themeXml(), 'Picture theme', [picture]))
    const selected = themeOfXml(imported!.xml, imported!.resources)!
    const saved = await saveDocx(
      parsed,
      parsed.blocks.map((b) => ({ kind: 'original', docxIndex: b.docxIndex! })),
      { themeFonts: selected.fonts, themeColors: selected.colors, themeFormat: selected.format },
    )
    const dir = await mkdtemp(join(tmpdir(), 'word-theme-docx-'))
    const file = join(dir, 'Picture report.docx')
    await writeFile(file, saved)
    const reopenedBytes = new Uint8Array(await readFile(file))
    await parseDocx(reopenedBytes)
    const out = await JSZip.loadAsync(reopenedBytes)
    expect(await out.file('word/media/original.png')!.async('string')).toBe('Original opaque bytes')
    const rels = await out.file('word/theme/_rels/theme1.xml.rels')!.async('string')
    expect(rels).toContain('Id="rId1"')
    expect(rels).toContain('Id="rId2"')
    const current = await readDocxThemeFile(reopenedBytes)
    expect(current.resources[0].base64).toBe(TINY_PNG_BASE64)
    expect(current.xml).toContain('r:embed="rId2"')
    const exported = await readThemeFile(
      await buildThmx(current.xml, 'Exported picture theme', current.resources),
    )
    expect(exported!.resources[0].base64).toBe(TINY_PNG_BASE64)
    expect(exported!.xml).toContain('<a:srcRect l="1000"/>')
    expect(new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))).toEqual(original)
  })
  it('exports a pending imported format before saving and preserves the source package', async () => {
    const source = await buildBlankDocx({ wordDefaults: true })
    const selected = themeOfXml(themeXml(), [picture])!
    const pending = await readDocxThemeFile(source, { format: selected.format })
    const exported = await readThemeFile(
      await buildThmx(pending.xml, 'Pending theme', pending.resources),
    )
    expect(exported!.resources[0].base64).toBe(picture.base64)
    expect((await readDocxThemeFile(source)).resources).toEqual([])
  })
  it('refuses to export a picture whose bytes are unavailable, instead of flattening its fill', async () => {
    await expect(buildThmx(themeXml(), 'Unresolved theme')).rejects.toThrow('embedded data')
    expect(themeOfXml(themeXml())!.format.xml).toContain('a:blipFill')
  })
})
