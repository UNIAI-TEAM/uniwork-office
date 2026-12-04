/** Linked pictures of a header: read for Edit > Links, and what the dialog did written into the part. */
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { parseDocx, saveDocx, type HeaderFooter } from '../src'
import { linkedPictureDocument, OTHER_PNG } from './helpers/linked-picture-document'
import { TINY_PNG_BASE64 } from './helpers/build-docx'
import { packageXmlProblems } from './helpers/strict-xml'

async function headerOf(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes)
  const xml = await zip.file('word/header1.xml')!.async('string')
  const rels = await zip.file('word/_rels/header1.xml.rels')!.async('string')
  const rel = (id: string | undefined) =>
    id ? (new RegExp(`<Relationship\\b[^>]*Id="${id}"[^>]*>`).exec(rels)?.[0] ?? '') : ''
  const blips = [...xml.matchAll(/<a:blip\b[^>]*>/g)].map((m) => ({
    embed: rel(/r:embed="([^"]+)"/.exec(m[0])?.[1]),
    link: rel(/r:link="([^"]+)"/.exec(m[0])?.[1]),
  }))
  return { zip, xml, rels, blips }
}

describe('linked pictures of a header', () => {
  it('are read with the ordinal of their drawing, in both shapes a header picture is kept in', async () => {
    const parsed = await parseDocx(await linkedPictureDocument())
    const part = Object.values(parsed.hfParts ?? {})[0]
    expect(part.linkedPictures).toEqual([
      { drawing: 0, target: 'file:///C:/art/logo.png', docPr: '11' },
      { drawing: 1, target: 'file:///C:/art/mark.png', docPr: '12' },
    ])
    // the logo is display data of the part, the other a run of its paragraph
    expect(part.images?.map((image) => image.linkDrawing)).toEqual([0])
    const run = part.paras.flatMap((p) => p.runs).find((r) => r.image)
    expect(run?.image?.linkTarget).toBe('file:///C:/art/mark.png')
    expect(run?.image?.dataUrl).toBe(`data:image/png;base64,${TINY_PNG_BASE64}`)
  })

  it('a drawing whose id another drawing shares is listed without it', async () => {
    const bytes = await linkedPictureDocument('header', '', true)
    const part = Object.values((await parseDocx(bytes)).hfParts ?? {})[0]
    expect(part.linkedPictures?.map((p) => p.docPr)).toEqual([undefined, undefined])
  })

  it('Break Link, Change Source and Update Now are written into the part; its text keeps its bytes', async () => {
    const bytes = await linkedPictureDocument()
    const parsed = await parseDocx(bytes)
    const before = await headerOf(bytes)
    const header: HeaderFooter = {
      text: parsed.headerText ?? '',
      paras: parsed.headerParas ?? undefined,
      pictureOnly: true,
      pictureLinks: {
        0: { target: null },
        1: {
          target: 'file:///D:/new/mark & co.png',
          bytes: { base64: OTHER_PNG, mime: 'image/png' },
        },
      },
    }
    const after = await headerOf(await saveDocx(parsed, [], { header }))
    // the logo keeps its picture and names no file; the other names the new file and holds its bytes
    expect(after.blips[0].embed).toContain('Target="media/image1.png"')
    expect(after.blips[0].link).toBe('')
    expect(after.blips[1].link).toContain('Target="file:///D:/new/mark &amp; co.png"')
    expect(after.blips[1].link).toContain('TargetMode="External"')
    const media = /Target="([^"]+)"/.exec(after.blips[1].embed)![1]
    expect(media).not.toBe('media/image1.png')
    expect(await after.zip.file(`word/${media}`)!.async('base64')).toBe(OTHER_PNG)
    expect(after.xml).not.toContain('aidocs-')
    // nothing else of the part moved
    const neutral = (xml: string) => xml.replace(/<a:blip\b[^>]*>/g, '<a:blip/>')
    expect(neutral(after.xml)).toBe(neutral(before.xml))

    const again = await parseDocx(await saveDocx(parsed, [], { header }))
    expect(Object.values(again.hfParts ?? {})[0].linkedPictures).toEqual([
      { drawing: 1, target: 'file:///D:/new/mark & co.png', docPr: '12' },
    ])
  })

  it('a link that only names another file keeps the embedded picture', async () => {
    const parsed = await parseDocx(await linkedPictureDocument())
    const header: HeaderFooter = {
      text: parsed.headerText ?? '',
      paras: parsed.headerParas ?? undefined,
      pictureOnly: true,
      pictureLinks: { 0: { target: 'file:///D:/new/logo.png' } },
    }
    const after = await headerOf(await saveDocx(parsed, [], { header }))
    expect(after.blips[0].embed).toContain('Target="media/image1.png"')
    expect(after.blips[0].link).toContain('Target="file:///D:/new/logo.png"')
    expect(after.blips[1].link).toContain('Target="file:///C:/art/mark.png"')
  })

  describe.each(['header', 'footer'] as const)('%s part location', (kind) => {
    it('reopens replacement bytes stored outside the nested part directory', async () => {
      const doc = await parseDocx(await linkedPictureDocument(kind, 'bands/deeper/'))
      const target = 'file:///D:/branding/replacement.png'
      const saved = await saveDocx(doc, [{ kind: 'original', docxIndex: 0 }], {
        [kind]: {
          text: '',
          pictureOnly: true,
          pictureLinks: {
            0: { target, bytes: { mime: 'image/png', base64: OTHER_PNG } },
          },
        },
      })
      const part = Object.values((await parseDocx(saved)).hfParts!)[0]!
      expect(part.linkedPictures?.[0]?.target).toBe(target)
      expect(part.images?.[0]?.dataUrl).toBe('data:image/png;base64,' + OTHER_PNG)
    })
    it.each(['', 'bands/', 'bands/deeper/'])(
      'retargets an external picture link in word/%s without changing its embedded picture',
      async (folder) => {
        const bytes = await linkedPictureDocument(kind, folder)
        const zip = await JSZip.loadAsync(bytes)
        const partPath = 'word/' + folder + kind + '1.xml'
        const relsPath = 'word/' + folder + '_rels/' + kind + '1.xml.rels'
        const originalXml = await zip.file(partPath)!.async('string')
        const parsed = await parseDocx(bytes)
        expect(Object.values(parsed.hfParts ?? {})[0].linkedPictures).toHaveLength(2)
        expect(Object.values(parsed.hfParts ?? {})[0].images?.[0].dataUrl).toBe(
          'data:image/png;base64,' + TINY_PNG_BASE64,
        )
        const target = 'file:///D:/new/logo & co.png'
        const saved = await saveDocx(parsed, [{ kind: 'original', docxIndex: 0 }], {
          [kind]: {
            text: kind === 'header' ? (parsed.headerText ?? '') : (parsed.footerText ?? ''),
            pictureOnly: true,
            pictureLinks: { 0: { target } },
          },
        })
        expect(await packageXmlProblems(saved)).toEqual([])
        const out = await JSZip.loadAsync(saved)
        const rels = await out.file(relsPath)!.async('string')
        const xml = await out.file(partPath)!.async('string')
        const firstBlip = xml.match(/<a:blip\b[^>]*>/)![0]
        const linkId = /r:link="([^"]+)"/.exec(firstBlip)![1]
        expect(firstBlip).toContain('r:embed="rId1"')
        expect(linkId).not.toBe('rId1')
        const link = rels.match(new RegExp(`<Relationship\\b[^>]*Id="${linkId}"[^>]*>`))![0]
        expect(link).toContain('Target="file:///D:/new/logo &amp; co.png"')
        expect(link).toContain('TargetMode="External"')
        expect(rels).toContain('Target="file:///C:/art/mark.png"')
        const neutral = (value: string) => value.replace(/<a:blip\b[^>]*>/g, '<a:blip/>')
        expect(neutral(xml)).toBe(neutral(originalXml))
        const paths = (archive: JSZip) =>
          Object.keys(archive.files)
            .filter((path) => !archive.files[path].dir)
            .sort()
        expect(paths(out)).toEqual(paths(zip))
        for (const [path, entry] of Object.entries(zip.files)) {
          if (entry.dir || path === partPath || path === relsPath) continue
          expect(await out.file(path)!.async('uint8array'), path).toEqual(
            await entry.async('uint8array'),
          )
        }
        const reopened = await parseDocx(saved)
        expect(Object.values(reopened.hfParts ?? {})[0].linkedPictures).toEqual([
          { drawing: 0, target, docPr: '11' },
          { drawing: 1, target: 'file:///C:/art/mark.png', docPr: '12' },
        ])
        expect(Object.values(reopened.hfParts ?? {})[0].images?.[0].dataUrl).toBe(
          'data:image/png;base64,' + TINY_PNG_BASE64,
        )
      },
    )
  })
})
