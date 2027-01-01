import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MindChange, MindEditorPort, MindReview } from '../src/mind-port'
import { MindTurn } from '../src/mind-turn'
import { FakeMindServer, clientTools, done, runFrame } from './mind-fake-server'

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

function harness(server: FakeMindServer, withPreview = true) {
  const file = { title: 'Cũ', ran: [] as string[] }
  const editor: MindEditorPort = {
    skill: {
      id: 'test',
      systemPrompt: '',
      tools: [
        { name: 'read_doc', description: '', inputSchema: { type: 'object' } },
        { name: 'set_title', description: '', inputSchema: { type: 'object' } },
      ],
      executeTool(call) {
        file.ran.push(call.name)
        if (call.name === 'set_title') file.title = String(call.input.title)
        return { output: 'ok', summary: call.name, mutated: call.name === 'set_title' }
      },
    },
    ...(withPreview
      ? {
          preview: (call): MindChange[] => [
            { where: 'Tiêu đề', before: file.title, after: String(call.input.title) },
          ],
        }
      : {}),
  }
  const reviews: MindReview[] = []
  let press = (_: boolean): void => {}
  const turn = new MindTurn({
    routes: server,
    editor,
    locale: () => 'vi',
    events: {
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
      [step([{ id: 'p', name: 'present_plan', input: plan }])],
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

  it('offers no plan and runs no held call without a preview', async () => {
    const server = new FakeMindServer()
    server.segments = [[step([edit('a', 'Mới')])], [answered]]
    const h = harness(server, false)
    await h.ask()

    expect(server.starts[0]!.tools.map((t) => t.function.name)).not.toContain('present_plan')
    expect(h.reviews).toEqual([])
    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/^Error: .*approval/)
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
