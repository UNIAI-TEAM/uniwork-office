/**
 * Pending element-scoped edits, shown above the composer. Rows are resolved
 * against the live deck on every render, so the element summary follows the
 * current content instead of a snapshot taken at annotation time.
 */
import { EditQueueView, type EditQueueActions } from '@genoffice/ui'
import type { RenderSlide } from '@genoffice/pptx-render'
import { useI18n } from '../i18n/locale'
import {
  describeNode,
  EDIT_INSTRUCTION_MAX,
  NODE_NOUN_KEY,
  resolveQueueItem,
  truncate,
  type EditQueueItem,
} from './edit-queue'

interface Props extends EditQueueActions {
  items: EditQueueItem[]
  slides: RenderSlide[]
}

export function EditQueueCard({ items, slides, ...actions }: Props) {
  const { t } = useI18n()
  return (
    <EditQueueView
      {...actions}
      t={t}
      count={items.length}
      countLabel={t('aiQueueCount', { count: items.length })}
      maxLength={EDIT_INSTRUCTION_MAX}
      removeLabel={t('appCtxDelete')}
      cancelLabel={t('paneCancel')}
      sendable="all"
      rows={() =>
        items.map((item) => {
          const resolved = resolveQueueItem(slides, item)
          const page = (resolved.ok ? resolved.slideIndex : item.slideIndex) + 1
          const summary = resolved.ok
            ? resolved.nodes
                .map((n) => {
                  const desc = describeNode(n)
                  return desc.text ? truncate(desc.text, 24) : t(NODE_NOUN_KEY[desc.type])
                })
                .join(' / ')
            : ''
          return {
            id: item.key,
            instruction: item.instruction,
            live: resolved.ok,
            summary,
            page: t('aiScopeSlide', { n: page }),
          }
        })
      }
    />
  )
}
