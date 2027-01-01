import { useEffect, useRef, useState } from 'react'
import type { AccountStatus } from '../../shared/home-api'
import { useI18n } from './locale'
import type { StringKey } from './locale'
import {
  displayNameOf,
  errorKeyFor,
  initialsOf,
  needsSignIn,
  showsProfile,
  useAccount,
  type AccountView,
} from './account-model'
import type { SettingsModal, SettingsSectionId, SettingsTarget } from './SettingsModal'
// the dialog's styles stay in the home bundle: other screens use some of its classes, and
// their cascade order against home.css must not depend on whether Settings was ever opened
import './sync-center.css'
import './settings.css'
import { orgChoiceOf } from './uniwork-docs-model'
import { whenNoForeignModal } from './modal-guard'

/** sidebar sub-line for the states that need attention */
const STATE_SUB: Partial<Record<AccountView, StringKey>> = {
  'session-expired': 'acctExpiredShort',
  'session-revoked': 'acctRevokedShort',
  'server-unreachable': 'acctUnreachableTitle',
  'wrong-deployment': 'acctWrongServerShort',
  'not-configured': 'acctNotConfiguredShort',
  'keyring-unavailable': 'acctKeyringShort',
  'keystore-locked': 'uwBadgeKeystore',
}

const WARN_STATES: ReadonlySet<AccountView> = new Set([
  'session-expired',
  'session-revoked',
  'server-unreachable',
  'wrong-deployment',
  'keyring-unavailable',
  'keystore-locked',
])

function Spinner() {
  return (
    <svg className="account-spinner" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r="6"
        stroke="currentColor"
        strokeWidth="1.8"
        fill="none"
        strokeDasharray="26"
        strokeDashoffset="18"
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * The Settings dialog, loaded on its first open. Not React.lazy: a chunk that fails
 * to load would then unmount the whole home screen and stay rejected for good.
 */
function useSettingsModal(open: boolean, onFail: () => void) {
  const [Modal, setModal] = useState<typeof SettingsModal | null>(null)
  const [failed, setFailed] = useState(false)
  const onFailRef = useRef(onFail)
  onFailRef.current = onFail
  useEffect(() => {
    if (!open || Modal) return undefined
    let alive = true
    setFailed(false)
    import('./SettingsModal').then(
      (m) => {
        if (alive) setModal(() => m.SettingsModal)
      },
      (err: unknown) => {
        console.error('[home] Settings did not load', err)
        if (!alive) return
        setFailed(true)
        onFailRef.current()
      },
    )
    return () => {
      alive = false
    }
  }, [open, Modal])
  return { Modal, failed }
}

/**
 * Sidebar UniWork account entry (bottom-left). Signed out / expired / revoked:
 * a click starts the browser sign-in. Every other state opens Settings →
 * Account, where the details and actions for that state live. Owns the
 * Settings modal so the account controller is shared by both.
 */
export function AccountEntry({
  onStatusChange,
  settingsOpen,
  settingsSection,
  onOpenSettings,
  onCloseSettings,
  skillUpdate,
  onSkillUpdateDue,
  target,
}: {
  onStatusChange?: (status: AccountStatus | null) => void
  settingsOpen: boolean
  settingsSection: SettingsSectionId
  onOpenSettings: (section?: SettingsSectionId) => void
  onCloseSettings: () => void
  skillUpdate: boolean
  onSkillUpdateDue: (due: boolean) => void
  /** open on this section instead of the account page */
  target?: SettingsTarget | null
}) {
  const { t } = useI18n()
  const account = useAccount({ ownsSignOutPrompt: true })
  const { status, view, error } = account
  const settings = useSettingsModal(settingsOpen, () => {
    onCloseSettings()
    // only Settings can show the prompt: main must not wait for an answer nobody can give
    if (account.signOutPrompt) account.cancelSignOut?.()
  })

  useEffect(() => {
    onStatusChange?.(status)
  }, [status, onStatusChange])

  const withProfile = showsProfile(view, status)
  // signed in to several organizations and none chosen yet, or a main-initiated
  // sign-out prompt needs an answer: bring up Settings › Account
  const choiceNeeded = withProfile && orgChoiceOf(status).needed
  const hasPrompt = Boolean(account.signOutPrompt)
  const hasNotice = Boolean(account.signOutNotice)
  const settingsOpenRef = useRef(settingsOpen)
  const openSettingsRef = useRef(onOpenSettings)
  settingsOpenRef.current = settingsOpen
  openSettingsRef.current = onOpenSettings
  useEffect(() => {
    if (!(choiceNeeded || hasPrompt || hasNotice) || settingsOpen) return undefined
    // another aria-modal dialog (an S5 conflict) may be up: wait for it to
    // close instead of opening Settings, and its focus, behind it
    return whenNoForeignModal(() => {
      if (!settingsOpenRef.current) openSettingsRef.current('account')
    })
    // reacts to the step appearing only, not to Settings being closed again; a
    // notice left queued when its prompt closes counts as appearing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choiceNeeded, hasPrompt, hasNotice])

  const email = status?.profile?.email || status?.email || ''
  const name = withProfile || view === 'wrong-deployment' ? displayNameOf(status) : ''
  const signInFirst = needsSignIn(view)

  let label: string
  if (view === 'signing-in') label = t('acctSigningIn')
  else if (view === 'signed-out') label = t('acctSignIn')
  else if (signInFirst) label = t('acctSignInAgain')
  else label = name || t('acctTitle')

  let sub: string | null = null
  const stateSub = STATE_SUB[view]
  if (settings.failed) sub = t('inboxError')
  else if (stateSub) sub = t(stateSub)
  else if (withProfile) {
    // the plan fits the sidebar width; the organization is in the tooltip
    sub = status?.entitlements?.planName || status?.org?.name || null
  } else if (view === 'signed-out' && error && error !== 'cancelled') {
    sub = t(errorKeyFor(error, view))
  } else if (account.callbackNotice) {
    sub = t('acctCallbackMismatch')
  }
  const warn =
    settings.failed ||
    WARN_STATES.has(view) ||
    (view === 'signed-out' && sub !== null) ||
    account.callbackNotice

  const tip =
    view === 'signing-in'
      ? t('acctSigningInHint')
      : signInFirst
        ? t('acctSignInUniwork')
        : withProfile
          ? [
              t('acctSignedInAs', { name: email || name }),
              [status?.org?.name, status?.entitlements?.planName].filter(Boolean).join(' · '),
            ]
              .filter(Boolean)
              .join('\n')
          : t('acctOpenSettings')

  const handleClick = () => {
    if (signInFirst) {
      account.signIn()
      return
    }
    account.refresh()
    onOpenSettings('account')
  }

  return (
    <div className="account-entry">
      {settingsOpen && settings.Modal && (
        <settings.Modal
          account={account}
          onClose={onCloseSettings}
          skillUpdateDue={skillUpdate}
          onSkillUpdateDue={onSkillUpdateDue}
          initialSection={settingsSection}
          target={target}
        />
      )}
      <button
        type="button"
        className="account-btn"
        data-state={view}
        onClick={handleClick}
        aria-haspopup={signInFirst ? undefined : 'dialog'}
        aria-expanded={signInFirst ? undefined : settingsOpen}
        data-tip={tip}
      >
        <span
          className={`account-avatar${withProfile ? ' logged-in' : ''}${view === 'signing-in' ? ' waiting' : ''}`}
          aria-hidden="true"
        >
          {view === 'signing-in' ? (
            <Spinner />
          ) : withProfile ? (
            initialsOf(status?.profile, email)
          ) : (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="5.4" r="2.7" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M2.9 13.6a5.2 5.2 0 0 1 10.2 0"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          )}
          {warn && <span className="account-state-dot" />}
        </span>
        <span className="account-text">
          <span className="account-name">{label}</span>
          {sub && (
            <span
              className={`account-sub${withProfile && !stateSub && !settings.failed ? '' : ' wrap'}${warn ? ' warn' : ''}${view === 'refreshing' ? ' refreshing' : ''}`}
            >
              {sub}
            </span>
          )}
        </span>
      </button>
    </div>
  )
}
