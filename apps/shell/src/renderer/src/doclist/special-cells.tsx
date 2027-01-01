// The screen column of Recent, Shared with me and Shared by me: a main line and
// a muted 12px line under it, built on the rows' server fields. A row without
// its field reads "—"; the table draws the column only once some loaded row
// has the field. The other screens' columns live in cells.tsx.
import { useI18n } from '../locale'
import { shelverLabelOf, type DocumentsHomeDoc } from '../uniwork-home/documents-home-model'
import { Empty, Person, SpecialContent, Stack, type OwnSpecialColumn } from './cells'
import type { SpecialColumnId } from './columns'
import { EMPTY_CELL, activityKey, formatListDate, formatShareWith } from './format'

/** Recent: a coloured dot and "Bạn đã sửa|mở|bình luận" over the time of the last touch */
function ActivityCell({ doc, now }: { doc: DocumentsHomeDoc; now: Date }) {
  const { t, dateLocale } = useI18n()
  const activity = doc.lastActivity
  const key = activity ? activityKey(activity.kind) : null
  if (!activity || !key) return <Empty />
  return (
    <Stack
      main={
        <>
          <span className="dh-act-dot" data-kind={activity.kind} aria-hidden="true" />
          <span className="dh-special-text">{t(key)}</span>
        </>
      }
      sub={formatListDate(activity.at, now, dateLocale, t)}
      mono
    />
  )
}

/** Shared with me: who shared it (avatar + name), over when */
function SharedCell({ doc, now }: { doc: DocumentsHomeDoc; now: Date }) {
  const { t, dateLocale } = useI18n()
  if (!doc.shared) return <Empty />
  return (
    <Stack
      main={
        doc.shared.byName ? (
          <Person name={doc.shared.byName} userId={doc.shared.byId} />
        ) : (
          EMPTY_CELL
        )
      }
      sub={formatListDate(doc.shared.at, now, dateLocale, t)}
    />
  )
}

/** Shared by me: "3 người · 1 workspace · 1 link" (parts at zero dropped), over the latest share */
function SharedWithCell({ doc, now }: { doc: DocumentsHomeDoc; now: Date }) {
  const { t, dateLocale } = useI18n()
  const summary = doc.shareSummary
  if (!summary) return <Empty />
  return (
    <Stack
      main={formatShareWith(summary, t)}
      sub={summary.latestAt ? formatListDate(summary.latestAt, now, dateLocale, t) : undefined}
    />
  )
}

const isOwn = (column: SpecialColumnId): column is OwnSpecialColumn =>
  column === 'activity' || column === 'shared' || column === 'shared_with'

/** the screen cell of a row, whichever screen it is */
export function SpecialCell({
  column,
  doc,
  now,
}: {
  column: SpecialColumnId
  doc: DocumentsHomeDoc
  now: Date
}) {
  if (!isOwn(column)) return <SpecialContent column={column} doc={doc} now={now} />
  switch (column) {
    case 'activity':
      return <ActivityCell doc={doc} now={now} />
    case 'shared':
      return <SharedCell doc={doc} now={now} />
    case 'shared_with':
      return <SharedWithCell doc={doc} now={now} />
  }
}

/**
 * The narrow row's stand-in for the screen column, as the web's line: the column's two values joined
 * by " · ". Đã xóa lays out its own (DeletedLine). A row without the field has none.
 */
export function ScreenLine({
  column,
  doc,
  now,
}: {
  column: Exclude<SpecialColumnId, 'deleted'>
  doc: DocumentsHomeDoc
  now: Date
}) {
  const { t, dateLocale } = useI18n()
  const date = (at: string | undefined) => (at ? formatListDate(at, now, dateLocale, t) : undefined)
  const parts = (): (string | undefined)[] => {
    switch (column) {
      case 'activity': {
        const activity = doc.lastActivity
        const key = activity ? activityKey(activity.kind) : null
        return activity ? [key ? t(key) : undefined, date(activity.at)] : []
      }
      case 'starred':
        return doc.favoritedAt ? [date(doc.favoritedAt), t('dlStarredByYou')] : []
      case 'shared':
        return doc.shared ? [doc.shared.byName || EMPTY_CELL, date(doc.shared.at)] : []
      case 'shared_with':
        return doc.shareSummary
          ? [formatShareWith(doc.shareSummary, t), date(doc.shareSummary.latestAt)]
          : []
      case 'shelved':
        return doc.shelvedAt ? [shelverLabelOf(doc, t) || undefined, date(doc.shelvedAt)] : []
    }
  }
  const text = parts()
    .filter((part) => part && part !== EMPTY_CELL)
    .join(' · ')
  if (!text) return null
  return (
    <span className="dh-doc-subpath dh-doc-screen" title={text}>
      {text}
    </span>
  )
}
