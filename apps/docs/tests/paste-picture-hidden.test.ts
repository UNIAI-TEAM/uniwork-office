/** A copy with hidden words is never drawn into a picture, which Mind could look at. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blockPictureSource } from '../src/renderer/ai/tools'
import { serializeRangeToHtml } from '../src/renderer/ai/protocol'
import { availableFlavors } from '../src/renderer/components/PasteSpecialDialog'
import { pastePayload } from '../src/renderer/editor/paste-actions'
import { collectTocEntries, tocFieldNodes } from '../src/renderer/editor/toc-update'
import { hide, rangeOf } from './helpers/hidden-editor'
import { mountAppOn } from './helpers/mount-app'

// jsdom draws nothing: what is asked to be drawn is kept, and a dot comes back
const drawn: string[] = []
vi.mock('../src/renderer/editor/paste-picture', () => ({
  clipboardPicture: async (html: string) => {
    drawn.push(html)
    const dataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    return { dataUrl, size: { width: 1, height: 1 } }
  },
}))

class FakeDataTransfer {
  private data = new Map<string, string>()
  items = []
  files = []
  setData(type: string, value: string) {
    this.data.set(type, value)
  }
  getData(type: string) {
    return this.data.get(type) ?? ''
  }
}
class FakeClipboardEvent extends Event {
  clipboardData: FakeDataTransfer | null
  constructor(type: string, init?: EventInit & { clipboardData?: FakeDataTransfer }) {
    super(type, init)
    this.clipboardData = init?.clipboardData ?? null
  }
}
const g = globalThis as Record<string, unknown>
g.DataTransfer = FakeDataTransfer
g.ClipboardEvent = FakeClipboardEvent
// jsdom measures no text, and a paste scrolls to the caret
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
Range.prototype.getBoundingClientRect ??= () =>
  ({ top: 0, bottom: 0, left: 0, right: 0 }) as DOMRect

const GO = 'xmlns:go="https://genspark.ai/genoffice/redaction/2026"'
const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`
const hidden = (text: string) =>
  `<w:r><w:rPr><w:bdr w:val="single" w:sz="6" w:color="6B4FC0"/><go:redact ${GO} w:label="x"/></w:rPr><w:t>${text}</w:t></w:r>`
const WPS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape'
const box = (inner: string) =>
  `<w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps" xmlns:wps="${WPS}"><w:drawing>` +
  '<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>' +
  '<wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>' +
  '<wp:extent cx="2000000" cy="900000"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="1" name="Box"/>' +
  `<a:graphic><a:graphicData uri="${WPS}"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2000000" cy="900000"/></a:xfrm>` +
  '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr>' +
  `<wps:txbx><w:txbxContent>${inner}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice></mc:AlternateContent></w:r>`
const cell = (c: string) => `<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>${c}</w:tc>`
const tbl = (c: string) =>
  `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr>${c}</w:tr></w:tbl>`

const BODY =
  `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${run('Plan ')}${hidden('HEADWORD')}</w:p>` +
  `<w:p>${run('open SECRET tail')}</w:p>` +
  `<w:p>${run('See ')}${box(`<w:p>${hidden('BOXWORD')}</w:p>`)}</w:p>` +
  tbl(cell(tbl(cell(`<w:p>${hidden('NESTWORD')}</w:p>`)) + '<w:p/>')) +
  `<w:p>${run('here ')}</w:p>`

let app: Awaited<ReturnType<typeof mountAppOn>>
let editor: Editor

beforeEach(async () => {
  localStorage.clear()
  drawn.length = 0
  app = await mountAppOn(await buildDocx({ bodyXml: BODY }))
  editor = app.editor
  const secret = rangeOf(editor, 'SECRET')
  hide(editor, secret.from, secret.to)
}, 60_000)

afterEach(() => app.close())

const blocks = () => {
  const out: Array<{ type: string; from: number; to: number; text: string }> = []
  editor.state.doc.forEach((node, from) =>
    out.push({
      type: node.type.name,
      from,
      to: from + node.nodeSize,
      text: node.textContent,
    }),
  )
  return out
}

/** copies a range as the editor does, then puts the caret after "here " */
function copy({ from, to }: { from: number; to: number }) {
  const { dom, text } = editor.view.serializeForClipboard(editor.state.doc.slice(from, to))
  editor.view.focus()
  editor.commands.setTextSelection(rangeOf(editor, 'here ').to)
  return { html: dom.innerHTML, text, image: null }
}

const pictureMindCanOpen = () =>
  blocks().some((_block, i) => blockPictureSource(editor, i) !== null)

const copies: Array<[string, () => { from: number; to: number }]> = [
  ['a hidden word', () => rangeOf(editor, 'SECRET')],
  ['a text box with a hidden word', () => blocks().find((b) => b.type === 'docProtected')!],
  [
    'a table holding a table with a hidden word',
    () => blocks().find((b) => b.type === 'docTable')!,
  ],
  [
    'a contents line over a hidden heading',
    () => {
      editor.commands.insertContentAt(0, tocFieldNodes(collectTocEntries(editor)) as never)
      return blocks()[0]!
    },
  ],
]

describe.each(copies)('a copy of %s', (_name, range) => {
  it('is not pasted as a picture', async () => {
    const copied = copy(range())
    expect(await pastePayload(editor, copied, 'picture')).toBe(false)
    expect(drawn).toEqual([])
    expect(pictureMindCanOpen()).toBe(false)
    expect(availableFlavors(copied)).not.toContain('picture')
  })

  it('brings no unhidden word in as text only', async () => {
    const mindReads = () =>
      serializeRangeToHtml(editor, 0, editor.state.doc.childCount - 1).match(
        /SECRET|BOXWORD|NESTWORD|HEADWORD/g,
      )?.length ?? 0
    const copied = copy(range())
    const before = mindReads()
    await pastePayload(editor, copied, 'text')
    expect(mindReads()).toBe(before)
  })
})

it('a copy with nothing hidden is still pasted as a picture', async () => {
  const copied = copy(rangeOf(editor, 'open'))
  expect(availableFlavors(copied)).toContain('picture')
  expect(await pastePayload(editor, copied, 'picture')).toBe(true)
  expect(drawn).toHaveLength(1)
  expect(pictureMindCanOpen()).toBe(true)
})
