import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import JSZip from 'jszip'
import { generateTocFieldXml, parseDocx, saveDocx } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { collectTocEntries, tocFieldNodes, updateTocField } from '../src/renderer/editor/toc-update'
import { buildDocContext } from '../src/renderer/ai/protocol'

/** A table of contents the user inserts or updates repeats headings; words hidden there stay hidden in it. */

const SECRET = 'Project Falcon'
const GO = 'xmlns:go="https://genspark.ai/genoffice/redaction/2026"'
const run = (text: string, rPr = '') =>
  `<w:r>${rPr && `<w:rPr>${rPr}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`
const hidden = (text: string, more = '') =>
  run(
    text,
    `${more}<w:bdr w:val="single" w:sz="6" w:color="6B4FC0"/><go:redact ${GO} w:label="client"/>`,
  )
const heading = (...runs: string[]) =>
  `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${runs.join('')}</w:p>`
const HEADINGS =
  heading(run('Plan for '), hidden('Project '), hidden('Falcon', '<w:b/>'), run(' &amp; more')) +
  heading(run('Budget'))

const editors = new Set<Editor>()
afterEach(() => {
  for (const editor of editors) editor.destroy()
  editors.clear()
})

async function open(bytes: Uint8Array) {
  const parsed = await parseDocx(bytes)
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  editors.add(editor)
  return { editor, parsed }
}

const titles = (editor: Editor) =>
  (editor.getJSON().content ?? [])
    .map((node) => node.attrs?.fieldDisplay as { kind?: string; left?: string } | null)
    .filter((field) => field?.kind === 'tocLine')
    .map((field) => field!.left)

async function expectHidden({ editor, parsed }: Awaited<ReturnType<typeof open>>) {
  // the person reads the words, Mind the label: now, and in the saved file
  expect(titles(editor)).toEqual([`Plan for ${SECRET} & more`, 'Budget'])
  const before = buildDocContext(editor)
  expect(before).not.toContain('Falcon')
  expect(before.split('Plan for {{client}}').length - 1).toBeGreaterThanOrEqual(2)
  const plan = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
  const again = await open(await saveDocx(parsed, plan.saveBlocks))
  expect(titles(again.editor)).toEqual([`Plan for ${SECRET} & more`, 'Budget'])
  const read = buildDocContext(again.editor)
  expect(read).not.toContain('Falcon')
  expect(read.split('Plan for {{client}}').length - 1).toBeGreaterThanOrEqual(2)
  expect(read).toContain('Budget')
}

describe('a table of contents over a hidden heading', () => {
  it('inserted by the user', async () => {
    const doc = await open(await buildDocx({ bodyXml: HEADINGS }))
    const nodes = tocFieldNodes(collectTocEntries(doc.editor))
    doc.editor.commands.insertContentAt(0, nodes as never)
    await expectHidden(doc)
  })

  it('updated by the user', async () => {
    const old = generateTocFieldXml([{ level: 1, text: 'Old' }]).join('')
    const doc = await open(await buildDocx({ bodyXml: old + HEADINGS }))
    expect(updateTocField(doc.editor, doc.parsed.blocks, () => [1, 2])).toBe(true)
    await expectHidden(doc)
  })

  it('writes a line without hidden words as before', async () => {
    const { editor } = await open(
      await buildDocx({ bodyXml: heading(run('Budget'), run(' 2027')) }),
    )
    const entries = collectTocEntries(editor)
    expect(entries).toEqual([{ level: 1, text: 'Budget 2027' }])
    expect(tocFieldNodes(entries)[0]!.attrs).not.toHaveProperty('withheld')
  })

  it('declares the mark once in the saved part', async () => {
    const { editor, parsed } = await open(await buildDocx({ bodyXml: HEADINGS }))
    editor.commands.insertContentAt(0, tocFieldNodes(collectTocEntries(editor)) as never)
    const plan = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
    const zip = await JSZip.loadAsync(await saveDocx(parsed, plan.saveBlocks))
    const xml = await zip.file('word/document.xml')!.async('string')
    const root = /<w:document[^>]*>/.exec(xml)![0]
    expect(root.split('xmlns:go=').length - 1).toBe(1)
    expect(root).toMatch(/Ignorable="[^"]*\bgo\b/)
  })
})
