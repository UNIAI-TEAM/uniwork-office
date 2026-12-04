import { buildLanguageTable } from '@genoffice/i18n'
import { aiStrings } from './strings-ai'
import { appStrings } from './strings-app'
import { editorStrings } from './strings-editor'
import { ribbonStrings } from './strings-ribbon'
import { tableStrings } from './strings-table'
import { zoteroStrings } from './strings-zotero'

export const strings = buildLanguageTable((lang) => ({
  ...appStrings[lang],
  ...ribbonStrings[lang],
  ...tableStrings[lang],
  ...editorStrings[lang],
  ...aiStrings[lang],
  ...zoteroStrings[lang],
}))
