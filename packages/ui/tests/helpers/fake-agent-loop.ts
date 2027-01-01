// An AgentLoop that records what it is asked to run and stays busy until `finishAgentRun`, for
// `vi.mock` of @genoffice/agent-core. No imports: the mock factory loads this file while the module
// graph does.
export const agentRuns: string[] = []

let finish: (() => void) | null = null
/** the answer of the turn in flight is complete */
export const finishAgentRun = (): void => finish?.()

export function fakeAgentCore(real: object): object {
  class FakeLoop {
    busy = false
    constructor(private readonly opts?: { events?: { onDone?: (result: unknown) => void } }) {}
    async run(instruction: string): Promise<void> {
      agentRuns.push(instruction)
      this.busy = true
      finish = () => {
        finish = null
        this.busy = false
        this.opts?.events?.onDone?.({
          text: 'reply',
          cancelled: false,
          turnLimit: false,
          truncated: false,
        })
      }
    }
    cancel(): void {}
    reset(): void {}
    restore(): void {}
  }
  return { ...real, AgentLoop: FakeLoop }
}
