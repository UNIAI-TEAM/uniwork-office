/** What the document Mind needs from its host: the routes, and the editor. */
import type { AgentSkill } from './skill'
import type {
  MindFrame,
  MindPicture,
  MindToolResult,
  MindTurnStartRequest,
  MindTurnStarted,
} from './mind-types'
import type { AgentToolCall } from './types'

/** one line of a preview card: where an edit lands, what is there, and what would be */
export interface MindChange {
  where: string
  before?: string
  after?: string
}

/** one line of a plan: where, and what would be done there */
export interface MindPlanStep {
  where: string
  what: string
}

/** what waits for the person's press before anything is changed */
export type MindReview =
  /** `fileChanged`: asked again because the file changed while the last card waited */
  | { kind: 'changes'; changes: MindChange[]; fileChanged: boolean }
  | { kind: 'plan'; steps: MindPlanStep[]; fileChanged?: true }

/**
 * A refusal the server answered with its code (mind_busy, mind_moved, …). The
 * controller ends the turn on it. Anything else a route throws is a lost
 * connection and is sent again.
 */
export class MindRouteError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'MindRouteError'
  }
}

/** One document's turn routes; the host knows the address and the credential. */
export interface MindRoutes {
  start(request: MindTurnStartRequest): Promise<MindTurnStarted>
  /**
   * The segment's events past `after`, until the server closes the stream. Keepalives are not
   * events: a stream that gives no new event for a minute is followed again.
   */
  events(
    turnId: string,
    segment: number,
    after: number,
    signal: AbortSignal,
  ): AsyncIterable<MindFrame>
  results(turnId: string, step: number, results: MindToolResult[]): Promise<MindTurnStarted>
  stop(turnId: string): Promise<void>
  /** the panel is still there; refuses `mind_moved` once the chat is elsewhere */
  beat(placeKey: string, epoch: number): Promise<void>
  /** the turn still waits for this step, and the person may still edit the file */
  stillWaiting(turnId: string, step: number): Promise<boolean>
  /** a picture a turn of this person made on this document, by the id in `mind-image:<id>` */
  image(imageId: string): Promise<MindPicture>
}

/** the editor's own undo key, pressed as often as it takes, still gets back all a turn changed */
export interface MindUndoKeys {
  /** what the person clicks before they press it */
  place: 'document' | 'sheet'
  /** they changed something after the turn, which the key takes back first */
  laterFirst: boolean
  /** how many times it is pressed, as things stand: what came after the turn included */
  presses: number
}

interface MindEditorBase<TSnapshot> {
  skill: AgentSkill
  /** captured before the first tool of a turn that changes the file */
  captureSnapshot?(): TSnapshot
  /**
   * Takes back what a turn changed, from the point captured before it. What it could not take
   * back it says in words, which the panel shows.
   */
  undo?(snapshot: TSnapshot): void | string | Promise<void | string>
  /**
   * Whether `undo` would take back, at this moment, all that changed since `snapshot` and nothing
   * else: asked each time the offer is drawn. Undefined when nothing changed since. An editor
   * without it can always take a turn back.
   */
  undoable?(snapshot: TSnapshot): boolean | undefined
  /** asked where `undoable` says no; undefined when the editor's undo key does not get there */
  undoKeys?(snapshot: TSnapshot): MindUndoKeys | undefined
  /** asked where `undoable` says yes: pressing the editor's undo key would not get all of it back */
  keysMiss?(snapshot: TSnapshot): boolean
  /**
   * Waits until the file can be read whole, as one still loading cannot. Rejecting drops the
   * question, which was not asked.
   */
  ready?(): Promise<void>
  /** the server's id of the turn whose tools run from now on: a long writer names it */
  turnNamed?(turnId: string): void
  /**
   * A question of this panel is on its way, with the person's words ('' for a job of the file):
   * the editor locks the page, starts the one undo step of the turn and tells its host.
   */
  runStarted?(run: { question: string }): void
  /** that question is over, however it ended; every `runStarted` gets one */
  runEnded?(end: { mutated: boolean }): void
  /**
   * Names the file as it is at this moment: another value after every change of it, whoever made
   * it. It is read right before each write, and an edit whose card was made from another is not run.
   * What the person types while `executeTool` is still changing the file cannot be told from that
   * change, so an editor whose edits take time holds back typing until they are done.
   */
  revision(): string
}

/** an editor that can show an edit before it is made: what is there, and what would be */
interface MindEditorPreview {
  /**
   * What `call` would change, built from it and what is there now, touching nothing; the same
   * call previews the same while the file does not change.
   */
  preview(call: AgentToolCall): MindChange[] | Promise<MindChange[]>
  describe?: undefined
}

/** one that cannot: its card says only what is about to be done */
interface MindEditorDescription {
  preview?: undefined
  /**
   * a line or more for `call`, in the person's words, with no `before` or `after`; touches nothing.
   * `earlier` are the edits of the same card that run before it: one that cannot tell where `call`
   * lands after them throws, saying why, and none of the card is shown
   */
  describe(
    call: AgentToolCall,
    earlier?: readonly AgentToolCall[],
  ): MindChange[] | Promise<MindChange[]>
}

/** The editor's part of a turn: its tools, what it shows, and its undo point. */
export type MindEditorPort<TSnapshot = unknown> = MindEditorBase<TSnapshot> &
  (MindEditorPreview | MindEditorDescription)

/** `legacy`: the editor's own AI loop; `update-server`: this server cannot run the document Mind. */
export type MindPath = 'mind' | 'legacy' | 'update-server'

/** Which chat an editor runs. Only an installed app still has the old one to fall back to. */
export function mindPath(surface: 'web' | 'app', serverHasDocumentMind: boolean): MindPath {
  if (serverHasDocumentMind) return 'mind'
  return surface === 'app' ? 'legacy' : 'update-server'
}
