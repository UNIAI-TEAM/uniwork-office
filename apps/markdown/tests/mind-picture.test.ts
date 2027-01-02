// A picture Mind made reaches the tools as a data: address (the runner fetched its bytes). It has
// to end up in the document as a file, and one undo of the turn takes it out and drops the file.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { resetForTest } from '../src/renderer/capabilities'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { createMarkdownMindPort, type MarkdownMindHost } from '../src/renderer/ai/mind-port'
import { createMarkdownSkill } from '../src/renderer/ai/markdown-skill'
import { createRunPictures } from '../src/renderer/ai/run-pictures'
import { forMind } from '../src/renderer/ai/mind-skill'
import { MARKDOWN_WEB_CAPABILITIES } from '../../../web/modules/markdown/webapi'

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const editors: Editor[] = []
afterEach(() => {
  for (const e of editors.splice(0)) e.destroy()
  vi.unstubAllGlobals()
})

/** one turn placing a picture given as `url` into "one" */
async function placed(api: Record<string, unknown>, url: string) {
  Object.assign(window, { markdownApi: api })
  // what a host offers is read once: each api here is another host
  resetForTest()
  const editor = new Editor({
    extensions: buildExtensions({
      slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
      slashItems: () => [],
    }),
    content: '',
  })
  editors.push(editor)
  editor.chain().setMeta('addToHistory', false).setContent('one', { contentType: 'markdown' }).run()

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
  const skill = forMind(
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
    () => null,
  )
  const place = skill.tools.find((tool) => tool.name === 'insert_image')!
  // where nothing can be downloaded, the tool says so
  expect(place.description.includes('mind-image:')).toBe('capabilities' in api)
  const port = createMarkdownMindPort(skill, () => host)

  port.runStarted!({ question: 'a picture, please' })
  await port.ready()
  port.skill.buildContext!()
  const point = port.captureSnapshot!()
  const result = await port.skill.executeTool(
    { id: 'c1', name: 'insert_image', input: { url, alt: 'made' } },
    new AbortController().signal,
  )
  port.runEnded!({ mutated: !!result.mutated })
  await ended[0]
  return { editor, port, point, result }
}

const OWN = `data:image/png;base64,${PNG}`

describe('a picture Mind made', () => {
  it('lands in the document as a saved file, and one undo takes it out', async () => {
    const saveImage = vi.fn(async () => 'assets/made.png')
    const fetchImage = vi.fn(async () => null)
    const discardPendingAssets = vi.fn(async () => ({ deleted: ['made.png'] }))
    const { editor, port, point, result } = await placed(
      { saveImage, fetchImage, discardPendingAssets },
      OWN,
    )

    expect(result.isError).toBeFalsy()
    expect(saveImage).toHaveBeenCalledWith({ base64: PNG, ext: 'png' })
    expect(fetchImage).not.toHaveBeenCalled()
    expect(editor.getMarkdown()).toContain('![made](assets/made.png)')
    expect(editor.getMarkdown()).not.toContain('mind-image:')

    port.undo!(point)
    expect(editor.getMarkdown().trim()).toBe('one')
    expect(discardPendingAssets).toHaveBeenCalledWith(['made.png'])
  })

  it('is placed on the web, and stays redoable where no pending file is kept', async () => {
    const saveImage = vi.fn(async () => 'https://office.example/images/1.png')
    const web = {
      capabilities: { ...MARKDOWN_WEB_CAPABILITIES, platform: 'web' },
      saveImage,
      // what the frame answers for a member it does not have
      discardPendingAssets: () => undefined,
      restorePendingAssets: () => undefined,
    }
    const { editor, port, point, result } = await placed(web, OWN)

    expect(result.isError).toBeFalsy()
    expect(editor.getMarkdown()).toContain('![made](https://office.example/images/1.png)')
    port.undo!(point)
    await Promise.resolve()
    await Promise.resolve()
    editor.commands.redo()
    expect(editor.getMarkdown()).toContain('![made](https://office.example/images/1.png)')
  })

  it('is the only kind the web places: a link is refused without a download', async () => {
    const fetchImage = vi.fn(async () => null)
    const { editor, result } = await placed(
      { capabilities: { ...MARKDOWN_WEB_CAPABILITIES, platform: 'web' }, fetchImage },
      'https://example.com/a.png',
    )
    expect(result.isError).toBe(true)
    expect(fetchImage).not.toHaveBeenCalled()
    expect(editor.getMarkdown().trim()).toBe('one')
  })
})
