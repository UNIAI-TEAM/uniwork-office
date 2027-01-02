import { afterEach, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import JSZip from 'jszip'
import {
  docxRootNamespaces,
  parseDocx,
  redactProps,
  saveDocx,
  withheldInXml,
  type NoteInfo,
} from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocOptions, pmDocToSavePlan } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { buildDocContext } from '../src/renderer/ai/protocol'

/** Insert > File brings words hidden from Mind in still hidden. */

class FakeDataTransfer {
  private data = new Map<string, string>()
  setData(type: string, value: string) {
    this.data.set(type, value)
  }
  getData(type: string) {
    return this.data.get(type) ?? ''
  }
  get types() {
    return [...this.data.keys()]
  }
}
class FakeClipboardEvent extends Event {
  clipboardData: FakeDataTransfer | null
  constructor(type: string, init?: { clipboardData?: FakeDataTransfer }) {
    super(type)
    this.clipboardData = init?.clipboardData ?? null
  }
}
const g = globalThis as Record<string, unknown>
g.DataTransfer = FakeDataTransfer
g.ClipboardEvent = FakeClipboardEvent
const { insertFileBody } = await import('../src/renderer/editor/insert-file')
const { insertLinkedFileBody } = await import('../src/renderer/editor/link-fields')

const editors = new Set<Editor>()
afterEach(() => {
  for (const e of editors) e.destroy()
  editors.clear()
})

const run = (text: string, rPr = '') =>
  `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
const SECRET = run('SECRET-1', redactProps('client'))
const OTHER =
  `<w:p>${run('Call ')}${SECRET}${run(' now')}</w:p>` +
  `<w:p>${run('Bold ')}${run('SECRET-2', `<w:b/>${redactProps('client')}`)}</w:p>` +
  `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:tc><w:tcPr/>` +
  `<w:p>${SECRET}</w:p></w:tc></w:tr></w:tbl><w:p>${run('End')}</w:p>`

const notes = { list: (): NoteInfo[] => [], add: () => {} }

it.each(['body', 'inline', 'linked', 'plain'] as const)(
  'hidden words of an inserted file stay hidden: %s',
  async (how) => {
    const host = await parseDocx(await buildDocx({ bodyXml: `<w:p>${run('Here: ')}</w:p>` }))
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: editorExtensions,
      content: blocksToPmDoc(host.blocks, undefined, pmDocOptions(host)),
    })
    editors.add(editor)
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    const bodyXml = how === 'inline' ? `<w:p>${run('Call ')}${SECRET}</w:p>` : OTHER
    const bytes = await buildDocx({ bodyXml })
    const source = {
      parsed: await parseDocx(bytes),
      namespaces: await docxRootNamespaces(bytes),
      inline: how === 'inline',
      plain: how === 'plain',
    }
    if (how === 'linked') insertLinkedFileBody(editor, source, notes, 'INCLUDETEXT "other.docx"')
    else insertFileBody(editor, source, notes)
    expect(editor.getText().match(/SECRET-1/g)).toHaveLength(how === 'inline' ? 1 : 2)

    expect(JSON.stringify(buildDocContext(editor))).not.toContain('SECRET')
    const saved = await saveDocx(
      host,
      pmDocToSavePlan(editor.getJSON() as never, host.blocks).saveBlocks,
    )
    const xml = await (await JSZip.loadAsync(saved)).file('word/document.xml')!.async('string')
    expect(withheldInXml(xml)?.shown).not.toContain('SECRET')
  },
)

it('a file whose nested table holds hidden words is not inserted as if it had been', async () => {
  const host = await parseDocx(await buildDocx({ bodyXml: `<w:p>${run('Here: ')}</w:p>` }))
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(host.blocks, undefined, pmDocOptions(host)),
  })
  editors.add(editor)
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
  const table = (inner: string) =>
    '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:tc><w:tcPr/>' +
    `${inner}</w:tc></w:tr></w:tbl>`
  const bytes = await buildDocx({ bodyXml: table(`${table(`<w:p>${SECRET}</w:p>`)}<w:p/>`) })
  const source = {
    parsed: await parseDocx(bytes),
    namespaces: await docxRootNamespaces(bytes),
    inline: false,
    plain: false,
  }
  const before = JSON.stringify(editor.state.doc.toJSON())

  expect(insertFileBody(editor, source, notes)).toBeNull()
  expect(JSON.stringify(editor.state.doc.toJSON())).toBe(before)
})
