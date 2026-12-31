import type { RenderSlide } from '@genoffice/pptx-render'

/**
 * Source ids on the post-undo/redo slide that correspond to a previous selection.
 * Reparsing after a history step can reassign sourceId, so callers pass both the
 * old sourceIds and their durableIds; a selected object that no longer exists is
 * simply dropped (genoffice#3520 item 3). durableIds are per slide, so nothing is
 * selected when the step left another slide in front than the one at `partPath`.
 */
export function restoreHistorySelection(
  slide: RenderSlide | undefined,
  keep: readonly string[],
  partPath?: string,
): string[] {
  if (!slide || keep.length === 0 || (partPath && slide.partPath !== partPath)) return []
  return slide.nodes
    .filter((n) => keep.includes(n.sourceId) || (n.durableId ? keep.includes(n.durableId) : false))
    .map((n) => n.sourceId)
}
