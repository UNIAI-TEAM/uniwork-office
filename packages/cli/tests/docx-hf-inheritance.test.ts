import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { parseDocx, readSections } from '@genoffice/docx-engine'
import { buildDocx, IMAGE_PARAGRAPH_XML } from '../../docx-engine/tests/helpers/build-docx'
import {
  applyDocOps,
  closeDocument,
  headerFooterState,
  openDocument,
  saveDocument,
} from '../src/formats/docx'
import { run, tempDir } from './helpers'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const P = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
const ref = (kind: 'header' | 'footer', id: string, variant = 'default') =>
  `<w:${kind}Reference w:type="${variant}" r:id="${id}"/>`
const section = (refs: string) =>
  `<w:sectPr>${refs}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:bottom="1440" w:left="1440" w:right="1440"/></w:sectPr>`
async function fixture(refs: string[]) {
  const path = join(tempDir(), 'Sections.docx')
  const extraParts = ['header1', 'header2', 'footer1'].map((name) => ({
    path: `word/${name}.xml`,
    xml: `<w:${name.startsWith('header') ? 'hdr' : 'ftr'} xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">${name === 'header1' ? IMAGE_PARAGRAPH_XML : ''}${P(name)} </w:${name.startsWith('header') ? 'hdr' : 'ftr'}>`,
    contentType: `application/vnd.openxmlformats-officedocument.wordprocessingml.${name.startsWith('header') ? 'header' : 'footer'}+xml`,
  }))
  extraParts.push({
    path: 'word/_rels/header1.xml.rels',
    contentType: 'application/vnd.openxmlformats-package.relationships+xml',
    xml: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId10" Type="${R}/image" Target="media/image1.png"/><Relationship Id="legal" Type="${R}/hyperlink" Target="https://example.com/legal" TargetMode="External"/></Relationships>`,
  })
  writeFileSync(
    path,
    await buildDocx({
      bodyXml:
        refs
          .slice(0, -1)
          .map((value, i) => P(`Section ${i}`) + `<w:p><w:pPr>${section(value)}</w:pPr></w:p>`)
          .join('') + P('Final section'),
      sectPrXml: section(refs.at(-1)!),
      withImage: true,
      extraParts,
      extraRels: ['header1', 'header2', 'footer1']
        .map(
          (name) =>
            `<Relationship Id="${name}" Type="${R}/${name.startsWith('header') ? 'header' : 'footer'}" Target="${name}.xml"/>`,
        )
        .join(''),
    }),
  )
  return path
}
const headers = (doc: Awaited<ReturnType<typeof openDocument>>) =>
  headerFooterState(doc).sections.map((s) => s.header)
const op = (section: number, text: string, extra = {}) => ({
  op: 'set_header_footer',
  kind: 'header',
  section,
  text,
  ...extra,
})
async function reparse(path: string, doc: Awaited<ReturnType<typeof openDocument>>) {
  writeFileSync(path, await saveDocument(doc))
  closeDocument(doc)
  return openDocument(new Uint8Array(readFileSync(path)))
}

describe('ordinary DOCX section header/footer inheritance', () => {
  it('never reads a later reference or pending trailing edit into an earlier section', async () => {
    const path = await fixture(['', '', ref('header', 'header2')])
    let doc = await openDocument(new Uint8Array(readFileSync(path)))
    try {
      expect(headers(doc)).toEqual(['', '', 'header2'])
      await applyDocOps(doc, [op(2, 'Last header')])
      expect(headers(doc)).toEqual(['', '', 'Last header'])
      doc = await reparse(path, doc)
      expect(headers(doc)).toEqual(['', '', 'Last header'])
    } finally {
      closeDocument(doc)
    }
    const emptyPath = await fixture(['', '', ''])
    doc = await openDocument(new Uint8Array(readFileSync(emptyPath)))
    try {
      await applyDocOps(doc, [op(2, 'Only trailing')])
      expect(headers(doc)).toEqual(['', '', 'Only trailing'])
    } finally {
      closeDocument(doc)
    }
  })

  it('resolves the nearest pending edit before its ancestor, and stops at a nearer explicit reference', async () => {
    const path = await fixture([ref('header', 'header1'), ref('header', 'header2'), '', ''])
    let doc = await openDocument(new Uint8Array(readFileSync(path)))
    try {
      await applyDocOps(doc, [op(0, 'Earlier edit')])
      expect(headers(doc)).toEqual(['Earlier edit', 'header2', 'header2', 'header2'])
      await applyDocOps(doc, [op(2, 'Nearest edit')])
      expect(headers(doc)).toEqual(['Earlier edit', 'header2', 'Nearest edit', 'Nearest edit'])
      doc = await reparse(path, doc)
      expect(headers(doc)).toEqual(['Earlier edit', 'header2', 'Nearest edit', 'Nearest edit'])
    } finally {
      closeDocument(doc)
    }
  })

  it('isolates a selected section from a shared explicit part and preserves other variants and relationships', async () => {
    const path = await fixture([
      ref('header', 'header1') + ref('footer', 'footer1'),
      ref('header', 'header1') + ref('header', 'header2', 'even'),
      '',
    ])
    const before = await JSZip.loadAsync(readFileSync(path))
    const operations = join(tempDir(), 'ops.json')
    writeFileSync(operations, JSON.stringify([op(1, 'Independent header')]))
    const result = await run(['docs', 'apply', path, '--ops', operations, '--json'])
    expect(result.code, result.stderr).toBe(0)
    const read = await run(['docs', 'read', path, '--header-footer', '--json'])
    expect(
      read.json().detail.headerFooter.sections.map((s: { header: string }) => s.header),
    ).toEqual(['header1', 'Independent header', 'Independent header'])
    const after = await JSZip.loadAsync(readFileSync(path))
    for (const name of [
      'word/header1.xml',
      'word/header2.xml',
      'word/footer1.xml',
      'word/_rels/header1.xml.rels',
      'word/media/image1.png',
    ])
      expect(await after.file(name)!.async('uint8array')).toEqual(
        await before.file(name)!.async('uint8array'),
      )
    const parsed = await parseDocx(new Uint8Array(readFileSync(path)))
    const sections = readSections(parsed)
    expect(sections[1].headerRefs.even).toBe('header2')
    expect(sections[2].headerRefs.default).toBeUndefined()
    expect(parsed.hfParts![sections[1].headerRefs.default!].images).toHaveLength(1)
  })

  it('copies inherited picture relationships when a section receives its own edited header', async () => {
    const path = await fixture([ref('header', 'header1'), '', ''])
    let doc = await openDocument(new Uint8Array(readFileSync(path)))
    try {
      await applyDocOps(doc, [op(1, 'Local header')])
      doc = await reparse(path, doc)
      expect(headers(doc)).toEqual(['header1', 'Local header', 'Local header'])
      const sections = readSections(doc.parsed)
      expect(doc.parsed.hfParts![sections[1].headerRefs.default!].images).toHaveLength(1)
      expect(sections[2].headerRefs.default).toBeUndefined()
    } finally {
      closeDocument(doc)
    }
  })

  it('enables first-page headers on the selected trailing section even when another section already has titlePg', async () => {
    const path = await fixture(['<w:titlePg/>' + ref('footer', 'footer1', 'first'), '', ''])
    let doc = await openDocument(new Uint8Array(readFileSync(path)))
    try {
      await applyDocOps(doc, [op(2, 'Final cover', { kind: 'footer', view: 'first' })])
      expect(headerFooterState(doc).sections[2].footerFirst).toBe('Final cover')
      doc = await reparse(path, doc)
      expect(headerFooterState(doc).sections.map((s) => s.footerFirst)).toEqual([
        'footer1',
        null,
        'Final cover',
      ])
      expect(readSections(doc.parsed).map((s) => !!s.titlePg)).toEqual([true, false, true])
    } finally {
      closeDocument(doc)
    }
  })

  it.each(['default', 'first', 'even'])(
    'isolates a trailing %s footer without changing other sections or variants',
    async (variant) => {
      const refs = ref('footer', 'footer1', variant) + (variant === 'first' ? '<w:titlePg/>' : '')
      const path = await fixture([refs, refs])
      let doc = await openDocument(new Uint8Array(readFileSync(path)))
      try {
        await applyDocOps(doc, [
          { op: 'set_header_footer', kind: 'footer', view: variant, text: 'Trailing footer' },
        ])
        doc = await reparse(path, doc)
        const slot =
          variant === 'default' ? 'footer' : variant === 'first' ? 'footerFirst' : 'footerEven'
        expect(headerFooterState(doc).sections.map((s) => s[slot])).toEqual([
          'footer1',
          'Trailing footer',
        ])
        expect(
          readSections(doc.parsed)[0].footerRefs[variant as 'default' | 'first' | 'even'],
        ).toBe('footer1')
      } finally {
        closeDocument(doc)
      }
    },
  )

  it('copies a part from a different folder without detaching its media or external links', async () => {
    const path = await fixture([ref('header', 'header1'), ''])
    const zip = await JSZip.loadAsync(readFileSync(path))
    zip.file('word/stories/header.xml', await zip.file('word/header1.xml')!.async('uint8array'))
    zip.file(
      '[Content_Types].xml',
      (await zip.file('[Content_Types].xml')!.async('string')).replace(
        '</Types>',
        '<Override PartName="/word/stories/header.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>',
      ),
    )
    const originalRels = (await zip.file('word/_rels/header1.xml.rels')!.async('string')).replace(
      'Target="media/image1.png"',
      'Target="../media/image1.png"',
    )
    zip.file('word/stories/_rels/header.xml.rels', originalRels)
    zip.file(
      'word/_rels/document.xml.rels',
      (await zip.file('word/_rels/document.xml.rels')!.async('string')).replace(
        'Target="header1.xml"',
        'Target="stories/header.xml"',
      ),
    )
    writeFileSync(path, await zip.generateAsync({ type: 'uint8array' }))
    let doc = await openDocument(new Uint8Array(readFileSync(path)))
    try {
      await applyDocOps(doc, [op(1, 'Copied header')])
      doc = await reparse(path, doc)
      expect(headers(doc)).toEqual(['header1', 'Copied header'])
      expect(
        doc.parsed.hfParts![readSections(doc.parsed)[1].headerRefs.default!].images,
      ).toHaveLength(1)
      const saved = await JSZip.loadAsync(readFileSync(path))
      expect(await saved.file('word/stories/_rels/header.xml.rels')!.async('string')).toBe(
        originalRels,
      )
      const copies = await Promise.all(
        Object.keys(saved.files)
          .filter((n) => /^word\/_rels\/header\d+\.xml.rels$/.test(n))
          .map((n) => saved.file(n)!.async('string')),
      )
      expect(
        copies.some(
          (xml) =>
            xml.includes('Target="/word/media/image1.png"') &&
            xml.includes('Target="https://example.com/legal" TargetMode="External"'),
        ),
      ).toBe(true)
    } finally {
      closeDocument(doc)
    }
  })
})
