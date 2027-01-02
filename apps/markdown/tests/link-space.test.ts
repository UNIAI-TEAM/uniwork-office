/** An address with a space ("bao cao.md") saves as a link and reopens as the same link. */
import { afterEach, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { uiOp } from '../src/renderer/editor/ops'

const editors: Editor[] = []
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()))

function open(markdown: string): Editor {
  const editor = new Editor({
    extensions: buildExtensions({
      slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
      slashItems: () => [],
    }),
    content: markdown,
    contentType: 'markdown',
  })
  editors.push(editor)
  return editor
}

const links = (editor: Editor): string[] => {
  const found: string[] = []
  editor.state.doc.descendants((node) => {
    for (const mark of node.marks) {
      if (mark.type.name === 'link') found.push(String(mark.attrs.href))
    }
  })
  return found
}

it.each(['bao cao.md', 'tài liệu/báo cáo (bản 2).md', 'docs\\bao cao.md', 'https://example.com/a'])(
  'saves a link to %s and reopens it',
  (href) => {
    const editor = open('xem')
    editor.commands.selectAll()
    // what the link dialog and the ribbon's field run
    expect(uiOp(editor, { op: 'setLink', target: 'selection', href })).toBe(true)
    const saved = editor.getMarkdown()
    expect(links(open(saved))).toEqual([href])
  },
)

it('keeps a linked picture linked to an address with a space', () => {
  const editor = open('[![a](a.png)](<bao cao.md>)')
  expect(links(editor)).toEqual(['bao cao.md'])
  expect(links(open(editor.getMarkdown()))).toEqual(['bao cao.md'])
})

it('writes an address without a space as it is', () => {
  const source = '[wiki](https://en.wikipedia.org/wiki/A_(b))'
  expect(open(source).getMarkdown()).toBe(source)
})
