import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import JSZip from 'jszip'
import {
  parseDocx,
  saveDocx,
  withheldInXml,
  type HeaderFooter,
  type ParsedDocFull,
} from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { mountHfEditor } from '../src/renderer/editor/hf-editor'
import { hfModelText } from '../src/renderer/editor/hf-text'
import { buildDocContext } from '../src/renderer/ai/protocol'
import { buildNotesContext } from '../src/renderer/ai/note-ops'
import { hiddenPassages } from '../src/renderer/ai/redact-guard'
import { modelTextOf } from '../src/renderer/ai/redact-view'

/**
 * Word takes the label off when it saves and leaves the border. The words stay
 * hidden from Mind, and "Show to Mind again" takes the border away with the mark.
 */

const FIXTURES = join(__dirname, '../../../packages/docx-engine/tests/fixtures')
const WORD_FILE = readFileSync(join(FIXTURES, 'word-saved-hidden-words.docx'))
const editors = new Set<Editor>()
afterEach(() => {
  for (const e of editors) e.destroy()
  editors.clear()
})

async function open(bytes: Uint8Array): Promise<{ parsed: ParsedDocFull; editor: Editor }> {
  const parsed = await parseDocx(bytes)
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: { type: 'doc', content: blocksToPmDoc(parsed.blocks).content as never },
  })
  editors.add(editor)
  return { parsed, editor }
}

const save = ({ parsed, editor }: { parsed: ParsedDocFull; editor: Editor }) =>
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
    modelTextOf(editor.getJSON() as never),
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

it('a word known by its border alone stays hidden where it is pasted, over a save', async () => {
  const from = await open(WORD_FILE)
  const end = from.editor.state.doc.firstChild!.nodeSize - 1
  from.editor.commands.setTextSelection({ from: 1, to: end })
  const { dom } = from.editor.view.serializeForClipboard(from.editor.state.selection.content())

  const to = await open(await buildDocx({ bodyXml: '<w:p/>' }))
  to.editor.view.pasteHTML(dom.innerHTML, new Event('paste') as ClipboardEvent)
  expect(hiddenIn(to.editor)).toEqual(['SECRET-475511'])
  const saved = await save(to)
  expect(hiddenIn((await open(saved)).editor)).toEqual(['SECRET-475511'])
  expect(await bodyXml(saved)).toMatch(/6B4FC0"\/><go:redact w:label="private"\/>/)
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

it('a text box with a hidden word is shown and edited, and the word stays hidden', async () => {
  const opened = await open(WORD_FILE)
  const inside = opened.editor.view.dom.querySelector('.doc-textbox-editor') as HTMLElement & {
    editor: Editor
  }
  expect(inside.editor.getText()).toBe('Box SECRET-BOX')
  inside.editor.commands.insertContentAt(1, 'My ')
  window.dispatchEvent(new Event('ai-docs-commit-tables'))
  const xml = await bodyXml(await save(opened))
  const box = /<w:txbxContent>[\s\S]*?<\/w:txbxContent>/.exec(xml)![0]
  expect(withheldInXml(box)).toEqual({
    shown: 'My Box {{private}}',
    words: [{ label: 'private', held: 'SECRET-BOX' }],
  })
})

it('a header with a hidden word is shown and edited, and the word stays hidden', async () => {
  const opened = await open(WORD_FILE)
  const { headerText, headerParas } = opened.parsed
  let header: HeaderFooter = { text: headerText ?? '', paras: headerParas! }
  const handle = mountHfEditor(document.createElement('div'), {
    value: header,
    pageNo: '1',
    pageTotal: '1',
    spellcheck: false,
    onCommit: (next) => (header = next),
    onExit: () => {},
  })
  expect(handle.editor.getText()).toBe('Head SECRET-HEAD')
  handle.editor.commands.insertContentAt(1, 'My ')
  handle.exit()
  const { saveBlocks } = pmDocToSavePlan(opened.editor.getJSON() as PmNode, opened.parsed.blocks)
  const zip = await JSZip.loadAsync(await saveDocx(opened.parsed, saveBlocks, { header }))
  const xml = await zip.file('word/header1.xml')!.async('string')
  expect(withheldInXml(xml)).toEqual({
    shown: 'My Head {{private}}',
    words: [{ label: 'private', held: 'SECRET-HEAD' }],
  })
  expect(xml).toMatch(/^[^>]*>?\s*<w:hdr [^>]*mc:Ignorable="[^"]*\bgo\b/)
})

it('a word hidden here and copied in Word to a note and a footer is hidden there', async () => {
  const { parsed, editor } = await open(
    readFileSync(join(FIXTURES, 'word-copied-hidden-word.docx')),
  )
  const notes = buildNotesContext(editor.state.doc, parsed.footnotes, parsed.endnotes)
  const footer = { text: parsed.footerText ?? '', paras: parsed.footerParas! }
  expect(JSON.stringify(footer)).toContain('SECRET-4711')
  expect(hiddenPassages(parsed.footnotes).map(({ held }) => held)).toEqual([
    'SECRET-4711',
    'SECRET-NOTE',
  ])
  const read = [notes, JSON.stringify(hfModelText(footer)), buildDocContext(editor)].join('\n')
  expect(notes.match(/\{\{private\}\}/g)).toHaveLength(2)
  expect(read).not.toContain('SECRET')
})
