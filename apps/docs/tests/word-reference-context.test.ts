import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import {
  parseDocx,
  saveDocx,
  readSections,
  fieldBookmarksOfXml,
  computeListNumberSites,
  paragraphNumberText,
  seqFieldsOfXml,
  type HeaderFooter,
  type NumberingDef,
} from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { hfDocJson, hfValueFromDoc, hfSubExtensions } from '../src/renderer/editor/hf-editor'
import {
  fieldContextOf,
  displayHfReferences,
  fieldPagesOf,
  hasHfReferences,
  type FieldPages,
} from '../src/renderer/editor/field-context'
import { updateInlineFields, collectFields } from '../src/renderer/editor/field-codes'
import { updateStoryNumbering } from '../src/renderer/editor/story-fields'
import { setPermRegionsEnabled } from '../src/renderer/editor/perm-regions'
import { setModuleLang } from '../src/renderer/i18n/locale'
import {
  resolveHf,
  withHfEdit,
  hfSaveOptions,
  type HfSectionState,
} from '../src/renderer/hf-sections'

const editors: Editor[] = []
afterEach(() => editors.splice(0).forEach((e) => e.destroy()))
const words = { above: 'above', below: 'below', onPage: (page: string) => `on page ${page}` }
function make(content: unknown, header = false) {
  setModuleLang('en')
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: header ? hfSubExtensions : editorExtensions,
    content: content as never,
  })
  editors.push(editor)
  return editor
}
const text = (text: string) => ({ type: 'text', text })
const p = (value: string) => ({ type: 'docParagraph', content: [text(value)] })
const heading = (value: string) => ({
  type: 'docHeading',
  attrs: { level: 1 },
  content: [text(value)],
})
const fld = (instr: string, value = 'Saved', attrs = '') =>
  `<w:fldSimple w:instr="${instr}" ${attrs}><w:r><w:rPr><w:b/></w:rPr><w:t>${value}</w:t></w:r></w:fldSimple>`
const pageMap = (editor: Editor, indices: number[]): FieldPages => {
  const ranges: Array<{ from: number; to: number; page: number }> = []
  editor.state.doc.forEach((node, pos, i) =>
    ranges.push({ from: pos, to: pos + node.nodeSize, page: indices[i] }),
  )
  return {
    at: (pos) => ranges.find((r) => pos >= r.from && pos < r.to)?.page ?? null,
    display: (i) => ({ number: i + 3, text: String(i + 3) }),
  }
}

describe('resolved ordinary Word references', () => {
  it('refreshes a body STYLEREF through the existing guarded opaque-field writer and saves its result', async () => {
    const parsed = await parseDocx(
      await buildDocx({
        bodyXml:
          '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Report heading</w:t></w:r></w:p>' +
          `<w:p>${fld('STYLEREF 1', 'Old heading')}</w:p>`,
      }),
    )
    const editor = make(blocksToPmDoc(parsed.blocks))
    const context = fieldContextOf(editor, parsed.blocks)
    expect(
      updateStoryNumbering(editor, parsed.blocks, {
        referenceValue: (instr, pos) => context.value(instr, { pos }),
      }),
    ).toBe(1)
    const saved = await saveDocx(
      parsed,
      pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks).saveBlocks,
    )
    const reopened = await parseDocx(saved)
    expect(
      reopened.blocks.flatMap((b) => seqFieldsOfXml(b.originalXml ?? '')).map((f) => f.result),
    ).toEqual(['Report heading'])
  })
  it('uses the previous matching heading at its boundary and sees edits in the next context', () => {
    const editor = make({ type: 'doc', content: [p('Cover'), heading('First'), heading('Second')] })
    const doc = editor.state.doc
    const second = doc.child(0).nodeSize + doc.child(1).nodeSize
    const saved = fieldContextOf(editor)
    const at = (pos: number) => saved.value('STYLEREF 1', { pos })
    expect([at(0), at(second), at(second + 1)]).toEqual(['First', 'First', 'Second'])
    editor.view.dispatch(editor.state.tr.insertText('New ', second + 1))
    expect(fieldContextOf(editor).value('STYLEREF 1', { pos: second + 1 })).toBe('New Second')
    expect(at(second + 1)).toBe('Second')
  })
  it('selects first/last matching heading on a header page, with prior/future fallback and footer direction', () => {
    const editor = make({
      type: 'doc',
      content: [p('Cover'), heading('Alpha'), heading('Beta'), p('Continuation'), heading('Gamma')],
    })
    const context = fieldContextOf(editor, [], pageMap(editor, [0, 1, 1, 2, 3]), words)
    expect(context.value('STYLEREF 1', { page: 1, story: 'header' })).toBe('Alpha')
    expect(context.value('STYLEREF 1 \\l', { page: 1, story: 'header' })).toBe('Beta')
    expect(context.value('STYLEREF 1', { page: 2, story: 'footer' })).toBe('Beta')
    expect(context.value('STYLEREF 1', { page: 0, story: 'header' })).toBe('Alpha')
    expect(context.value('STYLEREF 1 \\p', { page: 1, story: 'header' })).toBe('below')
    expect(context.value('STYLEREF 1 \\p', { page: 1, story: 'footer' })).toBe('above')
    expect(context.value('STYLEREF 1 \\* Upper', { page: 3, story: 'header' })).toBe('GAMMA')
    expect(context.value('STYLEREF 1 \\unsupported', { page: 3, story: 'header' })).toBeNull()
    expect(fieldContextOf(editor).value('STYLEREF 1', { page: 1, story: 'header' })).toBeNull()
    expect(
      fieldContextOf(editor, [], { at: () => null, display: () => null }).value('STYLEREF 1', {
        page: 1,
        story: 'header',
      }),
    ).toBeNull()
    expect(fieldPagesOf(editor, null, 1)).toBeUndefined()
  })
  it('reads a partial bookmark and resolves displayed page/case without treating a cross-block bookmark as a paragraph', async () => {
    const bytes = await buildDocx({
      bodyXml:
        '<w:p><w:r><w:t xml:space="preserve">Before </w:t></w:r><w:bookmarkStart w:id="1" w:name="Topic"/><w:r><w:t>target</w:t></w:r><w:bookmarkEnd w:id="1"/><w:r><w:t xml:space="preserve"> after</w:t></w:r></w:p><w:p><w:bookmarkStart w:id="2" w:name="Across"/><w:r><w:t>Cross</w:t></w:r></w:p><w:p><w:r><w:t>block</w:t></w:r><w:bookmarkEnd w:id="2"/></w:p>',
    })
    const parsed = await parseDocx(bytes)
    const editor = make(blocksToPmDoc(parsed.blocks))
    const context = fieldContextOf(editor, parsed.blocks, pageMap(editor, [0, 1, 2]), words)
    expect(context.value('REF Topic \\* Upper', { pos: editor.state.doc.content.size - 1 })).toBe(
      'TARGET',
    )
    expect(context.value('PAGEREF Topic')).toBe('3')
    expect(context.value('PAGEREF Topic \\* ROMAN')).toBe('III')
    expect(context.value('PAGEREF Topic \\p', { page: 2, story: 'header' })).toBe('on page 3')
    expect(context.value('REF Across')).toBeNull()
    expect(context.value('REF Topic \\f')).toBeNull()
    editor.view.dispatch(editor.state.tr.insertText('New ', 1))
    expect(fieldContextOf(editor, parsed.blocks).value('REF Topic')).toBeNull()
  })
  it('uses only the bookmark note that still has a live note marker', async () => {
    const xml =
      '<w:p><w:bookmarkStart w:id="1" w:name="Note"/><w:r><w:footnoteReference w:id="4"/></w:r><w:bookmarkEnd w:id="1"/></w:p>'
    const parsed = await parseDocx(await buildDocx({ bodyXml: xml }))
    const editor = make({
      type: 'doc',
      content: [
        {
          type: 'docParagraph',
          attrs: { docxIndex: parsed.blocks[0].docxIndex },
          content: [
            { type: 'docNoteRef', attrs: { id: '4', kind: 'footnote', num: 2, fmt: 'decimal' } },
          ],
        },
        p('After'),
      ],
    })
    const context = fieldContextOf(editor, parsed.blocks, pageMap(editor, [0, 0]), words)
    expect(context.value('NOTEREF Note')).toBe('2')
    expect(context.value('NOTEREF Note \\p', { pos: editor.state.doc.content.size - 1 })).toBe(
      '2 above',
    )
    expect(context.value('NOTEREF Missing')).toBeNull()
  })
  it('updates an imported body NOTEREF through normal marks and saves/reopens the note reference', async () => {
    const parsed = await parseDocx(
      await buildDocx({
        bodyXml:
          '<w:p><w:bookmarkStart w:id="1" w:name="Note"/><w:r><w:footnoteReference w:id="4"/></w:r><w:bookmarkEnd w:id="1"/></w:p>' +
          `<w:p>${fld('NOTEREF Note', 'Old note')}</w:p>`,
      }),
    )
    const editor = make(blocksToPmDoc(parsed.blocks))
    const context = fieldContextOf(editor, parsed.blocks)
    expect(collectFields(editor.state.doc).map((f) => f.instr)).toEqual(['NOTEREF Note'])
    expect(
      updateInlineFields(editor, (instr) => context.value(instr) ?? '', {
        references: true,
        clean: true,
      }),
    ).toBe(1)
    const saved = await saveDocx(
      parsed,
      pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks).saveBlocks,
    )
    const reopened = await parseDocx(saved)
    const after = make(blocksToPmDoc(reopened.blocks))
    const note = collectFields(after.state.doc)[0]
    expect(after.state.doc.textBetween(note.from, note.to)).toBe('1')
  })
  it('keeps deleted text out of bookmark text and does not use an unclosed range', () => {
    const result = fieldBookmarksOfXml(
      '<w:p><w:bookmarkStart w:id="1" w:name="A"/><w:r><w:t>Live</w:t></w:r><w:del><w:r><w:t>Deleted</w:t></w:r></w:del><w:bookmarkEnd w:id="1"/><w:bookmarkStart w:id="2" w:name="Unclosed"/></w:p>',
    )
    expect(result.text).toBe('Live')
    expect(result.bookmarks.map((b) => b.text)).toEqual(['Live'])
    const marks = fieldBookmarksOfXml(
      '<w:bookmarkStart w:id="1" w:name="Multiple"/><w:footnoteReference w:id="1"/><w:footnoteReference w:id="2"/><w:bookmarkEnd w:id="1"/><w:bookmarkStart w:id="2" w:name="TextAndNote"/><w:t>Text</w:t><w:footnoteReference w:id="1"/><w:bookmarkEnd w:id="2"/>',
    )
    expect(marks.bookmarks.every((b) => !b.note)).toBe(true)
  })
  it('reads only a nested field display result and keeps an unmapped imported table bookmark cached', async () => {
    const xml =
      '<w:bookmarkStart w:id="1" w:name="Caption"/><w:fldChar w:fldCharType="begin"/><w:instrText>IF</w:instrText><w:fldChar w:fldCharType="begin"/><w:instrText>PAGE</w:instrText><w:fldChar w:fldCharType="separate"/><w:t>99</w:t><w:fldChar w:fldCharType="end"/><w:fldChar w:fldCharType="separate"/><w:t>Visible result</w:t><w:fldChar w:fldCharType="end"/><w:bookmarkEnd w:id="1"/>'
    expect(fieldBookmarksOfXml(xml).bookmarks[0].text).toBe('Visible result')
    const parsed = await parseDocx(
      await buildDocx({
        bodyXml:
          '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid><w:tr><w:tc><w:tcPr/><w:p><w:r><w:t>Prefix</w:t></w:r><w:bookmarkStart w:id="1" w:name="Cell"/><w:r><w:t>Target</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p></w:tc></w:tr></w:tbl>',
      }),
    )
    const editor = make(blocksToPmDoc(parsed.blocks))
    expect(fieldContextOf(editor, parsed.blocks).value('REF Cell')).toBeNull()
  })
  it('reuses numbering sites for standalone/full/relative references and preserves an unknown number', () => {
    const defs = new Map<string, NumberingDef>([
      [
        '1',
        {
          numId: '1',
          abstractNumId: '1',
          startOverrides: {},
          levels: [
            { numFmt: 'decimal', lvlText: '%1.', start: 1 },
            { numFmt: 'lowerLetter', lvlText: '%2)', start: 1 },
          ],
        } as NumberingDef,
      ],
    ])
    const sites = computeListNumberSites(
      [
        { numId: '1', ilvl: 0 },
        { numId: '1', ilvl: 1 },
        { numId: '1', ilvl: 1 },
      ],
      defs,
    )
    expect(paragraphNumberText(sites, 1, 'none')).toBe('a)')
    expect(paragraphNumberText(sites, 1, 'full')).toBe('1.a)')
    expect(paragraphNumberText(sites, 2, 'relative', { from: 1 })).toBe('b)')
    expect(paragraphNumberText(sites, 1, 'full', { separator: '-' })).toBe('1-a)')
    expect(paragraphNumberText(sites, 9, 'full')).toBeNull()
  })
  it('refreshes permitted REF fields only and retains locks, unsupported results and mixed unchanged formatting', () => {
    const ref = (value: string, name: string, locked = false, bold = false) => ({
      type: 'text',
      text: value,
      marks: [
        { type: 'refField', attrs: { name, instr: `REF ${name}`, locked, dirty: true } },
        ...(bold ? [{ type: 'bold' }] : []),
      ],
    })
    const editor = make({
      type: 'doc',
      content: [
        {
          type: 'docParagraph',
          attrs: { bookmarks: ['Topic'], permEditable: false },
          content: [text('Actual')],
        },
        { type: 'docParagraph', attrs: { permEditable: false }, content: [ref('Closed', 'Topic')] },
        { type: 'docParagraph', attrs: { permEditable: true }, content: [ref('Old', 'Topic')] },
        {
          type: 'docParagraph',
          attrs: { permEditable: true },
          content: [ref('Locked', 'Topic', true)],
        },
        {
          type: 'docParagraph',
          attrs: { permEditable: true },
          content: [ref('Unknown', 'Missing')],
        },
        {
          type: 'docParagraph',
          attrs: { permEditable: true },
          content: [ref('Act', 'Topic'), ref('ual', 'Topic', false, true)],
        },
      ],
    })
    setPermRegionsEnabled(editor, true)
    const context = fieldContextOf(editor)
    expect(
      updateInlineFields(editor, (instr, f) => context.value(instr, { pos: f?.from }) ?? '', {
        references: true,
        clean: true,
      }),
    ).toBe(2)
    expect(editor.state.doc.textContent).toBe('ActualClosedActualLockedUnknownActual')
    expect(editor.state.doc.lastChild!.lastChild!.marks.some((m) => m.type.name === 'bold')).toBe(
      true,
    )
  })
})

describe('header/footer page references and ordinary save/reopen', () => {
  it('does not request body context for plain, empty or protected headers', () => {
    expect(hasHfReferences(null)).toBe(false)
    expect(hasHfReferences({ text: 'Plain', paras: [{ runs: [{ text: 'Plain' }] }] })).toBe(false)
    expect(
      hasHfReferences({ text: '', paras: [{ runs: [{ text: 'Page', instrField: 'PAGE' }] }] }),
    ).toBe(false)
    expect(
      hasHfReferences({
        text: '',
        paras: [{ preserveXml: true, runs: [{ text: 'Saved', instrField: 'STYLEREF 1' }] }],
      }),
    ).toBe(false)
    expect(
      hasHfReferences({
        text: '',
        paras: [{ runs: [{ text: 'Saved', instrField: 'STYLEREF 1' }] }],
      }),
    ).toBe(true)
  })
  it('displays only an opaque nested field result and keeps its original bytes through an ordinary sibling edit', async () => {
    const nested =
      '<w:r><w:fldChar w:fldCharType="begin"/><w:instrText> = </w:instrText><w:fldChar w:fldCharType="begin"/><w:instrText> PAGE </w:instrText><w:fldChar w:fldCharType="separate"/><w:t>2</w:t><w:fldChar w:fldCharType="end"/><w:instrText> - 1 </w:instrText><w:fldChar w:fldCharType="separate"/><w:t>1</w:t><w:fldChar w:fldCharType="end"/></w:r>'
    const opaque = `<w:p>${nested}</w:p>`
    const parsed = await parseDocx(
      await buildDocx({
        bodyXml: '<w:p/>',
        headerXml: `${opaque}<w:p><w:r><w:t>Editable</w:t></w:r></w:p>`,
      }),
    )
    expect(parsed.headerText).toBe('1Editable')
    expect(parsed.headerParas![0]).toMatchObject({ preserveXml: true })
    const value: HeaderFooter = { text: parsed.headerText!, paras: parsed.headerParas! }
    const editor = make(hfDocJson(value), true)
    expect(editor.state.doc.textContent).toBe('Editable')
    editor.commands.insertContent('New ')
    const changed = hfValueFromDoc(editor.getJSON() as PmNode, value)
    const saved = await saveDocx(
      parsed,
      parsed.blocks.map((b) => ({ kind: 'original', docxIndex: b.docxIndex! })),
      { header: changed },
    )
    const xml = await (await JSZip.loadAsync(saved)).file('word/header1.xml')!.async('string')
    expect(xml).toContain(opaque)
    expect(xml.match(/= /g)).toHaveLength(1)
    expect((await parseDocx(saved)).headerText).toBe('1New Editable')
  })
  it('paints a copy and retains authored, locked, opaque, and unsupported caches', () => {
    const editor = make({ type: 'doc', content: [heading('Chapter one')] })
    const context = fieldContextOf(editor, [], pageMap(editor, [0]), words)
    const value: HeaderFooter = {
      text: '',
      paras: [
        {
          runs: [
            { text: 'Saved', instrField: 'STYLEREF 1', bold: true },
            { text: 'Locked', instrField: 'STYLEREF 1', fldLock: true },
            { text: 'Opaque', instrField: 'STYLEREF 1', fldBeginXml: '<w:r/>' },
            { text: 'Unknown', instrField: 'REF Missing' },
          ],
        },
      ],
    }
    const before = JSON.stringify(value)
    const painted = displayHfReferences(value, context, { page: 0, story: 'header' })!
    expect(painted.paras![0].runs.map((r) => r.text)).toEqual([
      'Chapter one',
      'Locked',
      'Opaque',
      'Unknown',
    ])
    expect(painted.paras![0].runs[0].bold).toBe(true)
    expect(JSON.stringify(value)).toBe(before)
  })
  it('F9 in an inherited header saves its owner without detaching links or rewriting protected controls and unrelated parts', async () => {
    const control = `<w:sdt><w:sdtPr><w:lock w:val="sdtContentLocked"/></w:sdtPr><w:sdtContent><w:p>${fld('STYLEREF 1', 'Control cache')}</w:p></w:sdtContent></w:sdt>`
    const inline = `<w:p><w:sdt><w:sdtPr><w:lock w:val="contentLocked"/></w:sdtPr><w:sdtContent>${fld('STYLEREF 1', 'Inline cache')}</w:sdtContent></w:sdt></w:p>`
    const bytes = await buildDocx({
      bodyXml:
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter one</w:t></w:r></w:p><w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/></w:sectPr></w:pPr></w:p><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter two</w:t></w:r></w:p>',
      headerXml: `${control}<w:p>${fld('STYLEREF 1')}${fld('STYLEREF 1', 'Locked cache', 'w:fldLock="1"')}${fld('REF Missing', 'Unknown cache')}</w:p>${inline}`,
      footerXml: '<w:p><w:r><w:t>Unrelated footer</w:t></w:r></w:p>',
    })
    // The second section inherits; the helper initially adds its own header ref.
    const zip = await JSZip.loadAsync(bytes)
    const documentXml = await zip.file('word/document.xml')!.async('string')
    const at = documentXml.lastIndexOf('<w:headerReference')
    zip.file(
      'word/document.xml',
      documentXml.slice(0, at) + documentXml.slice(at).replace(/<w:headerReference[^>]*\/>/, ''),
    )
    const source = await zip.generateAsync({ type: 'uint8array' })
    const parsed = await parseDocx(source)
    const body = make(blocksToPmDoc(parsed.blocks))
    const state: HfSectionState = { sections: readSections(parsed), edits: {}, links: {}, parsed }
    const resolved = resolveHf(state, 1, 'header', 'default')
    expect(resolved.owner).toBe(0)
    expect(resolved.value!.paras!.filter((p) => p.preserveXml)).toHaveLength(2)
    const header = make(hfDocJson(resolved.value!), true)
    expect(header.state.doc.textContent).not.toContain('Control cache')
    const context = fieldContextOf(body, parsed.blocks, pageMap(body, [0, 0, 1]), words)
    expect(
      updateInlineFields(
        header,
        (instr) => context.value(instr, { page: 1, story: 'header' }) ?? '',
        { references: true, clean: true },
      ),
    ).toBe(1)
    const changed = hfValueFromDoc(header.getJSON() as PmNode, resolved.value!)
    const pending = {
      ...state,
      ...withHfEdit(state, 1, 'header', 'default', changed, resolved.owner)!,
    }
    const saved = await saveDocx(
      parsed,
      pmDocToSavePlan(body.getJSON() as PmNode, parsed.blocks).saveBlocks,
      hfSaveOptions(pending),
    )
    const dir = await mkdtemp(join(tmpdir(), 'word-page-reference-'))
    const file = join(dir, 'Chapter report.docx')
    await writeFile(file, saved)
    const disk = new Uint8Array(await readFile(file))
    const reopened = await parseDocx(disk)
    const output = await JSZip.loadAsync(disk)
    const headerXml = await output.file('word/header1.xml')!.async('string')
    expect(headerXml).toContain(control)
    expect(headerXml).toContain(inline)
    expect(headerXml.match(/Control cache/g)).toHaveLength(1)
    expect(headerXml).toContain('Chapter two')
    expect(headerXml).toContain('Locked cache')
    expect(headerXml).toContain('Unknown cache')
    expect(await output.file('word/footer1.xml')!.async('string')).toBe(
      await zip.file('word/footer1.xml')!.async('string'),
    )
    expect(readSections(reopened).map((s) => s.headerRefs)).toEqual(
      state.sections.map((s) => s.headerRefs),
    )
    expect(await output.file('word/document.xml')!.async('string')).toBe(
      await zip.file('word/document.xml')!.async('string'),
    )
    expect(
      collectFields(header.state.doc).find((f) => f.instr === 'STYLEREF 1' && !f.mark.attrs.locked)
        ?.mark.attrs.dirty,
    ).toBe(false)
  })
})
