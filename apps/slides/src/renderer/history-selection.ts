import type { RenderNode, RenderSlide } from '@genoffice/pptx-render'

/** What to look for again after an undo/redo step; both sourceIds and durableIds. */
export interface HistorySelection {
  ids: string[]
  /** The entered group (in-group editing), empty when none was entered */
  groupIds: string[]
}

export function captureHistorySelection(
  slide: RenderSlide | undefined,
  selectedIds: readonly string[],
  enteredGroupId: string | null,
): HistorySelection {
  const top = slide?.nodes ?? []
  const group = top.find((n) => n.sourceId === enteredGroupId)
  const nodes = group?.type === 'group' ? [...group.children, ...top] : top
  const withDurable = (ids: readonly string[]) => [
    ...ids,
    ...nodes.filter((n) => ids.includes(n.sourceId) && n.durableId).map((n) => n.durableId!),
  ]
  return {
    ids: withDurable(selectedIds),
    groupIds: group?.type === 'group' ? withDurable([group.sourceId]) : [],
  }
}

/**
 * The selection and entered group on the post-undo/redo slide that correspond to
 * the captured ones. Reparsing after a history step can reassign sourceId, hence
 * the durableIds; an object that no longer exists is simply dropped
 * (genoffice#3520 item 3). durableIds are per slide, so nothing is restored when
 * the step left another slide in front than the one at `partPath`.
 */
export function restoreHistorySelection(
  slide: RenderSlide | undefined,
  keep: HistorySelection,
  partPath?: string,
): { selectedIds: string[]; enteredGroupId: string | null } {
  if (!slide || (partPath && slide.partPath !== partPath)) {
    return { selectedIds: [], enteredGroupId: null }
  }
  const matches = (n: RenderNode, ids: readonly string[]) =>
    ids.includes(n.sourceId) || (n.durableId ? ids.includes(n.durableId) : false)
  const group = slide.nodes.find((n) => n.type === 'group' && matches(n, keep.groupIds))
  // Top level is searched too: a dissolved group leaves its children there
  const nodes = group?.type === 'group' ? [...group.children, ...slide.nodes] : slide.nodes
  return {
    selectedIds: nodes.filter((n) => matches(n, keep.ids)).map((n) => n.sourceId),
    enteredGroupId: group?.sourceId ?? null,
  }
}
