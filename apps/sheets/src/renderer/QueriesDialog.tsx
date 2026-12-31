import { useEffect, useState } from 'react'

import type { WorkbookQueriesResult } from '../shared/desktop-api'
import { useI18n } from './i18n/locale'
import { useModalDialog } from './modal-dialog'

type Query = WorkbookQueriesResult[number]

const KIND_KEY = {
  powerQuery: 'dlgQueriesKindPowerQuery',
  web: 'dlgQueriesKindWeb',
  text: 'dlgQueriesKindText',
  database: 'dlgQueriesKindDatabase',
  other: 'dlgQueriesKindOther',
} as const

/// `'My Sheet'!A1:C21`, the form Go To resolves
function qualifiedRange(destination: NonNullable<Query['destination']>): string {
  return `'${destination.sheet.replaceAll("'", "''")}'!${destination.range}`
}

/// Both hosts list queries and navigate to loaded rows. Editable desktop
/// workbooks can also refresh web queries that have a destination. The note
/// shows while some listed query cannot refresh here.
export function QueriesDialog({
  load,
  onGo,
  refresh,
  onClose,
}: {
  readonly refresh?: ((query: Query) => Promise<string>) | undefined
  readonly load: () => Promise<WorkbookQueriesResult>
  /// Returns an error message, or null on success (Go To's resolver).
  readonly onGo: (ref: string) => string | null
  readonly onClose: () => void
}): React.JSX.Element {
  const { t } = useI18n()
  const [queries, setQueries] = useState<WorkbookQueriesResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let alive = true
    setNotice('')
    setQueries(null)
    setError(null)
    load().then(
      (result) => alive && setQueries(result),
      (err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)),
    )
    return () => {
      alive = false
    }
  }, [load])

  const go = (destination: NonNullable<Query['destination']>): void => {
    const failure = onGo(qualifiedRange(destination))
    if (failure === null) onClose()
    else setError(failure)
  }

  // a connection-only row has nowhere to write the refreshed rows
  const canRefresh = (query: Query): boolean =>
    Boolean(refresh && query.refreshId && query.destination)

  const modal = useModalDialog(onClose)
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="format-cells-dialog"
        role="dialog"
        {...modal}
        aria-label={t('dlgQueriesTitle')}
        onClick={(event) => event.stopPropagation()}
      >
        <header>{t('dlgQueriesTitle')}</header>
        <section className="dialog-body">
          {queries?.length === 0 && <p className="dialog-note">{t('dlgQueriesEmpty')}</p>}
          {queries && queries.length > 0 && (
            <ul className="goto-name-list">
              {queries.map((query, index) => {
                const destination = query.destination
                const detail = [
                  t(KIND_KEY[query.kind]),
                  destination
                    ? t('dlgQueriesLoaded', {
                        rows: destination.rows,
                        target: `${destination.table ?? destination.sheet} (${qualifiedRange(destination)})`,
                      })
                    : t('dlgQueriesConnectionOnly'),
                  query.source,
                ]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <li key={`${index}:${query.name}`}>
                    <button
                      type="button"
                      disabled={!destination}
                      data-tip={destination ? t('dlgQueriesGoHint') : query.description}
                      onClick={() => destination && go(destination)}
                    >
                      <strong>{query.name}</strong>
                      <span>{detail}</span>
                    </button>
                    {refresh && canRefresh(query) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true)
                          setNotice(t('appQueryRefreshing', { name: query.name }))
                          try {
                            setNotice(await refresh(query))
                          } catch {
                            setNotice(t('appQueryRefreshFailed', { name: query.name }))
                          } finally {
                            setBusy(false)
                          }
                        }}
                      >
                        {t('appRefreshQuery')}: {query.name}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {refresh && (
            <p role="status" className="dialog-note">
              {notice}
            </p>
          )}
          {queries?.some((query) => !canRefresh(query)) && (
            <p className="dialog-note">{t('dlgQueriesNote')}</p>
          )}
          {error && (
            <p className="dialog-note dialog-error" role="alert">
              {t('dlgQueriesError', { error })}
            </p>
          )}
        </section>
        <div className="dialog-actions">
          <button className="primary-action" autoFocus onClick={onClose}>
            {t('dlgClose')}
          </button>
        </div>
      </div>
    </div>
  )
}
