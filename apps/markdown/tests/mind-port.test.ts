// The Markdown editor as Mind's document: a turn holds the page, its edits are ONE history step
// (properties block included), and the port only claims an undo that really brings everything back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import type { AgentSkill } from '@genoffice/agent-core'
import { undoDepth } from '@tiptap/pm/history'
import { mindText, type MindStringKey } from '@genoffice/ui'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { runOps, uiOp, type MdOp } from '../src/renderer/editor/ops'
import { runHistoryOf, setRunFrontmatterSink } from '../src/renderer/editor/aiRunHistory'
import {
  createMarkdownMindPort,
  type MarkdownMindHost,
  type MarkdownMindPort,
} from '../src/renderer/ai/mind-port'
import { getLang, t } from '../src/renderer/i18n/locale'

const editors: Editor[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const e of editors.splice(0)) e.destroy()
  document.body.replaceChildren()
})
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-15T10:00:00Z'))
})

const START = 'one\n\ntwo\n\nthree'

interface Setup {
  editor: Editor
  port: MarkdownMindPort
  text(): string
  fm(): string
  setFm(raw: string): void
  replaceDocument(md: string): void
  rewrite(from: string, to: string): void
  blocked: ReturnType<typeof vi.fn>
  flush: ReturnType<typeof vi.fn>
  restoreEditable: ReturnType<typeof vi.fn>
  ended: Promise<void>[]
  writable: boolean
  /** the next tool call does this */
  next: () => Promise<void> | void
}

function setup(md = START): Setup {
  const element = document.createElement('div')
  document.body.append(element)
  const editor = new Editor({
    element,
    extensions: buildExtensions({
      slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
      slashItems: () => [],
    }),
    content: '',
  })
  editors.push(editor)
  let frontmatter = ''
  let generation = 0
  const load = (next: string) => {
    generation++
    editor
      .chain()
      .setMeta('addToHistory', false)
      .setContent(next, { contentType: 'markdown' })
      .run()
  }
  load(md)
  setRunFrontmatterSink(editor, (raw) => {
    frontmatter = raw
  })
  const blocked = vi.fn()
  const flush = vi.fn()
  const restoreEditable = vi.fn()
  const ended: Promise<void>[] = []
  const state = {
    editor,
    blocked,
    flush,
    restoreEditable,
    ended,
    writable: true,
    next: () => {},
  } as Setup
  const host: MarkdownMindHost = {
    editor: () => editor,
    frontmatter: () => frontmatter,
    generation: () => generation,
    writable: () => state.writable,
    flush,
    restoreEditable,
    blocked,
    turnNamed: () => {},
    runStarted: () => {},
    runEnded: (_mutated, sealed) => void ended.push(sealed),
  }
  const skill: AgentSkill = {
    id: 'fake',
    systemPrompt: '',
    tools: [],
    executeTool: async (call) => {
      await state.next()
      return { call, output: 'ok', isError: false, mutated: true, summary: 'edited' }
    },
  }
  state.port = createMarkdownMindPort(skill, () => host)
  state.text = () => editor.getMarkdown().trim()
  state.fm = () => frontmatter
  state.setFm = (raw) => {
    const before = frontmatter
    frontmatter = raw
    runHistoryOf(editor).recordFrontmatter(before, raw)
  }
  state.replaceDocument = load
  state.rewrite = (from, to) => {
    const tr = editor.state.tr
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'image' && node.attrs.src === from)
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: to })
    })
    editor.view.dispatch(tr.setMeta('addToHistory', false))
    state.port.rewrote([{ from, to }])
  }
  return state
}

const pause = (): void => {
  vi.setSystemTime(Date.now() + 5000)
}
const edit = (editor: Editor, ...ops: MdOp[]) => runOps(editor, ops, { source: 'ai' })
const call = { id: 'c1', name: 'edit', input: {} }
const signal = new AbortController().signal

/** one turn as the controller drives it: started, made ready, each tool behind a snapshot */
async function turn(s: Setup, ...tools: Array<() => void>) {
  s.port.runStarted?.({ question: 'q' })
  await s.port.ready()
  let point = undefined as ReturnType<NonNullable<MarkdownMindPort['captureSnapshot']>> | undefined
  for (const tool of tools) {
    const snapshot = s.port.captureSnapshot!()
    point ??= snapshot
    s.next = tool
    await s.port.skill.executeTool(call, signal)
    pause()
  }
  s.port.runEnded?.({ mutated: tools.length > 0 })
  await s.ended.at(-1)
  return point!
}

const rewriteOne = (s: Setup) => () =>
  edit(s.editor, { op: 'replaceText', target: { start: 0 }, find: 'one', replace: 'ONE' })
const addLine = (s: Setup) => () =>
  edit(s.editor, { op: 'insertContent', after: 2, markdown: 'four' })

describe('a Mind turn on a Markdown document', () => {
  it('is one undo step, properties block included', async () => {
    const s = setup()
    const before = s.text()
    const point = await turn(s, rewriteOne(s), () => s.setFm('---\ntitle: x\n---\n'), addLine(s))
    expect(s.text()).toContain('four')
    expect(undoDepth(s.editor.state)).toBe(1)
    expect(s.port.undoable?.(point)).toBe(true)
    expect(s.port.undoKeys?.(point)).toEqual({ place: 'document', laterFirst: false, presses: 1 })

    s.port.undo!(point)
    expect(s.text()).toBe(before)
    expect(s.fm()).toBe('')
    expect(s.port.undoable?.(point)).toBe(false)
    expect(s.port.undoKeys?.(point)).toBeUndefined()
  })

  it('holds the page: typing, toolbar edits and undo are refused until it is over', async () => {
    const s = setup()
    s.port.runStarted?.({ question: 'q' })
    await s.port.ready()
    s.port.captureSnapshot!()
    s.next = rewriteOne(s)
    await s.port.skill.executeTool(call, signal)
    const during = s.text()

    expect(s.editor.isEditable).toBe(false)
    s.editor.commands.insertContent('typed')
    expect(uiOp(s.editor, { op: 'insertContent', after: 2, markdown: 'by hand' })).toBeDefined()
    s.editor.commands.undo()
    expect(s.text()).toBe(during)
    expect(s.blocked).toHaveBeenCalled()

    // Mind's own later edits still land
    addLine(s)()
    expect(s.text()).toContain('four')

    s.port.runEnded?.({ mutated: true })
    await s.ended.at(-1)
    expect(s.editor.isEditable).toBe(true)
    expect(s.restoreEditable).toHaveBeenCalled()
    s.editor.commands.insertContent('typed')
    expect(s.text()).toContain('typed')
  })

  it("lets a failed edit of Mind's be rolled back, in the same step", async () => {
    const s = setup()
    const before = s.text()
    const point = await turn(s, () => {
      rewriteOne(s)()
      pause()
      edit(
        s.editor,
        { op: 'insertContent', after: 2, markdown: 'half' },
        { op: 'replaceText', target: { start: 0 }, find: 'no such words', replace: 'x' },
      )
    })
    s.port.undo!(point)
    expect(s.text()).toBe(before)
  })

  it('stays locked after a stop until the tool it cut off has settled', async () => {
    const s = setup()
    let finish = () => {}
    s.port.runStarted?.({ question: 'q' })
    await s.port.ready()
    const point = s.port.captureSnapshot!()
    s.next = () =>
      new Promise<void>((resolve) => {
        finish = () => {
          rewriteOne(s)()
          resolve()
        }
      })
    const tool = s.port.skill.executeTool(call, signal)
    s.port.runEnded?.({ mutated: true })
    expect(s.editor.isEditable).toBe(false)
    expect(s.port.undoable?.(point)).toBe(false)
    finish()
    await tool
    await s.ended.at(-1)
    expect(s.editor.isEditable).toBe(true)
    expect(s.port.undoable?.(point)).toBe(true)
  })

  it('a turn asked while the last one is still settling gets its own step', async () => {
    const s = setup()
    let finish = () => {}
    s.port.runStarted?.({ question: 'first' })
    await s.port.ready()
    s.port.captureSnapshot!()
    s.next = () =>
      new Promise<void>((resolve) => {
        finish = () => {
          rewriteOne(s)()
          resolve()
        }
      })
    const tool = s.port.skill.executeTool(call, signal)
    s.port.runEnded?.({ mutated: true })
    s.port.runStarted?.({ question: 'second' })
    const ready = s.port.ready()
    finish()
    await tool
    await ready
    const between = s.text()
    const point = s.port.captureSnapshot!()
    s.next = addLine(s)
    await s.port.skill.executeTool(call, signal)
    s.port.runEnded?.({ mutated: true })
    await s.ended.at(-1)
    s.port.undo!(point)
    expect(s.text()).toBe(between)
  })

  it('applies pending source text before it reads the document', async () => {
    const s = setup()
    s.port.runStarted?.({ question: 'q' })
    expect(s.flush).not.toHaveBeenCalled()
    await s.port.ready()
    expect(s.flush).toHaveBeenCalled()
    s.port.runEnded?.({ mutated: false })
    await s.ended.at(-1)
  })

  it('says nothing changed for a turn that changed nothing', async () => {
    const s = setup()
    const point = await turn(s, () => {})
    expect(s.port.undoable?.(point)).toBeUndefined()
    expect(s.editor.isEditable).toBe(true)
  })

  it('after later typing asks for the keys, and says how many presses', async () => {
    const s = setup()
    const point = await turn(s, rewriteOne(s))
    pause()
    s.editor.commands.insertContentAt(s.editor.state.doc.content.size, '<p>mine</p>')
    expect(s.port.undoable?.(point)).toBe(false)
    expect(() => s.port.undo!(point)).toThrow()
    expect(s.port.undoKeys?.(point)).toEqual({ place: 'document', laterFirst: true, presses: 2 })
    s.editor.commands.undo()
    expect(s.port.undoable?.(point)).toBe(true)
  })

  it('claims nothing once another document is in the editor', async () => {
    const s = setup()
    const point = await turn(s, rewriteOne(s))
    s.replaceDocument('other')
    expect(s.port.undoable?.(point)).toBe(false)
    expect(s.port.undoKeys?.(point)).toBeUndefined()
  })

  it('claims nothing after the properties block was changed by hand', async () => {
    const s = setup()
    const point = await turn(s, () => s.setFm('---\ntitle: x\n---\n'))
    s.setFm('---\ntitle: mine\n---\n')
    expect(s.port.undoable?.(point)).toBe(false)
    expect(s.port.undoKeys?.(point)).toBeUndefined()
  })

  it('does not write into a document that became view-only', async () => {
    const s = setup()
    const point = await turn(s, rewriteOne(s))
    s.writable = false
    expect(s.port.undoable?.(point)).toBe(false)
  })

  it('still takes a turn back after a save renamed its pictures', async () => {
    const s = setup()
    const before = s.text()
    const point = await turn(s, () =>
      edit(s.editor, { op: 'insertContent', after: 2, markdown: '![p](pending/p.png)' }),
    )
    s.rewrite('pending/p.png', 'assets/p.png')
    expect(s.port.undoable?.(point)).toBe(true)
    s.port.undo!(point)
    expect(s.text()).toBe(before)
  })

  it('keeps the empty line the editor adds after a list in the same step', async () => {
    const s = setup()
    const before = s.text()
    const point = await turn(s, () =>
      edit(s.editor, { op: 'insertContent', after: 2, markdown: '## Risks\n\n- one\n- two' }),
    )
    expect(s.port.undoable?.(point)).toBe(true)
    s.editor.commands.undo()
    expect(s.text()).toBe(before)
  })

  it('takes back a turn whose failed batch had replaced a block it edited before', async () => {
    const s = setup()
    const before = s.text()
    const point = await turn(
      s,
      rewriteOne(s),
      () =>
        void edit(
          s.editor,
          { op: 'replaceBlocks', target: { start: 0 }, markdown: 'new words' },
          { op: 'replaceText', target: { start: 1 }, find: 'no such words', replace: 'x' },
        ),
    )
    const after = s.text()
    expect(s.port.undoable?.(point)).toBe(true)
    s.editor.commands.undo()
    expect(s.text()).toBe(before)
    s.editor.commands.redo()
    expect(s.text()).toBe(after)
  })
})

const DOC = '# Plan\n\nalpha beta\n\n## Work\n\ncall them'

const will = (key: MindStringKey, place = '') =>
  place ? `${mindText(getLang(), key)}: ${place}` : mindText(getLang(), key)

const said = async (s: Setup, name: string, input: Record<string, unknown>) =>
  (await s.port.describe!({ id: 'c', name, input })).map((line) => line.where)
const ops = (s: Setup, ...list: Array<Record<string, unknown>>) =>
  said(s, 'apply_ops', { ops: list })

describe('what the card of "ask" says of a Markdown edit', () => {
  it('names the block by number, heading and words, and says what is deleted', async () => {
    const s = setup(DOC)
    expect(await ops(s, { op: 'deleteBlocks', target: { start: 3 } })).toEqual([
      will('willDelete', '¶4 “Work” › “call them”'),
    ])
    expect(
      await ops(
        s,
        { op: 'setStyle', target: { start: 1 }, style: 'bold' },
        { op: 'replaceText', target: { start: 1 }, find: 'beta', replace: '' },
        { op: 'replaceBlocks', target: { start: 2 }, markdown: '' },
      ),
    ).toEqual([
      will('willFormat', '¶2 “Plan” › “alpha beta”'),
      will('willDelete', '¶2 “Plan” › “alpha beta”'),
      will('willDelete', '¶3 “Work”'),
    ])
  })

  it('shows both ends of a range, and keeps two blocks alike apart', async () => {
    const s = setup('One\n\nTwo\n\nThree\n\nOne')
    expect(await ops(s, { op: 'deleteBlocks', target: { start: 0, end: 2 } })).toEqual([
      will('willDelete', '¶1–3 “One” … “Three”'),
    ])
    s.editor.commands.setTextSelection({ from: 2, to: 12 })
    expect(await ops(s, { op: 'deleteBlocks', target: 'selection' })).toEqual([
      will('willDelete', '¶1–3 “One” … “Three”'),
    ])
    expect(
      await ops(
        s,
        { op: 'deleteBlocks', target: { start: 0 } },
        { op: 'deleteBlocks', target: { start: 3 } },
      ),
    ).toEqual([will('willDelete', '¶1 “One”'), will('willDelete', '¶4 “One”')])
  })

  it('takes one edit of a table in a call, and "selection" after no other op', async () => {
    const s = setup('| a | b |\n| - | - |\n| c | d |\n| e | f |')
    const row = (at: number) => ({
      op: 'editTable',
      target: { start: 0 },
      action: 'deleteRow',
      row: at,
    })
    await expect(ops(s, row(1), row(2))).rejects.toThrow(/one table once/)
    await expect(
      ops(
        s,
        { op: 'setStyle', target: { start: 0 }, style: 'bold' },
        { op: 'insertContent', after: 'selection', markdown: 'x' },
      ),
    ).rejects.toThrow(/by index/)
  })

  it('tells two blocks apart that read alike', async () => {
    const s = setup('Intro\n\n[Report](a.md)\n\n[Report](b.md)')
    const drop = (id: string, start: number) => ({
      id,
      name: 'apply_ops',
      input: { ops: [{ op: 'deleteBlocks', target: { start } }] },
    })
    s.port.runStarted?.({ question: 'q' })
    await s.port.ready()
    s.port.captureSnapshot!()
    await s.port.describe!(drop('a', 0))
    await s.port.describe!(drop('b', 1))
    s.next = () => edit(s.editor, { op: 'deleteBlocks', target: { start: 0 } })
    expect((await s.port.skill.executeTool(drop('a', 0), signal)).isError).toBeFalsy()
    const ran = vi.fn()
    s.next = ran
    expect((await s.port.skill.executeTool(drop('b', 1), signal)).isError).toBe(true)
    expect(ran).not.toHaveBeenCalled()
    s.port.runEnded?.({ mutated: true })
    await s.ended.at(-1)
  })

  it('takes "selection" only in a call of one op', async () => {
    const s = setup(DOC)
    await expect(
      ops(
        s,
        { op: 'setStyle', target: { start: 1 }, style: 'bold' },
        { op: 'deleteBlocks', target: 'selection' },
      ),
    ).rejects.toThrow(/by index/)
  })

  it('says which properties a rewrite of them loses', async () => {
    const s = setup(DOC)
    const write = (yaml: string) => ops(s, { op: 'setFrontmatter', yaml })
    const label = t('fmProperties')
    expect(await write('title: x')).toEqual([will('willAdd', label)])
    s.setFm('---\ntitle: a\ntags: [b]\ndate: 2027-01-01\n---\n')
    expect(await write('title: x')).toEqual([
      will('willReplace', label),
      will('willDelete', `${label} › tags, date`),
    ])
    expect(await write('')).toEqual([will('willDelete', label)])
  })

  it('tells the removal of a row, of a column and of a whole table apart', async () => {
    const s = setup('| a | b |\n| - | - |\n| c | d |')
    const act = async (action: string, row = 0, col = 0) =>
      (await ops(s, { op: 'editTable', target: { start: 0 }, action, row, col }))[0]!
    const place = (await act('deleteTable')).split(' › ')[0]!
    expect(place.startsWith(`${will('willDelete')}: ¶1`)).toBe(true)
    expect(await act('deleteTable')).toBe(`${place} › ${t('tableDeleteTable')}`)
    expect(await act('deleteRow', 1)).toBe(`${place} › ${t('tableDeleteRow')} 2`)
    expect(await act('deleteColumn', 0, 1)).toBe(`${place} › ${t('tableDeleteCol')} 2`)
  })

  it('has a line for every editing call, and touches nothing', async () => {
    const s = setup(DOC)
    const before = s.text()
    expect(await said(s, 'write_document', { plan: 'x', replaceDocument: true })).toEqual([
      will('willRewrite'),
    ])
    expect(await said(s, 'write_document', { plan: 'x', afterIndex: 1 })).toEqual([
      will('willAdd', '↓ ¶2 “Plan” › “alpha beta”'),
    ])
    expect(await said(s, 'insert_image', { url: 'mind-image:1' })).toEqual([
      will('willPicture', '↓ ¶4 “Work” › “call them”'),
    ])
    expect(await ops(s, { op: 'insertContent', after: -1, markdown: 'top' })).toEqual([
      will('willAdd', '↑ ¶1 “Plan”'),
    ])
    expect(await ops(s, { op: 'moveBlocks', target: { start: 3 }, after: 0 })).toEqual([
      will('willMove', '¶4 “Work” › “call them” → ↓ ¶1 “Plan”'),
    ])
    expect(await said(s, 'apply_ops', {})).toEqual([will('willEdit')])
    expect(await said(s, 'another_tool', {})).toEqual([will('willEdit')])
    expect(s.text()).toBe(before)
  })

  it('refuses a call of the step whose blocks an earlier one moved', async () => {
    const s = setup('One\n\nTwo\n\nThree')
    const drop = (id: string, start: number) => ({
      id,
      name: 'apply_ops',
      input: { ops: [{ op: 'deleteBlocks', target: { start } }] },
    })
    const first = drop('a', 0)
    const second = drop('b', 1)
    s.port.runStarted?.({ question: 'q' })
    await s.port.ready()
    s.port.captureSnapshot!()
    await s.port.describe!(first)
    await s.port.describe!(second)
    s.next = () => edit(s.editor, { op: 'deleteBlocks', target: { start: 0 } })
    expect((await s.port.skill.executeTool(first, signal)).isError).toBeFalsy()
    const ran = vi.fn()
    s.next = ran
    expect((await s.port.skill.executeTool(second, signal)).isError).toBe(true)
    expect(ran).not.toHaveBeenCalled()
    expect(s.text()).toBe('Two\n\nThree')
    s.port.runEnded?.({ mutated: true })
    await s.ended.at(-1)
  })

  it('has another revision after each change of the file, and none for a save', () => {
    const s = setup('one\n\n![a](old.png)')
    const seen = () => s.port.revision()
    const first = seen()
    expect(seen()).toBe(first)
    s.rewrite('old.png', 'new.png')
    expect(seen()).toBe(first)
    rewriteOne(s)()
    const edited = seen()
    expect(edited).not.toBe(first)
    s.setFm('---\ntitle: x\n---\n')
    const named = seen()
    expect(named).not.toBe(edited)
    s.replaceDocument('one')
    expect(seen()).not.toBe(named)
  })
})
