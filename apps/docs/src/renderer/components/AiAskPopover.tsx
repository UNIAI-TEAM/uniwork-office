import { SelectionAskPopover, type SelectionAskProps } from '@genoffice/ui'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { useI18n, type StringKey } from '../i18n/locale'
import { AI_QUEUE_ANCHOR_CLICK, queueAnchorRange } from '../editor/ai-queue-anchors'
import { setInactiveSelectionShown } from '../editor/inactive-selection'
import { EDIT_INSTRUCTION_MAX, EDIT_QUEUE_MAX, truncate } from '../ai/edit-queue'

type SelectionKind = 'image' | 'chart' | 'table' | 'text'

/** Suggestions match what the AI can actually do to the selected element */
const CHIP_KEYS: Record<SelectionKind, StringKey[]> = {
  image: ['aiChipReplaceImage', 'aiChipRegenImage', 'aiChipImageCaption'],
  chart: ['aiChipChartData', 'aiChipChartTitle'],
  table: ['aiChipTableEdit', 'aiChipPolish', 'aiChipFixGrammar'],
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
    if (sel.node.type.name === 'docTable') return 'table'
    if (sel.node.type.name === 'docProtected') {
      // native docx charts are passthrough blocks + chartDisplay; AI/UI-created ones are blockType 'chart'
      if (sel.node.attrs.chartDisplay) return 'chart'
      const blockType = sel.node.attrs.blockType as string
      if (blockType === 'image') return 'image'
      if (blockType === 'chart') return 'chart'
      if (blockType === 'table') return 'table'
    }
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
      closeLabel={t('appClose')}
      deleteLabel={t('ribbonGroupDelete')}
    />
  )
}
