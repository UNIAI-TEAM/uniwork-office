/**
 * A block inserted or deleted as a whole keeps its content through Accept,
 * Reject and save: inside a content control with several paragraphs, as the
 * only block of the document, and with text or fields of its own.
 */
import { Editor } from '@tiptap/core'
import { parseDocx, saveDocx } from '@genoffice/docx-engine'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import {
  buildDocx,
  IMAGE_PARAGRAPH_XML,
} from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import {
  acceptAllRevisions,
  collectRevisions,
  rejectAllRevisions,
  type TrackChangesStorage,
} from '../src/renderer/editor/revisions'

const RECORD = 'w:author="A" w:date="2026-11-26T00:00:00Z"'
const DRAWING_RUN = IMAGE_PARAGRAPH_XML.replace(/^<w:p>/, '').replace(/<\/w:p>$/, '')
const picture = (kind: 'ins' | 'del') =>
  `<w:p><w:pPr><w:rPr><w:${kind} w:id="8" ${RECORD}/></w:rPr></w:pPr>` +
  `<w:${kind} w:id="7" ${RECORD}>${DRAWING_RUN}</w:${kind}></w:p>`
const text = (value: string) => `<w:p><w:r><w:t>${value}</w:t></w:r></w:p>`
const control = (inner: string) =>
  `<w:sdt><w:sdtPr><w:tag w:val="box"/><w:id w:val="5"/></w:sdtPr><w:sdtContent>${inner}</w:sdtContent></w:sdt>`

async function xmlOf(bytes: Uint8Array): Promise<string> {
  const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string')
  const parsed = new DOMParser().parseFromString(xml, 'application/xml')
  expect(parsed.querySelector('parsererror')).toBeNull()
  return xml
}

async function open(source: Uint8Array) {
  const parsed = await parseDocx(source)
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  const save = async () =>
    saveDocx(parsed, pmDocToSavePlan(editor.getJSON() as PmNode, parsed.blocks).saveBlocks)
  return { parsed, editor, save }
}

describe('a whole-block change in a content control with several paragraphs', () => {
  for (const kind of ['ins', 'del'] as const)
    for (const at of [0, 1, 2]) {
      const members = [text('One'), text('Two')]
      members.splice(at, 0, picture(kind))
      const body = text('Before') + control(members.join('')) + text('After')

      it(`saves an untouched ${kind} picture at ${at} as it was, also beside an edit`, async () => {
        const { editor, save } = await open(await buildDocx({ bodyXml: body, withImage: true }))
        editor.commands.insertContentAt(1, 'X')
        const xml = await xmlOf(await save())
        expect(xml).toContain(control(members.join('')))
        expect(xml).toContain('XBefore')
        editor.destroy()
      })

      it(`resolves the ${kind} picture at ${at} and keeps the control`, async () => {
        for (const mode of ['accept', 'reject'] as const) {
          const { editor, save } = await open(await buildDocx({ bodyXml: body, withImage: true }))
          if (mode === 'accept') acceptAllRevisions(editor)
          else rejectAllRevisions(editor)
          expect(collectRevisions(editor.state.doc)).toEqual([])
          const xml = await xmlOf(await save())
          const kept = (kind === 'ins') === (mode === 'accept')
          expect(xml.match(/<w:drawing>/g)?.length ?? 0).toBe(kept ? 1 : 0)
          expect(xml).not.toMatch(/<w:(?:ins|del)\b/)
          expect(xml).toMatch(/<w:sdt>[\s\S]*One[\s\S]*Two[\s\S]*<\/w:sdt>[\s\S]*After/)
          editor.destroy()
        }
      })
    }

  for (const [spelling, spell] of [
    ['as Word does', (xml: string) => xml],
    [
      'with blanks in its tags',
      (xml: string) =>
        xml.replace('<w:sdtContent>', '<w:sdtContent >').replace('<w:sdt>', '<w:sdt >'),
    ],
  ] as const)
    it(`deletes a picture of a control written ${spelling} under Track Changes and reopens it`, async () => {
      for (const members of [
        [IMAGE_PARAGRAPH_XML, text('One'), text('Two')],
        [text('One'), IMAGE_PARAGRAPH_XML, text('Two')],
        [text('One'), text('Two'), IMAGE_PARAGRAPH_XML],
      ]) {
        const first = await open(
          await buildDocx({ bodyXml: spell(control(members.join(''))), withImage: true }),
        )
        const tracking = first.editor.storage.trackChanges as TrackChangesStorage
        tracking.enabled = true
        tracking.author = 'A'
        let picturePos = -1
        first.editor.state.doc.descendants((node, pos) => {
          if (node.type.name === 'docInlineImage') picturePos = pos
        })
        first.editor.commands.setNodeSelection(picturePos)
        first.editor.commands.deleteSelection()
        const saved = await first.save()
        await xmlOf(saved)
        first.editor.destroy()
        const runs = (await parseDocx(saved)).blocks.flatMap((b) => b.runs ?? [])
        expect(runs.filter((r) => r.image && r.del)).toHaveLength(1)
        for (const [resolve, drawings] of [
          [acceptAllRevisions, 0],
          [rejectAllRevisions, 1],
        ] as const) {
          const again = await open(saved)
          resolve(again.editor)
          const xml = await xmlOf(await again.save())
          expect(xml.match(/<w:drawing>/g)?.length ?? 0).toBe(drawings)
          expect(xml).not.toMatch(/<w:(?:ins|del)\b/)
          expect(xml).toMatch(/<w:sdt ?>[\s\S]*One[\s\S]*Two[\s\S]*<\/w:sdt>/)
          again.editor.destroy()
        }
      }
    })
})

describe('a whole-block change that is the only block of a content control', () => {
  const table = '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  const nested = (inner: string) => control(control(inner))

  for (const kind of ['ins', 'del'] as const)
    for (const [name, wrap] of [
      ['one control', control],
      ['two controls', nested],
    ] as const)
      it(`keeps a ${kind} picture of the file in ${name} as it was beside an edit`, async () => {
        const body = text('Before') + wrap(picture(kind)) + text('After')
        const { editor, save } = await open(await buildDocx({ bodyXml: body, withImage: true }))
        editor.commands.insertContentAt(1, 'X')
        const saved = await save()
        expect(await xmlOf(saved)).toContain(wrap(picture(kind)))
        const again = (await parseDocx(saved)).blocks[1]!
        // a picture in the line is a run of its paragraph; the change is on the run
        expect(again.type).toBe('paragraph')
        expect(again.runs?.map((r) => [!!r.image, !!r[kind]])).toEqual([[true, true]])
        editor.destroy()
      })

  for (const [name, inner, type] of [
    ['picture', IMAGE_PARAGRAPH_XML, 'paragraph'],
    ['table', table, 'table'],
  ] as const)
    it(`deletes the ${name} inside the control and reopens it as deleted`, async () => {
      const parsed = await parseDocx(
        await buildDocx({ bodyXml: control(inner) + text('After'), withImage: true }),
      )
      const revision = { kind: 'del' as const, author: 'A', date: '2026-11-26T00:00:00Z' }
      const saved = await saveDocx(parsed, [
        { kind: 'original', docxIndex: 0, revision },
        { kind: 'original', docxIndex: 1 },
      ])
      const deleted = await xmlOf(saved)
      expect(deleted).toMatch(/<w:sdtContent><w:del [^>]*><w:(?:p|tbl)[\s>]/)
      expect(deleted.match(/<w:del\b/g)).toHaveLength(1)
      const block = (await parseDocx(saved)).blocks[0]!
      expect([block.type, block.blockRevision?.kind]).toEqual([type, 'del'])
      const untouched = await open(saved)
      untouched.editor.commands.insertContentAt(untouched.editor.state.doc.content.size - 1, 'X')
      expect(await xmlOf(await untouched.save())).toContain(
        /<w:sdt>[\s\S]*<\/w:sdt>/.exec(deleted)![0],
      )
      untouched.editor.destroy()
      const rejected = await open(saved)
      rejectAllRevisions(rejected.editor)
      expect(await xmlOf(await rejected.save())).toContain(control(inner))
      rejected.editor.destroy()
      const accepted = await open(saved)
      acceptAllRevisions(accepted.editor)
      const left = await xmlOf(await accepted.save())
      expect(left).not.toMatch(/<w:(?:drawing|tbl|del)\b/)
      expect(left).toContain('After')
      accepted.editor.destroy()
    })
})

describe('the last block of a document', () => {
  for (const [kind, resolve] of [
    ['del', acceptAllRevisions],
    ['ins', rejectAllRevisions],
  ] as const)
    it(`a ${kind} picture goes and an empty paragraph stays`, async () => {
      const { editor, save } = await open(
        await buildDocx({ bodyXml: picture(kind), withImage: true }),
      )
      resolve(editor)
      expect(collectRevisions(editor.state.doc)).toEqual([])
      const saved = await save()
      const xml = await xmlOf(saved)
      expect(xml).not.toMatch(/<w:(?:drawing|ins|del)\b/)
      expect((await parseDocx(saved)).blocks.filter((b) => !b.hidden)).toHaveLength(1)
      editor.destroy()
    })
})

describe('a deleted block that holds text and field code', () => {
  const field =
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o </w:instrText></w:r>' +
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Entry</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'
  const box =
    '<w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>Boxed</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r>'
  const body = `<w:p><w:r><w:t>Before</w:t></w:r>${box}${field}</w:p>`

  it('writes deleted text and Reject gives the same bytes back', async () => {
    const source = await buildDocx({
      bodyXml: body + text('After'),
      docRootExtraAttrs: ' xmlns:v="urn:schemas-microsoft-com:vml"',
    })
    const parsed = await parseDocx(source)
    const revision = { kind: 'del' as const, author: 'A', date: '2026-11-26T00:00:00Z' }
    const saved = await saveDocx(parsed, [
      { kind: 'original', docxIndex: 0, revision },
      { kind: 'original', docxIndex: 1 },
    ])
    const deleted = await xmlOf(saved)
    expect(deleted).toContain('<w:delText>Before</w:delText>')
    expect(deleted).toContain('<w:delText>Entry</w:delText>')
    expect(deleted).toContain('<w:delInstrText')
    expect(deleted).toContain(box)
    const { editor, save } = await open(saved)
    rejectAllRevisions(editor)
    expect(await xmlOf(await save())).toContain(body)
    editor.destroy()
  })
})

describe('a deleted table of contents in a content control', () => {
  let id = 20
  const del = (inner: string) => `<w:del w:id="${id++}" ${RECORD}>${inner}</w:del>`
  const entry = (i: number, last: boolean) =>
    `<w:p><w:pPr><w:rPr><w:del w:id="${id++}" ${RECORD}/></w:rPr></w:pPr>` +
    del(
      (i === 0
        ? '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:delInstrText> TOC </w:delInstrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>'
        : '') +
        `<w:r><w:delText>Entry ${i}</w:delText></w:r>` +
        (last ? '<w:r><w:fldChar w:fldCharType="end"/></w:r>' : ''),
    ) +
    '</w:p>'
  const source = (entries: number, rest = '') =>
    buildDocx({
      bodyXml:
        text('Before') +
        control(
          Array.from({ length: entries }, (_, i) => entry(i, i === entries - 1)).join('') + rest,
        ) +
        text('After'),
    })

  it('Accept All drops every entry and the empty control', async () => {
    const { editor, save } = await open(await source(2))
    acceptAllRevisions(editor)
    expect(collectRevisions(editor.state.doc)).toEqual([])
    const xml = await xmlOf(await save())
    expect(xml).not.toMatch(/Entry|<w:del\b|<w:delText|TOC|<w:sdt>/)
    expect(xml).toMatch(/Before[\s\S]*After/)
    editor.destroy()
  })

  it('Accept All keeps the control around what is left of it', async () => {
    const { editor, save } = await open(await source(2, text('Kept')))
    acceptAllRevisions(editor)
    const xml = await xmlOf(await save())
    expect(xml).not.toMatch(/Entry|<w:del\b|<w:delText/)
    expect(xml).toContain(control(text('Kept')))
    editor.destroy()
  })

  it('Reject All brings the entries back as live text', async () => {
    const { editor, save } = await open(await source(2))
    rejectAllRevisions(editor)
    const xml = await xmlOf(await save())
    expect(xml).not.toMatch(/<w:del\b|<w:delText|<w:delInstrText/)
    expect(xml).toContain('<w:t>Entry 0</w:t>')
    expect(xml).toContain('<w:t>Entry 1</w:t>')
    expect(xml).toMatch(/<w:sdt>[\s\S]*TOC[\s\S]*<\/w:sdt>/)
    editor.destroy()
  })
})
