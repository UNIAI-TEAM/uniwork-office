// An AgentLoop that records what it is asked to run and stays busy until `finishAgentRun`, for
// `vi.mock` of @genoffice/agent-core. No imports: the mock factory loads this file while the module
// graph does.
export const agentRuns: string[] = []

/** what the run finds as its attachments, one text for each of `agentRuns` */
export const agentFiles: string[] = []

/** what the model already had of the conversation, as each run starts */
export const agentHistory: string[][] = []

interface Skill {
  executeTool(call: object): Promise<{ output?: string }> | { output?: string }
}

let finish: (() => void) | null = null
/** the answer of the turn in flight is complete */
export const finishAgentRun = (): void => finish?.()

let fail: (() => void) | null = null
/** the turn in flight ends with an error */
export const failAgentRun = (): void => fail?.()

export function fakeAgentCore(real: object): object {
  class FakeLoop {
    busy = false
    private history: string[] = []
    constructor(
      private readonly opts?: {
        skill?: Skill
        events?: { onDone?: (result: unknown) => void; onError?: (error: string) => void }
      },
    ) {}
    async run(instruction: string): Promise<void> {
      const mine = agentRuns.push(instruction) - 1
      agentFiles[mine] = ''
      agentHistory[mine] = [...this.history]
      this.history.push(instruction)
      for (const index of [0, 1])
        void Promise.resolve(
          this.opts?.skill?.executeTool({ id: 'f', name: 'read_attachment', input: { index } }),
        ).then((found) => (agentFiles[mine] += `${found?.output ?? ''}\n`))
      this.busy = true
      fail = () => {
        fail = finish = null
        this.busy = false
        this.history.pop()
        this.opts?.events?.onError?.('no answer')
      }
      finish = () => {
        fail = finish = null
        this.busy = false
        this.history.push('reply')
        this.opts?.events?.onDone?.({
          text: 'reply',
          cancelled: false,
          turnLimit: false,
          truncated: false,
        })
      }
    }
    cancel(): void {}
    reset(): void {
      this.history = []
      this.busy = false
    }
    restore(messages: Array<{ text: string }>): void {
      if (!this.busy && this.history.length === 0) this.history = messages.map((m) => m.text)
    }
  }
  return { ...real, AgentLoop: FakeLoop }
}
