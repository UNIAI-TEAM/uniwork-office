/**
 * The box over a selected passage, opened from the selection markup bar: one
 * instruction about it, sent to Mind as a selection-scoped run (pdf deliberately
 * has no edit queue — pending notes are the durable way to mark work for later).
 *
 * The box itself is the shared one every editor draws (`AiAskBox`). The anchor
 * is captured when it opens: the native selection collapses once the field takes
 * focus, so nothing here re-reads the live selection.
 */
import type { ReactElement } from 'react'
import { AiAskBox, aiAskStartsRtl, type AiAskAnchor, type AiAskIconName } from '@genoffice/ui'
import { useI18n, type StringKey } from './i18n/locale'

export type AskAnchorRect = AiAskAnchor

const INSTRUCTION_MAX = 500

interface QuickAction {
  icon: AiAskIconName
  /** what the menu says */
  label: StringKey
  /** the instruction Mind gets; it fills the field, where it can be qualified */
  prompt: StringKey
}

const READ_ACTIONS: QuickAction[] = [
  { icon: 'explain', label: 'aiAskExplain', prompt: 'aiChipExplain' },
  { icon: 'translate', label: 'aiAskTranslate', prompt: 'aiChipTranslate' },
  { icon: 'summarize', label: 'aiAskSummarize', prompt: 'aiChipSummarizePassage' },
]
const REWRITE: QuickAction = {
  icon: 'rewrite',
  label: 'aiAskRewrite',
  prompt: 'aiChipRewritePassage',
}

export function AiAskPopover({
  rect,
  excerpt,
  readOnly,
  draft,
  onDraft,
  onSend,
  onClose,
}: {
  rect: AskAnchorRect
  excerpt: string
  /** encrypted documents hide the edit-oriented action */
  readOnly: boolean
  /** a request typed earlier and left unsent */
  draft?: string | undefined
  onDraft?: ((text: string) => void) | undefined
  onSend: (text: string) => void
  onClose: () => void
}): ReactElement {
  const { t } = useI18n()
  const actions = readOnly ? READ_ACTIONS : [...READ_ACTIONS, REWRITE]
  return (
    <AiAskBox
      anchor={rect}
      rtl={aiAskStartsRtl(excerpt)}
      label={t('aiAskTitle')}
      excerpt={excerpt}
      closeLabel={t('noteClose')}
      placeholder={t('aiAskPlaceholder')}
      sendLabel={t('aiSend')}
      maxLength={INSTRUCTION_MAX}
      initialText={draft}
      actions={actions.map(({ icon, label, prompt }) => ({
        icon,
        label: t(label),
        prompt: t(prompt),
      }))}
      onDraft={onDraft}
      onSend={onSend}
      onClose={onClose}
    />
  )
}
