/** Hidden words brought in through the clipboard form (INCLUDETEXT, Insert > File) stay hidden. */
import { describe, expect, it } from 'vitest'
import { docxRootNamespaces, parseDocx } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { insertFileBody } from '../src/renderer/editor/insert-file'
import { insertLinkedFileBody } from '../src/renderer/editor/link-fields'
import { modelTextOf } from '../src/renderer/ai/redact-view'
import { openXml, reopen } from './helpers/hidden-editor'

// jsdom has neither, and the paste inside Insert > File makes both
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
Object.assign(globalThis, { DataTransfer: FakeDataTransfer, ClipboardEvent: FakeClipboardEvent })

const HIDE =
  '<w:rPr><w:bdr w:val="single" w:sz="6" w:color="6B4FC0"/><go:redact w:label="private"/></w:rPr>'
const SOURCE =
  '<w:p><w:r><w:t xml:space="preserve">Call </w:t></w:r>' +
  `<w:r>${HIDE}<w:t>SECRET</w:t></w:r></w:p>`

async function source() {
  const bytes = await buildDocx({ bodyXml: SOURCE })
  return {
    parsed: await parseDocx(bytes),
    namespaces: await docxRootNamespaces(bytes),
    inline: false,
  }
}

describe.each([
  ['Insert > File', false],
  ['an INCLUDETEXT result', true],
])('%s', (_name, linked) => {
  it('keeps hidden words hidden after save and reopen', async () => {
    const { editor, parsed } = await openXml('<w:p><w:r><w:t>Here</w:t></w:r></w:p>')
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    if (linked) insertLinkedFileBody(editor, await source(), undefined, 'INCLUDETEXT "a.docx"')
    else insertFileBody(editor, await source())
    expect(editor.state.doc.textContent).toContain('SECRET')
    expect(modelTextOf(editor.state.doc.toJSON())).not.toContain('SECRET')
    const again = await reopen(editor, parsed)
    expect(again.editor.state.doc.textContent).toContain('SECRET')
    expect(modelTextOf(again.editor.state.doc.toJSON())).not.toContain('SECRET')
  })
})
