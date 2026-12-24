/**
 * Pending element-scoped edits, shown above the composer. Rows resolve their
 * sids against the live source on every render, so the excerpt follows the
 * current content instead of the snapshot taken at annotation time.
 */
import { EditQueueView, type EditQueueActions } from '@genoffice/ui'
import { useI18n } from '../i18n/locale'
import type { ParseMap } from '../document/parse-map'
import {
  EDIT_INSTRUCTION_MAX,
  EDIT_QUEUE_MAX,
  resolveQueue,
  truncate,
  type EditQueueItem,
} from './edit-queue'
import { buildProjection } from './redact'

interface Props extends EditQueueActions {
  items: EditQueueItem[]
  text: string
  map: ParseMap
}

export function EditQueueCard({ items, text, map, ...actions }: Props) {
  const { t } = useI18n()
  const resolve = () => resolveQueue(buildProjection(text, map), map, items)
  return (
    <EditQueueView
      {...actions}
      t={t}
      count={items.length}
      countLabel={`${items.length}/${EDIT_QUEUE_MAX}`}
      maxLength={EDIT_INSTRUCTION_MAX}
      removeLabel={t('elementDelete')}
      cancelLabel={t('aiAskCancel')}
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
