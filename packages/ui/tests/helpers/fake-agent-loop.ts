// An AgentLoop that records what it is asked to run and stays busy, for `vi.mock` of
// @genoffice/agent-core. No imports: the mock factory loads this file while the module graph does.
export const agentRuns: string[] = []

export function fakeAgentCore(real: object): object {
  class FakeLoop {
    busy = false
    async run(instruction: string): Promise<void> {
      agentRuns.push(instruction)
      this.busy = true
    }
    cancel(): void {}
    reset(): void {}
    restore(): void {}
  }
  return { ...real, AgentLoop: FakeLoop }
}
