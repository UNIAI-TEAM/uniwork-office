import { useEffect, useRef } from 'react'

interface AccountStatus {
  readonly accountId?: string | null
}

interface AccountStatusBridge {
  get?(): Promise<AccountStatus | null>
  onChange?(handler: (status: AccountStatus | null) => void): () => void
}

/**
 * Runs `drop` when another account signs in while a panel stays mounted (the tab of a local file
 * outlives a sign-out): what one person typed or was answered is not for the next one to read.
 * A sign-out alone drops nothing, so the same person signing in again after an expired session
 * still has their words.
 */
export function useDropOnAccountChange(drop: () => void): void {
  const latest = useRef(drop)
  latest.current = drop
  useEffect(() => {
    const bridge = (window as unknown as { uniworkCloudStatus?: AccountStatusBridge })
      .uniworkCloudStatus
    if (!bridge) return
    let alive = true
    let owner = ''
    let pushed = false
    const see = (status: AccountStatus | null) => {
      const account = status?.accountId
      if (!alive || !account) return
      if (owner && owner !== account) latest.current()
      owner = account
    }
    const off = bridge.onChange?.((status) => {
      pushed = true
      see(status)
    })
    // a push that arrived first is newer than the answer to this read
    void bridge
      .get?.()
      .then((status) => {
        if (!pushed) see(status)
      })
      .catch(() => {})
    return () => {
      alive = false
      off?.()
    }
  }, [])
}
