import { FileBadge } from '../FileBadge'
import { useI18n } from '../locale'
import { RenameField } from '../UniworkDocActions'
import { DOC_NAME_ERROR_KEYS, renameFormatOf, renameParts } from '../uniwork-docs-model'
import { FolderMenu, type FolderMenuItem } from '../uniwork-folders/FolderMenu'
import {
  rowSizeBytes,
  type DocumentsHomeDoc,
  type DocumentsHomeTableRow,
} from '../uniwork-home/documents-home-model'
import type { UniworkOtherFacts, UniworkSourceFile } from '../../../shared/home-api'
import { sourceExtension, sourceMenuItems, sourcePrimary } from '../uniwork-home/DocumentsSourceRow'
import { levelLine } from './access'
import { canShareRow } from './share-gate'
import { Person } from './cells'
import type { DocListScreen, SortSpec } from './columns'
import { DocGlyph, previewTypeOf, previewTypeOfExt } from './ContinueStrip'
import { ShareGlyph, StarButton, type DocRowRename } from './DocRow'
import { formatBytes, formatListDate } from './format'
import { OtherLine } from './from-other'
import type { ListLayout } from './persist'
import { clearOnEscape, toggleRange, type RangeAnchor } from './selection'
import { groupBySharer, SharedCardAside, SharerHead } from './SharedByPerson'
import {
  editorAvatarUrlOf,
  editorNameOf,
  effectiveSort,
  sortTableRows,
  specialPresent,
} from './table-model'

/** Danh sách / Lưới, the two-button switch of the web's Documents header */
export function LayoutToggle({
  value,
  onChange,
}: {
  value: ListLayout
  onChange: (next: ListLayout) => void
}) {
  const { t } = useI18n()
  return (
    <div className="dh-layout" role="group" aria-label={t('dlLayoutLabel')}>
      {(['list', 'grid'] as const).map((id) => {
        const label = t(id === 'list' ? 'dlLayoutList' : 'dlLayoutGrid')
        return (
          <button
            key={id}
            type="button"
            className="dh-layout-btn"
            data-layout={id}
            aria-pressed={value === id}
            aria-label={label}
            title={label}
            onClick={() => onChange(id)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {id === 'list' ? (
                <path d="M3 6h.01M3 12h.01M3 18h.01M8 6h13M8 12h13M8 18h13" />
              ) : (
                <>
                  <rect x="3" y="3" width="7" height="7" rx="1" />
                  <rect x="14" y="3" width="7" height="7" rx="1" />
                  <rect x="14" y="14" width="7" height="7" rx="1" />
                  <rect x="3" y="14" width="7" height="7" rx="1" />
                </>
              )}
            </svg>
          </button>
        )
      })}
    </div>
  )
}

/**
 * Lưới (web documents-grid.tsx): one card per row of the list, in the list's own order, with its
 * open command and menu; a document has selection and rename too, a file of another module does
 * not. On the home and in a folder the folders are the cards above, so no row here is one.
 */
export function DocGrid({
  screen,
  rows,
  sort,
  sharedWithMe,
  selectableFor,
  selected,
  onSelectedChange,
  anchor,
  label,
  openingId,
  openMenuId,
  onOpenMenuChange,
  menuFor,
  onOpen,
  onOpenSource,
  onDownloadSource,
  onSaveSource,
  onStar,
  onUnstar,
  onShare,
  rename,
  factsFor,
}: {
  screen: DocListScreen
  rows: readonly DocumentsHomeTableRow[]
  /** the sort the person chose in the list; null = the screen default */
  sort: SortSpec | null
  /** Với tôi: wide cards with the level and Mới, under a head per sharer unless searching */
  sharedWithMe?: { bySharer: boolean }
  /** absent: every document takes a checkbox */
  selectableFor?: (doc: DocumentsHomeDoc) => boolean
  selected: ReadonlySet<string>
  onSelectedChange: (next: Set<string>) => void
  /** where a Shift-click ranges from: the screen keeps it, the list shares it */
  anchor: RangeAnchor
  label: string
  openingId?: string | null
  openMenuId: string | null
  onOpenMenuChange: (id: string | null) => void
  menuFor: (doc: DocumentsHomeDoc) => FolderMenuItem[]
  onOpen: (doc: DocumentsHomeDoc) => void
  onOpenSource: (source: UniworkSourceFile) => void
  onDownloadSource: (source: UniworkSourceFile) => void
  onSaveSource?: (source: UniworkSourceFile) => void
  onStar?: (doc: DocumentsHomeDoc) => void
  onUnstar?: (doc: DocumentsHomeDoc) => void
  /** absent when this shell has no Share bridge: no button */
  onShare?: (doc: DocumentsHomeDoc) => void
  rename?: { docId: string } & DocRowRename
  /** UNI-3045: how each row of "Từ workspace khác" came, by row id: its card says that */
  factsFor?: (rowId: string) => UniworkOtherFacts | undefined
}) {
  const { t, dateLocale } = useI18n()
  const present = specialPresent(
    screen,
    rows.flatMap((row) => (row.type === 'doc' ? [row.doc] : [])),
  )
  // "Từ workspace khác" keeps the server's order: nothing there sorts
  const shown =
    screen === 'other-workspaces' ? rows : sortTableRows(rows, effectiveSort(screen, sort, present))
  const sorted = shown.flatMap((row) => (row.type === 'doc' ? [row.doc] : []))
  const groups = sharedWithMe?.bySharer ? groupBySharer(sorted) : null
  // the order on screen, which a Shift-click ranges over
  const docs = groups ? groups.flatMap((group) => group.docs) : sorted
  const now = new Date()
  const toggle = (id: string, on: boolean, range: boolean) => {
    const ids = docs.filter((d) => !selectableFor || selectableFor(d)).map((d) => d.id)
    onSelectedChange(toggleRange(selected, ids, id, on, range ? anchor.current : null))
    anchor.current = id
  }

  const onEscape = clearOnEscape(selected.size, () => onSelectedChange(new Set()))
  const cards = (list: readonly DocumentsHomeTableRow[]) => (
    <ul
      className="dh-doc-grid"
      data-wide={sharedWithMe ? true : undefined}
      aria-label={label}
      onKeyDown={groups ? undefined : onEscape}
    >
      {list.map((row) => {
        if (row.type === 'source') {
          const { source } = row
          const ext = sourceExtension(source)
          const menuId = row.id
          const owner = source.owner?.name.trim() ?? ''
          const facts = factsFor?.(row.id)
          return (
            <li
              key={row.id}
              className="dh-grid-card"
              data-source-id={source.id}
              onContextMenu={(event) => {
                event.preventDefault()
                onOpenMenuChange(menuId)
              }}
            >
              <button
                type="button"
                className="dh-grid-open"
                title={source.name}
                onClick={() => sourcePrimary(source, onOpenSource, onDownloadSource)}
              >
                <span
                  className="dh-continue-preview dh-grid-preview"
                  data-type={previewTypeOfExt(ext)}
                  aria-hidden="true"
                >
                  <FileBadge ext={ext} size={48} />
                </span>
                <span className="dh-continue-meta">
                  <FileBadge ext={ext} size={24} />
                  <span className="dh-continue-text">
                    <span className="dh-continue-name dh-grid-name">{source.name}</span>
                    <span className="dh-continue-when">
                      {facts ? (
                        <OtherLine facts={facts} />
                      ) : (
                        <>
                          {owner && (
                            <Person name={owner} userId={source.owner?.id} faceOnly oneLetter />
                          )}
                          <span className="dh-continue-by">
                            {[owner, formatListDate(source.updatedAt, now, dateLocale, t)]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </>
                      )}
                    </span>
                  </span>
                </span>
              </button>
              <span className="dh-grid-menu">
                <FolderMenu
                  label={t('ufActionsFor', { name: source.name })}
                  items={sourceMenuItems(source, t, onOpenSource, onDownloadSource, onSaveSource)}
                  dataFor={menuId}
                  tabbable
                  open={openMenuId === menuId}
                  onOpenChange={(open) => onOpenMenuChange(open ? menuId : null)}
                />
              </span>
            </li>
          )
        }
        const { doc } = row
        const editor = editorNameOf(doc)
        const bytes = rowSizeBytes({ type: 'doc', id: doc.id, doc })
        const hint = [levelLine(doc, t), bytes == null ? null : formatBytes(bytes, dateLocale)]
          .filter(Boolean)
          .join(' · ')
        const renaming = rename?.docId === doc.id ? rename : null
        const menu = menuFor(doc)
        const facts = factsFor?.(doc.id)
        const preview = (
          <span
            className="dh-continue-preview dh-grid-preview"
            data-type={previewTypeOf(doc)}
            aria-hidden="true"
          >
            <DocGlyph doc={doc} size={48} />
          </span>
        )
        const meta = (
          <span className="dh-continue-meta">
            <DocGlyph doc={doc} size={24} />
            <span className="dh-continue-text">
              {renaming ? (
                <RenameField
                  initial={renaming.initial ?? renameParts(doc.title, renameFormatOf(doc)).base}
                  label={doc.title}
                  error={renaming.error}
                  busy={renaming.busy}
                  errorKeys={DOC_NAME_ERROR_KEYS}
                  onSave={renaming.onSave}
                  onCancel={renaming.onCancel}
                  onEdit={renaming.onEdit}
                />
              ) : (
                <span className="dh-continue-name dh-grid-name">{doc.title}</span>
              )}
              <span className="dh-continue-when">
                {facts ? (
                  <OtherLine facts={facts} />
                ) : (
                  <>
                    {editor && (
                      <Person
                        name={editor}
                        avatarUrl={editorAvatarUrlOf(doc)}
                        userId={doc.updatedById}
                        faceOnly
                        oneLetter
                      />
                    )}
                    <span className="dh-continue-by">
                      {[editor, formatListDate(doc.updatedAt, now, dateLocale, t)]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </>
                )}
              </span>
            </span>
            {sharedWithMe && <SharedCardAside doc={doc} />}
          </span>
        )
        return (
          <li
            key={doc.id}
            className="dh-grid-card"
            data-doc-id={doc.id}
            data-selected={selected.has(doc.id) || undefined}
            onContextMenu={(event) => {
              if (renaming || menu.length === 0) return
              event.preventDefault()
              onOpenMenuChange(doc.id)
            }}
          >
            {renaming ? (
              <div className="dh-grid-open">
                {preview}
                {meta}
              </div>
            ) : (
              <button
                type="button"
                className="dh-grid-open"
                title={hint ? `${doc.title}\n${hint}` : doc.title}
                aria-busy={openingId === doc.id || undefined}
                onClick={() => onOpen(doc)}
              >
                {preview}
                {meta}
              </button>
            )}
            {(!selectableFor || selectableFor(doc)) && (
              <input
                type="checkbox"
                className="dh-check dh-grid-check"
                aria-label={`${t('dlColSelect')} ${doc.title}`}
                checked={selected.has(doc.id)}
                onChange={(e) =>
                  toggle(doc.id, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey === true)
                }
              />
            )}
            {(menu.length > 0 || (doc.favoritedAt && onUnstar)) && (
              <span className="dh-grid-menu">
                {onShare && canShareRow(doc) && (
                  <button
                    type="button"
                    className="dh-row-btn dh-share-add"
                    aria-label={`${t('dlActShare')} ${doc.title}`}
                    title={t('dlActShare')}
                    onClick={() => onShare(doc)}
                  >
                    <ShareGlyph />
                  </button>
                )}
                <StarButton doc={doc} onStar={onStar} onUnstar={onUnstar} />
                <FolderMenu
                  label={t('ufActionsFor', { name: doc.title })}
                  items={menu}
                  dataFor={doc.id}
                  tabbable
                  open={openMenuId === doc.id}
                  onOpenChange={(open) => onOpenMenuChange(open ? doc.id : null)}
                />
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )

  if (!groups) return cards(shown)
  const rowOf = new Map(shown.map((row) => [row.id, row]))
  return (
    <div className="dh-sharers" onKeyDown={onEscape}>
      {groups.map((group) => (
        <section key={group.key} className="dh-sharer">
          <SharerHead group={group} />
          {cards(group.docs.map((doc) => rowOf.get(doc.id)!))}
        </section>
      ))}
    </div>
  )
}
