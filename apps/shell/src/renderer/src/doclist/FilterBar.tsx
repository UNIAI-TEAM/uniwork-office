import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { FileBadge } from '../FileBadge'
import { useI18n, type StringKey, type TFunc } from '../locale'
import {
  DEFAULT_DOCUMENTS_HOME_FILTERS,
  DOCUMENTS_HOME_TYPE_OPTIONS,
  DOCUMENTS_HOME_UPDATED_OPTIONS,
  hasActiveFilters,
  toggleTypePick,
  updatedByOptionsForSelect,
  type DocumentsHomeFilterState,
  type DocumentsHomeTypePick,
  type DocumentsHomeUpdatedPreset,
  type UpdatedByOption,
} from '../uniwork-home/documents-home-model'
import type { DocListScreen } from './columns'

type FiltersByScreen = Partial<Record<DocListScreen, DocumentsHomeFilterState>>

/**
 * The filters a person set, one set per screen: leaving a screen keeps its choice for the way back
 * and never carries it onto another screen. Held in memory only (the shared rules remember sorts and
 * groups, not filters); `reset` starts every screen clean (another workspace).
 */
export function useDocListFilters(
  screen: DocListScreen,
): readonly [DocumentsHomeFilterState, (next: DocumentsHomeFilterState) => void, () => void] {
  const [byScreen, setByScreen] = useState<FiltersByScreen>({})
  const set = useCallback(
    (next: DocumentsHomeFilterState) => setByScreen((prev) => ({ ...prev, [screen]: next })),
    [screen],
  )
  const reset = useCallback(() => setByScreen({}), [])
  return [byScreen[screen] ?? DEFAULT_DOCUMENTS_HOME_FILTERS, set, reset] as const
}

/** the chips on the row (web ROW_TYPES); the other formats sit under Bộ lọc */
const ROW_TYPES: readonly DocumentsHomeTypePick[] = ['page', 'docx', 'xlsx', 'pptx', 'pdf']
const ROW_TYPE_KEYS: Partial<Record<DocumentsHomeTypePick, StringKey>> = {
  page: 'dlFilterUniNote',
  docx: 'uhQuickDocx',
  xlsx: 'uhQuickXlsx',
  pptx: 'uhQuickPptx',
  pdf: 'uhQuickPdf',
}

function chipLabel(t: TFunc, pick: DocumentsHomeTypePick): string {
  const key = ROW_TYPE_KEYS[pick]
  if (key) return t(key)
  return DOCUMENTS_HOME_TYPE_OPTIONS.find((o) => o.value === pick)?.literal ?? pick
}

function TypeChip(props: { pick: DocumentsHomeTypePick; pressed: boolean; onClick: () => void }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className="dh-chip"
      data-type={props.pick}
      aria-pressed={props.pressed}
      onClick={props.onClick}
    >
      <FileBadge ext={props.pick} size={16} />
      {chipLabel(t, props.pick)}
    </button>
  )
}

export interface FilterBarProps {
  filters: DocumentsHomeFilterState
  onChange: (next: DocumentsHomeFilterState) => void
  /** the people the loaded rows name as last editor (never a raw id) */
  authors: readonly UpdatedByOption[]
  /** a control that leads the row, before the type chips (Recent's Tất cả / Đã mở / Đã sửa) */
  lead?: ReactNode
  /** types this screen's rows can never match (Từ nơi khác lists files only: no UniNote) */
  hideTypes?: readonly DocumentsHomeTypePick[]
  /** what the screen adds under Bộ lọc, after Cập nhật (the shelf's Lưu trữ bởi) */
  more?: ReactNode
  /** how many of `more`'s filters are on, so Bộ lọc counts them with its own */
  moreActive?: number
  /** the search box at the right end of the row, before Bộ lọc */
  search?: ReactNode
  /** a rule above the row: the home and a folder, where other parts stand above it */
  divided?: boolean
  /** UNI-3045: the screen's route takes the types alone: no Người sửa, no Cập nhật */
  typesOnly?: boolean
}

/**
 * The one filter row every UniWork list shares, as the web's LibraryToolbar: the screen's segment,
 * the type chips (Tất cả, then one chip per kind; several may be picked), then the search box and
 * "Bộ lọc", which holds Người sửa, Cập nhật, what the screen adds and the formats with no chip of
 * their own. The list reloads from its first page on every change.
 */
export function FilterBar({
  filters,
  onChange,
  authors,
  lead,
  hideTypes,
  more,
  moreActive = 0,
  search,
  divided,
  typesOnly = false,
}: FilterBarProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const popId = useId()
  const patch = (part: Partial<DocumentsHomeFilterState>) => onChange({ ...filters, ...part })
  const toggle = (pick: DocumentsHomeTypePick) =>
    patch({ types: toggleTypePick(filters.types, pick) })

  const shown = DOCUMENTS_HOME_TYPE_OPTIONS.map((o) => o.value).filter(
    (value) => !hideTypes?.includes(value),
  )
  const rowTypes = shown.filter((value) => ROW_TYPES.includes(value))
  const otherTypes = shown.filter((value) => !ROW_TYPES.includes(value))
  const active =
    (filters.updatedBy ? 1 : 0) +
    (filters.updatedPreset !== 'any' ? 1 : 0) +
    filters.types.filter((value) => otherTypes.includes(value)).length +
    moreActive
  const moreLabel = active > 0 ? t('uhFilterMoreCount', { count: active }) : t('uhFilterMore')

  // a press outside closes it (focus stays where the person put it)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const at = e.target as Node
      if (!triggerRef.current?.contains(at) && !popRef.current?.contains(at)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // inside = the trigger and the popover; the search beside them is outside
  const closeWhenFocusLeaves = (e: FocusEvent) => {
    const next = e.relatedTarget as Node | null
    if (!next || triggerRef.current?.contains(next) || popRef.current?.contains(next)) return
    setOpen(false)
  }
  const closeOnEscape = (e: KeyboardEvent) => {
    if (!open || e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    setOpen(false)
    triggerRef.current?.focus()
  }

  // the popover opens with focus on its first control
  useEffect(() => {
    if (!open) return
    rootRef.current?.querySelector<HTMLElement>('.dh-filter-pop select')?.focus()
  }, [open])

  return (
    <div className={`dh-filter-bar${divided ? ' divided' : ''}`}>
      <div className="dh-filter-zone">
        {lead}
        <div className="dh-type-chips" role="group" aria-label={t('uhFilterTypesLabel')}>
          <button
            type="button"
            className="dh-chip"
            data-type="all"
            aria-pressed={filters.types.length === 0}
            onClick={() => {
              // nothing is picked already: the same list would only be read again
              if (filters.types.length > 0) patch({ types: [] })
            }}
          >
            {t('uhFilterTypeAll')}
          </button>
          {rowTypes.map((pick) => (
            <TypeChip
              key={pick}
              pick={pick}
              pressed={filters.types.includes(pick)}
              onClick={() => toggle(pick)}
            />
          ))}
        </div>
      </div>
      <div className="dh-filter-end" ref={rootRef}>
        {search}
        <button
          ref={triggerRef}
          type="button"
          className={`dh-filter-more${active > 0 ? ' active' : ''}`}
          data-filter="more"
          aria-label={moreLabel}
          title={moreLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? popId : undefined}
          onClick={() => setOpen((o) => !o)}
          onBlur={closeWhenFocusLeaves}
          onKeyDown={closeOnEscape}
        >
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" />
          </svg>
          {active > 0 && (
            <span className="dh-filter-badge" aria-hidden="true">
              {active}
            </span>
          )}
        </button>
        {open && (
          <div
            ref={popRef}
            id={popId}
            className="dh-filter-pop"
            role="dialog"
            aria-label={t('uhFilterMore')}
            onBlur={closeWhenFocusLeaves}
            onKeyDown={closeOnEscape}
          >
            {!typesOnly && (
              <label className="dh-filter-chip">
                <span className="dh-filter-k">{t('uhFilterModifiedBy')}</span>
                <select
                  className="dh-filter-select"
                  data-filter="updatedBy"
                  aria-label={t('uhFilterModifiedBy')}
                  value={filters.updatedBy}
                  onChange={(e) => patch({ updatedBy: e.target.value })}
                >
                  <option value="">{t('uhFilterAnyPerson')}</option>
                  {updatedByOptionsForSelect(
                    authors,
                    filters.updatedBy,
                    t('uwEditLockSomeone'),
                  ).map((author) => (
                    <option key={author.id} value={author.id}>
                      {author.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!typesOnly && (
              <label className="dh-filter-chip">
                <span className="dh-filter-k">{t('uhFilterUpdated')}</span>
                <select
                  className="dh-filter-select"
                  data-filter="updatedFrom"
                  aria-label={t('uhFilterUpdated')}
                  value={filters.updatedPreset}
                  onChange={(e) =>
                    patch({ updatedPreset: e.target.value as DocumentsHomeUpdatedPreset })
                  }
                >
                  {DOCUMENTS_HOME_UPDATED_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.labelKey)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {more}
            {otherTypes.length > 0 && (
              <div className="dh-filter-others" role="group" aria-label={t('uhFilterOtherTypes')}>
                <span className="dh-filter-k" aria-hidden="true">
                  {t('uhFilterOtherTypes')}
                </span>
                <div className="dh-type-chips">
                  {otherTypes.map((pick) => (
                    <TypeChip
                      key={pick}
                      pick={pick}
                      pressed={filters.types.includes(pick)}
                      onClick={() => toggle(pick)}
                    />
                  ))}
                </div>
              </div>
            )}
            {hasActiveFilters(filters) && (
              <button
                type="button"
                className="dh-filter-clear"
                onClick={() => {
                  // the button goes with the filters: focus moves before it does
                  triggerRef.current?.focus()
                  onChange(DEFAULT_DOCUMENTS_HOME_FILTERS)
                }}
              >
                {t('uhFilterClear')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
