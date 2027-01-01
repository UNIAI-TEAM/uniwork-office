// The Mind notice, one rule for the six editors. The words follow where the question goes: bound to
// UniWork, or not; never the path alone. The confirmation is kept for account and organization. Until
// account, organization and binding are known, Send waits, but not for good.
import { useEffect, useRef, useState } from 'react'
import { useUniworkCloudStatus } from '../use-uniwork-cloud-status'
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
  /** the account was read and belongs to no organization (never just "not read yet") */
  readonly noOrganization?: boolean | undefined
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
  /** account, organization and binding are all known */
  readonly known: boolean
} {
  const named = status?.identityUnavailable !== true
  const account = named ? (status?.accountId?.trim() ?? '') : ''
  // `local-org` only for an account known to have no organization
  const org = named
    ? status?.orgId?.trim() || (account && status?.noOrganization ? 'local-org' : '')
    : ''
  // nothing to wait for: signed out, no bridge, or a host that cannot name them
  const identityKnown =
    status === undefined ||
    (status !== null && (!named || !status.signedIn || (account !== '' && org !== '')))
  const known = identityKnown && bound !== null
  return {
    ackKey: { account, org },
    // an unknown binding claims no location
    variant: bound === false ? 'local' : 'document',
    orgName: status?.orgName ?? undefined,
    waiting: !waitedTooLong && !known,
    known,
  }
}

/** who the panel answers for; a field is absent while it is not known */
export interface UniworkIdentity {
  readonly signedIn: boolean | undefined
  readonly account: string | undefined
  readonly org: string | undefined
}

export interface UniworkNotice<S extends UniworkNoticeStatus = UniworkNoticeStatus> {
  /** the cloud status snapshot the notice was made from */
  readonly status: S | null
  readonly disclosure: {
    readonly ackKey: UniworkAckKey
    readonly variant: UniworkDisclosureVariant
    readonly orgName: string | undefined
    readonly waiting: boolean
  }
  readonly known: boolean
  readonly who: UniworkIdentity
  /** Send is held: still waiting, or not confirmed */
  readonly blocked: boolean
  /** there is a card to confirm */
  readonly needsAck: boolean
}

/**
 * The panel's notice for the file at `path` (`null`: none yet), and whether Send is held. Each
 * path waits its own time for what is not known. The status is pulled again when `refresh` changes.
 */
export function useUniworkNotice<S extends UniworkNoticeStatus = UniworkNoticeStatus>(
  api: UniworkBindingApi | null | undefined,
  path: string | null | undefined,
  refresh?: unknown,
): UniworkNotice<S> {
  const snapshot = useUniworkCloudStatus<S>(refresh)
  const bound = useUniworkBinding(api, path)
  const hasBridge =
    typeof window !== 'undefined' &&
    Boolean((window as { uniworkCloudStatus?: unknown }).uniworkCloudStatus)
  const status = snapshot ?? (hasBridge ? null : undefined)
  const pending = uniworkNotice({ status, bound, waitedTooLong: false }).waiting
  const subject = path ?? ''
  const [gaveUpFor, setGaveUpFor] = useState<string | null>(null)
  useEffect(() => {
    setGaveUpFor(null)
    if (!pending) return undefined
    const timer = setTimeout(() => setGaveUpFor(subject), UNIWORK_NOTICE_WAIT_MS)
    return () => clearTimeout(timer)
  }, [pending, subject])
  const { ackKey, variant, orgName, waiting, known } = uniworkNotice({
    status,
    bound,
    waitedTooLong: gaveUpFor === subject,
  })
  const { acked } = useUniworkDisclosureAck(ackKey)
  return {
    status: snapshot,
    disclosure: { ackKey, variant, orgName, waiting },
    known,
    who: {
      signedIn: status?.signedIn,
      account: ackKey.account || undefined,
      org: ackKey.org || undefined,
    },
    blocked: waiting || !acked,
    needsAck: !waiting && !acked,
  }
}

/** what the notice asks an editor's preload about the open file */
export interface UniworkBindingApi {
  readonly capabilities?: { readonly platform?: string | undefined } | undefined
  uniworkState?(path: string): Promise<{ readonly bound: boolean } | null | undefined>
  onUniworkStateChanged?(cb: (path: string) => void): (() => void) | void
}

/**
 * Is the open file a UniWork document (`null`: not known). A web frame is one, although its
 * adapter answers otherwise (see `uniworkBoundForAi`). An answer belongs to the path it was asked
 * for: another `path` is unknown at once, and a state ping asks again, keeping the last answer
 * meanwhile. A file with no path is not one, and neither is a file with no way to ask. A read that
 * fails, or answers nothing, leaves it unknown.
 */
export function useUniworkBinding(
  api: UniworkBindingApi | null | undefined,
  path: string | null | undefined,
): boolean | null {
  const web = api?.capabilities?.platform === 'web'
  const askable = !web && Boolean(path) && Boolean(api?.uniworkState)
  const [answer, setAnswer] = useState<{ path: string; bound: boolean | null } | null>(null)
  // forgotten in this very render: going back to a path asks again
  if (answer && answer.path !== path) setAnswer(null)
  const apiRef = useRef(api)
  apiRef.current = api
  useEffect(() => {
    if (!askable) return undefined
    let live = true
    let latest = 0
    const ask = (): void => {
      const mine = ++latest
      const take = (bound: boolean | null): void => {
        if (live && mine === latest) setAnswer({ path: path!, bound })
      }
      void Promise.resolve()
        .then(() => apiRef.current?.uniworkState?.(path!))
        .then(
          (state) => take(typeof state?.bound === 'boolean' ? state.bound : null),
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
  if (!askable) return false
  return answer && answer.path === path ? answer.bound : null
}
