import { useEffect, useRef, type RefObject } from 'react'
import type { UniworkNotice, UniworkNoticeStatus } from './ai-uniwork-composer/notice'
import type { UniworkPermit, UniworkSendGate } from './ai-uniwork-composer/send-gate'

/** a send between Send and the start of its run */
export interface PendingSend {
  /** it ends without a run: stopped, or `failure` */
  readonly end: (failure?: string) => void
  /** whether the panel still shows whom and what it was sent for */
  readonly permit: () => UniworkPermit
  /** makes it a saved question of its conversation; none where it waits somewhere else */
  readonly keep?: () => void
}

interface StatusPushes {
  onChange?(handler: (status: UniworkNoticeStatus | null) => void): (() => void) | void
}

/**
 * A panel that goes while a send is prepared leaves the question in its conversation, so that the
 * words are there when the panel is back. Nothing is left for anybody but whom it was sent for:
 * another account, another organization or a sign-out can take the panel away before it is drawn
 * again, so the gate is told the last one that was pushed before its permit is asked.
 */
export function useSendLeftBehind(
  sendRef: RefObject<PendingSend | null>,
  gate: Pick<UniworkSendGate, 'setPanelBlocked'>,
  notice: Pick<UniworkNotice, 'status' | 'blocked' | 'subjectOf'>,
): void {
  const mounted = useRef(false)
  const drawn = useRef(notice)
  drawn.current = notice
  /** pushed, and not drawn yet */
  const pushed = useRef<UniworkNoticeStatus | null | undefined>(undefined)
  const pushes = useRef(0)
  const seen = pushes.current
  useEffect(() => {
    // another push can come between a drawing and its effect: that one is not drawn yet
    if (pushes.current === seen) pushed.current = undefined
  }, [notice.status])
  useEffect(() => {
    const bridge = (window as unknown as { uniworkCloudStatus?: StatusPushes }).uniworkCloudStatus
    const off = bridge?.onChange?.((status) => {
      pushes.current++
      pushed.current = status
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const send = sendRef.current
      if (!send) return
      const { blocked, subjectOf } = drawn.current
      if (pushed.current !== undefined) gate.setPanelBlocked(blocked, subjectOf(pushed.current))
      // StrictMode ends and starts every effect in one go: after it the panel is still there
      queueMicrotask(() => {
        if (mounted.current || sendRef.current !== send) return
        sendRef.current = null
        if (send.permit() === 'same') send.keep?.()
      })
    }
  }, [sendRef, gate])
}
