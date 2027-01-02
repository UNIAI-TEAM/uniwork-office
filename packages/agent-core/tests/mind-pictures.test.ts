import { describe, expect, it, vi } from 'vitest'
import type { MindChange, MindEditorPort } from '../src/mind-port'
import type { AgentToolCall } from '../src/types'
import { MindTurn } from '../src/mind-turn'
import { FakeMindServer, clientTools, done, runFrame } from './mind-fake-server'

// A picture Mind made is `mind-image:<id>` in the model's words. No editor can load that address:
// the bytes are fetched through the host and stand in its place when the tool runs.

const ID = '01KABCDEFGHJKMNPQRSTVWXYZ0'
const ADDRESS = `mind-image:${ID}`
const DATA_URL = 'data:image/png;base64,iVBORw0KGgo='

const step = (calls: Parameters<typeof clientTools>[2]) => ({
  frames: [runFrame(1), clientTools(2, 1, calls)],
})
const answered = { frames: [runFrame(1), done(2, 'Xong')] }

const insert = (id: string, url: string, needs_person = false) => ({
  id,
  name: 'insert',
  input: { url },
  needs_person,
})

function harness(server: FakeMindServer, preview = false) {
  const file = { body: '', ran: [] as AgentToolCall[] }
  const editor = {
    skill: {
      id: 'test',
      systemPrompt: '',
      tools: [
        { name: 'insert', description: '', inputSchema: { type: 'object' } },
        { name: 'read', description: '', inputSchema: { type: 'object' } },
      ],
      executeTool(call: AgentToolCall) {
        file.ran.push(call)
        if (call.name === 'read') return { output: file.body, summary: 'read' }
        file.body += JSON.stringify(call.input)
        return { output: `inserted ${String(call.input.url)}`, summary: 'insert', mutated: true }
      },
    },
    ...(preview
      ? {
          preview: (call: AgentToolCall): MindChange[] => [
            { where: 'A1', after: String(call.input.url) },
          ],
        }
      : { describe: (): MindChange[] => [{ where: 'A1' }] }),
    revision: () => String(file.body.length),
  } as MindEditorPort
  const shown = vi.fn()
  const started = vi.fn()
  const executed = vi.fn()
  const turn = new MindTurn({
    routes: server,
    editor,
    locale: () => 'vi',
    events: {
      onToolStart: started,
      onToolExecuted: executed,
      ...(preview
        ? {
            onReview: async (review) => {
              shown(review)
              return true
            },
          }
        : {}),
    },
  })
  const results = () => server.sent.at(-1)?.results.map((r) => r.content) ?? []
  return { turn, file, shown, started, executed, results }
}

describe('a picture Mind made', () => {
  it('is handed to the tool as its bytes, and stays an address everywhere else', async () => {
    const server = new FakeMindServer([step([insert('a', ADDRESS)])], [answered])
    const h = harness(server)
    await h.turn.send('Chèn một bức ảnh')

    expect(server.pictures).toEqual([ID])
    expect(h.file.ran[0]?.input).toEqual({ url: DATA_URL })
    expect(h.results()).toEqual([`inserted ${ADDRESS}`])
    for (const spy of [h.started, h.executed]) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('data:image')
    }
  })

  it('is put in place in every string of the input, and fetched once', async () => {
    const html = `<p><img src="${ADDRESS}"></p>`
    const call = { id: 'a', name: 'insert', input: { url: ADDRESS, ops: [{ html }] } }
    const server = new FakeMindServer([step([call, insert('b', ADDRESS)])], [answered])
    const h = harness(server)
    await h.turn.send('Chèn ảnh')

    expect(server.pictures).toEqual([ID])
    expect(h.file.ran.map((c) => c.input)).toEqual([
      { url: DATA_URL, ops: [{ html: `<p><img src="${DATA_URL}"></p>` }] },
      { url: DATA_URL },
    ])
    expect(h.file.body).not.toContain('mind-image:')
  })

  it('reads back as its address when a later tool gives the file', async () => {
    const server = new FakeMindServer(
      [step([insert('a', ADDRESS), { id: 'b', name: 'read' }])],
      [answered],
    )
    const h = harness(server)
    await h.turn.send('Chèn ảnh rồi đọc lại')

    expect(h.results()[1]).toBe(JSON.stringify({ url: ADDRESS }))
  })

  it.each([
    ['the server has no such picture', ADDRESS, null],
    ['it is not a picture the editors take', ADDRESS, { mime: 'image/svg+xml', data: 'PHN2Zz4=' }],
    ['what came back is not base64', ADDRESS, { mime: 'image/png', data: '"><script>' }],
    ['the address carries no id of the server', 'mind-image:../../turns', undefined],
    ['the id is cut short', 'mind-image:01KABC', undefined],
    ['there is no id', 'mind-image:', undefined],
    ['a space stands before the id', `mind-image: ${ID}`, undefined],
  ])('changes nothing when %s', async (_why, address, picture) => {
    const server = new FakeMindServer([step([insert('a', address)])], [answered])
    if (picture !== undefined) server.picture = picture
    const h = harness(server)
    await h.turn.send('Chèn ảnh')

    expect(h.file.ran).toEqual([])
    expect(h.file.body).toBe('')
    expect(h.results()[0]).toMatch(/^Error: The picture could not be fetched/)
    expect(h.executed).toHaveBeenCalledTimes(1)
    if (picture === undefined) expect(server.pictures).toEqual([])
  })

  it('changes nothing when one address beside a good one is broken', async () => {
    const call = {
      id: 'a',
      name: 'insert',
      input: { url: ADDRESS, more: '<img src="mind-image:">' },
    }
    const server = new FakeMindServer([step([call])], [answered])
    const h = harness(server)
    await h.turn.send('Chèn ảnh')

    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/^Error: The picture could not be fetched/)
  })

  it('stands on the card as its address, and its bytes are what the press runs', async () => {
    const server = new FakeMindServer([step([insert('a', ADDRESS, true)])], [answered])
    const h = harness(server, true)
    await h.turn.send('Chèn ảnh')

    expect(h.shown).toHaveBeenCalledWith({
      kind: 'changes',
      changes: [{ where: 'A1', after: ADDRESS }],
      fileChanged: false,
    })
    expect(h.file.ran[0]?.input).toEqual({ url: DATA_URL })
  })

  it('is not asked of a person when it cannot be fetched', async () => {
    const server = new FakeMindServer([step([insert('a', ADDRESS, true)])], [answered])
    server.picture = null
    const h = harness(server, true)
    await h.turn.send('Chèn ảnh')

    expect(h.shown).not.toHaveBeenCalled()
    expect(h.file.ran).toEqual([])
    expect(h.results()[0]).toMatch(/^Error: The picture could not be fetched/)
  })
})
