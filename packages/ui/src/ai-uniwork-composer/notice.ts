// The Mind notice, one rule for the six editors. The words follow where the question goes: bound to
// UniWork, or not; never the path alone. The confirmation is kept for account and organization. Until
// account, organization and binding are known, Send waits, but not for good.
import { useEffect, useRef, useState } from 'react'
import { useUniworkDisclosureAck, type UniworkAckKey } from './ack-store'
import type { UniworkDisclosureVariant } from './index'

/** how long Send waits for an answer that does not come */
export const UNIWORK_NOTICE_WAIT_MS = 10_000

/** what the notice reads of the cloud status snapshot */
export interface UniworkNoticeStatus {
  readonly signedIn: boolean
  readonly accountId?: string | null | undefined
  readonly orgId?: string | null | undefined
  readonly orgName?: string | null | undefined
  readonly identityUnavailable?: boolean | undefined
}

export interface UniworkNoticeFacts {
  /** `null`: not read yet; `undefined`: nothing to read it from */
  readonly status: UniworkNoticeStatus | null | undefined
  /** is the open file a UniWork document; `null`: not answered yet */
  readonly bound: boolean | null
  /** the wait is over: show what is known and let the person confirm */
  readonly waitedTooLong: boolean
}

export function uniworkNotice({ status, bound, waitedTooLong }: UniworkNoticeFacts): {
  readonly ackKey: UniworkAckKey
  readonly variant: UniworkDisclosureVariant
  readonly orgName: string | undefined
  readonly waiting: boolean
} {
  const named = status?.identityUnavailable !== true
  const account = named ? (status?.accountId?.trim() ?? '') : ''
  // nothing to wait for: signed out, no bridge, or a host that cannot name them
  const identityKnown =
    status === undefined || (status !== null && (!named || !status.signedIn || account !== ''))
  return {
    ackKey: { account, org: named ? (status?.orgId?.trim() ?? '') : '' },
    // an unknown binding claims no location
    variant: bound === false ? 'local' : 'document',
    orgName: status?.orgName ?? undefined,
    waiting: !waitedTooLong && (!identityKnown || bound === null),
  }
}

/** the panel's disclosure, and whether Send is held */
export function useUniworkNotice(
  snapshot: UniworkNoticeStatus | null,
  bound: boolean | null,
): {
  readonly disclosure: {
    readonly ackKey: UniworkAckKey
    readonly variant: UniworkDisclosureVariant
    readonly orgName: string | undefined
    readonly waiting: boolean
  }
  /** Send is held: still waiting, or not confirmed */
  readonly blocked: boolean
  /** there is a card to confirm */
  readonly needsAck: boolean
} {
  const hasBridge =
    typeof window !== 'undefined' &&
    Boolean((window as { uniworkCloudStatus?: unknown }).uniworkCloudStatus)
  const status = snapshot ?? (hasBridge ? null : undefined)
  const pending = uniworkNotice({ status, bound, waitedTooLong: false }).waiting
  const [gaveUp, setGaveUp] = useState(false)
  useEffect(() => {
    if (!pending) {
      setGaveUp(false)
      return undefined
    }
    const timer = setTimeout(() => setGaveUp(true), UNIWORK_NOTICE_WAIT_MS)
    return () => clearTimeout(timer)
  }, [pending])
  const disclosure = uniworkNotice({ status, bound, waitedTooLong: gaveUp })
  const { acked } = useUniworkDisclosureAck(disclosure.ackKey)
  return {
    disclosure,
    blocked: disclosure.waiting || !acked,
    needsAck: !disclosure.waiting && !acked,
  }
}

/** what the notice asks an editor's preload about the open file */
export interface UniworkBindingApi {
  readonly capabilities?: { readonly platform?: string | undefined } | undefined
  uniworkState?(path: string): Promise<{ readonly bound: boolean } | null | undefined>
  onUniworkStateChanged?(cb: (path: string) => void): (() => void) | void
}

/**
 * Is the open file a UniWork document (`null`: not answered yet). A web frame is one, although its
 * adapter answers otherwise (see `uniworkBoundForAi`). It is asked again for another `path` and on
 * every state ping, keeping the last answer meanwhile; a file with no path is not one, and neither
 * is a file with no way to ask. A read that fails leaves it unknown.
 */
export function useUniworkBinding(
  api: UniworkBindingApi | null | undefined,
  path: string | null | undefined,
): boolean | null {
  const web = api?.capabilities?.platform === 'web'
  const askable = !web && Boolean(path) && Boolean(api?.uniworkState)
  const [answer, setAnswer] = useState<boolean | null>(null)
  const apiRef = useRef(api)
  apiRef.current = api
  useEffect(() => {
    if (!askable) {
      // forgotten: the next file is unknown until it has answered
      setAnswer(null)
      return undefined
    }
    let live = true
    let latest = 0
    const ask = (): void => {
      const mine = ++latest
      const take = (bound: boolean | null): void => {
        if (live && mine === latest) setAnswer(bound)
      }
      void Promise.resolve()
        .then(() => apiRef.current?.uniworkState?.(path!))
        .then(
          (state) => take(state?.bound === true),
          () => take(null),
        )
    }
    ask()
    const off = apiRef.current?.onUniworkStateChanged?.(ask)
    return () => {
      live = false
      if (typeof off === 'function') off()
    }
  }, [askable, path])
  if (web) return true
  return askable ? answer : false
}
