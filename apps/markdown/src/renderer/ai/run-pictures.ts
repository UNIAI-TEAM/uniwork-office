/**
 * The pictures a run saved beside the document follow its undo step: Ctrl/Cmd+Z of the run drops
 * the pending files, and a redo writes them back first (same names, same bytes), so the markup
 * never points at nothing. When they cannot be written back the redo stays refused.
 */
import type { Editor } from '@tiptap/core'
import { redoDepth, undoDepth } from '@tiptap/pm/history'
import { onRunHistoryChange, runHistoryOf } from '../editor/aiRunHistory'

/** the oldest runs let go of their bytes (their redo then stays refused) */
const KEPT_RUNS = 20

/** `assets/pic%201.png` → `pic 1.png`: the owned-asset name the main process tracks */
function assetFileName(rel: string): string {
  const last = rel.slice(rel.lastIndexOf('/') + 1)
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

export interface RunPictures {
  /** a run begins: what it saves from now on is its own */
  begin(runId: string): void
  /** a picture the run saved */
  remember(rel: string, base64: string): void
  /** stop listening to the editor */
  dispose(): void
}

export function createRunPictures(
  editor: Editor,
  /** a redo was refused because the run's picture could not be put back */
  onRefused: (refused: boolean) => void,
): RunPictures {
  let current: string | null = null
  const files = new Map<string, Map<string, string>>()
  /** runs whose pictures an undo discarded: their redo waits until the files are written back */
  const discarded = new Set<string>()
  const restoring = new Set<string>()

  const restore = (runId: string): void => {
    if (restoring.has(runId)) return
    const saved = files.get(runId)
    const write = window.markdownApi?.restorePendingAssets
    if (!write || !saved) {
      onRefused(true)
      return
    }
    const wanted = [...saved].map(([name, base64]) => ({ name, base64 }))
    // the retry only runs while the history stands where the refused redo found it
    const depths = [undoDepth(editor.state), redoDepth(editor.state)]
    restoring.add(runId)
    void Promise.resolve(write(wanted))
      .then((result) => {
        if (result.errors.length > 0 || result.restored.length < wanted.length) {
          onRefused(true)
          return
        }
        onRefused(false)
        discarded.delete(runId)
        if (editor.isDestroyed) return
        if (undoDepth(editor.state) === depths[0] && redoDepth(editor.state) === depths[1]) {
          editor.commands.redo()
        }
      })
      .catch(() => onRefused(true))
      .finally(() => restoring.delete(runId))
  }

  const stop = onRunHistoryChange(editor, ({ runId, direction }) => {
    const names = [...(files.get(runId)?.keys() ?? [])]
    if (direction !== 'undo' || names.length === 0) return
    discarded.add(runId)
    // only files a run saved are named, and the main process drops what is still pending
    void Promise.resolve(window.markdownApi?.discardPendingAssets?.(names))
      .then((result) => {
        // a host that keeps no pending files deleted nothing: a redo has nothing to write back
        if (!result?.deleted.length) discarded.delete(runId)
      })
      .catch(() => {})
  })
  runHistoryOf(editor).refuseRedo((runId) => {
    if (!discarded.has(runId)) return false
    restore(runId)
    return true
  })

  return {
    begin(runId) {
      current = runId
    },
    remember(rel, base64) {
      if (!current) return
      const saved = files.get(current) ?? new Map<string, string>()
      saved.set(assetFileName(rel), base64)
      files.delete(current)
      files.set(current, saved)
      while (files.size > KEPT_RUNS) files.delete(files.keys().next().value!)
    },
    dispose() {
      stop()
      if (!editor.isDestroyed) runHistoryOf(editor).refuseRedo(null)
    },
  }
}
