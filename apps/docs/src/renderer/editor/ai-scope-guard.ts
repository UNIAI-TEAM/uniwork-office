import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { AttrStep, type Step } from '@tiptap/pm/transform'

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
 * while `enforcing` is on: the panel turns it on around each tool call, so the
 * user's own typing elsewhere is never blocked.
 */
export interface AiScopeRange {
  from: number
  to: number
  /** words inside one paragraph: they stay the limit whatever later happens to the paragraph */
  exact?: boolean
  /** the user removed or replaced it during the run: nothing may be read or changed any more */
  lost?: boolean
}

export interface AiScopeGuardStorage {
  /** the scope in the current document, or null when no scoped run is set up */
  range: AiScopeRange | null
  /** refuse edits outside `range` (only while an AI tool runs) */
  enforcing: boolean
  /** edits refused so far; a caller compares it around a change to tell a refused edit */
  blocked: number
  /** selections that messages were sent or queued with, followed through every change */
  kept: Map<string, AiScopeRange>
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

/**
 * Where a selection is after a change; null when it is gone: a larger replacement swallowed it, the
 * user deleted or typed over most of it, or the document was loaded again. An edit the AI makes
 * inside its own scope (`byAi`) may replace all of it, and what it adds at an edge belongs to it;
 * what the user adds at an edge does not.
 */
function carry(range: AiScopeRange, tr: Transaction, byAi: boolean): AiScopeRange | null {
  if (!tr.docChanged) return range
  if (tr.getMeta(PERM_REGIONS_LOAD)) return null
  let { from, to } = range
  let gone = false
  for (const map of tr.mapping.maps) {
    map.forEach((start, end) => {
      const cut = Math.min(end, to) - Math.max(start, from)
      if (cut <= 0) return
      if (byAi ? start <= from && end >= to && (start < from || end > to) : cut * 2 > to - from)
        gone = true
    })
    from = map.map(from, byAi ? -1 : 1)
    to = Math.max(from, map.map(to, byAi ? 1 : -1))
  }
  return gone ? null : { ...range, from, to }
}

export const AiScopeGuardExtension = Extension.create<object, AiScopeGuardStorage>({
  name: 'aiScopeGuard',
  addStorage() {
    return { range: null, enforcing: false, blocked: 0, kept: new Map() }
  },
  addProseMirrorPlugins() {
    const storage = this.storage
    return [
      new Plugin({
        key: pluginKey,
        filterTransaction: (tr) => {
          const range = storage.range
          if (!storage.enforcing || !range) return true
          if (range.lost ? !tr.docChanged : aiScopeAllows(tr, range)) return true
          storage.blocked += 1
          return false
        },
        // the range follows every change that went through, the user's included
        appendTransaction: (trs) => {
          for (const tr of trs) {
            for (const [id, range] of storage.kept) {
              const next = carry(range, tr, storage.enforcing)
              if (next && next.from < next.to) storage.kept.set(id, next)
              else storage.kept.delete(id)
            }
            const range = storage.range
            if (range && !range.lost)
              storage.range = carry(range, tr, storage.enforcing) ?? { ...range, lost: true }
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
  storage.range = { ...range }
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
  kept.set(id, { ...range })
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!)
  return id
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
