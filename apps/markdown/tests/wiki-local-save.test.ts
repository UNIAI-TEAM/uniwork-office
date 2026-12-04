import { afterEach, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { parseDocText, serializeDocText } from '../src/renderer/markdown/docText'
import { buildSourceMap, spliceMarkdown } from '../src/renderer/markdown/sourceSplice'
import { nodeVaultFs, wikiBacklinks, wikiGraph, wikiTags } from '../src/main/wiki-index'

const editors: Editor[] = []
const roots: string[] = []
afterEach(async () => {
  editors.splice(0).forEach((editor) => editor.destroy())
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

it('updates local backlinks after a table-link edit/save and target rename, preserving raw HTML', async () => {
  const root = await mkdtemp(join(tmpdir(), 'markdown-wiki-save-'))
  roots.push(root)
  const path = join(root, 'Index.md')
  const alpha = join(root, 'Alpha.md')
  const beta = join(root, 'Beta.md')
  const html = '<div data-keep="yes">\n  <b>Keep exactly</b> <!-- untouched -->\n</div>'
  const source = `# Index\n\n| Note |\n| ---- |\n| [[Alpha\\|Friendly]] |\n\n${html}\n\n#work [details](Alpha.md#Details)\n`
  await writeFile(path, source)
  await writeFile(alpha, '# Alpha\n\n## Details\n')
  await writeFile(beta, '# Beta\n')
  expect(await wikiBacklinks(root, alpha, nodeVaultFs())).toEqual([
    { source: path, target: 'Alpha' },
  ])

  const editor = new Editor({
    extensions: buildExtensions({
      slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
      slashItems: () => [],
    }),
    content: '',
  })
  editors.push(editor)
  const envelope = parseDocText(source)
  editor.commands.setContent(envelope.body, { contentType: 'markdown' })
  const sourceMap = buildSourceMap(editor, editor.state.doc, envelope.body)!
  expect(sourceMap).not.toBeNull()
  let targetAt = -1
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text!.startsWith('[[Alpha|')) targetAt = pos + 2
  })
  expect(targetAt).toBeGreaterThan(0)
  editor.view.dispatch(editor.state.tr.insertText('Beta', targetAt, targetAt + 'Alpha'.length))
  const saved = serializeDocText(envelope, spliceMarkdown(editor, editor.state.doc, sourceMap))
  expect(saved).toContain('[[Beta\\|Friendly]]')
  expect(saved).toContain(html)
  await writeFile(path, saved)
  const later = Date.now() / 1000 + 5
  await utimes(path, later, later)
  const [links, oldLinks, tags] = await Promise.all([
    wikiBacklinks(root, beta, nodeVaultFs()),
    wikiBacklinks(root, alpha, nodeVaultFs()),
    wikiTags(root, nodeVaultFs()),
  ])
  expect(links).toEqual([{ source: path, target: 'Beta' }])
  expect(oldLinks).toEqual([])
  expect(tags).toEqual([{ tag: 'work', files: [path] }])
  const moved = join(root, 'Moved.md')
  await rename(beta, moved)
  expect((await wikiGraph(root, nodeVaultFs())).edges).toEqual([])
  expect(await readFile(path, 'utf8')).toBe(saved)
})
