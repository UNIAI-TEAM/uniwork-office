/**
 * Pending selection-scoped edits, shown above the composer. Rows resolve
 * their anchors against the live document on every render, so the excerpt
 * follows the current content instead of a snapshot taken at annotation time.
 */
import { EditQueueView, type EditQueueActions } from '@genoffice/ui'
import type { Editor } from '@tiptap/core'
import { useI18n } from '../i18n/locale'
import {
  EDIT_INSTRUCTION_MAX,
  EDIT_QUEUE_MAX,
  resolveQueue,
  truncate,
  type EditQueueItem,
} from './edit-queue'

interface Props extends EditQueueActions {
  items: EditQueueItem[]
  editor: Editor
}

export function EditQueueCard({ items, editor, ...actions }: Props) {
  const { t } = useI18n()
  const resolve = () => resolveQueue(editor, items)
  return (
    <EditQueueView
      {...actions}
      t={t}
      count={items.length}
      countLabel={`${items.length}/${EDIT_QUEUE_MAX}`}
      maxLength={EDIT_INSTRUCTION_MAX}
      removeLabel={t('blockDelete')}
      cancelLabel={t('aiCancel')}
      orphanLabel={t('aiQueueOrphan')}
      sendable={() => resolve().filter((r) => r.target !== null).length}
      rows={() =>
        resolve().map(({ item, target }) => ({
          id: item.qid,
          instruction: item.instruction,
          live: target !== null,
          summary: truncate(target?.excerpt ?? item.capturedText, 24),
        }))
      }
    />
  )
}
