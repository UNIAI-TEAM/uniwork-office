/** Hidden words copied in the document stay hidden after every text-only paste. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { serializeRangeToHtml } from '../src/renderer/ai/protocol'
import { textboxEditorExtensions } from '../src/renderer/editor/extensions'
import { pasteFromClipboard, pastePayload } from '../src/renderer/editor/paste-actions'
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

const BODY =
  '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>open SECRET tail</w:t></w:r></w:p>' +
  '<w:p><w:r><w:t xml:space="preserve">here </w:t></w:r></w:p>'

let app: Awaited<ReturnType<typeof mountAppOn>>
let editor: Editor
let menuCommand: (command: string, payload?: string) => void

/** how often a word is in what Mind's read_blocks sends */
const mindReads = (word: string) =>
  serializeRangeToHtml(editor, 0, editor.state.doc.childCount - 1).split(word).length - 1
const written = (word: string) => editor.state.doc.textContent.split(word).length - 1

beforeEach(async () => {
  localStorage.clear()
  app = await mountAppOn(await buildDocx({ bodyXml: BODY }), {
    onMenuCommand: (handler: typeof menuCommand) => {
      menuCommand = handler
      return () => {}
    },
  })
  editor = app.editor
  const secret = rangeOf(editor, 'SECRET')
  hide(editor, secret.from, secret.to)
}, 60_000)

afterEach(() => {
  app.close()
  vi.restoreAllMocks()
})

/** copies from `first` to the end of `last` as the editor does, then puts the caret after "here " */
function copy(first: string, last = first) {
  const { from } = rangeOf(editor, first)
  const { to } = rangeOf(editor, last)
  const { dom, text } = editor.view.serializeForClipboard(editor.state.doc.slice(from, to))
  editor.view.focus()
  editor.commands.setTextSelection(rangeOf(editor, 'here ').to)
  return { html: dom.innerHTML, text, image: null }
}

type Copy = ReturnType<typeof copy>

/** what the browser does on Ctrl+Shift+V: Shift goes down, then the paste */
function shiftPaste({ html, text }: Copy, target = editor) {
  target.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Shift', keyCode: 16, shiftKey: true, bubbles: true }),
  )
  const data = new FakeDataTransfer()
  data.setData('text/html', html)
  data.setData('text/plain', text)
  target.view.dom.dispatchEvent(
    new FakeClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
  )
}

const pastes: Array<[string, (copied: Copy) => unknown]> = [
  ['Keep Text Only', (copied) => pastePayload(editor, copied, 'text')],
  [
    'Paste without formatting',
    (copied) => {
      const flavors: Record<string, string> = {
        'text/html': copied.html,
        'text/plain': copied.text,
      }
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          read: async () => [
            {
              types: Object.keys(flavors),
              getType: async (type: string) => ({ text: async () => flavors[type]! }),
            },
          ],
        },
      })
      return pasteFromClipboard(editor, 'text')
    },
  ],
  [
    'the menu Paste and Match Style',
    (copied) => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true)
      pasteMatchStyle(
        { send: (_channel, command, payload) => menuCommand(command, payload) },
        { readHTML: () => copied.html, readText: () => copied.text },
      )
    },
  ],
  ['Shift+paste', (copied) => shiftPaste(copied)],
]

/** whether anything pasted after "here " is bold */
const pastedBold = () => {
  const { to } = rangeOf(editor, 'here ')
  return editor.state.doc.rangeHasMark(to, editor.state.doc.content.size, editor.schema.marks.bold!)
}

describe.each(pastes)('%s', (_name, paste) => {
  it('keeps a hidden word copied alone hidden', async () => {
    await paste(copy('SECRET'))
    expect(written('SECRET')).toBe(2)
    expect(mindReads('SECRET')).toBe(0)
    expect(pastedBold()).toBe(false)
  })

  it('keeps a hidden word inside a longer copy hidden', async () => {
    await paste(copy('open', 'tail'))
    expect(written('SECRET')).toBe(2)
    expect(written('tail')).toBe(2)
    expect(mindReads('SECRET')).toBe(0)
    expect(mindReads('tail')).toBe(2)
    expect(pastedBold()).toBe(false)
  })
})

it('Shift+paste into a text box keeps a hidden word hidden', () => {
  const copied = copy('SECRET')
  const box = new Editor({
    element: document.createElement('div'),
    extensions: textboxEditorExtensions,
    content: { type: 'doc', content: [{ type: 'docParagraph' }] },
  })
  shiftPaste(copied, box)
  expect(box.state.doc.textContent).toBe('SECRET')
  const hidden = box.schema.marks.redaction!
  expect(box.state.doc.rangeHasMark(0, box.state.doc.content.size, hidden)).toBe(true)
  box.destroy()
})

it('Keep Text Only keeps the lines of a copy of two paragraphs', async () => {
  const { from } = rangeOf(editor, 'open')
  const { to } = rangeOf(editor, 'here')
  const { dom, text } = editor.view.serializeForClipboard(editor.state.doc.slice(from, to))
  editor.commands.setTextSelection(rangeOf(editor, 'here ').to)
  await pastePayload(editor, { html: dom.innerHTML, text, image: null }, 'text')
  const lines: string[] = []
  editor.state.doc.forEach((node) => lines.push(node.textContent))
  expect(lines).toEqual(['open SECRET tail', 'here open SECRET tail', 'here'])
  expect(mindReads('SECRET')).toBe(0)
})

it('Paste and Match Style still sends the text alone when nothing in it is hidden', () => {
  const contents = { send: vi.fn() }
  pasteMatchStyle(contents, { readHTML: () => '<p>open</p>', readText: () => 'open' })
  expect(contents.send).toHaveBeenCalledWith('menu:command', 'paste-match-style', 'open')
})
