/**
 * The Sheets editor as the document Mind sees it: the same tools the earlier panel runs, and the
 * workbook's own undo stack as the point a turn can be taken back to. Only steps the Mind's own
 * writes made are ever taken back.
 */
import type { AgentSkill, AgentToolCall, MindChange, MindEditorPort } from '@genoffice/agent-core'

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

/** the undo steps there were before a turn's first change */
export type SheetsPoint = ReadonlySet<object>

/**
 * `host` is read at each call, so the port stays one object while the shell re-renders around it.
 */
export function createSheetsMindPort(
  skill: AgentSkill,
  host: () => SheetsMindHost,
): MindEditorPort<SheetsPoint> {
  const mine = new WeakSet<object>()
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
        const before = new Set(host().undoSteps())
        const execution = await skill.executeTool(call, signal)
        for (const step of host().undoSteps()) if (!before.has(step)) mine.add(step)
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
    captureSnapshot: () => new Set(host().undoSteps()),
    async undo(point) {
      const added = host()
        .undoSteps()
        .filter((step) => !point.has(step))
      // the stack keeps a limited number of steps: one that fell off cannot be taken back
      if (added.length === 0) throw new Error('nothing left on the undo stack to take back')
      // a step the person made since, or a stack a save rebuilt: undoing would take that too
      if (added.some((step) => !mine.has(step))) {
        throw new Error('the workbook was changed by hand since')
      }
      await host().undo(added.length)
    },
  }
}
