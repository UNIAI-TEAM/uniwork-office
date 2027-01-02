/**
 * Platform services the session core needs but must not import itself: the session
 * module is bundled into the web frame as well as Electron main, so anything that
 * reaches Node, Electron or the machine's font files is injected here by the host
 * (Electron main configures it from session-state.ts; the web frame from its bridge).
 */
import {
  HeuristicMetrics,
  type FontMetricsProvider,
  type RenderSlide,
} from '@genoffice/pptx-render'
import type { OpenedPptx } from '@genoffice/pptx-engine'
import type { DeckHistoryState } from '../shared/ipc'
import type { Session } from './state'

/** Push notifications from the session to the renderer(s) attached to it. */
export interface SessionEventSink {
  /** slides:history-changed — the undo/redo button states of every attached client */
  historyChanged(clientIds: number[], state: DeckHistoryState): void
  /** slides:deck-changed — render state for a session shared by two or more clients */
  deckChanged(
    clientIds: number[],
    payload: { slides: RenderSlide[]; size: { cx: number; cy: number }; order?: string[] },
  ): void
  /** slides:read-only-blocked — an edit reached a read-only deck: its windows say why nothing happened */
  readOnlyBlocked?(clientIds: number[]): void
  /** slides:read-only — another window of the same presentation turned read-only on or off */
  readOnlyChanged?(clientIds: number[], readOnly: boolean): void
}

export interface DecodedImage {
  png: Uint8Array
  width: number
  height: number
}

export interface SessionPlatform {
  /** Text metrics for layout (desktop: system font files; web: canvas measurement). */
  createFontMetrics(): FontMetricsProvider
  /** The presenter window an audience window belongs to; absent where shows have no second window */
  presenterOf?(clientId: number): number | undefined
  /** Pixel size of a picture the header readers cannot tell; null when unsupported */
  imageSize?(bytes: Uint8Array): { width: number; height: number } | null
  /** Unzip a gzipped metafile (.emz / .wmz), bounded; absent where the host cannot */
  gunzip?(bytes: Uint8Array): Uint8Array
  /** The local path a file link of Action Settings names, null when it may not be linked; absent where links stay as they are */
  actionFilePath?(target: string, deckPath: string | null): string | null
  /** TIFF → PNG for display (Chromium cannot decode TIFF); null when unsupported. */
  decodeTiff(bytes: Uint8Array): DecodedImage | null
  /** Run after the current task (coalesces history/deck notifications). */
  defer(fn: () => void): void
  events: SessionEventSink
  /** Pixel density for bitmaps without a dpi tag (picture-frame.ts pictureDpiFor) */
  defaultPictureDpi: number
  /** A deck was opened from bytes (open.ts): register its embedded fonts before the first layout */
  deckOpened?(opened: OpenedPptx): void
  /** Optional lazy media URL resolver (desktop: genoffice-slide-media:// scheme; web: undefined, falls back to data: URLs). */
  mediaUrl?(opened: OpenedPptx, mediaRef: string, slidePath?: string): string | undefined
  /** Optional media source pruning hook run when history settles (desktop: pruneMediaSources). */
  pruneMedia?(session: Session): void
}

const platform: SessionPlatform = {
  createFontMetrics: () => new HeuristicMetrics(),
  decodeTiff: () => null,
  defer: (fn) => void setTimeout(fn, 0),
  events: { historyChanged: () => {}, deckChanged: () => {} },
  defaultPictureDpi: 96,
}

export function configureSessionPlatform(next: Partial<SessionPlatform>): void {
  Object.assign(platform, next)
  fontMetrics = null
}

export function sessionPlatform(): SessionPlatform {
  return platform
}

/** Text metrics (lazily built, shared by every session; unmatched fonts fall back to heuristics per run). */
let fontMetrics: FontMetricsProvider | null = null
export function getFontMetrics(): FontMetricsProvider {
  if (!fontMetrics) fontMetrics = platform.createFontMetrics()
  return fontMetrics
}

/** Drop the cached metrics so the next layout rebuilds them (font store changed). */
export function resetFontMetricsCache(): void {
  fontMetrics = null
}
