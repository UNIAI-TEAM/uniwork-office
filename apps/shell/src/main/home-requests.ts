import type { WebContents } from 'electron'

type Home = Pick<WebContents, 'send' | 'isDestroyed'>

/**
 * What a page asks of Home. A shell window made for the request is still loading when it
 * comes, so it waits until Home says it listens; the last one of each kind counts. What waits
 * carries names of the account that asked, so it goes only to the session it was asked in.
 */
export function createHomeRequests(session: () => string = () => '') {
  const listening = new WeakSet<Home>()
  const waiting = new Map<string, { request: unknown; session: string }>()
  return {
    send(home: Home | undefined, channel: string, request: unknown): void {
      if (home && listening.has(home)) home.send(channel, request)
      else waiting.set(channel, { request, session: session() })
    },
    ready(home: Home): void {
      if (home.isDestroyed()) return
      listening.add(home)
      for (const [channel, asked] of waiting)
        if (asked.session === session()) home.send(channel, asked.request)
      waiting.clear()
    },
  }
}
