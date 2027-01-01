/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import type { TextboxDisplay } from '@genoffice/docx-engine'
import { insertTextboxAt } from '../src/renderer/components/ribbon-tabs'
import { editorExtensions } from '../src/renderer/editor/extensions'

let editor: Editor | null = null
afterEach(() => {
  editor?.destroy()
  editor = null
})

/** a document with a new text box; `runs` replaces its line, with a second line "tail" after it */
function withBox(runs?: TextboxDisplay['paras'][number]['runs']) {
  const main = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: { type: 'doc', content: [{ type: 'docParagraph' }] },
  })
  editor = main
  insertTextboxAt(main)
  let pos = -1
  main.state.doc.descendants((node, at) => {
    if (node.attrs.textboxes) pos = at
  })
  if (runs) {
    const node = main.state.doc.nodeAt(pos)!
    const [box] = node.attrs.textboxes as TextboxDisplay[]
    main.view.dispatch(
      main.state.tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        textboxes: [{ ...box, paras: [{ runs }, { runs: [{ text: 'tail' }] }] }],
      }),
    )
  }
  const dom = main.view.nodeDOM(pos) as HTMLElement
  const inside = (dom.querySelector('.doc-textbox-editor') as HTMLElement & { editor: Editor })
    .editor
  return {
    main,
    inside,
    leave: () => window.dispatchEvent(new Event('ai-docs-commit-tables')),
    lines: () => (main.state.doc.nodeAt(pos)!.attrs.textboxes as TextboxDisplay[])[0]!.paras,
  }
}

describe('leaving a text box', () => {
  it('is not an edit for a new box nobody typed in', () => {
    const { main, leave, lines } = withBox()
    const doc = main.state.doc
    leave()
    expect(main.state.doc).toBe(doc)
    expect(lines()[0]!.runs).toHaveLength(1)
  })

  it.each([
    ['a plain empty run', [{ text: '' }]],
    ['a bold empty run', [{ text: '', bold: true }]],
    ['an empty run kept as raw properties', [{ text: '', rawRPr: '<w:rPr><w:b/></w:rPr>' }]],
    ['text and a bold empty run', [{ text: 'Hi' }, { text: '', bold: true }]],
    ['no run', []],
  ])('is not an edit when nothing was changed: %s', (_what, runs) => {
    const { main, leave } = withBox(runs)
    const doc = main.state.doc
    leave()
    expect(main.state.doc).toBe(doc)
  })

  it('keeps a formatted empty run on the lines that were not typed in', () => {
    const { inside, leave, lines } = withBox([{ text: '', bold: true }])
    inside.commands.insertContentAt(inside.state.doc.content.size - 1, ' more')
    leave()
    expect(lines()[0]!.runs).toEqual([{ text: '', bold: true }])
    expect(
      lines()[1]!
        .runs.map((run) => run.text)
        .join(''),
    ).toBe('tail more')
  })
})
