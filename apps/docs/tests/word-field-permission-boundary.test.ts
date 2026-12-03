import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { parseDocx, saveDocx } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { updateInlineFields } from '../src/renderer/editor/field-codes'
import { setPermRegionsEnabled } from '../src/renderer/editor/perm-regions'
import { executeOps } from '../src/renderer/ai/ops'
import { setModuleLang } from '../src/renderer/i18n/locale'

const editors: Editor[] = []
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()))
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
const paragraph = (text: string, open: boolean) => ({
  type: 'docParagraph',
  attrs: { permEditable: open },
  content: [{ type: 'text', text, marks: [{ type: 'instrField', attrs: { instr: 'DATE' } }] }],
})

describe('Word field evaluation keeps the existing permission boundary', () => {
  it('updates an allowed everyone region, but rejects a mixed open/closed transaction', () => {
    const allowed = make({ type: 'doc', content: [paragraph('Old date', true)] })
    setPermRegionsEnabled(allowed, true)
    expect(updateInlineFields(allowed, () => 'Today')).toBe(1)
    expect(allowed.state.doc.textContent).toBe('Today')
    const mixed = make({
      type: 'doc',
      content: [paragraph('Open date', true), paragraph('Closed date', false)],
    })
    setPermRegionsEnabled(mixed, true)
    const before = mixed.state.doc
    expect(updateInlineFields(mixed, () => 'Today')).toBe(0)
    expect(mixed.state.doc).toBe(before)
    const outcome = executeOps(mixed, [{ op: 'updateFields', scope: 'DATE' }], { source: 'ui' })
    expect(outcome.ok).toBe(true)
    // Planning a field update does not bypass the transaction filter.
    expect(mixed.state.doc).toBe(before)
    mixed.setEditable(false)
    expect(updateInlineFields(mixed, () => 'Tomorrow')).toBe(0)
  })

  it('leaves the original XML of a protected story unchanged through an ordinary save', async () => {
    const body =
      '<w:p><w:r><w:t>Ordinary body</w:t></w:r></w:p>' +
      '<w:sdt><w:sdtPr><w:lock w:val="sdtContentLocked"/></w:sdtPr><w:sdtContent>' +
      '<w:p><w:fldSimple w:instr="SEQ Figure"><w:r><w:t>7</w:t></w:r></w:fldSimple></w:p>' +
      '</w:sdtContent></w:sdt>'
    const bytes = await buildDocx({ bodyXml: body })
    const parsed = await parseDocx(bytes)
    const editor = make(blocksToPmDoc(parsed.blocks))
    const before = editor.getJSON()
    executeOps(editor, [{ op: 'updateFields', scope: 'SEQ' }], { source: 'ui' })
    expect(editor.getJSON()).toEqual(before)
    const plan = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
    const saved = await saveDocx(parsed, plan.saveBlocks)
    const after = await parseDocx(saved)
    expect(after.blocks.map((b) => b.originalXml)).toEqual(parsed.blocks.map((b) => b.originalXml))
  })
})
