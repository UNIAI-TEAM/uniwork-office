import type { MutableRefObject } from 'react'
import { FileBadge } from '../FileBadge'
import { useI18n } from '../locale'
import { RenameField } from '../UniworkDocActions'
import {
  DOC_NAME_ERROR_KEYS,
  docExtension,
  renameFormatOf,
  renameParts,
} from '../uniwork-docs-model'
import { FolderMenu, type FolderMenuItem } from '../uniwork-folders/FolderMenu'
import { isFolderEntry } from '../uniwork-folders/uniwork-folders-model'
import {
  rowSizeBytes,
  type DocumentsHomeDoc,
  type DocumentsHomeTableRow,
} from '../uniwork-home/documents-home-model'
import { levelLine } from './access'
import { Person } from './cells'
import type { DocListScreen, SortSpec } from './columns'
import { previewTypeOf } from './ContinueStrip'
import type { DocRowRename } from './DocRow'
import { formatBytes, formatListDate } from './format'
import type { ListLayout } from './persist'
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

/** the last card pressed, and the selection that press made: any other selection drops it */
export interface GridPick {
  id: string
  selection: ReadonlySet<string>
}

/**
 * Lưới (web documents-grid.tsx): one card per document of the list, in the list's own order, with
 * its open command, menu, selection and rename. The folders stay the folder cards above.
 */
export function DocGrid({
  screen,
  rows,
  sort,
  selected,
  onSelectedChange,
  picked,
  label,
  openingId,
  openMenuId,
  onOpenMenuChange,
  menuFor,
  onOpen,
  rename,
}: {
  screen: DocListScreen
  rows: readonly DocumentsHomeTableRow[]
  /** the sort the person chose in the list; null = the screen default */
  sort: SortSpec | null
  selected: ReadonlySet<string>
  onSelectedChange: (next: Set<string>) => void
  /** the card a Shift-click measures from; the screen keeps it, as it keeps `selected` */
  picked: MutableRefObject<GridPick | null>
  label: string
  openingId?: string | null
  openMenuId: string | null
  onOpenMenuChange: (id: string | null) => void
  menuFor: (doc: DocumentsHomeDoc) => FolderMenuItem[]
  onOpen: (doc: DocumentsHomeDoc) => void
  rename?: { docId: string } & DocRowRename
}) {
  const { t, dateLocale } = useI18n()
  const present = specialPresent(
    screen,
    rows.flatMap((row) => (row.type === 'doc' ? [row.doc] : [])),
  )
  const docs = sortTableRows(rows, effectiveSort(screen, sort, present)).flatMap((row) =>
    row.type === 'doc' && !isFolderEntry(row.doc) ? [row.doc] : [],
  )
  const now = new Date()
  const toggle = (id: string, on: boolean, range: boolean) => {
    const next = new Set(selected)
    const ids = docs.map((d) => d.id)
    const last = picked.current
    const from = range && last?.selection === selected ? ids.indexOf(last.id) : -1
    const to = ids.indexOf(id)
    const span = from < 0 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1)
    for (const each of span) {
      if (on) next.add(each)
      else next.delete(each)
    }
    picked.current = { id, selection: next }
    onSelectedChange(next)
  }

  return (
    <ul className="dh-doc-grid" aria-label={label}>
      {docs.map((doc) => {
        const ext = doc.kind === 'page' ? 'page' : docExtension(doc)
        const editor = editorNameOf(doc)
        const bytes = rowSizeBytes({ type: 'doc', id: doc.id, doc })
        const hint = [levelLine(doc, t), bytes == null ? null : formatBytes(bytes, dateLocale)]
          .filter(Boolean)
          .join(' · ')
        const renaming = rename?.docId === doc.id ? rename : null
        const menu = menuFor(doc)
        const preview = (
          <span
            className="dh-continue-preview dh-grid-preview"
            data-type={previewTypeOf(doc)}
            aria-hidden="true"
          >
            <FileBadge ext={ext} size={48} />
          </span>
        )
        const meta = (
          <span className="dh-continue-meta">
            <FileBadge ext={ext} size={24} />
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
                {editor && (
                  <Person
                    name={editor}
                    avatarUrl={editorAvatarUrlOf(doc)}
                    userId={doc.updatedById}
                    faceOnly
                  />
                )}
                <span className="dh-continue-by">
                  {[editor, formatListDate(doc.updatedAt, now, dateLocale, t)]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
            </span>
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
            <input
              type="checkbox"
              className="dh-check dh-grid-check"
              aria-label={`${t('dlColSelect')} ${doc.title}`}
              checked={selected.has(doc.id)}
              onChange={(e) =>
                toggle(doc.id, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey === true)
              }
            />
            {menu.length > 0 && (
              <span className="dh-grid-menu">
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
}
