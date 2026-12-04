import { buildLanguageTable } from '@genoffice/i18n'
import { aiStrings } from './strings-ai'
import { appStrings } from './strings-app'
import { dialogStrings } from './strings-dialogs'

export const strings = buildLanguageTable((lang) => ({
  ...appStrings[lang],
  ...dialogStrings[lang],
  ...aiStrings[lang],
}))
