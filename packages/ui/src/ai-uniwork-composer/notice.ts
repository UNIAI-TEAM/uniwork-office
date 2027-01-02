// The Mind notice, one rule for the six editors. The words follow where the question goes: bound to
// UniWork, or not; never the path alone. A question about a UniWork document goes to the document's
// organization, so that is the one named and confirmed; any other goes to the selected one. The
// confirmation is kept for account and organization. Until account, organization and binding are
// known, Send waits, but not for good.
import { useEffect, useRef, useState } from 'react'
import { useUniworkCloudStatus } from '../use-uniwork-cloud-status'
import { useUniworkDisclosureAck, type UniworkAckKey } from './ack-store'
import type { UniworkDisclosureVariant } from './index'

/** how long Send waits for an answer that does not come */
export const UNIWORK_NOTICE_WAIT_MS = 10_000

export interface UniworkDocumentOrg {
  readonly id: string
  /** where the editor knows it */
  readonly name?: string | undefined
}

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
  /**
   * The organization of a UniWork document where the editor names it (`id: ''`: it did not).
   * Absent: the question goes to the selected one (a file on this computer, a web frame)
   */
  readonly documentOrg?: UniworkDocumentOrg | undefined
  /** the wait is over: show what is known and let the person confirm */
  readonly waitedTooLong: boolean
}

export function uniworkNotice({ status, bound, documentOrg, waitedTooLong }: UniworkNoticeFacts): {
  readonly ackKey: UniworkAckKey
  readonly variant: UniworkDisclosureVariant
  /** `null`: the organization is not the selected one and its name is not known */
  readonly orgName: string | null | undefined
  readonly waiting: boolean
  /** account, organization and binding are all known */
  readonly known: boolean
} {
  const named = status?.identityUnavailable !== true
  const account = named ? (status?.accountId?.trim() ?? '') : ''
  const selected = named ? (status?.orgId?.trim() ?? '') : ''
  // an unknown binding leaves the target unknown too
  const org = !named || bound === null ? '' : documentOrg ? documentOrg.id.trim() : selected
  const elsewhere = named && status?.signedIn === true && (org === '' || org !== selected)
  // nothing to wait for: signed out, no bridge, or a host that cannot name them
  const identityKnown =
    status === undefined ||
    (status !== null && (!named || !status.signedIn || (account !== '' && org !== '')))
  const known = identityKnown && bound !== null
  return {
    ackKey: { account, org },
    // an unknown binding claims no location
    variant: bound === false ? 'local' : 'document',
    orgName: elsewhere ? documentOrg?.name?.trim() || null : (status?.orgName ?? undefined),
    waiting: !waitedTooLong && !known,
    known,
  }
}

/** what a permission to send is given for; a field is empty while it is not known */
export interface UniworkSubject {
  readonly account: string
  readonly org: string
  readonly path: string
}

export interface UniworkNotice<S extends UniworkNoticeStatus = UniworkNoticeStatus> {
  /** the cloud status snapshot the notice was made from */
  readonly status: S | null
  readonly disclosure: {
    readonly ackKey: UniworkAckKey
    readonly variant: UniworkDisclosureVariant
    readonly orgName: string | null | undefined
    readonly waiting: boolean
  }
  readonly known: boolean
  readonly subject: UniworkSubject
  /** whom a question would be for with this status, which may not be drawn yet */
  readonly subjectOf: (status: UniworkNoticeStatus | null) => UniworkSubject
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
  const binding = useBindingAnswer(api, path)
  const bound = binding?.bound ?? null
  const documentOrg = binding?.documentOrg
  const hasBridge =
    typeof window !== 'undefined' &&
    Boolean((window as { uniworkCloudStatus?: unknown }).uniworkCloudStatus)
  const status = snapshot ?? (hasBridge ? null : undefined)
  const pending = uniworkNotice({ status, bound, documentOrg, waitedTooLong: false }).waiting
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
    documentOrg,
    waitedTooLong: gaveUpFor === subject,
  })
  const { acked } = useUniworkDisclosureAck(ackKey)
  return {
    status: snapshot,
    disclosure: { ackKey, variant, orgName, waiting },
    known,
    subject: { ...ackKey, path: subject },
    subjectOf: (next) => ({
      ...uniworkNotice({ status: next, bound, documentOrg, waitedTooLong: false }).ackKey,
      path: subject,
    }),
    blocked: waiting || !acked,
    needsAck: !waiting && !acked,
  }
}

/** what the notice asks an editor's preload about the open file */
export interface UniworkBindingApi {
  readonly capabilities?: { readonly platform?: string | undefined } | undefined
  uniworkState?(path: string): Promise<
    | {
        readonly bound: boolean
        readonly orgId?: string | null | undefined
        readonly orgName?: string | undefined
      }
    | null
    | undefined
  >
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
  return useBindingAnswer(api, path)?.bound ?? null
}

interface UniworkBinding {
  readonly bound: boolean
  readonly documentOrg?: UniworkDocumentOrg | undefined
}

const ELSEWHERE_NOT: UniworkBinding = { bound: false }
const TO_THE_SELECTED: UniworkBinding = { bound: true }

function readBinding(
  state: Awaited<ReturnType<NonNullable<UniworkBindingApi['uniworkState']>>>,
): UniworkBinding | null {
  if (typeof state?.bound !== 'boolean') return null
  if (!state.bound) return ELSEWHERE_NOT
  // a view-only source, which is no document
  if (state.orgId === null) return TO_THE_SELECTED
  return { bound: true, documentOrg: { id: state.orgId ?? '', name: state.orgName } }
}

function useBindingAnswer(
  api: UniworkBindingApi | null | undefined,
  path: string | null | undefined,
): UniworkBinding | null {
  const web = api?.capabilities?.platform === 'web'
  const askable = !web && Boolean(path) && Boolean(api?.uniworkState)
  const [answer, setAnswer] = useState<{ path: string; binding: UniworkBinding | null } | null>(
    null,
  )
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
      const take = (binding: UniworkBinding | null): void => {
        if (live && mine === latest) setAnswer({ path: path!, binding })
      }
      void Promise.resolve()
        .then(() => apiRef.current?.uniworkState?.(path!))
        .then(
          (state) => take(readBinding(state)),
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
  if (web) return TO_THE_SELECTED
  if (!askable) return ELSEWHERE_NOT
  return answer && answer.path === path ? answer.binding : null
}
