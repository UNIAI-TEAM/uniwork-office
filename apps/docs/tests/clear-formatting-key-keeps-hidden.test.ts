/** The Clear Formatting key in the real App leaves the Hide from AI mark. */
import { expect, it } from 'vitest'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { hide, rangeOf } from './helpers/hidden-editor'
import { mountAppOn } from './helpers/mount-app'

it('Ctrl+Space over a hidden word keeps it hidden', async () => {
  const app = await mountAppOn(
    await buildDocx({ bodyXml: '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>SECRET</w:t></w:r></w:p>' }),
  )
  try {
    const { editor } = app
    const { from, to } = rangeOf(editor, 'SECRET')
    hide(editor, from, to)
    editor.view.focus()
    editor.commands.setTextSelection({ from, to })
    const event = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    editor.view.dom.dispatchEvent(event)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(editor.state.doc.rangeHasMark(from, to, editor.schema.marks.bold!)).toBe(false)
    expect(editor.state.doc.rangeHasMark(from, to, editor.schema.marks.redaction!)).toBe(true)
  } finally {
    app.close()
  }
}, 60_000)
