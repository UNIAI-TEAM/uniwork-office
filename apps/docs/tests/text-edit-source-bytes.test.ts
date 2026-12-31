import { Editor } from '@tiptap/core'
import JSZip from 'jszip'
import { parseDocx, saveDocx } from '@genoffice/docx-engine'
import { expect, it } from 'vitest'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc, pmDocToSavePlan, type PmNode } from '../src/renderer/editor/convert'
import { toggleCheckboxAt } from '../src/renderer/editor/checkbox-toggle'
import { editorExtensions } from '../src/renderer/editor/extensions'

const COMMENTED =
  '<w:commentRangeStart w:id="0"/><w:r w:rsidR="00AB"><w:t>noted</w:t></w:r><w:commentRangeEnd w:id="0"/>' +
  '<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="0"/></w:r>'

async function edited(
  bodyXml: string,
  edit: (editor: Editor) => void,
  onSaved?: (screen: PmNode, reread: PmNode) => void,
): Promise<string> {
  const parsed = await parseDocx(await buildDocx({ bodyXml }))
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  edit(editor)
  const screen = editor.getJSON() as PmNode
  const plan = pmDocToSavePlan(screen, parsed.blocks)
  const saved = await saveDocx(parsed, plan.saveBlocks)
  if (onSaved) {
    editor.commands.setContent(blocksToPmDoc((await parseDocx(saved)).blocks) as never)
    onSaved(screen, editor.getJSON() as PmNode)
  }
  editor.destroy()
  const zip = await JSZip.loadAsync(saved)
  return zip.file('word/document.xml')!.async('string')
}

const body = `<w:p w:rsidR="00CD"><w:r><w:t xml:space="preserve">one two </w:t></w:r>${COMMENTED}</w:p>`

it('typing keeps the rest of the paragraph as it was in the file', async () => {
  const xml = await edited(body, (e) => e.view.dispatch(e.state.tr.insertText('X', 4)))
  expect(xml).toContain(body.replace('one two', 'oneX two'))
})

it('typing inside a content control keeps the control and the paragraph', async () => {
  const control = `<w:sdt><w:sdtPr><w:tag w:val="t"/></w:sdtPr><w:sdtContent>${body}</w:sdtContent></w:sdt>`
  const xml = await edited(control, (e) => e.view.dispatch(e.state.tr.insertText('X', 4)))
  expect(xml).toContain(control.replace('one two', 'oneX two'))
})

it('formatting changed together with the text is saved', async () => {
  const xml = await edited(body, (e) => {
    e.view.dispatch(e.state.tr.insertText('X', 4))
    e.view.dispatch(e.state.tr.addMark(1, 4, e.schema.marks.bold.create()))
  })
  expect(xml).toContain('<w:b/>')
  expect(xml).toContain('X two ')
})

it('a comment removed together with a text edit leaves no anchor', async () => {
  const xml = await edited(body, (e) => {
    const { doc, schema } = e.state
    e.view.dispatch(e.state.tr.removeMark(0, doc.content.size, schema.marks.comment))
    e.view.dispatch(e.state.tr.insertText('X', 4))
  })
  expect(xml).toContain('oneX two noted')
  expect(xml).not.toMatch(/<w:comment(?:Range|Reference)/)
})

it('a split paragraph writes its permission markers once', async () => {
  const open = `<w:p><w:permStart w:id="7" w:edGrp="everyone"/><w:r><w:t>one two</w:t></w:r><w:permEnd w:id="7"/></w:p>`
  const xml = await edited(open, (e) => e.view.dispatch(e.state.tr.split(4)))
  expect(xml.match(/<w:permStart/g)).toHaveLength(1)
  expect(xml.match(/<w:permEnd/g)).toHaveLength(1)
})

it.each([
  ['heading', '<w:pPr><w:pStyle w:val="Heading1"/><w:spacing w:before="120"/></w:pPr>'],
  ['auto spacing', '<w:pPr><w:spacing w:beforeAutospacing="1" w:afterAutospacing="1"/></w:pPr>'],
  ['mark formatting', '<w:pPr><w:rPr><w:color w:val="FF0000"/><w:sz w:val="40"/></w:rPr></w:pPr>'],
])('typing keeps the source bytes of a paragraph with %s', async (_name, pPr) => {
  const para = `<w:p w:rsidR="00CD">${pPr}<w:r w:rsidR="00AB"><w:t>one two</w:t></w:r></w:p>`
  const xml = await edited(para, (e) => e.view.dispatch(e.state.tr.insertText('X', 4)))
  expect(xml).toContain(para.replace('one two', 'oneX two'))
})

it.each([
  ['spaceBeforeAuto', false, 'w:beforeAutospacing="0"'],
  ['spaceAfterAuto', false, 'w:afterAutospacing="0"'],
  ['textDirection', 'tbRl', '<w:textDirection w:val="tbRl"/>'],
])('%s changed together with the text is saved and reads back', async (attr, value, written) => {
  const xml = await edited(
    '<w:p><w:r><w:t>apple</w:t></w:r></w:p>',
    (e) => {
      e.view.dispatch(e.state.tr.insertText(' one', 6))
      e.view.dispatch(e.state.tr.setNodeAttribute(0, attr, value))
    },
    (screen, reread) => {
      expect(reread.content![0].attrs![attr]).toEqual(screen.content![0].attrs![attr])
    },
  )
  expect(xml).toContain('apple one')
  expect(xml).toContain(written)
})

it('a tracked format change accepted together with a text edit does not come back', async () => {
  const change =
    '<w:rPrChange w:id="3" w:author="Author" w:date="2026-01-01T00:00:00Z"><w:rPr/></w:rPrChange>'
  const para = `<w:p><w:r><w:rPr><w:b/>${change}</w:rPr><w:t>one two</w:t></w:r></w:p>`
  const xml = await edited(para, (e) => {
    const { doc, schema } = e.state
    e.view.dispatch(e.state.tr.removeMark(0, doc.content.size, schema.marks.rprChange))
    e.view.dispatch(e.state.tr.insertText('X', 4))
  })
  expect(xml).toContain('oneX two')
  expect(xml).not.toContain('<w:rPrChange')
})

it('text typed after a tab keeps its run formatting', async () => {
  const para =
    '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>a</w:t><w:tab/></w:r><w:r><w:t>cd</w:t></w:r></w:p>'
  const xml = await edited(para, (e) => e.view.dispatch(e.state.tr.insertText('X', 3)))
  expect(xml).toMatch(/<w:b\/><\/w:rPr>(?:(?!<\/w:r>).)*X<\/w:t>/)
})

it('an inline content control without an id is not written twice', async () => {
  const control = '<w:sdt><w:sdtPr><w:tag w:val="t"/></w:sdtPr><w:sdtContent/></w:sdt>'
  const para = `<w:p><w:r><w:t>one two</w:t></w:r>${control}</w:p>`
  const xml = await edited(para, (e) => e.view.dispatch(e.state.tr.insertText('X', 4)))
  expect(xml).toContain(para.replace('one two', 'oneX two'))
  expect(xml.match(/<w:sdt>/g)).toHaveLength(1)
})

it.each([
  ['bound to stored data', '<w:dataBinding w:xpath="/a" w:storeItemID="{A}"/>'],
  ['showing its placeholder', '<w:showingPlcHdr/>'],
])('text typed into a control %s is not left inside it', async (_name, prop) => {
  const run = '<w:r><w:t>one two</w:t></w:r>'
  const para = `<w:p><w:sdt><w:sdtPr>${prop}</w:sdtPr><w:sdtContent>${run}</w:sdtContent></w:sdt></w:p>`
  const xml = await edited(para, (e) => e.view.dispatch(e.state.tr.insertText('X', 4)))
  expect(xml).toContain('oneX two')
  expect(xml).not.toContain('<w:sdt>')
})

const retype = (editor: Editor) => editor.view.dispatch(editor.state.tr.insertText('XY', 1, 3))

it('a replacement across a bookmark start is not written in front of the bookmark', async () => {
  const para =
    '<w:p><w:r><w:t>A</w:t></w:r><w:bookmarkStart w:id="1" w:name="mark"/>' +
    '<w:r><w:t>B</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>'
  const xml = await edited(para, retype)
  // the rebuild collapses a bookmark to a point at the start of the paragraph
  expect(xml).toMatch(/<w:p><w:bookmarkStart [^>]*\/><w:bookmarkEnd [^>]*\/><w:r>/)
  expect(xml).toContain('>XY</w:t>')
})

it('a rewritten bookmarked word is not left partly in front of its bookmark', async () => {
  const para =
    '<w:p><w:r><w:t xml:space="preserve">see </w:t></w:r><w:bookmarkStart w:id="1" w:name="mark"/>' +
    '<w:r><w:t>cat</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>'
  const xml = await edited(para, (e) => e.view.dispatch(e.state.tr.insertText('scab', 5, 8)))
  expect(xml).toMatch(/<w:p><w:bookmarkStart [^>]*\/><w:bookmarkEnd [^>]*\/><w:r>/)
  expect(xml).toContain('>see scab</w:t>')
})

it('a toggled checkbox control saves its state with the glyph', async () => {
  const para =
    '<w:p><w:sdt><w:sdtPr><w:id w:val="5"/><w14:checkbox><w14:checked w14:val="0"/>' +
    '<w14:checkedState w14:val="2612"/><w14:uncheckedState w14:val="2610"/></w14:checkbox>' +
    '</w:sdtPr><w:sdtContent><w:r><w:t>☐</w:t></w:r></w:sdtContent></w:sdt>' +
    '<w:r><w:t xml:space="preserve"> agree</w:t></w:r></w:p>'
  let reread: PmNode | undefined
  const xml = await edited(
    para,
    (e) => e.view.dispatch(toggleCheckboxAt(e.state, 1, 'after')!),
    (_screen, doc) => (reread = doc),
  )
  expect(xml).toContain('<w14:checked w14:val="1"/>')
  expect(reread!.content![0].content![0].text).toBe('☒')
})

const dropdown =
  '<w:sdt><w:sdtPr><w:id w:val="101"/><w:dropDownList><w:listItem w:value="Basic"/></w:dropDownList>' +
  '</w:sdtPr><w:sdtContent><w:r><w:t>Basic</w:t></w:r></w:sdtContent></w:sdt>'
const form = `<w:p><w:r><w:t xml:space="preserve">Grant </w:t></w:r>${dropdown}</w:p>`
const block = (inner: string) =>
  `<w:sdt><w:sdtPr><w:id w:val="900"/></w:sdtPr><w:sdtContent>${inner}</w:sdtContent></w:sdt>`
const plain = '<w:p><w:r><w:t>Other</w:t></w:r></w:p>'

it.each([
  ['the only paragraph', block(form), 1],
  ['the first paragraph', block(form + plain), 1],
  ['the last paragraph', block(plain + form), 8],
])(
  'a dropdown in %s of a block control survives bolding another word',
  async (_name, body, from) => {
    const xml = await edited(body, (e) =>
      e.view.dispatch(e.state.tr.addMark(from, from + 5, e.schema.marks.bold.create())),
    )
    expect(xml).toContain('<w:b/>')
    expect(xml).toMatch(/<w:dropDownList>.*<w:sdtContent><w:r><w:t[^>]*>Basic<\/w:t>/)
    expect(xml).toContain('<w:id w:val="900"/>')
    expect(xml.match(/<w:sdt>/g)).toHaveLength(2)
  },
)

it('a control nested in an inline control survives bolding another word', async () => {
  const outer =
    '<w:sdt><w:sdtPr><w:id w:val="102"/></w:sdtPr><w:sdtContent>' +
    `<w:r><w:t xml:space="preserve">type: </w:t></w:r>${dropdown}</w:sdtContent></w:sdt>`
  const xml = await edited(
    `<w:p><w:r><w:t xml:space="preserve">Grant </w:t></w:r>${outer}</w:p>`,
    (e) => e.view.dispatch(e.state.tr.addMark(1, 6, e.schema.marks.bold.create())),
  )
  expect(xml).toContain('<w:b/>')
  expect(xml).toMatch(/<w:id w:val="102"\/>.*type: <\/w:t><\/w:r><w:sdt><w:sdtPr><w:id w:val="101"/)
  expect(xml.match(/<\/w:sdtContent><\/w:sdt>/g)).toHaveLength(2)
})
