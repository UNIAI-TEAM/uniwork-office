/** Placing a hidden picture never turns it into one Mind can read. */
import { NodeSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { describe, expect, it } from 'vitest'
import { IMAGE_PARAGRAPH_XML } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blockPictureSource } from '../src/renderer/ai/tools'
import { pickWrap, positionSelectedPicture } from '../src/renderer/editor/arrange-target'
import { applyPictureGeometry, selectedPictureGeometry } from '../src/renderer/editor/picture-props'
import { hide, openXml, reopen } from './helpers/hidden-editor'

const DRAWING = IMAGE_PARAGRAPH_XML.replace(/^<w:p>|<\/w:p>$/g, '')
const ALONE = IMAGE_PARAGRAPH_XML
const BESIDE = `<w:p><w:r><w:t xml:space="preserve">before </w:t></w:r>${DRAWING}</w:p>`

function pictureAt(editor: Editor): number {
  let at = -1
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === 'docInlineImage') at = pos
  })
  return at
}

const readable = (editor: Editor): boolean => {
  for (let i = 0; i < editor.state.doc.childCount; i++)
    if (blockPictureSource(editor, i)) return true
  return false
}

async function hidden(body: string) {
  const opened = await openXml(body, true)
  const at = pictureAt(opened.editor)
  expect(at).toBeGreaterThanOrEqual(0)
  hide(opened.editor, at, at + 1)
  expect(readable(opened.editor)).toBe(false)
  opened.editor.view.dispatch(
    opened.editor.state.tr.setSelection(NodeSelection.create(opened.editor.state.doc, at)),
  )
  return opened
}

describe.each([
  ['alone on its line', ALONE],
  ['beside text', BESIDE],
])('a hidden picture %s', (_name, body) => {
  it('stays unreadable after a Position preset, and after save and reopen', async () => {
    const { editor, parsed } = await hidden(body)
    positionSelectedPicture(editor, null, 'left', 'top')
    expect(readable(editor)).toBe(false)
    expect(readable((await reopen(editor, parsed)).editor)).toBe(false)
  })

  it('stays unreadable after Wrap Text, and after save and reopen', async () => {
    const { editor, parsed } = await hidden(body)
    pickWrap(editor, 'square')
    expect(readable(editor)).toBe(false)
    expect(readable((await reopen(editor, parsed)).editor)).toBe(false)
  })

  it('stays unreadable after Size and Position places it', async () => {
    const { editor, parsed } = await hidden(body)
    const now = selectedPictureGeometry(editor)
    if (now) applyPictureGeometry(editor, { ...now, preset: { h: 'left', v: 'top' } })
    expect(readable(editor)).toBe(false)
    expect(readable((await reopen(editor, parsed)).editor)).toBe(false)
  })
})
