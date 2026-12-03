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
  seqFieldsOfXml,
  rewriteSeqResultsXml,
} from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { updateStoryNumbering } from '../src/renderer/editor/story-fields'
import { setPermRegionsEnabled } from '../src/renderer/editor/perm-regions'
import { setModuleLang } from '../src/renderer/i18n/locale'
import { renumber } from '../src/renderer/ai/note-ops'
import { setFootnotePages, setNoteProps } from '../src/renderer/note-format'

const editors: Editor[] = []
afterEach(() => {
  editors.splice(0).forEach((e) => e.destroy())
  setNoteProps({}, [])
  setFootnotePages(new Map())
})
function make(content: unknown) {
  setModuleLang('en')
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: content as never,
  })
  editors.push(editor)
  return editor
}
const field = (instr: string, text = '99', locked = false) => ({
  type: 'text',
  text,
  marks: [{ type: 'instrField', attrs: { instr, locked, dirty: true } }],
})
const para = (content: unknown[], attrs = {}) => ({ type: 'docParagraph', attrs, content })
const fld = (instr: string, result: string, attr = '') =>
  `<w:fldSimple w:instr="${instr}" ${attr}><w:r><w:rPr><w:b/></w:rPr><w:t>${result}</w:t></w:r></w:fldSimple>`

describe('explicit November Word field refresh', () => {
  it('counts a locked caption in a table before the next body caption without rewriting its cache', async () => {
    const bytes = await buildDocx({
      bodyXml:
        '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="dxa"/></w:tcPr><w:p>' +
        fld('SEQ Figure', '9', 'w:fldLock="1"') +
        '</w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>Figure </w:t></w:r>' +
        fld('SEQ Figure', '9') +
        '</w:p>',
    })
    const parsed = await parseDocx(bytes)
    const editor = make(blocksToPmDoc(parsed.blocks))
    expect(updateStoryNumbering(editor, parsed.blocks)).toBe(1)
    const saved = await saveDocx(
      parsed,
      pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks).saveBlocks,
    )
    const xml = await (await JSZip.loadAsync(saved)).file('word/document.xml')!.async('string')
    expect(seqFieldsOfXml(xml).map((f) => f.result)).toEqual(['9', '2'])
  })
  it('refreshes a permitted sub-story sequence without guessing a body-dependent STYLEREF', () => {
    const editor = make({
      type: 'doc',
      content: [para([field('SEQ Figure')]), para([field('STYLEREF 1', 'Saved body heading')])],
    })
    expect(updateStoryNumbering(editor, [], { seqOnly: true })).toBe(1)
    expect(editor.state.doc.textContent).toBe('1Saved body heading')
  })
  it('counts restart/repeat/heading switches and retains locked and unsupported caches', () => {
    const editor = make({
      type: 'doc',
      content: [
        para([field('SEQ Figure \\r 4')]),
        para([field('SEQ Figure', 'LOCKED', true)]),
        para([field('SEQ Figure \\c')]),
        para([field('SEQ Figure \\* ROMAN')]),
        {
          type: 'docHeading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'First chapter' }],
        },
        para([field('SEQ Table \\s 1')]),
        para([field('SEQ Table \\s 1')]),
        {
          type: 'docHeading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Second chapter' }],
        },
        para([field('SEQ Table \\s 1')]),
        para([field('STYLEREF 1')]),
        para([field('SEQ Special \\unknown', 'Keep special')]),
        para([field('DDE server', 'Keep external')]),
      ],
    })
    expect(updateStoryNumbering(editor)).toBe(7)
    expect(editor.state.doc.textContent).toBe(
      '4LOCKED5VIFirst chapter12Second chapter1Second chapterKeep specialKeep external',
    )
    expect(updateStoryNumbering(editor)).toBe(0)
  })
  it('refreshes an open region separately and never widens its grant', () => {
    const editor = make({
      type: 'doc',
      content: [
        para([field('SEQ Figure')], { permEditable: false }),
        para([field('SEQ Figure')], { permEditable: true }),
      ],
    })
    setPermRegionsEnabled(editor, true)
    expect(updateStoryNumbering(editor)).toBe(1)
    expect(editor.state.doc.textContent).toBe('992')
    expect(editor.state.doc.firstChild?.attrs.permEditable).toBe(false)
    editor.setEditable(false)
    expect(updateStoryNumbering(editor)).toBe(0)
  })
  it('does not rewrite a numeric field nested in a locked or unsupported outer field', () => {
    const xml = `<w:p>${fld('IF TRUE', fld('SEQ Figure', '77'), 'w:fldLock="1"')}</w:p>`
    expect(seqFieldsOfXml(xml)[0].locked).toBe(true)
    expect(rewriteSeqResultsXml(xml, ['1'])).toBe(xml)
  })
  it('updates ordinary caption XML, saves/reopens it and leaves a locked story byte-identical', async () => {
    const locked = `<w:sdt><w:sdtPr><w:lock w:val="sdtContentLocked"/></w:sdtPr><w:sdtContent><w:p>${fld('SEQ Figure', '88')}</w:p></w:sdtContent></w:sdt>`
    const bytes = await buildDocx({
      bodyXml: `<w:p><w:r><w:t>Figure </w:t></w:r>${fld('SEQ Figure', '7')}</w:p>${locked}<w:p><w:r><w:t>Figure </w:t></w:r>${fld('SEQ Figure', '9')}</w:p>`,
    })
    const parsed = await parseDocx(bytes)
    const editor = make(blocksToPmDoc(parsed.blocks))
    expect(updateStoryNumbering(editor, parsed.blocks)).toBe(2)
    const dir = await mkdtemp(join(tmpdir(), 'word-numbering-'))
    const path = join(dir, 'Caption report.docx')
    const saved = await saveDocx(
      parsed,
      pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks).saveBlocks,
    )
    await writeFile(path, saved)
    const reopened = await parseDocx(new Uint8Array(await readFile(path)))
    const zip = await JSZip.loadAsync(saved)
    const xml = await zip.file('word/document.xml')!.async('string')
    expect(xml).toContain(locked)
    expect(seqFieldsOfXml(xml).map((f) => f.result)).toEqual(['1', '88', '3'])
    expect(xml.match(/<w:b\/>/g)?.length).toBe(3)
    const again = make(blocksToPmDoc(reopened.blocks))
    expect(updateStoryNumbering(again, reopened.blocks)).toBe(0)
  })
})

describe('ordinary note columns and numbering save/reopen', () => {
  it('saves explicit footnote columns with a bound w15 namespace and retains custom markers', async () => {
    const bytes = await buildDocx({
      bodyXml:
        '<w:p><w:r><w:t>Note marker </w:t></w:r><w:r><w:footnoteReference w:id="1" w:customMarkFollows="1"/><w:t>*</w:t></w:r></w:p>',
    })
    const parsed = await parseDocx(bytes)
    const editor = make(blocksToPmDoc(parsed.blocks))
    setNoteProps({ footnote: { numRestart: 'eachPage' } })
    setFootnotePages(new Map([['1', 0]]))
    const tr = editor.state.tr
    renumber(tr, 'footnote')
    editor.view.dispatch(tr)
    expect(editor.view.dom.textContent).toContain('*')
    editor.commands.insertContentAt(1, 'Saved ')
    const saved = await saveDocx(
      parsed,
      pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks).saveBlocks,
      { section: { ...readSections(parsed)[0].settings, footnoteColumns: 2 } },
    )
    const dir = await mkdtemp(join(tmpdir(), 'word-note-columns-'))
    const path = join(dir, 'Notes report.docx')
    await writeFile(path, saved)
    const reopened = await parseDocx(new Uint8Array(await readFile(path)))
    expect(readSections(reopened)[0].settings.footnoteColumns).toBe(2)
    const xml = await (await JSZip.loadAsync(saved)).file('word/document.xml')!.async('string')
    expect(xml).toMatch(/xmlns:w15=/)
    expect(xml).toContain('w:customMarkFollows="1"')
    expect(reopened.blocks[0].runs?.find((r) => r.noteRef)?.noteRef?.mark).toBe('*')
  })
})
