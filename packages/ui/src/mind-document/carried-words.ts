/** What stands typed in a panel's box, for the panel that takes its place (UNI-3062). */

const words = new WeakMap<object, string>()

export function keepWords(host: object, typed: string): void {
  words.set(host, typed)
}

export function carryWords(from: object, to: object): void {
  const typed = words.get(from)
  if (typed) words.set(to, typed)
}

export const wordsOf = (host: object | null | undefined): string =>
  (host && words.get(host)) || ''
