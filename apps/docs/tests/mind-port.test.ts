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
  const version: { now: unknown } = { now: 'doc' }
  const side = createAiSideState({ header }, () => version.now)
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
  let sealed: Promise<void> = Promise.resolve()
  const host: DocsMindHost = {
    editor: () => editor,
    side: () => side,
    outside: () => [notes.list],
    ready: async () => {},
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
  return { editor, header, notes, version, started, port, run, turn, end }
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

  it('offers none for a write that came between two tools of the turn', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => void append(w.editor, ' one'))
    append(w.editor, ' typed')
    await w.run(() => void append(w.editor, ' two'))
    await w.end()
    expect(w.port.undoable!(point)).toBe(false)
  })

  it('offers none for a turn that wrote a footnote, which no snapshot holds', async () => {
    const w = wired()
    const point = w.turn()
    await w.run(() => {
      append(w.editor, ' after')
      w.notes.list = ['note']
    })
    await w.end()
    expect(w.port.undoable!(point)).toBe(false)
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
