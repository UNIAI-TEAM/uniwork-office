// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { AiAskPopover } from '../src/renderer/AiAskPopover'
import { LocaleProvider } from '../src/renderer/i18n/locale'

it('sends the PDF instruction only on the Enter after composition has settled', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const send = vi.fn()
  vi.stubGlobal('pdfApi', { onLanguageChanged: () => () => {} })
  try {
    await act(async () =>
      root.render(
        createElement(LocaleProvider, {
          initial: 'vi',
          children: createElement(AiAskPopover, {
            rect: { left: 10, right: 20, top: 10, bottom: 20 },
            excerpt: 'Báo cáo',
            readOnly: true,
            onSend: send,
            onClose: vi.fn(),
          }),
        }),
      ),
    )
    const input = host.querySelector('input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'Tóm tắt',
      )
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const enter = () =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }),
      )
    act(() => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
      enter()
    })
    expect(send).not.toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 0))
    act(() => {
      enter()
    })
    expect(send.mock.calls).toEqual([['Tóm tắt']])
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
