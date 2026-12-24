import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PasswordDialog } from '../src/renderer/components/PasswordDialog'

it('only submits a nonempty password while ready, and keeps cancel independent', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const submit = vi.fn()
  const cancel = vi.fn()
  const render = (value: string, busy = false) =>
    act(() =>
      root.render(
        createElement(PasswordDialog, {
          title: 'Modify',
          body: 'Publication.docx',
          label: 'Password',
          value,
          busy,
          error: '',
          submitLabel: 'Verify',
          cancelLabel: 'Read only',
          onChange: vi.fn(),
          onSubmit: submit,
          onCancel: cancel,
        }),
      ),
    )
  try {
    for (const [value, busy] of [
      ['', false],
      ['pw', true],
    ] as const) {
      render(value, busy)
      expect(host.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true)
      act(() => host.querySelector('form')!.requestSubmit())
    }
    expect(submit).not.toHaveBeenCalled()
    render(' ')
    act(() => host.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
    expect(submit).toHaveBeenCalledOnce()
    act(() => host.querySelector<HTMLButtonElement>('.modal-actions button[type=button]')!.click())
    expect(cancel).toHaveBeenCalledOnce()
    expect(submit).toHaveBeenCalledOnce()
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
