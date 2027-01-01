/**
 * Follows one segment of a Mind turn to what ends it, through lost, silent and
 * replaced streams.
 */
import { MindRouteError, type MindRoutes } from './mind-port'
import { readMindEvent, type MindEvent, type MindMessage, type MindUsage } from './mind-types'

/** longer than the server's 45 s runner lease: following again is what takes over a dead node's turn */
const SILENCE_MS = 60_000
/** follows in a row that may stay silent: longer than a server segment can run */
const MAX_SILENT_FOLLOWS = 6
/** about a minute in all, again past the lease */
export const RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000]
/**
 * Notices an error may follow: why a turn failed, or why the server stopped it (access lost, Mind
 * turned off). All but `stopped` are a failure even with no error after them.
 */
const CUT_NOTICES: Record<string, true> = {
  agent_failed: true,
  refused: true,
  interrupted: true,
  stopped: true,
}

export type SegmentEnd =
  | Extract<MindEvent, { event: 'client_tools' | 'done' | 'error' }>
  /** an answer was stored, and the turn failed */
  | { event: 'failed'; message: MindMessage; usage: MindUsage | undefined; code: string }

export interface SegmentSink {
  /** more of the answer */
  delta(text: string): void
  /** the text so far no longer holds: a new run of the segment, or a server step */
  restart(): void
  /** the server waits for this panel, whether or not its step can be read */
  parked(): void
}

/** null once `signal` aborts */
export async function followSegment(
  routes: MindRoutes,
  turnId: string,
  segment: number,
  signal: AbortSignal,
  sink: SegmentSink,
): Promise<SegmentEnd | null> {
  let after = 0
  let lost = 0
  let quiet = 0
  /** a cut answer, waiting for the error frame that may follow it */
  let cut: Extract<SegmentEnd, { event: 'done' }> | undefined
  while (!signal.aborted) {
    const stream = new AbortController()
    const drop = (): void => stream.abort()
    signal.addEventListener('abort', drop)
    let silent = false
    let silence: ReturnType<typeof setTimeout> | undefined
    const listen = (): void => {
      clearTimeout(silence)
      silence = setTimeout(() => {
        silent = true
        drop()
      }, SILENCE_MS)
    }
    let broke = false
    try {
      listen()
      for await (const frame of routes.events(turnId, segment, after, stream.signal)) {
        if (signal.aborted) return null
        // only a new event is progress: a keepalive says the line is open, not that the turn moves
        if (frame.id > after) {
          after = frame.id
          lost = 0
          quiet = 0
          listen()
        }
        const event = readMindEvent(frame)
        if (cut) {
          if (event && event !== 'ignored' && event.event === 'error') {
            return { event: 'failed', message: cut.message, usage: cut.usage, code: event.code }
          }
          continue
        }
        if (event === 'ignored') continue
        if (!event) {
          if (frame.event === 'client_tools') sink.parked()
          throw new MindRouteError('bad_response')
        }
        if (event.event === 'run' || event.event === 'step') sink.restart()
        else if (event.event === 'delta') sink.delta(event.text)
        else if (event.event === 'done' && CUT_NOTICES[event.message.notice ?? ''] === true) {
          cut = event
        } else return event
      }
    } catch (err) {
      if (err instanceof MindRouteError) {
        if (!cut) throw err
        // refused on the way back to a cut answer: a lost right says why it was cut
        // not_found is what lost read access looks like
        return err.code === 'forbidden' || err.code === 'not_found' || err.code === 'mind_disabled'
          ? failed(cut, err.code)
          : ended(cut)
      }
      broke = true
    } finally {
      clearTimeout(silence)
      signal.removeEventListener('abort', drop)
    }
    if (signal.aborted) break
    // only a stream that closed in order says no error follows a cut answer
    if (cut && !broke && !silent) return ended(cut)
    if (silent) {
      if (++quiet < MAX_SILENT_FOLLOWS) continue
    } else {
      // the stream closed or broke before the segment ended
      const wait = RETRY_DELAYS_MS[lost++]
      if (wait !== undefined) {
        await delay(wait, signal)
        continue
      }
    }
    if (cut) return ended(cut)
    throw new MindRouteError('connection_lost')
  }
  return null
}

type Done = Extract<MindEvent, { event: 'done' }>

function failed({ message, usage }: Done, code: string): SegmentEnd {
  return { event: 'failed', message, usage, code }
}

/** a cut answer no error will follow */
function ended(cut: Done): SegmentEnd {
  return cut.message.notice === 'stopped' ? cut : failed(cut, cut.message.notice!)
}

/** resolves after `ms`, or at once on abort */
export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done)
  })
}
