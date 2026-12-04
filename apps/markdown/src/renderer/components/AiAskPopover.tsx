import { SelectionAskPopover, type SelectionAskProps } from '@genoffice/ui'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { useI18n, type StringKey } from '../i18n/locale'
import { AI_QUEUE_ANCHOR_CLICK, queueAnchorRange } from '../editor/aiQueueAnchors'
import { setInactiveSelectionShown } from '../editor/inactiveSelection'
import { EDIT_INSTRUCTION_MAX, EDIT_QUEUE_MAX, truncate } from '../ai/edit-queue'

type SelectionKind = 'image' | 'table' | 'code' | 'task' | 'text'

/** Suggestions match what the AI can actually do to the selected element */
const CHIP_KEYS: Record<SelectionKind, StringKey[]> = {
  image: ['aiChipReplaceImage', 'aiChipRegenImage', 'aiChipImageCaption'],
  table: ['aiChipTableEdit', 'aiChipPolish', 'aiChipFixGrammar'],
  code: ['aiChipExplainCode', 'aiChipFixCode', 'aiChipCommentCode'],
  task: ['aiChipSplitTasks', 'aiChipPrioritizeTasks', 'aiChipPolish'],
  text: ['aiChipPolish', 'aiChipShorten', 'aiChipExpand', 'aiChipFixGrammar'],
}

/** the chips for a selection; without image generation the "Regenerate with AI" chip is left out */
export function chipKeysFor(kind: SelectionKind, imageGenerationOffered: boolean): StringKey[] {
  return CHIP_KEYS[kind].filter((key) => key !== 'aiChipRegenImage' || imageGenerationOffered)
}

function selectionKind(editor: Editor): SelectionKind {
  const sel = editor.state.selection
  if (sel instanceof CellSelection) return 'table'
  if (sel instanceof NodeSelection) {
    if (sel.node.type.name === 'image') return 'image'
    if (sel.node.type.name === 'table') return 'table'
  }
  const { $from } = sel
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name
    if (name === 'codeBlock') return 'code'
    if (name === 'taskItem') return 'task'
    if (name === 'table') return 'table'
  }
  return 'text'
}

const adapter = {
  anchorClick: AI_QUEUE_ANCHOR_CLICK,
  anchorRange: (editor: Editor, qid: string) => queueAnchorRange(editor.state, qid),
  setInactiveSelectionShown,
  selectionKind,
  chipKeysFor,
  instructionMax: EDIT_INSTRUCTION_MAX,
  queueMax: EDIT_QUEUE_MAX,
  truncate,
}

export function AiAskPopover(props: SelectionAskProps<Editor>) {
  const { t } = useI18n()
  return (
    <SelectionAskPopover<Editor, SelectionKind, StringKey>
      {...props}
      adapter={adapter}
      t={t}
      closeLabel={t('aiCancel')}
      deleteLabel={t('blockDelete')}
    />
  )
}
