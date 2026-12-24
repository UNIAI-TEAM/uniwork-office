import { createContext, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { createI18n, htmlDir, htmlLang, LOCALE_TAGS, type Lang, type Params } from '@genoffice/i18n'
import { strings } from './strings'
import { accountStrings } from './i18n/strings-account'
import { cloudStrings } from './i18n/strings-cloud'
import { uniworkDocumentStrings } from './i18n/strings-uniwork-documents'
import { uniworkDocListStrings } from './i18n/strings-uniwork-doclist'
import { uniworkFolderStrings } from './i18n/strings-uniwork-folders'
import { uniworkHomeStrings } from './i18n/strings-uniwork-home'
import { uniworkSaveStrings } from './i18n/strings-uniwork-save'
import { uniworkAccessLogStrings } from './i18n/strings-uniwork-access-log'
import { uniworkShareStrings } from './i18n/strings-uniwork-share'
import { uniworkVersionStrings } from './i18n/strings-uniwork-versions'
import { syncStrings } from './i18n/strings-sync'
import { workbenchStrings } from './i18n/strings-workbench'
import { discussionStrings } from './i18n/strings-discussion'
import { settingsStrings } from './i18n/strings-settings'
import { askUniStrings } from './i18n/strings-askuni'
import { inboxStrings } from './i18n/strings-inbox'
import { shellPrefsStrings } from './i18n/strings-shell-prefs'
import { skillsStrings } from './i18n/strings-skills'

const shards = [
  strings,
  accountStrings,
  cloudStrings,
  uniworkDocumentStrings,
  uniworkDocListStrings,
  uniworkFolderStrings,
  uniworkHomeStrings,
  uniworkSaveStrings,
  uniworkAccessLogStrings,
  uniworkShareStrings,
  uniworkVersionStrings,
  syncStrings,
  workbenchStrings,
  discussionStrings,
  settingsStrings,
  askUniStrings,
  inboxStrings,
  shellPrefsStrings,
  skillsStrings,
] as const

type ShardKeys<T> = T extends { zh: infer D } ? keyof D : never
export type StringKey = ShardKeys<(typeof shards)[number]>
type Dictionary = Record<StringKey, string>
const merged: Partial<Record<Lang, Dictionary>> = Object.create(null)
const translate = createI18n<Dictionary>((lang) => {
  if (!Object.hasOwn(strings, lang)) return undefined
  return (merged[lang] ??= Object.assign({}, ...shards.map((shard) => shard[lang])))
})
export type TFunc = (key: StringKey, params?: Params) => string

interface LocaleValue {
  lang: Lang
  setLang: (lang: Lang) => void
}

const DEFAULT_LANG: Lang = 'zh'
const LocaleContext = createContext<LocaleValue>({ lang: DEFAULT_LANG, setLang: () => {} })

export function LocaleProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial)
  const value = useMemo<LocaleValue>(
    () => ({
      lang,
      setLang: (next) => {
        // the main process rejects when app-settings.json is unwritable; a language
        // committed here first would survive only until the next launch
        window.aiOffice.setLanguage(next).then(
          () => {
            setLangState(next)
            document.documentElement.lang = htmlLang(next)
            document.documentElement.dir = htmlDir(next)
          },
          (err: unknown) => console.warn('language not saved', err),
        )
      },
    }),
    [lang],
  )
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}

export interface I18n {
  lang: Lang
  setLang: (lang: Lang) => void
  t: TFunc
  /** BCP-47 locale for date/number formatting */
  dateLocale: string
}

export function useI18n(): I18n {
  const { lang, setLang } = useContext(LocaleContext)
  return {
    lang,
    setLang,
    t: (key, params) => translate(lang, key, params),
    // a host that mounts the provider without a language still gets the default's locale
    dateLocale: LOCALE_TAGS[lang] ?? LOCALE_TAGS[DEFAULT_LANG],
  }
}
