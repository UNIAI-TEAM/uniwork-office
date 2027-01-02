import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { closeHistory, redoDepth, undoDepth } from '@tiptap/pm/history'
import { NodeSelection } from '@tiptap/pm/state'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { uiOp } from '../src/renderer/editor/ops'
import { buildDocContext, executeTool, markDocSeen } from '../src/renderer/ai/tools'
import { t } from '../src/renderer/i18n/locale'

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
  // the edits of a test are steps of their own, as after a file was opened
  editor.view.dispatch(closeHistory(editor.state.tr))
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

/** the sentences that say a write was done */
const DONE = (['aiToolWriteDoc'] as const).map((key) => t(key))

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
  // what the person reads must not say it was done
  expect(DONE).not.toContain(out.summary)
  expect(out.output).toContain('words withheld from the model')
  expect(out.output).toContain(`(${where}, private placeholder ${MARKER})`)
  expect(out.output).not.toContain(SECRET)
  expect(source(editor)).toBe(before)
}

/** the person hides one formula, picture, … and nothing beside it */
function hideAtom(editor: Editor, type: string): void {
  let at = -1
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === type) at = pos
  })
  expect(at).toBeGreaterThan(0)
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)))
  editor.commands.setRedaction('client phone')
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
    hideAtom(formula, 'inlineMath')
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

describe('a refused batch leaves no trace', () => {
  it('the person can still redo what they undid, and undo as often as before', async () => {
    const editor = open('Before', CALL)
    const withoutWords = editor.state.doc
    editor.commands.insertContentAt(7, ' mine')
    const typed = editor.state.doc
    editor.commands.undo()
    expect(editor.state.doc.eq(withoutWords)).toBe(true)
    markDocSeen(editor)
    const before = editor.state
    const changes = vi.fn()
    editor.on('transaction', changes)
    await refused(
      editor,
      () =>
        ops(
          editor,
          { op: 'replaceText', target: { start: 0 }, find: 'Before', replace: 'After' },
          { op: 'setBlockType', target: { start: 0 }, type: 'heading', level: 2 },
          { op: 'deleteBlocks', target },
        ),
      'block 1',
    )
    expect(changes).not.toHaveBeenCalled()
    expect(editor.state.doc).toBe(before.doc)
    expect(editor.state.selection.eq(before.selection)).toBe(true)
    expect([undoDepth(editor.state), redoDepth(editor.state)]).toEqual([
      undoDepth(before),
      redoDepth(before),
    ])
    editor.commands.redo()
    expect(editor.state.doc.eq(typed)).toBe(true)
  })

  it('of the properties block neither', async () => {
    const editor = open('Before', CALL)
    const frontmatter = { read: () => 'title: Old', write: vi.fn() }
    const out = await executeTool(
      editor,
      {
        id: '1',
        name: 'apply_ops',
        input: {
          ops: [
            { op: 'setFrontmatter', yaml: 'title: New' },
            { op: 'deleteBlocks', target },
          ],
        },
      } as never,
      undefined,
      frontmatter,
    )
    expect(out.isError).toBe(true)
    expect(frontmatter.write).not.toHaveBeenCalled()
  })
})

describe('every copy counts', () => {
  it('of a paragraph that was copied, one may not go', async () => {
    const editor = open('Before', CALL)
    expect((await ops(editor, { op: 'duplicateBlocks', target })).isError).toBeFalsy()
    // one paragraph in two places: the same object twice
    expect(editor.state.doc.child(1)).toBe(editor.state.doc.child(2))
    await refused(
      editor,
      () => ops(editor, { op: 'deleteBlocks', target: { start: 2 } }),
      'block 2',
    )
  })

  it('two passages under one label may become neighbours, and neither may go', async () => {
    const editor = open(`${hidden('138')} ${hidden('001')}`)
    const join = { op: 'replaceText', target: { start: 0 }, find: ' ', replace: '' }
    const out = await ops(editor, join)
    expect(out.isError, out.output).toBeFalsy()
    expect(source(editor)).toContain(hidden('138001'))
    await refused(
      editor,
      () => ops(editor, { op: 'replaceText', target: { start: 0 }, find: '001', replace: '' }),
      'block 0',
    )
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

  it('a comment may go, example or not, and is never read in clear', async () => {
    const block = `<!-- write ${hidden()} by hand -->`
    const inline = `Text <!-- ${hidden()} --> here`
    for (const blocks of [
      [block, 'End'],
      [inline, 'End'],
    ]) {
      const editor = open(...blocks)
      const read = await tool(editor, 'read_blocks', { startIndex: 0, endIndex: 1 })
      expect(read.output).toContain(MARKER)
      expect(read.output).not.toContain(SECRET)
      const out = await ops(editor, { op: 'deleteBlocks', target: { start: 0 } })
      expect(out.isError, out.output).toBeFalsy()
    }
    // the quotes of a tag start no comment
    const real = open(`<p><a title="<!--">x</a>${hidden()}<a title="-->">y</a></p>`, 'End')
    await refused(real, () => ops(real, { op: 'deleteBlocks', target: { start: 0 } }), 'block 0')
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

describe('saved and opened again', () => {
  const reopen = (editor: Editor) => open(source(editor).trim())
  const PICTURE = 'https://example.com/13800138000.png'

  it.each([
    ['inlineMath', `Sum $${SECRET}^2$ here`],
    ['image', `See ![${SECRET}](${PICTURE}) here`],
    ['wikiEmbed', `See ![[${SECRET}.md]] here`],
    ['footnoteReference', `See[^${SECRET}] here`],
  ])('a withheld %s stays withheld', async (type, paragraph) => {
    const editor = open('Before', paragraph)
    hideAtom(editor, type)
    const again = reopen(editor)
    expect(source(again)).toBe(source(editor))
    const read = await tool(again, 'read_blocks', { startIndex: 0, endIndex: 1 })
    expect(read.output).toContain(MARKER)
    expect(read.output).not.toContain(SECRET)
    await refused(again, () => ops(again, { op: 'deleteBlocks', target }), 'block 1')
    // shown again, the file is what it was
    again.commands.selectAll()
    again.commands.unsetRedaction()
    expect(source(again).trim()).toBe(`Before\n\n${paragraph}`)
  })

  it('so do words with a formula and a picture among them', async () => {
    const editor = open(`Ask **Ada ${SECRET} $x^2$ ![p](${PICTURE}) now** please`)
    editor.commands.setTextSelection({ from: 5, to: 5 + 3 + 1 + SECRET.length + 7 })
    editor.commands.setRedaction('client phone')
    const again = reopen(editor)
    expect(source(again)).toBe(source(editor))
    const read = await tool(again, 'read_blocks', { startIndex: 0, endIndex: 0 })
    expect(read.output).not.toContain(SECRET)
    expect(read.output).not.toContain('x^2')
  })

  const OPEN = '<span class="redact-span" data-redaction="" data-label="client phone">'
  it.each([
    [
      'in a paragraph',
      `Call ${OPEN}${SECRET} now\n\n- Also ${SECRET}\n\n\`\`\`\n${SECRET}\n\`\`\``,
    ],
    ['in a list', `- one\n- Call ${OPEN}${SECRET}\n- ${SECRET}\n\n| a |\n| --- |\n| ${SECRET} |`],
    ['in a table', `| a | b |\n| --- | --- |\n| ${OPEN}${SECRET} | ${SECRET} |\n\nEnd ${SECRET}`],
    ['on a line of its own', `${OPEN}\n${SECRET}\n\n# ${SECRET}`],
    ['in the tag itself', `Call <span data-redaction data-label="x>${SECRET}\n\nAlso ${SECRET}`],
  ])('a span never closed %s hides the rest of the file', async (_where, text) => {
    const file = `Before\n\n${text}`
    const editor = open(file)
    const last = editor.state.doc.childCount - 1
    const read = await tool(editor, 'read_blocks', { startIndex: 0, endIndex: last })
    expect(read.output).toContain('Before')
    expect(read.output).toMatch(/\{\{(client phone|private)\}\}/)
    expect(read.output).not.toContain(SECRET)
    expect(buildDocContext(editor)).not.toContain(SECRET)
    expect(source(editor).trim()).toBe(file)
  })

  it('a span closed in a later paragraph hides up to there', async () => {
    const file = `Call ${OPEN}${SECRET}\n\nand ${SECRET}</span> now\n\nThe end`
    const editor = open(file)
    const read = await tool(editor, 'read_blocks', { startIndex: 0, endIndex: 1 })
    expect(read.output).not.toContain(SECRET)
    expect(read.output).toContain('The end')
    expect(source(editor).trim()).toBe(file)
  })
})
