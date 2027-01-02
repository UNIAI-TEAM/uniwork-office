import { afterEach, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import JSZip from 'jszip'
import { parseDocx, redactProps, saveDocx, withheldInXml } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { combineDocuments } from '../src/renderer/editor/combine'
import { blocksToPmDoc, pmDocOptions, pmDocToSavePlan } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { acceptAllRevisions } from '../src/renderer/editor/revisions'
import { buildDocContext } from '../src/renderer/ai/protocol'

/** Words hidden from Mind come hidden into the original when a comparison is written there. */

;(globalThis as { CSS?: unknown }).CSS ??= { escape: (s: string) => s }
const editors: Editor[] = []
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
})

const run = (text: string, rPr = '') =>
  `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
const p = (...runs: string[]) => `<w:p>${runs.join('')}</w:p>`
const table = (...rows: string[]) =>
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid>' +
  `${rows.map((r) => `<w:tr><w:tc><w:tcPr/>${p(r)}</w:tc></w:tr>`).join('')}</w:tbl>${p()}`
const HIDDEN = redactProps('client')
const SECRET = run('SECRET-1', HIDDEN)

async function load(bodyXml: string) {
  const parsed = await parseDocx(await buildDocx({ bodyXml }))
  return { parsed, json: blocksToPmDoc(parsed.blocks, undefined, pmDocOptions(parsed)) }
}

it.each([
  ['in a sentence', p(run('Call now please')), p(run('Call '), SECRET, run(' now please'))],
  ['bold', p(run('Call now')), p(run('Call '), run('SECRET-1', `<w:b/>${HIDDEN}`), run(' now'))],
  ['in a new paragraph', p(run('Call now')), p(run('Call now')) + p(SECRET)],
  ['in a new table', p(run('Call now')), p(run('Call now')) + table(SECRET)],
  ['in a new row', table(run('Call now')), table(run('Call now'), SECRET)],
])('a hidden word put in by the revised document: %s', async (_name, before, after) => {
  const original = await load(before)
  const revised = await load(after)
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    editorProps: { handleScrollToSelection: () => true },
    content: original.json,
  })
  editors.push(editor)
  combineDocuments(editor, revised.json.content ?? [], { author: 'Rae', date: '2026-11-17' })
  expect(editor.getText()).toContain('SECRET-1')
  expect(JSON.stringify(buildDocContext(editor))).not.toContain('SECRET')

  acceptAllRevisions(editor)
  const { saveBlocks } = pmDocToSavePlan(editor.getJSON() as never, original.parsed.blocks)
  const saved = await JSZip.loadAsync(await saveDocx(original.parsed, saveBlocks))
  const xml = await saved.file('word/document.xml')!.async('string')
  expect(xml).toContain('SECRET-1')
  expect(withheldInXml(xml)?.shown ?? xml).not.toContain('SECRET')
})
