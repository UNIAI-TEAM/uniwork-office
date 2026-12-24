import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  aiReplyLanguage,
  LOCALE_TAGS,
  createI18n,
  htmlDir,
  htmlLang,
  type Lang,
  type Params,
} from '@genoffice/i18n'
import { readStrings } from './dictionary'

const translate = createI18n<ReturnType<typeof readStrings>>(readStrings)

export type StringKey = keyof ReturnType<typeof readStrings>
export type TFunc = (key: StringKey, params?: Params) => string

/** a status-bar line kept as key + params, translated when drawn so a live language switch rewrites it */
export type StatusMessage = { key: StringKey; params?: Params }
/** a status line is either ready text or a deferred translation */
export type StatusLine = string | StatusMessage
export const statusText = (line: StatusLine, tr: TFunc): string =>
  typeof line === 'string' ? line : tr(line.key, line.params)

// mirror for non-React modules (pagination, editor extensions, AI tools …);
// set before first render and on every language switch
let moduleLang: Lang = 'zh'
export const getLang = (): Lang => moduleLang
export const setModuleLang = (lang: Lang): void => {
  moduleLang = lang
}
/** module-level translator — components should prefer useI18n().t so they re-render on switch */
export const t: TFunc = (key, params) => translate(moduleLang, key, params)

/** appended to the agent system prompt: replies follow the user's message language, falling back to the UI language */
export function aiLangDirective(): string {
  return aiReplyLanguage(moduleLang)
}

/** BCP-47 locale per UI language, for date/number formatting */
export const DATE_LOCALES = { ...LOCALE_TAGS }

const LocaleContext = createContext<Lang>('zh')

export function LocaleProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initial)
  useEffect(
    () =>
      window.desktop.onLanguageChanged((next) => {
        setModuleLang(next)
        document.documentElement.lang = htmlLang(next)
        document.documentElement.dir = htmlDir(next)
        setLang(next)
      }),
    [],
  )
  return <LocaleContext.Provider value={lang}>{children}</LocaleContext.Provider>
}

export interface I18n {
  lang: Lang
  t: TFunc
  /** BCP-47 locale for date/number formatting */
  dateLocale: string
}

export function useI18n(): I18n {
  const lang = useContext(LocaleContext)
  return {
    lang,
    t: (key, params) => translate(lang, key, params),
    dateLocale: DATE_LOCALES[lang],
  }
}
