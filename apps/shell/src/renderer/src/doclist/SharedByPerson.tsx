// Chia sẻ › Với tôi (web shared-by-person.tsx): the cards grouped by the person who shared them,
// and what a card there says beside its name.
import { useI18n } from '../locale'
import type { DocumentsHomeDoc } from '../uniwork-home/documents-home-model'
import { Person } from './cells'
import { EMPTY_CELL, formatListDate } from './format'

/** A share at most this old carries the "Mới" dot. */
const NEW_MS = 24 * 60 * 60 * 1000

const LEVEL_KEY = {
  view: 'shrLevelView',
  comment: 'shrLevelComment',
  edit: 'shrLevelEdit',
  manage: 'shrLevelManage',
} as const

const sharedAt = (doc: DocumentsHomeDoc): number => Date.parse(doc.shared?.at ?? '') || 0

/** One group per person; the system is one group, and so is everyone the server does not name. */
function sharerKey(doc: DocumentsHomeDoc): string {
  const shared = doc.shared
  if (!shared) return 'other'
  if (shared.byKind === 'system') return 'system'
  return shared.byName ? `${shared.byKind}:${shared.byId}` : 'other'
}

export interface SharerGroup {
  key: string
  docs: DocumentsHomeDoc[]
}

/** The rows by who shared them: the newest share first, among the groups and inside each. */
export function groupBySharer(docs: readonly DocumentsHomeDoc[]): SharerGroup[] {
  const groups = new Map<string, DocumentsHomeDoc[]>()
  for (const doc of [...docs].sort((a, b) => sharedAt(b) - sharedAt(a))) {
    const key = sharerKey(doc)
    const rows = groups.get(key)
    if (rows) rows.push(doc)
    else groups.set(key, [doc])
  }
  return [...groups].map(([key, rows]) => ({ key, docs: rows }))
}

/** A group's head: the face, the name and "chia sẻ với bạn · <time>" of its newest share. */
export function SharerHead({ group }: { group: SharerGroup }) {
  const { t, dateLocale } = useI18n()
  const first = group.docs[0]
  const shared = first?.shared
  const name =
    group.key === 'system'
      ? t('dlSharerSystem')
      : group.key === 'other'
        ? t('dlSharerOther')
        : (shared?.byName ?? t('dlSharerOther'))
  const when = formatListDate(shared?.at, new Date(), dateLocale, t)
  return (
    <div className="dh-sharer-head">
      <Person name={name} userId={group.key === 'other' ? null : shared?.byId} faceOnly />
      <div className="dh-sharer-text">
        <h2 className="dh-sharer-name">{name}</h2>
        <p className="dh-sharer-when">
          {when === EMPTY_CELL ? t('dlSharedWithYouPlain') : t('dlSharedWithYou', { time: when })}
        </p>
      </div>
    </div>
  )
}

/** A card's corner: the viewer's level and, for a share of the last 24 hours, "Mới". */
export function SharedCardAside({ doc }: { doc: DocumentsHomeDoc }) {
  const { t } = useI18n()
  const at = sharedAt(doc)
  const fresh = at > 0 && Date.now() - at < NEW_MS
  if (!doc.myLevel && !fresh) return null
  return (
    <span className="dh-shared-aside">
      {doc.myLevel && (
        <span className="dh-level-chip">
          <LevelGlyph level={doc.myLevel} />
          {t(LEVEL_KEY[doc.myLevel])}
        </span>
      )}
      {fresh && <span className="dh-share-new">{t('dlSharedNew')}</span>}
    </span>
  )
}

/** lucide Eye, MessageSquare, Pencil, ShieldCheck, as the web's chip */
function LevelGlyph({ level }: { level: keyof typeof LEVEL_KEY }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {level === 'view' ? (
        <>
          <path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0" />
          <circle cx="12" cy="12" r="3" />
        </>
      ) : level === 'comment' ? (
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      ) : level === 'edit' ? (
        <path d="M21.17 6.81a2.82 2.82 0 0 0-3.98-3.98L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.36a.5.5 0 0 0 .62.62l4.36-1.32a2 2 0 0 0 .83-.5zM15 5l4 4" />
      ) : (
        <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1zM9 12l2 2 4-4" />
      )}
    </svg>
  )
}
