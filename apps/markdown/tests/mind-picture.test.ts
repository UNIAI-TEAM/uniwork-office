// A picture Mind made reaches the tools as a data: address (the runner fetched its bytes). It has
// to end up in the document as a file, and one undo of the turn takes it out and drops the file.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { createMarkdownMindPort, type MarkdownMindHost } from '../src/renderer/ai/mind-port'
import { createMarkdownSkill } from '../src/renderer/ai/markdown-skill'
import { createRunPictures } from '../src/renderer/ai/run-pictures'

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const editors: Editor[] = []
afterEach(() => {
  for (const e of editors.splice(0)) e.destroy()
  vi.unstubAllGlobals()
})

describe('a picture Mind made', () => {
  it('lands in the document as a saved file, and one undo takes it out', async () => {
    const saveImage = vi.fn(async () => 'assets/made.png')
    const fetchImage = vi.fn(async () => null)
    const discardPendingAssets = vi.fn(async () => {})
    Object.assign(window, { markdownApi: { saveImage, fetchImage, discardPendingAssets } })
    const editor = new Editor({
      extensions: buildExtensions({
        slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
        slashItems: () => [],
      }),
      content: '',
    })
    editors.push(editor)
    editor
      .chain()
      .setMeta('addToHistory', false)
      .setContent('one', { contentType: 'markdown' })
      .run()

    const pictures = createRunPictures(editor, () => {})
    const ended: Promise<void>[] = []
    const host: MarkdownMindHost = {
      editor: () => editor,
      frontmatter: () => '',
      generation: () => 1,
      writable: () => true,
      flush: () => {},
      restoreEditable: () => {},
      blocked: () => {},
      turnNamed: () => {},
      runStarted: (_question, runId) => pictures.begin(runId),
      runEnded: (_mutated, sealed) => void ended.push(sealed),
    }
    const port = createMarkdownMindPort(
      createMarkdownSkill(
        () => editor,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        pictures.remember,
      ),
      () => host,
    )

    port.runStarted!({ question: 'a picture, please' })
    await port.ready()
    port.skill.buildContext!()
    const point = port.captureSnapshot!()
    const result = await port.skill.executeTool(
      {
        id: 'c1',
        name: 'insert_image',
        input: { url: `data:image/png;base64,${PNG}`, alt: 'made' },
      },
      new AbortController().signal,
    )
    port.runEnded!({ mutated: true })
    await ended[0]

    expect(result.isError).toBeFalsy()
    expect(saveImage).toHaveBeenCalledWith({ base64: PNG, ext: 'png' })
    expect(fetchImage).not.toHaveBeenCalled()
    expect(editor.getMarkdown()).toContain('![made](assets/made.png)')
    expect(editor.getMarkdown()).not.toContain('mind-image:')

    port.undo!(point)
    expect(editor.getMarkdown().trim()).toBe('one')
    expect(discardPendingAssets).toHaveBeenCalledWith(['made.png'])
  })
})
