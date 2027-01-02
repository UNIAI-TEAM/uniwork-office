// UNI-3062: HTML as the document Mind. A turn's writes go into the real source history, and the
// turn's undo is offered only while Ctrl+Z provably brings back all of it.
import { describe, expect, it, vi } from 'vitest'
import { history, isolateHistory, redo, undo } from '@codemirror/commands'
import { EditorState, type Transaction } from '@codemirror/state'
import type { AgentSkill } from '@genoffice/agent-core'

import { createHtmlMindPort, type HtmlMindHost } from '../src/renderer/ai/mind-port'
import {
  beginRunEffect,
  endRunEffect,
  joinRunEdits,
  runEditAnnotations,
  runHistoryExtension,
} from '../src/renderer/source/cm-run-history'

function editor(text: string) {
  let state = EditorState.create({
    doc: text,
    extensions: [history({ joinToEvent: joinRunEdits }), runHistoryExtension],
  })
  const dispatch = (tr: Transaction) => {
    state = tr.state
  }
  const page = {
    state: () => state,
    text: () => state.doc.toString(),
    /** as the AI's patches land: one transaction, part of the open run */
    ai: (insert: string) => {
      dispatch(
        state.update({
          changes: { from: state.doc.length, insert },
          annotations: runEditAnnotations(state),
        }),
      )
    },
    type: (insert: string) => {
      dispatch(
        state.update({ changes: { from: 0, insert }, annotations: isolateHistory.of('full') }),
      )
    },
    undo: () => undo({ state, dispatch }),
    redo: () => redo({ state, dispatch }),
    begin: (id: string) => dispatch(state.update(beginRunEffect(id))),
    end: () => dispatch(state.update(endRunEffect())),
  }
  return page
}

const WRITE = { id: 'w', name: 'apply_ops', input: {} }
const READ = { id: 'r', name: 'get_outline', input: {} }

function harness(text = '<p>Before</p>') {
  const page = editor(text)
  let work: () => Promise<void> | void = () => {}
  const skill: AgentSkill = {
    id: 'html',
    systemPrompt: '',
    tools: [],
    async executeTool(call) {
      await work()
      return { output: call.name, summary: call.name }
    },
  }
  let saved: { from: string; to: string } | null = null
  const host: HtmlMindHost = {
    describe: () => [{ where: 'w' }],
    savedRewrite: () => saved,
    source: () => page.state(),
    flush: vi.fn(),
    history: { begin: page.begin, end: page.end },
    undo: () => void page.undo(),
    ready: async () => {},
    turnNamed: vi.fn(),
    runStarted: vi.fn(),
    runEnded: vi.fn(),
    gone: () => false,
    markBeforeWrite: vi.fn(async () => {}),
  }
  const port = createHtmlMindPort(skill, () => host)
  const write = (insert: string) => port.wrote(() => page.ai(insert))
  const run = async (
    call: typeof WRITE,
    what: () => Promise<void> | void,
    signal = new AbortController().signal,
  ) => {
    work = what
    const execution = await port.skill.executeTool(call, signal)
    return execution
  }
  /** one turn: each step is a write tool */
  const turn = async (...steps: Array<() => void>) => {
    port.runStarted!({ question: 'q' })
    await port.ready!()
    const point = port.captureSnapshot!()
    for (const step of steps) await run(WRITE, step)
    port.runEnded!({ mutated: steps.length > 0 })
    await new Promise((resolve) => setTimeout(resolve))
    return point
  }
  /** a save that moves words of the source by itself */
  const save = (from: string, to: string) => {
    saved = { from, to }
  }
  return { page, host, port, write, run, turn, save }
}

describe('a Mind turn in HTML', () => {
  it('is one Ctrl+Z, whatever its tools wrote and wherever', async () => {
    const h = harness()
    const point = await h.turn(
      () => h.write('<p>One</p>'),
      () => h.write('<p>Two</p>'),
    )

    expect(h.port.undoable!(point)).toBe(true)
    expect(h.port.undoKeys!(point)).toEqual({
      place: 'document',
      laterFirst: false,
      presses: 1,
    })
    await h.port.undo!(point)
    expect(h.page.text()).toBe('<p>Before</p>')
  })

  it('tells what it wrote, even where the tool does not say so', async () => {
    const h = harness()
    h.port.runStarted!({ question: 'q' })
    h.port.captureSnapshot!()
    const wrote = await h.run(WRITE, () => h.write('<p>One</p>'))
    const read = await h.run(READ, () => {})

    expect(wrote.mutated).toBe(true)
    expect(read.mutated).toBeFalsy()
  })

  it('holds the marked conversation’s block before a write, not before a read', async () => {
    const h = harness()
    let written = ''
    h.host.markBeforeWrite = vi.fn(async () => {
      written = h.page.text()
    })
    h.port.runStarted!({ question: 'q' })
    await h.run(READ, () => {})
    expect(h.host.markBeforeWrite).not.toHaveBeenCalled()
    await h.run(WRITE, () => h.write('<img src="https://x.example/a.png">'))

    expect(h.host.markBeforeWrite).toHaveBeenCalledTimes(1)
    expect(written).toBe('<p>Before</p>')
  })

  it.each(['stop', 'end'])(
    'writes nothing after a %s that came while the page view was being readied',
    async (how) => {
      const h = harness()
      let ready = (): void => {}
      h.host.markBeforeWrite = () => new Promise<void>((resolve) => (ready = resolve))
      const write = vi.fn(() => h.write('<p>One</p>'))
      const stop = new AbortController()
      h.port.runStarted!({ question: 'q' })
      h.port.captureSnapshot!()
      const tool = h.run(WRITE, write, stop.signal)
      if (how === 'stop') stop.abort()
      else h.port.runEnded!({ mutated: false })
      ready()

      expect((await tool).isError).toBe(true)
      expect(write).not.toHaveBeenCalled()
      expect(h.page.text()).toBe('<p>Before</p>')
    },
  )

  it('names the page anew after every change, and not after a save’s own rewrite', () => {
    const h = harness()
    const first = h.port.revision()
    expect(h.port.revision()).toBe(first)
    h.page.type('x')
    const typed = h.port.revision()
    expect(typed).not.toBe(first)

    const from = h.page.text()
    h.page.ai('<img src="assets/a.png">')
    h.save(from, h.page.text())
    expect(h.port.revision()).toBe(typed)
    h.page.type('y')
    expect(h.port.revision()).not.toBe(typed)
  })

  it('writes nothing over words typed while the page view was being readied', async () => {
    const h = harness()
    h.host.markBeforeWrite = async () => h.page.type('typed ')
    const write = vi.fn(() => h.write('<p>One</p>'))
    h.port.runStarted!({ question: 'q' })
    h.port.captureSnapshot!()

    expect((await h.run(WRITE, write)).isError).toBe(true)
    expect(write).not.toHaveBeenCalled()
    expect(h.page.text()).toBe('typed <p>Before</p>')
  })

  it('sends the person to Ctrl+Z after they typed, with the presses it takes', async () => {
    const h = harness()
    const point = await h.turn(() => h.write('<p>One</p>'))
    h.page.type('x')

    expect(h.port.undoable!(point)).toBe(false)
    expect(h.port.undoKeys!(point)).toEqual({ place: 'document', laterFirst: true, presses: 2 })
    h.page.undo()
    expect(h.port.undoable!(point)).toBe(true)
  })

  it('promises nothing when the person typed between two writes', async () => {
    const h = harness()
    h.port.runStarted!({ question: 'q' })
    await h.port.ready!()
    const point = h.port.captureSnapshot!()
    await h.run(WRITE, () => h.write('<p>One</p>'))
    h.page.type('x')
    await h.run(WRITE, () => h.write('<p>Two</p>'))
    h.port.runEnded!({ mutated: true })
    await new Promise((resolve) => setTimeout(resolve))

    expect(h.port.undoable!(point)).toBe(false)
    expect(h.port.undoKeys!(point)).toBeUndefined()
    expect(() => h.port.undo!(point)).toThrow()
  })

  it('refuses a write over words typed while the tool was making it', async () => {
    const h = harness()
    h.port.runStarted!({ question: 'q' })
    h.port.captureSnapshot!()
    const result = await h.run(WRITE, async () => {
      h.write('<p>Brief</p>')
      await Promise.resolve()
      h.page.type('typed ')
      h.write('<p>The whole page</p>')
    })

    expect(result.isError).toBe(true)
    expect(result.mutated).toBe(true)
    expect(h.page.text()).toBe('typed <p>Before</p><p>Brief</p>')
  })

  it('offers nothing once the turn is taken back, and it again after redo', async () => {
    const h = harness()
    const point = await h.turn(() => h.write('<p>One</p>'))
    h.page.undo()

    expect(h.port.undoable!(point)).toBe(false)
    expect(h.port.undoKeys!(point)).toBeUndefined()
    h.page.redo()
    expect(h.port.undoable!(point)).toBe(true)
  })

  it('has nothing to take back where it wrote nothing', async () => {
    const h = harness()
    const point = await h.turn(() => {})

    expect(h.port.undoable!(point)).toBeUndefined()
  })

  it('keeps one step and one point when a tool outlives the stop', async () => {
    const h = harness()
    h.port.runStarted!({ question: 'q' })
    const point = h.port.captureSnapshot!()
    let let_ = (): void => {}
    const held = new Promise<void>((resolve) => (let_ = resolve))
    const tool = h.run(WRITE, async () => {
      h.write('<p>One</p>')
      await held
      h.write('<p>Late</p>')
    })
    await new Promise((resolve) => setTimeout(resolve))
    h.port.runEnded!({ mutated: true })
    expect(h.port.undoable!(point)).toBe(false)
    let_()
    await tool
    await new Promise((resolve) => setTimeout(resolve))

    expect(h.port.undoable!(point)).toBe(true)
    await h.port.undo!(point)
    expect(h.page.text()).toBe('<p>Before</p>')
  })

  it('starts the next turn’s step only once the last has let go', async () => {
    const h = harness()
    h.port.runStarted!({ question: 'q' })
    h.port.captureSnapshot!()
    let let_ = (): void => {}
    const held = new Promise<void>((resolve) => (let_ = resolve))
    const tool = h.run(WRITE, () => held.then(() => h.write('<p>One</p>')))
    await new Promise((resolve) => setTimeout(resolve))
    h.port.runEnded!({ mutated: false })
    h.port.runStarted!({ question: 'next' })
    expect(h.host.runStarted).toHaveBeenCalledTimes(1)
    const ready = h.port.ready!()
    let_()
    await tool
    await ready

    expect(h.host.runStarted).toHaveBeenLastCalledWith('next')
    const point = h.port.captureSnapshot!()
    await h.run(WRITE, () => h.write('<p>Two</p>'))
    h.port.runEnded!({ mutated: true })
    await new Promise((resolve) => setTimeout(resolve))
    await h.port.undo!(point)
    expect(h.page.text()).toBe('<p>Before</p><p>One</p>')
  })
})
