/**
 * @vitest-environment jsdom
 */
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HomeApi } from '../src/shared/home-api'
import { AccountEntry } from '../src/renderer/src/AccountEntry'
import { LocaleProvider } from '../src/renderer/src/locale'
import type { SettingsSectionId } from '../src/renderer/src/SettingsModal'
import { inboxStrings } from '../src/renderer/src/i18n/strings-inbox'

const actEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root
let askSignOut: (req: unknown) => void
const answerSignOutPrompt = vi.fn(async () => undefined)

/** the state SidebarFooter keeps, plus a button that opens straight on a tab */
function Harness() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [section, setSection] = useState<SettingsSectionId>('general')
  const open = (s: SettingsSectionId = 'general') => {
    setSection(s)
    setSettingsOpen(true)
  }
  return createElement(
    'div',
    null,
    createElement('button', { id: 'open-about', onClick: () => open('about') }),
    createElement(AccountEntry, {
      settingsOpen,
      settingsSection: section,
      onOpenSettings: open,
      onCloseSettings: () => setSettingsOpen(false),
      skillUpdate: false,
      onSkillUpdateDue: () => undefined,
    }),
  )
}

async function openOnAbout(): Promise<void> {
  await act(async () => {
    host.querySelector<HTMLButtonElement>('#open-about')!.click()
  })
  await act(async () => {
    await vi.dynamicImportSettled()
  })
}

beforeEach(async () => {
  window.aiOffice = {
    accountStatus: async () => ({ loggedIn: false, state: 'signed-out' }),
    onAccountStatus: () => () => undefined,
    onAccountLogin: () => () => undefined,
    getTheme: async () => 'system',
    getDefaultSaveDir: async () => '',
    getAiPanelPrefs: async () => ({ fontSize: 'default', spellcheck: true }),
    getUpdateChannel: async () => 'stable',
    getAppVersion: async () => '1.0.0',
    getUpdateState: async () => null,
    onSignOutPrompt: (cb: typeof askSignOut) => {
      askSignOut = cb
      return () => undefined
    },
    answerSignOutPrompt,
  } as unknown as HomeApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root.render(createElement(LocaleProvider, { initial: 'en' }, createElement(Harness)))
  })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

// order matters: the failing load has to come before the module is ever loaded
describe('Settings dialog loaded on first open', () => {
  it('a chunk that fails to load leaves the sidebar up and says so', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.doMock('../src/renderer/src/SettingsModal', () => {
      throw new Error('chunk not found')
    })
    await openOnAbout()
    expect(host.querySelector('.set-dialog')).toBeNull()
    expect(host.querySelector('.account-btn')).not.toBeNull()
    expect(host.querySelector('.account-btn')!.getAttribute('aria-expanded')).not.toBe('true')
    expect(host.querySelector('.account-sub')?.textContent).toBe(inboxStrings.en.inboxError)
    expect(error).toHaveBeenCalled()
    error.mockRestore()
    vi.doUnmock('../src/renderer/src/SettingsModal')
  })

  it('a sign-out that waits for an answer is called off when Settings does not load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.doMock('../src/renderer/src/SettingsModal', () => {
      throw new Error('chunk not found')
    })
    await act(async () => {
      askSignOut({ requestId: 'r1', plan: { count: 1, ramOnly: 0 } })
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(answerSignOutPrompt).toHaveBeenCalledExactlyOnceWith('r1', false)
    error.mockRestore()
    vi.doUnmock('../src/renderer/src/SettingsModal')
  })

  it('the first open that loads goes straight to the asked tab', async () => {
    await openOnAbout()
    expect(host.querySelector('.set-dialog')).not.toBeNull()
    expect(host.querySelector('.set-nav-item.active')?.textContent).toBe('About')
    expect(host.querySelector('.account-sub')).toBeNull()
  })
})
