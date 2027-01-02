import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import './askuni.css'
import { mindText } from '@genoffice/ui'
import { useI18n } from './locale'
import { AskUniPane } from './AskUniPane'
import { AskUniPanel } from './askuni-v2/AskUniPanel'
import {
  consumeAskUniAbout,
  refreshAskUniFlags,
  useAskUniAbout,
  useAskUniAccountEpoch,
  useAskUniAccountKnown,
  useAskUniStreamFlag,
} from './askuni-entry'
import type { AskUniBridge, AskUniContext } from '../../shared/askuni-api'

type ContextState =
  { status: 'loading' } | { status: 'failed' } | { status: 'ready'; ctx: AskUniContext }

function contextCall(): AskUniBridge['uniworkAskUniContext'] | undefined {
  const b = window.aiOffice as unknown as Partial<AskUniBridge>
  return typeof b.uniworkAskUniContext === 'function' ? b.uniworkAskUniContext.bind(b) : undefined
}

/**
 * The v2 side of the host: the same gate the P1 pane has (signed in, a workspace, a context that
 * loaded) in front of the panel, with the P1 states and wording. A sign-in done elsewhere is picked up
 * when the pane comes back into view.
 */
function AskUniV2Gate({
  visible,
  userName,
  below,
}: {
  visible: boolean
  userName?: string
  below?: ReactNode
}): ReactElement {
  const { t } = useI18n()
  const [context, setContext] = useState<ContextState>({ status: 'loading' })
  const [pickedWorkspace, setPickedWorkspace] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    const call = contextCall()
    if (!call) {
      setContext({ status: 'failed' })
      return
    }
    call().then(
      (ctx) => {
        if (alive) setContext({ status: 'ready', ctx })
      },
      () => {
        if (alive) setContext({ status: 'failed' })
      },
    )
    return () => {
      alive = false
    }
  }, [reloadKey])

  const reload = useCallback(() => {
    setContext({ status: 'loading' })
    setReloadKey((k) => k + 1)
  }, [])

  const ctx = context.status === 'ready' ? context.ctx : null
  const needsReloadRef = useRef(false)
  needsReloadRef.current = context.status === 'failed' || (ctx !== null && !ctx.signedIn)
  const wasVisibleRef = useRef(visible)
  useEffect(() => {
    if (visible && !wasVisibleRef.current && needsReloadRef.current) reload()
    wasVisibleRef.current = visible
  }, [visible, reload])

  // a new sign-in or workspace may switch the flag: read it again now, not in a minute
  const identity = ctx ? `${ctx.signedIn}:${ctx.currentWorkspaceId ?? ''}` : null
  const lastIdentity = useRef<string | null>(null)
  useEffect(() => {
    if (identity === null) return
    if (lastIdentity.current !== null && lastIdentity.current !== identity) {
      void refreshAskUniFlags({ force: true })
    }
    lastIdentity.current = identity
  }, [identity])

  const workspaces = ctx?.workspaces ?? []
  const workspaceId =
    workspaces.find((w) => w.id === pickedWorkspace)?.id ??
    workspaces.find((w) => w.id === ctx?.currentWorkspaceId)?.id ??
    workspaces[0]?.id ??
    null

  // the document a page asked about: Mind moves to its workspace, then takes it as the chip
  const about = useAskUniAbout()
  const reachable = !!about && workspaces.some((w) => w.id === about.workspaceId)
  // asked from a page of a workspace this account is not in: it is said, and no chip is taken
  const [refused, setRefused] = useState(false)
  // each refusal is told to the box: the page it still names goes, as when another one is taken
  const [refusals, setRefusals] = useState(0)
  const listed = workspaces.length > 0
  useEffect(() => {
    // a context with no workspace at all says nothing about the page: it waits for the next one
    if (!about || !ctx || !listed) return
    setRefused(!reachable)
    if (reachable) setPickedWorkspace(about.workspaceId)
    else {
      setRefusals((n) => n + 1)
      consumeAskUniAbout()
    }
  }, [about, ctx, listed, reachable])
  const pendingFocus = useMemo(
    () =>
      about && about.workspaceId === workspaceId
        ? { kind: 'document' as const, id: about.documentId, label: about.title }
        : undefined,
    [about, workspaceId],
  )

  if (ctx && ctx.signedIn && workspaceId) {
    return (
      <AskUniPanel
        pendingFocus={pendingFocus}
        onPendingFocusConsumed={consumeAskUniAbout}
        notice={refused ? t('askUniErrForbidden') : undefined}
        refusedSeq={refusals}
        onNoticeDone={() => setRefused(false)}
        workspaceId={workspaceId}
        workspaces={workspaces}
        onWorkspaceChange={(id) => {
          setRefused(false)
          setPickedWorkspace(id)
        }}
        visible={visible}
        userName={userName}
        below={below}
      />
    )
  }
  let note: ReactElement
  if (context.status === 'loading') {
    note = <p className="askuni-note">{t('askUniLoading')}</p>
  } else if (context.status === 'failed') {
    note = (
      <div className="askuni-failed">
        <p className="askuni-note">{t('askUniErrDefault')}</p>
        <button type="button" className="new-chat-ghost-btn" onClick={reload}>
          {t('setRetry')}
        </button>
      </div>
    )
  } else if (!ctx?.signedIn) {
    note = <p className="askuni-note">{t('askUniSignedOut')}</p>
  } else {
    note = <p className="askuni-note">{t('askUniNoWorkspace')}</p>
  }
  return (
    <>
      <section className="askuni-pane" aria-label={t('askUniTitle')} hidden={!visible}>
        {note}
      </section>
      {below}
    </>
  )
}

/** how long a requested caret waits for the composer to appear */
const FOCUS_WAIT_MS = 2000

/**
 * What the Home chat pane mounts (contract D3): the v2 panel when the public
 * `ask_uni_stream` flag is on, the P1 pane exactly as before when it is off or the bridge has no
 * flags. While the first flag answer is on its way neither shows, so the pane never flashes.
 * `focusToken` changing puts the caret in the composer of whichever pane shows (Ctrl/Cmd+J).
 * `below` goes under the v2 panel's opening box; the other states show it after themselves.
 */
export function AskUniHost({
  visible = true,
  focusToken,
  userName,
  below,
}: {
  visible?: boolean
  focusToken?: number
  userName?: string
  below?: ReactNode
}): ReactElement {
  const { t, lang } = useI18n()
  const flag = useAskUniStreamFlag()
  const accountEpoch = useAskUniAccountEpoch()
  const accountKnown = useAskUniAccountKnown()
  const rootRef = useRef<HTMLDivElement>(null)
  const seenToken = useRef(0)
  const wantFocus = useRef((focusToken ?? 0) > 0)

  useEffect(() => {
    if ((focusToken ?? 0) !== seenToken.current) {
      seenToken.current = focusToken ?? 0
      wantFocus.current = seenToken.current > 0
    }
  }, [focusToken])

  // the composer may only appear later (flag answer, then the context), inside a child that
  // re-renders on its own: so besides trying now, watch the subtree until the caret has landed
  useEffect(() => {
    const root = rootRef.current
    if (!root || !visible || !wantFocus.current) return
    const tryFocus = (): boolean => {
      // the composer itself: a feedback note field earlier in the DOM must not win
      const box = root.querySelector<HTMLTextAreaElement>(
        '[data-slot="askuni-composer"] textarea:not(:disabled)',
      )
      if (!box) return false
      box.focus()
      wantFocus.current = false
      return true
    }
    if (tryFocus()) return
    const observer = new MutationObserver(() => {
      if (tryFocus()) observer.disconnect()
    })
    observer.observe(root, { childList: true, subtree: true })
    // give up after a moment: a sign-in that finishes much later must not steal the caret
    const giveUp = setTimeout(() => {
      wantFocus.current = false
      observer.disconnect()
    }, FOCUS_WAIT_MS)
    return () => {
      clearTimeout(giveUp)
      observer.disconnect()
    }
  }, [focusToken, visible, flag.loaded, flag.enabled, accountKnown])

  let body: ReactElement
  if (!flag.loaded || (flag.enabled && !accountKnown)) {
    body = (
      <>
        <section className="askuni-pane" aria-label={t('askUniTitle')} hidden={!visible}>
          <p className="askuni-note">{t('askUniLoading')}</p>
        </section>
        {below}
      </>
    )
  } else if (flag.enabled) {
    // one gate per account: nothing the box took for one person is shown to the next
    body = <AskUniV2Gate key={accountEpoch} visible={visible} userName={userName} below={below} />
  } else if (flag.off) {
    body = (
      <>
        <section className="askuni-pane" aria-label={t('askUniTitle')} hidden={!visible}>
          <p className="askuni-note">{mindText(lang, 'offTitle')}</p>
        </section>
        {below}
      </>
    )
  } else {
    body = (
      <>
        <AskUniPane visible={visible} />
        {below}
      </>
    )
  }
  return (
    <div ref={rootRef} style={{ display: 'contents' }}>
      {body}
    </div>
  )
}
