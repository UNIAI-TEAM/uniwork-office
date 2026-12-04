import { test as base, expect, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildPdfFixture } from '../packages/file-parse/tests/helpers/fixtures'
import { withShellCleanup, launchShell } from './helpers'
import {
  STUB_ACCOUNT,
  STUB_ORG,
  STUB_PLAN,
  startUniworkAuthStub,
} from './fixtures/uniwork-auth-stub'
import {
  NO_KEYRING_SKIP,
  accountButton,
  deliverUrl,
  hasOsKeyring,
  shellEnv,
  signIn,
  waitForSafeStorageKeyOnDisk,
} from './fixtures/uniwork-signin-steps'

/**
 * UniWork account sign-in against a local replay of the desktop-auth
 * contract. The browser leg is replaced by the test (the shell is told not to
 * open one); the callback travels the real way, as a second process handing a
 * `uniwork-office-dev://` URL to the running instance.
 */

async function visibleSecrets(page: Page): Promise<string> {
  return page.evaluate(() =>
    JSON.stringify({
      text: document.body.innerText,
      html: document.documentElement.outerHTML,
      local: Object.entries(localStorage),
      session: Object.entries(sessionStorage),
    }),
  )
}

const sessionFile = (userDataDir: string) => join(userDataDir, 'uniwork-auth', 'session.bin')

/**
 * Top-level userData files (settings) plus the credential store directory;
 * Chromium cache dirs are skipped.
 */
async function userDataText(dir: string): Promise<string> {
  const parts: string[] = []
  for (const sub of ['', 'uniwork-auth']) {
    const base = join(dir, sub)
    if (!existsSync(base)) continue
    for (const name of await readdir(base)) {
      const file = join(base, name)
      try {
        // lstat: Chromium's Singleton* entries are (possibly dangling) symlinks
        const info = await lstat(file)
        if (!info.isFile() || info.size > 2_000_000) continue
        parts.push((await readFile(file)).toString('latin1'))
      } catch (err) {
        // entries can vanish between readdir and read
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      }
    }
  }
  return parts.join('\n')
}

/** Settings > Account, opened from the sidebar Settings button. */
async function openAccountPane(page: Page): Promise<void> {
  await page.locator('.settings-btn').click()
  await page
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('button', { name: 'Account', exact: true })
    .click()
}

// The server is a test fixture so it also closes if launch or the first run fails.
const test = base.extend<{ stub: Awaited<ReturnType<typeof startUniworkAuthStub>> }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured fixture list; this server needs none.
  stub: async ({}, use) => {
    const stub = await startUniworkAuthStub()
    try {
      await use(stub)
    } finally {
      await stub.close()
    }
  },
})

test.describe('UniWork account sign-in', () => {
  test('signs in through the callback handoff, shows the profile, signs out', async ({ stub }) => {
    test.setTimeout(90_000)
    const launched = await launchShell({
      isolatedFiles: true,
      onboardingSeen: true,
      videoDir: 'uniwork-signin',
      env: shellEnv(stub),
    })
    await withShellCleanup(launched, 'uniwork-signin', async () => {
      test.skip(!(await hasOsKeyring(launched)), NO_KEYRING_SKIP)
      // A normal local PDF is searchable while a callback is in flight. This
      // exercises the background indexer without indexing the user's Documents.
      const localPdf = join(launched.userDataDir, 'fixture-documents', 'meeting.pdf')
      await writeFile(localPdf, buildPdfFixture('Quarterly planning'))
      const deliveries = await launched.app.evaluateHandle(({ app }) => {
        const observed = { count: 0 }
        const record = () => {
          observed.count++
        }
        if (process.platform === 'darwin') app.on('open-url', record)
        else app.on('second-instance', record)
        return observed
      })
      await signIn(launched, stub)
      // The OS handed this running app exactly one callback. A redeemed code
      // alone would not detect the dev launcher replaying the same request.
      expect(await deliveries.evaluate((observed) => observed.count)).toBe(1)
      await deliveries.dispose()
      const { page } = launched
      await expect
        .poll(() =>
          page.evaluate(async () =>
            (await window.aiOffice.searchFiles({ q: 'quarterly' })).hits.map((hit) => hit.path),
          ),
        )
        .toContain(localPdf)

      // the attempt used the dev channel's registered redirect and a fresh S256 challenge
      expect(stub.lastAttempt()?.redeemed).toBe(true)

      // profile: sidebar (plan on the sub-line, organization in the tooltip), then Settings
      await expect(accountButton(page)).toContainText(STUB_ACCOUNT.displayName)
      await expect(accountButton(page)).toContainText(STUB_PLAN.name)
      await expect(accountButton(page)).toHaveAttribute('data-tip', new RegExp(STUB_ORG.name))
      await accountButton(page).click()
      const pane = page.locator('.acct-pane')
      await expect(pane).toHaveAttribute('data-state', 'signed-in')
      await expect(pane).toContainText(STUB_ACCOUNT.displayName)
      await expect(pane).toContainText(STUB_ACCOUNT.email)
      await expect(pane).toContainText(STUB_ORG.name)
      await expect(pane).toContainText(STUB_PLAN.name)

      // no credential string (tokens, code, PKCE verifier, state) reaches the
      // renderer, the settings files or the credential store in plaintext
      const secrets = stub.issuedSecrets()
      expect(secrets.length).toBeGreaterThan(4)
      expect(existsSync(sessionFile(launched.userDataDir))).toBe(true)
      const rendered = await visibleSecrets(page)
      const files = await userDataText(launched.userDataDir)
      for (const secret of secrets) {
        expect(rendered, 'renderer DOM/storage').not.toContain(secret)
        expect(files, 'userData files').not.toContain(secret)
      }

      // sign out: one device-scope logout, then back to signed-out
      await pane.getByRole('button', { name: 'Sign out' }).click()
      await expect(accountButton(page)).toHaveAttribute('data-state', 'signed-out')
      await openAccountPane(page) // the account change remounts Home, which closes Settings
      await expect(pane).toHaveAttribute('data-state', 'signed-out')
      // local first: the stored credential is gone
      expect(existsSync(sessionFile(launched.userDataDir))).toBe(false)
      // the device revoke goes out after the local sign-out (it never blocks it)
      await expect.poll(() => stub.logoutCalls()).toBe(1)
    })
  })

  test('a revoked device session at restart shows the session-revoked state', async ({ stub }) => {
    test.setTimeout(90_000)
    const first = await launchShell({
      isolatedFiles: true,
      onboardingSeen: true,
      videoDir: 'uniwork-signin-revoked-a',
      env: shellEnv(stub),
    })
    const { userDataDir } = first
    await withShellCleanup(first, 'uniwork-signin-revoked-a', async () => {
      test.skip(!(await hasOsKeyring(first)), NO_KEYRING_SKIP)
      await signIn(first, stub)
    })

    // the encrypted credential survived the first run
    expect(existsSync(join(userDataDir, 'uniwork-auth', 'session.bin'))).toBe(true)
    stub.setRefreshBehavior('device_revoked')
    const second = await launchShell({
      isolatedFiles: true,
      userDataDir,
      videoDir: 'uniwork-signin-revoked-b',
      env: shellEnv(stub),
    })
    await withShellCleanup(second, 'uniwork-signin-revoked-b', async () => {
      const { page } = second
      await expect(accountButton(page)).toHaveAttribute('data-state', 'session-revoked', {
        timeout: 30_000,
      })
      expect(stub.refreshCalls()).toBeGreaterThanOrEqual(1)
      await expect(accountButton(page)).toContainText('Sign in again')
      await expect(accountButton(page)).toContainText('Session ended')
      // credentials were cleared: the account no longer shows a profile
      await expect(accountButton(page)).not.toContainText(STUB_ACCOUNT.displayName)
    })
  })

  test('a stored sign-in this computer cannot decrypt: Retry first, then Sign in again behind a confirm', async ({
    stub,
  }) => {
    test.setTimeout(120_000)
    // bytes no key on this machine can open (e.g. written under an older OS key)
    const unreadable = randomBytes(256)
    const userDataDir = await mkdtemp(join(tmpdir(), 'genoffice-e2e-'))
    await mkdir(join(userDataDir, 'uniwork-auth'), { recursive: true })
    await writeFile(sessionFile(userDataDir), unreadable)
    const launched = await launchShell({
      isolatedFiles: true,
      userDataDir,
      onboardingSeen: true,
      videoDir: 'uniwork-signin-keystore-locked',
      env: shellEnv(stub),
    })
    await withShellCleanup(launched, 'uniwork-signin-keystore-locked', async () => {
      test.skip(!(await hasOsKeyring(launched)), NO_KEYRING_SKIP)
      const { page } = launched
      // a working keyring that cannot open this file is a transient lock, not
      // a missing keyring: the file is kept for the next try
      await expect(accountButton(page)).toHaveAttribute('data-state', 'keystore-locked', {
        timeout: 30_000,
      })
      await accountButton(page).click()
      const pane = page.locator('.acct-pane')
      await expect(pane).toHaveAttribute('data-state', 'keystore-locked')
      // Retry comes first: before one has failed, there is no way to replace
      // the saved sign-in
      await expect(pane.getByRole('button', { name: 'Sign in again' })).toHaveCount(0)

      // Retry reads the file again: still unreadable, and it is kept untouched
      await pane.getByRole('button', { name: 'Retry' }).click()
      await expect(pane).toHaveAttribute('data-state', 'keystore-locked')
      await expect(accountButton(page)).toHaveAttribute('data-state', 'keystore-locked')
      await expect(pane.getByRole('button', { name: 'Retry' })).toBeVisible()
      expect(existsSync(sessionFile(userDataDir))).toBe(true)
      expect((await readFile(sessionFile(userDataDir))).equals(unreadable)).toBe(true)
      expect(stub.refreshCalls()).toBe(0)
      expect(stub.lastAttempt()).toBeFalsy()

      // the failed Retry brings the way out, behind a confirmation
      const signInAgain = pane.getByRole('button', { name: 'Sign in again' })
      await expect(signInAgain).toBeVisible()
      await signInAgain.click()
      const confirm = pane.getByRole('alertdialog')
      await expect(confirm).toContainText('Replace the saved sign-in on this computer?')
      await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()

      // Escape and Cancel change nothing: same state, same bytes, no attempt
      await page.keyboard.press('Escape')
      await expect(confirm).toHaveCount(0)
      await signInAgain.click()
      await confirm.getByRole('button', { name: 'Cancel' }).click()
      await expect(confirm).toHaveCount(0)
      await expect(pane).toHaveAttribute('data-state', 'keystore-locked')
      expect((await readFile(sessionFile(userDataDir))).equals(unreadable)).toBe(true)
      expect(stub.lastAttempt()).toBeFalsy()

      // confirm: a fresh sign-in starts; the saved file stays until it is redeemed
      await signInAgain.click()
      await confirm.getByRole('button', { name: 'Sign in again' }).click()
      await expect(accountButton(page)).toHaveAttribute('data-state', 'signing-in')
      await expect.poll(() => stub.lastAttempt()?.state ?? '').not.toBe('')
      expect((await readFile(sessionFile(userDataDir))).equals(unreadable)).toBe(true)
      if (process.platform !== 'darwin') await waitForSafeStorageKeyOnDisk(launched)
      await deliverUrl(launched, shellEnv(stub), stub.approve())
      await expect(accountButton(page)).toHaveAttribute('data-state', 'signed-in', {
        timeout: 30_000,
      })
      // the new sign-in replaced the one this computer could not open
      expect((await readFile(sessionFile(userDataDir))).equals(unreadable)).toBe(false)
    })
  })

  test('without an OS keyring sign-in is refused and nothing is written', async ({ stub }) => {
    test.setTimeout(90_000)
    const launched = await launchShell({
      isolatedFiles: true,
      onboardingSeen: true,
      videoDir: 'uniwork-signin-no-keyring',
      env: shellEnv(stub),
    })
    await withShellCleanup(launched, 'uniwork-signin-no-keyring', async () => {
      test.skip(await hasOsKeyring(launched), 'runs only where no OS keyring is available')
      const { page, userDataDir } = launched
      const credentialDir = join(userDataDir, 'uniwork-auth')

      // the app refuses the plaintext backend: the entry says so from the start
      await expect(accountButton(page)).toHaveAttribute('data-state', 'keyring-unavailable', {
        timeout: 30_000,
      })
      await accountButton(page).click()
      const pane = page.locator('.acct-pane')
      await expect(pane).toHaveAttribute('data-state', 'keyring-unavailable')

      // Sign in is refused before any attempt: still keyring-unavailable, the
      // auth server never saw a request, and the credential store is untouched
      await pane.getByRole('button', { name: 'Sign in again' }).click()
      await expect(pane.locator('.acct-notice-error')).toBeVisible()
      await expect(pane).toHaveAttribute('data-state', 'keyring-unavailable')
      await expect(accountButton(page)).toHaveAttribute('data-state', 'keyring-unavailable')
      expect(stub.lastAttempt()).toBeFalsy()
      const stored = existsSync(credentialDir) ? await readdir(credentialDir) : []
      expect(stored, 'credential store dir').toEqual([])

      // no token-like string reached the renderer or the userData files
      const tokenLike = /\b(?:at|rt|code)_[\w-]{20,}|eyJ[\w-]{8,}/
      expect(await visibleSecrets(page), 'renderer DOM/storage').not.toMatch(tokenLike)
      expect(await userDataText(userDataDir), 'userData files').not.toMatch(tokenLike)
    })
  })
})
