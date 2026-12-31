import type { WebContents } from 'electron'

type Home = Pick<WebContents, 'send' | 'isDestroyed'>

/**
 * What a page asks of Home. A shell window made for the request is still loading when it
 * comes, so it waits until Home says it listens; the last one of each kind counts.
 */
export function createHomeRequests() {
  const listening = new WeakSet<Home>()
  const waiting = new Map<string, unknown>()
  return {
    send(home: Home | undefined, channel: string, request: unknown): void {
      if (home && listening.has(home)) home.send(channel, request)
      else waiting.set(channel, request)
    },
    ready(home: Home): void {
      if (home.isDestroyed()) return
      listening.add(home)
      for (const [channel, request] of waiting) home.send(channel, request)
      waiting.clear()
    },
  }
}
