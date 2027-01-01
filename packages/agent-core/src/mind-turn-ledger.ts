/**
 * The one place that says whether the editor may run a step of a Mind turn. The server may answer
 * with an old turn and replay any step of it, so what decides is what this controller knows:
 *
 * | state      | how a turn gets there                                       | a step it asks for     |
 * |------------|-------------------------------------------------------------|------------------------|
 * | `started`  | a start of this controller opened it                        | runs, once             |
 * | `joined`   | followed from its id, or its first steps ran somewhere else | never runs             |
 * | `stopping` | a stop was asked; the server may have heard it              | never runs             |
 * | `closed`   | its stop was confirmed, the chat moved, or it is over       | never runs             |
 *
 * A turn only ever goes down this list. An id not in it was neither started nor joined here.
 * A start not answered yet may have opened a turn whose id is unknown: its request key takes the
 * state meanwhile, and gives it to the turn that answers.
 */
import type { MindToolResult } from './mind-types'

type TurnState = 'started' | 'joined' | 'stopping' | 'closed'

/** what became of a step that ran here */
type Step =
  /** running, or cut short: what it changed is unknown */
  | 'cut'
  /** its results, which the server has not acknowledged */
  | { results: MindToolResult[] }
  /** acknowledged: the segment that came of it */
  | { next: number }

interface Turn {
  state: TurnState
  steps: Map<number, Step>
}

export type StepOrder =
  /** the editor runs it now; it is never ordered again */
  | 'run'
  /** the turn cannot go on here */
  | 'refuse'
  | Exclude<Step, 'cut'>

interface Asked {
  state: TurnState
  /** the starts sent with this key that may have opened its turn */
  starts: number
}

/** the states of a turn that is not over, as the server names them */
const LIVE: Record<string, true> = { running: true, waiting_client: true, waiting_person: true }

export class MindTurnLedger {
  private readonly turns = new Map<string, Turn>()
  private readonly keys = new Map<string, Asked>()

  /** a start goes out with this key */
  asking(requestKey: string): void {
    const asked = this.keys.get(requestKey)
    if (asked) asked.starts++
    else this.keys.set(requestKey, { state: 'started', starts: 1 })
  }

  /** every try of a start was answered, with a refusal: it opened no turn */
  refused(requestKey: string): void {
    const asked = this.keys.get(requestKey)
    if (asked && --asked.starts === 0) this.keys.delete(requestKey)
  }

  /** a stop was pressed before the start was answered */
  stoppingKey(requestKey: string): void {
    const asked = this.keys.get(requestKey)
    if (asked?.state === 'started') asked.state = 'stopping'
  }

  /** a start answered with this turn: a new one, or the one its request key opened before */
  started(
    requestKey: string,
    turnId: string,
    segment: number,
    serverState: string | undefined,
  ): void {
    // a turn is past its first segment only by results, and none of it were sent from here
    if (!this.turns.has(turnId)) this.enter(turnId, segment === 0 ? 'started' : 'joined')
    const asked = this.keys.get(requestKey)?.state
    if (asked === 'stopping') this.stopping(turnId)
    else if (asked === 'closed') this.close(turnId)
    this.heard(turnId, serverState)
  }

  joined(turnId: string): void {
    const turn = this.turns.get(turnId)
    if (!turn) this.enter(turnId, 'joined')
    else if (turn.state === 'started') turn.state = 'joined'
  }

  stopping(turnId: string): void {
    const turn = this.turns.get(turnId)
    if (turn && turn.state !== 'closed') turn.state = 'stopping'
  }

  /** what the server says the turn is; an older one says nothing */
  heard(turnId: string, serverState: string | undefined): void {
    if (serverState !== undefined && LIVE[serverState] !== true) this.close(turnId)
  }

  close(turnId: string): void {
    const turn = this.turns.get(turnId)
    if (!turn) return
    turn.state = 'closed'
    turn.steps.clear()
  }

  /** the chat left this panel or was taken again: the server ended every turn there was */
  closeAll(): void {
    for (const turnId of this.turns.keys()) this.close(turnId)
    for (const asked of this.keys.values()) asked.state = 'closed'
  }

  /** what to do with the step a segment of the turn stopped at */
  order(turnId: string, segment: number, step: number): StepOrder {
    const turn = this.turns.get(turnId)
    if (!turn || turn.state === 'closed' || turn.state === 'joined') return 'refuse'
    const known = turn.steps.get(step)
    if (!known) {
      if (turn.state !== 'started') return 'refuse'
      turn.steps.set(step, 'cut')
      return 'run'
    }
    if (known === 'cut') return 'refuse'
    // a step that comes back after the segment it led to leads nowhere
    return 'next' in known && known.next <= segment ? 'refuse' : known
  }

  /** the step an order let run came to its end */
  ran(turnId: string, step: number, results: MindToolResult[]): void {
    this.keep(turnId, step, { results })
  }

  /** the server took the step's results */
  acknowledged(turnId: string, step: number, next: number): void {
    this.keep(turnId, step, { next })
  }

  private keep(turnId: string, step: number, became: Step): void {
    const turn = this.turns.get(turnId)
    if (turn && turn.state !== 'closed') turn.steps.set(step, became)
  }

  private enter(turnId: string, state: TurnState): void {
    this.turns.set(turnId, { state, steps: new Map() })
  }
}
