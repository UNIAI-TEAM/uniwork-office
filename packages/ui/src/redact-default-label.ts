import { nextDefaultLabel } from '@genoffice/agent-core/redact-core'
import type { Lang } from '@genoffice/i18n'

/** one table: the next number is looked for among the names of every language */
const DEFAULT_NAMES: Record<Lang, string> = {
  zh: '隐藏内容',
  en: 'Hidden content',
  ja: '非表示の内容',
  ko: '숨긴 내용',
  fr: 'Contenu masqué',
  de: 'Verborgener Inhalt',
  es: 'Contenido oculto',
  th: 'เนื้อหาที่ซ่อน',
  id: 'Konten tersembunyi',
  ru: 'Скрытое содержимое',
  ar: 'محتوى مخفي',
  pt: 'Conteúdo oculto',
  it: 'Contenuto nascosto',
  pl: 'Ukryta treść',
  cs: 'Skrytý obsah',
  nl: 'Verborgen inhoud',
  ms: 'Kandungan tersembunyi',
  he: 'תוכן מוסתר',
  hi: 'छिपी हुई सामग्री',
  'zh-TW': '隱藏內容',
  vi: 'Nội dung ẩn',
  hu: 'Rejtett tartalom',
}

/**
 * The name offered for newly hidden content. It is made from the names already in
 * the file and never from the words being hidden: a model reads it, so a default
 * taken from the selection would hand those words over on a bare Enter.
 */
export function defaultRedactLabel(lang: Lang, usedLabels: readonly string[]): string {
  return nextDefaultLabel(DEFAULT_NAMES[lang], Object.values(DEFAULT_NAMES), usedLabels)
}
