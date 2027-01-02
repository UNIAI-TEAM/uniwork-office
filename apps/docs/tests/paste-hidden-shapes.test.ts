/**
 * Pastes of a copy with hidden words into, or out of, the shapes that hold text
 * but no Hide from AI mark: nested tables, text boxes, cells edited in place.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { serializeRangeToHtml } from '../src/renderer/ai/protocol'
import { setToastEmitter } from '../src/renderer/components/toast-bus'
import { pastePayload } from '../src/renderer/editor/paste-actions'
import { t } from '../src/renderer/i18n/locale'
import { pasteMatchStyle } from '../src/main/paste-match-style'
import { hide, rangeOf } from './helpers/hidden-editor'
import { mountAppOn } from './helpers/mount-app'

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
  clearData() {
    this.data.clear()
  }
  get types() {
    return [...this.data.keys()]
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
const nestedIn = (first: string, inner: string) =>
  tbl(cell(`<w:p>${run(first)}</w:p>` + tbl(cell(`<w:p>${inner}</w:p>`)) + '<w:p/>'))

const BODY =
  `<w:p>${run('open SECRET tail')}</w:p>` +
  `<w:p>${run('two  spaces')}<w:r><w:tab/></w:r>${run('tab  ')}${run('MASKED')}${run('  end  ')}</w:p>` +
  nestedIn('outerhidden', run('inpub ') + hidden('NESTWORD')) +
  nestedIn('outerpublic', run('freeword')) +
  tbl(
    cell(`<w:p>${run('cellpub ')}${box(`<w:p>${run('cbpub ')}${hidden('CELLBOX')}</w:p>`)}</w:p>`),
  ) +
  `<w:p>${run('See ')}${box(`<w:p>${run('boxpub ')}${hidden('BOXWORD')}</w:p>`)}</w:p>` +
  `<w:p>${run('Also ')}${box(`<w:p>${run('otherbox ')}</w:p>`)}</w:p>` +
  `<w:p>${run('here ')}</w:p>` +
  '<w:p/>'

let app: Awaited<ReturnType<typeof mountAppOn>>
let editor: Editor
let menuCommand: (command: string, payload?: string) => void
const toasts: string[] = []
let dropToasts: () => void

beforeEach(async () => {
  localStorage.clear()
  toasts.length = 0
  app = await mountAppOn(await buildDocx({ bodyXml: BODY }), {
    onMenuCommand: (handler: typeof menuCommand) => {
      menuCommand = handler
      return () => {}
    },
  })
  editor = app.editor
  dropToasts = setToastEmitter((toast) => toasts.push(toast.text))
  for (const word of ['SECRET', 'MASKED']) {
    const { from, to } = rangeOf(editor, word)
    hide(editor, from, to)
  }
}, 60_000)

afterEach(() => {
  dropToasts()
  app.close()
  vi.restoreAllMocks()
})

const everything = () => serializeRangeToHtml(editor, 0, editor.state.doc.childCount - 1)
/** how often a word is in what Mind's read_blocks sends */
const mindReads = (word: string) => everything().split(word).length - 1

const blocks = () => {
  const out: Array<{ type: string; from: number; to: number; json: string }> = []
  editor.state.doc.forEach((node, from) =>
    out.push({
      type: node.type.name,
      from,
      to: from + node.nodeSize,
      json: JSON.stringify(node.toJSON()),
    }),
  )
  return out
}
const blockWith = (word: string) => blocks().find((b) => b.json.includes(word))!
const snapshot = () => JSON.stringify(editor.state.doc.toJSON())

/** what a copy of the range puts on the clipboard, as copying a selection of it does */
function copyOf({ from, to }: { from: number; to: number }) {
  const { dom, text } = editor.view.serializeForClipboard(editor.state.doc.slice(from, to, true))
  return { html: dom.innerHTML, text, image: null }
}
type Copy = ReturnType<typeof copyOf>

const caretAfter = (word: string) => {
  editor.view.focus()
  editor.commands.setTextSelection(rangeOf(editor, word).to)
}
const caretOnEmptyLine = () => {
  editor.view.focus()
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
}

/** the browser's paste event on `target`; true when the editor stopped it */
function domPaste({ html, text }: Copy, target: Element = editor.view.dom) {
  const data = new FakeDataTransfer()
  data.setData('text/html', html)
  data.setData('text/plain', text)
  const event = new FakeClipboardEvent('paste', {
    clipboardData: data,
    bubbles: true,
    cancelable: true,
  })
  target.dispatchEvent(event)
  return event.defaultPrevented
}
const holdShift = () =>
  editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Shift', keyCode: 16, shiftKey: true, bubbles: true }),
  )

/** the in-place cell of the public nested table, focused as a click would */
function nestedCell(): HTMLElement {
  const td = [...editor.view.dom.querySelectorAll<HTMLElement>('.doc-nested-table td')].find(
    (el) => el.textContent === 'freeword',
  )!
  expect(td.getAttribute('contenteditable')).toBe('true')
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.spyOn(document, 'activeElement', 'get').mockReturnValue(td)
  return td
}

/** jsdom has no execCommand: insertText appends to the focused element, as typing would */
function fakeInsertText() {
  const execCommand = vi.fn((_command: string, _ui: boolean, value: string) => {
    const active = document.activeElement as HTMLElement
    if (active instanceof HTMLInputElement) active.value += value
    else {
      active.querySelector('span')!.textContent += value
      active.dispatchEvent(new Event('input', { bubbles: true }))
    }
    return true
  })
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand })
  return execCommand
}

const matchStyle = (copied: Copy) =>
  pasteMatchStyle(
    { send: (_channel, command, payload) => menuCommand(command, payload) },
    { readHTML: () => copied.html, readText: () => copied.text },
  )

describe('a cell edited in place keeps no mark', () => {
  it('Paste and Match Style refuses hidden words there', () => {
    const copied = copyOf(rangeOf(editor, 'SECRET'))
    const td = nestedCell()
    const insert = fakeInsertText()
    const before = snapshot()
    matchStyle(copied)
    td.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    expect(insert).not.toHaveBeenCalled()
    expect(snapshot()).toBe(before)
    expect(mindReads('SECRET')).toBe(0)
    expect(toasts).toHaveLength(1)
  })

  it.each([false, true])('the browser paste there is stopped (Shift %s)', (shift) => {
    const copied = copyOf(rangeOf(editor, 'SECRET'))
    const td = nestedCell()
    const before = snapshot()
    if (shift) holdShift()
    expect(domPaste(copied, td.querySelector('span')!)).toBe(true)
    expect(snapshot()).toBe(before)
    expect(toasts).toHaveLength(1)
  })

  it('a copy with nothing hidden is left to the browser', () => {
    const copied = copyOf(rangeOf(editor, 'open'))
    const td = nestedCell()
    expect(domPaste(copied, td.querySelector('span')!)).toBe(false)
    const insert = fakeInsertText()
    matchStyle(copied)
    expect(insert).toHaveBeenCalledWith('insertText', false, 'open')
    expect(toasts).toEqual([])
  })

  it('a search field still takes hidden words as text', () => {
    const copied = copyOf(rangeOf(editor, 'SECRET'))
    const field = document.body.appendChild(document.createElement('input'))
    field.focus()
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const insert = fakeInsertText()
    matchStyle(copied)
    expect(insert).toHaveBeenCalledWith('insertText', false, 'SECRET')
    expect(domPaste(copied, field)).toBe(false)
    field.remove()
  })
})

it('Keep Text Only keeps tabs and repeated spaces of a copy with hidden words', async () => {
  const source = blockWith('MASKED')
  const text = editor.state.doc.textBetween(source.from + 1, source.to - 1)
  expect(text).toBe('two  spaces\ttab  MASKED  end  ')
  const copied = copyOf({ from: source.from + 1, to: source.to - 1 })
  caretOnEmptyLine()
  expect(await pastePayload(editor, copied, 'text')).toBe(true)
  expect(editor.state.doc.lastChild!.textContent).toBe(text)
  expect(mindReads('MASKED')).toBe(0)
})

it('the line breaks a system clipboard puts around the copy add nothing', async () => {
  const copied = copyOf(rangeOf(editor, 'SECRET'))
  const wrapped = `<html>\r\n<body>\r\n<!--StartFragment-->${copied.html}<!--EndFragment-->\r\n</body>\r\n</html>`
  caretAfter('here ')
  const count = editor.state.doc.childCount
  await pastePayload(editor, { ...copied, html: wrapped }, 'text')
  expect(editor.state.doc.childCount).toBe(count)
  expect(blockWith('here ').json).toContain('"text":"here "')
  expect(editor.state.doc.textContent).toContain('here SECRET')
  expect(editor.state.doc.textContent).not.toContain('here SECRET ')
})

const unusual: Array<[string, string, string]> = [
  ['a table holding a table', 'outerhidden', 'NESTWORD'],
  ['a table with a text box in a cell', 'cellpub', 'CELLBOX'],
]

describe.each(unusual)('a normal paste of %s with hidden words', (_name, word, secret) => {
  const ways: Array<[string, (copied: Copy) => unknown]> = [
    ['Ctrl+V', (copied) => expect(domPaste(copied)).toBe(true)],
    ['ribbon Paste', async (copied) => expect(await pastePayload(editor, copied)).toBe(false)],
    [
      'Keep Source Formatting',
      async (copied) => expect(await pastePayload(editor, copied, 'source')).toBe(false),
    ],
  ]

  describe.each(ways)('by %s', (_way, paste) => {
    it.each([
      ['an empty paragraph', caretOnEmptyLine],
      ['a line of text', () => caretAfter('here ')],
    ])('into %s changes nothing', async (_where, place) => {
      const copied = copyOf(blockWith(word))
      place()
      const before = snapshot()
      await paste(copied)
      expect(snapshot()).toBe(before)
      expect(mindReads(secret)).toBe(0)
      expect(toasts).toHaveLength(1)
    })
  })
})

it('a table holding a table with nothing hidden is still pasted', async () => {
  const copied = copyOf(blockWith('outerpublic'))
  caretOnEmptyLine()
  expect(await pastePayload(editor, copied)).toBe(true)
  // the paste makes its words ordinary cells, which Mind reads
  expect(mindReads('freeword')).toBe(1)
  expect(toasts).toEqual([])
})

/** the editor of the text box that shows `word`, open for typing as a double click leaves it */
function boxEditor(word: string): Editor {
  const boxes = editor.view.dom.querySelectorAll<HTMLElement & { editor: Editor }>(
    '.doc-textbox-editor',
  )
  const sub = [...boxes].find((el) => el.textContent!.includes(word))!.editor
  sub.setEditable(true)
  sub.view.focus()
  return sub
}

const intoBox: Array<[string, (copied: Copy, sub: Editor) => unknown]> = [
  ['Ctrl+V', (copied, sub) => domPaste(copied, sub.view.dom)],
  ['ribbon Paste', (copied, sub) => pastePayload(sub, copied)],
  ['Keep Source Formatting', (copied, sub) => pastePayload(sub, copied, 'source')],
]

it.each(intoBox)(
  'a whole box with hidden words, pasted inside another box by %s, is refused',
  async (_way, paste) => {
    const copied = copyOf(blockWith('boxpub'))
    const sub = boxEditor('otherbox')
    sub.commands.setTextSelection(rangeOf(sub, 'otherbox ').to)
    const before = JSON.stringify(sub.state.doc.toJSON())
    const outer = snapshot()
    await paste(copied, sub)
    expect(JSON.stringify(sub.state.doc.toJSON())).toBe(before)
    expect(snapshot()).toBe(outer)
    expect(toasts).toEqual([t('appPasteHiddenRefused')])
  },
)

it('a whole box with nothing hidden is still pasted inside another box', async () => {
  const copied = copyOf(blockWith('otherbox'))
  const sub = boxEditor('boxpub')
  expect(await pastePayload(sub, copied)).toBe(true)
  expect(sub.state.doc.textContent).toContain('otherbox')
  expect(toasts).toEqual([])
})

const textOnly: Array<[string, (copied: Copy) => unknown]> = [
  [
    'Keep Text Only',
    async (copied) => expect(await pastePayload(editor, copied, 'text')).toBe(false),
  ],
  [
    'Paste and Match Style',
    (copied) => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true)
      matchStyle(copied)
    },
  ],
  [
    'Shift+paste',
    (copied) => {
      holdShift()
      expect(domPaste(copied)).toBe(true)
    },
  ],
]

describe.each([...unusual, ['a text box', 'boxpub', 'BOXWORD']])(
  'cut %s, then a text-only paste',
  (_name, word, secret) => {
    it.each(textOnly)('%s drops none of its words: it is refused', async (_way, paste) => {
      const source = blockWith(word)
      const copied = copyOf(source)
      editor.commands.deleteRange({ from: source.from, to: source.to })
      caretAfter('here ')
      const before = snapshot()
      await paste(copied)
      expect(snapshot()).toBe(before)
      expect(mindReads(secret)).toBe(0)
      expect(toasts).toHaveLength(1)
    })
  },
)

it('Keep Text Only into the middle of a hidden word hides only the hidden words', async () => {
  const { from } = rangeOf(editor, 'open')
  const { to } = rangeOf(editor, 'tail')
  const copied = copyOf({ from, to })
  caretOnEmptyLine()
  editor.commands.insertContent('AAABBB')
  const target = rangeOf(editor, 'AAABBB')
  hide(editor, target.from, target.to)
  editor.commands.setTextSelection(target.from + 3)
  await pastePayload(editor, copied, 'text')
  expect(editor.state.doc.lastChild!.textContent).toBe('AAAopen SECRET tailBBB')
  expect(mindReads('open')).toBe(2)
  expect(mindReads('tail')).toBe(2)
  expect(mindReads('SECRET')).toBe(0)
  expect(mindReads('AAA')).toBe(0)
  expect(mindReads('BBB')).toBe(0)
})
