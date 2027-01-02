// @vitest-environment jsdom
// UNI-3062: when Word's Mind turn may be taken back. The undo puts a snapshot in the document's
// place, so it is offered only while everything it would replace is as the turn left it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import { closeHistory, history } from '@tiptap/pm/history'
import type { AgentSkill } from '@genoffice/agent-core'

import { mindText, type MindStringKey } from '../../../packages/ui/src/strings-mind-document'
import { getLang } from '../src/renderer/i18n/locale'

import { createDocsMindPort, type DocsMindHost } from '../src/renderer/ai/mind-port'
import { createAiSideState } from '../src/renderer/ai/run-snapshot'
import { createEditor, destroyEditors, store } from './helpers/g6-12-side-fixture'

afterEach(destroyEditors)

const append = (editor: Editor, text: string) =>
  editor.commands.insertContentAt(editor.state.doc.content.size - 1, text)

/** a port over one editor, a header in App state, and a tool that does what it is told */
function wired() {
  const editor = createEditor('Before')
  const header = store('H')
  const notes = store<readonly string[]>([])
  const version: { now: unknown } = { now: 'doc' }
  const side = createAiSideState({ header, footnotes: notes }, () => version.now)
  let act: () => void | Promise<void> = () => {}
  const skill: AgentSkill = {
    id: 't',
    systemPrompt: '',
    tools: [],
    executeTool: async () => {
      await act()
      return { output: 'ok', summary: 's', mutated: true }
    },
  }
  const started: string[] = []
  const panel = { gone: false }
  let sealed: Promise<void> = Promise.resolve()
  const host: DocsMindHost = {
    editor: () => editor,
    side: () => side,
    ready: async () => {},
    gone: () => panel.gone,
    turnNamed: () => {},
    runStarted: (question) => void started.push(question),
    runEnded: (_, done) => void (sealed = done),
  }
  const port = createDocsMindPort(skill, () => host)
  const run = (work: () => void | Promise<void>) => {
    act = work
    return port.skill.executeTool(
      { id: 'c', name: 'edit', input: {} },
      new AbortController().signal,
    )
  }
  const turn = () => {
    port.runStarted!({ question: 'q' })
    return port.captureSnapshot!()
  }
  /** the turn is over; resolves once it is sealed */
  const end = () => {
    port.runEnded!({ mutated: true })
    return sealed
  }
  return { editor, header, notes, version, started, panel, port, run, turn, end }
}

describe('Word’s Mind port', () => {
  it('takes back the text and the state beside it that a turn changed', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => {
      append(w.editor, ' after')
      w.header.set('AI header')
    })
    await w.end()

    expect(w.port.undoable!(point)).toBe(true)
    await w.port.undo!(point)
    expect(w.editor.state.doc.textContent).toBe('Before')
    expect(w.header.value).toBe('H')
  })

  it('says the undo key misses what a turn wrote beside the document', async () => {
    const body = wired()
    const written = body.turn()
    await body.run(() => void append(body.editor, ' after'))
    await body.end()
    expect(body.port.keysMiss!(written)).toBe(false)

    const beside = wired()
    const point = beside.turn()
    await beside.run(() => {
      append(beside.editor, ' after')
      beside.header.set('AI header')
    })
    await beside.end()
    expect(beside.port.keysMiss!(point)).toBe(true)
  })

  it('offers none once something else changed the document or the state after the turn', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' after'))
    await w.end()
    expect(w.port.undoable!(point)).toBe(true)

    w.header.set('typed')
    expect(w.port.undoable!(point)).toBe(false)
    expect(() => w.port.undo!(point)).toThrow()
    expect(w.editor.state.doc.textContent).toBe('Before after')
  })

  /** the person types, as a step of the history of their own */
  const type = (editor: Editor, text: string) => {
    editor.view.dispatch(closeHistory(editor.state.tr))
    append(editor, text)
  }
  /** a write that no undo step holds, as a save or the long writer makes */
  const outsideHistory = (editor: Editor, write: (tr: Editor['state']['tr']) => void) => {
    const tr = editor.state.tr.setMeta('addToHistory', false)
    write(tr)
    editor.view.dispatch(tr)
  }

  it('points to the undo key while pressing it still gets back to before the turn', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' after'))
    await w.end()
    type(w.editor, ' typed')
    // a save renumbers the blocks: not anything the person wrote
    outsideHistory(w.editor, (tr) => tr.setNodeAttribute(0, 'docxIndex', 3))
    expect(w.port.undoable!(point)).toBe(false)
    expect(w.port.undoKeys!(point)).toEqual({ place: 'document', laterFirst: true, presses: 2 })

    w.editor.commands.undo()
    expect(w.port.undoKeys!(point)).toEqual({ place: 'document', laterFirst: false, presses: 1 })
    w.editor.commands.undo()
    expect(w.editor.state.doc.textContent).toBe('Before')
    // taken back already: there is nothing to press for
    expect(w.port.undoKeys!(point)).toBeUndefined()
    // nor once undoing what they type next would give that same text again
    type(w.editor, ' mine')
    expect(w.port.undoKeys!(point)).toBeUndefined()
  })

  it('does not take the same words typed again for the turn that was undone', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' after'))
    await w.end()
    w.editor.commands.undo()
    // the document is as the turn left it, and one undo gives the one before it: both are theirs
    type(w.editor, ' after')
    expect(w.port.undoKeys!(point)).toBeUndefined()
  })

  it.each([
    [
      'changed the header too',
      (w: ReturnType<typeof wired>) => {
        append(w.editor, ' after')
        w.header.set('AI header')
      },
    ],
    [
      'wrote a footnote too',
      (w: ReturnType<typeof wired>) => {
        append(w.editor, ' after')
        w.notes.set(['note'])
      },
    ],
    [
      'wrote outside the history',
      (w: ReturnType<typeof wired>) => outsideHistory(w.editor, (tr) => tr.insertText(' draft', 7)),
    ],
  ])('does not point to the undo key for a turn that %s', async (_, work) => {
    const w = wired()
    const point = w.turn()
    await w.run(() => work(w))
    await w.end()
    type(w.editor, ' typed')
    expect(w.port.undoKeys!(point)).toBeUndefined()
  })

  it('does not point to the undo key once the history was dropped', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' after'))
    await w.end()
    type(w.editor, ' typed')
    expect(w.port.undoKeys!(point)).toEqual({ place: 'document', laterFirst: true, presses: 2 })

    // what a reload does, without changing the document
    w.editor.unregisterPlugin('history')
    w.editor.registerPlugin(history())
    expect(w.port.undoKeys!(point)).toBeUndefined()
  })

  it('keeps no hold on the editor once the panel is gone, also for a turn that settles later', async () => {
    const w = wired()
    const on = vi.spyOn(w.editor, 'on')
    const off = vi.spyOn(w.editor, 'off')
    const held = (calls: unknown[][]) => calls.filter(([event]) => event === 'transaction').length
    w.turn()
    await w.run(() => void append(w.editor, ' one'))
    await w.end()
    expect(held(on.mock.calls)).toBe(1)

    w.panel.gone = true
    w.port.unwatch()
    expect(held(off.mock.calls)).toBe(1)
    w.turn()
    await w.run(() => void append(w.editor, ' two'))
    await w.end()
    expect(held(on.mock.calls)).toBe(1)
  })

  it('offers none for a write that came between two tools of the turn', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' one'))
    append(w.editor, ' typed')
    await w.run(() => void append(w.editor, ' two'))
    await w.end()
    expect(w.port.undoable!(point)).toBe(false)
  })

  it('takes back a footnote a turn wrote with its text, which the undo key would not', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => {
      append(w.editor, ' after')
      w.notes.set(['note'])
    })
    await w.end()
    expect(w.port.undoable!(point)).toBe(true)
    expect(w.port.keysMiss!(point)).toBe(true)

    await w.port.undo!(point)
    expect(w.editor.state.doc.textContent).toBe('Before')
    expect(w.notes.value).toEqual([])
  })

  it('offers none for what the person wrote outside the panel while the turn was at work', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' after'))
    w.port.touched()
    await w.end()
    expect(w.port.undoable!(point)).toBe(false)
  })

  it('offers none for typing while a stopped write still waits for the person', async () => {
    const w = wired()
    const point = w.turn()
    let decide = (): void => {}
    const held = new Promise<void>((resolve) => (decide = resolve))
    const call = w.run(() => held.then(() => void append(w.editor, ' kept')))
    const sealed = w.end()
    w.header.set('typed')
    w.port.touched()
    decide()
    await Promise.all([call, sealed])
    expect(w.port.undoable!(point)).toBe(false)
  })

  it('offers none once the state beside the text was read again', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => {
      append(w.editor, ' after')
      // a save or reload during the turn: its captures are of another file version
      w.version.now = {}
    })
    await w.end()
    expect(w.port.undoable!(point)).toBe(false)
    expect(() => w.port.undo!(point)).toThrow()
    expect(w.editor.state.doc.textContent).toContain('after')
  })

  it('offers none for state changed after the last tool, before the turn was over', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' after'))
    w.header.set('typed')
    await w.end()
    expect(w.port.undoable!(point)).toBe(false)
  })

  it('never takes the person’s typing for the work of a turn that wrote nothing', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => {})
    await w.end()
    append(w.editor, ' typed')
    expect(w.port.undoable!(point)).toBeUndefined()
  })

  it('starts the next question only once the tool a stop cut off has settled', async () => {
    const w = wired()
    w.turn()
    let finish = (): void => {}
    const held = new Promise<void>((resolve) => (finish = resolve))
    const call = w.run(() => held)
    void w.end()
    w.port.runStarted!({ question: 'next' })
    const ready = w.port.ready!()
    expect(w.started).toEqual(['q'])
    finish()
    await Promise.all([call, ready])
    expect(w.started).toEqual(['q', 'next'])
  })

  it('offers none while a tool a stop cut off is still at the document', async () => {
    const w = wired()
    const point = w.turn()
    let finish = (): void => {}
    const held = new Promise<void>((resolve) => (finish = resolve))
    const call = w.run(async () => {
      append(w.editor, ' draft')
      await held
    })
    const sealed = w.end()
    expect(w.port.undoable!(point)).toBe(false)
    finish()
    await Promise.all([call, sealed])
    expect(w.port.undoable!(point)).toBe(true)
  })
})

describe('Word’s Mind port under a card of "ask"', () => {
  const said = async (w: ReturnType<typeof wired>, name: string, input: Record<string, unknown>) =>
    (await w.port.describe!({ id: 'c', name, input })).map((line) => line.where)
  const vi_ = (key: MindStringKey) => mindText(getLang(), key)

  it('sees no change in a save that read every part anew', () => {
    const w = wired()
    w.header.set({ text: 'H' })
    const before = w.port.revision()
    // a save: another version of the file, equal parts in new objects, the body swapped
    w.version.now = 'saved'
    w.header.set({ text: 'H' })
    w.editor.commands.setContent(w.editor.getJSON())
    expect(w.port.revision()).toBe(before)
  })

  it('sees a change of the text, and of a part beside it', () => {
    const w = wired()
    const first = w.port.revision()
    append(w.editor, ' typed')
    const second = w.port.revision()
    expect(second).not.toBe(first)
    w.header.set('another header')
    expect(w.port.revision()).not.toBe(second)
  })

  it('names what takes something out of the file', async () => {
    const w = wired()
    expect(await said(w, 'set_watermark', { text: null })).toEqual([vi_('willWatermarkRemove')])
    expect(await said(w, 'set_watermark', { image: 'mind-image:x' })).toEqual([
      vi_('willPage'),
      vi_('willPicture'),
    ])
    expect(await said(w, 'set_header_footer', { kind: 'header', text: '' })).toContain(
      vi_('willDelete'),
    )
    const emptied = { op: 'findReplace', find: 'Before', replace: '' }
    expect(await said(w, 'apply_ops', { ops: [emptied] })).toEqual([
      mindText(getLang(), 'willDeleteText', { text: 'Before' }),
    ])
  })

  it('quotes the words an edit is about, under their heading and with no block numbers', async () => {
    const w = wired()
    const para = (type: string, text: string) => ({ type, content: [{ type: 'text', text }] })
    w.editor.commands.setContent({
      type: 'doc',
      content: [
        para('docHeading', 'Next steps'),
        para('docParagraph', 'Review the note early next month.'),
        para('docParagraph', 'Send it.'),
      ],
    })
    const under = (what: string) =>
      mindText(getLang(), 'inSection', { what, section: 'Next steps' })
    const quoted = { text: 'Review the note early next month.' }

    expect(await said(w, 'insert_content', { html: '<p>x</p>', afterBlockIndex: 1 })).toEqual([
      under(mindText(getLang(), 'willAddAfter', quoted)),
    ])
    const remove = (blockIndexes: number[]) =>
      said(w, 'apply_ops', { ops: [{ op: 'deleteBlocks', target: { blockIndexes } }] })
    expect(await remove([1])).toEqual([under(mindText(getLang(), 'willDeleteText', quoted))])
    expect(await remove([1, 2])).toEqual([
      under(mindText(getLang(), 'willDeleteRange', { from: quoted.text, to: 'Send it.' })),
    ])
  })

  it('tells two alike lines apart by their order', async () => {
    const w = wired()
    const para = { type: 'docParagraph', content: [{ type: 'text', text: 'Send it.' }] }
    w.editor.commands.setContent({ type: 'doc', content: [para, para] })
    const what = mindText(getLang(), 'willDeleteText', { text: 'Send it.' })

    const ops = [{ op: 'deleteBlocks', target: { blockIndexes: [1] } }]
    expect(await said(w, 'apply_ops', { ops })).toEqual([
      mindText(getLang(), 'nthPlace', { what, number: '2' }),
    ])
  })

  it('reads each op of a batch against what the ones before it leave', async () => {
    const w = wired()
    const para = (text: string) => ({ type: 'docParagraph', content: [{ type: 'text', text }] })
    w.editor.commands.setContent({
      type: 'doc',
      content: [para('Alpha'), para('Beta'), para('Gamma')],
    })
    const gone = (text: string) => mindText(getLang(), 'willDeleteText', { text })
    const ops = [
      { op: 'deleteBlocks', target: { blockIndexes: [0] } },
      { op: 'deleteBlocks', target: { blockIndexes: [0] } },
    ]

    expect(await said(w, 'apply_ops', { ops })).toEqual([gone('Alpha'), gone('Beta')])
    // nothing was changed to find that out
    expect(w.editor.state.doc.childCount).toBe(3)
  })

  it('names the rows and columns a table loses', async () => {
    const w = wired()
    const cell = (text: string) => ({
      type: 'docTableCell',
      content: [{ type: 'docParagraph', content: [{ type: 'text', text }] }],
    })
    const row = (...texts: string[]) => ({ type: 'docTableRow', content: texts.map(cell) })
    w.editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'docTable',
          content: [row('Item', 'Qty'), row('Apple', '1'), row('Pear', '2'), row('Lime', '3')],
        },
      ],
    })
    const target = { blockIndexes: [0] }
    const goes = (key: 'willDeleteRow' | 'willDeleteColumn', text: string) =>
      mindText(getLang(), key, { text })

    const ops = [
      { op: 'deleteTableRow', target, row: 1 },
      { op: 'deleteTableRow', target, row: 1 },
      { op: 'deleteTableColumn', target, col: 1 },
    ]
    expect(await said(w, 'apply_ops', { ops })).toEqual([
      goes('willDeleteRow', 'Apple'),
      goes('willDeleteRow', 'Pear'),
      goes('willDeleteColumn', 'Qty'),
    ])
    // the same two rows, sent as two calls of one step
    const first = { id: 'a', name: 'apply_ops', input: { ops: ops.slice(0, 1) } }
    const second = { id: 'b', name: 'apply_ops', input: { ops: ops.slice(1, 2) } }
    const lines = await w.port.describe!(second, [first])
    expect(lines.map((line) => line.where)).toEqual([goes('willDeleteRow', 'Pear')])
  })

  it('says a table goes, however the deletion names it', async () => {
    const w = wired()
    const para = (text: string) => ({
      type: 'docParagraph',
      content: text ? [{ type: 'text', text }] : [],
    })
    const table = (text: string) => ({
      type: 'docTable',
      content: [
        { type: 'docTableRow', content: [{ type: 'docTableCell', content: [para(text)] }] },
      ],
    })
    w.editor.commands.setContent({
      type: 'doc',
      content: [table('Item'), para('Beta'), table('')],
    })
    const ops = [{ op: 'deleteBlocks', target: { nodeType: 'table' } }]

    expect(await said(w, 'apply_ops', { ops })).toEqual([
      mindText(getLang(), 'willDeleteTable', { text: 'Item' }),
      mindText(getLang(), 'willDeleteEmptyTable'),
    ])
  })

  it('names the tables the deletion itself matches', async () => {
    const w = wired()
    const para = (text: string) => ({ type: 'docParagraph', content: [{ type: 'text', text }] })
    const table = (text: string) => ({
      type: 'docTable',
      content: [
        { type: 'docTableRow', content: [{ type: 'docTableCell', content: [para(text)] }] },
      ],
    })
    w.editor.commands.setContent({
      type: 'doc',
      content: [table('Item'), para('Beta'), table('ITEM')],
    })
    const gone = (text: string) => mindText(getLang(), 'willDeleteTable', { text })
    const target = { nodeType: 'table', containsText: 'item', matchCase: false }

    expect(await said(w, 'apply_ops', { ops: [{ op: 'deleteBlocks', target }] })).toEqual([
      gone('Item'),
      gone('ITEM'),
    ])
    // with the first table selected, a deletion within the selection takes that one
    w.editor.commands.setTextSelection({ from: 1, to: w.editor.state.doc.child(0).nodeSize - 1 })
    const selected = { nodeType: 'table', scope: 'selection' }
    expect(await said(w, 'apply_ops', { ops: [{ op: 'deleteBlocks', target: selected }] })).toEqual(
      [gone('Item')],
    )
  })

  it('shows no card for an edit that an earlier one of the card moves', () => {
    const w = wired()
    const remove = {
      id: 'a',
      name: 'apply_ops',
      input: { ops: [{ op: 'deleteBlocks', target: { blockIndexes: [0] } }] },
    }
    const replace = (at: number) => ({
      id: 'b',
      name: 'replace_blocks',
      input: { startBlockIndex: at, endBlockIndex: at, html: '<p>x</p>' },
    })

    expect(() => w.port.describe!(replace(1), [remove])).toThrow('read the document again')
    // a rewrite of as many blocks as it takes moves none of the numbers after it
    expect(() => w.port.describe!({ ...remove, id: 'c' }, [replace(0)])).not.toThrow()
    // an edit above the one before it is where its number says
    const below = {
      ...remove,
      input: { ops: [{ op: 'deleteBlocks', target: { blockIndexes: [2] } }] },
    }
    expect(() => w.port.describe!(replace(0), [below])).not.toThrow()
  })

  it('says a picture goes where the new blocks leave it out', async () => {
    const w = wired()
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    w.editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'docParagraph',
          content: [
            { type: 'text', text: 'Figure ' },
            { type: 'docInlineImage', attrs: { dataUrl: png, widthPx: 20, heightPx: 20 } },
          ],
        },
      ],
    })
    const replace = (html: string) =>
      said(w, 'replace_blocks', { startBlockIndex: 0, endBlockIndex: 0, html })

    expect(await replace('<p>Figure</p>')).toContain(vi_('willPictureDelete'))
    expect(await replace('<p>Figure <img src="doc:0.0"></p>')).toEqual([
      mindText(getLang(), 'willReplaceText', { text: 'Figure' }),
    ])
  })
})
