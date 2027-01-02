import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MindRouteError, mindPath, type MindEditorPort } from '../src/mind-port'
import { MindTurn, type MindTurnEvents } from '../src/mind-turn'
import type { AgentToolCall, ToolExecution } from '../src/types'
import { FakeMindServer, clientTools, delta, done, frame, runFrame } from './mind-fake-server'

type Run = (call: AgentToolCall, signal?: AbortSignal) => ToolExecution | Promise<ToolExecution>

function editor(run?: Run) {
  const ran: string[] = []
  let snapshot = 0
  const port: MindEditorPort<number> = {
    skill: {
      id: 'test',
      systemPrompt: 'unused by the server',
      tools: [
        { name: 'read_doc', description: 'Read', inputSchema: { type: 'object' } },
        {
          name: 'set_title',
          description: 'Rename',
          inputSchema: {
            type: 'object',
            properties: { title: { type: 'string' } },
            required: ['title'],
          },
        },
      ],
      buildContext: () => 'OUTLINE password="hunter22x"',
      executeTool: (call, signal) => {
        ran.push(call.name)
        return (
          run?.(call, signal) ?? {
            output: `${call.name} ok`,
            summary: call.name,
            mutated: call.name === 'set_title',
          }
        )
      },
    },
    captureSnapshot: () => ++snapshot,
    describe: () => [{ where: 'Title' }],
    revision: () => String(ran.length),
  }
  return { port, ran }
}

function harness(server: FakeMindServer, run?: Run, events: MindTurnEvents<number> = {}) {
  const e = editor(run)
  const log: string[] = []
  const spies = {
    onRunStart: vi.fn(() => void log.push('start')),
    onText: vi.fn(),
    onTurnReset: vi.fn(),
    onToolStart: vi.fn((c: AgentToolCall) => void log.push(`tool:${c.name}`)),
    onToolExecuted: vi.fn(),
    onTurnEnd: vi.fn(() => void log.push('turnEnd')),
    onMessage: vi.fn(),
    onMoved: vi.fn(),
    onUsage: vi.fn(),
    onRunEnd: vi.fn((_id: string, end: { outcome: string }) => void log.push(`end:${end.outcome}`)),
    onDone: vi.fn(() => void log.push('done')),
    onError: vi.fn(),
  }
  let key = 0
  const turn = new MindTurn<number>({
    routes: server,
    editor: e.port,
    events: { ...spies, ...events },
    locale: () => 'vi',
    newKey: () => `key-${++key}`,
  })
  return { turn, spies, log, ran: e.ran, port: e.port }
}

const answered = (text: string) => [{ frames: [runFrame(1), delta(2, text), done(3, text)] }]

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('mind turn', () => {
  it('runs editor tools in order', async () => {
    const server = new FakeMindServer(
      [
        {
          frames: [
            runFrame(1),
            delta(2, 'Để mình đổi tên.'),
            clientTools(3, 1, [
              { id: 'a', name: 'read_doc' },
              { id: 'b', name: 'set_title', input: { title: 'Quý 4' } },
            ]),
          ],
        },
      ],
      answered('Đã đổi tên.'),
    )
    const h = harness(server)
    await h.turn.send('Đổi tên tài liệu')

    expect(h.ran).toEqual(['read_doc', 'set_title'])
    expect(server.starts[0]).toMatchObject({
      request_key: 'key-2',
      question: 'Đổi tên tài liệu',
      run_pending: false,
      context: 'OUTLINE password="[REDACTED_SECURE_TOKEN]"',
      place_epoch: 0,
      locale: 'vi',
    })
    expect(server.starts[0]!.place_key).toBe(h.turn.placeKey)
    expect(server.starts[0]!.tools.map((t) => t.function.name)).toEqual(['read_doc', 'set_title'])
    expect(server.sent).toEqual([
      {
        turnId: 'T1',
        step: 1,
        results: [
          { tool_call_id: 'a', content: 'read_doc ok' },
          { tool_call_id: 'b', content: 'set_title ok' },
        ],
      },
    ])
    expect(server.follows.map((f) => f.segment)).toEqual([0, 1])
    expect(h.log).toEqual([
      'start',
      'tool:read_doc',
      'tool:set_title',
      'turnEnd',
      'end:done',
      'done',
    ])
    // the snapshot goes with the first tool that changed the file, and only with it
    const snapshots = h.spies.onToolExecuted.mock.calls.map(([e]) => e.snapshotBefore)
    expect(snapshots).toEqual([undefined, 2])
    expect(h.spies.onRunEnd).toHaveBeenCalledWith(expect.any(String), {
      mutated: true,
      outcome: 'done',
    })
    expect(h.spies.onDone).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Đã đổi tên.', cancelled: false }),
    )
    expect(h.spies.onUsage).toHaveBeenCalledWith({ inputTokens: 12, outputTokens: 3 })
    expect(h.turn.running).toBe(false)
    expect(h.turn.epoch).toBe(1)
  })

  it('sends the same results after a network loss', async () => {
    const server = new FakeMindServer(
      [{ frames: [clientTools(1, 1, [{ id: 'a', name: 'read_doc' }])] }],
      answered('Xong'),
    )
    server.lose.start = 1
    server.lose.results = 2
    const h = harness(server)
    const run = h.turn.send('Đọc giúp mình')
    await vi.advanceTimersByTimeAsync(10_000)
    await run

    expect(h.ran).toEqual(['read_doc'])
    expect(server.starts.map((s) => s.request_key)).toEqual(['key-2', 'key-2'])
    expect(server.sent).toHaveLength(3)
    expect(server.sent[1]).toEqual(server.sent[0])
    expect(server.sent[2]).toEqual(server.sent[0])
    expect(h.spies.onDone).toHaveBeenCalledOnce()
    expect(h.spies.onError).not.toHaveBeenCalled()
  })

  it('tries a lost start again only while the question may still go', async () => {
    const server = new FakeMindServer()
    server.lose.start = 1
    const h = harness(server)
    let may = true
    const run = h.turn.send('hello', { permitted: () => may })
    await vi.advanceTimersByTimeAsync(0)
    may = false
    await vi.advanceTimersByTimeAsync(10_000)
    await run

    // the first try may have arrived: it is not taken for never asked
    expect(server.starts).toHaveLength(1)
    expect(h.spies.onError).toHaveBeenCalledWith('connection_lost', 'connection_lost')
  })

  it('stops a tool when the chat moved', async () => {
    const server = new FakeMindServer([
      {
        frames: [
          clientTools(1, 1, [
            { id: 'a', name: 'set_title', input: { title: 'x' } },
            { id: 'b', name: 'read_doc' },
          ]),
        ],
      },
    ])
    let signal: AbortSignal | undefined
    const h = harness(server, (_call, s) => {
      signal = s
      return new Promise<ToolExecution>(() => {})
    })
    const run = h.turn.send('Đổi tên')
    await vi.advanceTimersByTimeAsync(0)
    expect(signal?.aborted).toBe(false)
    server.refuse.beat = 'mind_moved'
    await vi.advanceTimersByTimeAsync(20_000)
    await run

    expect(signal?.aborted).toBe(true)
    expect(h.ran).toEqual(['set_title'])
    expect(server.sent).toEqual([])
    expect(server.stops).toEqual([])
    expect(h.spies.onMoved).toHaveBeenCalledOnce()
    expect(h.spies.onError).not.toHaveBeenCalled()
    // the cut-off tool may have changed the file
    expect(h.spies.onRunEnd).toHaveBeenCalledWith(expect.any(String), {
      mutated: true,
      outcome: 'aborted',
    })
    // a panel that lost the chat stops saying it is there
    const beats = server.beats.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(server.beats).toHaveLength(beats)
  })

  it('learns the chat moved from the route that refuses it', async () => {
    const server = new FakeMindServer([
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'read_doc' }])] },
    ])
    server.refuse.results = 'mind_moved'
    const h = harness(server)
    await h.turn.send('Đọc')

    expect(h.spies.onMoved).toHaveBeenCalledOnce()
    expect(h.spies.onError).not.toHaveBeenCalled()
    expect(h.turn.running).toBe(false)
    expect(server.stops).toEqual([])
  })

  it('starts the next tool only when the one before it has finished', async () => {
    const server = new FakeMindServer(
      [
        {
          frames: [
            clientTools(1, 1, [
              { id: 'a', name: 'read_doc' },
              { id: 'b', name: 'set_title', input: { title: 'x' } },
            ]),
          ],
        },
      ],
      answered('Xong'),
    )
    let finish = (_: ToolExecution): void => {}
    const h = harness(server, (call) =>
      call.name === 'read_doc'
        ? new Promise<ToolExecution>((resolve) => (finish = resolve))
        : { output: 'renamed', summary: 'renamed', mutated: true },
    )
    const run = h.turn.send('Đọc rồi đổi tên')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.ran).toEqual(['read_doc'])
    finish({ output: 'read', summary: 'read' })
    await run

    expect(h.ran).toEqual(['read_doc', 'set_title'])
  })

  it('never runs a step twice when its results could not be sent', async () => {
    const edit = () => ({
      frames: [clientTools(1, 1, [{ id: 'a', name: 'set_title', input: { title: 'x' } }])],
    })
    const server = new FakeMindServer([edit(), edit()], answered('Xong'))
    server.lose.results = 100
    const h = harness(server)
    const first = h.turn.send('Đổi tên', { requestKey: 'q1' })
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await first
    expect(h.spies.onError).toHaveBeenCalledWith('connection_lost', 'connection_lost')
    // the turn still waits for these results: stopping it would lose the edit from the chat
    expect(server.stops).toEqual([])

    server.lose.results = 0
    const tried = server.sent.length
    await h.turn.send('Đổi tên', { requestKey: 'q1' })

    expect(h.ran).toEqual(['set_title'])
    expect(server.sent).toHaveLength(tried + 1)
    expect(server.sent.at(-1)).toEqual(server.sent[0])
    expect(h.spies.onDone).toHaveBeenCalledOnce()
  })

  it('stops the turn it left waiting when the person asks something else', async () => {
    const server = new FakeMindServer(
      [{ frames: [clientTools(1, 1, [{ id: 'a', name: 'read_doc' }])] }],
      [],
    )
    server.lose.results = 100
    const h = harness(server)
    const first = h.turn.send('Đọc', { requestKey: 'q1' })
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await first

    server.segments[0] = answered('Được')
    await h.turn.send('Câu khác', { requestKey: 'q2' })

    expect(server.stops).toEqual(['T1'])
    expect(h.spies.onDone).toHaveBeenCalledOnce()
  })

  const edit = () => ({
    frames: [clientTools(1, 1, [{ id: 'a', name: 'set_title', input: { title: 'x' } }])],
  })

  /** asks and lets every retry run out */
  async function askUntilGivenUp(turn: MindTurn<number>, text: string, requestKey: string) {
    const run = turn.send(text, { requestKey })
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await run
  }

  it('asks nothing else while the turn left behind cannot be stopped', async () => {
    const server = new FakeMindServer([edit(), edit()], answered('Xong'))
    server.lose.results = 100
    const h = harness(server)
    await askUntilGivenUp(h.turn, 'Đổi tên', 'q1')
    server.lose.stop = 100
    await askUntilGivenUp(h.turn, 'Câu khác', 'q2')

    expect(server.starts.map((s) => s.request_key)).toEqual(['q1'])
    expect(h.spies.onError).toHaveBeenLastCalledWith('connection_lost', 'connection_lost')

    server.lose.results = 0
    const tried = server.sent.length
    await h.turn.send('Đổi tên', { requestKey: 'q1' })
    expect(h.ran).toEqual(['set_title'])
    expect(server.sent).toHaveLength(tried + 1)
    expect(server.sent.at(-1)).toEqual(server.sent[0])
    expect(h.spies.onDone).toHaveBeenCalledOnce()
  })

  it('starts nothing once stopped or let go while the old turn is being stopped', async () => {
    const server = new FakeMindServer([edit()])
    server.lose.results = 100
    const h = harness(server)
    await askUntilGivenUp(h.turn, 'Đổi tên', 'q1')

    let release = () => {}
    server.holdStop = new Promise<void>((resolve) => (release = resolve))
    const run = h.turn.send('Câu khác', { requestKey: 'q2' })
    const heard = h.turn.stop()
    h.turn.release()
    const beats = server.beats.length
    release()
    await run
    await expect(heard).resolves.toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(server.starts.map((s) => s.request_key)).toEqual(['q1'])
    expect(server.beats).toHaveLength(beats)
  })

  it('stops a turn lost before it asked for anything, before asking something else', async () => {
    const lost = () => ({ frames: [], then: 'lost' as const })
    const server = new FakeMindServer(Array.from({ length: 12 }, lost))
    const h = harness(server)
    await askUntilGivenUp(h.turn, 'Đọc', 'q1')
    expect(server.stops).toEqual([])

    server.segments[0] = answered('Được')
    await h.turn.send('Câu khác', { requestKey: 'q2' })
    expect(server.stops).toEqual(['T1'])
    expect(h.spies.onDone).toHaveBeenCalledOnce()
  })

  it('takes no old place from a turn asked again after the chat was taken back', async () => {
    const server = new FakeMindServer(
      Array.from({ length: 12 }, () => ({ frames: [], then: 'lost' as const })),
    )
    const h = harness(server)
    await askUntilGivenUp(h.turn, 'Đọc', 'q1')
    h.turn.hold(3)
    const follows = server.follows.length
    await h.turn.send('Đọc', { requestKey: 'q1' })

    expect(h.turn.epoch).toBe(3)
    expect(server.follows).toHaveLength(follows)
    expect(h.spies.onError).toHaveBeenLastCalledWith('mind_turn_over', 'mind_turn_over')
    expect(h.spies.onMoved).not.toHaveBeenCalled()
  })

  it('never runs again a step a stop cut short', async () => {
    const server = new FakeMindServer([edit(), edit()])
    const h = harness(server, () => new Promise<ToolExecution>(() => {}))
    const first = h.turn.send('Đổi tên', { requestKey: 'q1' })
    await vi.advanceTimersByTimeAsync(0)
    await h.turn.stop()
    await first
    await h.turn.send('Đổi tên', { requestKey: 'q1' })

    expect(h.ran).toEqual(['set_title'])
    expect(server.sent).toEqual([])
    expect(server.stops).toEqual(['T1', 'T1'])
  })

  it('reports why a turn the server stopped was stopped', async () => {
    const server = new FakeMindServer([
      { frames: [done(1, '', 'stopped'), frame(2, 'error', { code: 'forbidden' })] },
    ])
    const h = harness(server)
    await h.turn.send('hello')

    expect(h.spies.onMessage).toHaveBeenCalledWith(expect.objectContaining({ notice: 'stopped' }))
    expect(h.spies.onError).toHaveBeenCalledWith('forbidden', 'forbidden')
    expect(h.spies.onDone).not.toHaveBeenCalled()
  })

  it('takes a stopped answer with no error after it as a stop', async () => {
    const server = new FakeMindServer([{ frames: [done(1, 'Một nửa', 'stopped')] }])
    const h = harness(server)
    await h.turn.send('hello')

    expect(h.spies.onDone).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true }))
    expect(h.spies.onError).not.toHaveBeenCalled()
  })

  it.each([
    ['ai_quota_exceeded', ['T1']],
    ['mind_turn_over', []],
  ])('after results refused with %s, stops only a turn left waiting', async (code, stops) => {
    const server = new FakeMindServer([
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'read_doc' }])] },
    ])
    server.refuse.results = code
    const h = harness(server)
    await h.turn.send('Đọc')

    expect(h.spies.onError).toHaveBeenCalledWith(code, code)
    expect(server.stops).toEqual(stops)
  })

  it.each([
    ['the error that follows it', 'agent_failed', 'ai_provider_error', 'ai_provider_error'],
    ['its notice when no error follows', 'interrupted', undefined, 'interrupted'],
    ['a refusal', 'refused', 'ai_refused', 'ai_refused'],
  ])('reports a stored failed answer as an error, with %s', async (_, notice, error, code) => {
    const server = new FakeMindServer([
      {
        frames: [
          done(1, 'Một nửa', notice),
          ...(error ? [frame(2, 'error', { code: error })] : []),
        ],
      },
    ])
    const h = harness(server)
    await h.turn.send('hello')

    expect(h.spies.onMessage).toHaveBeenCalledWith(expect.objectContaining({ notice }))
    expect(h.spies.onError).toHaveBeenCalledWith(code, code)
    expect(h.spies.onDone).not.toHaveBeenCalled()
    expect(h.spies.onRunEnd).toHaveBeenCalledWith(expect.any(String), {
      mutated: false,
      outcome: 'error',
    })
  })

  it('never runs a tool the server did not name', async () => {
    const server = new FakeMindServer(
      [
        {
          frames: [
            delta(1, 'set_title {"title":"x"}'),
            clientTools(2, 1, [
              { id: 'a', name: 'delete_everything' },
              { id: 'b', name: 'set_title', input: { title: 'y' }, needs_person: true },
              { id: 'c', name: 'read_doc' },
            ]),
          ],
        },
      ],
      answered('Xong'),
    )
    const h = harness(server)
    await h.turn.send('Làm đi')

    // not the one in the text, not one the editor does not have, not one that waits for the person
    expect(h.ran).toEqual(['read_doc'])
    const results = server.sent[0]!.results
    expect(results.map((r) => r.tool_call_id)).toEqual(['a', 'b', 'c'])
    expect(results[0]!.content).toMatch(/^Error: /)
    expect(results[1]!.content).toMatch(/^Error: .*approval/)
  })

  it('does not run a call whose arguments do not fit the tool', async () => {
    const server = new FakeMindServer(
      [
        {
          frames: [
            clientTools(1, 1, [
              { id: 'a', name: 'set_title', input: {} },
              { id: 'b', name: 'set_title', input: 'title=x' },
            ]),
          ],
        },
      ],
      answered('Xong'),
    )
    const h = harness(server)
    await h.turn.send('Đổi tên')

    expect(h.ran).toEqual([])
    expect(server.sent[0]!.results.map((r) => r.content.startsWith('Error: '))).toEqual([
      true,
      true,
    ])
  })

  it('reports a tool that throws as its result', async () => {
    const server = new FakeMindServer(
      [{ frames: [clientTools(1, 1, [{ id: 'a', name: 'read_doc' }])] }],
      answered('Xong'),
    )
    const h = harness(server, () => {
      throw new Error('sheet is gone')
    })
    await h.turn.send('Đọc')

    expect(server.sent[0]!.results[0]!.content).toBe('Error: sheet is gone')
    expect(h.spies.onDone).toHaveBeenCalledOnce()
  })

  it('keeps results inside the limits the server takes', async () => {
    const calls = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: 'read_doc' }))
    const server = new FakeMindServer([{ frames: [clientTools(1, 1, calls)] }], answered('Xong'))
    const h = harness(server, () => ({ output: 'ệ'.repeat(40_000), summary: 'read' }))
    await h.turn.send('Đọc')

    const sizes = server.sent[0]!.results.map((r) => new TextEncoder().encode(r.content).length)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(64 * 1024)
    expect(sizes.reduce((a, b) => a + b)).toBeLessThanOrEqual(256 * 1024)
    for (const r of server.sent[0]!.results) {
      expect(r.content).not.toContain('\uFFFD')
      expect(r.content).toContain('[clipped')
    }
  })

  it('picks a dropped stream up where it was', async () => {
    const server = new FakeMindServer([
      { frames: [runFrame(1), delta(2, 'Chào ')], then: 'lost' },
      { frames: [runFrame(1), delta(2, 'Chào '), delta(3, 'bạn'), done(4, 'Chào bạn')] },
    ])
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(2_000)
    await run

    expect(server.follows).toEqual([
      { segment: 0, after: 0 },
      { segment: 0, after: 2 },
    ])
    expect(h.spies.onText.mock.calls.map(([t]) => t)).toEqual(['Chào ', 'Chào bạn'])
    expect(h.spies.onTurnReset).not.toHaveBeenCalled()
  })

  it('drops the draft when the server starts the segment again', async () => {
    const restart = 2 ** 32
    const server = new FakeMindServer([
      { frames: [runFrame(1), delta(2, 'Chào ')], then: 'lost' },
      {
        frames: [
          runFrame(restart + 1),
          delta(restart + 2, 'Xin chào'),
          done(restart + 3, 'Xin chào'),
        ],
      },
    ])
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(2_000)
    await run

    expect(h.spies.onTurnReset).toHaveBeenCalledOnce()
    expect(h.spies.onText.mock.calls.map(([t]) => t)).toEqual(['Chào ', '', 'Xin chào'])
  })

  it('follows again a stream that has gone silent', async () => {
    const server = new FakeMindServer([
      { frames: [runFrame(1)], then: 'hang' },
      { frames: [done(2, 'Xong')] },
    ])
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(61_000)
    await run

    expect(server.follows).toHaveLength(2)
    expect(h.spies.onDone).toHaveBeenCalledOnce()
  })

  it('gives up when the turn cannot be reached', async () => {
    const server = new FakeMindServer()
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await run

    expect(h.spies.onError).toHaveBeenCalledWith('connection_lost', 'connection_lost')
    expect(h.spies.onRunEnd).toHaveBeenCalledWith(expect.any(String), {
      mutated: false,
      outcome: 'error',
    })
    expect(server.follows.length).toBeGreaterThan(3)
  })

  it('gives up a stream that only ever stays silent', async () => {
    const server = new FakeMindServer(
      Array.from({ length: 30 }, () => ({ frames: [], then: 'hang' as const })),
    )
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(15 * 60_000)

    expect(h.turn.running).toBe(false)
    await run
    expect(h.spies.onError).toHaveBeenCalledWith('connection_lost', 'connection_lost')
    expect(h.spies.onRunEnd).toHaveBeenCalledOnce()
  })

  it('is not wedged by a run hook that throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const server = new FakeMindServer(answered('một'))
    const h = harness(server)
    h.spies.onRunStart.mockImplementationOnce(() => {
      throw new Error('history group')
    })
    await h.turn.send('một')
    server.segments[0] = answered('hai')
    await h.turn.send('hai')

    expect(h.spies.onRunEnd).toHaveBeenCalledTimes(2)
    expect(h.spies.onDone).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('stops the turn on the server and runs nothing more', async () => {
    const server = new FakeMindServer([
      {
        frames: [
          clientTools(1, 1, [
            { id: 'a', name: 'set_title', input: { title: 'x' } },
            { id: 'b', name: 'read_doc' },
          ]),
        ],
      },
    ])
    server.lose.stop = 1
    const h = harness(server, () => new Promise<ToolExecution>(() => {}))
    const run = h.turn.send('Đổi tên')
    await vi.advanceTimersByTimeAsync(0)
    h.turn.stop()
    expect(h.turn.running).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    await run

    expect(server.stops).toEqual(['T1', 'T1'])
    expect(server.sent).toEqual([])
    expect(h.ran).toEqual(['set_title'])
    expect(h.spies.onDone).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true }))
    expect(h.spies.onRunEnd).toHaveBeenCalledWith(expect.any(String), {
      mutated: true,
      outcome: 'aborted',
    })
  })

  it('stops a turn the server had not named yet', async () => {
    const server = new FakeMindServer(answered('muộn'))
    let release = () => {}
    server.holdStart = new Promise<void>((resolve) => (release = resolve))
    const h = harness(server)
    const run = h.turn.send('hello')
    h.turn.stop()
    release()
    await run

    expect(server.stops).toEqual(['T1'])
    expect(server.follows).toEqual([])
    expect(h.spies.onText).not.toHaveBeenCalled()
    expect(h.spies.onDone).toHaveBeenCalledOnce()

    // the server made a place for that turn, and this panel still holds it
    await h.turn.send('lại')
    expect(server.starts[1]!.place_epoch).toBe(1)
  })

  it('takes no place from a start that answers after the panel let go', async () => {
    const server = new FakeMindServer()
    let release = () => {}
    server.holdStart = new Promise<void>((resolve) => (release = resolve))
    const h = harness(server)
    const run = h.turn.send('hello')
    h.turn.stop()
    h.turn.release()
    release()
    await run
    await vi.advanceTimersByTimeAsync(60_000)

    expect(h.turn.epoch).toBe(0)
    expect(server.beats).toEqual([])
  })

  it.each([
    ['let go of the chat', (turn: MindTurn<number>) => turn.release()],
    ['took the chat elsewhere', (turn: MindTurn<number>) => turn.hold(9)],
  ])('runs nothing for a start answered after the panel %s', async (_, move) => {
    const server = new FakeMindServer([edit()])
    let release = () => {}
    server.holdStart = new Promise<void>((resolve) => (release = resolve))
    const h = harness(server)
    const run = h.turn.send('Đổi tên')
    await vi.advanceTimersByTimeAsync(0)
    move(h.turn)
    release()
    await run

    expect(h.ran).toEqual([])
    expect(server.stops).toEqual(['T1'])
    expect(h.spies.onDone).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true }))
  })

  it('does not let a joined turn left behind stop the next one', async () => {
    const server = new FakeMindServer(answered('Được'))
    let closed = () => {}
    const closing = new Promise<void>((resolve) => (closed = resolve))
    vi.spyOn(server, 'events').mockImplementationOnce(async function* () {
      try {
        yield clientTools(1, 1, [{ id: 'a', name: 'set_title', input: { title: 'x' } }])
      } finally {
        await closing
      }
    })
    const h = harness(server)
    const joined = h.turn.join('T0', 0)
    await vi.advanceTimersByTimeAsync(0)
    await h.turn.stop()
    server.holdStart = closing
    const next = h.turn.send('Câu mới')
    closed()
    await Promise.all([joined, next])

    expect(server.stops).toEqual(['T0'])
    expect(h.spies.onDone).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Được' }))
  })

  it('does not call a stop heard before the server confirms it', async () => {
    const server = new FakeMindServer([{ frames: [], then: 'hang' }])
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(0)
    server.lose.stop = 100
    const first = h.turn.stop()
    const second = h.turn.stop()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await expect(first).resolves.toBe(false)
    await expect(second).resolves.toBe(false)
    await run

    // pressed again once the server can be reached: the turn left over is stopped
    server.lose.stop = 0
    const sent = server.stops.length
    await expect(h.turn.stop()).resolves.toBe(true)
    expect(server.stops).toHaveLength(sent + 1)
  })

  it('cannot confirm a stop when a start was lost and then refused', async () => {
    const server = new FakeMindServer()
    server.lose.start = 1
    server.refuse.start = 'mind_busy'
    const h = harness(server)
    const run = h.turn.send('hello')
    const heard = h.turn.stop()
    await vi.advanceTimersByTimeAsync(5_000)
    await run

    await expect(heard).resolves.toBe(false)
    await expect(h.turn.stop()).resolves.toBe(false)
  })

  it.each<[string, (turn: MindTurn<number>) => unknown]>([
    ['stopped', (turn) => turn.stop()],
    ['moved', (turn) => turn.moved()],
    ['let go', (turn) => turn.release()],
    ['taken again', (turn) => turn.hold(9)],
  ])('sends no lost start again once %s', async (name, leave) => {
    const server = new FakeMindServer([edit()])
    server.lose.start = 1
    const h = harness(server)
    h.turn.hold(1)
    const run = h.turn.send('Đổi tên')
    await vi.advanceTimersByTimeAsync(100)
    const left = leave(h.turn)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await run

    expect(server.starts).toHaveLength(1)
    expect(h.ran).toEqual([])
    expect(h.turn.running).toBe(false)
    if (name === 'stopped') await expect(left).resolves.toBe(false)
    // the lost start may have opened a turn nobody here can name
    await expect(h.turn.stop()).resolves.toBe(false)
  })

  it('stops the turn it knows by its key when asking for it again is lost', async () => {
    const lost = Array.from({ length: 9 }, () => ({ frames: [], then: 'lost' as const }))
    const server = new FakeMindServer(lost)
    const h = harness(server)
    await askUntilGivenUp(h.turn, 'Đổi tên', 'q1')
    server.lose.start = 1
    const run = h.turn.send('Đổi tên', { requestKey: 'q1' })
    await vi.advanceTimersByTimeAsync(100)
    const heard = h.turn.stop()
    await vi.advanceTimersByTimeAsync(5_000)
    await run

    expect(server.starts).toHaveLength(2)
    expect(server.stops).toEqual(['T1'])
    await expect(heard).resolves.toBe(true)
  })

  it('reads the reason of a stopped answer over a stream that broke', async () => {
    const stopped = done(1, '', 'stopped')
    const server = new FakeMindServer([
      { frames: [stopped], then: 'lost' },
      { frames: [stopped, frame(2, 'error', { code: 'forbidden' })] },
    ])
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(5_000)
    await run

    expect(server.follows.at(-1)).toEqual({ segment: 0, after: 1 })
    expect(h.spies.onError).toHaveBeenCalledWith('forbidden', 'forbidden')
  })

  it('follows again a stream that gives only keepalives', async () => {
    const server = new FakeMindServer()
    let follows = 0
    vi.spyOn(server, 'events').mockImplementation(async function* (_, __, ___, signal) {
      follows++
      while (!signal.aborted) {
        yield frame(0, 'ping', {})
        await new Promise((resolve) => setTimeout(resolve, 15_000))
      }
    })
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    await run

    expect(follows).toBeGreaterThan(1)
    expect(h.spies.onError).toHaveBeenCalledWith('connection_lost', 'connection_lost')
  })

  it('keeps the lost right when reading a cut answer again finds nothing', async () => {
    const server = new FakeMindServer([{ frames: [done(1, '', 'stopped')], then: 'lost' }])
    const events = server.events.bind(server)
    let follows = 0
    vi.spyOn(server, 'events').mockImplementation((...args) => {
      if (follows++ > 0) throw new MindRouteError('not_found')
      return events(...args)
    })
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(5_000)
    await run

    expect(h.spies.onError).toHaveBeenCalledWith('not_found', 'not_found')
  })

  it('ends a stopped answer as a stop when the stream cannot be had again', async () => {
    const server = new FakeMindServer([
      { frames: [done(1, 'Một nửa', 'stopped')], then: 'lost' },
      ...Array.from({ length: 12 }, () => ({ frames: [], then: 'lost' as const })),
    ])
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await run

    expect(h.spies.onDone).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true }))
    expect(h.spies.onError).not.toHaveBeenCalled()
  })

  it('prepares a question before its context is read, and sends the skills given', async () => {
    const server = new FakeMindServer(answered('ok'))
    const h = harness(server)
    const order: string[] = []
    const skill = h.port.skill
    skill.buildContext = () => {
      order.push('context')
      return 'OUTLINE'
    }
    await h.turn.send('hello', {
      requestKey: 'key-1',
      prepare: async (key) => {
        order.push(`prepare ${key}`)
        return {
          skills: [{ name: 'mau-cong-van', text: 'Viết theo mẫu' }],
          commit: () => void order.push('commit'),
          asked: () => void order.push(`asked, ${server.starts.length} sent`),
        }
      },
    })

    expect(order).toEqual(['prepare key-1', 'commit', 'context', 'asked, 0 sent'])
    expect(server.starts[0]!.skills).toEqual([{ name: 'mau-cong-van', text: 'Viết theo mẫu' }])
    expect(server.starts[0]!.request_key).toBe('key-1')
  })

  it.each([
    ['stopped', (turn: MindTurn<number>) => void turn.stop()],
    ['let go of the chat', (turn: MindTurn<number>) => turn.release()],
  ])('asks nothing when %s while the question is being prepared', async (_, leave) => {
    const server = new FakeMindServer(answered('ok'))
    const h = harness(server)
    let ready = (): void => {}
    const commit = vi.fn()
    const run = h.turn.send('hello', {
      prepare: () => new Promise((resolve) => (ready = () => resolve({ commit }))),
    })
    await vi.advanceTimersByTimeAsync(0)
    leave(h.turn)
    ready()
    await run

    expect(commit).not.toHaveBeenCalled()
    expect(server.starts).toEqual([])
    expect(h.spies.onDone).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true }))
  })

  it('says a question is asked only once the turn left behind is stopped', async () => {
    const server = new FakeMindServer([edit()])
    server.lose.results = 100
    const h = harness(server)
    await askUntilGivenUp(h.turn, 'Đổi tên', 'q1')
    const asked = vi.fn()
    const again = async () => {
      const run = h.turn.send('Câu khác', { requestKey: 'q2', prepare: () => ({ asked }) })
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      await run
    }

    server.lose.stop = 100
    await again()
    expect(asked).not.toHaveBeenCalled()

    // stopped by the person while the old turn's stop is on its way
    server.lose.stop = 0
    let release = () => {}
    server.holdStop = new Promise<void>((resolve) => (release = resolve))
    const stops = server.stops.length
    const run = again()
    await vi.waitUntil(() => server.stops.length > stops)
    const heard = h.turn.stop()
    release()
    await run
    await heard
    expect(asked).not.toHaveBeenCalled()
    expect(server.starts.map((s) => s.request_key)).toEqual(['q1'])

    server.holdStop = undefined
    server.segments[0] = answered('Được')
    server.lose.start = 2
    await again()
    // one start, however many tries it takes
    expect(asked).toHaveBeenCalledOnce()
    expect(server.starts.map((s) => s.request_key)).toEqual(['q1', 'q2', 'q2', 'q2'])
  })

  it('tells the editor when a question starts and ends, around everything of it', async () => {
    const server = new FakeMindServer(answered('ok'))
    const h = harness(server)
    const order: string[] = []
    let loaded = (): void => {}
    h.port.ready = () => new Promise<void>((resolve) => (loaded = resolve))
    h.port.runStarted = ({ question }) => void order.push(`started ${question}`)
    h.port.runEnded = ({ mutated }) => void order.push(`ended ${mutated}`)
    h.port.skill.buildContext = () => {
      order.push('context')
      return 'OUTLINE'
    }
    const run = h.turn.send('viết giúp')
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['started viết giúp'])
    expect(server.starts).toEqual([])
    loaded()
    await run

    expect(order).toEqual(['started viết giúp', 'context', 'ended false'])
  })

  it('lists the tools as building the context left them', async () => {
    const server = new FakeMindServer(answered('ok'))
    const h = harness(server)
    const read = { name: 'read_doc', description: 'r', inputSchema: { type: 'object' as const } }
    let limited = false
    Object.defineProperty(h.port.skill, 'tools', { get: () => (limited ? [] : [read]) })
    h.port.skill.buildContext = () => {
      limited = true
      return 'OUTLINE'
    }
    await h.turn.send('đọc')

    expect(server.starts[0]!.tools).toEqual([])
  })

  it('names the turn to the editor before its tools run', async () => {
    const server = new FakeMindServer(
      [{ frames: [runFrame(1), clientTools(2, 1, [{ id: 'a', name: 'read_doc' }])] }],
      answered('ok'),
    )
    const h = harness(server)
    const named: string[] = []
    h.port.turnNamed = (id) => void named.push(`${id} after ${h.ran.length} tools`)
    await h.turn.send('đọc')

    expect(h.ran).toEqual(['read_doc'])
    expect(named).toEqual([`${server.sent[0]!.turnId} after 0 tools`])
  })

  it('tells the end to the editor it told the start, whatever the host holds by then', async () => {
    const server = new FakeMindServer(answered('ok'))
    const h = harness(server)
    const first = vi.fn()
    const second = vi.fn()
    h.port.ready = () => new Promise<void>(() => {})
    h.port.runEnded = first
    const routes = server
    let port = h.port
    const turn = new MindTurn<number>({
      routes,
      get editor() {
        return port
      },
      locale: () => 'vi',
    })
    void turn.send('hello')
    await vi.advanceTimersByTimeAsync(0)
    port = { ...h.port, runEnded: second }
    await turn.stop()

    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
  })

  it('says nothing of tokens when the server counted none', async () => {
    const data = { message: { id: 'M1', role: 'assistant', content: 'ok' }, usage: {} }
    const onUsage = vi.fn()
    const onDone = vi.fn()
    const h = harness(
      new FakeMindServer([{ frames: [runFrame(1), { ...done(2, 'ok'), data }] }]),
      undefined,
      { onUsage, onDone },
    )
    await h.turn.send('hello')

    expect(onDone).toHaveBeenCalled()
    expect(onUsage).not.toHaveBeenCalled()
  })

  it('ends what it started when stopped before the file could be read', async () => {
    const server = new FakeMindServer(answered('ok'))
    const h = harness(server)
    const ended = vi.fn()
    let loaded = (): void => {}
    h.port.ready = () => new Promise<void>((resolve) => (loaded = resolve))
    h.port.runEnded = ended
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(0)
    await h.turn.stop()
    loaded()
    await run

    expect(ended).toHaveBeenCalledTimes(1)
    expect(server.starts).toEqual([])
  })

  it('answers a stop at once while the question is still being read', async () => {
    const server = new FakeMindServer()
    const h = harness(server)
    void h.turn.send('hello', { prepare: () => new Promise<void>(() => {}) })
    await vi.advanceTimersByTimeAsync(0)

    await expect(h.turn.stop()).resolves.toBe(true)
    expect(h.turn.running).toBe(false)
  })

  it('tells the panel why the server refused', async () => {
    const server = new FakeMindServer()
    server.refuse.start = 'mind_busy'
    const h = harness(server)
    await h.turn.send('hello')

    expect(h.spies.onError).toHaveBeenCalledWith('mind_busy', 'mind_busy')
    expect(server.starts).toHaveLength(1)
    expect(h.turn.running).toBe(false)
  })

  it('ends on the error the stream carries', async () => {
    const server = new FakeMindServer([
      { frames: [frame(1, 'error', { code: 'ai_provider_error' })] },
    ])
    const h = harness(server)
    await h.turn.send('hello')

    expect(h.spies.onError).toHaveBeenCalledWith('ai_provider_error', 'ai_provider_error')
    expect(h.spies.onDone).not.toHaveBeenCalled()
  })

  it('refuses a step it cannot read instead of guessing', async () => {
    const server = new FakeMindServer([
      { frames: [frame(1, 'title', {}), frame(2, 'client_tools', { step: 1, calls: [{}] })] },
    ])
    const h = harness(server)
    await h.turn.send('hello')

    expect(h.ran).toEqual([])
    expect(h.spies.onError).toHaveBeenCalledWith('bad_response', 'bad_response')
    // it waits for a panel that cannot answer it
    expect(server.stops).toEqual(['T1'])
  })

  it('refuses a question over the server cap before sending it', async () => {
    const server = new FakeMindServer()
    const h = harness(server)
    await h.turn.send('a'.repeat(8001))

    expect(server.starts).toEqual([])
    expect(h.spies.onError).toHaveBeenCalledWith('question_too_long', 'question_too_long')
  })

  it('keeps the request key a queued message was given', async () => {
    const server = new FakeMindServer(answered('ok'))
    const h = harness(server)
    await h.turn.send('hello', { requestKey: 'queued-1' })

    expect(server.starts[0]!.request_key).toBe('queued-1')
  })

  it('runs the job waiting on the file without a typed question', async () => {
    const server = new FakeMindServer(answered('ok'))
    const h = harness(server)
    await h.turn.runPending()

    expect(server.starts[0]).toMatchObject({ question: '', run_pending: true })
  })

  it('tells whether the server heard the stop', async () => {
    const server = new FakeMindServer([{ frames: [], then: 'hang' }])
    const h = harness(server)
    const run = h.turn.send('hello')
    await vi.advanceTimersByTimeAsync(0)
    await expect(h.turn.stop()).resolves.toBe(true)
    await run

    server.lose.stop = 100
    server.segments[0] = [{ frames: [], then: 'hang' }]
    const again = h.turn.send('again')
    await vi.advanceTimersByTimeAsync(0)
    const heard = h.turn.stop()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await expect(heard).resolves.toBe(false)
    await again
  })

  it('tells it for a stop made before the server named the turn', async () => {
    const server = new FakeMindServer()
    let release = () => {}
    server.holdStart = new Promise<void>((resolve) => (release = resolve))
    const h = harness(server)
    const run = h.turn.send('hello')
    let heard: boolean | undefined
    const stopped = h.turn.stop().then((ok) => (heard = ok))
    await vi.advanceTimersByTimeAsync(0)
    expect(heard).toBeUndefined()
    release()
    await Promise.all([run, stopped])

    expect(heard).toBe(true)
    expect(server.stops).toEqual(['T1'])
  })

  it('asks for a new conversation without the old place', async () => {
    const server = new FakeMindServer(answered('ok'))
    const h = harness(server)
    h.turn.hold(7)
    await h.turn.send('hello', { fresh: true })

    expect(server.starts[0]).toMatchObject({ new_conversation: true, place_epoch: 0 })
    server.segments[0] = answered('ok')
    await h.turn.send('more')
    expect(server.starts[1]!.new_conversation).toBeUndefined()
  })

  it('follows a turn that was running before the panel opened', async () => {
    const server = new FakeMindServer(
      [],
      [{ frames: [delta(1, 'Đang viết'), done(2, 'Đang viết xong')] }],
    )
    const h = harness(server)
    const run = h.turn.join('T1', 1)
    expect(h.turn.running).toBe(true)
    await run

    expect(server.starts).toEqual([])
    expect(server.follows[0]).toEqual({ segment: 1, after: 0 })
    expect(h.spies.onDone).toHaveBeenCalledWith(expect.objectContaining({ text: 'Đang viết xong' }))
  })

  it('stops, and runs nothing, when a joined turn asks for the editor', async () => {
    const server = new FakeMindServer([
      { frames: [clientTools(1, 1, [{ id: 'a', name: 'set_title', input: { title: 'x' } }])] },
    ])
    const h = harness(server)
    await h.turn.join('T1', 0)

    expect(h.ran).toEqual([])
    expect(server.sent).toEqual([])
    expect(server.stops).toEqual(['T1'])
    expect(h.spies.onDone).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true }))
  })

  describe('runs an edit at most once', () => {
    const silent = () => ({ frames: [], then: 'hang' as const })
    /** sends q1 and lets its stream open */
    async function asked(turn: MindTurn<number>) {
      const run = turn.send('Đổi tên', { requestKey: 'q1' })
      await vi.advanceTimersByTimeAsync(0)
      return { run }
    }

    /** sends q1 again, and lets every retry run out */
    async function again(turn: MindTurn<number>, fresh = false) {
      const run = turn.send('Đổi tên', { requestKey: 'q1', fresh })
      await vi.advanceTimersByTimeAsync(15 * 60_000)
      await run
    }

    it.each<[string, (turn: MindTurn<number>, server: FakeMindServer) => unknown, boolean?]>([
      ['its stop was confirmed', (turn) => turn.stop()],
      [
        'its stop was asked and the answer lost',
        (turn, server) => {
          server.lose.stop = 100
          return turn.stop()
        },
      ],
      ['the chat moved', (turn) => turn.moved()],
      [
        'the chat was taken again, and the key is sent for a new one',
        (turn) => {
          const heard = turn.stop()
          turn.hold(5)
          return heard
        },
        true,
      ],
    ])('runs nothing of a turn replayed after %s', async (_, leave, fresh) => {
      const server = new FakeMindServer([silent(), edit()])
      const h = harness(server)
      const { run } = await asked(h.turn)
      const left = leave(h.turn, server)
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      await Promise.all([run, left])
      server.lose.stop = 0
      await again(h.turn, fresh)

      expect(server.follows).toHaveLength(2)
      expect(h.ran).toEqual([])
      expect(server.sent).toEqual([])
      expect(h.turn.running).toBe(false)
    })

    it.each([
      ['and stopped', true],
      ['and left to end its step', false],
    ])('runs nothing of its own turn once joined %s', async (_, stop) => {
      const lost = Array.from({ length: 9 }, () => ({ frames: [], then: 'lost' as const }))
      const server = new FakeMindServer([...lost, stop ? silent() : edit(), edit()])
      const h = harness(server)
      await askUntilGivenUp(h.turn, 'Đổi tên', 'q1')
      const joined = h.turn.join('T1', 0)
      await vi.advanceTimersByTimeAsync(0)
      if (stop) await h.turn.stop()
      await joined
      await again(h.turn)

      expect(server.follows).toHaveLength(11)
      expect(h.ran).toEqual([])
      expect(server.sent).toEqual([])
    })

    it('runs no step again when joined and sent again in the middle of it', async () => {
      const server = new FakeMindServer([edit(), edit(), edit()])
      let finish = (_: ToolExecution): void => {}
      const h = harness(server, () => new Promise((resolve) => (finish = resolve)))
      const { run } = await asked(h.turn)
      server.lose.stop = 1
      const heard = h.turn.stop()
      const joined = h.turn.join('T1', 0)
      await vi.advanceTimersByTimeAsync(5_000)
      finish({ output: 'renamed', summary: 'renamed', mutated: true })
      await Promise.all([run, heard, joined])
      await again(h.turn)

      expect(server.follows).toHaveLength(3)
      expect(h.ran).toEqual(['set_title'])
      expect(server.sent).toEqual([])
    })

    it.each([
      ['moved', (turn: MindTurn<number>) => turn.moved()],
      ['stopped', (turn: MindTurn<number>) => void turn.stop()],
    ])('runs nothing of a turn %s before its start was answered', async (_, leave) => {
      const server = new FakeMindServer([edit()])
      let release = () => {}
      server.holdStart = new Promise<void>((resolve) => (release = resolve))
      const h = harness(server)
      h.turn.hold(1)
      const { run } = await asked(h.turn)
      leave(h.turn)
      // the same key is answered first, and the start it repeats only then
      server.holdStart = undefined
      await again(h.turn)
      release()
      await run

      expect(server.starts).toHaveLength(2)
      expect(server.follows).toHaveLength(1)
      expect(h.ran).toEqual([])
      expect(server.sent).toEqual([])
    })

    it('runs nothing of a turn whose start was lost before the chat was taken again', async () => {
      const server = new FakeMindServer([edit()])
      server.lose.start = 9
      const h = harness(server)
      await askUntilGivenUp(h.turn, 'Đổi tên', 'q1')
      h.turn.hold(5)
      await again(h.turn, true)

      expect(server.follows).toHaveLength(1)
      expect(h.ran).toEqual([])
    })

    it('runs nothing of a turn that moved after the panel let go', async () => {
      const lost = Array.from({ length: 9 }, () => ({ frames: [], then: 'lost' as const }))
      const server = new FakeMindServer([...lost, edit()])
      const h = harness(server)
      await askUntilGivenUp(h.turn, 'Đổi tên', 'q1')
      h.turn.release()
      h.turn.moved()
      await again(h.turn)

      expect(server.follows).toHaveLength(10)
      expect(h.ran).toEqual([])
      expect(h.spies.onMoved).not.toHaveBeenCalled()
    })

    it('runs a message the server refused once the chat is back', async () => {
      const server = new FakeMindServer([edit()], answered('Xong'))
      server.refuse.start = 'mind_moved'
      const h = harness(server)
      await h.turn.send('Đổi tên', { requestKey: 'q1' })
      server.refuse.start = undefined
      h.turn.hold(5)
      await again(h.turn)

      expect(h.ran).toEqual(['set_title'])
      expect(h.spies.onDone).toHaveBeenCalledWith(expect.objectContaining({ text: 'Xong' }))
    })

    it('runs a message asked again before the refusal of its first start arrives', async () => {
      const server = new FakeMindServer([edit()], answered('Xong'))
      const h = harness(server)
      h.turn.hold(1)
      let refuse = () => {}
      let answer = () => {}
      const refused = new Promise<void>((resolve) => (refuse = resolve))
      vi.spyOn(server, 'start').mockImplementationOnce(async () => {
        await refused
        throw new MindRouteError('mind_moved')
      })
      const { run } = await asked(h.turn)
      h.turn.moved()
      h.turn.hold(3)
      server.holdStart = new Promise<void>((resolve) => (answer = resolve))
      const resent = h.turn.send('Đổi tên', { requestKey: 'q1' })
      refuse()
      await run
      await vi.advanceTimersByTimeAsync(0)
      answer()
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      await resent

      expect(h.ran).toEqual(['set_title'])
      expect(h.spies.onDone).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Xong' }))
    })

    it.each([
      ['runs', 'refused before', ['set_title']],
      ['does not run', 'still unanswered at', []],
    ])('%s the step of a new turn whose old start is %s it', async (_, when, ran) => {
      let ask = () => {}
      const after = new Promise<void>((resolve) => (ask = resolve))
      const server = new FakeMindServer([{ ...edit(), after }], answered('Xong'))
      const h = harness(server)
      h.turn.hold(1)
      let refuse = () => {}
      const refused = new Promise<void>((resolve) => (refuse = resolve))
      vi.spyOn(server, 'start').mockImplementationOnce(async () => {
        await refused
        throw new MindRouteError('mind_moved')
      })
      const { run } = await asked(h.turn)
      h.turn.moved()
      h.turn.hold(3)
      const resent = h.turn.send('Đổi tên', { requestKey: 'q1' })
      await vi.advanceTimersByTimeAsync(0)
      expect(server.follows).toHaveLength(1)
      if (when === 'refused before') refuse()
      await vi.advanceTimersByTimeAsync(0)
      ask()
      await vi.advanceTimersByTimeAsync(0)
      refuse()
      await Promise.all([run, resent])

      expect(h.ran).toEqual(ran)
      expect(server.stops).toEqual(ran.length ? [] : ['T1'])
    })

    it('sends kept results after a stop pressed while the turn was asked again', async () => {
      const server = new FakeMindServer([edit(), edit()], answered('Xong'))
      server.lose.results = 9
      const h = harness(server)
      await askUntilGivenUp(h.turn, 'Đổi tên', 'q1')
      const tried = server.sent.length
      server.lose.stop = 9
      const resent = h.turn.send('Đổi tên', { requestKey: 'q1' })
      const heard = h.turn.stop()
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      await resent
      await expect(heard).resolves.toBe(false)
      await again(h.turn)

      expect(h.ran).toEqual(['set_title'])
      expect(server.sent).toHaveLength(tried + 1)
      expect(h.spies.onDone).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Xong' }))
    })

    it('goes on past a replayed step whose results the server took', async () => {
      const lost = Array.from({ length: 9 }, () => ({ frames: [], then: 'lost' as const }))
      const server = new FakeMindServer([edit(), edit()], [...lost, ...answered('Xong')])
      const h = harness(server)
      await askUntilGivenUp(h.turn, 'Đổi tên', 'q1')
      await again(h.turn)

      expect(h.ran).toEqual(['set_title'])
      expect(server.sent).toHaveLength(1)
      expect(server.follows.at(-1)!.segment).toBe(1)
      expect(h.spies.onDone).toHaveBeenCalledWith(expect.objectContaining({ text: 'Xong' }))
    })

    it('stops a replayed step that leads nowhere', async () => {
      const server = new FakeMindServer([edit()], [edit()])
      const h = harness(server)
      await again(h.turn)

      expect(h.ran).toEqual(['set_title'])
      expect(server.sent).toHaveLength(1)
      expect(server.stops).toEqual(['T1'])
    })

    it.each([
      ['stopped', 0, []],
      ['done', 0, []],
      ['waiting_client', 0, ['set_title']],
      // its earlier steps ran in a panel this one knows nothing of
      [undefined, 1, []],
    ])('a start answered with state %s at segment %i', async (state, segment, ran) => {
      const server = new FakeMindServer(
        [edit()],
        [
          segment === 1
            ? { frames: [clientTools(1, 2, [{ id: 'b', name: 'read_doc' }])] }
            : answered('Xong')[0]!,
        ],
      )
      server.state = state
      server.segment = segment
      const h = harness(server)
      await again(h.turn)

      expect(h.ran).toEqual(ran)
    })
  })

  it('says it is there while it holds the chat, and stops when released', async () => {
    const server = new FakeMindServer()
    const h = harness(server)
    h.turn.hold(4)
    await vi.advanceTimersByTimeAsync(41_000)
    h.turn.release()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(server.beats).toEqual([
      { placeKey: h.turn.placeKey, epoch: 4 },
      { placeKey: h.turn.placeKey, epoch: 4 },
    ])
  })
})

describe('mind path', () => {
  it('falls back to the old path only for the desktop app', () => {
    expect(mindPath('web', true)).toBe('mind')
    expect(mindPath('app', true)).toBe('mind')
    expect(mindPath('app', false)).toBe('legacy')
    expect(mindPath('web', false)).toBe('update-server')
  })
})
