/** A picture without a size inside a pasted table is written to the file. */
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { saveDocx } from '@genoffice/docx-engine'
import { Slice } from '@tiptap/pm/model'
import { fitPastedPictures } from '../src/renderer/editor/insert-picture'
import { pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { openXml } from './helpers/hidden-editor'

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEElEQVR42mNkYGD4z8DAwAAABQABAfmB5wAAAABJRU5ErkJggg=='

describe('a pasted table holding a picture', () => {
  it('saves the picture', async () => {
    const { editor, parsed } = await openXml('<w:p><w:r><w:t>Here</w:t></w:r></w:p>')
    editor.setOptions({
      editorProps: {
        transformPasted: (slice) =>
          new Slice(fitPastedPictures(slice.content, 600), slice.openStart, slice.openEnd),
      },
    })
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    editor.view.pasteHTML(
      `<table><tbody><tr><td><p>cell <img src="${PNG}"></p></td></tr></tbody></table>`,
      new Event('paste') as ClipboardEvent,
    )
    let images = 0
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'docInlineImage') images++
    })
    expect(images).toBe(1)
    const plan = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
    const bytes = await saveDocx(parsed, plan.saveBlocks)
    const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string')
    expect(xml).toContain('<w:drawing>')
  })
})
