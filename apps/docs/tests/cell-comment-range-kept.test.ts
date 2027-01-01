// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { addRowAfter } from '@tiptap/pm/tables'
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

/** the document.xml of a save after a row is added below the cell with the caret, which rebuilds the table */
async function savedAfter(edit: (editor: Editor) => void): Promise<string> {
  const parsed = await parseDocx(await buildDocx({ bodyXml: TABLE_XML }))
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  let at = 0
  editor.state.doc.descendants((node, pos) => {
    if (!at && node.isTextblock && node.textContent === 'text') at = pos + node.nodeSize - 1
  })
  editor.commands.setTextSelection(at)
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
