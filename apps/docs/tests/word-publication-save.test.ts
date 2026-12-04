import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Editor } from '@tiptap/core'
import JSZip from 'jszip'
import {
  buildBlankDocx,
  parseDocx,
  saveDocx,
  readSections,
  PAGE_MARK,
  SECTION_PAGES_MARK,
  type SaveBlock,
} from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import {
  collectFields,
  setFieldsLocked,
  unlinkFields,
  updateInlineFields,
} from '../src/renderer/editor/field-codes'
import { insertFieldChars } from '../src/renderer/editor/field-chars'
import { hfSubExtensions, hfDocJson, hfValueFromDoc } from '../src/renderer/editor/hf-editor'
import { hfFieldNumbersKey } from '../src/renderer/editor/hf-field-lock'
import { setPermRegionsEnabled } from '../src/renderer/editor/perm-regions'
import { inlineFieldValue } from '../src/renderer/editor/field-value'
import { loadDesignDefault, saveFontDefault, withDesignDefault } from '../src/renderer/design-default'
import { setModuleLang } from '../src/renderer/i18n/locale'

const editors: Editor[] = []
beforeEach(() => setModuleLang('en'))
afterEach(() => {
  editors.splice(0).forEach((e) => e.destroy())
  localStorage.clear()
})
function make(content: unknown, extensions = editorExtensions): Editor {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions,
    content: content as never,
  })
  editors.push(editor)
  return editor
}
async function fileRoundTrip(bytes: Uint8Array, name: string) {
  const dir = await mkdtemp(join(tmpdir(), 'word-publication-'))
  const path = join(dir, name)
  await writeFile(path, bytes)
  return new Uint8Array(await readFile(path))
}
const keep = (parsed: Awaited<ReturnType<typeof parseDocx>>): SaveBlock[] =>
  parsed.blocks
    .filter((b) => !b.hidden && b.docxIndex !== null)
    .map((b) => ({ kind: 'original', docxIndex: b.docxIndex! }))

describe('ordinary publication save/reopen', () => {
  it('inserts typed field characters, updates once, unlinks, and leaves blocked documents unchanged', async () => {
    const original = await fileRoundTrip(await buildBlankDocx(), 'Typed field.docx')
    const parsed = await parseDocx(original)
    const editor = make(blocksToPmDoc(parsed.blocks))
    editor.commands.setTextSelection(1)
    const key = new KeyboardEvent('keydown', {
      key: 'F9',
      code: 'F9',
      ctrlKey: true,
      cancelable: true,
    })
    expect(editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, key))).toBe(true)
    expect(editor.state.selection.from).toBe(2)
    expect(collectFields(editor.state.doc)).toHaveLength(1)
    editor.view.dispatch(editor.state.tr.insertText('DATE \\@ "yyyy-MM-dd"'))
    const pending = pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks)
    const typed = await parseDocx(
      await fileRoundTrip(await saveDocx(parsed, pending.saveBlocks), 'Saved typed field.docx'),
    )
    expect(typed.blocks[0].runs![0]).toMatchObject({
      instrField: 'DATE \\@ "yyyy-MM-dd"',
      fldDirty: true,
    })
    expect(
      updateInlineFields(editor, (instr) =>
        inlineFieldValue(instr, {
          page: 1,
          total: 1,
          fileName: 'Typed field.docx',
          lang: 'en',
          now: new Date(2026, 11, 4, 10),
        }),
      ),
    ).toBe(1)
    expect(editor.state.doc.textContent).toBe('2026-12-04')
    expect(unlinkFields(editor, collectFields(editor.state.doc)[0])).toBe(1)
    expect(collectFields(editor.state.doc)).toHaveLength(0)
    editor.commands.undo()
    expect(collectFields(editor.state.doc)).toHaveLength(1)
    editor.setEditable(false)
    expect(insertFieldChars(editor)).toBe(false)
    expect(unlinkFields(editor)).toBe(0)
    editor.setEditable(true)
    editor.commands.setContent({ type: 'doc', content: [{ type: 'docParagraph' }] })
    setPermRegionsEnabled(editor, true)
    expect(insertFieldChars(editor)).toBe(false)
  })

  it('locks live header page atoms, saves their cached text, and restores live fields on unlock', async () => {
    const header = {
      text: '',
      paras: [{ runs: [{ text: `Page ${PAGE_MARK}, section ${SECTION_PAGES_MARK}` }] }],
    }
    const json = hfDocJson(header)
    const editor = make(json, hfSubExtensions as typeof editorExtensions)
    editor.view.dispatch(
      editor.state.tr.setMeta(hfFieldNumbersKey, { page: 'iv', total: '9', section: '4' }),
    )
    editor.commands.selectAll()
    expect(setFieldsLocked(editor, true)).toBe(2)
    expect(editor.state.doc.textContent).toBe('Page iv, section 4')
    const locked = hfValueFromDoc(editor.getJSON() as PmNode, header, json)
    const parsed = await parseDocx(await buildBlankDocx())
    const saved = await fileRoundTrip(
      await saveDocx(parsed, keep(parsed), { header: locked }),
      'Locked header.docx',
    )
    const zip = await JSZip.loadAsync(saved)
    const xml = await zip
      .file(Object.keys(zip.files).find((p) => /^word\/header\d*\.xml$/.test(p))!)!
      .async('string')
    expect(xml.match(/w:fldLock="true"/g)).toHaveLength(2)
    expect(xml).toContain('iv')
    editor.commands.selectAll()
    expect(setFieldsLocked(editor, false)).toBe(2)
    expect(editor.getJSON().content![0].content!.filter((n) => n.type === 'hfField')).toHaveLength(
      2,
    )
    editor.commands.selectAll()
    expect(unlinkFields(editor)).toBe(2)
    expect(editor.state.doc.textContent).toBe('Page iv, section 4')
  })

  it('writes page setup and header references when an ordinary document had no sectPr', async () => {
    const bytes = await buildDocx({ bodyXml: '<w:p><w:r><w:t>Publication body</w:t></w:r></w:p>' })
    const zip = await JSZip.loadAsync(bytes)
    zip.file(
      'word/document.xml',
      (await zip.file('word/document.xml')!.async('string')).replace(
        /<w:sectPr\b[^>]*(?:\/>|>[\s\S]*?<\/w:sectPr>)/g,
        '',
      ),
    )
    const parsed = await parseDocx(
      await fileRoundTrip(await zip.generateAsync({ type: 'uint8array' }), 'No section.docx'),
    )
    const section = { ...readSections(parsed)[0].settings, marginLeft: 1800 }
    const saved = await fileRoundTrip(
      await saveDocx(parsed, keep(parsed), { section, header: { text: 'Publication header' } }),
      'Section restored.docx',
    )
    const reopened = await parseDocx(saved)
    expect(readSections(reopened)[0].settings.marginLeft).toBe(1800)
    const out = await JSZip.loadAsync(saved)
    expect(await out.file('word/document.xml')!.async('string')).toContain('<w:headerReference')
    expect(
      reopened.blocks.find((b) => b.runs?.some((r) => r.text === 'Publication body')),
    ).toBeTruthy()
  })

  it('applies the kept font to new blank documents through their own default style', async () => {
    saveFontDefault({ latin: 'Georgia', sizeHalfPoints: 28, italic: true })
    const bytes = await withDesignDefault(await buildBlankDocx(), loadDesignDefault())
    const parsed = await parseDocx(await fileRoundTrip(bytes, 'Font default.docx'))
    expect([...parsed.styles.values()].find((s) => s.isDefault)?.display).toMatchObject({
      fontAscii: 'Georgia',
      sizeHalfPoints: 28,
      italic: true,
    })
  })

  it('formats field options without inventing timestamps or exposing managed file paths', () => {
    const ctx = {
      page: 4,
      total: 12,
      fileName: 'Publication.docx',
      lang: 'en',
      now: new Date(2026, 11, 4, 13, 5),
    }
    expect(inlineFieldValue('PAGE \\* ROMAN', ctx)).toBe('IV')
    expect(inlineFieldValue('NUMPAGES \\# "0.00"', ctx)).toBe('12.00')
    expect(inlineFieldValue('DATE \\@ "yyyy-MM-dd"', ctx)).toBe('2026-12-04')
    expect(inlineFieldValue('CREATEDATE', ctx)).toBe('')
    expect(
      inlineFieldValue('CREATEDATE \\@ "yyyy"', { ...ctx, created: '2020-07-01T12:00:00Z' }),
    ).toBe('2020')
    expect(inlineFieldValue('FILENAME \\p \\* Upper', ctx)).toBe('PUBLICATION.DOCX')
    expect(
      inlineFieldValue('FILENAME \\p', { ...ctx, localPath: 'D:/Work/Publication.docx' }),
    ).toBe('D:/Work/Publication.docx')
  })
})
