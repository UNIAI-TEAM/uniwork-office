import { useState } from 'react'
import { createUniworkConversation, type UniworkConversation } from './conversation'
import type { UniworkSubject } from './notice'

/**
 * What became of what a permission was given for: `changed` (organization, file) gives the text back
 * to the box, `stranger` (another account) gives nothing back to anybody. `unsettled`: no account is
 * known where there was one (signed out, its organization chosen again); nothing starts, and what can
 * wait waits
 */
export type UniworkPermit = 'same' | 'changed' | 'stranger' | 'unsettled'

/**
 * The UniWork disclosure gate of one AI panel, shared by every way a message can leave for UniWork
 * AI (Send, presets, retry, continue, the queue pump). The composer feeds it through the
 * `onSendBlockedChange` / `registerBlockedHandler` props of `AiComposerUniworkProps`; the panel
 * asks it at the single send entry every path goes through.
 *
 * The composer is not mounted while the panel is collapsed to its rail, yet a ribbon action can
 * still fire a send then. So the panel also reports its own state (`setPanelBlocked`, computed
 * from the same ack key during render); the gate blocks when either side says so.
 *
 * Between a permission and the start of its run a panel reads things (settings, selection, image
 * bytes). It takes a `permit` with the permission and asks it once more before the loop starts.
 *
 * A refusal while the panel is collapsed has nobody to speak to: the composer is unmounted or
 * hidden. The gate then asks the panel to expand (`setPanelOpen`'s callback), remembers the
 * refusal, and the panel replays it with `flushPendingRefusal` once it is open and its composer
 * has registered, so the reason is announced and the disclosure focused exactly as for Send.
 */
export interface UniworkSendGate {
  /** whose conversation the panel holds */
  readonly conversation: UniworkConversation
  /** `uniwork.onSendBlockedChange` of the composer */
  readonly onSendBlockedChange: (blocked: boolean) => void
  /** `uniwork.registerBlockedHandler` of the composer: what a refused user action does */
  readonly registerBlockedHandler: (handler: (() => void) | null) => void
  /** The panel's own view, independent of the composer being mounted (UniWork picked and unacked) */
  readonly setPanelBlocked: (blocked: boolean, subject?: UniworkSubject) => void
  /**
   * Keeps whom and what the panel shows now; the function returned compares it with what the panel
   * shows when called. A field that was not known is not compared.
   */
  readonly permit: () => () => UniworkPermit
  /**
   * Runs `act` under a permit given earlier (Enter into the queue): the `permit` taken in it is
   * that one.
   */
  readonly under: <T>(given: () => UniworkPermit, act: () => T) => T
  /**
   * The panel's visibility and how to expand it (a no-op for an open panel). Call it during render,
   * as `setPanelBlocked`.
   */
  readonly setPanelOpen: (open: boolean, expand?: () => void) => void
  /**
   * Replay a refusal that arrived while collapsed: announce + focus through the composer handler.
   * Call it from an effect that runs when the panel opens (after the composer's own effects).
   */
  readonly flushPendingRefusal: () => void
  /** True while the disclosure blocks Send. Silent: use it from the queue pump */
  readonly isBlocked: () => boolean
  /**
   * For a user-initiated entry (preset, retry, continue): true when the disclosure blocks the
   * send, after announcing the needs-ack line and focusing the disclosure, as Send does. While
   * the panel is collapsed it expands the panel first and announces once it is open.
   */
  readonly refuse: () => boolean
}

export function createUniworkSendGate(): UniworkSendGate {
  let composerBlocked = false
  let panelBlocked = false
  /** the last account known, with its organization, and the file shown */
  let shown: UniworkSubject | undefined
  let away = false
  let carried: (() => UniworkPermit) | undefined
  let handler: (() => void) | null = null
  let panelOpen = true
  let expand: (() => void) | undefined
  let pendingRefusal = false
  return {
    conversation: createUniworkConversation(() => shown),
    onSendBlockedChange: (next) => {
      composerBlocked = next
    },
    setPanelBlocked: (next, subject) => {
      panelBlocked = next
      away = !!subject && !subject.account && !!shown?.account
      // a permit taken meanwhile is for whom was shown before, and for the file shown now
      shown = away ? { ...shown!, path: subject!.path } : subject
      // acknowledged before the panel opened: nothing left to announce
      if (!next && !composerBlocked) pendingRefusal = false
    },
    under: (given, act) => {
      carried = given
      try {
        return act()
      } finally {
        carried = undefined
      }
    },
    permit: () => {
      if (carried) return carried
      const given = shown
      return () => {
        if (!given || !shown) return 'same'
        if (away) return 'unsettled'
        const { account, org, path } = shown
        if (given.account && account !== given.account) return 'stranger'
        // an organization is empty while it is asked again, which is not another one
        if (given.org && org && org !== given.org) return 'changed'
        return given.path && path !== given.path ? 'changed' : 'same'
      }
    },
    setPanelOpen: (open, onExpand) => {
      panelOpen = open
      expand = onExpand
    },
    flushPendingRefusal: () => {
      if (!pendingRefusal || !panelOpen) return
      pendingRefusal = false
      if (composerBlocked || panelBlocked) handler?.()
    },
    registerBlockedHandler: (next) => {
      handler = next
    },
    isBlocked: () => composerBlocked || panelBlocked,
    refuse: () => {
      if (!composerBlocked && !panelBlocked) return false
      if (!panelOpen) {
        pendingRefusal = true
        expand?.()
        return true
      }
      handler?.()
      return true
    },
  }
}

/** One gate per panel instance (stable across renders). */
export function useUniworkSendGate(): UniworkSendGate {
  return useState(createUniworkSendGate)[0]
}
