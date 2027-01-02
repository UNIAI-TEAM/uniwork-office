import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MindChange, MindEditorPort, MindReview } from '../src/mind-port'
import type { AgentToolCall } from '../src/types'
import { MindTurn } from '../src/mind-turn'
import { FakeMindServer, clientTools, done, frame, runFrame } from './mind-fake-server'

// Edits that wait for the person (plan section 1.11): the card is built from the call and what is
// there now, and nothing touches the file before the press.

const edit = (id: string, title: string) => ({
  id,
  name: 'set_title',
  input: { title },
  needs_person: true,
})

const step = (calls: Parameters<typeof clientTools>[2]) => ({
  frames: [runFrame(1), clientTools(2, 1, calls)],
})
const answered = { frames: [runFrame(1), done(2, 'Xong')] }

function harness(
  server: FakeMindServer,
  withPreview = true,
  port: (file: { title: string }) => Partial<MindEditorPort> = () => ({}),
) {
  const file = { title: 'Cũ', ran: [] as string[], fails: false }
  const editor = {
    skill: {
      id: 'test',
      systemPrompt: '',
      tools: [
        { name: 'read_doc', description: '', inputSchema: { type: 'object' } },
        { name: 'set_title', description: '', inputSchema: { type: 'object' } },
      ],
      executeTool(call: AgentToolCall) {
        file.ran.push(call.name)
        if (file.fails) throw new Error('no such place')
        if (call.name === 'set_title') file.title = String(call.input.title)
        return { output: 'ok', summary: call.name, mutated: call.name === 'set_title' }
      },
    },
    ...(withPreview
      ? {
          preview: (call: AgentToolCall): MindChange[] => [
            { where: 'Tiêu đề', before: file.title, after: String(call.input.title) },
          ],
        }
      : { describe: (): MindChange[] => [{ where: 'Đổi tiêu đề' }] }),
    revision: () => file.title,
    ...port(file),
  } as MindEditorPort
  const reviews: MindReview[] = []
  const moved = vi.fn()
  const left = vi.fn()
  const started = vi.fn()
  const executed = vi.fn()
  let press = (_: boolean): void => {}
  const turn = new MindTurn({
    routes: server,
    editor,
    locale: () => 'vi',
    events: {
      onMoved: moved,
      onEditsLeft: left,
      onToolStart: started,
      onToolExecuted: executed,
      onReview(review) {
        reviews.push(review)
        return new Promise<boolean>((resolve) => (press = resolve))
      },
    },
  })
  const results = () => server.sent.at(-1)?.results.map((r) => r.content) ?? []
  /** send and stop at the first card */
  const ask = async () => {
    const run = turn.send('Đổi tiêu đề')
    await vi.advanceTimersByTimeAsync(0)
    return run
  }
  return {
    turn,
    file,
    moved,
    left,
    started,
    executed,
    reviews,
    results,
    ask,
    press: async (yes: boolean) => {
      press(yes)
      await vi.advanceTimersByTimeAsync(0)
    },
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('mind review', () => {
  it('holds the edits until pressed', async () => {
    const server = new FakeMindServer([step([edit('a', 'Một'), edit('b', 'Hai')])], [answered])
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)

    expect(h.file.ran).toEqual([])
    expect(server.sent).toEqual([])
    // one card for the round, drawn from the calls
    expect(h.reviews).toEqual([
      {
        kind: 'changes',
        fileChanged: false,
        changes: [
          { where: 'Tiêu đề', before: 'Cũ', after: 'Một' },
          { where: 'Tiêu đề', before: 'Cũ', after: 'Hai' },
        ],
      },
    ])
    await h.press(true)
    expect(h.file.ran).toEqual(['set_title', 'set_title'])
    expect(h.results()).toEqual(['ok', 'ok'])
  })

  it('runs the reads that come before the edit', async () => {
    const server = new FakeMindServer()
    server.segments = [[step([{ id: 'r', name: 'read_doc' }, edit('a', 'Mới')])], [answered]]
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)

    expect(h.file.ran).toEqual(['read_doc'])
    await h.press(true)
    expect(h.file.ran).toEqual(['read_doc', 'set_title'])
  })

  it('a changed target runs nothing and says so', async () => {
    const server = new FakeMindServer()
    server.segments = [
      [step([edit('a', 'Mới')])],
      [{ frames: [runFrame(1), clientTools(2, 2, [edit('b', 'Mới')])] }],
      [answered],
    ]
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    h.file.title = 'Người dùng tự gõ'
    await h.press(true)

    expect(h.file.ran).toEqual([])
    expect(h.file.title).toBe('Người dùng tự gõ')
    expect(server.sent[0]!.results[0]!.content).toMatch(/^Error: .*changed/)
    // the next card shows what is there now, and why it is asked again
    expect(h.reviews[1]).toMatchObject({
      fileChanged: true,
      changes: [{ before: 'Người dùng tự gõ' }],
    })
  })

  it('refusing edits nothing', async () => {
    const server = new FakeMindServer()
    server.segments = [[step([edit('a', 'Mới'), { id: 'r', name: 'read_doc' }])], [answered]]
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await h.press(false)

    expect(h.file.ran).toEqual(['read_doc'])
    expect(h.results()[0]).toMatch(/^Error: .*did not agree/)
    expect(h.results()[1]).toBe('ok')
  })

  it('one press approves the plan', async () => {
    const plan = { steps: [{ where: 'Tiêu đề', what: 'Đổi thành Quý 4' }] }
    const server = new FakeMindServer()
    server.segments = [
      [step([{ id: 'p', name: 'present_plan', input: plan, needs_person: true }])],
      [
        {
          frames: [
            runFrame(1),
            clientTools(2, 2, [{ ...edit('a', 'Quý 4'), needs_person: false }]),
          ],
        },
      ],
      [answered],
    ]
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.reviews).toEqual([{ kind: 'plan', steps: plan.steps }])
    await h.press(true)

    expect(server.sent[0]!.results[0]!.content).toMatch(/^The person approved this plan/)
    expect(h.file.title).toBe('Quý 4')
    expect(h.reviews).toHaveLength(1)
    expect(server.starts[0]!.tools.map((t) => t.function.name)).toContain('present_plan')
  })

  it('asks with what is about to be done where there is no preview, one card for the round', async () => {
    const server = new FakeMindServer([step([edit('a', 'Một'), edit('b', 'Hai')])], [answered])
    const h = harness(server, false)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)

    expect(h.file.ran).toEqual([])
    expect(h.reviews).toEqual([
      {
        kind: 'changes',
        changes: [{ where: 'Đổi tiêu đề' }, { where: 'Đổi tiêu đề' }],
        fileChanged: false,
      },
    ])
    await h.press(true)
    expect(h.file.title).toBe('Hai')
    expect(h.results()).toEqual(['ok', 'ok'])
  })

  it('runs nothing on "no" where there is no preview', async () => {
    const server = new FakeMindServer([step([edit('a', 'Một')])], [answered])
    const h = harness(server, false)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await h.press(false)

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/did not agree/)
  })

  it('runs nothing when the file changed while a card with no preview waited', async () => {
    const server = new FakeMindServer([step([edit('a', 'Một')])], [answered])
    const h = harness(server, false)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    h.file.title = 'Người gõ'
    await h.press(true)

    expect(h.file.ran).toEqual([])
    expect(h.file.title).toBe('Người gõ')
    expect(h.results()[0]).toMatch(/file changed/)
  })

  it('shows and follows the plan where there is no preview', async () => {
    const plan = { steps: [{ where: 'Tiêu đề', what: 'Đổi thành Quý 4' }] }
    const server = new FakeMindServer()
    server.segments = [
      [step([{ id: 'p', name: 'present_plan', input: plan, needs_person: true }])],
      [{ frames: [runFrame(1), clientTools(2, 2, [{ ...edit('a', 'Q4'), needs_person: false }])] }],
      [answered],
    ]
    const h = harness(server, false)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)

    expect(server.starts[0]!.tools.map((t) => t.function.name)).toContain('present_plan')
    expect(h.reviews).toEqual([{ kind: 'plan', steps: plan.steps }])
    await h.press(true)
    expect(h.file.title).toBe('Q4')
  })

  it('does not approve a plan whose file changed while it waited, where nothing else is shown', async () => {
    const plan = { steps: [{ where: 'Tiêu đề', what: 'Đổi thành Quý 4' }] }
    const call = (id: string, n: number) => ({
      frames: [
        runFrame(1),
        clientTools(2, n, [{ id, name: 'present_plan', input: plan, needs_person: true }]),
      ],
    })
    const server = new FakeMindServer()
    server.segments = [[call('p', 1)], [call('q', 2)], [answered]]
    const h = harness(server, false)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    h.file.title = 'Người gõ'
    await h.press(true)

    expect(server.sent[0]!.results[0]!.content).toMatch(/^Error: The file changed.*not approved/)
    // the plan presented next says why it is asked again
    expect(h.reviews[1]).toEqual({ kind: 'plan', steps: plan.steps, fileChanged: true })
  })

  it('takes a card left waiting too long as a refusal', async () => {
    const server = new FakeMindServer()
    server.segments = [[step([edit('a', 'Mới')])], [answered]]
    const h = harness(server)
    const run = h.turn.send('Đổi')
    await vi.advanceTimersByTimeAsync(29 * 60_000)
    await run

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/did not agree/)
  })

  /** a preview that answers only when let go, the first time and the next */
  function slow() {
    const waiting: Array<() => void> = []
    const preview = (): Promise<MindChange[]> =>
      new Promise((resolve) => waiting.push(() => resolve([{ where: 'Tiêu đề', after: 'Mới' }])))
    return {
      port: () => ({ preview }),
      let: async () => {
        waiting.shift()!()
        await vi.advanceTimersByTimeAsync(0)
      },
    }
  }

  it('draws no card for a preview that answers after a stop', async () => {
    const later = slow()
    const server = new FakeMindServer([step([edit('a', 'Mới')])])
    const h = harness(server, true, later.port)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await h.turn.stop()
    await later.let()

    expect(h.reviews).toEqual([])
    expect(h.file.ran).toEqual([])
  })

  it('runs nothing when stopped while the press is being checked', async () => {
    const later = slow()
    const server = new FakeMindServer([step([edit('a', 'Mới')])])
    const h = harness(server, true, later.port)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await later.let()
    await h.press(true)
    await h.turn.stop()
    await later.let()

    expect(h.file.ran).toEqual([])
    expect(server.sent).toEqual([])
  })

  // what may happen while the editor looks at the file once more after the press
  it.each([
    ['the chat moves', (s: FakeMindServer) => (s.refuse.beat = 'mind_moved'), null],
    ['the step stops waiting', (s: FakeMindServer) => (s.waiting = false), /no longer/],
    [
      'the file changes',
      (_: FakeMindServer, file: { title: string }) => (file.title = 'Người dùng tự gõ'),
      /changed/,
    ],
    ['the time runs out', () => vi.setSystemTime(Date.now() + 30 * 60_000), /time/],
  ])('runs nothing when %s during the last preview', async (_name, happen, said) => {
    const later = slow()
    const server = new FakeMindServer([step([edit('a', 'Mới')])], [answered])
    const h = harness(server, true, later.port)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await later.let()
    await h.press(true)
    happen(server, h.file)
    await later.let()

    expect(h.file.ran).toEqual([])
    expect(h.left).toHaveBeenCalledExactlyOnceWith([{ where: 'Tiêu đề', after: 'Mới' }])
    if (said) expect(h.results()[0]).toMatch(said)
    else expect(h.moved).toHaveBeenCalled()
  })

  // and between two edits of one press, while the server is asked for the second
  it.each([
    ['the chat moves', (s: FakeMindServer) => (s.refuse.beat = 'mind_moved'), null],
    ['the step stops waiting', (s: FakeMindServer) => (s.waiting = false), /no longer/],
    [
      'the file changes',
      (_: FakeMindServer, file: { title: string }) => (file.title = 'Người dùng tự gõ'),
      /changed/,
    ],
    ['the time runs out', () => vi.setSystemTime(Date.now() + 30 * 60_000), /time/],
  ])('makes no later edit of the press when %s after the first', async (_name, happen, said) => {
    const calls = [edit('a', 'Một'), edit('b', 'Hai'), edit('c', 'Ba')]
    const server = new FakeMindServer([step(calls)], [answered])
    const h = harness(server)
    const beat = server.beat.bind(server)
    vi.spyOn(server, 'beat').mockImplementation(async (...args) => {
      if (h.file.ran.length === 1) happen(server, h.file)
      return beat(...args)
    })
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await h.press(true)

    expect(h.file.ran).toEqual(['set_title'])
    expect(h.left).toHaveBeenCalledExactlyOnceWith([
      { where: 'Tiêu đề', before: 'Cũ', after: 'Hai' },
      { where: 'Tiêu đề', before: 'Cũ', after: 'Ba' },
    ])
    if (said) {
      expect(h.results()[0]).toBe('ok')
      expect(h.results().slice(1)).toEqual([
        expect.stringMatching(said),
        expect.stringMatching(said),
      ])
    } else expect(h.moved).toHaveBeenCalled()
  })

  it('makes no edit whose time ran out while the undo point was taken', async () => {
    const server = new FakeMindServer([step([edit('a', 'Mới')])], [answered])
    const h = harness(server, true, () => ({
      captureSnapshot: () => vi.setSystemTime(Date.now() + 30 * 60_000),
    }))
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await h.press(true)

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/time/)
    expect(h.left).toHaveBeenCalledOnce()
    expect(h.executed).toHaveBeenCalledTimes(h.started.mock.calls.length)
  })

  it('lists an edit as not made when its undo point cannot be taken', async () => {
    const server = new FakeMindServer([step([edit('a', 'Mới')])])
    const h = harness(server, true, () => ({
      captureSnapshot: () => {
        throw new Error('no snapshot')
      },
    }))
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await h.press(true)

    expect(h.file.ran).toEqual([])
    expect(h.left).toHaveBeenCalledExactlyOnceWith([
      { where: 'Tiêu đề', before: 'Cũ', after: 'Mới' },
    ])
  })

  it('makes no later edit of the press once one failed', async () => {
    const calls = [edit('a', 'Một'), edit('b', 'Hai')]
    const server = new FakeMindServer([step(calls)], [answered])
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    h.file.fails = true
    await h.press(true)

    expect(h.file.ran).toEqual(['set_title'])
    expect(h.results()[1]).toMatch(/^Error: An earlier edit/)
    expect(h.left.mock.calls[0]![0]).toHaveLength(2)
  })

  it('makes no later edit once the panel let go of the chat', async () => {
    const server = new FakeMindServer([step([edit('a', 'Một'), edit('b', 'Hai')])], [answered])
    const h = harness(server)
    const stillWaiting = server.stillWaiting.bind(server)
    vi.spyOn(server, 'stillWaiting').mockImplementation(async (...args) => {
      if (h.file.ran.length === 1) h.turn.release()
      return stillWaiting(...args)
    })
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await h.press(true)

    expect(h.file.ran).toEqual(['set_title'])
  })

  it('posts nothing for a step whose calls share an id, and stops it', async () => {
    const server = new FakeMindServer([step([edit('a', 'Một'), edit('a', 'Hai')])])
    const h = harness(server)
    await h.ask()

    expect(h.reviews).toEqual([])
    expect(h.file.ran).toEqual([])
    expect(server.sent).toEqual([])
    expect(server.stops).toEqual(['T1'])
  })

  it('looks at the file again after asking the server, not before', async () => {
    const server = new FakeMindServer([step([edit('a', 'Mới')])], [answered])
    const h = harness(server)
    let answerBeat = () => {}
    vi.spyOn(server, 'beat').mockImplementation(
      () => new Promise<void>((resolve) => (answerBeat = resolve)),
    )
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await h.press(true)
    h.file.title = 'Người dùng tự gõ'
    answerBeat()
    await vi.advanceTimersByTimeAsync(0)

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/^Error: .*changed/)
  })

  it('writes nothing for a step the server no longer waits on', async () => {
    const server = new FakeMindServer([step([edit('a', 'Mới')])], [answered])
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    server.waiting = false
    await h.press(true)

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/^Error: .*no longer/)
  })

  it('refuses a held step that does not say how long it waits', async () => {
    const calls = [edit('a', 'Mới')]
    const server = new FakeMindServer(
      [{ frames: [runFrame(1), frame(2, 'client_tools', { step: 1, calls })] }],
      [answered],
    )
    const h = harness(server)
    await h.ask()

    expect(h.reviews).toEqual([])
    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/did not agree/)
  })

  it('asks nothing and runs nothing when one edit cannot be shown', async () => {
    const server = new FakeMindServer([step([edit('a', 'Một'), edit('b', '')])], [answered])
    const h = harness(server, true, () => ({
      preview: (call) => (call.input.title ? [{ where: 'Tiêu đề' }] : []),
    }))
    await h.ask()

    expect(h.reviews).toEqual([])
    expect(h.file.ran).toEqual([])
    expect(h.results().every((r) => r.startsWith('Error: '))).toBe(true)
  })

  it('tells the model the editor’s own reason for a preview it refuses', async () => {
    const server = new FakeMindServer([step([edit('a', 'Một')])], [answered])
    const h = harness(server, true, () => ({
      preview: () => {
        throw new Error('Cell A1 is still loading.')
      },
    }))
    await h.ask()

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/Cell A1 is still loading\./)
  })

  it('a file that grew a page since the card runs nothing', async () => {
    let pages = 1
    const server = new FakeMindServer([step([edit('a', 'Mới')])], [answered])
    const h = harness(server, true, () => ({ revision: () => `pages:${pages}` }))
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    pages = 2
    await h.press(true)

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/^Error: .*changed/)
  })

  const dated = (expires_in: number) => ({
    frames: [
      runFrame(1),
      frame(2, 'client_tools', { step: 1, expires_in, calls: [edit('a', 'Mới')] }),
    ],
  })

  it('refuses before the server stops counting the press', async () => {
    const server = new FakeMindServer([dated(120)], [answered])
    const h = harness(server)
    const run = h.turn.send('Đổi')
    // a minute early, so that the results still arrive in time
    await vi.advanceTimersByTimeAsync(60_000)
    await run

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/did not agree/)
  })

  it('refuses a press that comes after the time, whatever the timers did', async () => {
    const server = new FakeMindServer([dated(600)], [answered])
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    // a sleeping tab: the clock went on, no timer fired
    vi.setSystemTime(Date.now() + 20 * 60_000)
    await h.press(true)

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/did not agree/)
  })

  it('runs nothing when the chat moved since the last beat', async () => {
    const server = new FakeMindServer([step([edit('a', 'Mới')])])
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    server.refuse.beat = 'mind_moved'
    await h.press(true)

    expect(h.file.ran).toEqual([])
    expect(server.sent).toEqual([])
    expect(h.moved).toHaveBeenCalled()
  })

  it('a stop while a card waits runs nothing', async () => {
    const server = new FakeMindServer()
    server.segments = [[step([edit('a', 'Mới')])]]
    const h = harness(server)
    void h.ask()
    await vi.advanceTimersByTimeAsync(0)
    await h.turn.stop()
    await h.press(true)

    expect(h.file.ran).toEqual([])
    expect(server.sent).toEqual([])
  })
})
