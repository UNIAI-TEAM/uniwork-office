import { useEffect, useState, type KeyboardEvent } from 'react'
import { useI18n } from '../locale'
import { fetchDocumentsHomePage, type DocumentsHomeApiAdapter } from './documents-home-model'

export type SharedSubView = 'shared-with-me' | 'shared-by-me'

const TABS = [
  { id: 'shared-with-me', labelKey: 'uhSharedTabWithMe' },
  { id: 'shared-by-me', labelKey: 'uhSharedTabByMe' },
] as const

/** a list's rows as loaded: "50+" while more pages wait */
export const loadedCount = (rows: number, more: boolean): string => `${rows}${more ? '+' : ''}`

export interface SharedTabsProps {
  workspaceId: string
  value: SharedSubView
  /** the open list's count as loaded; null while unknown */
  count: string | null
  onChange: (next: SharedSubView) => void
}

/**
 * Chia sẻ is one screen with two tabs (web SharedTabs): "Với tôi · n" and "Bởi tôi · n". The open
 * list's count comes from the screen; the other list's first page is read once for its count. While
 * a count reloads the last one known stays.
 */
export function SharedTabs({ workspaceId, value, count, onChange }: SharedTabsProps) {
  const { t } = useI18n()
  const [seen, setSeen] = useState<Partial<Record<SharedSubView, string>>>({})
  if (count !== null && seen[value] !== count) setSeen({ ...seen, [value]: count })
  const other: SharedSubView = value === 'shared-with-me' ? 'shared-by-me' : 'shared-with-me'
  const otherKnown = seen[other] !== undefined

  useEffect(() => {
    if (otherKnown) return
    let live = true
    const api = (window as unknown as { aiOffice?: DocumentsHomeApiAdapter }).aiOffice
    if (!api) return
    void fetchDocumentsHomePage(api, {
      workspaceId,
      subView: other,
      folderId: null,
      filters: {},
    })
      .then(({ result }) => {
        if (!live || !result.ok) return
        const next = loadedCount(result.value.items.length, result.value.nextCursor !== null)
        setSeen((prev) => ({ ...prev, [other]: next }))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [workspaceId, other, otherKnown])

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    onChange(other)
    event.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-tab="${other}"]`)?.focus()
  }

  return (
    <div className="dh-tabs" role="tablist" aria-label={t('uhNavShared')}>
      {TABS.map((tab) => {
        const on = tab.id === value
        const n = tab.id === value ? (count ?? seen[tab.id]) : seen[tab.id]
        const label = t(tab.labelKey)
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            className="dh-tab"
            data-tab={tab.id}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => {
              if (!on) onChange(tab.id)
            }}
            onKeyDown={onKeyDown}
          >
            {n === undefined || n === null ? label : `${label} · ${n}`}
          </button>
        )
      })}
    </div>
  )
}
