/** Clear Formatting takes formatting off; it never takes the Hide from AI mark off. */
import { TextSelection } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'
import { clearAllFormatting } from '../src/renderer/components/ribbon-tabs'
import { selectRanges } from '../src/renderer/editor/multi-select'
import { modelTextOf } from '../src/renderer/ai/redact-view'
import { hide, openXml, rangeOf, reopen } from './helpers/hidden-editor'

const BODY =
  '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">SECRET </w:t></w:r></w:p>' +
  '<w:p><w:r><w:rPr><w:i/></w:rPr><w:t>other</w:t></w:r></w:p>'

describe('Clear Formatting and hidden words', () => {
  it('keeps the mark on a hidden extra range, and on the live selection', async () => {
    const { editor, parsed } = await openXml(BODY)
    const secret = rangeOf(editor, 'SECRET')
    const other = rangeOf(editor, 'other')
    hide(editor, secret.from, secret.to)
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, other.from, other.to)),
    )
    selectRanges(editor.view, [other, secret])
    clearAllFormatting(editor, null)
    expect(
      editor.state.doc.rangeHasMark(secret.from, secret.to, editor.schema.marks.redaction!),
    ).toBe(true)
    expect(editor.state.doc.rangeHasMark(secret.from, secret.to, editor.schema.marks.bold!)).toBe(
      false,
    )

    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, secret.from, secret.to)),
    )
    clearAllFormatting(editor, null)
    expect(modelTextOf(editor.state.doc.firstChild!.toJSON())).not.toContain('SECRET')

    // the saved file keeps the mark and not the formatting that was cleared
    const again = await reopen(editor, parsed)
    const word = rangeOf(again.editor, 'SECRET')
    const { doc, schema } = again.editor.state
    expect(doc.rangeHasMark(word.from, word.to, schema.marks.redaction!)).toBe(true)
    expect(doc.rangeHasMark(word.from, word.to, schema.marks.bold!)).toBe(false)
    again.editor.destroy()
    editor.destroy()
  })
})
