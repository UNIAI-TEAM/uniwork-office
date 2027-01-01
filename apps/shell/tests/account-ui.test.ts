/**
 * @vitest-environment jsdom
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AccountErrorCode,
  AccountLoginEvent,
  AccountSetServerResult,
  AccountState,
  AccountStatus,
  HomeApi,
} from '../src/shared/home-api'
import { AccountEntry } from '../src/renderer/src/AccountEntry'
import { ACCOUNT_ERROR_KEYS, CALLBACK_NOTICE_MS } from '../src/renderer/src/account-model'
import { LocaleProvider } from '../src/renderer/src/locale'
import type { Lang } from '../src/renderer/src/locale'
import type { SettingsSectionId } from '../src/renderer/src/SettingsModal'
import { accountStrings } from '../src/renderer/src/i18n/strings-account'
import { syncStrings } from '../src/renderer/src/i18n/strings-sync'
import { uniworkDocumentStrings } from '../src/renderer/src/i18n/strings-uniwork-documents'

const actEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const en = accountStrings.en
const vi_ = accountStrings.vi
// keystore-locked reuses the sync shard's keychain-locked copy
const sync = syncStrings.en
const syncVi = syncStrings.vi

const PROFILE = { accountId: 'acc-1', email: 'lan.nguyen@example.com', displayName: 'Lan Nguyen' }
const ORGS = [
  { id: 'org-1', name: 'Acme School', slug: 'acme', role: 'owner' },
  { id: 'org-2', name: 'Beta Clinic', slug: 'beta', role: 'member' },
]
const ENTITLEMENTS = {
  orgId: 'org-1',
  planCode: 'pro',
  planName: 'Pro',
  status: 'active',
  features: [],
  fetchedAt: 1,
}

function statusFor(state: AccountState, extra: Partial<AccountStatus> = {}): AccountStatus {
  const withProfile =
    state === 'signed-in' || state === 'refreshing' || state === 'server-unreachable'
  return {
    loggedIn: state === 'signed-in' || state === 'refreshing',
    state,
    serverOrigin: 'uniwork.example',
    ...(withProfile
      ? {
          email: PROFILE.email,
          profile: PROFILE,
          org: ORGS[0],
          orgs: ORGS,
          entitlements: ENTITLEMENTS,
        }
      : {}),
    ...extra,
  }
}

const NO_PROFILE = {
  email: undefined,
  profile: undefined,
  org: undefined,
  orgs: undefined,
  entitlements: undefined,
}

let host: HTMLDivElement
let root: Root
let api: ReturnType<typeof makeApi>

function makeApi(initial: AccountStatus) {
  let pushStatus: ((s: AccountStatus) => void) | null = null
  let pushLogin: ((ev: AccountLoginEvent) => void) | null = null
  const fns = {
    accountStatus: vi.fn(async () => initial),
    onAccountStatus: vi.fn((h: (s: AccountStatus) => void) => {
      pushStatus = h
      return () => {
        pushStatus = null
      }
    }),
    onAccountLogin: vi.fn((h: (ev: AccountLoginEvent) => void) => {
      pushLogin = h
      return () => {
        pushLogin = null
      }
    }),
    accountLogin: vi.fn(async () => true),
    accountCancelLogin: vi.fn(async () => undefined),
    accountRetry: vi.fn(async () => statusFor('signed-in')),
    accountReplaceLockedSignIn: vi.fn(async () => true),
    accountSetServer: vi.fn(async (_address: string): Promise<AccountSetServerResult> => ({
      ok: true,
      status: statusFor('signed-out'),
    })),
    accountSelectOrg: vi.fn(async (orgId: string) =>
      statusFor('signed-in', { org: ORGS.find((o) => o.id === orgId) }),
    ),
    accountLogout: vi.fn(async () => undefined),
    openLoginUrl: vi.fn(async () => undefined),
  }
  window.aiOffice = {
    ...fns,
    getTheme: async () => 'system',
    getDefaultSaveDir: async () => '',
    getAiPanelPrefs: async () => ({ fontSize: 'default', spellcheck: true }),
    getUpdateChannel: async () => 'stable',
    getAppVersion: async () => '1.0.0',
    getUpdateState: async () => null,
  } as unknown as HomeApi
  return {
    ...fns,
    push: (s: AccountStatus) => pushStatus?.(s),
    login: (ev: AccountLoginEvent) => pushLogin?.(ev),
  }
}

/** sidebar entry with the Settings modal state it lives next to (as SidebarFooter does) */
function Harness({ open }: { open: boolean }) {
  const [settingsOpen, setSettingsOpen] = useState(open)
  const [section, setSection] = useState<SettingsSectionId>('account')
  return createElement(AccountEntry, {
    settingsOpen,
    settingsSection: section,
    onOpenSettings: (s?: SettingsSectionId) => {
      setSection(s ?? 'general')
      setSettingsOpen(true)
    },
    onCloseSettings: () => setSettingsOpen(false),
    skillUpdate: false,
    onSkillUpdateDue: () => undefined,
  })
}

async function flush(): Promise<void> {
  await act(async () => {
    // the Settings dialog is a chunk of its own, loaded on first open
    await vi.dynamicImportSettled()
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })
}

async function render(status: AccountStatus, opts: { lang?: Lang; open?: boolean } = {}) {
  api = makeApi(status)
  await act(async () => {
    root.render(
      createElement(
        LocaleProvider,
        { initial: opts.lang ?? 'en' },
        createElement(Harness, { open: opts.open ?? false }),
      ),
    )
  })
  await flush()
}

const entry = () => host.querySelector<HTMLButtonElement>('.account-btn')!
const pane = () => host.querySelector<HTMLElement>('.acct-pane')
const button = (label: string) =>
  Array.from(host.querySelectorAll<HTMLButtonElement>('.acct-pane button')).find(
    (b) => b.textContent === label,
  )

async function click(el: Element | null | undefined): Promise<void> {
  expect(el, 'element to click').toBeTruthy()
  await act(async () => {
    ;(el as HTMLElement).click()
  })
  await flush()
}

function expectNoRawKeys(): void {
  expect(host.textContent ?? '').not.toMatch(/\bacct[A-Z]\w+/)
  for (const el of host.querySelectorAll('[data-tip],[aria-label]')) {
    const text = `${el.getAttribute('data-tip') ?? ''} ${el.getAttribute('aria-label') ?? ''}`
    expect(text).not.toMatch(/\bacct[A-Z]\w+/)
  }
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('sidebar account entry', () => {
  const cases: Array<[AccountState, string, string | null]> = [
    ['signed-out', en.acctSignIn, null],
    ['signed-in', 'Lan Nguyen', 'Pro'],
    ['refreshing', 'Lan Nguyen', 'Pro'],
    ['session-expired', en.acctSignInAgain, en.acctExpiredShort],
    ['session-revoked', en.acctSignInAgain, en.acctRevokedShort],
    ['server-unreachable', 'Lan Nguyen', en.acctUnreachableTitle],
    ['wrong-deployment', en.acctTitle, en.acctWrongServerShort],
    ['not-configured', en.acctTitle, en.acctNotConfiguredShort],
    ['keyring-unavailable', en.acctTitle, en.acctKeyringShort],
    ['keystore-locked', en.acctTitle, sync.uwBadgeKeystore],
  ]

  it.each(cases)('%s shows its own label and sub-line', async (state, name, sub) => {
    await render(statusFor(state))
    expect(entry().dataset.state).toBe(state)
    expect(entry().querySelector('.account-name')?.textContent).toBe(name)
    expect(entry().querySelector('.account-sub')?.textContent ?? null).toBe(sub)
    expectNoRawKeys()
  })

  it('signing-in shows a spinner and the browser hint', async () => {
    await render(statusFor('signing-in'))
    expect(entry().querySelector('.account-spinner')).not.toBeNull()
    expect(entry().querySelector('.account-name')?.textContent).toBe(en.acctSigningIn)
    expect(entry().getAttribute('data-tip')).toBe(en.acctSigningInHint)
  })

  it('signed in: the plan fits the sub-line; the tooltip names account, organization and plan', async () => {
    await render(statusFor('signed-in'))
    expect(entry().querySelector('.account-sub')?.textContent).toBe('Pro')
    expect(entry().getAttribute('data-tip')).toBe(
      `${en.acctSignedInAs.replace('{name}', PROFILE.email)}\nAcme School · Pro`,
    )
  })

  it('signed in without a plan: the organization is the sub-line', async () => {
    await render(statusFor('signed-in', { entitlements: null }))
    expect(entry().querySelector('.account-sub')?.textContent).toBe('Acme School')
  })

  it('shows initials for the signed-in profile', async () => {
    await render(statusFor('signed-in'))
    expect(entry().querySelector('.account-avatar')?.textContent).toBe('LN')
  })

  it('signed out: a click starts the browser sign-in', async () => {
    await render(statusFor('signed-out'))
    await click(entry())
    expect(api.accountLogin).toHaveBeenCalledTimes(1)
    expect(pane()).toBeNull()
  })

  it('session expired: a click signs in again', async () => {
    await render(statusFor('session-expired'))
    await click(entry())
    expect(api.accountLogin).toHaveBeenCalledTimes(1)
  })

  it('signed in: a click opens Settings → Account instead of signing in', async () => {
    await render(statusFor('signed-in'))
    await click(entry())
    expect(api.accountLogin).not.toHaveBeenCalled()
    expect(pane()?.dataset.state).toBe('signed-in')
  })

  it('follows status pushes from main', async () => {
    await render(statusFor('signed-out'))
    await act(async () => api.push(statusFor('signed-in')))
    expect(entry().querySelector('.account-name')?.textContent).toBe('Lan Nguyen')
    await act(async () => api.push(statusFor('session-revoked')))
    expect(entry().querySelector('.account-sub')?.textContent).toBe(en.acctRevokedShort)
  })

  it('a login error event shows human copy, never the code', async () => {
    await render(statusFor('signed-out'))
    await act(async () => api.login({ phase: 'error', error: 'rate_limited' }))
    expect(entry().querySelector('.account-sub')?.textContent).toBe(en.acctErrRateLimited)
    expectNoRawKeys()
  })

  it('a login error from main wins over the generic launch failure', async () => {
    await render(statusFor('signed-out'))
    api.accountLogin.mockImplementationOnce(async () => {
      api.login({ phase: 'error', error: 'rate_limited' })
      return false
    })
    await click(entry())
    expect(entry().querySelector('.account-sub')?.textContent).toBe(en.acctErrRateLimited)
  })

  it('sign-in that could not reach UniWork offers sign in again, not a session outage', async () => {
    await render(statusFor('server-unreachable', { error: 'network', ...NO_PROFILE }))
    expect(entry().dataset.state).toBe('signed-out')
    expect(entry().querySelector('.account-name')?.textContent).toBe(en.acctSignIn)
    expect(entry().querySelector('.account-sub')?.textContent).toBe(en.acctErrNetwork)
    expect(entry().querySelector('.account-sub')?.classList.contains('warn')).toBe(true)
    await click(entry())
    expect(api.accountLogin).toHaveBeenCalledTimes(1)
    expect(pane()).toBeNull()
  })

  it('a rejected sign-in start never says the session is no longer valid', async () => {
    await render(statusFor('signed-out', { error: 'unauthorized' }))
    expect(entry().querySelector('.account-sub')?.textContent).toBe(en.acctErrServerError)
  })

  it('a failed launch is reported', async () => {
    await render(statusFor('signed-out'))
    api.accountLogin.mockResolvedValueOnce(false)
    await click(entry())
    expect(entry().querySelector('.account-sub')?.textContent).toBe(en.acctErrLaunch)
  })

  it('renders natural Vietnamese copy', async () => {
    await render(statusFor('signed-out'), { lang: 'vi' })
    expect(entry().querySelector('.account-name')?.textContent).toBe('Đăng nhập')
    expectNoRawKeys()
  })
})

describe('Settings → Account pane', () => {
  it('signed out: explains and signs in', async () => {
    await render(statusFor('signed-out'), { open: true })
    expect(pane()?.textContent).toContain(en.acctSignedOutTitle)
    await click(button(en.acctSignIn))
    expect(api.accountLogin).toHaveBeenCalledTimes(1)
    expectNoRawKeys()
  })

  it('signing in: cancel, open again and copy link', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await render(statusFor('signing-in'), { open: true })
    expect(pane()?.textContent).toContain(en.acctSigningInHint)
    expect(button(en.acctOpenAgain)).toBeUndefined()
    await act(async () => api.login({ phase: 'url', url: 'https://uniwork.example/consent?x=1' }))
    await click(button(en.acctOpenAgain))
    expect(api.openLoginUrl).toHaveBeenCalledTimes(1)
    await click(button(en.acctCopyLink))
    expect(writeText).toHaveBeenCalledWith('https://uniwork.example/consent?x=1')
    expect(button(en.acctLinkCopied)).toBeDefined()
    await click(button(en.acctCancel))
    expect(api.accountCancelLogin).toHaveBeenCalledTimes(1)
  })

  it('signed in: profile, organization, plan; sign out in one click', async () => {
    await render(statusFor('signed-in'), { open: true })
    const p = pane()!
    expect(p.querySelector('.acct-card-name')?.textContent).toBe('Lan Nguyen')
    expect(p.querySelector('.acct-card-email')?.textContent).toBe(PROFILE.email)
    expect(p.querySelector('.acct-card-avatar')?.textContent).toBe('LN')
    expect(p.textContent).toContain('Pro')
    expect(p.textContent).toContain('uniwork.example')
    await click(button(en.acctSignOut))
    expect(api.accountLogout).toHaveBeenCalledTimes(1)
    expectNoRawKeys()
  })

  it('switches organization when there is more than one', async () => {
    await render(statusFor('signed-in'), { open: true })
    await click(host.querySelector('.acct-org-dd .gs-dd-btn'))
    await click(host.querySelector('[role="option"][data-value="org-2"]'))
    expect(api.accountSelectOrg).toHaveBeenCalledWith('org-2')
    expect(host.querySelector('.acct-org-dd .gs-dd-value')?.textContent).toBe('Beta Clinic')
  })

  it('shows no switcher for a single organization', async () => {
    await render(statusFor('signed-in', { orgs: [ORGS[0]!] }), { open: true })
    expect(host.querySelector('.acct-org-dd')).toBeNull()
    expect(pane()?.textContent).toContain('Acme School')
  })

  it('refreshing keeps the profile and adds a subtle note', async () => {
    await render(statusFor('refreshing'), { open: true })
    expect(pane()?.querySelector('.acct-card-name')?.textContent).toBe('Lan Nguyen')
    expect(pane()?.textContent).toContain(en.acctRefreshing)
  })

  it.each([
    ['session-expired', en.acctExpiredTitle],
    ['session-revoked', en.acctRevokedTitle],
  ] as const)('%s: message and sign in again', async (state, title) => {
    await render(statusFor(state), { open: true })
    expect(pane()?.textContent).toContain(title)
    await click(button(en.acctSignInAgain))
    expect(api.accountLogin).toHaveBeenCalledTimes(1)
  })

  it('server unreachable: cached profile and plan, one message and retry', async () => {
    await render(statusFor('server-unreachable', { error: 'network' }), { open: true })
    expect(pane()?.querySelector('.acct-card-name')?.textContent).toBe('Lan Nguyen')
    expect(pane()?.textContent).toContain(en.acctUnreachableTitle)
    expect(pane()?.textContent).toContain('Pro')
    // the notice body already says to check the connection: no second copy
    expect(pane()?.textContent).toContain(en.acctUnreachableBody)
    expect(pane()?.textContent).not.toContain(en.acctErrNetwork)
    await click(button(en.acctRetry))
    expect(api.accountRetry).toHaveBeenCalledTimes(1)
    expect(pane()?.dataset.state).toBe('signed-in')
  })

  it('failed sign-in (unreachable, no session): error copy and Sign in, no sign out', async () => {
    await render(statusFor('server-unreachable', { error: 'network', ...NO_PROFILE }), {
      open: true,
    })
    const text = pane()?.textContent ?? ''
    expect(pane()?.dataset.state).toBe('signed-out')
    expect(text).toContain(en.acctErrNetwork)
    expect(text).not.toContain(en.acctUnreachableBody)
    expect(button(en.acctSignOut)).toBeUndefined()
    expect(button(en.acctRetry)).toBeUndefined()
    await click(button(en.acctSignIn))
    expect(api.accountLogin).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['not-configured', 'not_configured', en.acctErrNotConfigured],
    ['keyring-unavailable', 'keyring_unavailable', en.acctErrKeyringUnavailable],
    ['wrong-deployment', 'wrong_deployment', en.acctErrWrongDeployment],
  ] as const)(
    '%s: the notice does not repeat itself as an error line',
    async (state, error, line) => {
      await render(statusFor(state, { error }), { open: true })
      expect(pane()?.textContent).not.toContain(line)
      expect(pane()?.querySelector('.acct-notice-error')).toBeNull()
    },
  )

  it('wrong deployment: names the server, offers sign in again and sign out', async () => {
    await render(statusFor('wrong-deployment'), { open: true })
    expect(pane()?.textContent).toContain(en.acctWrongServerTitle)
    expect(pane()?.textContent).toContain('This app is linked to uniwork.example')
    await click(button(en.acctSignOut))
    expect(api.accountLogout).toHaveBeenCalledTimes(1)
    await click(button(en.acctSignInAgain))
    expect(api.accountLogin).toHaveBeenCalledTimes(1)
  })

  it('not-configured: the connect screen with an address field', async () => {
    await render(statusFor('not-configured', { serverOrigin: undefined }), { open: true })
    expect(pane()?.textContent).toContain(en.acctConnectTitle)
    expect(pane()?.textContent).toContain(en.acctConnectBody)
    expect(host.querySelector('#acct-server-address')).toBeTruthy()
    expect(button(en.acctConnectButton)?.disabled).toBe(true)
    expectNoRawKeys()
  })

  it('first run: one click on the sidebar chip opens the connect screen', async () => {
    await render(statusFor('not-configured', { serverOrigin: undefined }))
    expect(pane()).toBeNull()
    await click(entry())
    expect(pane()?.textContent).toContain(en.acctConnectTitle)
    expect(host.querySelector('#acct-server-address')).toBeTruthy()
  })

  it('not-configured, Vietnamese: the copy the product asks for', async () => {
    await render(statusFor('not-configured', { serverOrigin: undefined }), {
      open: true,
      lang: 'vi',
    })
    expect(pane()?.textContent).toContain('Kết nối UniWork')
    expect(pane()?.textContent).toContain('Mở UniWork trên trình duyệt và bấm Mở UniWork Office.')
  })

  async function typeAddress(value: string): Promise<void> {
    const input = host.querySelector<HTMLInputElement>('#acct-server-address')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  it('the connect button sends the typed address to main', async () => {
    await render(statusFor('not-configured', { serverOrigin: undefined }), { open: true })
    await typeAddress('uniwork.example')
    await click(button(en.acctConnectButton))
    expect(api.accountSetServer).toHaveBeenCalledWith('uniwork.example')
    expect(pane()?.dataset.state).toBe('signed-out')
  })

  it.each([
    ['invalid_address', en.acctConnectInvalid],
    ['unreachable', en.acctConnectFailed],
    ['refused', en.acctConnectFailed],
  ] as const)('a refused address (%s) says why and keeps the field', async (error, line) => {
    await render(statusFor('not-configured', { serverOrigin: undefined }), { open: true })
    api.accountSetServer.mockImplementationOnce(async () => ({
      ok: false,
      error,
      status: statusFor('not-configured'),
    }))
    await typeAddress('nope')
    await click(button(en.acctConnectButton))
    expect(pane()?.textContent).toContain(line)
    expect(host.querySelector('#acct-server-address')).toBeTruthy()
  })

  it('server unreachable: names the saved server and offers the field', async () => {
    await render(statusFor('server-unreachable', { error: 'network' }), { open: true })
    expect(pane()?.textContent).toContain('Can’t reach uniwork.example')
    expect(host.querySelector('#acct-server-address')).toBeTruthy()
  })

  it('signed in: the address stays behind Change server', async () => {
    await render(statusFor('signed-in'), { open: true })
    expect(host.querySelector('#acct-server-address')).toBeNull()
    await click(button(en.acctChangeServer))
    expect(host.querySelector('#acct-server-address')).toBeTruthy()
  })

  it('keyring unavailable: retry reads the stored sign-in again', async () => {
    await render(statusFor('keyring-unavailable', { error: 'keyring_unavailable' }), {
      open: true,
    })
    expect(pane()?.textContent).toContain(en.acctKeyringTitle)
    await click(button(en.acctRetry))
    expect(api.accountRetry).toHaveBeenCalledTimes(1)
    expect(api.accountLogin).not.toHaveBeenCalled()
  })

  it('keyring unavailable: sign in again, and a refused attempt says why', async () => {
    await render(statusFor('keyring-unavailable', { error: 'keyring_unavailable' }), {
      open: true,
    })
    api.accountLogin.mockImplementationOnce(async () => {
      api.login({ phase: 'error', error: 'keyring_unavailable' })
      return false
    })
    await click(button(en.acctSignInAgain))
    expect(api.accountLogin).toHaveBeenCalledTimes(1)
    expect(pane()?.querySelector('.acct-notice-error')?.textContent).toBe(
      en.acctErrKeyringUnavailable,
    )
  })

  it('keystore locked: Retry (never Online / sign-out / sign-in) re-reads the stored sign-in', async () => {
    await render(statusFor('keystore-locked', { error: 'keystore_locked' }), { open: true })
    expect(pane()?.dataset.state).toBe('keystore-locked')
    const text = pane()?.textContent ?? ''
    expect(text).toContain(sync.uwLockKeystoreTitle)
    expect(text).toContain(sync.uwLockKeystore)
    // not the no-keyring copy, no signed-in profile, nothing that reads as connected
    expect(text).not.toContain(en.acctKeyringTitle)
    expect(text).not.toMatch(/online/i)
    expect(text).not.toContain(PROFILE.email)
    expect(button(en.acctSignOut)).toBeUndefined()
    expect(button(en.acctSignInAgain)).toBeUndefined()
    expect(button(en.acctSignIn)).toBeUndefined()
    // the notice says it all: no repeated error line
    expect(pane()?.querySelector('.acct-notice-error')).toBeNull()
    expect(pane()?.querySelector('.acct-notice')?.getAttribute('role')).toBe('alert')
    const retry = button(en.acctRetry)
    expect(retry).toBeDefined()
    expect(retry?.tagName).toBe('BUTTON')
    await click(retry)
    expect(api.accountRetry).toHaveBeenCalledTimes(1)
    expect(api.accountLogin).not.toHaveBeenCalled()
  })

  it('keystore locked: the sidebar entry is a warning and never shows the sign-in / online label', async () => {
    await render(statusFor('keystore-locked', { error: 'keystore_locked' }))
    expect(entry().querySelector('.account-sub')?.textContent).toBe(sync.uwBadgeKeystore)
    expect(entry().textContent).not.toMatch(/online/i)
    await click(entry())
    expect(api.accountLogin).not.toHaveBeenCalled()
  })

  it('keystore locked: a refused sign-in attempt says the keychain is locked', async () => {
    await render(statusFor('keystore-locked', { error: 'keystore_locked' }), { open: true })
    await act(async () => api.login({ phase: 'error', error: 'keystore_locked' }))
    // its own sentence, not the notice title repeated under the title
    const line = pane()?.querySelector('.acct-notice-error')?.textContent
    expect(line).toBe(en.acctErrKeystoreLocked)
    expect(line).not.toBe(sync.uwLockKeystoreTitle)
    expect(line).toMatch(/[.!?]$/)
    expect(ACCOUNT_ERROR_KEYS.keystore_locked).toBe('acctErrKeystoreLocked')
  })

  it('keystore locked: Retry is aria-disabled (never disabled) and aria-busy while pending; a double click makes one accountRetry call', async () => {
    await render(statusFor('keystore-locked', { error: 'keystore_locked' }), { open: true })
    let finish!: (s: AccountStatus) => void
    api.accountRetry.mockImplementationOnce(
      () => new Promise<AccountStatus>((res) => (finish = res)),
    )
    const retry = button(en.acctRetry)!
    expect(retry.disabled).toBe(false)
    expect(retry.hasAttribute('aria-busy')).toBe(false)
    retry.focus()
    await act(async () => {
      retry.click()
      retry.click()
    })
    await flush()
    expect(api.accountRetry).toHaveBeenCalledTimes(1)
    const busyBtn = button(en.acctRetrying)!
    // not `disabled`: that would drop the keyboard focus to <body>
    expect(busyBtn.disabled).toBe(false)
    expect(busyBtn.getAttribute('aria-disabled')).toBe('true')
    expect(busyBtn.getAttribute('aria-busy')).toBe('true')
    expect(document.activeElement).toBe(busyBtn)
    await act(async () => busyBtn.click())
    expect(api.accountRetry).toHaveBeenCalledTimes(1)
    await act(async () => finish(statusFor('keystore-locked', { error: 'keystore_locked' })))
    await flush()
    expect(button(en.acctRetry)!.hasAttribute('aria-disabled')).toBe(false)
    expect(button(en.acctRetry)!.hasAttribute('aria-busy')).toBe(false)
    expect(document.activeElement).toBe(button(en.acctRetry))
  })

  it('keystore locked: focus stays on Retry after a rejected retry', async () => {
    await render(statusFor('keystore-locked', { error: 'keystore_locked' }), { open: true })
    api.accountRetry.mockRejectedValueOnce(new Error('ipc'))
    const retry = button(en.acctRetry)!
    retry.focus()
    await act(async () => retry.click())
    await flush()
    expect(api.accountRetry).toHaveBeenCalledTimes(1)
    expect(button(en.acctRetry)).toBeTruthy()
    expect(document.activeElement).toBe(button(en.acctRetry))
  })

  it('keystore locked: Enter and Space are not swallowed on Retry and activate it', async () => {
    await render(statusFor('keystore-locked', { error: 'keystore_locked' }), { open: true })
    // still locked after each retry, so the button stays
    api.accountRetry.mockImplementation(async () =>
      statusFor('keystore-locked', { error: 'keystore_locked' }),
    )
    const retry = button(en.acctRetry)!
    expect(retry.type).toBe('button')
    expect(retry.tabIndex).toBeGreaterThanOrEqual(0)
    retry.focus()
    expect(document.activeElement).toBe(retry)
    for (const key of ['Enter', ' ']) {
      api.accountRetry.mockClear()
      const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      retry.dispatchEvent(down)
      retry.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }))
      // nothing prevents the browser's own key activation (jsdom has none: it is the click it fires)
      expect(down.defaultPrevented).toBe(false)
      await click(retry)
      expect(api.accountRetry).toHaveBeenCalledTimes(1)
    }
  })

  it('keystore locked: only after a failed Retry is "Sign in again" offered, second to Retry', async () => {
    await render(statusFor('keystore-locked', { error: 'keystore_locked' }), { open: true })
    expect(button(en.acctSignInAgain)).toBeUndefined()
    api.accountRetry.mockImplementationOnce(async () =>
      statusFor('keystore-locked', { error: 'keystore_locked', canReplaceLockedSignIn: true }),
    )
    await click(button(en.acctRetry))
    expect(api.accountRetry).toHaveBeenCalledTimes(1)
    // the state's own actions row (the Change server footer below has no primary)
    const footer = Array.from(
      Array.from(host.querySelectorAll('.acct-pane > .set-pane-footer.acct-actions'))
        .find((f) => f.querySelector('.set-btn.primary'))
        ?.querySelectorAll('button') ?? [],
    )
    expect(footer.map((b) => b.textContent)).toEqual([en.acctRetry, en.acctSignInAgain])
    // Retry stays the primary action; the way out is secondary
    expect(footer[0]!.classList.contains('primary')).toBe(true)
    expect(footer[1]!.classList.contains('primary')).toBe(false)
    expect(api.accountLogin).not.toHaveBeenCalled()
    expect(api.accountReplaceLockedSignIn).not.toHaveBeenCalled()
    expectNoRawKeys()
  })

  it('keystore locked: "Sign in again" asks first; Cancel and Escape change nothing, confirm replaces once', async () => {
    await render(
      statusFor('keystore-locked', { error: 'keystore_locked', canReplaceLockedSignIn: true }),
      { open: true },
    )
    const dialog = () => host.querySelector<HTMLElement>('.acct-pane [role="alertdialog"]')
    const opener = button(en.acctSignInAgain)!
    opener.focus()
    await click(opener)
    expect(dialog()).not.toBeNull()
    expect(dialog()!.textContent).toContain(en.acctReplaceTitle)
    expect(dialog()!.textContent).toContain(en.acctReplaceBody)
    // queued offline edits are said to stay, and the saved sign-in to be replaced
    expect(en.acctReplaceBody).toMatch(/replaces/)
    expect(en.acctReplaceBody).toMatch(/nothing is deleted/)
    // Cancel is focused on open, and the footer actions hide behind the prompt
    expect(document.activeElement?.textContent).toBe(en.acctCancel)
    expect(button(en.acctRetry)).toBeUndefined()

    // Escape = cancel: closed, nothing sent, focus back on the opener
    await act(async () => {
      dialog()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
    })
    await flush()
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(button(en.acctSignInAgain))

    // Cancel: the same
    await click(button(en.acctSignInAgain))
    await click(button(en.acctCancel))
    expect(dialog()).toBeNull()
    expect(api.accountReplaceLockedSignIn).not.toHaveBeenCalled()
    expect(api.accountLogin).not.toHaveBeenCalled()
    expect(pane()?.dataset.state).toBe('keystore-locked')

    // confirm: one replacing sign-in, never the plain sign-in
    await click(button(en.acctSignInAgain))
    await click(button(en.acctReplaceGo))
    expect(api.accountReplaceLockedSignIn).toHaveBeenCalledTimes(1)
    expect(api.accountLogin).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
  })

  it('keystore locked: the replace prompt closes when main withdraws the offer', async () => {
    await render(
      statusFor('keystore-locked', { error: 'keystore_locked', canReplaceLockedSignIn: true }),
      { open: true },
    )
    await click(button(en.acctSignInAgain))
    expect(host.querySelector('.acct-pane [role="alertdialog"]')).not.toBeNull()
    await act(async () => api.push(statusFor('signed-in')))
    await flush()
    expect(host.querySelector('.acct-pane [role="alertdialog"]')).toBeNull()
    await act(async () =>
      api.push(
        statusFor('keystore-locked', { error: 'keystore_locked', canReplaceLockedSignIn: true }),
      ),
    )
    await flush()
    // it does not come back on its own
    expect(host.querySelector('.acct-pane [role="alertdialog"]')).toBeNull()
  })

  describe('keystore locked: after a replacing sign-in that does not finish', () => {
    const LOCKED_OFFER = () =>
      statusFor('keystore-locked', { error: 'keystore_locked', canReplaceLockedSignIn: true })
    const LOCKED_PLAIN = () => statusFor('keystore-locked', { error: 'keystore_locked' })
    const footerText = () =>
      Array.from(
        Array.from(host.querySelectorAll('.acct-pane > .set-pane-footer.acct-actions'))
          .find((f) => f.querySelector('.set-btn.primary'))
          ?.querySelectorAll('button') ?? [],
      ).map((b) => b.textContent)

    /** confirm the replace prompt, the attempt runs in the browser, then fails the way main reports it */
    async function confirmThenFail(
      error: AccountErrorCode,
      back: () => AccountStatus = LOCKED_OFFER,
    ) {
      await click(button(en.acctSignInAgain))
      await click(button(en.acctReplaceGo))
      expect(api.accountReplaceLockedSignIn).toHaveBeenCalledTimes(1)
      // main: signing-in while the browser is open, then back to locked, then the login event
      await act(async () => api.push(statusFor('signing-in')))
      await flush()
      expect(button(en.acctCancel)).toBeDefined()
      await act(async () => api.push(back()))
      await act(async () => api.login({ phase: 'error', error }))
      await flush()
    }

    it('a failure line is the short second line under the locked text, and a new Retry clears it (fe-d1-1)', async () => {
      await render(LOCKED_OFFER(), { open: true })
      await confirmThenFail('login_timeout')
      const text = pane()?.textContent ?? ''
      // the locked text stays; the failure is only a short line under it
      expect(text).toContain(sync.uwLockKeystoreTitle)
      expect(text).toContain(sync.uwLockKeystore)
      expect(pane()?.querySelector('.acct-notice-error')?.textContent).toBe(en.acctErrLoginTimeout)
      // a Retry is a new attempt: the old line must not stay under its result
      let finish!: (s: AccountStatus) => void
      api.accountRetry.mockImplementationOnce(
        () => new Promise<AccountStatus>((res) => (finish = res)),
      )
      await click(button(en.acctRetry))
      expect(pane()?.querySelector('.acct-notice-error')).toBeNull()
      await act(async () => finish(LOCKED_OFFER()))
      await flush()
      expect(pane()?.querySelector('.acct-notice-error')).toBeNull()
      expect(pane()?.textContent).toContain(sync.uwLockKeystoreTitle)
    })

    it('a cancelled attempt leaves only the locked text (fe-d1-1)', async () => {
      await render(LOCKED_OFFER(), { open: true })
      await confirmThenFail('cancelled')
      expect(pane()?.dataset.state).toBe('keystore-locked')
      expect(pane()?.textContent).toContain(sync.uwLockKeystore)
      expect(pane()?.querySelector('.acct-notice-error')).toBeNull()
    })

    it('"Sign in again" is aria-disabled while a Retry is in flight and does nothing (fe-d1-2)', async () => {
      await render(LOCKED_OFFER(), { open: true })
      let finish!: (s: AccountStatus) => void
      api.accountRetry.mockImplementationOnce(
        () => new Promise<AccountStatus>((res) => (finish = res)),
      )
      expect(button(en.acctSignInAgain)!.hasAttribute('aria-disabled')).toBe(false)
      await click(button(en.acctRetry))
      const again = button(en.acctSignInAgain)!
      // aria-disabled like Retry (never `disabled`: that would drop keyboard focus)
      expect(again.disabled).toBe(false)
      expect(again.getAttribute('aria-disabled')).toBe('true')
      await click(again)
      expect(host.querySelector('.acct-pane [role="alertdialog"]')).toBeNull()
      expect(footerText()).toEqual([en.acctRetrying, en.acctSignInAgain])
      // settled: the offer is still there and works again
      await act(async () => finish(LOCKED_OFFER()))
      await flush()
      expect(button(en.acctSignInAgain)!.hasAttribute('aria-disabled')).toBe(false)
      await click(button(en.acctSignInAgain))
      expect(host.querySelector('.acct-pane [role="alertdialog"]')).not.toBeNull()
    })

    it('focus lands on "Sign in again" after confirm and a failed attempt, in either order of events (L-1)', async () => {
      await render(LOCKED_OFFER(), { open: true })
      button(en.acctSignInAgain)!.focus()
      await confirmThenFail('login_timeout')
      expect(footerText()).toEqual([en.acctRetry, en.acctSignInAgain])
      expect(document.activeElement).toBe(button(en.acctSignInAgain))
      expect(document.activeElement).not.toBe(document.body)
    })

    it('focus lands on "Sign in again" when the attempt fails before main ever reports signing-in (L-1)', async () => {
      await render(LOCKED_OFFER(), { open: true })
      await click(button(en.acctSignInAgain))
      let fail!: (launched: boolean) => void
      api.accountReplaceLockedSignIn.mockImplementationOnce(
        () => new Promise<boolean>((res) => (fail = res)),
      )
      await click(button(en.acctReplaceGo))
      // the footer is rebuilt and then something else takes the focus away
      ;(document.activeElement as HTMLElement | null)?.blur()
      await act(async () => fail(false))
      await flush()
      expect(document.activeElement).toBe(button(en.acctSignInAgain))
    })

    it('focus falls back to Retry when the offer is gone after the failed attempt (L-1)', async () => {
      await render(LOCKED_OFFER(), { open: true })
      await confirmThenFail('network', LOCKED_PLAIN)
      expect(footerText()).toEqual([en.acctRetry])
      expect(document.activeElement).toBe(button(en.acctRetry))
    })

    it('focus the user moved elsewhere is not taken back (L-1)', async () => {
      await render(LOCKED_OFFER(), { open: true })
      await click(button(en.acctSignInAgain))
      await click(button(en.acctReplaceGo))
      await act(async () => api.push(statusFor('signing-in')))
      await flush()
      const cancel = button(en.acctCancel)!
      cancel.focus()
      await act(async () => api.push(LOCKED_OFFER()))
      await flush()
      // Cancel is gone with the signing-in footer; nothing may steal a live focus meanwhile
      const other = document.createElement('button')
      document.body.append(other)
      other.focus()
      await act(async () => api.push(LOCKED_OFFER()))
      await flush()
      expect(document.activeElement).toBe(other)
      other.remove()
    })

    it('the failure line sits in one polite live region, never a second alert (L-2)', async () => {
      await render(LOCKED_OFFER(), { open: true })
      // the region exists, empty, before anything fails: a later line is announced
      const live = () => pane()!.querySelector<HTMLElement>('.acct-notice-live')
      expect(live()).not.toBeNull()
      expect(live()!.getAttribute('role')).toBe('status')
      expect(live()!.textContent).toBe('')
      await confirmThenFail('login_timeout')
      expect(live()!.textContent).toBe(en.acctErrLoginTimeout)
      const line = pane()!.querySelector<HTMLElement>('.acct-notice-error')!
      expect(live()!.contains(line)).toBe(true)
      expect(line.hasAttribute('role')).toBe(false)
      // one live region carries the text; the error line is not a nested alert/status of its own
      expect(pane()!.querySelectorAll('.acct-notice [role="status"]').length).toBe(1)
      expect(line.querySelector('[role],[aria-live]')).toBeNull()
    })
  })

  it('keystore locked in Vietnamese: the replace prompt reads in Vietnamese', async () => {
    await render(
      statusFor('keystore-locked', { error: 'keystore_locked', canReplaceLockedSignIn: true }),
      { open: true, lang: 'vi' },
    )
    expect(button(vi_.acctRetry)).toBeDefined()
    await click(button(vi_.acctSignInAgain))
    const text = host.querySelector('.acct-pane [role="alertdialog"]')?.textContent ?? ''
    expect(text).toContain(vi_.acctReplaceTitle)
    expect(text).toContain(vi_.acctReplaceBody)
    expect(button(vi_.acctCancel)).toBeDefined()
    expect(button(vi_.acctReplaceGo)).toBeDefined()
    expectNoRawKeys()
  })

  it('keystore locked in Vietnamese reads from the sync shard, offers Thử lại and never reads as signed in', async () => {
    await render(statusFor('keystore-locked'), { open: true, lang: 'vi' })
    const text = pane()?.textContent ?? ''
    expect(text).toContain(syncVi.uwLockKeystoreTitle)
    expect(button(vi_.acctRetry)).toBeDefined()
    // no connected / signed-in wording, no profile, no sign-in or sign-out buttons (vi)
    expect(text).not.toMatch(/online|trực tuyến/i)
    expect(text).not.toContain(vi_.acctSignedInAs.replace('{name}', '').trim())
    expect(text).not.toContain(PROFILE.email)
    for (const label of [vi_.acctSignIn, vi_.acctSignInAgain, vi_.acctSignOut]) {
      expect(button(label)).toBeUndefined()
    }
    await act(async () => api.login({ phase: 'error', error: 'keystore_locked' }))
    expect(pane()?.querySelector('.acct-notice-error')?.textContent).toBe(vi_.acctErrKeystoreLocked)
  })

  it('keyring unavailable still shows Sign in again together with Retry, and the notice (not keystore copy)', async () => {
    await render(statusFor('keyring-unavailable', { error: 'keyring_unavailable' }), {
      open: true,
    })
    expect(button(en.acctRetry)).toBeDefined()
    expect(button(en.acctSignInAgain)).toBeDefined()
    expect(button(en.acctSignOut)).toBeUndefined()
    expect(pane()?.textContent).toContain(en.acctKeyringTitle)
    expect(pane()?.textContent).not.toContain(sync.uwLockKeystoreTitle)
  })

  it('a rejected sign-in link shows a passing notice and the attempt goes on', async () => {
    await render(statusFor('signing-in'), { open: true })
    await act(async () => api.login({ phase: 'url', url: 'https://uniwork.example/consent?x=1' }))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await act(async () => api.login({ phase: 'error', error: 'state_mismatch' }))
      expect(pane()?.dataset.state).toBe('signing-in')
      expect(pane()?.textContent).toContain(en.acctCallbackMismatch)
      expect(entry().querySelector('.account-sub')?.textContent).toBe(en.acctCallbackMismatch)
      expect(button(en.acctOpenAgain)).toBeDefined()
      expect(pane()?.textContent).not.toContain(en.acctErrStateMismatch)
      await act(async () => {
        vi.advanceTimersByTime(CALLBACK_NOTICE_MS)
      })
      expect(pane()?.textContent).not.toContain(en.acctCallbackMismatch)
      expect(pane()?.dataset.state).toBe('signing-in')
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders the pane in Vietnamese', async () => {
    await render(statusFor('signed-out'), { open: true, lang: 'vi' })
    expect(pane()?.querySelector('.acct-heading')?.textContent).toBe('Tài khoản UniWork')
    expect(button('Đăng nhập')).toBeDefined()
    expectNoRawKeys()
  })
})

describe('error copy', () => {
  const codes: AccountErrorCode[] = [
    'network',
    'timeout',
    'login_timeout',
    'cancelled',
    'invalid_callback',
    'state_mismatch',
    'auth_code_invalid',
    'rate_limited',
    'unauthorized',
    'device_revoked',
    'refresh_reused',
    'wrong_deployment',
    'not_configured',
    'keyring_unavailable',
    'keystore_locked',
    'server_error',
    'malformed_response',
  ]

  it('maps every AccountErrorCode to a distinct en + vi string', () => {
    expect(Object.keys(ACCOUNT_ERROR_KEYS).sort()).toEqual([...codes, 'launch'].sort())
    const enAll = { ...en, ...sync } as Record<string, string>
    const viAll = { ...vi_, ...syncVi } as Record<string, string>
    const texts = codes.map((c) => enAll[ACCOUNT_ERROR_KEYS[c]])
    expect(texts.every((x) => typeof x === 'string' && x.length > 0)).toBe(true)
    expect(new Set(texts).size).toBe(texts.length)
    for (const c of codes) expect(viAll[ACCOUNT_ERROR_KEYS[c]]).toBeTruthy()
  })
})

describe('error text contrast', () => {
  const css = (rel: string) => readFileSync(join(__dirname, '..', '..', '..', rel), 'utf8')
  const tokens = css('packages/ui/src/tokens.css')

  const home = css('apps/shell/src/renderer/src/home.css')
  /** where each theme block opens (a rule at column 0, not a comment mentioning it) */
  const OPENERS: Record<string, string> = {
    ':root': '\n:root {',
    "[data-theme='dark']": "\n[data-theme='dark'] {",
    '@media (prefers-color-scheme: dark)': '\n@media (prefers-color-scheme: dark) {',
  }

  /** the value of a token inside the theme block `selector` of `source` (tokens.css by default) */
  function tokenIn(selector: string, name: string, source = tokens): string {
    const start = source.indexOf(OPENERS[selector]!)
    if (start < 0) throw new Error(`no ${selector} block`)
    const block = source.slice(start, source.indexOf('\n}', start + 1))
    const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,6})\\b`).exec(block)
    if (!m) throw new Error(`${name} missing in ${selector}`)
    const hex = m[1]!
    return hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex
  }
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi! + 0.05) / (lo! + 0.05)
  }

  it.each([':root', "[data-theme='dark']", '@media (prefers-color-scheme: dark)'])(
    '%s: the account card "refreshing" label meets WCAG AA on the card',
    (selector) => {
      const settings = css('apps/shell/src/renderer/src/settings.css')
      expect(settings).toMatch(/\.acct-card-sync \{[^}]*color: var\(--text-secondary\)/)
      const bg = tokenIn(selector, '--surface-subtle')
      expect(contrast(tokenIn(selector, '--text-secondary'), bg)).toBeGreaterThanOrEqual(4.5)
    },
  )

  it.each([':root', "[data-theme='dark']", '@media (prefers-color-scheme: dark)'])(
    '%s: account error text meets WCAG AA on its backgrounds',
    (selector) => {
      const text = tokenIn(selector, '--danger-text')
      expect(contrast(text, tokenIn(selector, '--danger-bg'))).toBeGreaterThanOrEqual(4.5)
      expect(contrast(text, tokenIn(selector, '--chrome-bg'))).toBeGreaterThanOrEqual(4.5)
      expect(contrast(text, tokenIn(selector, '--surface'))).toBeGreaterThanOrEqual(4.5)
      // error lines also sit on the info notice (accent tint)
      expect(contrast(text, tokenIn(selector, '--accent-soft', home))).toBeGreaterThanOrEqual(4.5)
    },
  )

  it('reads each theme block, not the first match in the file', () => {
    expect(tokenIn(':root', '--surface')).toBe('#ffffff')
    expect(tokenIn("[data-theme='dark']", '--surface')).toBe('#1e1e1e')
    expect(tokenIn('@media (prefers-color-scheme: dark)', '--surface')).toBe('#1e1e1e')
    expect(tokenIn("[data-theme='dark']", '--danger-text')).not.toBe(
      tokenIn(':root', '--danger-text'),
    )
  })

  it.each([':root', "[data-theme='dark']", '@media (prefers-color-scheme: dark)'])(
    '%s: avatar initials and the empty avatar glyph meet WCAG AA',
    (selector) => {
      const avatar = tokenIn(selector, '--account-avatar-bg', home)
      expect(contrast(tokenIn(selector, '--surface'), avatar)).toBeGreaterThanOrEqual(4.5)
      const empty = tokenIn(selector, '--avatar-bg', home)
      expect(contrast(tokenIn(selector, '--text-secondary'), empty)).toBeGreaterThanOrEqual(4.5)
    },
  )

  it('the account error rules use the legible token', () => {
    const settings = css('apps/shell/src/renderer/src/settings.css')
    expect(settings).toMatch(/\.acct-inline-error \{[^}]*color: var\(--danger-text\)/)
    expect(home).toMatch(/\.account-sub\.warn \{[^}]*color: var\(--danger-text\)/)
    // Sign out: --danger itself is about 2.6:1 on the dark surface
    expect(settings).toMatch(/\.set-btn\.danger \{[^}]*color: var\(--danger-text\)/)
    expect(home).toMatch(/\.account-avatar \{[^}]*color: var\(--text-secondary\)/)
    expect(home).toMatch(
      /\.account-avatar\.logged-in \{[^}]*background: var\(--account-avatar-bg\)/,
    )
    expect(settings).toMatch(/\.acct-card-avatar \{[^}]*background: var\(--account-avatar-bg\)/)
  })
})

describe('organization step after sign-in', () => {
  it('opens Settings › Account with the step when the account must choose an organization', async () => {
    const choosing = {
      ...statusFor('signed-in', { org: undefined }),
      needsOrgChoice: true,
    } as AccountStatus
    await render(choosing, { open: false })
    expect(host.querySelector('[role="radiogroup"]')).not.toBeNull()
    expect(pane()?.textContent).toContain(uniworkDocumentStrings.en.uwOrgPickTitle)
  })

  it('leaves Settings closed for an account with a chosen organization', async () => {
    await render(statusFor('signed-in'), { open: false })
    expect(pane()).toBeNull()
  })
})
