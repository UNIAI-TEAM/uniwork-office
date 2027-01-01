// UNI-3045: "Từ workspace khác" as on the web: what a row says about its way here (the source,
// who sent it, the reader's level, the day), the source segment of the list and the four cards of
// the Documents home.
import { useEffect, useId, useState } from 'react'
import type {
  UniworkDocErrorCode,
  UniworkOtherFacts,
  UniworkOtherSource,
  UniworkSourceFile,
} from '../../../shared/home-api'
import { FileBadge } from '../FileBadge'
import { useI18n, type StringKey, type TFunc } from '../locale'
import { sourceExtension, sourcePrimary } from '../uniwork-home/DocumentsSourceRow'
import {
  fetchDocumentsHomePage,
  type DocumentsHomeApiAdapter,
  type DocumentsHomeDoc,
  type DocumentsHomeOtherEntry,
} from '../uniwork-home/documents-home-model'
import { Empty, Person } from './cells'
import type { ColumnId } from './columns'
import { DocGlyph } from './ContinueStrip'
import { EMPTY_CELL, formatListDate } from './format'
import { SourceGlyph } from './source-glyph'
import './from-other.css'

export const OTHER_SOURCE_LABEL_KEY: Record<UniworkOtherSource, StringKey> = {
  chat: 'dlSideSourceChat',
  meeting: 'dlSideSourceMeeting',
  task: 'dlSideSourceTask',
  share: 'dlOtherSourceShare',
}

const SOURCES: readonly (UniworkOtherSource | null)[] = [null, 'chat', 'meeting', 'task', 'share']

const LEVEL_LABEL_KEY: Record<string, StringKey> = {
  view: 'dlOtherLevelView',
  comment: 'dlLevelComment',
  edit: 'dlLevelEdit',
  manage: 'dlLevelManage',
}

const REFUSED: readonly UniworkDocErrorCode[] = [
  'forbidden',
  'not_found',
  'deleted',
  'permission_revoked',
  'member_deactivated',
  'organization_suspended',
]

/** the server said no: no right, no such place, no route. A network fault says nothing about rights. */
export function isRefusedRead(error: UniworkDocErrorCode): boolean {
  return REFUSED.includes(error)
}

/** the day something was sent: today and yesterday by name, else the list's date */
export function sentDay(at: string, now: Date, locale: string, t: TFunc): string {
  const day = new Date(at).toDateString()
  if (day === now.toDateString()) return t('dlGroupToday')
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (day === yesterday.toDateString()) return t('dlGroupYesterday')
  return formatListDate(at, now, locale, t)
}

/** the place a row came from: its icon and name, the source's own word where it has none */
export function OtherSourceName({ facts }: { facts: UniworkOtherFacts }) {
  const { t } = useI18n()
  const name = facts.title.trim() || t(OTHER_SOURCE_LABEL_KEY[facts.source])
  return (
    <span className="dh-other-source" title={name}>
      <SourceGlyph source={facts.source} />
      <span className="dh-other-name">{name}</span>
    </span>
  )
}

/** "source · day": the line of a card; `apart`, a narrow row's, puts the day at the far end */
export function OtherLine({ facts, apart = false }: { facts: UniworkOtherFacts; apart?: boolean }) {
  const { t, dateLocale } = useI18n()
  return (
    <>
      <OtherSourceName facts={facts} />
      {facts.sentAt && (
        <span className="dh-other-day">
          {apart ? '' : '· '}
          {sentDay(facts.sentAt, new Date(), dateLocale, t)}
        </span>
      )}
    </>
  )
}

/** the list's own columns; null for any other column */
export function OtherCellContent({ col, facts }: { col: ColumnId; facts: UniworkOtherFacts }) {
  const { t, dateLocale } = useI18n()
  switch (col) {
    case 'from':
      return <OtherSourceName facts={facts} />
    case 'sender': {
      const name = facts.sentBy?.name.trim()
      return name ? <Person name={name} userId={facts.sentBy?.id} oneLetter /> : <Empty />
    }
    case 'level': {
      const key = LEVEL_LABEL_KEY[facts.level]
      return <>{key ? t(key) : EMPTY_CELL}</>
    }
    case 'sent':
      return facts.sentAt ? <>{sentDay(facts.sentAt, new Date(), dateLocale, t)}</> : <Empty />
    default:
      return null
  }
}

export function OtherSourceSegment({
  value,
  onChange,
}: {
  value: UniworkOtherSource | null
  onChange: (next: UniworkOtherSource | null) => void
}) {
  const { t } = useI18n()
  return (
    <div className="dh-other-segment">
      <div
        className="dh-segment"
        role="group"
        aria-label={t('dlOtherSourceLabel')}
        data-other-source
      >
        {SOURCES.map((source) => (
          <button
            key={source ?? 'all'}
            type="button"
            className="dh-segment-btn"
            aria-pressed={value === source}
            onClick={() => onChange(source)}
          >
            {t(source ? OTHER_SOURCE_LABEL_KEY[source] : 'dlSegAll')}
          </button>
        ))}
      </div>
    </div>
  )
}

/** how many cards the strip asks for */
const STRIP_LIMIT = 4

type Card = { entry: DocumentsHomeOtherEntry; doc?: DocumentsHomeDoc }

/**
 * The strip of the Documents home: its own request for the four newest. Nothing to show, an error
 * or a server without the route draws nothing, not even a gap. The caller keys it by workspace and
 * person, so no card of another one stands while the read runs.
 */
export function FromOtherStrip({
  workspaceId,
  refreshKey,
  openingId,
  onOpen,
  onOpenSource,
  onDownloadSource,
  onAll,
}: {
  workspaceId: string
  /** the screen's reload counter */
  refreshKey: number
  openingId?: string | null
  onOpen: (doc: DocumentsHomeDoc) => void
  onOpenSource: (source: UniworkSourceFile) => void
  onDownloadSource: (source: UniworkSourceFile) => void
  onAll: () => void
}) {
  const { t } = useI18n()
  const headingId = useId()
  const [cards, setCards] = useState<Card[]>([])
  useEffect(() => {
    let live = true
    const api = (window as unknown as { aiOffice?: DocumentsHomeApiAdapter }).aiOffice
    if (!api) return
    void fetchDocumentsHomePage(api, {
      workspaceId,
      subView: 'other-workspaces',
      folderId: null,
      filters: {},
      limit: STRIP_LIMIT,
    })
      .then(({ result }) => {
        if (!live) return
        if (!result.ok) {
          setCards([])
          return
        }
        const docs = new Map(result.value.items.map((doc) => [doc.id, doc]))
        setCards(
          (result.value.other ?? [])
            .map((entry) => ({ entry, doc: docs.get(entry.id) }))
            .slice(0, STRIP_LIMIT),
        )
      })
      .catch(() => {
        if (live) setCards([])
      })
    return () => {
      live = false
    }
  }, [workspaceId, refreshKey])

  if (cards.length === 0) return null
  return (
    <section className="dh-continue" aria-labelledby={headingId} data-other-strip>
      <div className="dh-continue-head">
        <h2 id={headingId} className="dh-continue-title">
          {t('dlOtherTitle')}
        </h2>
        <button type="button" className="dh-continue-all" onClick={onAll}>
          {t('dlOtherViewAll')}
          <span aria-hidden="true">›</span>
        </button>
      </div>
      <div className="dh-continue-grid">
        {cards.map(({ entry, doc }) => {
          const name = entry.kind === 'file' ? entry.source.name : (doc?.title ?? '')
          return (
            <button
              key={entry.id}
              type="button"
              className="dh-continue-card"
              aria-busy={openingId === entry.id || undefined}
              onClick={() => {
                if (entry.kind === 'file') {
                  sourcePrimary(entry.source, onOpenSource, onDownloadSource)
                } else if (doc) onOpen(doc)
              }}
            >
              <span className="dh-continue-meta">
                {entry.kind === 'file' ? (
                  <FileBadge ext={sourceExtension(entry.source)} size={24} />
                ) : (
                  doc && <DocGlyph doc={doc} size={24} />
                )}
                <span className="dh-continue-text">
                  <span className="dh-continue-name" title={name}>
                    {name}
                  </span>
                  <span className="dh-continue-when">
                    <OtherLine facts={entry.facts} />
                  </span>
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
