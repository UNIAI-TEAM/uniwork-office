import {
  CommandType,
  FOCUSING_EDITOR_INPUT_FORMULA,
  ICommandService,
  IUniverInstanceService,
  RANGE_DIRECTION,
  type ICommand,
} from '@univerjs/core'
import {
  DocSelectionManagerService,
  IShortcutService,
  KeyCode,
  MetaKeys,
  whenSheetEditorActivated,
} from '@univerjs/preset-sheets-core'
import type { UniverRuntime } from './univer-state'

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
const isToken = (char: string) => char !== '\t' && char.charCodeAt(0) < 32

/** Univer ends each editor stream with CR/LF. Embedded paragraph/document tokens
 * separate navigation spans; tabs and punctuation separate words within a span. */
export function wordJumpOffset(stream: string, offset: number, dir: -1 | 1): number {
  const limit = Math.max(0, stream.length - 2)
  const from = Math.max(0, Math.min(offset, limit))
  if (dir === 1) {
    if (from === limit) return limit
    if (isToken(stream[from]!)) {
      let next = from + 1
      while (next < limit && isToken(stream[next]!)) next++
      return next
    }
  }
  let at = from
  if (dir === -1) {
    while (at > 0 && isToken(stream[at - 1]!)) at--
    if (at === 0) return 0
  }
  let start = at
  let end = at
  while (start > 0 && !isToken(stream[start - 1]!)) start--
  while (end < limit && !isToken(stream[end]!)) end++
  let previous = start
  for (const part of segmenter.segment(stream.slice(start, end))) {
    if (!part.isWordLike) continue
    const word = start + part.index
    if (dir === 1 && word > at) return word
    if (dir === -1 && word >= at) break
    previous = word
  }
  return dir === 1 ? end : previous
}

export function registerEditorWordJump(runtime: UniverRuntime): void {
  const injector = runtime.univer.__getInjector()
  const commandService = injector.get(ICommandService)
  const shortcuts = injector.get(IShortcutService)
  // replaceTextRanges normalizes the endpoints. Remember the fixed end of a
  // Shift selection while consecutive presses continue that selection.
  let last: { unit: string; anchor: number; start: number; end: number } | null = null
  const move: ICommand<{ dir: -1 | 1; extend: boolean }> = {
    id: 'genoffice.command.editor-move-word',
    type: CommandType.COMMAND,
    handler(accessor, params) {
      if (!params) return false
      const selections = accessor.get(DocSelectionManagerService)
      const active = selections.getActiveTextRange()
      const doc = accessor.get(IUniverInstanceService).getCurrentUniverDocInstance()
      if (!active || !doc) return false
      const text = doc.getSelfOrHeaderFooterModel(active.segmentId).getBody()?.dataStream
      if (!text) return false
      const { dir, extend } = params
      const { startOffset: start, endOffset: end, style } = active
      if (start == null || end == null) return false
      const unit = doc.getUnitId()
      const anchor =
        last?.unit === unit && last.start === start && last.end === end
          ? last.anchor
          : active.direction === RANGE_DIRECTION.BACKWARD
            ? end
            : start
      const focus = extend ? (anchor === start ? end : start) : dir === 1 ? end : start
      const target = wordJumpOffset(text, focus, dir)
      const first = extend ? Math.min(anchor, target) : target
      const final = extend ? Math.max(anchor, target) : target
      last = extend ? { unit, anchor, start: first, end: final } : null
      selections.replaceTextRanges(
        [{ startOffset: first, endOffset: final, ...(style ? { style } : {}) }],
        false,
      )
      return true
    },
  }
  commandService.registerCommand(move)
  for (const dir of [-1, 1] as const) {
    const key = dir === -1 ? KeyCode.ARROW_LEFT : KeyCode.ARROW_RIGHT
    for (const extend of [false, true]) {
      const shift = extend ? MetaKeys.SHIFT : 0
      shortcuts.registerShortcut({
        id: move.id,
        binding: key | MetaKeys.CTRL_COMMAND | shift,
        mac: key | MetaKeys.ALT | shift,
        // The formula picker handles arrow bindings at priority 900. Let it
        // keep reference navigation, and let grid navigation keep its own keys.
        priority: 1000,
        preconditions: (ctx) =>
          whenSheetEditorActivated(ctx) && !ctx.getContextValue(FOCUSING_EDITOR_INPUT_FORMULA),
        staticParameters: { dir, extend },
      })
    }
  }
}
