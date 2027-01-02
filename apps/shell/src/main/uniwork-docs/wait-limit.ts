/** How long an account switch waits for everything of the account that left, all in all. */
export const SWITCH_WAIT_MS = 10_000

export interface WaitLimit {
  /**
   * What `work` gives, or undefined when it takes too long. `work` is not stopped. It may
   * use one of `parts` equal parts of the time that is left, so that what comes after it
   * has some too.
   */
  within<T>(work: Promise<T>, parts?: number): Promise<T | undefined>
  /** no time is left: what need not be done is not begun any more */
  over(): boolean
}

/** One deadline, counted from now, for all that is waited for; null waits however long it takes. */
export function waitLimit(ms: number | null): WaitLimit {
  const end = performance.now() + (ms ?? 0)
  return {
    over: () => ms !== null && performance.now() >= end,
    async within(work, parts = 1) {
      if (ms === null) return work
      let timer: ReturnType<typeof setTimeout> | undefined
      const over = new Promise<undefined>((resolve) => {
        const left = Math.max(0, end - performance.now())
        timer = setTimeout(() => resolve(undefined), left / parts)
      })
      try {
        return await Promise.race([work, over])
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
