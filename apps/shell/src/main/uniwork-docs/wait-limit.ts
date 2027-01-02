/** How long an account switch waits for the store, and for an upload, of the account that left. */
export const SWITCH_WAIT_MS = 10_000

export interface WaitLimit {
  /** all the time there was has been waited */
  readonly passed: boolean
  /** What `work` gives, or undefined when the limit passes first. `work` is not stopped. */
  within<T>(work: Promise<T>): Promise<T | undefined>
}

/** One limit for a row of waits, by the time spent in them; null waits however long it takes. */
export function waitLimit(ms: number | null): WaitLimit {
  let left = ms ?? 0
  return {
    get passed() {
      return ms !== null && left <= 0
    },
    async within(work) {
      if (ms === null) return work
      const since = performance.now()
      let timer: ReturnType<typeof setTimeout> | undefined
      const over = new Promise<'over'>((resolve) => {
        timer = setTimeout(() => resolve('over'), left)
      })
      try {
        const first = await Promise.race([work.then((value) => ({ value })), over])
        if (first !== 'over') {
          left = Math.max(1, left - (performance.now() - since))
          return first.value
        }
        left = 0
        return undefined
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
