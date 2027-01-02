import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { afterEach } from 'vitest'
import { parseDocx, saveDocx } from '@genoffice/docx-engine'
import { buildDocx } from '../../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../../src/renderer/editor/convert'
import { editorExtensions } from '../../src/renderer/editor/extensions'

const live: Editor[] = []

// an editor left open measures on a timer, which can fire after the test window is gone
afterEach(() => {
  for (const editor of live.splice(0)) editor.destroy()
})

export async function openBytes(bytes: Uint8Array) {
  const parsed = await parseDocx(bytes)
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  live.push(editor)
  return { editor, parsed }
}

export async function openXml(bodyXml: string, withImage = false) {
  return openBytes(await buildDocx({ bodyXml, withImage }))
}

/** saves the editor and opens the saved file again */
export async function reopen(editor: Editor, parsed: Awaited<ReturnType<typeof parseDocx>>) {
  const plan = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
  return openBytes(await saveDocx(parsed, plan.saveBlocks))
}

export function rangeOf(editor: Editor, needle: string) {
  let from = -1
  editor.state.doc.descendants((node, pos) => {
    if (from < 0 && node.isText && node.text!.includes(needle))
      from = pos + node.text!.indexOf(needle)
  })
  if (from < 0) throw new Error(`no "${needle}"`)
  return { from, to: from + needle.length }
}

export function hide(editor: Editor, from: number, to: number) {
  editor.commands.setTextSelection({ from, to })
  editor.commands.setRedaction('private')
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, to)))
}
