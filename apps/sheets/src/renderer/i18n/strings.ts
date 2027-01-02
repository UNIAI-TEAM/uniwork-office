import { buildLanguageTable } from '@genoffice/i18n'
import { aiStrings } from './strings-ai'
import { cardEn, cardVi } from './strings-card'
import { appStrings } from './strings-app'
import { dialogStrings } from './strings-dialogs'

export const strings = buildLanguageTable((lang) => ({
  ...appStrings[lang],
  ...dialogStrings[lang],
  ...aiStrings[lang],
  ...(lang === 'vi' ? cardVi : cardEn),
}))
