import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AutoCorrectDialog } from '../src/renderer/components/AutoCorrectDialog'
import { LocaleProvider } from '../src/renderer/i18n/locale'
import type { AutoTextEntry } from '../src/renderer/editor/auto-text'

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})
describe('AutoText source lookup in the English options dialog', () => {
  it('keeps same-named local and glossary entries distinct and never deletes the document entry', async () => {
    vi.stubGlobal('desktop', { onLanguageChanged: () => () => {} })
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const local: AutoTextEntry = {
      name: 'Signature',
      text: 'Local signature',
      html: '<p>Local signature</p>',
    }
    const glossary: AutoTextEntry = {
      name: 'Signature',
      text: 'Document signature',
      html: '',
      from: 'document',
    }
    const onInsert = vi.fn()
    const onDelete = vi.fn()
    const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('button')]
    const click = async (el: HTMLElement) => {
      await act(async () => el.click())
    }
    try {
      await act(async () =>
        root.render(
          createElement(LocaleProvider, {
            initial: 'en',
            children: createElement(AutoCorrectDialog, {
              onClose: vi.fn(),
              selection: null,
              autoText: {
                entries: [local, glossary],
                documentName: 'Letter.docx',
                canInsert: true,
                suggestedName: '',
                onAdd: vi.fn(),
                onInsert,
                onDelete,
              },
            }),
          }),
        ),
      )
      await click(buttons().find((button) => button.textContent === 'AutoText')!)
      const options = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')]
      expect(options()).toHaveLength(2)
      await click(options()[1])
      const insert = buttons().find((button) => button.textContent === 'Insert')!
      const del = buttons().find((button) => button.textContent === 'Delete')!
      expect(del.disabled).toBe(true)
      await click(insert)
      expect(onInsert).toHaveBeenLastCalledWith(glossary)
      expect(onDelete).not.toHaveBeenCalled()
      const lookIn = host.querySelector('select')!
      await act(async () => {
        lookIn.value = 'local'
        lookIn.dispatchEvent(new Event('change', { bubbles: true }))
      })
      expect(options()).toHaveLength(1)
      expect(host.querySelector('.ac-preview')?.textContent).toBe('Local signature')
      await click(insert)
      expect(onInsert).toHaveBeenLastCalledWith(local)
      await click(del)
      expect(onDelete).toHaveBeenCalledWith('Signature')
      await act(async () => {
        lookIn.value = 'document'
        lookIn.dispatchEvent(new Event('change', { bubbles: true }))
      })
      expect(options()).toHaveLength(1)
      expect(host.querySelector('.ac-preview')?.textContent).toBe('Document signature')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
