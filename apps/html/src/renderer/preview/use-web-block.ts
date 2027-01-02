/**
 * The web block of the open document (UNI-3062): whether the copies a view or an export loads
 * are guarded (../../shared/web-block.ts), and with which allowed sites. One window holds one
 * document: once it was blocked it stays so, and takes that to every path it is saved under.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { guardDocument, safeSite, type PreviewGuard } from '../../shared/web-block'
import type { MindMark } from './mind-mark'
import { readBlocked, writeBlocked } from './web-block-store'

interface Held {
  path: string | null
  blocked: boolean
  sites: Set<string>
  mark: MindMark
}

const guardOf = (held: Held): PreviewGuard | null =>
  held.blocked || held.mark === 'marked' || held.mark === 'unknown'
    ? { sites: [...held.sites].sort() }
    : null

function createActions(held: Held, changed: () => void) {
  const persist = () => {
    if (held.blocked && held.path) writeBlocked(held.path, { sites: [...held.sites].sort() })
  }
  const guardNow = () => guardOf(held)
  return {
    persist,
    guardNow,
    /** called before the first copy of a file is pushed */
    openFile(path: string | null): void {
      held.path = path
      const stored = path ? readBlocked(path) : null
      if (!stored) return
      held.blocked = true
      for (const site of stored.sites) held.sites.add(site)
      changed()
    },
    allow(sites: readonly string[]): void {
      for (const site of sites) held.sites.add(site)
      persist()
      changed()
    },
    /** the arguments of `htmlApi.updatePreview`: one alone for a page that is not guarded */
    preview(text: string): [text: string, guard?: PreviewGuard] {
      const guard = guardNow()
      return guard ? [guardDocument(text, guard), guard] : [text]
    },
    /** the mirror of a page the AI is writing loads too */
    draft(html: string | null): string | null {
      const guard = guardNow()
      return html === null || !guard ? html : guardDocument(html, guard)
    },
    /** what an export or print request says of the guard */
    request(): { guard?: PreviewGuard } {
      const guard = guardNow()
      return guard ? { guard } : {}
    },
    /** a link the page (or a script forging the inspector) asks the app to open */
    mayOpen(href: string): boolean {
      const guard = guardNow()
      if (!guard) return true
      const site = safeSite(href)
      return !!site && guard.sites.includes(site)
    },
    /** a picture the app itself would fetch for the page */
    mayFetch(src: string): boolean {
      const guard = guardNow()
      if (!guard || !/^https?:/i.test(src)) return true
      const site = safeSite(src)
      return !!site && guard.sites.includes(site)
    },
  }
}

export type WebBlock = ReturnType<typeof createActions> & {
  /** changes with the guard: a loaded view is stale then */
  key: string
  /** the note about what is not loaded belongs to a file that is blocked, not to one being read */
  noted: boolean
  sites: readonly string[]
}

export function useWebBlock(mindMark: MindMark, path: string | null): WebBlock {
  const held = useRef<Held>({ path: null, blocked: false, sites: new Set(), mark: mindMark })
  // read by callbacks made in earlier renders, and by a push that runs in this one
  held.current.mark = mindMark
  if (mindMark === 'marked') held.current.blocked = true
  const [, setRevision] = useState(0)
  const actions = useMemo(() => createActions(held.current, () => setRevision((n) => n + 1)), [])
  useLayoutEffect(() => {
    if (path !== null) held.current.path = path
    actions.persist()
  }, [mindMark, path, actions])
  const guard = actions.guardNow()
  return {
    ...actions,
    key: guard ? JSON.stringify(guard.sites) : '',
    noted: held.current.blocked,
    sites: guard?.sites ?? [],
  }
}

/**
 * Replace the loaded view when the guard changes, before anything else of that render is drawn:
 * `repush` pushes the current text under the new guard and reloads the frame. Returns whether the
 * frame that holds that copy is a guarded one (no popups, no forms).
 */
export function useGuardedView(key: string, ready: boolean, repush: () => void): boolean {
  const [guarded, setGuarded] = useState(false)
  const applied = useRef('')
  useLayoutEffect(() => {
    if (!ready || applied.current === key) return
    applied.current = key
    repush()
    setGuarded(key !== '')
  }, [key, ready, repush])
  return guarded
}
