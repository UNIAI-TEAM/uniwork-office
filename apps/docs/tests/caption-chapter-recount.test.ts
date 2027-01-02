import { Editor } from '@tiptap/core'
import { parseDocx, saveDocx } from '@genoffice/docx-engine'
import { expect, it } from 'vitest'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { updateStoryNumbering } from '../src/renderer/editor/story-fields'

const chapter = (text: string) =>
  `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`
const simple = (instr: string, result: string) =>
  `<w:fldSimple w:instr=" ${instr} "><w:r><w:t>${result}</w:t></w:r></w:fldSimple>`
const cap = (no: string, n: string, text: string) =>
  '<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr><w:r><w:t xml:space="preserve">Figure </w:t></w:r>' +
  `${simple('STYLEREF 1 \\s', no)}<w:r><w:noBreakHyphen/></w:r>${simple('SEQ Figure \\* ARABIC \\s 1', n)}` +
  `<w:r><w:t xml:space="preserve"> ${text}</w:t></w:r></w:p>`
const NUMBERING =
  '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/>' +
  '<w:lvlText w:val="Chapter %1."/></w:lvl></w:abstractNum>' +
  '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>'

it('renumbers captions numbered by chapter on Update Fields', async () => {
  const body =
    chapter('Alpha') +
    cap('9', '9', 'One') +
    cap('9', '9', 'Two') +
    chapter('Beta') +
    cap('9', '9', 'Three') +
    '<w:p><w:r><w:t>End</w:t></w:r></w:p>'
  const parsed = await parseDocx(await buildDocx({ bodyXml: body, numberingXml: NUMBERING }))
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  editor.storage.listNumbering.styles = parsed.styles
  editor.storage.listNumbering.defs = parsed.numbering
  updateStoryNumbering(editor, parsed.blocks)
  const shown = () => {
    const out: string[] = []
    editor.state.doc.forEach((node) => {
      const left = (node.attrs.fieldDisplay as { left?: string } | null)?.left
      if (left) out.push(left)
    })
    return out
  }
  const numbered = ['Figure 1\u20111 One', 'Figure 1\u20112 Two', 'Figure 2\u20111 Three']
  expect(shown()).toEqual(numbered)
  const plan = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
  const again = await parseDocx(await saveDocx(parsed, plan.saveBlocks))
  expect(
    again.blocks.filter((b) => b.fieldDisplay?.kind === 'text').map((b) => b.fieldDisplay?.left),
  ).toEqual(numbered)
  editor.destroy()
})
