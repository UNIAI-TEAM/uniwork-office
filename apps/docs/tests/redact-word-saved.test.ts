import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import JSZip from 'jszip'
import { parseDocx, saveDocx, withheldInXml, type ParsedDoc } from '@genoffice/docx-engine'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { hfModelText } from '../src/renderer/editor/hf-text'
import { buildDocContext } from '../src/renderer/ai/protocol'
import { modelTextOf } from '../src/renderer/ai/redact-view'

/**
 * Word takes the label off when it saves and leaves the border. The words stay
 * hidden from Mind, and "Show to Mind again" takes the border away with the mark.
 */

const WORD_FILE = readFileSync(
  join(__dirname, '../../../packages/docx-engine/tests/fixtures/word-saved-hidden-words.docx'),
)
const editors = new Set<Editor>()
afterEach(() => {
  for (const e of editors) e.destroy()
  editors.clear()
})

async function open(bytes: Uint8Array): Promise<{ parsed: ParsedDoc; editor: Editor }> {
  const parsed = await parseDocx(bytes)
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: { type: 'doc', content: blocksToPmDoc(parsed.blocks).content as never },
  })
  editors.add(editor)
  return { parsed, editor }
}

const save = ({ parsed, editor }: { parsed: ParsedDoc; editor: Editor }) =>
  saveDocx(parsed, pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks).saveBlocks)

const bodyXml = async (bytes: Uint8Array) =>
  (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string')

/** the hidden words of the body, by paragraph */
function hiddenIn(editor: Editor): string[] {
  const out: string[] = []
  editor.state.doc.descendants((node) => {
    if (!node.isTextblock) return
    let words = ''
    node.forEach((child) => {
      if (child.marks.some((m) => m.type.name === 'redaction')) words += child.text ?? ''
    })
    if (words) out.push(words)
  })
  return out
}

/** the first paragraph, as a person selects it */
function showFirst(editor: Editor): void {
  const end = editor.state.doc.firstChild!.nodeSize - 1
  editor.chain().setTextSelection({ from: 1, to: end }).unsetRedaction().run()
}

it('Mind reads no hidden word of a file Word has saved', async () => {
  const { parsed, editor } = await open(WORD_FILE)
  expect(hiddenIn(editor)).toEqual(['SECRET-475511', 'SECRET-CELL'])
  const read = [
    buildDocContext(editor),
    modelTextOf(editor.state.doc.firstChild!),
    JSON.stringify(hfModelText({ text: parsed.headerText ?? '', paras: parsed.headerParas! })),
    JSON.stringify(parsed.comments.map(({ withheld }) => withheld?.map(({ label }) => label))),
  ].join('\n')
  expect(read).toContain('{{private}}')
  expect(read).not.toMatch(/SECR|4755/)
  expect(parsed.comments[0]!.withheld).toEqual([{ label: 'private', held: 'SECRET-REMARK' }])
})

it('the next save writes the mark again', async () => {
  const opened = await open(WORD_FILE)
  opened.editor.commands.insertContentAt(1, 'Please ')
  const again = await open(await save(opened))
  expect(hiddenIn(again.editor)).toEqual(['SECRET-475511', 'SECRET-CELL'])
  expect(await bodyXml(again.parsed.internal.originalBytes)).toContain('go:redact')
})

it('shown again, a word known by its border alone is plain after save and reopen', async () => {
  const opened = await open(WORD_FILE)
  showFirst(opened.editor)
  expect(hiddenIn(opened.editor)).toEqual(['SECRET-CELL'])
  const saved = await save(opened)
  const first = /<w:p[ >][\s\S]*?<\/w:p>/.exec(await bodyXml(saved))![0]
  expect(withheldInXml(first)).toBe(null)
  expect(first).not.toMatch(/6B4FC0/i)
  // what Word put beside the border stays
  expect(first).toContain('<w:noProof/>')
  expect(hiddenIn((await open(saved)).editor)).toEqual(['SECRET-CELL'])
})

it('Undo hides it again, in the saved file too', async () => {
  const opened = await open(WORD_FILE)
  showFirst(opened.editor)
  opened.editor.commands.undo()
  expect(hiddenIn(opened.editor)).toEqual(['SECRET-475511', 'SECRET-CELL'])
  expect(hiddenIn((await open(await save(opened))).editor)).toEqual([
    'SECRET-475511',
    'SECRET-CELL',
  ])
})

it('a word hidden here and shown again leaves no border', async () => {
  const opened = await open(WORD_FILE)
  showFirst(opened.editor)
  const plain = await open(await save(opened))
  plain.editor.chain().setTextSelection({ from: 1, to: 5 }).setRedaction('client').run()
  const marked = await open(await save(plain))
  expect(hiddenIn(marked.editor)).toEqual(['Call', 'SECRET-CELL'])
  showFirst(marked.editor)
  const first = /<w:p[ >][\s\S]*?<\/w:p>/.exec(await bodyXml(await save(marked)))![0]
  expect(first).not.toMatch(/6B4FC0|redact/i)
})
