import { createI18n, defineStrings, type Lang, type Params } from '@genoffice/i18n'
import { zh } from './mind-document-strings/zh'
import { en } from './mind-document-strings/en'
import { ja } from './mind-document-strings/ja'
import { ko } from './mind-document-strings/ko'
import { fr } from './mind-document-strings/fr'
import { de } from './mind-document-strings/de'
import { es } from './mind-document-strings/es'
import { th } from './mind-document-strings/th'
import { id } from './mind-document-strings/id'
import { ru } from './mind-document-strings/ru'
import { ar } from './mind-document-strings/ar'
import { pt } from './mind-document-strings/pt'
import { it } from './mind-document-strings/it'
import { pl } from './mind-document-strings/pl'
import { cs } from './mind-document-strings/cs'
import { nl } from './mind-document-strings/nl'
import { ms } from './mind-document-strings/ms'
import { he } from './mind-document-strings/he'
import { hi } from './mind-document-strings/hi'
import { zhTW } from './mind-document-strings/zh-TW'
import { vi } from './mind-document-strings/vi'
import { hu } from './mind-document-strings/hu'

/** the Mind panel of a document (sharded per locale; zh defines the key set) */
export const mindDocumentStrings = defineStrings({
  zh,
  en,
  ja,
  ko,
  fr,
  de,
  es,
  th,
  id,
  ru,
  ar,
  pt,
  it,
  pl,
  cs,
  nl,
  ms,
  he,
  hi,
  'zh-TW': zhTW,
  vi,
  hu,
})

export type MindStringKey = keyof (typeof mindDocumentStrings)['zh']

const translate = createI18n(mindDocumentStrings)

/** params fill {name}, {title} and {count} */
export function mindText(lang: Lang, key: MindStringKey, params?: Params): string {
  return translate(lang, key, params)
}
