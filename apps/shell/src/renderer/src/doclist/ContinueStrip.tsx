import { useEffect, useId, useState } from 'react'
import { FileBadge } from '../FileBadge'
import { FolderGlyph } from '../uniwork-folders/UniworkFolderTree'
import { useI18n, type StringKey } from '../locale'
import { MY_FOLDER_LABEL_KEY } from '../uniwork-folders/uniwork-folders-model'
import { docExtension } from '../uniwork-docs-model'
import { isFolderEntry } from '../uniwork-folders/uniwork-folders-model'
import {
  fetchDocumentsHomePage,
  seatRecentDoc,
  type DocumentsHomeApiAdapter,
  type DocumentsHomeDoc,
} from '../uniwork-home/documents-home-model'
import { Person } from './cells'
import { formatListDate } from './format'

/** how many cards the strip holds (the recent-canvas row of four) */
export const CONTINUE_CARD_COUNT = 4

/** the types the card preview has a tint for; anything else reads as plain */
const PREVIEW_TYPES = ['docx', 'xlsx', 'pptx', 'pdf', 'md', 'html', 'txt'] as const

/** "Bạn mở · 08:00": what the person did last; a kind the app does not know keeps the time alone */
const CONTINUE_BY: Record<string, StringKey> = {
  opened: 'dlContinueOpened',
  edited: 'dlContinueEdited',
  commented: 'dlContinueCommented',
}

/** which tint a card's preview takes: UniNote pages have their own, an unknown extension none */
export function previewTypeOf(doc: DocumentsHomeDoc): string {
  if (isFolderEntry(doc)) return 'folder'
  if (doc.kind === 'page') return 'page'
  return previewTypeOfExt(docExtension(doc))
}

export function previewTypeOfExt(ext: string): string {
  const known = (PREVIEW_TYPES as readonly string[]).includes(ext)
  return known ? ext : 'other'
}

/**
 * The documents the strip offers: the newest last touches, whatever the table is sorted by.
 * A trashed row is not something to pick up again, and a row without the server's
 * `last_activity` has no touch to rank by. Folders are offered, as on the web.
 */
export function continueDocsOf(docs: readonly DocumentsHomeDoc[]): DocumentsHomeDoc[] {
  const touchOf = (doc: DocumentsHomeDoc): number => {
    const at = doc.lastActivity ? Date.parse(doc.lastActivity.at) : Number.NaN
    return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at
  }
  return docs
    .filter((doc) => !doc.archived && touchOf(doc) > Number.NEGATIVE_INFINITY)
    .sort((a, b) => touchOf(b) - touchOf(a))
    .slice(0, CONTINUE_CARD_COUNT)
}

/** the mark of a card: the folder outline, or the file type's badge */
export function DocGlyph({ doc, size }: { doc: DocumentsHomeDoc; size: number }) {
  if (isFolderEntry(doc)) {
    return (
      <span className="dh-card-folder" data-size={size} aria-hidden="true">
        <FolderGlyph />
      </span>
    )
  }
  return <FileBadge ext={doc.kind === 'page' ? 'page' : docExtension(doc)} size={size} />
}

/**
 * "Tiếp tục" (web RecentContinue): cards for the last documents the person touched. Each card is a
 * button that opens the document. On the workspace root the cards are compact (names and times); on
 * Gần đây each has a preview, a decorative tile in the file type's tint.
 */
export function ContinueStrip({
  docs,
  openingId,
  onOpen,
  compact = false,
  onAll,
  viewerName,
  viewerId,
}: {
  docs: readonly DocumentsHomeDoc[]
  openingId?: string | null
  onOpen: (doc: DocumentsHomeDoc) => void
  compact?: boolean
  /** "Gần đây ›" at the top right (the root); absent on Gần đây itself */
  onAll?: () => void
  /** the signed-in person, whose touches the cards tell */
  viewerName?: string
  viewerId?: string
}) {
  const { t, dateLocale } = useI18n()
  // My Folder reads its local name, as the web's
  const titleOf = (doc: DocumentsHomeDoc) =>
    doc.systemKind === 'my_folder' ? t(MY_FOLDER_LABEL_KEY) : doc.title
  const headingId = useId()
  if (docs.length === 0) return null
  const now = new Date()
  return (
    <section className="dh-continue" aria-labelledby={headingId}>
      <div className="dh-continue-head">
        <h2 id={headingId} className="dh-continue-title">
          {t('dlContinueTitle')}
        </h2>
        {onAll && (
          <button type="button" className="dh-continue-all" onClick={onAll}>
            {t('uhNavRecent')}
            <span aria-hidden="true">›</span>
          </button>
        )}
      </div>
      <div className="dh-continue-grid">
        {docs.map((doc) => {
          const activity = doc.lastActivity
          const when = activity ? formatListDate(activity.at, now, dateLocale, t) : ''
          const by = activity ? CONTINUE_BY[activity.kind] : undefined
          const did = by ? t(by, { when }) : when
          return (
            <button
              key={doc.id}
              type="button"
              className="dh-continue-card"
              data-continue-id={doc.id}
              aria-busy={openingId === doc.id || undefined}
              onClick={() => onOpen(doc)}
            >
              {!compact && (
                <span
                  className="dh-continue-preview"
                  data-type={previewTypeOf(doc)}
                  aria-hidden="true"
                >
                  <DocGlyph doc={doc} size={48} />
                </span>
              )}
              <span className="dh-continue-meta">
                <DocGlyph doc={doc} size={24} />
                <span className="dh-continue-text">
                  <span className="dh-continue-name" title={titleOf(doc)}>
                    {titleOf(doc)}
                  </span>
                  <span className="dh-continue-when">
                    {viewerName && (
                      <Person name={viewerName} userId={viewerId} faceOnly oneLetter />
                    )}
                    {/* UNI-3045: a document of another workspace says which, when named */}
                    <span className="dh-continue-by">
                      {doc.workspaceName ? `${did} · ${doc.workspaceName}` : did}
                    </span>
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

/**
 * Tiếp tục on the workspace root (web HomeContinue): the first page of the unfiltered Recent list,
 * read again with the screen's list. Nothing while it loads, fails or holds nothing to continue.
 */
export function HomeContinue({
  workspaceId,
  refreshKey,
  ...strip
}: {
  workspaceId: string
  /** the screen's reload counter */
  refreshKey: number
  openingId?: string | null
  onOpen: (doc: DocumentsHomeDoc) => void
  onAll: () => void
  viewerName?: string
  viewerId?: string
}) {
  const [docs, setDocs] = useState<DocumentsHomeDoc[]>([])
  useEffect(() => {
    let live = true
    const api = (window as unknown as { aiOffice?: DocumentsHomeApiAdapter }).aiOffice
    if (!api) return
    void fetchDocumentsHomePage(api, {
      workspaceId,
      subView: 'recent',
      folderId: null,
      filters: {},
    })
      .then(({ result }) => {
        const cards = result.ok ? continueDocsOf(result.value.items) : []
        if (live) setDocs(cards.map((doc) => seatRecentDoc(doc, workspaceId)))
      })
      .catch(() => {
        if (live) setDocs([])
      })
    return () => {
      live = false
    }
  }, [workspaceId, refreshKey])
  return <ContinueStrip {...strip} docs={docs} compact />
}
