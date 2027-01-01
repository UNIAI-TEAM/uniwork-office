// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { parseDocx, saveDocx } from '@genoffice/docx-engine'
import { describe, expect, it } from 'vitest'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'

const picture = (top: number) =>
  `<w:pict><v:shape style="position:absolute;margin-left:30pt;margin-top:${top}pt;z-index:-1;` +
  'width:120pt;height:21pt;mso-position-horizontal:absolute;mso-position-horizontal-relative:page;' +
  'mso-position-vertical:absolute;mso-position-vertical-relative:page"><v:imagedata r:id="rId10"/></v:shape></w:pict>'

describe('a page-anchored VML grid in one paragraph', () => {
  it('draws every fragment from one protected node and saves the paragraph unchanged', async () => {
    const grid = `<w:p><w:r>${picture(20)}${picture(40)}<w:br w:type="page"/></w:r></w:p>`
    const source = await buildDocx({
      bodyXml: grid + '<w:p><w:r><w:t>Next</w:t></w:r></w:p>',
      withImage: true,
    })
    const parsed = await parseDocx(source)
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: editorExtensions,
      content: blocksToPmDoc(parsed.blocks) as never,
    })
    try {
      const root = editor.view.dom
      expect(root.querySelectorAll('.doc-img-float')).toHaveLength(1)
      expect(root.querySelectorAll('.doc-img-wrap[data-page-rel-v="1"]')).toHaveLength(2)
      expect(root.querySelectorAll('.doc-field-pagebreak')).toHaveLength(1)
      const saved = await saveDocx(
        parsed,
        pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks).saveBlocks,
      )
      expect(saved).toEqual(source)
    } finally {
      editor.destroy()
    }
  })
})
