import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import JSZip from 'jszip'
import {
  buildBlankDocx,
  docxAsTemplate,
  docxAutoTextEntries,
  parseDocx,
  saveDocx,
  templateAsDocx,
} from '@genoffice/docx-engine'
import { editorExtensions } from '../src/renderer/editor/extensions'
import {
  documentAutoText,
  insertDocumentAutoText,
  type AutoTextNotes,
} from '../src/renderer/editor/auto-text'
import { setPermRegionsEnabled } from '../src/renderer/editor/perm-regions'
import { pmDocToSavePlan, blocksToPmDoc, type PmNode } from '../src/renderer/editor/convert'
import { setModuleLang } from '../src/renderer/i18n/locale'
import { glossaryPart, glossaryTemplate } from './fixtures/glossary-template'
import { EMPTY_PENDING_NUMBERING, type PendingNumbering } from '../src/renderer/doc-state'
import type { NumberingContext } from '../src/renderer/numbering-actions'
import {
  IMAGE_PARAGRAPH_XML,
  TINY_PNG_BASE64,
} from '../../../packages/docx-engine/tests/helpers/build-docx'

const editors: Editor[] = []
class Transfer {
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
class PasteEvent extends Event {
  clipboardData: Transfer | null
  constructor(type: string, init?: { clipboardData?: Transfer }) {
    super(type)
    this.clipboardData = init?.clipboardData ?? null
  }
}
function editor(text = '') {
  const value = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: {
      type: 'doc',
      content: [{ type: 'docParagraph', content: text ? [{ type: 'text', text }] : [] }],
    },
  })
  value.commands.setTextSelection(text.length + 1)
  editors.push(value)
  return value
}
beforeEach(() => {
  setModuleLang('en')
  localStorage.clear()
  vi.stubGlobal('DataTransfer', Transfer)
  vi.stubGlobal('ClipboardEvent', PasteEvent)
})
afterEach(() => {
  editors.splice(0).forEach((e) => e.destroy())
  vi.unstubAllGlobals()
})

describe('document glossary AutoText consumers', () => {
  it('remaps glossary list definitions, saves their numbering, and leaves no definitions after a refused paste', async () => {
    const zip = await JSZip.loadAsync(
      await glossaryTemplate(
        glossaryPart(
          'Steps',
          '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="9"/></w:numPr></w:pPr><w:r><w:t>First step</w:t></w:r></w:p>' +
            '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="9"/></w:numPr></w:pPr><w:r><w:t>Second step</w:t></w:r></w:p>',
        ),
      ),
    )
    zip.file(
      'word/glossary/numbering.xml',
      '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="3"/><w:numFmt w:val="upperLetter"/><w:lvlText w:val="%1)"/></w:lvl></w:abstractNum><w:num w:numId="9"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
    )
    zip.file(
      'word/glossary/_rels/document.xml.rels',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="n" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>',
    )
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const parsed = await parseDocx(await buildBlankDocx())
    const e = editor()
    let pending: PendingNumbering = EMPTY_PENDING_NUMBERING
    const context: NumberingContext = {
      editor: e,
      doc: { parsed, filePath: null, fileName: 'Untitled.docx', hash: '' },
      get pendingNumbering() {
        return pending
      },
      setPendingNumbering: (update) => {
        pending = update(pending)
      },
      numIdFloorRef: { current: 20 },
      setStatus: () => {},
    }
    setPermRegionsEnabled(e, true)
    expect(await insertDocumentAutoText(e, bytes, 'Steps', undefined, context)).toBe(false)
    expect(pending.newDefs).toHaveLength(0)
    expect(context.numIdFloorRef.current).toBe(20)
    setPermRegionsEnabled(e, false)
    expect(await insertDocumentAutoText(e, bytes, 'Steps', undefined, context)).toBe(true)
    expect(pending.newDefs).toHaveLength(1)
    expect(pending.newDefs[0].numId).toBe('21')
    const listIds: string[] = []
    e.state.doc.descendants((node) => {
      if (node.type.name === 'docListItem') listIds.push(node.attrs.numId)
    })
    expect(listIds).toEqual(['21', '21'])
    const plan = pmDocToSavePlan(e.getJSON() as PmNode, parsed.blocks)
    const reopened = await parseDocx(
      await saveDocx(parsed, plan.saveBlocks, { numbering: pending }),
    )
    expect(reopened.numbering.get('21')?.levels[0]).toMatchObject({
      numFmt: 'upperLetter',
      lvlText: '%1)',
      start: 3,
    })
  })
  it('accepts a document completion through the actual typing and Enter hooks without pre-deleting the prefix', async () => {
    const bytes = await glossaryTemplate()
    const entries = await documentAutoText(bytes)
    const e = editor()
    let insertion: Promise<boolean> | undefined
    e.storage.autocorrect.hooks = {
      bulletNumId: () => null,
      numberedNumId: () => null,
      autoText: () => entries,
      insertAutoText: (entry) => {
        insertion = insertDocumentAutoText(e, bytes, entry.name)
      },
    }
    for (const letter of 'Sign') {
      const { from, to } = e.state.selection
      const fallback = () => e.state.tr.insertText(letter, from, to)
      if (!e.view.someProp('handleTextInput', (fn) => fn(e.view, from, to, letter, fallback)))
        e.view.dispatch(fallback())
    }
    expect(
      e.view.someProp('handleKeyDown', (fn) =>
        fn(e.view, new KeyboardEvent('keydown', { key: 'Enter' })),
      ),
    ).toBe(true)
    expect(e.state.doc.textContent).toBe('Sign')
    expect(await insertion).toBe(true)
    expect(e.state.doc.textContent).toBe('Alex Doe')
    e.commands.undo()
    expect(e.state.doc.textContent).toBe('Sign')
  })
  it('remaps a glossary footnote and adds it only after an accepted paste', async () => {
    const zip = await JSZip.loadAsync(
      await glossaryTemplate(
        glossaryPart(
          'Citation',
          '<w:p><w:r><w:t>Statement</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>',
        ),
      ),
    )
    zip.file(
      'word/glossary/footnotes.xml',
      '<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>Source note</w:t></w:r></w:p></w:footnote></w:footnotes>',
    )
    zip.file(
      'word/glossary/_rels/document.xml.rels',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="n" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>',
    )
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const added: Parameters<AutoTextNotes['add']>[1] = []
    const host: AutoTextNotes = {
      list: () => [{ id: '1', text: 'Existing note' }],
      add: (_kind, entries) => {
        added.push(...entries)
      },
    }
    const e = editor()
    expect(await insertDocumentAutoText(e, bytes, 'Citation', host)).toBe(true)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ id: '2', text: 'Source note', created: true })
    let id: unknown
    e.state.doc.descendants((node) => {
      if (node.type.name === 'docNoteRef') id = node.attrs.id
    })
    expect(id, JSON.stringify(e.getJSON())).toBe('2')
    const blank = await parseDocx(await buildBlankDocx())
    const plan = pmDocToSavePlan(e.getJSON() as PmNode, blank.blocks)
    const reopened = await parseDocx(await saveDocx(blank, plan.saveBlocks, { footnotes: added }))
    expect(reopened.footnotes).toMatchObject([{ id: '2', text: 'Source note', noRefMark: true }])
    e.commands.undo()
    expect(e.state.doc.textContent).toBe('')
    const lockedEditor = editor('Keep')
    setPermRegionsEnabled(lockedEditor, true)
    expect(await insertDocumentAutoText(lockedEditor, bytes, 'Citation', host)).toBe(false)
    expect(added).toHaveLength(1)
  })
  it('resolves a glossary picture and saves its bytes into the receiving document', async () => {
    const zip = await JSZip.loadAsync(
      await glossaryTemplate(glossaryPart('Logo', IMAGE_PARAGRAPH_XML)),
    )
    const xml = await zip.file('word/glossary/document.xml')!.async('string')
    zip.file(
      'word/glossary/document.xml',
      xml.replace(
        '<w:glossaryDocument ',
        '<w:glossaryDocument xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" ',
      ),
    )
    zip.file('word/glossary/media/logo.png', TINY_PNG_BASE64, { base64: true })
    zip.file(
      'word/glossary/_rels/document.xml.rels',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/></Relationships>',
    )
    const e = editor()
    expect(
      await insertDocumentAutoText(e, await zip.generateAsync({ type: 'uint8array' }), 'Logo'),
    ).toBe(true)
    const parsed = await parseDocx(await buildBlankDocx())
    const plan = pmDocToSavePlan(e.getJSON() as PmNode, parsed.blocks)
    const saved = await saveDocx(parsed, plan.saveBlocks, { newPictures: plan.newPictures })
    const reopened = await parseDocx(saved)
    const e2 = editor()
    e2.commands.setContent(blocksToPmDoc(reopened.blocks) as never)
    expect(e2.view.dom.querySelector('img.doc-inline-img')?.getAttribute('src')).toContain(
      TINY_PNG_BASE64,
    )
  })
  it('discovers document entries and inserts formatted inline text in a sentence with one undo', async () => {
    const bytes = await glossaryTemplate()
    expect(await documentAutoText(bytes)).toEqual([
      { name: 'Signature', text: 'Alex Doe', html: '', from: 'document' },
      { name: 'Address', text: '10 Main Street\nSpringfield', html: '', from: 'document' },
    ])
    const e = editor('By ')
    expect(await insertDocumentAutoText(e, bytes, 'Signature')).toBe(true)
    expect(e.state.doc.textContent).toBe('By Alex Doe')
    expect(e.state.doc.childCount).toBe(1)
    expect(e.state.doc.firstChild!.lastChild!.marks.some((m) => m.type.name === 'bold')).toBe(true)
    e.commands.undo()
    expect(e.state.doc.textContent).toBe('By ')
    e.commands.redo()
    expect(e.state.doc.textContent).toBe('By Alex Doe')
  })
  it('preserves paragraphs and a table from a building block', async () => {
    const bytes = await glossaryTemplate(
      glossaryPart(
        'Table',
        '<w:tbl><w:tblGrid><w:gridCol w:w="2400"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>Cell text</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
      ),
    )
    const e = editor()
    expect(await insertDocumentAutoText(e, bytes, 'Address')).toBe(true)
    expect(e.state.doc.childCount).toBe(2)
    expect(await insertDocumentAutoText(e, bytes, 'Table')).toBe(true)
    let table = false
    e.state.doc.descendants((n) => {
      if (n.type.name === 'docTable') table = true
    })
    expect(table).toBe(true)
    expect(e.state.doc.textContent).toContain('Cell text')
  })
  it('materializes glossary style formatting instead of borrowing a same-name destination style', async () => {
    const zip = await JSZip.loadAsync(await glossaryTemplate())
    zip.file(
      'word/glossary/document.xml',
      (await zip.file('word/glossary/document.xml')!.async('string')).replace(
        '<w:p>',
        '<w:p><w:pPr><w:pStyle w:val="Greeting"/></w:pPr>',
      ),
    )
    zip.file(
      'word/glossary/styles.xml',
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Greeting"><w:name w:val="Greeting"/><w:rPr><w:i/><w:color w:val="123456"/></w:rPr></w:style></w:styles>',
    )
    zip.file(
      'word/glossary/_rels/document.xml.rels',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    )
    const e = editor()
    expect(
      await insertDocumentAutoText(e, await zip.generateAsync({ type: 'uint8array' }), 'Signature'),
    ).toBe(true)
    const run = e.state.doc.firstChild!.firstChild!
    expect(run.marks.some((m) => m.type.name === 'italic')).toBe(true)
    expect(run.marks.find((m) => m.type.name === 'docTextStyle')?.attrs.color).toBe('123456')
  })
  it('does not insert into a locked document or after the selection changes while the entry is read', async () => {
    const bytes = await glossaryTemplate()
    const e = editor('Keep')
    e.setEditable(false)
    expect(await insertDocumentAutoText(e, bytes, 'Signature')).toBe(false)
    e.setEditable(true)
    setPermRegionsEnabled(e, true)
    expect(await insertDocumentAutoText(e, bytes, 'Signature')).toBe(false)
    expect(e.state.doc.textContent).toBe('Keep')
    setPermRegionsEnabled(e, false)
    const pending = insertDocumentAutoText(e, bytes, 'Signature')
    e.commands.setTextSelection(1)
    expect(await pending).toBe(false)
    expect(e.state.doc.textContent).toBe('Keep')
  })
  it('does not insert into a different document after async parsing starts', async () => {
    const e = editor('Old')
    const bytes = await glossaryTemplate()
    const pending = insertDocumentAutoText(e, bytes, 'Address')
    e.commands.setContent({
      type: 'doc',
      content: [{ type: 'docParagraph', content: [{ type: 'text', text: 'New' }] }],
    })
    expect(await pending).toBe(false)
    expect(e.state.doc.textContent).toBe('New')
  })
  it('preserves the glossary in DOCX and DOTX saves and persists inserted formatting', async () => {
    const original = await glossaryTemplate()
    const bytes = await templateAsDocx(await docxAsTemplate(original))
    const parsed = await parseDocx(bytes)
    expect(parsed.hasGlossary).toBe(true)
    const e = editor()
    e.commands.setContent(blocksToPmDoc(parsed.blocks) as never)
    e.commands.setTextSelection(e.state.doc.content.size - 1)
    expect(await insertDocumentAutoText(e, bytes, 'Signature')).toBe(true)
    const plan = pmDocToSavePlan(e.getJSON() as PmNode, parsed.blocks)
    const saved = await saveDocx(parsed, plan.saveBlocks)
    const reopened = await parseDocx(saved)
    const e2 = editor()
    e2.commands.setContent(blocksToPmDoc(reopened.blocks) as never)
    expect(e2.state.doc.textContent).toContain('Alex Doe')
    expect(await docxAutoTextEntries(saved)).toEqual(await docxAutoTextEntries(original))
    expect(await docxAutoTextEntries(await docxAsTemplate(saved))).toEqual(
      await docxAutoTextEntries(original),
    )
    expect(await documentAutoText(await buildBlankDocx())).toEqual([])
  })
})
