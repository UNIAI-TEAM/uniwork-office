import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { parseDocx, saveDocx } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import {
  collectFields,
  setFieldsLocked,
  unlinkFields,
  updateInlineFields,
} from '../src/renderer/editor/field-codes'
import { setPermRegionsEnabled } from '../src/renderer/editor/perm-regions'
import { setModuleLang } from '../src/renderer/i18n/locale'

const editors: Editor[] = []
beforeEach(() => setModuleLang('en'))
afterEach(() => editors.splice(0).forEach((e) => e.destroy()))
const field = (text: string, locked = false, bold = false) => ({
  type: 'text',
  text,
  marks: [
    { type: 'instrField', attrs: { instr: 'DATE', locked } },
    ...(bold ? [{ type: 'bold' }] : []),
  ],
})
function make() {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: {
      type: 'doc',
      content: [
        {
          type: 'docParagraph',
          content: [
            field('Old ', true),
            field('date', true, true),
            { type: 'text', text: ' ' },
            field('Fresh'),
          ],
        },
      ],
    },
  })
  editors.push(editor)
  return editor
}
describe('field lock consumers', () => {
  it('does not evaluate a locked field code still being typed', () => {
    const editor = make()
    editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'docParagraph',
          content: [
            {
              type: 'text',
              text: ' DATE ',
              marks: [
                {
                  type: 'instrField',
                  attrs: { instr: '', codeEdit: true, locked: true, fieldId: 'draft' },
                },
              ],
            },
          ],
        },
      ],
    })
    expect(updateInlineFields(editor, () => 'Today')).toBe(0)
    expect(editor.state.doc.textContent).toBe(' DATE ')
    expect(collectFields(editor.state.doc)[0].mark.attrs.codeEdit).toBe(true)
  })
  it('unlocks and unlinks the entire bibliography when its ending paragraph is selected', () => {
    const editor = make()
    const result = (text: string, part: string) => ({
      type: 'docParagraph',
      content: [
        {
          type: 'text',
          text,
          marks: [
            {
              type: 'instrField',
              attrs: { instr: 'ADDIN ZOTERO_BIBL {}', locked: true, fieldId: 18, fieldPart: part },
            },
          ],
        },
      ],
    })
    editor.commands.setContent({
      type: 'doc',
      content: [result('First source', 'begin'), result('Second source', 'end')],
    })
    expect(setFieldsLocked(editor, false, collectFields(editor.state.doc)[1])).toBe(2)
    expect(
      collectFields(editor.state.doc).every((field) => field.mark.attrs.locked === false),
    ).toBe(true)
    expect(unlinkFields(editor, collectFields(editor.state.doc)[1])).toBe(2)
    expect(collectFields(editor.state.doc)).toHaveLength(0)
    expect(editor.state.doc.textContent).toBe('First sourceSecond source')
    editor.commands.undo()
    expect(collectFields(editor.state.doc)).toHaveLength(2)
  })
  it('keeps a locked split result on update and refreshes it once after an explicit unlock', () => {
    const editor = make()
    expect(updateInlineFields(editor, () => 'Today')).toBe(1)
    expect(editor.state.doc.textContent).toBe('Old date Today')
    const range = collectFields(editor.state.doc)[0]
    expect(setFieldsLocked(editor, false, range)).toBe(1)
    expect(updateInlineFields(editor, () => 'Today')).toBe(1)
    expect(editor.state.doc.textContent).toBe('Today Today')
    editor.commands.undo()
    expect(editor.state.doc.textContent).toBe('Old date Today')
  })
  it('does not unlock through read-only or protected-region boundaries', () => {
    const editor = make()
    const range = collectFields(editor.state.doc)[0]
    editor.setEditable(false)
    expect(setFieldsLocked(editor, false, range)).toBe(0)
    editor.setEditable(true)
    setPermRegionsEnabled(editor, true)
    expect(setFieldsLocked(editor, false, range)).toBe(0)
    expect(collectFields(editor.state.doc)[0].mark.attrs.locked).toBe(true)
    expect(updateInlineFields(editor, () => 'Today')).toBe(0)
  })
  it('preserves imported locks through editor changes and a real DOCX save/reopen', async () => {
    const bytes = await buildDocx({
      bodyXml:
        '<w:p><w:fldSimple w:instr="DATE" w:fldLock="true"><w:r><w:t>Saved date</w:t></w:r></w:fldSimple></w:p>',
    })
    const parsed = await parseDocx(bytes)
    const editor = make()
    editor.commands.setContent(blocksToPmDoc(parsed.blocks) as never)
    editor.commands.setTextSelection(1)
    editor.commands.insertContent('Before ')
    const save = async () =>
      saveDocx(parsed, pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks).saveBlocks)
    const again = await parseDocx(await save())
    expect(again.blocks[0].runs!.find((r) => r.instrField)?.fldLock).toBe(true)
    expect(setFieldsLocked(editor, false, collectFields(editor.state.doc)[0])).toBe(1)
    expect(
      (await parseDocx(await save())).blocks[0].runs!.find((r) => r.instrField)?.fldLock,
    ).toBeUndefined()
  })
})
