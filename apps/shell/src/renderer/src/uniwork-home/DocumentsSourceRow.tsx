import type { UniworkSourceFile } from '../../../shared/home-api'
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
import { formatBytes, formatListDate } from '../doclist/format'
import { openable, sourceOriginLine, sourceOriginParts } from './source-open-model'

/** its menu: Open first when the file can be read here, then Download */
export function sourceMenuItems(
  source: UniworkSourceFile,
  t: ReturnType<typeof useI18n>['t'],
  onOpen: (source: UniworkSourceFile) => void,
  onDownload: (source: UniworkSourceFile) => void,
): FolderMenuItem[] {
  return [
    ...(openable(source)
      ? [{ id: 'open', label: t('uhSourceOpen'), onSelect: () => onOpen(source) }]
      : []),
    { id: 'download', label: t('uhSourceDownload'), onSelect: () => onDownload(source) },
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
 * editor is the owner, and its name's sub-line says where it was sent (UNI-2047 F-04). Its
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
}: {
  source: UniworkSourceFile
  /** the columns of the table it sits in, in order */
  columns: readonly ColumnId[]
  menuOpen: boolean
  onMenuOpenChange: (open: boolean) => void
  onOpen: (source: UniworkSourceFile) => void
  onDownload: (source: UniworkSourceFile) => void
}) {
  const { t, dateLocale } = useI18n()
  const compact = useCompactTable()
  // null: the Từ nơi khác page, with its own editor, date and size columns
  const face = useEditorFace()
  const owner = source.owner?.name.trim() ?? ''
  const origin = sourceOriginParts(source, t)
  const primary = () => (openable(source) ? onOpen : onDownload)(source)
  const cellFor = (col: ColumnId) => {
    switch (col) {
      case 'name':
        return (
          <Cell key={col} col={col}>
            <FileBadge ext={sourceExtension(source)} size={DOC_ICON_SIZE} />
            <div className="dh-name-stack">
              <button type="button" className="dh-doc-open" title={source.name} onClick={primary}>
                {source.name}
              </button>
              {origin && (
                <span className="dh-doc-subpath" title={sourceOriginLine(source, t) ?? undefined}>
                  {origin.module}
                  {origin.module && origin.parent && ' · '}
                  {origin.parent && <bdi>{origin.parent}</bdi>}
                </span>
              )}
            </div>
          </Cell>
        )
      case 'editor':
        return (
          <Cell key={col} col={col}>
            <Person name={owner || null} />
          </Cell>
        )
      case 'updated': {
        const date = formatListDate(source.updatedAt, new Date(), dateLocale, t)
        return (
          <Cell key={col} col={col}>
            {face && !compact && owner ? (
              <>
                <Person name={owner} />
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
              items={sourceMenuItems(source, t, onOpen, onDownload)}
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
          face === null ? undefined : 'workspace',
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
