/**
 * The Sheets editor as the document Mind sees it: the same tools the earlier panel runs, and the
 * workbook's own undo stack as the point a turn can be taken back to. Only the entries the Mind's
 * own applies left there are ever taken back, and only all of a turn's, from the top.
 */
import type { AgentSkill, AgentToolCall, MindChange, MindEditorPort } from '@genoffice/agent-core'

import { t } from '../i18n/locale'
import { asMindCall, MIND_PICTURE_REFUSAL } from './mind-pictures'
import type { ToolExecution as SheetsExecution } from './tools'
import type { PlanWrite } from './apply-footprint'

export interface SheetsMindHost {
  /** the workbook's undo steps, oldest first: each is one object while it is there */
  undoSteps(): readonly object[]
  undo(steps: number): Promise<void>
  /** resolves once the workbook is open and can be read whole */
  ready(): Promise<void>
  /** a turn begins: the selection it is about is frozen and the page is the turn's */
  runStarted(): void
  /** it is over, however it ended; `mutated` when it changed the workbook */
  runEnded(mutated: boolean): void
  /** what a call would change, built without changing anything */
  preview(call: AgentToolCall): Promise<MindChange[]>
  /** another value after every change of the workbook, whoever made it */
  revision(): string
  /** a tool wrote cells: what the panel says of where, before anything is saved */
  wrote(write: PlanWrite): void
}

/** the tools that may change the workbook: while one is at work, nobody can say yet whether it did */
const WRITERS: ReadonlySet<string> = new Set(['propose_operations', 'merge_attached_workbooks'])

/** how many calls the Mind had made before a turn's first change */
export type SheetsPoint = number

export type SheetsMindPort = MindEditorPort<SheetsPoint>

/**
 * `host` is read at each call, so the port stays one object while the shell re-renders around it.
 */
export function createSheetsMindPort(
  skill: AgentSkill,
  host: () => SheetsMindHost,
): SheetsMindPort {
  /** numbers the undo entries without keeping them: they hold every cell of a bulk write */
  const ids = new WeakMap<object, number>()
  let lastId = 0
  /** the undo entry of each call, oldest first: null for a change that has none, or that may
   * still be at work, 0 for a call that changed nothing */
  const writes: Array<number | null> = []
  const owedSince = (point: SheetsPoint) => writes.slice(point).filter((id) => id !== 0)
  /** What the button and its press both ask: whether the top of the undo stack is, right now, all
   * the Mind did since `point` and nothing else. Undefined when it changed nothing since. */
  const undoable = (point: SheetsPoint): boolean | undefined => {
    const owed = owedSince(point)
    if (owed.length === 0) return undefined
    const top = host().undoSteps().slice(-owed.length)
    return top.length === owed.length && owed.every((id, i) => id === ids.get(top[i]!))
  }
  return {
    skill: {
      id: skill.id,
      // read through: a workbook that turns view-only offers other tools from then on
      get systemPrompt() {
        return skill.systemPrompt
      },
      get tools() {
        return skill.tools
      },
      buildContext: () => skill.buildContext?.() ?? '',
      async executeTool(call, signal) {
        const mine = asMindCall(call)
        if (!mine) {
          writes.push(0)
          return {
            output: MIND_PICTURE_REFUSAL,
            isError: true,
            mutated: false,
            summary: t('aiToolPropose'),
          }
        }
        const at = writes.push(WRITERS.has(call.name) ? null : 0) - 1
        // the sheets tools add `write` and `undoEntry` to the very object they return
        const { undoEntry, ...execution } = (await skill.executeTool(
          mine,
          signal,
        )) as SheetsExecution
        if (undoEntry) ids.set(undoEntry, (writes[at] = ++lastId))
        else writes[at] = execution.mutated ? null : 0
        if (execution.write) host().wrote(execution.write)
        return execution
      },
    },
    async preview(call) {
      const mine = asMindCall(call)
      if (!mine) throw new Error(MIND_PICTURE_REFUSAL)
      return host().preview(mine)
    },
    revision: () => host().revision(),
    ready: () => host().ready(),
    runStarted: () => host().runStarted(),
    runEnded: ({ mutated }) => host().runEnded(mutated),
    captureSnapshot: () => writes.length,
    undoable,
    undoKeys(point) {
      const owed = owedSince(point)
      // a change without a proven undo entry is more than the key takes back
      if (owed.length === 0 || owed.includes(null)) return undefined
      const steps = host()
        .undoSteps()
        .map((step) => ids.get(step))
      const start = steps.indexOf(owed[0]!)
      // all of the turn's steps still there, with nothing of anyone else's between them
      if (start < 0 || !owed.every((id, i) => steps[start + i] === id)) return undefined
      const presses = steps.length - start
      return { place: 'sheet', laterFirst: presses > owed.length, presses }
    },
    async undo(point) {
      if (!undoable(point)) throw new Error('the undo stack does not end with this turn')
      await host().undo(owedSince(point).length)
      writes.length = point
    },
  }
}
