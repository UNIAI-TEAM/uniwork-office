/**
 * The greeting of Mind's opening screen, as the web says it (dev-uniwork
 * packages/views/home/position/greeting.tsx and packages/core/home/greeting.ts).
 */

/**
 * Common Vietnamese family names, without diacritics. A name that starts with one is written
 * family-first, so the name a person is called by is the last word ("Phan Đức Quang" → "Quang");
 * any other name is taken as given-first ("Anna Lee" → "Anna").
 */
const VI_FAMILY_NAMES = new Set(
  (
    'nguyen tran le pham hoang huynh phan vu vo dang bui do ho ngo duong ly dinh doan trinh ' +
    'truong lam mai cao ta ha luu luong to chau quach tong thai kieu trieu khuc la van vuong ' +
    'lai ton tang'
  ).split(' '),
)

const plain = (word: string): string =>
  word.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()

/** the name the greeting calls a person by; the whole name when it is one word */
export function greetingName(displayName: string): string {
  const words = displayName.trim().split(/\s+/).filter(Boolean)
  if (words.length < 2) return displayName.trim()
  return VI_FAMILY_NAMES.has(plain(words[0]!)) ? words[words.length - 1]! : words[0]!
}

export type GreetingKey =
  | 'askUniGreetingMorning'
  | 'askUniGreetingNoon'
  | 'askUniGreetingAfternoon'
  | 'askUniGreetingEvening'

/** which greeting the hour of this computer's clock calls for */
export function greetingKey(hour: number): GreetingKey {
  if (hour < 11) return 'askUniGreetingMorning'
  if (hour < 14) return 'askUniGreetingNoon'
  if (hour < 18) return 'askUniGreetingAfternoon'
  return 'askUniGreetingEvening'
}
