/** A phonetic guide cannot take a hidden word into its base, where the mark would be lost. */
import { describe, expect, it } from 'vitest'
import { NodeSelection } from '@tiptap/pm/state'
import { applyRuby, rubyTargetOf } from '../src/renderer/editor/phonetic-guide'
import { serializeRangeToHtml } from '../src/renderer/ai/protocol'
import type { Editor } from '@tiptap/core'
import { hide, openXml, rangeOf, reopen } from './helpers/hidden-editor'

const BODY = '<w:p><w:r><w:t xml:space="preserve">open SECRET</w:t></w:r></w:p>'

/** what Mind's read_blocks sends of the document */
const mindReads = (editor: Editor) =>
  serializeRangeToHtml(editor, 0, editor.state.doc.childCount - 1)

describe('phonetic guide and hidden words', () => {
  it('is refused over a selection holding a hidden word', async () => {
    const { editor } = await openXml(BODY)
    const secret = rangeOf(editor, 'SECRET')
    hide(editor, secret.from, secret.to)
    editor.commands.setTextSelection({ from: 1, to: secret.to })
    const target = rubyTargetOf(editor.state)
    if (target) applyRuby(editor, target, { rt: 'x' }, 'ja-JP')
    expect(mindReads(editor)).not.toContain('SECRET')
    expect(target).toBeNull()
    editor.destroy()
  })

  it('is refused over a wholly hidden word too: the save would drop the mark', async () => {
    const { editor, parsed } = await openXml(BODY)
    const secret = rangeOf(editor, 'SECRET')
    hide(editor, secret.from, secret.to)
    editor.commands.setTextSelection(secret)
    const target = rubyTargetOf(editor.state)
    if (target) applyRuby(editor, target, { rt: 'x' }, 'ja-JP')
    const again = await reopen(editor, parsed)
    expect(mindReads(again.editor)).not.toContain('SECRET')
    expect(target).toBeNull()
  })

  it('a guide hidden after it was made stays hidden when the file is opened again', async () => {
    const { editor, parsed } = await openXml(BODY)
    const secret = rangeOf(editor, 'SECRET')
    editor.commands.setTextSelection(secret)
    applyRuby(editor, rubyTargetOf(editor.state)!, { rt: 'x' }, 'ja-JP')
    const at = (editor.state.selection as NodeSelection).from
    editor.commands.setTextSelection({ from: at, to: at + 1 })
    editor.commands.setRedaction('private')
    expect(mindReads(editor)).not.toContain('SECRET')
    const again = await reopen(editor, parsed)
    expect(mindReads(again.editor)).not.toContain('SECRET')
  })
})
