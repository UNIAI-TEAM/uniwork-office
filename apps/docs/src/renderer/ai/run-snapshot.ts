import type { Editor } from '@tiptap/core'
import type { PmNode } from '../editor/convert'
import { TABLE_TRAILING_SKIP } from '../editor/extensions'
import { PERM_REGIONS_LOAD } from '../editor/perm-regions'

/**
 * A run's rollback point. The ProseMirror tree is only part of what the AI
 * tools change: comments, headers/footers, the style table, page setup and the
 * watermark live in App state beside it and are written on save. The snapshot
 * carries both, so Roll back returns the whole document to before the run.
 */
export interface AiRunSnapshot {
  doc: PmNode
  /** opaque value from AiSideState.capture() */
  side?: unknown
}

/** one piece of App state the rollback restores (read live, written through its setter) */
export interface AiSideSlice {
  get(): unknown
  set(value: unknown): void
}

export interface AiSideState {
  capture(): unknown
  /** false when the state no longer applies (the file was saved or reloaded since) */
  restore(state: unknown): boolean
  /** whether `restore` would take this capture */
  applies(state: unknown): boolean
  /** parts whose value differs between two captures of the same file version ([] across versions) */
  changedParts?(from: unknown, to: unknown): AiSidePart[]
  /** whether two captures hold the very same values of the very same file version */
  unchanged(from: unknown, to: unknown): boolean
  /** whether two captures say the same, of one file version or across a save that re-read it */
  alike(from: unknown, to: unknown): boolean
}

/** the parts of the side state a user can name, in display order */
export const AI_SIDE_PARTS = [
  'comments',
  'headerFooter',
  'styles',
  'pageSetup',
  'watermark',
  'notes',
] as const
export type AiSidePart = (typeof AI_SIDE_PARTS)[number]

/** the part a slice belongs to (the App's slice names, dirty flags included) */
export function sidePartOf(slice: string): AiSidePart | null {
  if (slice.startsWith('comment')) return 'comments'
  if (slice.startsWith('style')) return 'styles'
  if (slice.startsWith('watermark')) return 'watermark'
  // footnotes and endnotes
  if (/^(footnotes|endnotes|notes)/.test(slice)) return 'notes'
  // before the page-setup test: sectionHfEdits is header/footer state
  if (/^(header|footer|hf|sectionHf|titlePg|evenOddHf)/.test(slice)) return 'headerFooter'
  if (/^(section|trailingStartType|pgNum)/.test(slice)) return 'pageSetup'
  return null
}

interface CapturedSide {
  key: unknown
  values: Record<string, unknown>
}

/** the values as text, without the flags of what a save still has to write */
const said = (state: unknown): string =>
  JSON.stringify((state as CapturedSide).values, (name, value: unknown) =>
    name.endsWith('Dirty') || name === 'pgNumDirtySections' ? undefined : value,
  )

/**
 * Side state over named slices. `docKey` identifies the loaded file version: a
 * save or reload re-reads the file and resets every slice from it, so a
 * pre-run capture taken against an older version is not replayed (the
 * document tree still rolls back).
 */
export function createAiSideState(
  slices: Record<string, AiSideSlice>,
  docKey: () => unknown,
): AiSideState {
  const applies = (state: unknown): boolean => (state as CapturedSide | undefined)?.key === docKey()
  return {
    applies,
    alike: (from, to) => said(from) === said(to),
    capture: (): CapturedSide => ({
      key: docKey(),
      values: Object.fromEntries(Object.entries(slices).map(([name, s]) => [name, s.get()])),
    }),
    restore: (state) => {
      const captured = state as CapturedSide | undefined
      if (!captured || !applies(captured)) return false
      for (const [name, slice] of Object.entries(slices)) {
        if (!(name in captured.values)) continue
        const value = captured.values[name]
        if (slice.get() !== value) slice.set(value)
      }
      return true
    },
    unchanged: (from, to) => {
      const a = from as CapturedSide
      const b = to as CapturedSide
      return (
        a.key === b.key && Object.keys(slices).every((n) => Object.is(a.values[n], b.values[n]))
      )
    },
    changedParts: (from, to) => {
      const a = from as CapturedSide | undefined
      const b = to as CapturedSide | undefined
      if (!a || !b || a.key !== b.key) return []
      const parts = new Set<AiSidePart>()
      for (const name of Object.keys(slices)) {
        const part = sidePartOf(name)
        if (part && a.values[name] !== b.values[name]) parts.add(part)
      }
      return AI_SIDE_PARTS.filter((p) => parts.has(p))
    },
  }
}

export function captureRunSnapshot(editor: Editor, side?: AiSideState): AiRunSnapshot {
  const doc = editor.getJSON() as PmNode
  return side ? { doc, side: side.capture() } : { doc }
}

export function restoreRunSnapshot(
  editor: Editor,
  snapshot: AiRunSnapshot,
  side?: AiSideState,
): { sideRestored: boolean } {
  editor
    .chain()
    .setMeta(TABLE_TRAILING_SKIP, true)
    .setMeta(PERM_REGIONS_LOAD, true)
    .setContent(snapshot.doc as never)
    .run()
  const sideRestored =
    side !== undefined && snapshot.side !== undefined && side.restore(snapshot.side)
  return { sideRestored }
}
