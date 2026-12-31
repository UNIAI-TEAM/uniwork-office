import { defineStrings, format, type Lang, type Params } from '@genoffice/i18n'
import { zh } from './ask-uni-proposal-strings/zh'
import { en } from './ask-uni-proposal-strings/en'
import { ja } from './ask-uni-proposal-strings/ja'
import { ko } from './ask-uni-proposal-strings/ko'
import { fr } from './ask-uni-proposal-strings/fr'
import { de } from './ask-uni-proposal-strings/de'
import { es } from './ask-uni-proposal-strings/es'
import { th } from './ask-uni-proposal-strings/th'
import { id } from './ask-uni-proposal-strings/id'
import { ru } from './ask-uni-proposal-strings/ru'
import { ar } from './ask-uni-proposal-strings/ar'
import { pt } from './ask-uni-proposal-strings/pt'
import { it } from './ask-uni-proposal-strings/it'
import { pl } from './ask-uni-proposal-strings/pl'
import { cs } from './ask-uni-proposal-strings/cs'
import { nl } from './ask-uni-proposal-strings/nl'
import { ms } from './ask-uni-proposal-strings/ms'
import { he } from './ask-uni-proposal-strings/he'
import { hi } from './ask-uni-proposal-strings/hi'
import { zhTW } from './ask-uni-proposal-strings/zh-TW'
import { vi } from './ask-uni-proposal-strings/vi'
import { hu } from './ask-uni-proposal-strings/hu'

/**
 * UNI-3062: the words of Mind's proposal card, mode menu and step lines, in the web's own keys and
 * wording (vi and en are copied from dev-uniwork's locales). Sharded per locale; zh defines the key set.
 */
export const askUniProposalStrings = defineStrings({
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

/**
 * The text of a key, or undefined when no language has it: a tool or field name comes off the wire,
 * and the caller decides what an unknown one reads as.
 */
export function askUniProposalText(lang: Lang, key: string, params?: Params): string | undefined {
  const dict: Record<string, string> = askUniProposalStrings[lang]
  return Object.hasOwn(dict, key) ? format(dict[key]!, params) : undefined
}
