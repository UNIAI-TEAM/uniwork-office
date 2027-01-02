import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { guardPrintWindow, mayPrintFile } from '../src/print-guard'

const NETWORK = [
  'file://nethost/share/a.png',
  'file:////nethost/share/a.png',
  'file://localhost//nethost/share/a.png',
  'file://./pipe/a',
]

type Listener = (
  details: { url: string; webContentsId?: number },
  respond: (answer: { cancel: boolean }) => void,
) => void

function fakeSession() {
  const listeners: Listener[] = []
  const session = {
    webRequest: {
      onBeforeRequest: (_filter: unknown, listener: Listener) => listeners.push(listener),
    },
  }
  const refused = (url: string, webContentsId: number) => {
    let cancel: boolean | undefined
    listeners[0]!({ url, webContentsId }, (answer) => (cancel = answer.cancel))
    return cancel
  }
  return { session: session as never, listeners, refused }
}

const local = pathToFileURL(join(tmpdir(), 'page', 'a.png')).href

describe('what a print window may open', () => {
  it('is nothing on another computer, and every ordinary file as before', () => {
    const { session, listeners, refused } = fakeSession()
    const release = guardPrintWindow({ id: 1, session }, join(tmpdir(), 'doc', 'note.md'))
    for (const url of NETWORK) expect(refused(url, 1), url).toBe(true)
    expect(refused(local, 1)).toBe(false)
    expect(refused(pathToFileURL(join(tmpdir(), '..', 'elsewhere.png')).href, 1)).toBe(false)
    // another window of the app is not judged
    expect(refused(NETWORK[0]!, 2)).toBe(false)
    const other = guardPrintWindow({ id: 2, session }, null)
    expect(listeners).toHaveLength(1)
    expect(refused(NETWORK[0]!, 2)).toBe(true)
    release()
    other()
    expect(refused(NETWORK[0]!, 1)).toBe(false)
  })

  it.runIf(process.platform === 'win32')('includes the pictures beside a file on a share', () => {
    const folder = ['\\\\nethost\\share\\docs']
    expect(mayPrintFile('file://nethost/share/docs/pics/a.png', folder)).toBe(true)
    expect(mayPrintFile('file://nethost/share/other/a.png', folder)).toBe(false)
    expect(mayPrintFile('file://elsewhere/share/docs/a.png', folder)).toBe(false)
  })
})
