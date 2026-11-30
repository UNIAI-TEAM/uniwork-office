/**
 * The capability object pattern (generic bridge piece, GO-B4/B5/B6; extracted from install.ts).
 *
 * A renderer reads its capabilities once from its preload global (Docs:
 * `window.desktop.capabilities` via apps/docs/src/renderer/capabilities.ts `cap()`) and keeps
 * the object reference. The bridge therefore hands out ONE mutable object: the web defaults
 * (everything desktop-only off) are in it from the start, and the host grants from `init`
 * (frame ∩ host) are assigned into the same object when the handshake completes. Boot waits
 * (bounded) for `init`, so the grants land before the first render.
 */
import { isReadOnlyProfile, type Capabilities } from '../protocol/types'
import type { FramePort } from './frame-port'

const READ_ONLY_DISABLED_CAPS = [
  'save',
  'saveAs',
  'saveCopy',
  'edit',
  'htmlVisualEdit',
  'exportHtml',
] as const

const PAGES_ONLY_DISABLED_CAPS = [
  'ai',
  'uniworkAi',
  'webSearch',
  'imageSearch',
  'imageGeneration',
] as const

export function createCapabilityObject<C extends object>(
  defaults: Readonly<C>,
  port: Pick<FramePort, 'whenInitialized'>,
  grants: (granted: Capabilities | undefined) => Partial<C> = () => ({}),
): C {
  const caps = { ...defaults } as C
  port
    .whenInitialized()
    .then((session) => {
      Object.assign(caps, grants(session.capabilities))
      if (isReadOnlyProfile(session)) {
        const record = caps as Record<string, unknown>
        for (const key of READ_ONLY_DISABLED_CAPS) {
          if (key in record) record[key] = false
        }
        // the one flag that says "profile" itself (a view-only user without it keeps the document's
        // own comments); only objects that declare the key carry it
        if ('readOnlyProfile' in record) record.readOnlyProfile = true
      }
      // the host page draws the save button and save label (init.chrome.save, UNI-2918); only a
      // frame that offered `save` in ready.hostChrome gets it, so the key is set without a default
      if (session.chrome?.save === 'host') (caps as Record<string, unknown>).saveChrome = false
      // the page-only view (init.chrome.pages, UNI-2923) has no AI panel or rail: set even where the
      // defaults lack a key, because cap() reads an absent key as on
      if (session.chrome?.pages === 'only') {
        for (const key of PAGES_ONLY_DISABLED_CAPS) (caps as Record<string, unknown>)[key] = false
      }
    })
    .catch(() => {}) // a failed handshake is reported elsewhere (bridge open flow / host)
  return caps
}

/**
 * The renderer-side check, same semantics as the Docs `cap()`: an entry is on unless its key
 * is explicitly false (Electron sets no object at all, so desktop keeps everything).
 */
export function capEnabled(caps: object | null | undefined, key: string): boolean {
  return (caps as Record<string, unknown> | null | undefined)?.[key] !== false
}
