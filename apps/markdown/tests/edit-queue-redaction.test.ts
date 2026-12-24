import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { addQueueAnchor } from '../src/renderer/editor/aiQueueAnchors'
import { resolveQueueItem } from '../src/renderer/ai/edit-queue'
import { REDACT_MARK } from '../src/renderer/editor/redact'
import { buildDocContext } from '../src/renderer/ai/tools'

/**
 * A queued edit's anchor excerpt is shown to the model, so an anchor that
 * covered a withheld span would carry the words along — the same leak docs
 * closed, in the file that reads the document a fifth time.
 */

const SECRET = '13800138000'
const editors = new Set<Editor>()
afterEach(() => {
  for (const e of editors) e.destroy()
  editors.clear()
})

function markedEditor(): Editor {
  const editor = new Editor({
    extensions: buildExtensions({
      slashController: {
        onOpen: () => {},
        onUpdate: () => {},
        onKeyDown: () => false,
        onClose: () => {},
      },
      slashItems: () => [],
    }),
    content: '',
  })
  editor.commands.setContent(`Call ${SECRET} about the invoice`, { contentType: 'markdown' })
  editors.add(editor)
  return editor
}

/** select the secret and withhold it, the way a reader would */
function withhold(editor: Editor): void {
  let start = -1
  editor.state.doc.descendants((node, pos) => {
    if (start >= 0) return
    const at = node.textContent.indexOf(SECRET)
    if (at >= 0) start = pos + 1 + at
  })
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, start, start + SECRET.length),
    ),
  )
  editor.commands.setRedaction('client phone')
}

function anchorOverTheMarkedRun(editor: Editor): void {
  let from = -1
  let to = -1
  editor.state.doc.descendants((node, pos) => {
    if (from >= 0) return
    if (node.marks.some((m) => m.type.name === REDACT_MARK)) {
      from = pos + 1
      to = pos + 1 + (node.text?.length ?? 0)
    }
  })
  expect(from).toBeGreaterThan(0)
  addQueueAnchor(editor, 'q1', from, to)
}

describe('a queued edit over a withheld span', () => {
  it('keeps the label and the selected words after saving and reopening with the full editor', () => {
    const editor = markedEditor()
    withhold(editor)
    const label = 'type "A" &lt; B'
    editor.commands.setRedaction(label)
    const saved = editor.getMarkdown()
    const reopened = markedEditor()
    reopened.commands.setContent(saved, { contentType: 'markdown' })
    let start = -1
    reopened.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === SECRET) {
        expect(node.marks.find((mark) => mark.type.name === REDACT_MARK)?.attrs.label).toBe(label)
        start = pos
      }
    })
    expect(start).toBeGreaterThan(0)
    addQueueAnchor(reopened, 'reopened', start + 1, start + 3)
    const result = resolveQueueItem(reopened, {
      qid: 'reopened',
      capturedText: '',
      instruction: 'shorten',
    })
    expect(result.target?.excerpt).toBe('{{type A &lt; B}}')
    expect(reopened.getMarkdown()).toBe(saved)
  })

  it.each([
    [
      'an inline hard break',
      { type: 'paragraph', content: [{ type: 'hardBreak' }, { type: 'text', text: 'orbit' }] },
    ],
    ['a preceding horizontal rule', { type: 'horizontalRule' }],
  ] as const)(
    'uses the selected characters after %s in the queue and the current selection',
    (_, block) => {
      const editor = markedEditor()
      const paragraph = { type: 'paragraph', content: [{ type: 'text', text: 'orbit' }] }
      editor.commands.setContent({
        type: 'doc',
        content:
          block.type === 'paragraph'
            ? [structuredClone(paragraph), { ...block, content: [...block.content] }]
            : [block, paragraph],
      })
      const to = editor.state.doc.content.size - 1
      const from = to - 4
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)),
      )
      addQueueAnchor(editor, 'selection', from, to)
      const entry = resolveQueueItem(editor, {
        qid: 'selection',
        instruction: 'shorten',
        capturedText: '',
      })
      expect(entry.target?.excerpt).toBe('rbit')
      expect(buildDocContext(editor).split('## User selection (block 1)\n')[1]).toBe('rbit')
    },
  )

  it('labels its anchor with the marker, not the words', () => {
    const editor = markedEditor()
    withhold(editor)
    anchorOverTheMarkedRun(editor)
    const r = resolveQueueItem(editor, {
      qid: 'q1',
      instruction: 'tighten this',
      capturedText: '',
    })
    // the target has to exist, or the assertion below would pass on nothing
    expect(r.target).not.toBeNull()
    expect(r.target!.excerpt).not.toContain(SECRET)
    expect(r.target!.excerpt).toContain('{{client phone}}')
  })

  it('leaves an ordinary anchor reading the real text', () => {
    // the projection has to be a no-op here, not a blanking
    const editor = markedEditor()
    addQueueAnchor(editor, 'q2', 1, 6)
    const r = resolveQueueItem(editor, {
      qid: 'q2',
      instruction: 'x',
      capturedText: '',
    })
    expect(r.target!.excerpt).toBe('Call')
  })
})
