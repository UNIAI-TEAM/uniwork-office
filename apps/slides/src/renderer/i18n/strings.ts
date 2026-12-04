import { buildLanguageTable } from '@genoffice/i18n'
import { aiStrings } from './strings-ai'
import { appStrings } from './strings-app'
import { genofficeSlidesStrings } from './strings-genoffice-slides'
import { paneStrings } from './strings-panes'
import { ribbonStrings } from './strings-ribbon'

export const strings = buildLanguageTable((lang) => ({
  ...appStrings[lang],
  ...ribbonStrings[lang],
  ...paneStrings[lang],
  ...aiStrings[lang],
  ...genofficeSlidesStrings[lang],
}))
