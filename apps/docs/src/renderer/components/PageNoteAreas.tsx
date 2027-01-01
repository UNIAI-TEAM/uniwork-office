import {
  noteColumnWidth,
  noteColumnsClass,
  noteColumnsStyle,
  type NoteColumns,
} from '../note-columns'
import type { CSSProperties } from 'react'
import type { PageNoteItem } from '../pagination-types'
import { noteSeparatorPx, noteSeparatorRulePx } from '../line-metrics'
import { noteRowBox } from '../editor/note-dom'
import { NoteContent } from './NoteContent'
import type { NoteInfo } from '@genoffice/docx-engine'
import { noteMarkText } from '../note-format'
import { useI18n } from '../i18n/locale'

/** the footnote area at the bottom of the last page (layout px in the paper stack) */
export interface LastPageNotes {
  items: PageNoteItem[]
  cols: NoteColumns | null
  topPx: number
  leftPx: number
  widthPx: number
  heightPx: number
  lineHeightPx: number
}

function NoteButtons({
  id,
  editTip,
  deleteTip,
  onEdit,
  onDelete,
}: {
  id: string
  editTip: string
  deleteTip: string
  onEdit: (id: string) => void
  onDelete: (id: string) => void
}) {
  return (
    <>
      <button
        className="page-note-btn"
        data-tip={editTip}
        aria-label={editTip}
        onClick={() => onEdit(id)}
      >
        ✎
      </button>
      <button
        className="page-note-btn"
        data-tip={deleteTip}
        aria-label={deleteTip}
        onClick={() => onDelete(id)}
      >
        ×
      </button>
    </>
  )
}

function NoteRow({
  marker,
  note,
  editTip,
  deleteTip,
  onEdit,
  onDelete,
}: {
  marker: string
  note: NoteInfo
  editTip: string
  deleteTip: string
  onEdit: (id: string) => void
  onDelete: (id: string) => void
}) {
  return (
    <div className="page-note" data-note-id={note.id}>
      {!note.noRefMark && <sup>{marker}</sup>}
      <span className="page-note-text">{note.text}</span>
      <NoteButtons {...{ id: note.id, editTip, deleteTip, onEdit, onDelete }} />
    </div>
  )
}

/** a footnote as the page lays it out (the areas in the page gaps draw theirs the same way) */
function LaidNoteRow({
  item,
  inColumns,
  ...actions
}: {
  item: PageNoteItem
  inColumns: boolean
  editTip: string
  deleteTip: string
  onEdit: (id: string) => void
  onDelete: (id: string) => void
}) {
  const box = noteRowBox(item)
  return (
    <div
      className="page-note page-note-laid"
      data-note-row="footnote"
      data-note-id={item.id}
      onDoubleClick={() => actions.onEdit(item.id)}
    >
      <div
        className={box.classes.join(' ') || undefined}
        style={{ ...(inColumns ? {} : { minHeight: item.height }), ...box.style }}
      >
        <NoteContent item={item} kind="footnote" textClass="page-note-text" canvas />
      </div>
      <span className="page-note-tools">
        <NoteButtons id={item.id} {...actions} />
      </span>
    </div>
  )
}

function LastPageFootnotes({
  area,
  ...actions
}: {
  area: LastPageNotes
  editTip: string
  deleteTip: string
  onEdit: (id: string) => void
  onDelete: (id: string) => void
}) {
  const { items, cols } = area
  const rows = items.map((item) => (
    <LaidNoteRow key={item.id} item={item} inColumns={cols !== null} {...actions} />
  ))
  return (
    <div
      className="page-notes page-notes-laid"
      style={
        {
          top: area.topPx,
          '--notes-x': `${area.leftPx}px`,
          width: area.widthPx,
          height: area.heightPx,
          lineHeight: `${area.lineHeightPx}px`,
          '--note-sep-h': `${noteSeparatorPx('footnote')}px`,
          '--note-sep-rule': `${noteSeparatorRulePx('footnote')}px`,
          ...(cols ? { '--note-col-w': `${noteColumnWidth(area.widthPx, cols)}px` } : {}),
        } as CSSProperties
      }
    >
      {cols ? (
        <div className={noteColumnsClass(cols)} style={noteColumnsStyle(items, cols)}>
          {rows}
        </div>
      ) : (
        rows
      )}
    </div>
  )
}

/** The footnotes no page gap shows: the last page's at the bottom of that page, and as a list
 *  after it the ones no page has room set aside for (numbering keeps full-list order) */
export function PageFootnotes({
  notes,
  skipIds,
  lastPage = null,
  layoutOf,
  numberOf,
  onEdit,
  onDelete,
}: {
  notes: NoteInfo[]
  skipIds: ReadonlySet<string>
  lastPage?: LastPageNotes | null
  layoutOf?: (
    note: NoteInfo,
    index: number,
  ) => { height: number; lineHeightPx: number; cols: NoteColumns | null; width: number } | null
  /** display number of a note (document reference order); default = list position */
  numberOf?: (note: NoteInfo, index: number) => number
  onEdit: (id: string) => void
  onDelete: (id: string) => void
}) {
  const { t } = useI18n()
  const held = new Set(notes.map((n) => n.id))
  const items = lastPage?.items.filter((item) => held.has(item.id)) ?? []
  const laid = new Set(items.map((item) => item.id))
  const shown = notes.filter((n) => !skipIds.has(n.id) && !laid.has(n.id))
  const laidArea = lastPage && items.length > 0 && (
    <LastPageFootnotes
      area={{ ...lastPage, items }}
      editTip={t('appEditFootnote')}
      deleteTip={t('appDeleteFootnote')}
      onEdit={onEdit}
      onDelete={onDelete}
    />
  )
  if (shown.length === 0) return laidArea || null
  const layout = layoutOf?.(shown[0], notes.indexOf(shown[0]))
  const cols = layout?.cols
  const heights = shown.map((n) => layoutOf?.(n, notes.indexOf(n)) ?? { height: 0 })
  const list = (
    <div
      className="page-notes"
      style={
        cols && layout
          ? ({ '--note-col-w': `${noteColumnWidth(layout.width, cols)}px` } as CSSProperties)
          : undefined
      }
    >
      <div
        className={cols ? noteColumnsClass(cols) : undefined}
        style={cols ? noteColumnsStyle(heights, cols) : undefined}
      >
        {shown.map((n) => (
          <NoteRow
            key={`f${n.id}`}
            marker={noteMarkText(
              'footnote',
              numberOf?.(n, notes.indexOf(n)) ?? notes.indexOf(n) + 1,
            )}
            note={n}
            editTip={t('appEditFootnote')}
            deleteTip={t('appDeleteFootnote')}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ))}
      </div>
    </div>
  )
  return (
    <>
      {laidArea}
      {list}
    </>
  )
}

/**
 * Endnote area (lowerRoman unless w:endnotePr says otherwise), never mixed into the footnote block. Word shows
 * no heading and places it right after the last body line, so when the measured
 * flow-end anchor is available the area is absolutely positioned there instead
 * of stacking after the (page-tall) editor.
 */
export function PageEndnotes({
  notes,
  top,
  numberOf,
  onEdit,
  onDelete,
}: {
  notes: NoteInfo[]
  /** flow-end anchor (layout px from the page-wrap top); null = not measured yet */
  top: number | null
  numberOf?: (note: NoteInfo, index: number) => number
  onEdit: (id: string) => void
  onDelete: (id: string) => void
}) {
  const { t } = useI18n()
  if (notes.length === 0) return null
  return (
    <div
      className={`page-notes page-endnotes${top != null ? ' page-endnotes-anchored' : ''}`}
      style={top != null ? { top } : undefined}
    >
      {notes.map((n, i) => (
        <NoteRow
          key={`e${n.id}`}
          marker={noteMarkText('endnote', numberOf?.(n, i) ?? i + 1)}
          note={n}
          editTip={t('appEditEndnote')}
          deleteTip={t('appDeleteEndnote')}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      ))}
    </div>
  )
}
