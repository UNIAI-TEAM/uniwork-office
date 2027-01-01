// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { addRowAfter, deleteRow } from '@tiptap/pm/tables'
import JSZip from 'jszip'
import { parseDocx, saveDocx } from '@genoffice/docx-engine'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'

const EMPTY_RANGE =
  '<w:commentRangeStart w:id="2"/><w:commentRangeEnd w:id="2"/>' +
  '<w:r><w:commentReference w:id="2"/></w:r>'
const TABLE_XML =
  '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid>' +
  `<w:tr><w:tc><w:p><w:r><w:t>text</w:t></w:r></w:p><w:p>${EMPTY_RANGE}</w:p></w:tc></w:tr>` +
  '</w:tbl><w:p/>'

const row = (...paragraphs: string[]) =>
  `<w:tr><w:tc>${paragraphs.map((p) => `<w:p>${p}</w:p>`).join('')}</w:tc></w:tr>`
const table = (...rows: string[]) =>
  '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/></w:tblGrid>' +
  `${rows.join('')}</w:tbl><w:p/>`
const text = (value: string) => `<w:r><w:t>${value}</w:t></w:r>`
const START = '<w:commentRangeStart w:id="2"/>'
const END = '<w:commentRangeEnd w:id="2"/><w:r><w:commentReference w:id="2"/></w:r>'

/** the caret at the end of the paragraph that reads `value` */
function caretAfter(editor: Editor, value: string, offset = value.length) {
  let at = 0
  editor.state.doc.descendants((node, pos) => {
    if (!at && node.isTextblock && node.textContent === value) at = pos + 1 + offset
  })
  editor.commands.setTextSelection(at)
}

/** the document.xml of a save after `edit`, which starts with the caret after "text" */
async function savedAfter(edit: (editor: Editor) => void, bodyXml = TABLE_XML): Promise<string> {
  const parsed = await parseDocx(await buildDocx({ bodyXml }))
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  caretAfter(editor, 'text')
  edit(editor)
  const plan = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
  editor.destroy()
  const saved = await saveDocx(parsed, plan.saveBlocks)
  return (await JSZip.loadAsync(saved)).file('word/document.xml')!.async('string')
}

describe('a comment on an empty line of a table cell', () => {
  it('stays when the table is rebuilt', async () => {
    const xml = await savedAfter((editor) => {
      expect(addRowAfter(editor.state, editor.view.dispatch)).toBe(true)
    })
    expect(xml.match(/<w:tr[ >]/g)).toHaveLength(2)
    expect(xml).toContain(EMPTY_RANGE)
  })

  it('is written once when the line that holds it is split', async () => {
    const xml = await savedAfter((editor) => {
      // the caret sits at the end of "text"; the comment's line is the next one
      editor.commands.setTextSelection(editor.state.selection.from + 2)
      expect(editor.commands.splitBlock()).toBe(true)
    })
    expect(xml.match(/<w:commentRangeStart w:id="2"\/>/g)).toHaveLength(1)
    expect(xml.match(/<w:commentReference w:id="2"\/>/g)).toHaveLength(1)
  })
})

describe('a comment over two lines of a table', () => {
  it('still closes after the whole of a closing line that is split', async () => {
    const xml = await savedAfter(
      (editor) => {
        caretAfter(editor, 'closing', 3)
        expect(editor.commands.splitBlock()).toBe(true)
      },
      table(row(`${START}${text('text')}`, `${text('closing')}${END}`)),
    )
    expect(xml.match(/<w:commentRangeEnd w:id="2"\/>/g)).toHaveLength(1)
    expect(xml.indexOf('w:commentRangeEnd')).toBeGreaterThan(xml.indexOf('>sing<'))
  })

  it.each([
    ['end', 'text'],
    ['start', 'closing'],
  ])('closes on the spot when the row with its %s is deleted', async (_end, kept) => {
    const xml = await savedAfter(
      (editor) => {
        caretAfter(editor, kept === 'text' ? 'closing' : 'text')
        expect(deleteRow(editor.state, editor.view.dispatch)).toBe(true)
      },
      table(row(`${START}${text('text')}`), row(`${text('closing')}${END}`)),
    )
    expect(xml).toContain(kept)
    expect(xml.match(/<w:commentRangeStart w:id="2"\/>/g)).toHaveLength(1)
    expect(xml.match(/<w:commentRangeEnd w:id="2"\/>/g)).toHaveLength(1)
    expect(xml.match(/<w:commentReference w:id="2"\/>/g)).toHaveLength(1)
  })
})
