import type { DragEvent, MouseEvent, ReactNode } from 'react'
import type { UniworkOtherFacts } from '../../../shared/home-api'
import { FileBadge } from '../FileBadge'
import { useId } from 'react'
import { useI18n } from '../locale'
import { RenameField } from '../UniworkDocActions'
import {
  DOC_NAME_ERROR_KEYS,
  docExtension,
  renameFormatOf,
  renameParts,
  type DocNameError,
} from '../uniwork-docs-model'
import { FolderMenu, type FolderMenuItems } from '../uniwork-folders/FolderMenu'
import { FolderGlyph } from '../uniwork-folders/UniworkFolderTree'
import { isFolderEntry } from '../uniwork-folders/uniwork-folders-model'
import { rowSizeBytes, type DocumentsHomeDoc } from '../uniwork-home/documents-home-model'
import {
  AccessContent,
  AccessLine,
  Cell,
  Person,
  DeletedLine,
  DOC_ICON_SIZE,
  EditorContent,
  trackOf,
  useCompactTable,
  useEditorFace,
} from './cells'
import { levelLine } from './access'
import { canShareRow } from './share-gate'
import {
  hasButtonActions,
  mergesEdit,
  showsRowButton,
  specialColumn,
  type ColumnId,
  type DocListScreen,
} from './columns'
import { formatBytes, formatListDate } from './format'
import { OtherCellContent, OtherLine } from './from-other'
import { ScreenLine, SpecialCell } from './special-cells'
import { editorAvatarUrlOf, editorNameOf } from './table-model'

/** the second line under a name: where the row sits (a path), or which workspace shared it */
export interface DocSubline {
  short: string
  full: string
  /** a folder path: it reads its full form to a screen reader */
  path?: boolean
  /** drawn in place of `short` (a badge, highlighted text) */
  node?: ReactNode
  /** one more line under the second line (a search hit's snippet) */
  detail?: ReactNode
}

/** what a caller may add to a row: its class and the drag, drop and context events */
export interface DocRowExtra {
  className?: string
  draggable?: boolean
  onDragStart?: (event: DragEvent) => void
  onDragOver?: (event: DragEvent) => void
  onDragLeave?: (event: DragEvent) => void
  onDrop?: (event: DragEvent) => void
  onContextMenu?: (event: MouseEvent) => void
}

export interface DocRowRename {
  /** the name the field starts with; default = the title without its extension */
  initial?: string
  error: DocNameError | null
  busy: boolean
  onSave: (value: string) => void
  onCancel: () => void
  onEdit: () => void
}

export interface DocRowProps {
  doc: DocumentsHomeDoc
  screen: DocListScreen
  columns: readonly ColumnId[]
  now: Date
  /** the row sits under a group header: it is indented */
  grouped?: boolean
  /** false draws no Chọn box on the row (a folder or a UniWork copy on the device list) */
  selectable?: boolean
  /** the name's text when it is more than the title (a highlighted search hit) */
  titleNode?: ReactNode
  extra?: DocRowExtra
  selected: boolean
  /** the box's new state; `range` when Shift was held (mouse or Shift+Space) */
  onSelectedChange: (selected: boolean, range: boolean) => void
  opening: boolean
  subline: DocSubline | null
  /** UNI-3045: how a row of "Từ workspace khác" came: its own columns */
  facts?: UniworkOtherFacts
  /** this row is being renamed in place */
  rename: DocRowRename | null
  /** the row's own buttons before its "…" (the shelf's Bỏ lưu trữ) */
  actions?: ReactNode
  /**
   * Bỏ gắn sao from the row's Sao button. The button is drawn only when this is given and the row
   * knows it is starred (only the Starred list carries the star time): never a dead toggle.
   */
  onUnstar?: (doc: DocumentsHomeDoc) => void
  onStar?: (doc: DocumentsHomeDoc) => void
  /** the Access cell opens the Share dialog for this row (drawn as a button only on a row the gate lets share) */
  onShare?: (doc: DocumentsHomeDoc) => void
  menu: FolderMenuItems
  menuOpen: boolean
  onMenuOpenChange: (open: boolean) => void
  onOpen: (doc: DocumentsHomeDoc) => void
}

/** the filled star of the Sao button (doclist-canvas Rules: "Sao · ⋯"); its colour is the button's */
/** lucide UserPlus, the web's row Chia sẻ */
export function ShareGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M19 8v6M22 11h-6" />
    </svg>
  )
}

export function StarGlyph({ filled = true }: { filled?: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * The row's and the card's star (web DocStarAction): one button whatever the document's state, so
 * the keyboard stays on it when it is pressed.
 */
export function StarButton({
  doc,
  onStar,
  onUnstar,
}: {
  doc: DocumentsHomeDoc
  onStar?: (doc: DocumentsHomeDoc) => void
  onUnstar?: (doc: DocumentsHomeDoc) => void
}) {
  const { t } = useI18n()
  const starred = Boolean(doc.favoritedAt)
  const toggle = starred ? onUnstar : onStar
  if (!toggle) return null
  const act = starred ? 'dlActUnstar' : 'dlActStar'
  return (
    <button
      type="button"
      className={`dh-row-btn ${starred ? 'dh-star-btn' : 'dh-star-add'}`}
      aria-pressed={starred}
      aria-label={`${t(act)} ${doc.title}`}
      title={t(act)}
      onClick={() => toggle(doc)}
    >
      <StarGlyph filled={starred} />
    </button>
  )
}

/** One document row of the shared Documents table. */
export function DocRow({
  doc,
  screen,
  columns,
  now,
  grouped,
  selectable = true,
  titleNode,
  extra,
  selected,
  onSelectedChange,
  opening,
  subline,
  facts,
  rename,
  actions,
  onUnstar,
  onStar,
  onShare,
  menu,
  menuOpen,
  onMenuOpenChange,
  onOpen,
}: DocRowProps) {
  const { t, dateLocale } = useI18n()
  const compact = useCompactTable()
  const face = useEditorFace() === true
  const merged = mergesEdit(screen)
  const hintId = useId()
  const folder = isFolderEntry(doc)
  // the reader's level and the size have no column of their own: they are the name's tooltip
  const bytes = merged && !folder ? rowSizeBytes({ type: 'doc', id: doc.id, doc }) : null
  const hint = merged
    ? [folder ? null : levelLine(doc, t), bytes == null ? null : formatBytes(bytes, dateLocale)]
        .filter(Boolean)
        .join(' · ')
    : ''
  const nameTip = hint ? `${doc.title}\n${hint}` : doc.title
  const editor = editorNameOf(doc)
  // a trashed or shelved folder is not opened, and a trashed file has no Mở in its menu either
  const opens = screen !== 'trash' && !doc.archived && !(folder && screen === 'shelved')
  const special = specialColumn(screen)
  // V-FIX2 N-02: a Trash row without its Đã xóa column says it under the name; a compact one has no Khôi phục button
  const deletedLine = screen === 'trash' && !columns.includes('deleted') && !!doc.archivedAt
  // until "Ai thấy" joins the table the name says it (a trashed row says who deleted it instead)
  const accessLine =
    !columns.includes('access') &&
    screen !== 'trash' &&
    screen !== 'device' &&
    screen !== 'other-workspaces' &&
    !folder
  const cellFor = (col: ColumnId) => {
    switch (col) {
      case 'select':
        return (
          <Cell key={col} col={col}>
            {selectable && (
              <input
                type="checkbox"
                className="dh-check"
                aria-label={`${t('dlColSelect')} ${doc.title}`}
                checked={selected}
                onChange={(e) =>
                  onSelectedChange(
                    e.target.checked,
                    (e.nativeEvent as globalThis.MouseEvent).shiftKey === true,
                  )
                }
              />
            )}
          </Cell>
        )
      case 'name':
        return (
          <Cell key={col} col={col}>
            {folder ? (
              <span className="dh-folder-icon" aria-hidden="true">
                <FolderGlyph />
              </span>
            ) : (
              <FileBadge
                ext={doc.kind === 'page' ? 'page' : docExtension(doc)}
                size={DOC_ICON_SIZE}
              />
            )}
            {rename ? (
              <RenameField
                initial={rename.initial ?? renameParts(doc.title, renameFormatOf(doc)).base}
                label={doc.title}
                error={rename.error}
                busy={rename.busy}
                errorKeys={DOC_NAME_ERROR_KEYS}
                onSave={rename.onSave}
                onCancel={rename.onCancel}
                onEdit={rename.onEdit}
              />
            ) : (
              <div className="dh-name-stack">
                {!opens ? (
                  <span className="dh-doc-title" title={nameTip}>
                    {titleNode ?? doc.title}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="dh-doc-open"
                    title={nameTip}
                    aria-describedby={hint ? hintId : undefined}
                    onClick={() => onOpen(doc)}
                  >
                    {titleNode ?? doc.title}
                  </button>
                )}
                {subline && (
                  <span
                    className={`dh-doc-subpath${subline.path ? ' uwf-path' : ''}`}
                    title={subline.full}
                  >
                    {subline.path ? (
                      <>
                        <span aria-hidden="true">{subline.short}</span>
                        <span className="uw-sr-only">
                          {t('ufPathLabel', { path: subline.full })}
                        </span>
                      </>
                    ) : (
                      (subline.node ?? subline.short)
                    )}
                  </span>
                )}
                {deletedLine && (
                  <span className="dh-doc-subpath">
                    <DeletedLine doc={doc} now={now} />
                  </span>
                )}
                {special && special !== 'deleted' && !columns.includes(special) && (
                  <ScreenLine column={special} doc={doc} now={now} />
                )}
                {accessLine && <AccessLine doc={doc} always={screen === 'shared-by-me'} />}
                {facts && !columns.includes('from') && (
                  <span className="dh-doc-subpath dh-other-line">
                    <OtherLine facts={facts} apart />
                  </span>
                )}
                {subline?.detail}
                {hint && (
                  <span id={hintId} className="uw-sr-only">
                    {hint}
                  </span>
                )}
              </div>
            )}
          </Cell>
        )
      case 'from':
      case 'sender':
      case 'level':
      case 'sent':
        return (
          <Cell key={col} col={col}>
            {facts && <OtherCellContent col={col} facts={facts} />}
          </Cell>
        )
      case 'access':
        return (
          <Cell key={col} col={col}>
            <AccessContent doc={doc} onShare={onShare} />
          </Cell>
        )
      case 'editor':
        return (
          <Cell key={col} col={col}>
            <EditorContent doc={doc} />
          </Cell>
        )
      case 'updated': {
        const date = formatListDate(doc.updatedAt, now, dateLocale, t)
        return (
          <Cell key={col} col={col}>
            {merged && face && !compact && editor ? (
              <>
                <Person name={editor} avatarUrl={editorAvatarUrlOf(doc)} userId={doc.updatedById} />
                <span className="dh-edit-when">· {date}</span>
              </>
            ) : (
              date
            )}
          </Cell>
        )
      }
      case 'size':
        return (
          <Cell key={col} col={col}>
            {formatBytes(rowSizeBytes({ type: 'doc', id: doc.id, doc }), dateLocale)}
          </Cell>
        )
      case 'actions':
        return (
          <Cell
            key={col}
            col={col}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {onShare && canShareRow(doc) && !hasButtonActions(screen) && (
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
            {showsRowButton(screen, compact) && actions}
            {(typeof menu === 'function' || menu.length > 0) && (
              <FolderMenu
                label={t('ufActionsFor', { name: doc.title })}
                items={menu}
                dataFor={doc.id}
                tabbable
                open={menuOpen}
                onOpenChange={onMenuOpenChange}
              />
            )}
          </Cell>
        )
      default:
        // the screen column; the table only lists it when it is this screen's own
        return col === special ? (
          <Cell key={col} col={col}>
            <SpecialCell column={col} doc={doc} now={now} />
          </Cell>
        ) : null
    }
  }

  return (
    <div
      role="row"
      data-doc-id={doc.id}
      aria-selected={selected || undefined}
      aria-busy={opening || undefined}
      className={`dh-doc-row${grouped ? ' grouped' : ''}${opening ? ' opening' : ''}${selected ? ' selected' : ''}${extra?.className ? ` ${extra.className}` : ''}`}
      style={{
        gridTemplateColumns: trackOf(columns, screen, !!onUnstar, compact, face),
      }}
      draggable={extra?.draggable}
      onDragStart={extra?.onDragStart}
      onDragOver={extra?.onDragOver}
      onDragLeave={extra?.onDragLeave}
      onDrop={extra?.onDrop}
      onContextMenu={extra?.onContextMenu}
      onDoubleClick={() => {
        if (!rename && opens) onOpen(doc)
      }}
    >
      {columns.map(cellFor)}
    </div>
  )
}
