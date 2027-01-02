import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'
import { AttrStep, type Step } from '@tiptap/pm/transform'

import { ANCHOR_REBASE_META, type AnchorRebaseMeta } from './anchor-rebase'
import { PERM_REGIONS_LOAD } from './perm-regions'
import { PHASED_APPEND } from './streaming-tail-guard'

/**
 * The AI panel's "Selection only" scope (genspark-ai/genoffice#3161): while the
 * agent runs a tool in that mode, every edit must stay inside the blocks the
 * user selected, so the rest of the document is unchanged byte for byte.
 *
 * The range is the span of the selected top-level blocks. It follows every
 * change (an insertion of the AI at either edge widens it, so a block it adds
 * next to the selection stays editable). Edits are refused only
 * while `enforcing` is on, and it is on only for the synchronous stretches in
 * which a tool writes (never across a tool's await), so the user's own typing
 * elsewhere is never blocked, also while a download or a search is pending.
 */
export interface AiScopeRange {
  from: number
  to: number
  /** words inside one paragraph: they stay the limit whatever later happens to the paragraph */
  exact?: boolean
  /** the user removed or replaced it during the run: nothing may be read or changed any more */
  lost?: boolean
  /** letters and objects it held when it was set, and how many the user has not removed since */
  size?: number
  left?: number
  /** no selection: only where the caret stood */
  caret?: boolean
}

export interface AiScopeGuardStorage {
  /** the scope in the current document, or null when no scoped run is set up */
  range: AiScopeRange | null
  /** refuse edits outside `range` (only while an AI tool is writing) */
  enforcing: boolean
  /** edits refused so far; a caller compares it around a change to tell a refused edit */
  blocked: number
  /** selections that messages were sent or queued with, followed through every change */
  kept: Map<string, AiScopeRange>
  /** edits let through while enforcing; with `blocked` it tells a refused edit from a partial one */
  applied: number
}

declare module '@tiptap/core' {
  interface Storage {
    aiScopeGuard: AiScopeGuardStorage
  }
}

const pluginKey = new PluginKey('aiScopeGuard')

function stepInside(step: Step, range: AiScopeRange): boolean {
  // the "changed by AI" highlight of the block around the selected words: on screen only
  if (step instanceof AttrStep && step.attr === 'aiChanged') return true
  if (step instanceof AttrStep) return step.pos >= range.from && step.pos < range.to
  const span = step as { from?: unknown; to?: unknown }
  if (typeof span.from === 'number' && typeof span.to === 'number') {
    return span.from >= range.from && span.to <= range.to
  }
  // document attributes and anything else without a range lie outside every scope
  return false
}

/** every step of `tr` stays inside `range` (mapped step by step through the transaction) */
export function aiScopeAllows(tr: Transaction, range: AiScopeRange): boolean {
  if (!tr.docChanged) return true
  // a whole-document load (reload, AI rollback) and the streamed tail of a phased open are not edits
  if (tr.getMeta(PERM_REGIONS_LOAD) || tr.getMeta(PHASED_APPEND)) return true
  // follow-ups the editor appends to an allowed edit (normalizations)
  if (tr.getMeta('appendedTransaction')) return true
  let current = range
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i]!
    if (!stepInside(step, current)) return false
    const map = step.getMap()
    current = { from: map.map(current.from, -1), to: map.map(current.to, 1) }
  }
  return true
}

/** letters and objects (pictures, breaks) between two positions; paragraph boundaries do not count */
const contentSize = (doc: PmNode, from: number, to: number): number =>
  from < to ? doc.textBetween(from, to, '', '\ufffc').length : 0

/** a range with its content counted, so that later removals can be told from what was selected */
function counted(doc: PmNode, range: AiScopeRange): AiScopeRange {
  const size = contentSize(doc, range.from, range.to)
  return { ...range, size, left: size }
}

/**
 * Where a selection is after a change; null when it is gone: the document was loaded again, or the
 * user removed more than half of what was selected, at once or bit by bit. An edit the AI makes
 * inside its own scope (`byAi`) may replace all of it, and what it adds at an edge belongs to it;
 * what the user adds at an edge does not. What the user removed stays counted through AI edits,
 * until the AI has rewritten the whole selection.
 */
function carry(range: AiScopeRange, tr: Transaction, byAi: boolean): AiScopeRange | null {
  if (!tr.docChanged) return range
  // a save or an undo re-pointing blocks at the file changes no text and moves nothing
  const anchors = (tr.getMeta(ANCHOR_REBASE_META) as AnchorRebaseMeta | undefined)?.kind
  if (anchors === 'transition' || anchors === 'remap') return range
  if (tr.getMeta(PERM_REGIONS_LOAD)) return null
  let { from, to } = range
  let size = range.size ?? contentSize(tr.before, from, to)
  let left = range.left ?? size
  let gone = false
  tr.mapping.maps.forEach((map, i) => {
    const before = tr.docs[i]!
    const whole = contentSize(before, from, to)
    let rewritten = false
    map.forEach((start, end) => {
      const cut = contentSize(before, Math.max(start, from), Math.min(end, to))
      left -= cut
      if (byAi) {
        if (start <= from && end >= to && (start < from || end > to)) gone = true
        // what the AI adds is not counted: it must not make up for what the user removed
        size -= cut
        if (start <= to && end >= from && cut === whole) rewritten = true
      } else if (size === 0 && start < to && end > from) {
        // nothing was in it: whatever comes in is not what was selected
        gone = true
      }
    })
    from = map.map(from, byAi ? -1 : 1)
    to = Math.max(from, map.map(to, byAi ? 1 : -1))
    // all of it is the AI's now: count from here
    if (rewritten) size = left = contentSize(tr.docs[i + 1] ?? tr.doc, from, to)
  })
  if (gone || left * 2 < size) return null
  return { ...range, from, to, size, left }
}

/** A caret goes with what is written around it; null once what it stood in was written over, or
 * the document loaded again, as `carry` has it for a selection */
function caretAfter(range: AiScopeRange, tr: Transaction): AiScopeRange | null {
  if (!tr.docChanged) return range
  const anchors = (tr.getMeta(ANCHOR_REBASE_META) as AnchorRebaseMeta | undefined)?.kind
  if (anchors === 'transition' || anchors === 'remap') return range
  if (tr.getMeta(PERM_REGIONS_LOAD)) return null
  let at = range.from
  let gone = false
  for (const map of tr.mapping.maps) {
    map.forEach((start, end) => {
      if (start < at && end > at) gone = true
    })
    at = map.map(at)
  }
  return gone ? null : { ...range, from: at, to: at }
}

export const AiScopeGuardExtension = Extension.create<object, AiScopeGuardStorage>({
  name: 'aiScopeGuard',
  addStorage() {
    return { range: null, enforcing: false, blocked: 0, applied: 0, kept: new Map() }
  },
  addProseMirrorPlugins() {
    const storage = this.storage
    return [
      new Plugin({
        key: pluginKey,
        filterTransaction: (tr) => {
          const range = storage.range
          if (!storage.enforcing || !range) return true
          if (range.lost ? !tr.docChanged : aiScopeAllows(tr, range)) {
            if (tr.docChanged) storage.applied += 1
            return true
          }
          storage.blocked += 1
          return false
        },
        // the range follows every change that went through, the user's included
        appendTransaction: (trs) => {
          for (const tr of trs) {
            const active = storage.range
            for (const [id, range] of storage.kept) {
              // an AI edit stays in the scope of its run: beside it, a queued selection takes in nothing
              const shared = !!active && active.from < range.to && active.to > range.from
              const next = range.caret
                ? caretAfter(range, tr)
                : carry(range, tr, storage.enforcing && shared)
              if (next && (next.caret || next.from < next.to)) storage.kept.set(id, next)
              else storage.kept.delete(id)
            }
            if (active && !active.lost)
              storage.range = carry(active, tr, storage.enforcing) ?? { ...active, lost: true }
          }
          return null
        },
      }),
    ]
  },
})

/** set up the scope for a run: what may be changed, in document positions */
export function setAiScope(editor: Editor, range: AiScopeRange): void {
  const storage = editor.storage.aiScopeGuard
  if (!storage) return
  storage.range = counted(editor.state.doc, range)
  storage.enforcing = false
}

/**
 * One write of a tool that waited (a download): the guard is on for the write alone, so the user
 * can go on typing elsewhere during the wait. True when the write was refused.
 */
export function writeInAiScope(editor: Editor, write: () => void): boolean {
  const storage = editor.storage.aiScopeGuard
  if (!storage?.range) {
    write()
    return false
  }
  const before = storage.blocked
  const was = storage.enforcing
  storage.enforcing = true
  try {
    write()
  } finally {
    storage.enforcing = was
  }
  return storage.blocked > before
}

const KEPT_MAX = 100
let nextKept = 0

/** remember what a message was sent with; the id finds it again after later edits */
export function keepAiScope(editor: Editor, range: AiScopeRange): string | null {
  const kept = editor.storage.aiScopeGuard?.kept
  if (!kept) return null
  const id = `s${++nextKept}`
  kept.set(id, counted(editor.state.doc, range))
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!)
  return id
}

/** keeps where the caret stands, for a question asked with nothing selected; as `keepAiScope` */
export function keepAiCaret(editor: Editor, at: number): string | null {
  return keepAiScope(editor, { from: at, to: at, caret: true })
}

/** where a kept selection is now; null once it was deleted, or replaced with more around it */
export function keptAiScope(editor: Editor, id: string | undefined): AiScopeRange | null {
  return (id && editor.storage.aiScopeGuard?.kept.get(id)) || null
}

export function clearAiScope(editor: Editor): void {
  const storage = editor.storage.aiScopeGuard
  if (!storage) return
  storage.range = null
  storage.enforcing = false
}

/**
 * Run a synchronous write of an AI tool with the scope enforced. A tool that
 * awaits before it writes wraps the write in this: the guard is off while it
 * waits.
 */
export function withAiScopeEnforced<T>(editor: Editor, write: () => T): T {
  const storage = editor.storage.aiScopeGuard
  if (!storage?.range) return write()
  const before = storage.enforcing
  storage.enforcing = true
  try {
    return write()
  } finally {
    storage.enforcing = before
  }
}

/** the scoped range now, or null when no scoped run is set up */
export function aiScopeRange(editor: Editor): AiScopeRange | null {
  return editor.storage.aiScopeGuard?.range ?? null
}

/** the live selection lies inside a kept one: its highlight says what the run is about */
export function selectionInScope(editor: Editor, id: string | undefined): boolean {
  const range = keptAiScope(editor, id)
  const { from, to } = editor.state.selection
  return range !== null && from >= range.from && to <= range.to
}
