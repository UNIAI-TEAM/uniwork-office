import { buildLanguageTable, type Lang } from '@genoffice/i18n'
import { aiStrings } from './strings-ai'
import { appStrings } from './strings-app'
import { editorStrings } from './strings-editor'
import { ribbonStrings } from './strings-ribbon'
import { tableStrings } from './strings-table'
import { zoteroStrings } from './strings-zotero'

const merge = (lang: Lang) => ({
  ...appStrings[lang],
  ...ribbonStrings[lang],
  ...tableStrings[lang],
  ...editorStrings[lang],
  ...aiStrings[lang],
  ...zoteroStrings[lang],
})

type Dictionary = ReturnType<typeof merge>
const cache = new Map<Lang, Dictionary>()
let table: Record<Lang, Dictionary> | undefined

/** Rendering one language should not merge the other 21 dictionaries. */
export function readStrings(lang: Lang): Dictionary {
  if (table) return table[lang]
  const cached = cache.get(lang)
  if (cached) return cached
  const dictionary = merge(lang)
  cache.set(lang, dictionary)
  return dictionary
}

/** Explicit table consumers retain an ordinary, ordered, writable record and the same rows. */
export function allStrings(): Record<Lang, Dictionary> {
  if (!table) {
    table = buildLanguageTable(readStrings)
    cache.clear()
  }
  return table
}
