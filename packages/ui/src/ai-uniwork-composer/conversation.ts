import type { UniworkSubject } from './notice'

/** whom a saved message was for; a message without it says nothing */
export interface UniworkAskedFor {
  readonly account: string
  readonly org: string
}

/**
 * The conversation of one panel has one account and organization, those of its first turn. A
 * question is saved, and signed, when it has joined the conversation (`begin`), so the last saved
 * message always says whose conversation it is.
 * Before the first run for another one it starts anew, as New chat does. Not knowing one of them for
 * a moment is not another one. The send gate holds it: it knows whom the panel shows.
 */
export interface UniworkConversation {
  /** what is on screen was for another organization: none of it may be sent again */
  readonly elsewhere: () => boolean
  /**
   * A turn starts. For another organization than the conversation, `leave` first empties what the
   * panel keeps of it: screen, model history, files, questions that wait
   */
  readonly begin: (leave: () => void) => void
  /** New chat */
  readonly forget: () => void
  /** what the message saved now says: a question is for who is shown, an answer for who asked */
  readonly sign: (role: 'user' | 'assistant') => { readonly askedFor?: UniworkAskedFor }
  /**
   * The saved messages the model may go on with: the last ones, all for the same organization.
   * None when they do not say, which counts as another one.
   */
  readonly restored: <M extends { readonly askedFor?: UniworkAskedFor | undefined }>(
    saved: readonly M[],
  ) => M[]
  /** told when `begin` left a conversation */
  readonly onLeft: (listener: () => void) => () => void
}

const named = (who: UniworkAskedFor | undefined): who is UniworkAskedFor =>
  Boolean(who?.account && who.org)

/** both known, and not the same */
export const otherUniwork = (a: UniworkAskedFor, b: UniworkAskedFor): boolean =>
  (!!a.account && !!b.account && a.account !== b.account) || (!!a.org && !!b.org && a.org !== b.org)

export function createUniworkConversation(
  shown: () => UniworkSubject | undefined,
): UniworkConversation {
  let asked: UniworkAskedFor | undefined
  /** what is on screen was saved and does not say whom it was for */
  let unsaid = false
  const listeners = new Set<() => void>()
  const now = (): UniworkAskedFor => ({
    account: shown()?.account ?? '',
    org: shown()?.org ?? '',
  })
  const elsewhere = (): boolean =>
    (unsaid && named(now())) || (!!asked && otherUniwork(asked, now()))
  return {
    elsewhere,
    begin: (leave) => {
      if (elsewhere()) {
        leave()
        for (const listener of listeners) listener()
        asked = undefined
      }
      unsaid = false
      const { account, org } = now()
      asked = { account: account || asked?.account || '', org: org || asked?.org || '' }
    },
    forget: () => {
      asked = undefined
      unsaid = false
    },
    sign: (role) => {
      const who = role === 'user' ? now() : asked
      return named(who) ? { askedFor: { account: who.account, org: who.org } } : {}
    },
    restored: (saved) => {
      const last = saved.at(-1)?.askedFor
      if (!named(last)) {
        unsaid ||= saved.length > 0 && !asked
        return []
      }
      if (asked && otherUniwork(asked, last)) return []
      asked = { account: last.account, org: last.org }
      let from = saved.length
      for (; from > 0; from--) {
        const who = saved[from - 1]!.askedFor
        if (!named(who) || otherUniwork(who, last)) break
      }
      return saved.slice(from)
    },
    onLeft: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
