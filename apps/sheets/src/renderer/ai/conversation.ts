/**
 * What was started for one conversation and answers after New chat, or after another account signed
 * in, belongs to nobody on screen. `generation` counts those changes.
 */
type Counter = { readonly current: number }

/** hands `take` the answer only if the conversation it was asked for is still the one on screen */
export async function forThisConversation<T>(
  generation: Counter,
  answer: Promise<T>,
  take: (value: T) => void,
): Promise<void> {
  const asked = generation.current
  const value = await answer
  if (generation.current === asked) take(value)
}

/**
 * A pasted picture: reading its bytes takes time too, so the conversation is the one at the paste,
 * and nothing is stored once it changed
 */
export function storePasted<T>(
  generation: Counter,
  bytes: Promise<ArrayBuffer>,
  store: (data: ArrayBuffer) => Promise<T>,
  take: (value: T) => void,
): Promise<void> {
  const asked = generation.current
  const stored = bytes.then(async (data) =>
    generation.current === asked ? { value: await store(data) } : null,
  )
  return forThisConversation(generation, stored, (answer) => {
    if (answer) take(answer.value)
  })
}

/** loads what a run needs while `lock` keeps a second run out, then runs or drops it */
export async function startRun<T>(run: {
  generation: Counter
  lock: { current: boolean }
  load: () => Promise<T>
  /** false when the skills the run was prepared with are no longer current */
  wanted: () => boolean
  go: (loaded: T | undefined) => void
  drop: () => void
}): Promise<void> {
  const asked = run.generation.current
  run.lock.current = true
  const loaded = await run.load().catch(() => undefined)
  // an older conversation's: the lock and the busy mark are the newer one's now
  if (run.generation.current !== asked) return
  run.lock.current = false
  if (run.wanted()) run.go(loaded)
  else run.drop()
}
