// An AgentLoop that records what it is asked to run and stays busy until `finishAgentRun`, for
// `vi.mock` of @genoffice/agent-core. No imports: the mock factory loads this file while the module
// graph does.
export const agentRuns: string[] = []

/** what the run finds as its first attachment, one for each of `agentRuns` */
export const agentFiles: string[] = []

interface Skill {
  executeTool(call: object): Promise<{ output?: string }> | { output?: string }
}

let finish: (() => void) | null = null
/** the answer of the turn in flight is complete */
export const finishAgentRun = (): void => finish?.()

export function fakeAgentCore(real: object): object {
  class FakeLoop {
    busy = false
    constructor(
      private readonly opts?: {
        skill?: Skill
        events?: { onDone?: (result: unknown) => void }
      },
    ) {}
    async run(instruction: string): Promise<void> {
      const mine = agentRuns.push(instruction) - 1
      agentFiles[mine] = ''
      void Promise.resolve(
        this.opts?.skill?.executeTool({ id: 'f', name: 'read_attachment', input: { index: 0 } }),
      ).then((found) => (agentFiles[mine] = found?.output ?? ''))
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
