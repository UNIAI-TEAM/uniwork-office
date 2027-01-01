// @vitest-environment jsdom
/**
 * The print dialog offers Windows printing preferences on the desktop app only:
 * a web frame has no system dialog to open, and its bridge would answer the
 * call with a silent no-op.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { resetCapabilitiesForTest } from '../src/renderer/capabilities'
import { PrintDialog } from '../src/renderer/components/PrintDialog'
import { setModuleLang } from '../src/renderer/i18n/locale'

// the dialog reads the platform once, when the module loads
vi.hoisted(() => {
  Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'Win32' })
})

setModuleLang('en')

afterEach(() => {
  resetCapabilitiesForTest()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function open(desktop: Record<string, unknown>): {
  button: () => Element | null
  close: () => void
} {
  vi.stubGlobal('desktop', { listPrinters: async () => [], ...desktop })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      createElement(PrintDialog, {
        onClose: vi.fn(),
        setStatus: vi.fn(),
        onSavePdf: vi.fn(async () => true),
      }),
    )
  })
  return {
    button: () => container.querySelector('.print-preferences'),
    close: () => act(() => root.unmount()),
  }
}

describe('PrintDialog printing preferences (Windows)', () => {
  it('opens the system preferences from the desktop app', async () => {
    const printPreferences = vi.fn(async () => ({ ok: true }))
    const dialog = open({ printPreferences })
    await act(async () => {
      ;(dialog.button() as HTMLButtonElement).click()
    })
    expect(printPreferences).toHaveBeenCalledWith(undefined)
    dialog.close()
  })

  it('has no button in a web frame', () => {
    const dialog = open({
      capabilities: { platform: 'web' },
      printPreferences: async () => undefined,
    })
    expect(dialog.button()).toBeNull()
    dialog.close()
  })
})
