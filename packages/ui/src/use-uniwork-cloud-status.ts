import { useEffect, useState } from 'react'

interface CloudStatusSource<T> {
  get?(): Promise<T | null>
  onChange?(handler: (status: T | null) => void): (() => void) | void
}

/**
 * window.uniworkCloudStatus as a panel reads it: the pull and the pushes, in one place. A pull
 * answered after a push is older than what the panel already shows (another account, a sign-out)
 * and is dropped. `null` until the first of the two, and without a bridge. It is pulled again when
 * `refresh` changes.
 */
export function useUniworkCloudStatus<T>(refresh?: unknown): T | null {
  const [status, setStatus] = useState<T | null>(null)
  useEffect(() => {
    const bridge = (window as unknown as { uniworkCloudStatus?: CloudStatusSource<T> })
      .uniworkCloudStatus
    if (!bridge) return undefined
    let live = true
    let pushed = false
    const off = bridge.onChange?.((next) => {
      pushed = true
      if (live) setStatus(() => next)
    })
    void bridge
      .get?.()
      .then((next) => {
        if (live && !pushed) setStatus(() => next)
      })
      .catch(() => {})
    return () => {
      live = false
      if (typeof off === 'function') off()
    }
  }, [refresh])
  return status
}
