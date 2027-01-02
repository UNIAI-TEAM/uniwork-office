// @vitest-environment jsdom
// UNI-3062: when Word's Mind turn may be taken back. The undo puts a snapshot in the document's
// place, so it is offered only while everything it would replace is as the turn left it.
import { afterEach, describe, expect, it } from 'vitest'
import type { Editor } from '@tiptap/core'
import type { AgentSkill } from '@genoffice/agent-core'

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
  const notes: { list: readonly string[] } = { list: [] }
  const side = createAiSideState({ header }, () => 'doc')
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
  const host: DocsMindHost = {
    editor: () => editor,
    side: () => side,
    outside: () => [notes.list],
    ready: async () => {},
    runStarted: () => {},
    runEnded: () => {},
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
  const end = () => port.runEnded!({ mutated: true })
  return { editor, header, notes, port, run, turn, end }
}

describe('Word’s Mind port', () => {
  it('takes back the text and the state beside it that a turn changed', async () => {
    const w = wired()
    const point = w.turn()
    expect(w.port.undoable!(point)).toBeUndefined()
    await w.run(() => {
      append(w.editor, ' after')
      w.header.set('AI header')
    })
    w.end()

    expect(w.port.undoable!(point)).toBe(true)
    await w.port.undo!(point)
    expect(w.editor.state.doc.textContent).toBe('Before')
    expect(w.header.value).toBe('H')
  })

  it('offers none once something else changed the document or the state after the turn', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' after'))
    w.end()
    expect(w.port.undoable!(point)).toBe(true)

    w.header.set('typed')
    expect(w.port.undoable!(point)).toBe(false)
    expect(() => w.port.undo!(point)).toThrow()
    expect(w.editor.state.doc.textContent).toBe('Before after')
  })

  it('offers none for a write that came between two tools of the turn', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' one'))
    append(w.editor, ' typed')
    await w.run(() => void append(w.editor, ' two'))
    w.end()
    expect(w.port.undoable!(point)).toBe(false)
  })

  it('offers none for a turn that wrote a footnote, which no snapshot holds', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => {
      append(w.editor, ' after')
      w.notes.list = ['note']
    })
    w.end()
    expect(w.port.undoable!(point)).toBe(false)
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
    w.end()
    expect(w.port.undoable!(point)).toBe(false)
    finish()
    await call
    expect(w.port.undoable!(point)).toBe(true)
  })
})
