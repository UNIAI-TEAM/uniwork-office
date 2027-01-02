import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  aiReplyLanguage,
  createI18n,
  htmlDir,
  htmlLang,
  type Lang,
  type Params,
} from '@genoffice/i18n'
import { strings } from './strings'

const translate = createI18n(strings)

export type StringKey = keyof typeof strings.zh
export type TFunc = (key: StringKey, params?: Params) => string

/** Appended to the AI system prompt: reply in the user's message language, falling back to the UI language (same wording as docs/slides/pdf) */
export function aiLangDirective(lang: Lang): string {
  return aiReplyLanguage(lang)
}

const LocaleContext = createContext<Lang>('zh')

/** Module-level current language: for code outliving render closures, kept in sync with the Provider */
let moduleLang: Lang = 'zh'
export const getLang = (): Lang => moduleLang

export function t(key: StringKey, params?: Params): string {
  return translate(moduleLang, key, params)
}

export function LocaleProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initial)
  moduleLang = lang
  useEffect(
    () =>
      window.htmlApi.onLanguageChanged((next) => {
        document.documentElement.lang = htmlLang(next)
        document.documentElement.dir = htmlDir(next)
        setLang(next)
      }),
    [],
  )
  return <LocaleContext.Provider value={lang}>{children}</LocaleContext.Provider>
}

const tCache = new Map<Lang, TFunc>()

export function useI18n(): { lang: Lang; t: TFunc } {
  const lang = useContext(LocaleContext)
  return useMemo(() => {
    let cached = tCache.get(lang)
    if (!cached) {
      cached = (key, params) => translate(lang, key, params)
      tCache.set(lang, cached)
    }
    return { lang, t: cached }
  }, [lang])
}
