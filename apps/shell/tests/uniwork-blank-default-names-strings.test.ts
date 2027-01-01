import { describe, expect, it } from 'vitest'
import { BLANK_DEFAULT_NAMES, isBlankDefaultTitle } from '../src/shared/blank-default-names'
import { uniworkHomeStrings } from '../src/renderer/src/i18n/strings-uniwork-home'

/**
 * UNI-1959: main tells a never-saved blank document from an ordinary one by its
 * default title (shared/blank-default-names.ts); the renderer creates the
 * document under the `uhDefaultName*` strings. The two must stay the same text,
 * or a blank document would never ask for its name on the first save.
 */

const KEY = {
  docx: 'uhDefaultNameDocx',
  xlsx: 'uhDefaultNameXlsx',
  pptx: 'uhDefaultNamePptx',
  md: 'uhDefaultNameMd',
  txt: 'uhDefaultNameTxt',
  html: 'uhDefaultNameHtml',
  pdf: 'uhDefaultNamePdf',
} as const

describe('blank default names', () => {
  for (const lang of ['vi', 'en'] as const) {
    it(`main's ${lang} table matches the renderer's uhDefaultName strings`, () => {
      const strings = uniworkHomeStrings[lang] as Record<string, string>
      for (const [kind, key] of Object.entries(KEY)) {
        expect(strings[key], `${lang} ${key}`).toBeTruthy()
        expect(strings[key], `${lang} ${key}`).toBe(
          BLANK_DEFAULT_NAMES[lang][kind as keyof typeof KEY],
        )
      }
    })
  }
})

/**
 * UNI-3062 point 9: the server discards a blank document only under one of these titles (its
 * closed list, in both languages), so the New menu must give exactly them.
 */
const SERVER_TITLES = {
  vi: [
    'UniNote mới',
    'Tài liệu chưa đặt tên.docx',
    'Bảng tính chưa đặt tên.xlsx',
    'Bản trình chiếu chưa đặt tên.pptx',
    'Markdown chưa đặt tên.md',
    'Văn bản chưa đặt tên.txt',
    'Trang HTML chưa đặt tên.html',
    'PDF chưa đặt tên.pdf',
  ],
  en: [
    'New UniNote',
    'Untitled document.docx',
    'Untitled spreadsheet.xlsx',
    'Untitled presentation.pptx',
    'Untitled markdown.md',
    'Untitled plain text.txt',
    'Untitled HTML page.html',
    'Untitled PDF.pdf',
  ],
} as const

describe("the New menu's titles and the server's list", () => {
  for (const lang of ['vi', 'en'] as const) {
    it(`gives the server's ${lang} title for every kind`, () => {
      const strings = uniworkHomeStrings[lang] as Record<string, string>
      const given = ['uhDefaultNamePage', ...Object.values(KEY)].map((key) => strings[key])
      expect(given).toEqual(SERVER_TITLES[lang])
    })
  }

  it('still knows a blank text file made under the name given before', () => {
    expect(isBlankDefaultTitle('Untitled text.txt')).toBe(true)
  })
})
