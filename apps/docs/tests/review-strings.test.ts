/** Wording the joint review found wrong. */
import { describe, expect, it } from 'vitest'
import { en } from '../src/renderer/i18n/ribbon/en'
import { vi } from '../src/renderer/i18n/ribbon/vi'

describe('ribbon wording', () => {
  it('calls the text fill of Text Effects the fill of the letters, not their background', () => {
    expect(vi.ribbonTfxTextFill).toBe('Màu tô chữ')
  })

  it('names every setting a comparison into the open document leaves out', () => {
    for (const [strings, words] of [
      [en, ['Comments', 'headers', 'notes', 'text boxes', 'fields']],
      [vi, ['Chú thích', 'đầu trang', 'cước chú', 'hộp văn bản', 'trường']],
    ] as const)
      for (const word of words)
        expect(strings.ribbonCmpDlgNewOnlyReason.toLowerCase()).toContain(word.toLowerCase())
  })
})
