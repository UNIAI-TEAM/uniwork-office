import { useEffect, useRef, type RefObject } from 'react'
import type { UniworkPermit } from './ai-uniwork-composer/send-gate'
import { useDropOnAccountChange } from './use-drop-on-account-change'

/** a send between Send and the start of its run */
export interface PendingSend {
  /** it ends without a run: stopped, or `failure` */
  readonly end: (failure?: string) => void
  /** whether the panel still shows whom and what it was sent for */
  readonly permit: () => UniworkPermit
  /** makes it a saved question of its conversation; none where it waits somewhere else */
  readonly keep?: () => void
}

/**
 * A panel that goes while a send is prepared leaves the question in its conversation, so that the
 * words are there when the panel is back. Nothing is left for anybody but the person who sent it:
 * another account takes the panel away before it can be drawn again, and until then its permit
 * still compares with the account before, so this listens for that account itself.
 */
export function useSendLeftBehind(sendRef: RefObject<PendingSend | null>): void {
  const mounted = useRef(false)
  const notKept = useRef<PendingSend | null>(null)
  useDropOnAccountChange(() => {
    notKept.current = sendRef.current
  })
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const send = sendRef.current
      if (!send) return
      // StrictMode ends and starts every effect in one go: after it the panel is still there
      queueMicrotask(() => {
        if (mounted.current || sendRef.current !== send) return
        sendRef.current = null
        if (notKept.current !== send && send.permit() === 'same') send.keep?.()
      })
    }
  }, [sendRef])
}
