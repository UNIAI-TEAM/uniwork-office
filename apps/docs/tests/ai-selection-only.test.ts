/**
 * "Selection only" AI requests (genspark-ai/genoffice#3161): the request
 * carries the selection and its position, never the document outline or
 * earlier chat turns, and every edit stays inside the selected blocks, so the
 * rest of the document is unchanged byte for byte.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import {
  AgentLoop,
  type AgentMessage,
  type AgentStreamCallbacks,
  type AgentToolCall,
  type AgentTransport,
} from '@genoffice/agent-core'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { createDocsSkill } from '../src/renderer/ai/docs-skill'
import {
  buildSelectionOnlyContext,
  getSelectionScope,
  selectionOnlySpan,
} from '../src/renderer/ai/protocol'
import { runScopedTool, SCOPE_OFF_TOOLS } from '../src/renderer/ai/selection-scope'
import {
  aiScopeRange,
  setAiScope,
  keepAiScope,
  keptAiScope,
  writeInAiScope,
} from '../src/renderer/editor/ai-scope-guard'
import { ANCHOR_REBASE_META, BatchTopLevelAttrStep } from '../src/renderer/editor/anchor-rebase'
import { PERM_REGIONS_LOAD } from '../src/renderer/editor/perm-regions'

interface JsonNode {
  type: string
  attrs?: Record<string, unknown>
  content?: JsonNode[]
  text?: string
}

const text = (t: string): JsonNode => ({ type: 'text', text: t })
const heading = (t: string): JsonNode => ({
  type: 'docHeading',
  attrs: { docxIndex: null, level: 2 },
  content: [text(t)],
})
const para = (t: string): JsonNode => ({
  type: 'docParagraph',
  attrs: { docxIndex: null },
  content: [text(t)],
})

/** a CV: 0 Name | 1 Summary heading | 2 summary | 3 Experience heading | 4 experience */
const CV = () => [
  para('Jane Doe'),
  heading('Summary'),
  para('Engineer with ten years of experience building web apps.'),
  heading('Experience'),
  para('Lead engineer at Example Corp since 2019.'),
]

const liveEditors: Editor[] = []
afterEach(() => {
  for (const editor of liveEditors.splice(0)) editor.destroy()
})

function createEditor(content: JsonNode[]): Editor {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: { type: 'doc', content },
  })
  liveEditors.push(editor)
  return editor
}

/** select the whole text of top-level block `index` */
function selectBlock(editor: Editor, index: number): void {
  let from = 0
  editor.state.doc.forEach((node, offset, i) => {
    if (i === index) from = offset
  })
  const node = editor.state.doc.child(index)
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, from + 1, from + node.nodeSize - 1),
    ),
  )
}

/** the JSON of every top-level block except `index`: what must not change */
const outside = (editor: Editor, index: number): string =>
  JSON.stringify(
    (editor.getJSON().content ?? []).filter((_, i) => i !== index) as unknown as JsonNode[],
  )

const NUM_IDS = { bullet: null, ordered: null }
/** a message's text; tool-result messages carry none */
const textOf = (m: AgentMessage | undefined): string => (m && 'text' in m ? m.text : '')
const flush = () => new Promise((r) => setTimeout(r, 0))

function skillFor(editor: Editor, selectionOnly: () => boolean | { from: number; to: number }) {
  return createDocsSkill(
    () => editor,
    () => NUM_IDS,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    selectionOnly,
  )
}

const call = (name: string, input: Record<string, unknown> = {}): AgentToolCall => ({
  id: name,
  name,
  input,
})

describe('the selection-only context', () => {
  it('carries the selection and its position, and no document outline', () => {
    const editor = createEditor(CV())
    selectBlock(editor, 2)
    const context = buildSelectionOnlyContext(editor, getSelectionScope(editor))
    expect(context).toContain('Engineer with ten years of experience')
    expect(context).toContain('blocks 2-2')
    expect(context).toContain('5 top-level blocks')
    expect(context).not.toContain('Document block list')
    expect(context).not.toContain('Jane Doe')
    expect(context).not.toContain('Example Corp')
  })
})

describe('a Selection only request through the agent loop', () => {
  /** transport recording what each model request carries */
  function recording(script: Array<(cb: AgentStreamCallbacks) => void>) {
    const requests: Array<{ messages: AgentMessage[]; tools: string[] }> = []
    let turn = 0
    const transport: AgentTransport = {
      stream(request, cb) {
        requests.push({
          messages: request.messages.map((m) => ({ ...m })),
          tools: request.tools.map((t) => t.name),
        })
        const step = script[turn++]
        if (step) queueMicrotask(() => step(cb))
        return { cancel: () => queueMicrotask(() => cb.onDone()) }
      },
    }
    return { transport, requests }
  }
  const answer = (cb: AgentStreamCallbacks) => {
    cb.onDelta('done')
    cb.onDone()
  }

  it('sends no outline and no earlier turns, and hides the tools that reach outside the body', async () => {
    const editor = createEditor(CV())
    let scoped = false
    const { transport, requests } = recording([answer, answer])
    const loop = new AgentLoop({ transport, skill: skillFor(editor, () => scoped) })

    loop.run('What is this document about?')
    await flush()
    expect(textOf(requests[0]!.messages[0])).toContain('Document block list')

    selectBlock(editor, 2)
    scoped = true
    loop.run('Rewrite this in a more senior tone', undefined, { isolated: true })
    await flush()
    const sent = requests[1]!
    expect(sent.messages).toHaveLength(1)
    const payload = textOf(sent.messages[0])
    expect(payload).toContain('Rewrite this in a more senior tone')
    expect(payload).toContain('Engineer with ten years of experience')
    expect(payload).not.toContain('Document block list')
    expect(payload).not.toContain('What is this document about?')
    expect(payload).not.toContain('Example Corp')
    for (const name of SCOPE_OFF_TOOLS) expect(sent.tools).not.toContain(name)
    expect(sent.tools).toContain('replace_blocks')
  })

  it('is off by default: the same send carries the outline', async () => {
    const editor = createEditor(CV())
    selectBlock(editor, 2)
    const { transport, requests } = recording([answer])
    const loop = new AgentLoop({ transport, skill: skillFor(editor, () => false) })
    loop.run('Rewrite this')
    await flush()
    expect(textOf(requests[0]!.messages[0])).toContain('Document block list')
    expect(requests[0]!.tools).toContain('set_header_footer')
  })
})

describe('a few words picked inside one paragraph', () => {
  function wordSkill() {
    const editor = createEditor(CV())
    let at = 0
    editor.state.doc.forEach((_node, offset, i) => {
      if (i === 2) at = offset + 1
    })
    // "Engineer"
    editor.commands.setTextSelection({ from: at, to: at + 8 })
    const skill = skillFor(editor, () => true)
    return { editor, skill, context: skill.buildContext?.() ?? '' }
  }

  it('sends those words and nothing of the paragraph around them', async () => {
    const { skill, context } = wordSkill()
    expect(context).toContain('\nEngineer\n')
    expect(context).not.toContain('ten years')
    for (const name of ['read_blocks', 'get_document_context']) {
      const exec = await skill.executeTool(call(name, { startBlockIndex: 2, endBlockIndex: 2 }))
      expect(exec.output).not.toContain('ten years')
    }
  })

  it('changes those words only', async () => {
    const { editor, skill } = wordSkill()
    const whole = await skill.executeTool(
      call('replace_blocks', { startBlockIndex: 2, endBlockIndex: 2, html: '<p>Changed</p>' }),
    )
    expect(whole.isError).toBe(true)
    const words = await skill.executeTool(call('replace_selection', { html: 'Architect' }))
    expect(words.isError, words.output).toBeFalsy()
    expect(editor.state.doc.child(2).textContent).toBe(
      'Architect with ten years of experience building web apps.',
    )
  })
})

describe('the limit after the document changes under a run', () => {
  const read = (index: number) =>
    call('read_blocks', { startBlockIndex: index, endBlockIndex: index })

  it('does not grow to the paragraphs when the selected word is split', async () => {
    const editor = createEditor(CV())
    let at = 0
    editor.state.doc.forEach((_node, offset, i) => {
      if (i === 2) at = offset + 1
    })
    editor.commands.setTextSelection({ from: at, to: at + 8 })
    const skill = skillFor(editor, () => true)
    skill.buildContext?.()
    editor.view.dispatch(editor.state.tr.split(at + 4))
    for (const c of [read(2), read(3), call('get_document_context')]) {
      expect((await skill.executeTool(c)).output).not.toContain('ten years')
    }
  })

  it('reads nothing once the selected text is deleted', async () => {
    const editor = createEditor(CV())
    let at = 0
    editor.state.doc.forEach((_node, offset, i) => {
      if (i === 2) at = offset + 1
    })
    editor.commands.setTextSelection({ from: at, to: at + 8 })
    const skill = skillFor(editor, () => true)
    skill.buildContext?.()
    editor.view.dispatch(editor.state.tr.delete(at, at + 8))
    for (const c of [read(2), call('get_document_context')]) {
      const exec = await skill.executeTool(c)
      expect(exec.isError).toBe(true)
      expect(exec.output).not.toContain('ten years')
    }
  })

  it('is over when the user replaces the text, and typing there does not revive it', async () => {
    const replaced = (editor: Editor, at: number, size: number) =>
      editor.view.dispatch(editor.state.tr.insertText('Private words typed now', at, at + size))
    const removedThenTyped = (editor: Editor, at: number) => {
      editor.view.dispatch(editor.state.tr.delete(at, at + 8))
      editor.view.dispatch(editor.state.tr.insertText('Private words', at))
    }
    for (const change of [replaced, removedThenTyped]) {
      const editor = createEditor(CV())
      let at = 0
      let size = 0
      editor.state.doc.forEach((node, offset, i) => {
        if (i !== 2) return
        at = offset + 1
        size = node.content.size
      })
      editor.commands.setTextSelection({ from: at, to: at + 8 })
      const skill = skillFor(editor, () => true)
      skill.buildContext?.()
      change(editor, at, size)
      const before = JSON.stringify(editor.getJSON())
      for (const c of [
        read(2),
        call('get_document_context'),
        call('replace_selection', { html: 'AI' }),
        call('replace_blocks', { startBlockIndex: 2, endBlockIndex: 2, html: '<p>AI</p>' }),
      ]) {
        const exec = await skill.executeTool(c)
        expect(exec.isError).toBe(true)
        expect(exec.output).not.toContain('Private')
      }
      expect(JSON.stringify(editor.getJSON())).toBe(before)
      // a write that was already waiting
      expect(
        writeInAiScope(editor, () => editor.view.dispatch(editor.state.tr.insertText('AI', at))),
      ).toBe(true)
    }
  })

  it.each(['', 'A', 'OK', 'One', 'Engineer'])(
    'is over once the whole paragraph "%s" was replaced, however it was done',
    async (words) => {
      type Change = (editor: Editor, at: number) => void
      const typed = 'Private words'
      const ways: Change[] = [
        (editor, at) =>
          editor.view.dispatch(editor.state.tr.insertText(typed, at, at + words.length)),
        (editor, at) => {
          if (words) editor.view.dispatch(editor.state.tr.delete(at, at + words.length))
          editor.view.dispatch(editor.state.tr.insertText(typed, at))
        },
        // letter by letter, with the new words already in the middle
        (editor, at) => {
          const half = Math.floor(words.length / 2)
          editor.view.dispatch(editor.state.tr.insertText(typed, at + half))
          for (let i = 0; i < half; i++) editor.view.dispatch(editor.state.tr.delete(at, at + 1))
          for (let i = half; i < words.length; i++) {
            const end = at + typed.length
            editor.view.dispatch(editor.state.tr.delete(end, end + 1))
          }
        },
      ]
      for (const change of ways) {
        const editor = createEditor([
          para('Before'),
          words ? para(words) : { type: 'docParagraph', attrs: { docxIndex: null } },
          para('After'),
        ])
        const at = editor.state.doc.child(0).nodeSize + 1
        const range = { from: at - 1, to: at + words.length + 1 }
        const id = keepAiScope(editor, range)!
        const skill = skillFor(editor, () => range)
        skill.buildContext?.()
        change(editor, at)
        expect(editor.state.doc.child(1).textContent).toBe(typed)
        for (const c of [read(1), call('get_document_context')]) {
          const exec = await skill.executeTool(c)
          expect(exec.isError).toBe(true)
          expect(exec.output).not.toContain('Private')
        }
        expect(keptAiScope(editor, id)).toBeNull()
      }
    },
  )

  it('goes on after a small correction inside it', async () => {
    const editor = createEditor(CV())
    selectBlock(editor, 2)
    const skill = skillFor(editor, () => true)
    skill.buildContext?.()
    const at = aiScopeRange(editor)!.from + 1
    editor.view.dispatch(editor.state.tr.insertText('An engineer', at, at + 8))
    expect((await skill.executeTool(read(2))).output).toContain('An engineer with ten years')
  })

  it('leaves out what the user types next to the selected words', async () => {
    const editor = createEditor(CV())
    editor.commands.setTextSelection({ from: 1, to: 5 })
    const skill = skillFor(editor, () => true)
    skill.buildContext?.()
    editor.view.dispatch(editor.state.tr.insertText('SECRET', 5))
    editor.view.dispatch(editor.state.tr.insertText('SECRET', 1))
    const { output } = await skill.executeTool(call('get_document_context'))
    expect(output).toContain('\nJane\n')
  })

  it('does not take in a neighbour the selected paragraph was joined with', async () => {
    const editor = createEditor(CV())
    selectBlock(editor, 4)
    const skill = skillFor(editor, () => true)
    skill.buildContext?.()
    let end = 0
    editor.state.doc.forEach((_node, offset, i) => {
      if (i === 4) end = offset
    })
    editor.view.dispatch(editor.state.tr.delete(end - 1, end + 1))
    for (const c of [read(3), call('get_document_context')]) {
      expect((await skill.executeTool(c)).output).not.toContain('Experience')
    }
  })
})

describe('writes that do not go through the editor', () => {
  it('does not offer accepting or rejecting changes', async () => {
    const editor = createEditor(CV())
    selectBlock(editor, 2)
    const skill = skillFor(editor, () => true)
    skill.buildContext?.()
    const names = skill.tools.map((tool) => tool.name)
    for (const name of ['accept_changes', 'reject_changes']) {
      expect(names).not.toContain(name)
      expect((await skill.executeTool(call(name, { all: true }))).isError).toBe(true)
    }
  })

  it('drafts a comment on the selection only, and quotes nothing else', async () => {
    const editor = createEditor(CV())
    selectBlock(editor, 2)
    setAiScope(editor, selectionOnlySpan(editor, getSelectionScope(editor)))
    const ran: unknown[] = []
    const comment = (input: Record<string, unknown>) =>
      runScopedTool(editor, call('add_comment', { comment: 'x', ...input }), () => {
        ran.push(input)
        return { output: 'drafted', mutated: false, summary: '' }
      }) as { output: string; isError?: boolean }
    const other = comment({ blockIndex: 4 })
    expect(other.isError).toBe(true)
    expect(other.output).not.toContain('Example')
    expect(ran).toHaveLength(0)
    expect(comment({ blockIndex: 2 }).output).toBe('drafted')
  })
})

describe('the guard while a tool waits', () => {
  it('lets the user type elsewhere, and still refuses a write outside', () => {
    const editor = createEditor(CV())
    selectBlock(editor, 2)
    const skill = skillFor(editor, () => true)
    skill.buildContext?.()
    // no panel card here: the call itself must not leave the guard on
    void skill.executeTool(call('ask_clarification', { questions: [] }))
    const end = editor.state.doc.content.size - 1
    editor.view.dispatch(editor.state.tr.insertText('!', end))
    expect(editor.state.doc.child(4).textContent.endsWith('!')).toBe(true)
    const refused = writeInAiScope(editor, () =>
      editor.view.dispatch(editor.state.tr.insertText('?', end)),
    )
    expect(refused).toBe(true)
    expect(editor.state.doc.textContent).not.toContain('?')
  })
})

describe('a kept selection', () => {
  it('follows edits, and is gone once its text is', () => {
    const editor = createEditor(CV())
    const id = keepAiScope(editor, { from: 12, to: 16 })!
    editor.view.dispatch(editor.state.tr.insertText('Dr ', 1))
    expect(keptAiScope(editor, id)).toMatchObject({ from: 15, to: 19 })
    editor.view.dispatch(editor.state.tr.delete(14, 20))
    expect(keptAiScope(editor, id)).toBeNull()
  })

  it.each(['transition', 'remap'])('stays when a save only moves anchors (%s)', (kind) => {
    const editor = createEditor(CV())
    const id = keepAiScope(editor, { from: 12, to: 16 })!
    setAiScope(editor, { from: 12, to: 16 })
    editor.view.dispatch(
      editor.state.tr
        .step(new BatchTopLevelAttrStep([{ pos: 0, attrs: { docxIndex: 7 } }]))
        .setMeta(ANCHOR_REBASE_META, {
          kind,
          fromEpoch: null,
          toEpoch: 1,
          indexMap: new Map(),
        })
        .setMeta(PERM_REGIONS_LOAD, true),
    )
    expect(keptAiScope(editor, id)).toMatchObject({ from: 12, to: 16 })
    expect(aiScopeRange(editor)?.lost).toBeFalsy()
  })

  it.each([
    ['another paragraph', { from: 9, to: 16 }, 11, 13],
    ['a letter it does not hold, in a scope around both', { from: 0, to: 16 }, 11, 13],
    ['one of its own letters', { from: 0, to: 16 }, 4, 5],
  ])('keeps counting what the user removed while the AI edits %s', (_what, scope, from, to) => {
    const editor = createEditor([para('OK'), para('space'), para('Other')])
    const { view } = editor
    // "OK" is queued; the text between its letters is the user's own
    const id = keepAiScope(editor, { from: 0, to: 4 })!
    view.dispatch(editor.state.tr.insertText('PRIVATE', 2))
    setAiScope(editor, scope)
    view.dispatch(editor.state.tr.delete(1, 2))
    writeInAiScope(editor, () => view.dispatch(editor.state.tr.insertText('x', from, to)))
    const words = editor.state.doc.child(0).textContent
    view.dispatch(editor.state.tr.delete(words.length, words.length + 1))
    expect(keptAiScope(editor, id)).toBeNull()
  })

  it.each(['before', 'after'])(
    'does not count what the AI writes over the whole paragraph %s it',
    (side) => {
      const editor = createEditor(
        side === 'after' ? [para('OK'), para('space')] : [para('space'), para('OK')],
      )
      const { view } = editor
      const start = side === 'after' ? 0 : 7
      const id = keepAiScope(editor, { from: start, to: start + 4 })!
      view.dispatch(editor.state.tr.insertText('PRIVATE', start + 2))
      view.dispatch(editor.state.tr.delete(start + 1, start + 2))
      setAiScope(editor, { from: 0, to: editor.state.doc.content.size })
      const other = side === 'after' ? 10 : 0
      const longer = editor.schema.nodeFromJSON(para('a much longer paragraph'))
      writeInAiScope(editor, () =>
        view.dispatch(editor.state.tr.replaceWith(other, other + 7, longer)),
      )
      const kept = keptAiScope(editor, id)!
      expect(editor.state.doc.textBetween(kept.from, kept.to)).toBe('PRIVATEK')
      view.dispatch(editor.state.tr.delete(kept.to - 2, kept.to - 1))
      expect(keptAiScope(editor, id)).toBeNull()
    },
  )

  it('does not let words the AI adds inside it make up for what the user removed', () => {
    const editor = createEditor([para('OK'), para('space')])
    const { view } = editor
    const id = keepAiScope(editor, { from: 0, to: 4 })!
    view.dispatch(editor.state.tr.insertText('PRIVATE', 2))
    view.dispatch(editor.state.tr.delete(1, 2))
    setAiScope(editor, { from: 0, to: 10 })
    writeInAiScope(editor, () => view.dispatch(editor.state.tr.insertText('many words ', 8)))
    const end = editor.state.doc.child(0).nodeSize - 1
    view.dispatch(editor.state.tr.delete(end - 1, end))
    expect(keptAiScope(editor, id)).toBeNull()
  })

  it('does not take in what the AI adds beside it for another request', () => {
    const editor = createEditor([para('One'), para('Two')])
    const id = keepAiScope(editor, { from: 5, to: 10 })!
    setAiScope(editor, { from: 0, to: 5 })
    writeInAiScope(editor, () =>
      editor.view.dispatch(editor.state.tr.insert(5, editor.schema.nodeFromJSON(para('Added')))),
    )
    expect(keptAiScope(editor, id)).toMatchObject({ from: 12, to: 17 })
  })

  it('is gone when the user types over it, and stays when the AI rewrites it', () => {
    const editor = createEditor(CV())
    const id = keepAiScope(editor, { from: 1, to: 9 })!
    setAiScope(editor, { from: 1, to: 9 })
    writeInAiScope(editor, () => editor.view.dispatch(editor.state.tr.insertText('John Roe', 1, 9)))
    expect(keptAiScope(editor, id)).toMatchObject({ from: 1, to: 9 })
    editor.view.dispatch(editor.state.tr.insertText('Someone', 1, 9))
    expect(keptAiScope(editor, id)).toBeNull()
  })
})

describe('edits in a Selection only run', () => {
  /** a scoped skill whose context has been built for the selection on block 2 */
  function scopedSkill() {
    const editor = createEditor(CV())
    selectBlock(editor, 2)
    const skill = skillFor(editor, () => true)
    skill.buildContext?.()
    return { editor, skill }
  }

  it('applies an edit inside the selected blocks and leaves the rest byte for byte', async () => {
    const { editor, skill } = scopedSkill()
    const before = outside(editor, 2)
    const exec = await skill.executeTool(
      call('replace_blocks', {
        startBlockIndex: 2,
        endBlockIndex: 2,
        html: '<p>Senior engineer leading web platforms for ten years.</p>',
      }),
    )
    expect(exec.isError).toBeFalsy()
    expect(editor.state.doc.child(2).textContent).toBe(
      'Senior engineer leading web platforms for ten years.',
    )
    expect(outside(editor, 2)).toBe(before)
  })

  it('refuses an edit outside the selected blocks and changes nothing', async () => {
    const { editor, skill } = scopedSkill()
    const before = JSON.stringify(editor.getJSON())
    const exec = await skill.executeTool(
      call('replace_blocks', { startBlockIndex: 4, endBlockIndex: 4, html: '<p>Changed</p>' }),
    )
    expect(exec.isError).toBe(true)
    expect(exec.output).toMatch(/limited to the user’s selection/)
    expect(JSON.stringify(editor.getJSON())).toBe(before)
  })

  it('refuses a document-wide find and replace that reaches past the selection', async () => {
    const { editor, skill } = scopedSkill()
    const before = JSON.stringify(editor.getJSON())
    const exec = await skill.executeTool(
      call('apply_ops', { ops: [{ op: 'findReplace', find: 'engineer', replace: 'developer' }] }),
    )
    // "Lead engineer" in block 4 is outside: the edit is refused as a whole
    expect(exec.isError).toBe(true)
    expect(JSON.stringify(editor.getJSON())).toBe(before)
  })

  it('refuses the tools that change the document outside its body', async () => {
    const { editor, skill } = scopedSkill()
    const before = JSON.stringify(editor.getJSON())
    const exec = await skill.executeTool(
      call('set_header_footer', { type: 'default', part: 'header', html: '<p>New</p>' }),
    )
    expect(exec.isError).toBe(true)
    expect(JSON.stringify(editor.getJSON())).toBe(before)
  })

  it('keeps a block the AI adds inside the selection editable for the rest of the run', async () => {
    const { editor, skill } = scopedSkill()
    const before = outside(editor, 2)
    await skill.executeTool(
      call('replace_blocks', {
        startBlockIndex: 2,
        endBlockIndex: 2,
        html: '<p>Line one.</p><p>Line two.</p>',
      }),
    )
    const exec = await skill.executeTool(
      call('replace_blocks', { startBlockIndex: 3, endBlockIndex: 3, html: '<p>Line 2.</p>' }),
    )
    expect(exec.isError).toBeFalsy()
    expect(editor.state.doc.child(3).textContent).toBe('Line 2.')
    // the blocks around the selection are untouched
    const all = editor.getJSON().content ?? []
    expect(JSON.stringify([...all.slice(0, 2), ...all.slice(4)])).toBe(before)
  })

  it('never blocks the user’s own typing outside the selection', () => {
    const { editor } = scopedSkill()
    expect(aiScopeRange(editor)).not.toBeNull()
    const end = editor.state.doc.content.size - 1
    editor.view.dispatch(editor.state.tr.insertText('!', end))
    expect(editor.state.doc.child(4).textContent).toBe('Lead engineer at Example Corp since 2019.!')
  })

  it('an ordinary run clears the scope', () => {
    const editor = createEditor(CV())
    selectBlock(editor, 2)
    let scoped = true
    const skill = skillFor(editor, () => scoped)
    skill.buildContext?.()
    expect(aiScopeRange(editor)).not.toBeNull()
    scoped = false
    skill.buildContext?.()
    expect(aiScopeRange(editor)).toBeNull()
  })
})
