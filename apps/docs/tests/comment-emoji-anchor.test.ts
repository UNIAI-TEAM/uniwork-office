/** A comment added at the end of an emoji marks the whole emoji, never half of it. */
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { saveDocx } from '@genoffice/docx-engine'
import { addCommentToRange, commentRangeAtCaret } from '../src/renderer/editor/comments'
import { pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { openXml } from './helpers/hidden-editor'

describe.each([
  ['one code point', '\u{1F600}'],
  ['a joined family', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
])('comment on an emoji (%s)', (_name, emoji) => {
  it('covers the whole emoji in the saved file', async () => {
    const { editor, parsed } = await openXml(`<w:p><w:r><w:t>${emoji}</w:t></w:r></w:p>`)
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    const range = commentRangeAtCaret(editor)!
    expect(editor.state.doc.textBetween(range.from, range.to)).toBe(emoji)
    expect(addCommentToRange(editor, range.from, range.to, '1')).toBe(true)
    const plan = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
    const bytes = await saveDocx(parsed, plan.saveBlocks)
    const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string')
    expect(xml).toContain(`>${emoji}</w:t>`)
  })
})
