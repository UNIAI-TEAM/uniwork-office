import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTextSaveRequests } from '../src/text-save-requests'

function documentView(id: number) {
  return { id, isDestroyed: () => false, send: vi.fn() }
}
const requests = () => createTextSaveRequests({ saveRequest: 'save', closeSaveRequest: 'close' })
describe('native document saves', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('serializes destinations per view and only accepts each result for its own save', async () => {
    const s = requests(),
      view = documentView(2),
      other = documentView(3)
    const first = s.saveToPath(view, 'first.md'),
      second = s.saveToPath(view, 'second.md')
    const independent = s.save(other, 'saveAs')
    expect(view.send).toHaveBeenCalledTimes(1)
    const id = view.send.mock.calls[0]![2],
      otherId = other.send.mock.calls[0]![2]
    expect(s.claim(view.id, otherId, 'save')).toBeUndefined()
    expect(s.claim(view.id, id, 'saveAs')).toBeUndefined()
    expect(s.claim(view.id, id, 'save')?.path).toBe('first.md')
    expect(s.claim(view.id, id, 'save')).toBeUndefined()
    s.reply(other.id, otherId, false)
    await expect(independent).resolves.toBe(false)
    s.reply(view.id, id, true)
    await expect(first).resolves.toBeUndefined()
    const next = view.send.mock.calls[1]![2]
    s.reply(view.id, id, false)
    expect(s.claim(view.id, next, 'save')?.path).toBe('second.md')
    s.reply(view.id, next, true)
    await expect(second).resolves.toBeUndefined()
  })
  it('keeps late results out of a later close request', async () => {
    const s = requests(),
      view = documentView(5)
    const first = s.save(view, 'save')
    const id = view.send.mock.calls[0]![2]
    vi.advanceTimersByTime(119_000)
    const close = s.save(view, 'close')
    vi.advanceTimersByTime(1_000)
    await expect(first).resolves.toBe(false)
    const [channel, next] = view.send.mock.calls[1]!
    expect(channel).toBe('close')
    s.reply(view.id, id, false)
    expect(s.claim(view.id, id, 'save')).toBeUndefined()
    s.reply(view.id, next, true)
    await expect(close).resolves.toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('settles every request on destruction without sending the queued saves', async () => {
    const s = requests(),
      v = documentView(7)
    const results = Promise.allSettled([
      s.save(v, 'close'),
      s.saveToPath(v, 'copy.html'),
      s.save(v, 'saveAs'),
    ])
    s.destroy(v.id)
    expect(await results).toEqual([
      { status: 'fulfilled', value: false },
      { status: 'rejected', reason: new Error('could not save the document') },
      { status: 'fulfilled', value: false },
    ])
    expect(v.send).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('unattended saves (S01)', () => {
  it('marks only a save to a named file, so a refused one opens no Save As', async () => {
    const s = requests(),
      tool = documentView(8),
      person = documentView(9)
    const results = Promise.allSettled([s.saveToPath(tool, 'out.md'), s.save(person, 'save')])
    expect(tool.send.mock.calls[0]).toEqual(['save', 'save', expect.any(Number), true])
    expect(person.send.mock.calls[0]).toEqual(['save', 'save', expect.any(Number)])
    s.destroy(tool.id)
    s.destroy(person.id)
    await results
  })
})
