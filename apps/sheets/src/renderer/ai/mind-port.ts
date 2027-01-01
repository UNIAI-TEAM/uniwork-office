/**
 * The Sheets editor as the document Mind sees it: the same tools the earlier panel runs, and the
 * workbook's own undo stack as the point a turn can be taken back to. Only the entries the Mind's
 * own applies left there are ever taken back, and only all of a turn's, from the top.
 */
import type { AgentSkill, AgentToolCall, MindChange, MindEditorPort } from '@genoffice/agent-core'
import type { ApplyOutcome } from '@genoffice/xlsx-gateway/domain/workbook.types'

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

/** how many applies the Mind had made before a turn's first change */
export type SheetsPoint = number

export type SheetsMindPort = MindEditorPort<SheetsPoint> & {
  /** how an apply of the Mind's left the workbook */
  applied(outcome: ApplyOutcome): void
}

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
  /** the undo entry of each apply, oldest first; null for one no entry takes back whole */
  const writes: Array<number | null> = []
  return {
    applied({ ok, partiallyApplied, undoEntry }) {
      if (!ok && !partiallyApplied) return
      if (undoEntry) ids.set(undoEntry, ++lastId)
      writes.push(undoEntry ? lastId : null)
    },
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
        const execution = await skill.executeTool(call, signal)
        // the sheets tools add `write` to the very object they return
        const write = (execution as { write?: PlanWrite }).write
        if (write) host().wrote(write)
        return execution
      },
    },
    preview: (call) => host().preview(call),
    revision: () => host().revision(),
    ready: () => host().ready(),
    runStarted: () => host().runStarted(),
    runEnded: ({ mutated }) => host().runEnded(mutated),
    captureSnapshot: () => writes.length,
    undoable: (point) => !writes.slice(point).includes(null),
    async undo(point) {
      const owed = writes.slice(point)
      if (owed.length === 0) throw new Error('nothing to take back')
      // every one of them, on top and in order: a step of the person's above or between them, one
      // the stack no longer keeps, or a stack a save rebuilt leaves nothing that can be undone
      const top = host().undoSteps().slice(-owed.length)
      if (top.length !== owed.length || owed.some((id, i) => id !== ids.get(top[i]!))) {
        throw new Error('the workbook was changed by hand since')
      }
      await host().undo(owed.length)
      writes.length = point
    },
  }
}
