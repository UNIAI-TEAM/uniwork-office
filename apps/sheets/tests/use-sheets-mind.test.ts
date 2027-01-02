// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useSheetsMind, type SheetsMindOptions } from '../src/renderer/ai/use-sheets-mind'
import { createEditJournal, recordNotePicture } from '../src/renderer/edit-journal'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
afterEach(() => {
  delete (window as { desktopApi?: unknown }).desktopApi
})

describe('the panel of the Mind', () => {
  it('is drawn again, once, after writes that change nothing else on screen', async () => {
    Object.assign(window, { desktopApi: { mindHost: async () => ({}) } })
    let drawn = 0
    const options = {
      skill: () => ({ id: 's' }),
      prompt: '',
      setPrompt: () => {},
      documentName: '',
      host: {},
    } as unknown as SheetsMindOptions
    const Shell = () => {
      useSheetsMind(options)
      drawn += 1
      return null
    }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(createElement(Shell)))

    const before = drawn
    const journal = createEditJournal()
    await act(async () => {
      for (const row of [1, 2, 3])
        recordNotePicture(journal, { sheetId: 's', row, column: 0, picture: null })
    })
    expect(drawn).toBe(before + 1)
    await act(async () => root.unmount())
  })
})
