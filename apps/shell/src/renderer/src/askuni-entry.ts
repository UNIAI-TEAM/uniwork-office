import { useEffect, useSyncExternalStore } from 'react'
import {
  currentShortcutPlatform,
  findShortcut,
  matchShortcut,
  type ShortcutPlatform,
} from '@genoffice/shortcuts'
import { asAskUniFlags, type AskUniV2Bridge } from '../../shared/askuni-api'
import type { AccountStatus } from '../../shared/home-api'
import { hasAskUniBridge } from './AskUniPane'

/**
 * The renderer-side switches around Ask UNI: the public `ask_uni_stream` flag (which version of the
 * pane shows), the request to open Home's Ask UNI (Ctrl/Cmd+J), and the shortcut itself.
 * Everything lives in the shell renderer: no new main channel.
 */

/** the flag is read again when the window regains focus, at most this often */
export const ASKUNI_FLAGS_REFRESH_MS = 60_000

/** the table row of the shortcut (shell scope: fires only while the shell page has focus) */
const SHORTCUT_ROW = 'shell-21'

// -- flag store --------------------------------------------------------------------------------

interface FlagSnapshot {
  loaded: boolean
  enabled: boolean
  /** Mind is turned off: neither pane */
  off?: boolean
}

let flagState: FlagSnapshot = { loaded: false, enabled: false }
let flagStamp = 0
let flagInFlight: Promise<void> | null = null
/** moves when the answer on its way is no longer wanted */
let flagRound = 0
const flagListeners = new Set<() => void>()
const SETTLED_OFF: FlagSnapshot = { loaded: true, enabled: false }

function flagsCall(): AskUniV2Bridge['askUniFlags'] | undefined {
  const b = (window as unknown as { aiOffice?: Partial<AskUniV2Bridge> }).aiOffice
  return typeof b?.askUniFlags === 'function' ? b.askUniFlags.bind(b) : undefined
}

function emitFlags(): void {
  for (const l of flagListeners) l()
}

/**
 * Reads the flag from the bridge. Skipped inside the refresh window unless forced (a sign-in or a
 * workspace change); callers share one call in flight. A failed read keeps the last answer.
 */
export function refreshAskUniFlags(opts: { force?: boolean } = {}): Promise<void> {
  const call = flagsCall()
  if (!call) return Promise.resolve()
  if (flagInFlight) return flagInFlight
  const now = Date.now()
  if (!opts.force && flagState.loaded && now - flagStamp < ASKUNI_FLAGS_REFRESH_MS) {
    return Promise.resolve()
  }
  flagStamp = now
  const round = flagRound
  const run = call().then(
    (raw) => {
      if (round !== flagRound) return
      const flags = asAskUniFlags(raw)
      const next = { loaded: true, enabled: flags.streamEnabled, off: flags.mindOff === true }
      if (next.enabled !== flagState.enabled || next.off !== flagState.off || !flagState.loaded) {
        flagState = next
        emitFlags()
      }
    },
    () => {
      // keep what was known; an unanswered first read settles as off
      if (round === flagRound && !flagState.loaded) {
        flagState = { loaded: true, enabled: false }
        emitFlags()
      }
    },
  )
  const tracked: Promise<void> = run.finally(() => {
    if (flagInFlight === tracked) flagInFlight = null
  })
  flagInFlight = tracked
  return tracked
}

function flagSnapshot(): FlagSnapshot {
  // a bridge with no flags method never has an answer to wait for: the P1 pane, at once
  if (!flagsCall()) return SETTLED_OFF
  return flagState
}

function subscribeFlags(cb: () => void): () => void {
  flagListeners.add(cb)
  return () => {
    flagListeners.delete(cb)
  }
}

/** `loaded` false = the first answer is still on its way; `enabled` = show the v2 pane */
export function useAskUniStreamFlag(): FlagSnapshot {
  const snap = useSyncExternalStore(subscribeFlags, flagSnapshot, flagSnapshot)
  useEffect(() => {
    void refreshAskUniFlags()
    const onFocus = () => void refreshAskUniFlags()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])
  return snap
}

// -- open request ------------------------------------------------------------------------------

let requestSeq = 0
let pendingSeq: number | null = null
const requestListeners = new Set<() => void>()

/** ask Home to open Ask UNI; waits for the first subscriber if none is mounted yet */
export function requestAskUniOpen(): void {
  pendingSeq = ++requestSeq
  for (const l of requestListeners) l()
}

/** the request has been applied; a newer one stays */
export function consumeAskUniOpen(seq: number): void {
  if (pendingSeq !== seq) return
  pendingSeq = null
  for (const l of requestListeners) l()
}

const NO_REQUEST = null
let requestSnapshot: { seq: number } | null = NO_REQUEST
function requestSnap(): { seq: number } | null {
  if (pendingSeq === null) return (requestSnapshot = NO_REQUEST)
  if (requestSnapshot?.seq !== pendingSeq) requestSnapshot = { seq: pendingSeq }
  return requestSnapshot
}
function subscribeRequests(cb: () => void): () => void {
  requestListeners.add(cb)
  return () => {
    requestListeners.delete(cb)
  }
}

/** the open request nobody has consumed yet (null when none) */
export function useAskUniOpenRequest(): { seq: number } | null {
  return useSyncExternalStore(subscribeRequests, requestSnap, requestSnap)
}

// -- a question about a document -----------------------------------------------------------------

/** the document a page's "Hỏi Mind" asked about; held until the composer has it as its chip */
export interface AskUniAbout {
  workspaceId: string
  documentId: string
  title: string
}

let about: AskUniAbout | null = null
const aboutListeners = new Set<() => void>()

function setAbout(next: AskUniAbout | null): void {
  about = next
  for (const l of aboutListeners) l()
}

export function requestAskUniAbout(next: AskUniAbout): void {
  setAbout(next)
  requestAskUniOpen()
}

export function consumeAskUniAbout(): void {
  setAbout(null)
}

function subscribeAbout(cb: () => void): () => void {
  aboutListeners.add(cb)
  return () => {
    aboutListeners.delete(cb)
  }
}
const aboutSnap = (): AskUniAbout | null => about

export function useAskUniAbout(): AskUniAbout | null {
  return useSyncExternalStore(subscribeAbout, aboutSnap, aboutSnap)
}

// -- the account -------------------------------------------------------------------------------

/** who is signed in, as last pushed; '' = nobody, undefined = not told yet */
let account: string | undefined
let accountEpoch = 0
/** that account's organization; null = main says there is none now, undefined = none read yet */
let org: string | null | undefined
const epochListeners = new Set<() => void>()

/** undefined = the status cannot say: the list was not read, or the session is not whole */
function orgIn(status: AccountStatus): string | null | undefined {
  if (status.org) return status.org.id
  return status.state === 'signed-in' && !status.orgsError ? null : undefined
}

/**
 * The account status as main pushes it. Mind belongs to one organization of one account: when either
 * goes or another one comes, what a page asked about is dropped, and the box that may have taken it
 * starts over. A first organization only starts the box over, which had nothing to read before it.
 */
export function noteAskUniAccount(status: AccountStatus): void {
  // the profile outlives a lost connection or a locked keystore: the same person, whatever the state
  const next = status.profile?.accountId ?? (status.loggedIn ? (status.email ?? '?') : '')
  const known = account
  const another = next !== known
  if (another) {
    account = next
    org = undefined
  }
  const was = org
  const now = next ? orgIn(status) : undefined
  if (now !== undefined) org = now
  // naming somebody before anything was taken changes nobody
  const left = another
    ? known !== undefined || next === ''
    : !!was && now !== undefined && now !== was
  const arrived = !another && !was && !!now
  if (left) setAbout(null)
  if (left || arrived) {
    accountEpoch += 1
    readFlagsAnew()
  }
  if (another || left || arrived) for (const l of epochListeners) l()
}

/** the flag may differ there: the box waits for the new answer, and one still on its way is dropped */
function readFlagsAnew(): void {
  flagRound += 1
  flagInFlight = null
  flagState = { loaded: false, enabled: false }
  emitFlags()
  void refreshAskUniFlags({ force: true })
}

function accountCall(): (() => Promise<AccountStatus>) | undefined {
  const b = (window as unknown as { aiOffice?: { accountStatus?: () => Promise<AccountStatus> } })
    .aiOffice
  return typeof b?.accountStatus === 'function' ? b.accountStatus.bind(b) : undefined
}

/** after a read that failed, this long until it is asked again */
const READ_AGAIN_MS = 3000

let accountRead: Promise<void> | null = null
/** moves when the tests start over, so that a read left waiting ends */
let readRound = 0

/** a push, or else the end of `other`; with none, the time to ask again */
function pushOr(other?: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      epochListeners.delete(done)
      resolve()
    }
    const timer = other ? undefined : setTimeout(done, READ_AGAIN_MS)
    epochListeners.add(done)
    void other?.then(done)
  })
}

async function askAccount(call: () => Promise<AccountStatus>, round: number): Promise<void> {
  try {
    const status = await call()
    // a push that came meanwhile is newer than this answer
    if (status && account === undefined && round === readRound) noteAskUniAccount(status)
  } catch {
    // unread: asked again by the caller
  }
}

async function readAccount(): Promise<void> {
  const call = accountCall()
  const round = readRound
  while (call && account === undefined && round === readRound) {
    // a push settles it too, also while main is slow to answer
    await pushOr(askAccount(call, round))
    if (account === undefined) await pushOr()
  }
}

/**
 * Settles once it is known who is signed in: an answer of main, or a push. A question or a context
 * is taken only after it, so that a push naming somebody else counts as a change.
 */
export function knowAskUniAccount(): Promise<void> {
  return (accountRead ??= readAccount())
}

// a build whose main cannot be asked takes what the pushes say, as before
const accountKnown = (): boolean => account !== undefined || !accountCall()

function subscribeEpoch(cb: () => void): () => void {
  epochListeners.add(cb)
  return () => {
    epochListeners.delete(cb)
  }
}
const epochSnap = (): number => accountEpoch

/** false until main has said who is signed in */
export function useAskUniAccountKnown(): boolean {
  useEffect(() => void knowAskUniAccount(), [])
  return useSyncExternalStore(subscribeEpoch, accountKnown, accountKnown)
}

/** moves with every change of account: a key for what belongs to one */
export function useAskUniAccountEpoch(): number {
  return useSyncExternalStore(subscribeEpoch, epochSnap, epochSnap)
}

// -- shortcut ----------------------------------------------------------------------------------

/** the event is the table's Ask UNI chord on this platform (Ctrl+J / Cmd+J) */
export function isAskUniShortcut(
  event: KeyboardEvent,
  platform: ShortcutPlatform = currentShortcutPlatform(),
): boolean {
  const action = findShortcut('shell', SHORTCUT_ROW)
  return action !== undefined && matchShortcut(event, [action], platform, 'desktop') !== null
}

/**
 * Ctrl/Cmd+J opens Home's Ask UNI. A window keydown of the shell page, so it only fires
 * while the shell webContents has focus (Home, the tab strip): the editors are other webContents and
 * keep Justify. Nothing happens when the shell has no Ask UNI.
 */
export function useAskUniShortcut(platform?: ShortcutPlatform): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!hasAskUniBridge() || !isAskUniShortcut(e, platform)) return
      // a modal dialog (Settings, onboarding) owns the keys: switching Home behind it would surprise
      if (document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      // the tab strip keeps focus in the shell page: bring Home forward, then ask it to open
      void window.aiOfficeTabs?.activate('home')?.catch?.(() => undefined)
      requestAskUniOpen()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [platform])
}

/** tests start from a clean module */
export function resetAskUniEntryForTests(): void {
  about = null
  account = undefined
  accountEpoch = 0
  org = undefined
  accountRead = null
  readRound += 1
  flagState = { loaded: false, enabled: false }
  flagStamp = 0
  flagInFlight = null
  flagRound += 1
  requestSeq = 0
  pendingSeq = null
  requestSnapshot = NO_REQUEST
}
