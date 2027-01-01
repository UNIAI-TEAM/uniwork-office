import type { Editor } from '@tiptap/core'
import type { AgentToolCall } from '@genoffice/agent-core'
import { t } from '../i18n/locale'
import type { AiScopeRange } from '../editor/ai-scope-guard'
import { resolveCommentAnchor } from './comment-ops'
import { blockRangePositions, buildSelectionOnlyContext, getSelectionScope } from './protocol'
import { markDocSeen, type ToolExecution } from './tools'

/**
 * "Selection only" runs (genspark-ai/genoffice#3161): what the agent may do
 * while the request is limited to the user's selection.
 *
 * Edits to the document body go through the editor and are held inside the
 * selected blocks by the scope guard (editor/ai-scope-guard.ts). These tools
 * change what lies outside the body (headers and footers, page setup and
 * sections, the watermark, the style catalog, comment threads, note bodies) or
 * rewrite the whole document, so they are not offered in a scoped run.
 */
export const SCOPE_OFF_TOOLS: ReadonlySet<string> = new Set([
  'write_document',
  'set_header_footer',
  'set_page_setup',
  'insert_section_break',
  'set_watermark',
  'define_style',
  'reply_comment',
  'resolve_comment',
  'delete_comment',
  'edit_note',
  'delete_note',
  // these reach headers, notes and text boxes, and work by ids only read_revisions gives
  'accept_changes',
  'reject_changes',
  // these read what the request promises to leave out
  'read_revisions',
  'read_comments',
  'read_notes',
])

export const SCOPE_TOOL_ERROR =
  'Nothing was changed: this request is limited to the user’s selection, and this tool changes the document outside it. Make the change inside the selected blocks, or tell the user to turn off "Selection only" for it.'
export const SCOPE_READ_ERROR =
  'Not read: this request is limited to the user’s selection, and the rest of the document is not shared with you. Answer from the selection, or tell the user to turn off "Selection only" for it.'
export const SCOPE_EDIT_ERROR =
  'Nothing was changed: this request is limited to the user’s selection, and the edit reached outside the selected blocks. Change only the selected blocks.'
export const SCOPE_EDIT_PARTIAL =
  'Part of this edit reached outside the selected blocks and was not applied; check the result with read_blocks before reporting it.'

export const SCOPE_COMMENT_ERROR =
  'No comment was added: this request is limited to the user’s selection. Give `text` with words copied exactly from the selection.'
export const SCOPE_EMPTY =
  'The selected text is no longer in the document, and the rest is not shared with you. Tell the user to select the text again.'

const refused = (output: string): ToolExecution => ({
  output,
  isError: true,
  mutated: false,
  summary: t('aiSumScopeBlocked'),
})

/** the outcome of a tool call made with the scope guard on: a refused edit is reported to the model */
function settle(
  editor: Editor,
  exec: ToolExecution,
  blockedBefore: number,
  docBefore: Editor['state']['doc'],
): ToolExecution {
  const blocked = (editor.storage.aiScopeGuard?.blocked ?? 0) > blockedBefore
  if (!blocked || exec.isError) return exec
  if (editor.state.doc === docBefore) return refused(SCOPE_EDIT_ERROR)
  return { ...exec, output: `${exec.output}\n${SCOPE_EDIT_PARTIAL}` }
}

/**
 * What a scope covers now. Words stay words after their paragraph was split or joined, and whole
 * blocks that no longer start and end with the range (joined with a neighbour) count as words too:
 * the limit never grows to text the user did not select.
 */
export function liveScopeSpan(
  editor: Editor,
  range: AiScopeRange,
): { from: number; to: number; exact: boolean } {
  const { from, to } = range
  if (range.exact || from >= to) return { from, to, exact: true }
  const { startIndex, endIndex } = getSelectionScope(editor, range)
  const blocks = blockRangePositions(editor, startIndex, endIndex)
  return { from, to, exact: blocks.from !== from || blocks.to !== to }
}

/** tools that leave `blockIndex` out when they do not address a block */
const addresses = (input: Record<string, unknown>): boolean =>
  input.blockIndex !== undefined && input.blockIndex !== null

/**
 * Reading in a scoped run, and naming a block outside it: the scope again as it is now, or a
 * refusal that says nothing about that block. Null when the tool may run.
 */
function checkInScope(
  editor: Editor,
  call: AgentToolCall,
  range: AiScopeRange,
): ToolExecution | null {
  const { input } = call
  const scope = getSelectionScope(editor, range)
  const span = liveScopeSpan(editor, range)
  const empty = span.from >= span.to
  if (call.name === 'get_document_context') {
    if (empty) return refused(SCOPE_EMPTY)
    markDocSeen(editor)
    return {
      output: buildSelectionOnlyContext(editor, scope, span),
      mutated: false,
      summary: t('aiSumReadDocContext'),
    }
  }
  if (call.name === 'read_blocks') {
    const first = Number(input.startBlockIndex)
    const last = Number(input.endBlockIndex)
    const inside =
      !span.exact && first >= scope.startIndex && last >= first && last <= scope.endIndex
    return inside ? null : refused(SCOPE_READ_ERROR)
  }
  if (!addresses(input)) return null
  const at = Number(input.blockIndex)
  if (empty || !(at >= scope.startIndex && at <= scope.endIndex)) return refused(SCOPE_EDIT_ERROR)
  if (call.name === 'analyze_media' && span.exact) return refused(SCOPE_READ_ERROR)
  // a comment on a saved UniWork document is drafted outside the editor, where the guard cannot see it
  if (call.name === 'add_comment') {
    const anchor = resolveCommentAnchor(editor, {
      blockIndex: input.blockIndex,
      text: input.text,
      occurrence: input.occurrence,
    })
    if ('error' in anchor || anchor.from < span.from || anchor.to > span.to)
      return refused(SCOPE_COMMENT_ERROR)
  }
  return null
}

/** tools that wait on the user or the network; the one that writes turns the guard on for its write */
const WAITING_TOOLS: ReadonlySet<string> = new Set([
  'ask_clarification',
  'web_search',
  'image_search',
  'insert_image',
  'insert_picture',
  'generate_image',
  'analyze_media',
  'create_document',
])

/** what may still run once the selection is gone: nothing that reads or changes the document */
const LOST_SCOPE_TOOLS: ReadonlySet<string> = new Set([
  'ask_clarification',
  'web_search',
  'image_search',
  'create_document',
])

/**
 * Run one tool call of a scoped run: tools outside the body are refused, and
 * every edit the call makes is held inside the selected blocks.
 */
export function runScopedTool(
  editor: Editor,
  call: AgentToolCall,
  run: () => ToolExecution | Promise<ToolExecution>,
): ToolExecution | Promise<ToolExecution> {
  if (SCOPE_OFF_TOOLS.has(call.name)) return refused(SCOPE_TOOL_ERROR)
  const storage = editor.storage.aiScopeGuard
  if (!storage?.range) return run()
  if (storage.range.lost && !LOST_SCOPE_TOOLS.has(call.name)) return refused(SCOPE_EMPTY)
  const answer = checkInScope(editor, call, storage.range)
  if (answer) return answer
  if (WAITING_TOOLS.has(call.name)) return run()
  const blockedBefore = storage.blocked
  const docBefore = editor.state.doc
  storage.enforcing = true
  let result: ToolExecution | Promise<ToolExecution>
  try {
    result = run()
  } catch (err) {
    storage.enforcing = false
    throw err
  }
  if (result instanceof Promise) {
    return result.then(
      (exec) => {
        storage.enforcing = false
        return settle(editor, exec, blockedBefore, docBefore)
      },
      (err: unknown) => {
        storage.enforcing = false
        throw err
      },
    )
  }
  storage.enforcing = false
  return settle(editor, result, blockedBefore, docBefore)
}
