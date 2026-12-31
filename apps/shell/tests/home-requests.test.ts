import { describe, expect, it, vi } from 'vitest'
import { createHomeRequests } from '../src/main/home-requests'

const window = () => ({ send: vi.fn(), isDestroyed: () => false })

describe('what a page asks of Home', () => {
  it('waits while Home is still loading and arrives once it listens', () => {
    const requests = createHomeRequests()
    const home = window()
    requests.send(home, 'show-documents', { workspaceId: 'ws1' })
    requests.send(home, 'show-mind', { documentId: 'd1' })
    expect(home.send).not.toHaveBeenCalled()
    requests.ready(home)
    expect(home.send.mock.calls).toEqual([
      ['show-documents', { workspaceId: 'ws1' }],
      ['show-mind', { documentId: 'd1' }],
    ])
  })

  it('goes at once to a Home that listens, and only once', () => {
    const requests = createHomeRequests()
    const home = window()
    requests.ready(home)
    requests.send(home, 'show-mind', { documentId: 'd1' })
    requests.ready(home)
    expect(home.send).toHaveBeenCalledTimes(1)
  })

  it('keeps the last of each kind for a window that replaces a closed one', () => {
    const requests = createHomeRequests()
    const closed = window()
    const next = window()
    requests.send(closed, 'show-mind', { documentId: 'd1' })
    requests.send(next, 'show-mind', { documentId: 'd2' })
    requests.ready(next)
    expect(closed.send).not.toHaveBeenCalled()
    expect(next.send.mock.calls).toEqual([['show-mind', { documentId: 'd2' }]])
  })
})

describe('what a page asked, when the session changes while it waits', () => {
  it('does not reach the next person', () => {
    let session = 'a'
    const requests = createHomeRequests(() => session)
    const home = window()
    requests.send(home, 'show-mind', { documentId: 'd1', title: 'Theirs alone' })
    session = 'b'
    requests.ready(home)
    expect(home.send).not.toHaveBeenCalled()
    // and it does not wait for the first person either
    session = 'a'
    requests.ready(home)
    expect(home.send).not.toHaveBeenCalled()
  })
})
