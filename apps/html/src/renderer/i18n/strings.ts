import { buildLanguageTable } from '@genoffice/i18n'
import { aiStrings } from './strings-ai'
import { appStrings } from './strings-app'

export const strings = buildLanguageTable((lang) => ({
  ...appStrings[lang],
  ...aiStrings[lang],
}))
