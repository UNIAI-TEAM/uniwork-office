// UNI-3062: a PDF's Mind turn is one run of the App's undo history. Hand edits are paused while it
// is open, so every way a turn ends has to close it, and what it changed is one undo step.
import { describe, expect, it } from 'vitest'
import { MindTurn, type AgentSkill, type AgentToolCall } from '@genoffice/agent-core'

import {
  clientTools,
  done,
  FakeMindServer,
  frame,
  runFrame,
} from '../../../packages/agent-core/tests/mind-fake-server'
import { EditHistory, stillMarked, swapQueuedMarks } from '../src/renderer/ai/edit-history'
import {
  createPdfMindPort,
  restartMindRun,
  scopeRunWrites,
  type PdfMindHost,
} from '../src/renderer/ai/mind-port'

interface Doc {
  readonly text: string
}

/** the App's side: a document, its history, and the gate every edit goes through */
function app() {
  let doc: Doc = { text: 'Before' }
  let reloads = 0
  const history = new EditHistory<Doc>({ same: (a, b) => a.text === b.text })
  /** as the App: every snapshot is an object of its own */
  const snapshot = (): Doc => ({ ...doc })
  const edit = (more: string): boolean => {
    if (!history.mayEdit()) return false
    history.push(snapshot())
    doc = { text: doc.text + more }
    return true
  }
  const host: PdfMindHost = {
    history: {
      begin: (id) => history.beginRun(id, snapshot()),
      end: (id, mutated) => history.endRun(id, mutated, snapshot()),
      state: (id) => history.runState(id),
      steps: () => history.undoStack,
      reloads: () => reloads,
    },
    ready: async () => {},
    runStarted: () => {},
    runEnded: () => {},
  }
  return {
    history,
    host,
    edit,
    /** a write of one of the run's own tools, which the App scopes */
    write: (more: string): void => void history.asAi(() => edit(more)),
    text: () => doc.text,
    undoKey() {
      const restore = history.undo(snapshot())
      if (restore) doc = restore
    },
    /** the file is saved or read again: the history ends */
    reload() {
      history.clear()
      reloads++
    },
    /** the App's next render after that */
    restart: () => restartMindRun(history, snapshot),
  }
}

const calls = (...names: string[]) => [
  {
    frames: [
      runFrame(1),
      clientTools(
        2,
        1,
        names.map((name, i) => ({ id: `c${i}`, name })),
      ),
    ],
  },
]
const answered = () => [{ frames: [runFrame(1), done(2, 'Xong.')] }]

const gate = () => {
  let open = (): void => {}
  const promise = new Promise<void>((resolve) => (open = resolve))
  return { promise, open }
}

type Act = (call: AgentToolCall, signal?: AbortSignal) => void | Promise<void>

function wired(server: FakeMindServer, act: Act) {
  const a = app()
  const skill: AgentSkill = {
    id: 'pdf',
    systemPrompt: '',
    tools: ['edit', 'ask', 'slow', 'hang', 'save'].map((name) => ({
      name,
      description: name,
      inputSchema: { type: 'object' },
    })),
    executeTool: async (call, signal) => {
      await act(call, signal)
      return { output: 'ok', summary: 'edit', mutated: true }
    },
  }
  const port = createPdfMindPort(skill, () => a.host)
  let point: ReturnType<NonNullable<typeof port.captureSnapshot>> | undefined
  const turn = new MindTurn({
    routes: server,
    editor: port,
    locale: () => 'vi',
    events: {
      onToolExecuted: ({ snapshotBefore }) => void (point ??= snapshotBefore as typeof point),
    },
  })
  return { ...a, port, turn, point: () => point! }
}

/** the next tick, as often as a segment takes to reach its tool */
const settled = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve))
}

describe('a PDF’s Mind turn', () => {
  it('is taken back by one press of the undo key, however many tools wrote', async () => {
    const server = new FakeMindServer(calls('edit', 'edit', 'edit'), answered())
    const w = wired(server, () => w.write(' x'))
    await w.turn.send('Sửa')

    expect(w.text()).toBe('Before x x x')
    expect(w.history.runOpen).toBe(false)
    expect(w.port.undoable!(w.point())).toBe(false)
    expect(w.port.undoKeys!(w.point())).toEqual({
      place: 'document',
      laterFirst: false,
      presses: 1,
    })
    w.undoKey()
    expect(w.text()).toBe('Before')
    // taken back: the line claims nothing more
    expect(w.port.undoable!(w.point())).toBeUndefined()
    expect(w.port.undoKeys!(w.point())).toBeUndefined()
  })

  it('counts the presses when the person has edited since', async () => {
    const server = new FakeMindServer(calls('edit'), answered())
    const w = wired(server, () => w.write(' x'))
    await w.turn.send('Sửa')
    w.edit(' mine')
    w.edit(' too')

    expect(w.port.undoKeys!(w.point())).toEqual({
      place: 'document',
      laterFirst: true,
      presses: 3,
    })
    w.undoKey()
    w.undoKey()
    w.undoKey()
    expect(w.text()).toBe('Before')
    // a new edit on top of the undone turn does not bring its line back
    expect(w.port.undoable!(w.point())).toBeUndefined()
    w.edit(' new')
    expect(w.port.undoable!(w.point())).toBeUndefined()
  })

  it('pauses hand edits while it waits for the person, and no longer once answered', async () => {
    const answer = gate()
    const server = new FakeMindServer(calls('edit', 'ask'), answered())
    const w = wired(server, async (call) => {
      if (call.name === 'ask') await answer.promise
      else w.write(' x')
    })
    const asked = w.turn.send('Sửa')
    await settled()

    expect(w.history.runOpen).toBe(true)
    expect(w.edit(' typed')).toBe(false)
    answer.open()
    await asked
    expect(w.history.runOpen).toBe(false)
    expect(w.text()).toBe('Before x')
  })

  it('closes its run when stopped while a question card waits', async () => {
    const server = new FakeMindServer(calls('edit', 'ask'), answered())
    const w = wired(server, async (call, signal) => {
      if (call.name !== 'ask') return w.write(' x')
      await new Promise((resolve) => signal!.addEventListener('abort', resolve, { once: true }))
    })
    const asked = w.turn.send('Sửa')
    await settled()
    await w.turn.stop()
    await asked
    await settled()

    expect(w.history.runOpen).toBe(false)
    w.undoKey()
    expect(w.text()).toBe('Before')
  })

  it('closes its run at once when stopped, even while a tool is still reading', async () => {
    const server = new FakeMindServer(calls('edit', 'slow'), answered())
    const w = wired(server, async (call) => {
      if (call.name === 'slow') await new Promise(() => {})
      else w.write(' x')
    })
    const asked = w.turn.send('Sửa')
    await settled()
    await w.turn.stop()
    await asked

    expect(w.history.runOpen).toBe(false)
    expect(w.edit(' typed')).toBe(true)
    w.undoKey()
    w.undoKey()
    expect(w.text()).toBe('Before')
  })

  it('pauses hand edits while a tool of the app reads, not only while it writes', async () => {
    const a = app()
    const read = gate()
    const api = scopeRunWrites(a.history, { search: () => read.promise })
    a.history.beginRun('mind-1', { text: 'Before' })
    const searching = api.search()

    expect(a.edit(' typed')).toBe(false)
    read.open()
    await searching
  })

  it('closes its run when the turn fails', async () => {
    const server = new FakeMindServer(calls('edit'), [
      { frames: [runFrame(1), frame(2, 'error', { code: 'provider_error' })] },
    ])
    const w = wired(server, () => w.write(' x'))
    await w.turn.send('Sửa')
    await settled()

    expect(w.history.runOpen).toBe(false)
    w.undoKey()
    expect(w.text()).toBe('Before')
  })

  it('closes its run at once when another document takes the panel’s place', async () => {
    const server = new FakeMindServer(calls('edit', 'hang'), answered())
    const w = wired(server, async (call) => {
      if (call.name === 'hang') await new Promise(() => {})
      else w.write(' x')
    })
    void w.turn.send('Sửa')
    await settled()
    // the panel goes: it stops its turn, then lets go of the port
    await w.turn.stop()
    w.port.dispose()

    expect(w.history.runOpen).toBe(false)
  })

  it('opens no run for a turn followed again after a reload', async () => {
    const server = new FakeMindServer(calls('edit'), answered())
    const ran: string[] = []
    const w = wired(server, (call) => void ran.push(call.name))
    await w.turn.join('T0', 0)
    await settled()

    expect(ran).toEqual([])
    expect(w.history.runOpen).toBe(false)
    expect(w.edit(' typed')).toBe(true)
  })

  it('stays one open run when its file is rewritten, and takes back what came after', async () => {
    const server = new FakeMindServer(calls('edit', 'save', 'edit', 'edit'), answered())
    let pausedAfterRewrite: boolean | undefined
    const w = wired(server, (call) => {
      if (call.name === 'save') {
        w.reload()
        return w.restart()
      }
      pausedAfterRewrite = !w.edit(' typed')
      w.write(' x')
    })
    await w.turn.send('Sửa')

    expect(pausedAfterRewrite).toBe(true)
    expect(w.history.runOpen).toBe(false)
    expect(w.text()).toBe('Before x x x')
    // one press takes back what is not in the file yet, and the line claims no more than that
    expect(w.port.undoKeys!(w.point())).toBeUndefined()
    w.undoKey()
    expect(w.text()).toBe('Before x')
    expect(w.history.canUndo).toBe(false)
  })

  it('forgets a queued mark the person has cleared, so no step puts it back', () => {
    const queued = [{ id: 1 }, { id: 2 }]

    expect(stillMarked(queued, [{ id: 1 }, { id: 2 }, { id: 3 }])).toBe(queued)
    expect(stillMarked(queued, [{ id: 2 }])).toEqual([{ id: 2 }])
  })

  it('swaps only the marks a run queued when its step is taken back or put again', () => {
    const own = { id: 1 }
    const queued = [{ id: 2 }, { id: 3 }]

    const undone = swapQueuedMarks([own, ...queued], queued, [])
    expect(undone).toEqual([own])
    expect(swapQueuedMarks(undone, [], queued)).toEqual([own, ...queued])
  })

  it('claims no undo key once the file was saved or read again in its middle', async () => {
    const server = new FakeMindServer(calls('edit', 'save', 'edit'), answered())
    const w = wired(server, (call) => {
      if (call.name === 'save') return w.reload()
      w.write(' x')
    })
    await w.turn.send('Sửa')

    expect(w.history.runOpen).toBe(false)
    expect(w.port.undoable!(w.point())).toBe(false)
    expect(w.port.undoKeys!(w.point())).toBeUndefined()
  })
})
