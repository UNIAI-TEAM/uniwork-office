import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { uiOp } from '../src/renderer/editor/ops'
import { buildDocContext, executeTool, markDocSeen } from '../src/renderer/ai/tools'

/**
 * The model reads a withheld word as `{{label}}`. Written back, that label
 * must never take the place of the word: the real tools, on a real file.
 */

const SECRET = '13800138000'
const MARKER = '{{client phone}}'
const hidden = (text = SECRET) =>
  `<span class="redact-span" data-redaction="" data-label="client phone">${text}</span>`
const CALL = `Call ${hidden()} now`

const editors = new Set<Editor>()
afterEach(() => {
  for (const e of editors) e.destroy()
  editors.clear()
  vi.unstubAllGlobals()
})

function open(...blocks: string[]): Editor {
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
  editor.commands.setContent(blocks.join('\n\n'), { contentType: 'markdown' })
  editors.add(editor)
  markDocSeen(editor)
  return editor
}

const source = (editor: Editor) => editor.markdown!.serialize(editor.getJSON())
const tool = async (
  editor: Editor,
  name: string,
  input: Record<string, unknown>,
  writer?: unknown,
) => executeTool(editor, { id: '1', name, input } as never, undefined, undefined, writer as never)
const ops = (editor: Editor, ...list: unknown[]) => tool(editor, 'apply_ops', { ops: list })

/** runs a write that must be turned away, and checks that nothing moved */
async function refused(
  editor: Editor,
  write: () => ReturnType<typeof tool>,
  where: string,
): Promise<void> {
  const before = source(editor)
  const out = await write()
  expect(out.isError, out.output).toBe(true)
  expect(out.mutated).toBeFalsy()
  expect(out.output).toContain('words withheld from the model')
  expect(out.output).toContain(`(${where}, private placeholder ${MARKER})`)
  expect(out.output).not.toContain(SECRET)
  expect(source(editor)).toBe(before)
}

const target = { start: 1 }

describe('a write of the model that would take away a withheld word', () => {
  it('replaceBlocks: the paragraph as it was read, label and all', async () => {
    const editor = open('Before', CALL)
    const read = await tool(editor, 'read_blocks', { startIndex: 1, endIndex: 1 })
    expect(read.output).toContain(MARKER)
    await refused(
      editor,
      () => ops(editor, { op: 'replaceBlocks', target, markdown: `Please call ${MARKER}` }),
      'block 1',
    )
  })

  it('deleteBlocks, and the whole batch with it', async () => {
    const editor = open('Before', CALL)
    await refused(
      editor,
      () =>
        ops(
          editor,
          { op: 'replaceText', target: { start: 0 }, find: 'Before', replace: 'After' },
          { op: 'deleteBlocks', target },
        ),
      'block 1',
    )
  })

  it('replaceText on the word, on a part of it and across its edge', async () => {
    const editor = open('Before', CALL)
    for (const find of [SECRET, SECRET.slice(0, 4), 'Call 138'])
      for (const replace of ['x', MARKER, ''])
        await refused(
          editor,
          () => ops(editor, { op: 'replaceText', target, find, replace }),
          'block 1',
        )
  })

  it('editTable: the row, the column and the table that hold it', async () => {
    const editor = open('Before', `| a | b |\n| --- | --- |\n| c | ${hidden()} |\n| d | e |`)
    for (const action of ['deleteRow', 'deleteColumn', 'deleteTable'])
      await refused(
        editor,
        () => ops(editor, { op: 'editTable', target, action, row: 1, col: 1 }),
        'block 1',
      )
  })

  it('setBlockType to a code block', async () => {
    const editor = open('Before', CALL)
    await refused(
      editor,
      () => ops(editor, { op: 'setBlockType', target, type: 'codeBlock' }),
      'block 1',
    )
  })

  it('write_document over the whole text: the writer is not even asked', async () => {
    const editor = open('Before', CALL)
    const write = vi.fn(async () => ({ ok: true, markdown: `New ${MARKER} text` }))
    await refused(
      editor,
      () => tool(editor, 'write_document', { plan: 'again', replaceDocument: true }, { write }),
      'block 1',
    )
    expect(write).not.toHaveBeenCalled()
  })

  it('a formula and an HTML block that hold it', async () => {
    const formula = open('Before', 'Sum $x^2$ here')
    formula.commands.setTextSelection({ from: 9, to: 15 })
    formula.commands.setRedaction('client phone')
    markDocSeen(formula)
    await refused(
      formula,
      () => ops(formula, { op: 'replaceBlocks', target, markdown: MARKER }),
      'block 1',
    )
    const html = open('Before', `<div>\n<p>Call ${hidden()}</p>\n</div>`)
    await refused(html, () => ops(html, { op: 'deleteBlocks', target }), 'block 1')
  })
})

describe('what stays allowed', () => {
  it('writes beside the word', async () => {
    const editor = open('Dear friend', CALL, 'End')
    for (const op of [
      { op: 'replaceBlocks', target: { start: 0 }, markdown: 'Dear Ada' },
      { op: 'insertContent', after: 0, markdown: 'I write to you.' },
      { op: 'replaceText', target: { start: 2 }, find: ' now', replace: ' today' },
      { op: 'deleteBlocks', target: { start: 3 } },
    ]) {
      const out = await ops(editor, op)
      expect(out.isError, `${op.op}: ${out.output}`).toBeFalsy()
    }
    expect(source(editor).trim()).toBe(`Dear Ada\n\nI write to you.\n\nCall ${hidden()} today`)
  })

  it('formatting, lists, headings, links, moving and copying keep it withheld', async () => {
    const editor = open('Before', CALL, 'End')
    for (const op of [
      { op: 'setStyle', target, style: 'bold' },
      { op: 'setStyle', target, style: 'code' },
      { op: 'setStyle', target, style: 'code', mode: 'remove' },
      { op: 'setLink', target, href: 'https://example.com/' },
      { op: 'setBlockType', target, type: 'heading', level: 2 },
      { op: 'setBlockType', target, type: 'blockquote' },
      { op: 'setBlockType', target, type: 'paragraph' },
      { op: 'toggleList', target, list: 'bullet' },
      { op: 'duplicateBlocks', target },
      { op: 'moveBlocks', target, after: 2 },
    ]) {
      const out = await ops(editor, op)
      expect(out.isError, `${op.op}: ${out.output}`).toBeFalsy()
    }
    expect(source(editor).match(/data-redaction/g)).toHaveLength(2)
    const read = await tool(editor, 'read_blocks', {
      startIndex: 0,
      endIndex: editor.state.doc.childCount - 1,
    })
    expect(read.output).not.toContain(SECRET)
  })

  it('what the person does by hand, also right after a refusal', async () => {
    const editor = open('Before', CALL)
    await refused(editor, () => ops(editor, { op: 'deleteBlocks', target }), 'block 1')
    expect(uiOp(editor, { op: 'deleteBlocks', target })).toBe(true)
    expect(source(editor)).not.toContain(SECRET)
    editor.commands.undo()
    expect(source(editor)).toContain(hidden())
  })
})

describe('what the model reads of HTML kept as it is', () => {
  it('a withheld word in it comes as its label', async () => {
    const editor = open(
      `<div>\n<p>Call ${hidden()} now</p>\n</div>`,
      `An <u>inline ${hidden()} tag</u> here`,
      `<div>\n<p>Cut ${hidden().replace('</span>', '')} off</p>\n</div>`,
    )
    const read = await tool(editor, 'read_blocks', { startIndex: 0, endIndex: 2 })
    expect(read.output.match(/\{\{client phone\}\}/g)).toHaveLength(3)
    expect(read.output).not.toContain(SECRET)
    expect(buildDocContext(editor)).not.toContain(SECRET)
  })

  it('text that only shows such a tag is read and written as it is', async () => {
    const shown = `\`\`\`html\n${hidden()}\n\`\`\``
    const editor = open(shown, `Text \`${hidden()}\` here`, '<p class="data-redaction">Free</p>')
    const read = await tool(editor, 'read_blocks', { startIndex: 0, endIndex: 2 })
    expect(read.output).not.toContain(MARKER)
    const out = await ops(editor, { op: 'deleteBlocks', target: { start: 0, end: 2 } })
    expect(out.isError, out.output).toBeFalsy()
  })
})
