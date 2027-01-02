import { MindRouteError, type MindRoutes } from '../src/mind-port'
import type {
  MindFrame,
  MindPicture,
  MindToolResult,
  MindTurnStartRequest,
  MindTurnStarted,
} from '../src/mind-types'

export const frame = (id: number, event: string, data: unknown): MindFrame => ({ id, event, data })

export const runFrame = (id: number) =>
  frame(id, 'run', { run_id: `run-${id}`, conversation_id: 'C1' })
export const delta = (id: number, text: string) => frame(id, 'delta', { text })
export const done = (id: number, content: string, notice?: string) =>
  frame(id, 'done', {
    message: { id: 'M1', role: 'assistant', content, ...(notice ? { notice } : {}) },
    usage: { input_tokens: 12, output_tokens: 3 },
  })
export const clientTools = (
  id: number,
  step: number,
  calls: Array<{ id: string; name: string; input?: unknown; needs_person?: boolean }>,
) =>
  frame(id, 'client_tools', {
    step,
    // as the server: a step that waits for a person says how long
    ...(calls.some((c) => c.needs_person) ? { expires_in: 1800 } : {}),
    calls: calls.map((c) => ({ input: {}, needs_person: false, ...c })),
  })

/** One follow of a segment: its frames, then how the stream ends. */
export interface Follow {
  frames: MindFrame[]
  /** answers only once this resolves */
  after?: Promise<void>
  /** 'close' (default): the server closes; 'lost': the network drops; 'hang': silent until aborted */
  then?: 'close' | 'lost' | 'hang'
}

/** The document Mind's routes, scripted: what the server was sent is kept to assert on. */
export class FakeMindServer implements MindRoutes {
  starts: MindTurnStartRequest[] = []
  sent: Array<{ turnId: string; step: number; results: MindToolResult[] }> = []
  stops: string[] = []
  beats: Array<{ placeKey: string; epoch: number }> = []
  follows: Array<{ segment: number; after: number }> = []
  /** segments[n] is what the successive follows of segment n answer */
  segments: Follow[][]
  /** network failures left to give before the route answers */
  lose = { start: 0, results: 0, stop: 0 }
  refuse: { start?: string; results?: string; beat?: string } = {}
  /** the conversation a start answers in */
  conversationId = 'C1'
  /** whether the turn still waits for the step, and the person may still edit */
  waiting = true
  /** set to hold a start or stop response back until it resolves */
  holdStart: Promise<void> | undefined
  holdStop: Promise<void> | undefined
  /** what a newer server adds to the answer of a start */
  state: string | undefined
  /** the segment a start answers: a request key's turn may be past its first */
  segment = 0
  /** as the server: a request key seen before names its turn, with the epoch it was opened at */
  private readonly opened = new Map<string, { turn_id: string; epoch: number }>()
  /** the ids asked for, and what every one of them answers: null as a picture that is gone */
  pictures: string[] = []
  picture: MindPicture | null = { mime: 'image/png', data: 'iVBORw0KGgo=' }

  async image(imageId: string): Promise<MindPicture> {
    this.pictures.push(imageId)
    if (!this.picture) throw new MindRouteError('not_found')
    return this.picture
  }

  constructor(...segments: Follow[][]) {
    this.segments = segments
  }

  private drop(route: keyof FakeMindServer['lose']): void {
    if (this.lose[route] <= 0) return
    this.lose[route]--
    throw new TypeError('fetch failed')
  }

  async start(request: MindTurnStartRequest): Promise<MindTurnStarted> {
    this.starts.push(request)
    await this.holdStart
    this.drop('start')
    if (this.refuse.start) throw new MindRouteError(this.refuse.start)
    const turn = this.opened.get(request.request_key) ?? {
      turn_id: `T${this.opened.size + 1}`,
      epoch: request.place_epoch || 1,
    }
    this.opened.set(request.request_key, turn)
    return {
      ...turn,
      conversation_id: this.conversationId,
      segment: this.segment,
      ...(this.state ? { state: this.state } : {}),
    }
  }

  async *events(
    _turnId: string,
    segment: number,
    after: number,
    signal: AbortSignal,
  ): AsyncIterable<MindFrame> {
    this.follows.push({ segment, after })
    const follow = this.segments[segment]?.shift() ?? { frames: [] }
    await follow.after
    for (const f of follow.frames) if (f.id > after) yield f
    if (follow.then === 'lost') throw new TypeError('network error')
    if (follow.then === 'hang') {
      await new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    }
  }

  async results(turnId: string, step: number, results: MindToolResult[]): Promise<MindTurnStarted> {
    // as the wire would: a copy of what was sent, whatever is done to it later
    this.sent.push({ turnId, step, results: structuredClone(results) })
    this.drop('results')
    if (this.refuse.results) throw new MindRouteError(this.refuse.results)
    return { turn_id: turnId, conversation_id: this.conversationId, epoch: 1, segment: step }
  }

  async stillWaiting(_turnId: string, _step: number): Promise<boolean> {
    return this.waiting
  }

  async stop(turnId: string): Promise<void> {
    this.stops.push(turnId)
    await this.holdStop
    this.drop('stop')
  }

  async beat(placeKey: string, epoch: number): Promise<void> {
    this.beats.push({ placeKey, epoch })
    if (this.refuse.beat) throw new MindRouteError(this.refuse.beat)
  }
}
