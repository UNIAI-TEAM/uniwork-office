import type { Editor } from '@tiptap/core'
import type { AgentToolCall } from '@genoffice/agent-core'
import { t } from '../i18n/locale'
import { buildSelectionOnlyContext, getSelectionScope, selectionOnlySpan } from './protocol'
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

/** reading in a scoped run: the scope again, as it is now, or a refusal; null for other tools */
function readInScope(
  editor: Editor,
  call: AgentToolCall,
  range: { from: number; to: number },
): ToolExecution | null {
  if (!['get_document_context', 'read_blocks', 'analyze_media'].includes(call.name)) return null
  const scope = getSelectionScope(editor, range)
  if (call.name === 'get_document_context') {
    markDocSeen(editor)
    return {
      output: buildSelectionOnlyContext(editor, scope),
      mutated: false,
      summary: t('aiSumReadDocContext'),
    }
  }
  const { input } = call
  if (call.name === 'analyze_media' && input.blockIndex === undefined) return null
  const first = Number(call.name === 'analyze_media' ? input.blockIndex : input.startBlockIndex)
  const last = Number(call.name === 'analyze_media' ? input.blockIndex : input.endBlockIndex)
  const inside =
    !selectionOnlySpan(editor, scope).exact &&
    first >= scope.startIndex &&
    last >= first &&
    last <= scope.endIndex
  return inside ? null : refused(SCOPE_READ_ERROR)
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
  const read = readInScope(editor, call, storage.range)
  if (read) return read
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
