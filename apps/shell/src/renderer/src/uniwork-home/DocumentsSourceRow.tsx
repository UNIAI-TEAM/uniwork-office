import { useId } from 'react'
import type { UniworkOtherFacts, UniworkSourceFile } from '../../../shared/home-api'
import { FileBadge } from '../FileBadge'
import { useI18n } from '../locale'
import { FolderMenu, type FolderMenuItem } from '../uniwork-folders/FolderMenu'
import {
  Cell,
  DOC_ICON_SIZE,
  Empty,
  Person,
  trackOf,
  useCompactTable,
  useEditorFace,
} from '../doclist/cells'
import type { ColumnId } from '../doclist/columns'
import { OtherCellContent, OtherLine } from '../doclist/from-other'
import { formatBytes, formatListDate } from '../doclist/format'
import { sourceLocationOf, sourceOpenAction } from './source-open-model'

/** the row's primary action (the name, Enter, a double click, a card): open it, else download it */
export function sourcePrimary(
  source: UniworkSourceFile,
  onOpen: (source: UniworkSourceFile) => void,
  onDownload: (source: UniworkSourceFile) => void,
): void {
  ;(sourceOpenAction(source) === 'download' ? onDownload : onOpen)(source)
}

/**
 * Its menu, as the web's: a document only opens; a file opens first when it can be read here,
 * then downloads. A page has no bytes to download. A file the server can copy (`canSave`) is saved
 * into a folder last.
 */
export function sourceMenuItems(
  source: UniworkSourceFile,
  t: ReturnType<typeof useI18n>['t'],
  onOpen: (source: UniworkSourceFile) => void,
  onDownload: (source: UniworkSourceFile) => void,
  /** absent: a shell without the call offers no Save */
  onSave?: (source: UniworkSourceFile) => void,
): FolderMenuItem[] {
  const action = sourceOpenAction(source)
  const bytes = action !== 'document' && source.kind !== 'page'
  return [
    ...(action === 'download'
      ? []
      : [
          {
            id: 'open',
            label: t(action === 'document' ? 'dlActOpen' : 'uhSourceOpen'),
            onSelect: () => onOpen(source),
          },
        ]),
    ...(bytes
      ? [{ id: 'download', label: t('uhSourceDownload'), onSelect: () => onDownload(source) }]
      : []),
    ...(bytes && source.canSave && onSave
      ? [{ id: 'save', label: t('uhSourceSave'), onSelect: () => onSave(source) }]
      : []),
  ]
}

/** UNI-1961: a source file's badge format: its extension, else its name's */
export function sourceExtension(source: UniworkSourceFile): string {
  const ext = source.extension.toLowerCase().replace(/^\./, '')
  if (ext) return ext
  const dot = source.name.lastIndexOf('.')
  return dot > 0 ? source.name.slice(dot + 1).toLowerCase() : ''
}

/**
 * UNI-1961: one "other sources" row of the Documents table - a file attached
 * in chat, a task, a meeting or email, listed on the From elsewhere page as the web does
 * (D documents-library-row.tsx). It has no level or scope (its page has no Access column), its
 * editor is the owner, and a chat file's sub-line names its channel or conversation (web). Its
 * primary action (the name, Enter, a double click) is the web's: Open (view only) when the server
 * and an editor module allow it (UNI-1993), else Download; the menu lists Open first, then
 * Download.
 */
export function DocumentsSourceRow({
  source,
  columns,
  menuOpen,
  onMenuOpenChange,
  onOpen,
  onDownload,
  onSave,
  facts,
}: {
  source: UniworkSourceFile
  /** UNI-3045: a file of "Từ workspace khác": its own columns instead of editor and date */
  facts?: UniworkOtherFacts
  /** the columns of the table it sits in, in order */
  columns: readonly ColumnId[]
  menuOpen: boolean
  onMenuOpenChange: (open: boolean) => void
  onOpen: (source: UniworkSourceFile) => void
  onDownload: (source: UniworkSourceFile) => void
  onSave?: (source: UniworkSourceFile) => void
}) {
  const { t, dateLocale } = useI18n()
  const compact = useCompactTable()
  // null: the Từ nơi khác page, with its own editor, date and size columns
  const face = useEditorFace()
  const owner = source.owner?.name.trim() ?? ''
  // that list says where a file came from in its own column or line
  const location = facts ? null : sourceLocationOf(source)
  const primary = () => sourcePrimary(source, onOpen, onDownload)
  // without a size column the name says it, for the pointer and a screen reader (web)
  const hintId = useId()
  const size =
    !columns.includes('size') && source.sizeBytes > 0
      ? formatBytes(source.sizeBytes, dateLocale)
      : ''
  const cellFor = (col: ColumnId) => {
    switch (col) {
      case 'name':
        return (
          <Cell key={col} col={col}>
            <FileBadge ext={sourceExtension(source)} size={DOC_ICON_SIZE} />
            <div className="dh-name-stack">
              <button
                type="button"
                className="dh-doc-open"
                title={size ? `${source.name}\n${size}` : source.name}
                aria-describedby={size ? hintId : undefined}
                onClick={primary}
              >
                {source.name}
              </button>
              {size && (
                <span id={hintId} className="uw-sr-only">
                  {size}
                </span>
              )}
              {facts && !columns.includes('from') && (
                <span className="dh-doc-subpath dh-other-line">
                  <OtherLine facts={facts} apart />
                </span>
              )}
              {location && (
                <span className="dh-doc-subpath" title={location}>
                  <bdi>{location}</bdi>
                </span>
              )}
            </div>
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
      case 'editor':
        return (
          <Cell key={col} col={col}>
            <Person name={owner || null} userId={source.owner?.id} />
          </Cell>
        )
      case 'updated': {
        const date = formatListDate(source.updatedAt, new Date(), dateLocale, t)
        return (
          <Cell key={col} col={col}>
            {face && !compact && owner ? (
              <>
                <Person name={owner} userId={source.owner?.id} />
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
            {formatBytes(source.sizeBytes, dateLocale)}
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
            <FolderMenu
              label={t('ufActionsFor', { name: source.name })}
              items={sourceMenuItems(source, t, onOpen, onDownload, onSave)}
              dataFor={`source:${source.id}`}
              tabbable
              open={menuOpen}
              onOpenChange={onMenuOpenChange}
            />
          </Cell>
        )
      case 'select':
        // a file of another module cannot be selected
        return <Cell key={col} col={col} />
      default:
        // any screen column (Truy cập is not listed on this page): nothing to say about a source file
        return (
          <Cell key={col} col={col}>
            <Empty />
          </Cell>
        )
    }
  }

  return (
    <div
      role="row"
      data-source-id={source.id}
      className="dh-doc-row dh-source-row"
      style={{
        gridTemplateColumns: trackOf(
          columns,
          facts ? 'other-workspaces' : face === null ? undefined : 'workspace',
          false,
          compact,
          face === true,
        ),
      }}
      onDoubleClick={primary}
    >
      {columns.map(cellFor)}
    </div>
  )
}
