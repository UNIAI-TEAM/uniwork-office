import { afterEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import { redoDepth, undoDepth } from '@tiptap/pm/history'
import type { NoteInfo } from '@genoffice/docx-engine'
import { parseDocx, restoreRedactMarks, withheldInXml } from '@genoffice/docx-engine'
import { buildNotesXml, parseNotesXml } from '../../../packages/docx-engine/src/notes'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { blocksToPmDoc } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { applyHfText } from '../src/renderer/editor/hf-text'
import { collectNoteRevisions, resolveNotes } from '../src/renderer/editor/story-revisions'
import { executeTool, markDocSeen } from '../src/renderer/ai/tools'
import { hiddenPassages, noteChanges, redactGuardForPart } from '../src/renderer/ai/redact-guard'
import { applyRevisionSelection, type StoryRevisionAccess } from '../src/renderer/ai/revision-ops'
import { runUiOps } from '../src/renderer/ai/ops'
import type { AiNotesAccess } from '../src/renderer/ai/note-ops'
import { t } from '../src/renderer/i18n/locale'

/**
 * The model reads a withheld word as `{{label}}`. Written back, that label
 * must never take the place of the word: the real tools, on a real file.
 */

const SECRET = '13800138000'
const MARKER = '{{client phone}}'
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const GO = 'xmlns:go="https://genspark.ai/genoffice/redaction/2026"'
const AUTHOR = 'w:author="An" w:date="2027-01-01T00:00:00Z"'

const run = (text: string, props = '', tag = 'w:t') =>
  `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<${tag} xml:space="preserve">${text}</${tag}></w:r>`
const hidden = (text = SECRET, more = '', tag = 'w:t') =>
  run(
    text,
    `${more}<w:bdr w:val="single" w:sz="6" w:color="6B4FC0"/><go:redact ${GO} w:label="client phone"/>`,
    tag,
  )
const p = (...runs: string[]) => `<w:p>${runs.join('')}</w:p>`
const CALL = p(run('Call '), hidden(), run(' now'))

const editors = new Set<Editor>()
afterEach(() => {
  for (const e of editors) e.destroy()
  editors.clear()
  vi.unstubAllGlobals()
})

async function open(...body: string[]): Promise<Editor> {
  const parsed = await parseDocx(await buildDocx({ bodyXml: body.join('') }))
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  editors.add(editor)
  return editor
}

interface Given {
  track?: boolean
  notes?: AiNotesAccess
  writer?: { write: () => Promise<unknown> }
}
const tool = async (
  editor: Editor,
  name: string,
  input: Record<string, unknown>,
  { track, notes, writer }: Given = {},
) =>
  executeTool(
    editor,
    { id: '1', name, input } as never,
    { bullet: null, ordered: null } as never,
    track ? { author: 'Mind' } : undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    writer as never,
    undefined,
    undefined,
    notes,
  )
const ops = (editor: Editor, list: unknown[], given?: Given) =>
  tool(editor, 'apply_ops', { ops: list }, given)

function selectSecret(editor: Editor): void {
  editor.state.doc.descendants((node, pos) => {
    if (node.text === SECRET)
      editor.commands.setTextSelection({ from: pos, to: pos + SECRET.length })
  })
}

/** the sentences that say a write was done */
const DONE = (
  [
    'aiSumWriteDocument',
    'aiSumDeleteNote',
    'aiSumEditNote',
    'aiSumDeleteComment',
    'aiSumAcceptChanges',
    'aiSumRejectChanges',
    'aiSumSetHeader',
    'aiSumSetFooter',
  ] as const
).map((key) => t(key))

/** runs a write that must be turned away, and checks that nothing moved */
async function refused(
  editor: Editor,
  write: () => ReturnType<typeof tool>,
  where: string,
): Promise<void> {
  const before = editor.state.doc
  const out = await write()
  expect(out.isError, out.output).toBe(true)
  expect(out.mutated).toBe(false)
  // what the person reads must not say it was done
  expect(DONE).not.toContain(out.summary)
  expect(out.output).toContain('words withheld from the model')
  expect(out.output).toContain(`(${where}, private placeholder ${MARKER})`)
  expect(out.output).not.toContain(SECRET)
  expect(editor.state.doc).toBe(before)
}

const table = (...rows: string[][]) =>
  `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${rows[0]!
    .map(() => '<w:gridCol w:w="3000"/>')
    .join('')}</w:tblGrid>${rows
    .map((cells) => `<w:tr>${cells.map((c) => `<w:tc>${c}</w:tc>`).join('')}</w:tr>`)
    .join('')}</w:tbl>`

/** the notes of one document as the app holds them: decided on paper, written by `commit` */
function storiesOf(editor: Editor, list: () => NoteInfo[]) {
  const commit = vi.fn(() => 1)
  const stories: StoryRevisionAccess = {
    list: () => collectNoteRevisions(editor.state.doc, 'footnote', list()),
    plan: (targets, mode, all) => {
      const locations = targets.map((target) => target.story)
      const after = resolveNotes(list(), locations, mode, all)
      return { parts: noteChanges('footnote', list(), after), body: null, commit }
    },
  }
  return { stories, commit }
}

describe('a refused write leaves no trace', () => {
  it('the person can still redo what they undid, and undo as often as before', async () => {
    const editor = await open(p(run('Before')), CALL)
    editor.commands.insertContentAt(7, ' mine')
    const typed = editor.state.doc
    editor.commands.undo()
    const before = editor.state
    const writes: Array<[string, Record<string, unknown>]> = [
      ['replace_blocks', { startBlockIndex: 0, endBlockIndex: 1, html: `<p>Call ${MARKER}</p>` }],
      [
        'apply_ops',
        {
          ops: [
            { op: 'findReplace', find: 'Before', replace: 'After' },
            { op: 'deleteBlocks', target: { blockIndexes: [1] } },
          ],
        },
      ],
    ]
    for (const [name, input] of writes)
      for (const track of [false, true])
        await refused(editor, () => tool(editor, name, input, { track }), 'block 1')
    expect([undoDepth(editor.state), redoDepth(editor.state)]).toEqual([
      undoDepth(before),
      redoDepth(before),
    ])
    editor.commands.redo()
    expect(editor.state.doc.eq(typed)).toBe(true)
  })
})

describe('every copy counts', () => {
  it('of a paragraph that stands there twice, one may not go', async () => {
    const editor = await open(p(run('Before')), CALL, p(run('End')))
    const copy = editor.state.doc.child(1)
    // the same object in two places
    editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, copy))
    expect(editor.state.doc.child(3)).toBe(copy)
    const last = { op: 'deleteBlocks', target: { blockIndexes: [3] } }
    await refused(editor, () => ops(editor, [last]), 'block 3')
  })

  it('two passages under one label may become neighbours, and neither may go', async () => {
    const editor = await open(p(hidden('138'), run(' and '), hidden('001')))
    const out = await ops(editor, [{ op: 'findReplace', find: ' and ', replace: '' }])
    expect(out.isError, out.output).toBeFalsy()
    expect(editor.state.doc.textContent).toBe('138001')
    await refused(
      editor,
      () => ops(editor, [{ op: 'findReplace', find: '001', replace: '' }]),
      'block 0',
    )
  })
})

describe('a write of the model that would take away a withheld word', () => {
  it('replace_blocks: the paragraph as it was read, label and all', async () => {
    const editor = await open(p(run('Before')), CALL)
    const read = await tool(editor, 'read_blocks', { startBlockIndex: 1, endBlockIndex: 1 })
    expect(read.output).toContain(MARKER)
    const input = { startBlockIndex: 1, endBlockIndex: 1, html: read.output }
    await refused(editor, () => tool(editor, 'replace_blocks', input), 'block 1')
    await refused(editor, () => tool(editor, 'replace_blocks', input, { track: true }), 'block 1')
  })

  it('replace_selection, also as a tracked change', async () => {
    const editor = await open(CALL)
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 })
    const write = (track: boolean) => () =>
      tool(editor, 'replace_selection', { html: `Call ${MARKER} today` }, { track })
    await refused(editor, write(false), 'block 0')
    await refused(editor, write(true), 'block 0')
  })

  it('write_document over the whole text: the writer is not even asked', async () => {
    const editor = await open(p(run('Before')), CALL)
    const write = vi.fn()
    await refused(
      editor,
      () =>
        tool(
          editor,
          'write_document',
          { plan: 'again', replaceDocument: true },
          { writer: { write } },
        ),
      'block 1',
    )
    expect(write).not.toHaveBeenCalled()
  })

  it('deleteBlocks, and the whole batch with it', async () => {
    const editor = await open(p(run('Before')), CALL)
    const batch = [
      { op: 'findReplace', find: 'Before', replace: 'After' },
      { op: 'deleteBlocks', target: { blockIndexes: [1] } },
    ]
    await refused(editor, () => ops(editor, batch), 'block 1')
    await refused(editor, () => ops(editor, batch, { track: true }), 'block 1')
  })

  it('a dry run answers what the real run would', async () => {
    const editor = await open(p(run('Before')), CALL)
    const gone = { op: 'deleteBlocks', target: { blockIndexes: [1] } }
    const dry = (op: unknown) => tool(editor, 'apply_ops', { ops: [op], dryRun: true })
    await refused(editor, () => dry(gone), 'block 1')
    const before = editor.state.doc
    const out = await dry({ op: 'findReplace', find: 'Before', replace: 'After' })
    expect(out.isError, out.output).toBeFalsy()
    expect(out.output).toContain('nothing applied')
    expect(out.mutated).toBe(false)
    expect(editor.state.doc).toBe(before)
  })

  it('deleteTableRow and deleteTableColumn', async () => {
    const a = p(run('a'))
    const editor = await open(table([a, a], [a, CALL]), p())
    const target = { blockIndexes: [0] }
    await refused(editor, () => ops(editor, [{ op: 'deleteTableRow', target, row: 1 }]), 'block 0')
    await refused(
      editor,
      () => ops(editor, [{ op: 'deleteTableColumn', target, col: 1 }]),
      'block 0',
    )
    const beside = await ops(editor, [{ op: 'deleteTableRow', target, row: 0 }])
    expect(beside.isError, beside.output).toBeFalsy()
    expect(editor.state.doc.textContent).toContain(SECRET)
  })

  it('findReplace on the word itself', async () => {
    const editor = await open(CALL)
    for (const replace of ['the number', MARKER, ''])
      await refused(
        editor,
        () => ops(editor, [{ op: 'findReplace', find: SECRET, replace }]),
        'block 0',
      )
  })

  it('insert_image over a selected word', async () => {
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 10
        naturalHeight = 10
        onload?: () => void
        set src(_: string) {
          queueMicrotask(() => this.onload?.())
        }
      },
    )
    window.desktop = {
      fetchImage: async () => ({ base64: btoa('\x89PNG\r\n\x1a\n' + '0'.repeat(20)) }),
    } as never
    const editor = await open(CALL)
    selectSecret(editor)
    await refused(
      editor,
      () => tool(editor, 'insert_image', { url: 'https://example.com/a.png' }),
      'block 0',
    )
  })

  it('accept_changes of its deletion, reject_changes of its insertion', async () => {
    const gone = `<w:del w:id="1" ${AUTHOR}>${hidden(SECRET, '', 'w:delText')}</w:del>`
    const added = `<w:ins w:id="2" ${AUTHOR}>${hidden()}</w:ins>`
    const first = await open(p(run('Call '), gone))
    await refused(first, () => tool(first, 'accept_changes', { all: true }), 'block 0, change r1')
    expect((await tool(first, 'reject_changes', { all: true })).isError).toBeFalsy()
    expect(first.state.doc.textContent).toContain(SECRET)
    const second = await open(p(run('Call '), added))
    await refused(second, () => tool(second, 'reject_changes', { all: true }), 'block 0, change r1')
    expect((await tool(second, 'accept_changes', { all: true })).isError).toBeFalsy()
  })

  it('a text box that holds the word', async () => {
    const editor = await open(p(run('Before')))
    const rawRPr = '<w:rPr><go:redact w:label="client phone"/></w:rPr>'
    const box = { paras: [{ runs: [{ text: SECRET, rawRPr }] }] }
    const node = editor.schema.nodes.docProtected!.create({
      blockType: 'textbox',
      textboxes: [box],
    })
    editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, node))
    markDocSeen(editor)
    const input = { startBlockIndex: 1, endBlockIndex: 1, html: '<p>x</p>' }
    await refused(editor, () => tool(editor, 'replace_blocks', input), 'block 1')
  })
})

describe('what stays allowed', () => {
  it('writes beside the word, and a {{token}} that hides nothing', async () => {
    const editor = await open(p(run('Dear {{name}}')), CALL)
    const out = await tool(editor, 'replace_blocks', {
      startBlockIndex: 0,
      endBlockIndex: 0,
      html: '<p>Dear Ada</p>',
    })
    expect(out.isError, out.output).toBeFalsy()
    const beside = await ops(editor, [{ op: 'findReplace', find: ' now', replace: ' today' }])
    expect(beside.isError, beside.output).toBeFalsy()
    expect(editor.state.doc.textContent).toBe(`Dear AdaCall ${SECRET} today`)
  })

  it('formatting, lists, headings, moving and merging cells keep it withheld', async () => {
    const editor = await open(table([p(run('a')), CALL]), CALL, p(run('End')))
    const target = { blockIndexes: [1] }
    for (const op of [
      { op: 'setFont', target, bold: true, color: 'FF0000' },
      { op: 'setMatchedFont', text: SECRET.slice(0, 4), italic: true },
      { op: 'setParagraphFormat', target, align: 'center' },
      { op: 'setList', target, kind: 'bullet' },
      { op: 'clearList', target },
      { op: 'setHeadingLevel', target, level: 2 },
      { op: 'moveBlocks', blockIndexes: [1], afterBlockIndex: 2 },
      {
        op: 'mergeTableCells',
        target: { blockIndexes: [0] },
        range: { row: 0, col: 0, colEnd: 1 },
      },
    ]) {
      const out = await ops(editor, [op])
      expect(out.isError, `${op.op}: ${out.output}`).toBeFalsy()
      expect(out.mutated, op.op).toBe(true)
    }
    const words: string[] = []
    editor.state.doc.descendants((node) => {
      if (node.marks.some((m) => m.type.name === 'redaction')) words.push(node.text!)
    })
    expect(words.join('')).toBe(SECRET + SECRET)
  })

  it('what the person does by hand, also right after a refusal', async () => {
    const editor = await open(p(run('Before')), CALL)
    await refused(
      editor,
      () => ops(editor, [{ op: 'deleteBlocks', target: { blockIndexes: [1] } }]),
      'block 1',
    )
    expect(runUiOps(editor, [{ op: 'deleteBlocks', target: { blockIndexes: [1] } }])).toBe(true)
    expect(editor.state.doc.textContent).toBe('Before')
    editor.commands.undo()
    selectSecret(editor)
    editor.commands.deleteSelection()
    expect(editor.state.doc.textContent).not.toContain(SECRET)
  })
})

const notesXml = (...runs: string[]) =>
  `<w:footnotes ${W} ${GO}><w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r>${runs.join('')}</w:p></w:footnote></w:footnotes>`

describe('footnotes and headers', () => {
  async function withNote(...runs: string[]) {
    const xml = notesXml(...runs)
    const bytes = await buildDocx({
      bodyXml: p(run('Text'), '<w:r><w:footnoteReference w:id="2"/></w:r>'),
      extraRels:
        '<Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>',
      extraParts: [
        {
          path: 'word/footnotes.xml',
          xml,
          contentType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml',
        },
      ],
    })
    const parsed = await parseDocx(bytes)
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: editorExtensions,
      content: blocksToPmDoc(parsed.blocks) as never,
    })
    editors.add(editor)
    let list: NoteInfo[] = parsed.footnotes
    const notes: AiNotesAccess = {
      list: (kind) => (kind === 'footnote' ? list : []),
      add: () => '9',
      remove: (_kind, id) => {
        list = list.filter((n) => n.id !== id)
        return true
      },
      replace: (_kind, id, next) => {
        list = list.map((n) => (n.id === id ? next : n))
        return true
      },
    }
    return { editor, notes, xml, list: () => list }
  }

  it('a note is neither deleted nor rewritten over its withheld words', async () => {
    const { editor, notes, xml, list } = await withNote(run(' Ask '), hidden(), run(' first'))
    expect(hiddenPassages(list())).toEqual([{ label: 'client phone', held: SECRET, struck: false }])
    await refused(
      editor,
      () => tool(editor, 'delete_note', { kind: 'footnote', id: '2' }, { notes }),
      'footnote 2',
    )
    await refused(
      editor,
      () => tool(editor, 'edit_note', { id: '2', find: SECRET, replace: 'x' }, { notes }),
      'footnote 2',
    )
    expect(list()).toHaveLength(1)
    const beside = await tool(
      editor,
      'edit_note',
      { id: '2', find: 'first', replace: 'twice' },
      { notes },
    )
    expect(beside.isError, beside.output).toBeFalsy()
    const saved = buildNotesXml('footnote', list(), xml)
    expect(saved).toContain('twice')
    expect(saved).toMatch(new RegExp(`go:redact[^>]*/></w:rPr><w:t[^>]*>${SECRET}</w:t>`))
  })

  it('a tracked deletion in a note is not accepted over them, and nothing else either', async () => {
    const { editor, list } = await withNote(
      run(' Ask '),
      `<w:del w:id="1" ${AUTHOR}>${hidden(SECRET, '', 'w:delText')}</w:del>`,
    )
    const { stories, commit } = storiesOf(editor, list)
    const out = applyRevisionSelection(editor, { all: true }, 'accept', stories)
    expect('error' in out && out.error).toContain(
      `(footnote, change r1, private placeholder ${MARKER})`,
    )
    expect(commit).not.toHaveBeenCalled()
    expect('entries' in applyRevisionSelection(editor, { all: true }, 'reject', stories)).toBe(true)
  })

  const info = (id: number, name = '') => `w:id="${id}" ${AUTHOR}${name && ` w:name="${name}"`}`
  const moveFrom = (...runs: string[]) =>
    `<w:moveFromRangeStart ${info(20, 'm1')}/><w:moveFrom ${info(21)}>${runs.join('')}</w:moveFrom><w:moveFromRangeEnd w:id="20"/>`
  const moveTo = (...runs: string[]) =>
    `<w:moveToRangeStart ${info(30, 'm1')}/><w:moveTo ${info(31)}>${runs.join('')}</w:moveTo><w:moveToRangeEnd w:id="30"/>`

  it('a move in a note is undone only when its source still holds them', async () => {
    const whole = await withNote(
      run(' Ask '),
      moveFrom(hidden(SECRET, '', 'w:delText')),
      run(' or '),
      moveTo(hidden()),
    )
    for (const mode of ['accept', 'reject'] as const) {
      const { stories, commit } = storiesOf(whole.editor, whole.list)
      const out = applyRevisionSelection(whole.editor, { all: true }, mode, stories)
      expect('error' in out ? out.error : '').toBe('')
      expect(commit).toHaveBeenCalledOnce()
    }
    const cut = await withNote(
      run(' Ask '),
      moveFrom(run('him', '', 'w:delText')),
      moveTo(hidden()),
    )
    const { stories, commit } = storiesOf(cut.editor, cut.list)
    const out = applyRevisionSelection(cut.editor, { all: true }, 'reject', stories)
    expect(out).toMatchObject({ refused: true })
    expect('error' in out && out.error).toContain(`private placeholder ${MARKER})`)
    expect(commit).not.toHaveBeenCalled()
  })

  it('words lost in one note are not found in another', async () => {
    const { editor, list } = await withNote(
      run(' Ask '),
      moveFrom(run(SECRET, '', 'w:delText')),
      moveTo(hidden()),
    )
    const other = await withNote(
      run(' Or '),
      `<w:del ${info(40)}>${hidden(SECRET, '', 'w:delText')}</w:del>`,
    )
    const both = () => [...list(), { ...other.list()[0]!, id: '3' }]
    const { stories, commit } = storiesOf(editor, both)
    const out = applyRevisionSelection(editor, { all: true }, 'reject', stories)
    expect('error' in out && out.error).toContain(`(footnote 2, private placeholder ${MARKER})`)
    expect(commit).not.toHaveBeenCalled()
  })

  it('a deletion is not taken for the source of a move elsewhere in the body', async () => {
    const body = (from: string) =>
      open(
        p(run('Ask '), moveFrom(from), run(' or '), moveTo(hidden())),
        p(run('Or '), `<w:del ${info(40)}>${hidden(SECRET, '', 'w:delText')}</w:del>`),
      )
    const reject = async (from: string) =>
      applyRevisionSelection(await body(from), { all: true }, 'reject')
    expect(await reject(run(SECRET, '', 'w:delText'))).toMatchObject({ refused: true })
    expect(await reject(hidden(SECRET, '', 'w:delText'))).toHaveProperty('entries')
  })

  it('nothing in a note is decided when the body is refused', async () => {
    const { editor, list } = await withNote(run(' Ask '), `<w:ins ${info(1)}>${run('him')}</w:ins>`)
    const body = await open(
      p(run('Call '), `<w:del ${info(2)}>${hidden(SECRET, '', 'w:delText')}</w:del>`),
    )
    const { stories, commit } = storiesOf(editor, list)
    const out = applyRevisionSelection(body, { all: true }, 'accept', stories)
    expect(out).toMatchObject({ refused: true })
    expect(commit).not.toHaveBeenCalled()
    const none = applyRevisionSelection(body, { author: 'Nobody' }, 'accept', stories)
    expect('error' in none && none.error).toContain('no tracked change matches')
    expect(none).not.toHaveProperty('refused')
  })

  it.each([
    ['one word', [hidden()], [[SECRET]]],
    ['two words', [hidden('138'), run(' then '), hidden('001')], [['138'], ['001']]],
    ['a word that also stands beside it', [run('7 and '), hidden('7')], [['7']]],
  ])('a change on both sides of %s in a note is saved around it', async (_name, middle, held) => {
    const { editor, notes, xml, list } = await withNote(
      run(' He asked '),
      ...middle,
      run(' and he left', '<w:i/>'),
    )
    const out = await tool(
      editor,
      'edit_note',
      { id: '2', find: 'he', replace: 'she', matchCase: false },
      { notes },
    )
    expect(out.isError, out.output).toBeFalsy()
    const saved = buildNotesXml('footnote', list(), xml)
    const again = parseNotesXml(saved, 'footnote', (pXml) => ({
      runs: [...pXml.matchAll(/<w:r>(.*?)<\/w:r>/g)].map(([, inner]) => ({
        text: /<w:t[^>]*>([^<]*)/.exec(inner!)?.[1] ?? '',
        rawRPr: /<w:rPr>.*<\/w:rPr>/.exec(inner!)?.[0] ?? '',
      })),
      format: {},
      spacing: {} as never,
    }))
    expect(hiddenPassages(again).map((passage) => [passage.held])).toEqual(held)
    expect(saved).toContain('and she left')
    expect(saved).toContain(' she asked ')
  })

  it('a note built anew keeps them hidden, also after Word has saved it', async () => {
    const { editor, notes, xml, list } = await withNote(run(' He '), hidden(), run(' He'))
    const out = await tool(editor, 'edit_note', { id: '2', find: 'He', replace: '' }, { notes })
    expect(out.isError, out.output).toBeFalsy()
    const saved = buildNotesXml('footnote', list(), xml)
    expect(saved).not.toContain('He')
    // Word takes off every element it does not know
    const byWord = restoreRedactMarks(saved.replace(/<go:redact[^>]*>/g, ''))
    expect(withheldInXml(byWord)?.words).toEqual([{ label: 'private', held: SECRET }])
  })

  it('a header line is not written over them; the line beside it is', () => {
    const rawRPr = '<w:rPr><go:redact w:label="client phone"/></w:rPr>'
    const header = {
      text: '',
      paras: [
        { runs: [{ text: 'Title' }] },
        { runs: [{ text: 'Call ' }, { text: SECRET, rawRPr }] },
      ],
    } as never
    const check = (text: string) =>
      redactGuardForPart('set_header_footer', 'header', header, applyHfText(header, text))
    expect(check('Title\nCall us')?.reason).toContain(`(header, private placeholder ${MARKER})`)
    expect(check('')?.label).toBe('client phone')
    expect(check(`New title\nCall ${SECRET}`)).toBeNull()
  })
})
