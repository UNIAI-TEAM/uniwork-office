/** @vitest-environment jsdom */
import { createElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { useI18n } from '../src/renderer/src/locale'

vi.mock('../src/renderer/src/AppFrame', () => ({
  AppFrame: ({ initialOnboardingSeen }: { initialOnboardingSeen: boolean }) =>
    createElement(
      'button',
      null,
      `${useI18n().lang}:${initialOnboardingSeen ? 'home' : 'welcome'}`,
    ),
}))
vi.mock('@genoffice/ai-provider/browser', () => ({ mirrorUniworkAiFlag() {} }))
vi.mock('../src/renderer/src/uniwork-live', () => ({
  ensureLiveHost() {},
  UniworkLiveHost: () => null,
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('mounts the first-run screen in the system language when the saved language is unavailable', async () => {
  document.body.innerHTML = '<div id="root"></div>'
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('vi-VN')
  vi.stubGlobal('aiOffice', {
    getLanguage: async () => {
      throw new Error('Language read unavailable')
    },
    onboardingSeen: async () => false,
    getTheme: async () => 'dark',
    onThemeChanged() {},
  })

  await import('../src/renderer/src/main')

  await vi.waitFor(() => expect(document.querySelector('button')?.textContent).toBe('vi:welcome'))
  expect(document.documentElement.dir).toBe('ltr')
  expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
})
