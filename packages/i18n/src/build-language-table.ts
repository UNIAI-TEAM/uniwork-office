import type { Lang } from './index'

/** Retain the editor dictionaries' iteration order (also used to recognize translated status text). */
export function buildLanguageTable<T>(dict: (lang: Lang) => T): Record<Lang, T> {
  return {
    zh: dict('zh'),
    en: dict('en'),
    ja: dict('ja'),
    ko: dict('ko'),
    fr: dict('fr'),
    de: dict('de'),
    es: dict('es'),
    th: dict('th'),
    id: dict('id'),
    ru: dict('ru'),
    ar: dict('ar'),
    pt: dict('pt'),
    it: dict('it'),
    pl: dict('pl'),
    cs: dict('cs'),
    nl: dict('nl'),
    ms: dict('ms'),
    he: dict('he'),
    hi: dict('hi'),
    hu: dict('hu'),
    vi: dict('vi'),
    'zh-TW': dict('zh-TW'),
  }
}
